import { config } from 'dotenv';
import dataSource from '../data-source';

config();

/**
 * Fija la contraseña del rol `app_backend` (el que usa la API) desde la variable
 * APP_DB_PASSWORD. La migración inicial lo crea con una contraseña por defecto
 * conocida ("cambiar-en-produccion"): en cualquier base accesible desde internet hay que
 * cambiarla justo después de correr las migraciones.
 *
 * Se ejecuta con el usuario DUEÑO (MIGRATION_DATABASE_URL o, si no existe, DATABASE_URL):
 *   APP_DB_PASSWORD=$(openssl rand -hex 24) pnpm db:set-app-password
 * y luego se usa esa misma clave en el DATABASE_URL de la API:
 *   postgres://app_backend:<clave>@host:5432/base
 *
 * Solo acepta letras, números, "-" y "_" (mínimo 24) para que la clave se pueda poner
 * en una URL sin escapar caracteres.
 */
async function main() {
  const clave = process.env.APP_DB_PASSWORD;
  if (!clave || !/^[A-Za-z0-9_-]{24,}$/.test(clave) || clave === 'cambiar-en-produccion') {
    console.error(
      'Define APP_DB_PASSWORD con al menos 24 caracteres entre letras, números, "-" y "_".\n' +
        'Para generar una:  openssl rand -hex 24\n' +
        'En PowerShell:     $b=[byte[]]::new(24); [Security.Cryptography.RNGCryptoServiceProvider]::new().GetBytes($b); -join ($b|%{$_.ToString("x2")})',
    );
    process.exit(1);
  }

  await dataSource.initialize();
  try {
    const existe = await dataSource.query(`SELECT 1 FROM pg_roles WHERE rolname = 'app_backend'`);
    if (existe.length === 0) {
      console.error('El rol app_backend no existe todavía. Corre primero las migraciones.');
      process.exit(1);
    }
    // ALTER ROLE no admite parámetros: format(%L) escapa el literal de forma segura.
    const [{ sentencia }] = await dataSource.query(`SELECT format('ALTER ROLE app_backend WITH PASSWORD %L', $1::text) AS sentencia`, [clave]);
    await dataSource.query(sentencia);
    console.log('✅ Contraseña de app_backend actualizada.');
    console.log('   DATABASE_URL de la API: postgres://app_backend:<APP_DB_PASSWORD>@<host>:<puerto>/<base>');
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error) => {
  console.error('No se pudo actualizar la contraseña:', error instanceof Error ? error.message : error);
  process.exit(1);
});
