import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { static as serveStatic } from 'express';
import { StorageService } from './common/storage/storage.service';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { DataSource } from 'typeorm';
import { resolverTrustProxy } from './common/config/proxy';
import { verificarConexionSegura } from './common/rls/verificar-conexion';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Detrás de un proxy (Railway, Cloudflare) req.ip sería la IP del proxy y el rate
  // limit lo compartirían todos los usuarios. Ver common/config/proxy.ts (TRUST_PROXY).
  app.set('trust proxy', resolverTrustProxy(process.env.TRUST_PROXY, process.env.NODE_ENV));

  // Headers de seguridad HTTP (X-Content-Type-Options, X-Frame-Options,
  // Strict-Transport-Security, Content-Security-Policy, y esconde
  // X-Powered-By) — encontrado como gap real en el pentest interno, ver
  // ARCHITECTURE.md sección 6.
  app.use(helmet());

  // Imágenes subidas desde el panel. helmet pone Cross-Origin-Resource-Policy:
  // same-origin; para /uploads se relaja a cross-origin porque la web (otro
  // origen) las muestra con <img>. Son archivos inmutables (nombre aleatorio).
  app.use(
    '/uploads',
    (_req, res, next) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      next();
    },
    serveStatic(app.get(StorageService).directorio, {
      maxAge: '30d',
      immutable: true,
      index: false,
      dotfiles: 'deny',
    }),
  );

  // Whitelist estricta: rechaza cualquier propiedad no declarada en el DTO
  // (ver ARCHITECTURE.md, sección Seguridad > Sanitización y validación).
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Formato de error único en toda la API — ver el filtro para el detalle.
  app.useGlobalFilters(new AllExceptionsFilter());

  // CORS restringido por variable de entorno, no wildcard (también
  // encontrado en el pentest). CORS_ORIGIN acepta uno o varios orígenes
  // separados por coma. Default a localhost:3000 (Next.js en dev) — hay
  // que actualizar CORS_ORIGIN en producción con el dominio real del
  // frontend una vez que exista.
  const origenesPermitidos = (
    process.env.CORS_ORIGIN ?? 'http://localhost:3000'
  )
    .split(',')
    .map((origen) => origen.trim());
  app.enableCors({ origin: origenesPermitidos, exposedHeaders: ['Content-Disposition'] });

  // Swagger solo se expone fuera de producción — es documentación interna
  // de desarrollo, no un endpoint pensado para estar público.
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Maqueta Tienda API')
      .setDescription(
        'API de la app web de construcción: inventario, catálogo, carrito de consulta y asesorías. Ver docs/ARCHITECTURE.md en el repo para el diseño completo.',
      )
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'access-token',
      )
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  // En producción no arranca si la conexión se salta la RLS (superusuario/BYPASSRLS)
  // o usa la contraseña por defecto de app_backend. Ver common/rls/verificar-conexion.ts.
  await verificarConexionSegura(app.get(DataSource), process.env.NODE_ENV, process.env.DATABASE_URL);

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}
bootstrap().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
