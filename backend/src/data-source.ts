import { DataSource } from 'typeorm';
import { config } from 'dotenv';

config();

// DataSource usado exclusivamente por el CLI de TypeORM y los scripts
// (migration:run, migration:revert, seed:admin, db:set-app-password...).
// La app en runtime usa su propia configuración en app.module.ts.
//
// Migraciones y seeds necesitan el usuario DUEÑO de las tablas (superusuario o con
// BYPASSRLS); la API, en cambio, corre como `app_backend`. Por eso aquí se prefiere
// MIGRATION_DATABASE_URL y solo si no existe se usa DATABASE_URL (desarrollo, donde
// suele ser la misma).
//
// Con ts-node (desarrollo) las rutas son de `src/*.ts`; ya compilado (producción,
// `node dist/...`) son de `dist/*.js`. Se decide por la extensión de este archivo.
const compilado = __filename.endsWith('.js');

export default new DataSource({
  type: 'postgres',
  url: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
  entities: [compilado ? 'dist/**/*.entity.js' : 'src/**/*.entity.ts'],
  migrations: [compilado ? 'dist/migrations/*.js' : 'src/migrations/*.ts'],
  synchronize: false,
});
