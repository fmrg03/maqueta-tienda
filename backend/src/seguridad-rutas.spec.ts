import * as fs from 'fs';
import * as path from 'path';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISOS_KEY } from './common/decorators/permisos.decorator';
import { ROLES_KEY } from './common/decorators/roles.decorator';

/**
 * Regresión de seguridad: recorre TODOS los controladores y falla si alguna ruta
 * queda abierta o con un decorador sin efecto. Evita que el hueco reaparezca
 * cuando se agregue un módulo nuevo.
 *
 * Una ruta sin ningún guard de sesión solo es válida si está en PUBLICAS (revisada
 * a mano: login, catálogo público, formularios con captcha, enlaces por token).
 */
const PUBLICAS = new Set<string>([
  // monitoreo
  'HealthController.check',
  // autenticación (login/refresh/logout no pueden exigir sesión)
  'AuthController.login',
  'AuthController.refresh',
  'AuthController.logout',
  // catálogo público (sin costos ni precios en divisas)
  'CatalogoController.listarMateriales',
  'CatalogoController.obtenerMaterial',
  'CatalogoController.listarCombos',
  'CatalogoController.listarCategorias',
  // formularios públicos protegidos con captcha y límite por teléfono
  'CarritoController.crearSolicitud',
  'AsesoriasController.crearSolicitud',
  // reserva de asesorías: solo id, nombre y especialidad
  'AsesoresController.listarPublicos',
  'AsesoresController.disponibilidad',
  // enlace público al PDF del presupuesto (token UUID, 30 req/min)
  'PresupuestoPublicoController.pdf',
  // tasa BCV pública
  'TasasController.bcv',
]);

type Ruta = {
  id: string;
  guards: string[];
  permisos: string[] | undefined;
  roles: string[] | undefined;
};

function archivosControlador(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosControlador(p);
    return e.name.endsWith('.controller.ts') ? [p] : [];
  });
}

/** Igual que Reflector.getAllAndOverride: manda el método y, si no define, la clase. */
function efectivo(key: string, handler: object, clase: object): string[] | undefined {
  return Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, clase);
}

function cargarRutas(): { rutas: Ruta[]; controladores: number } {
  const rutas: Ruta[] = [];
  let controladores = 0;
  for (const archivo of archivosControlador(__dirname)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const modulo = require(archivo);
    for (const exportado of Object.values<any>(modulo)) {
      if (typeof exportado !== 'function' || Reflect.getMetadata(PATH_METADATA, exportado) === undefined) continue;
      controladores++;
      const proto = exportado.prototype;
      for (const nombre of Object.getOwnPropertyNames(proto)) {
        const handler = proto[nombre];
        if (nombre === 'constructor' || typeof handler !== 'function') continue;
        if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
        const guards = [
          ...(Reflect.getMetadata(GUARDS_METADATA, exportado) ?? []),
          ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
        ].map((g: any) => g?.name ?? String(g));
        rutas.push({
          id: `${exportado.name}.${nombre}`,
          guards,
          permisos: efectivo(PERMISOS_KEY, handler, exportado),
          roles: efectivo(ROLES_KEY, handler, exportado),
        });
      }
    }
  }
  return { rutas, controladores };
}

describe('Seguridad de rutas (todos los controladores)', () => {
  const { rutas, controladores } = cargarRutas();
  const conRolesGuard = (r: Ruta) => r.guards.includes('RolesGuard');
  const declara = (r: Ruta) => !!r.permisos?.length || !!r.roles?.length;

  it('encuentra los controladores (si esto falla, el recorrido está roto)', () => {
    expect(controladores).toBeGreaterThanOrEqual(20);
    expect(rutas.length).toBeGreaterThanOrEqual(100);
  });

  it('toda ruta con RolesGuard declara @Permisos o @Roles', () => {
    const huecos = rutas.filter((r) => conRolesGuard(r) && !declara(r)).map((r) => r.id);
    expect(huecos).toEqual([]);
  });

  it('@Permisos/@Roles solo tienen efecto con RolesGuard (si no, son decoración)', () => {
    const inertes = rutas.filter((r) => declara(r) && !conRolesGuard(r)).map((r) => r.id);
    expect(inertes).toEqual([]);
  });

  it('RolesGuard siempre va con JwtAuthGuard (sin sesión no hay rol que evaluar)', () => {
    const sinSesion = rutas.filter((r) => conRolesGuard(r) && !r.guards.includes('JwtAuthGuard')).map((r) => r.id);
    expect(sinSesion).toEqual([]);
  });

  it('las rutas sin guard de sesión son exactamente las públicas revisadas', () => {
    const abiertas = rutas.filter((r) => !conRolesGuard(r) && !r.guards.includes('JwtAuthGuard')).map((r) => r.id);
    const nuevas = abiertas.filter((id) => !PUBLICAS.has(id));
    const obsoletas = [...PUBLICAS].filter((id) => !abiertas.includes(id));
    expect({ nuevas, obsoletas }).toEqual({ nuevas: [], obsoletas: [] });
  });
});
