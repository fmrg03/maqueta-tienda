import { Logger } from '@nestjs/common';

export const CLAVE_POR_DEFECTO = 'cambiar-en-produccion';

interface Consulta {
  query(sql: string): Promise<any[]>;
}

export function claveDeUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return decodeURIComponent(new URL(url).password);
  } catch {
    return undefined;
  }
}

/**
 * Comprueba al arrancar que la API no se conecta con un usuario que se salte la RLS.
 *
 * Un superusuario o un rol con BYPASSRLS ignora todas las políticas: los guards seguirían
 * funcionando, pero la segunda barrera (la base de datos) quedaría anulada sin avisar.
 * En producción la API se niega a iniciar; en desarrollo avisa en el log.
 * También rechaza, solo en producción, la contraseña por defecto de `app_backend`.
 */
export async function verificarConexionSegura(db: Consulta, entorno: string | undefined, url?: string): Promise<void> {
  const produccion = entorno === 'production';
  const filas = await db.query(`SELECT current_user AS usuario, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
  const { usuario, rolsuper, rolbypassrls } = filas[0] ?? {};

  const problemas: string[] = [];
  if (rolsuper || rolbypassrls) {
    problemas.push(
      `El usuario "${usuario}" ${rolsuper ? 'es superusuario' : 'tiene BYPASSRLS'}: PostgreSQL ignora la RLS con él y los permisos por rol ` +
        `dejan de proteger los datos en la base. La API debe conectarse como "app_backend"; el superusuario es solo para migraciones y seeds.`,
    );
  }
  if (produccion && claveDeUrl(url) === CLAVE_POR_DEFECTO) {
    problemas.push('DATABASE_URL usa la contraseña por defecto de app_backend. Cámbiala con "pnpm db:set-app-password:prod" y actualiza la URL.');
  }
  if (problemas.length === 0) return;

  if (produccion) {
    throw new Error(`Conexión a la base insegura: la API no arranca.\n- ${problemas.join('\n- ')}`);
  }
  const log = new Logger('ConexionSegura');
  problemas.forEach((p) => log.warn(p));
}
