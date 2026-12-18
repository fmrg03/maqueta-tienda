import { Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { PERMISOS_KEY } from '../../../common/decorators/permisos.decorator';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';

const ctx = (rol: string | undefined) =>
  ({ getHandler: () => 'h', getClass: () => 'c', switchToHttp: () => ({ getRequest: () => ({ user: rol ? { rol } : undefined }) }) }) as any;

function guard(meta: Record<string, string[] | undefined>, permisosDelRol: string[] = []) {
  const reflector = { getAllAndOverride: (k: string) => meta[k] } as unknown as Reflector;
  return new RolesGuard(reflector, { permisosDeRol: async () => permisosDelRol } as any);
}

describe('RolesGuard', () => {
  beforeAll(() => {
    // el guard registra un error al denegar por falta de decorador: se silencia en los tests
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => jest.restoreAllMocks());

  it('sin @Permisos ni @Roles deniega a todos, admin incluido (falla cerrado)', async () => {
    for (const rol of ['admin', 'ventas', 'cliente', undefined]) {
      expect(await guard({}, ['reportes.ver']).canActivate(ctx(rol))).toBe(false);
    }
  });
  it('metadata vacía (arreglos []) cuenta como sin decorador', async () => {
    const meta = { [PERMISOS_KEY]: [], [ROLES_KEY]: [] };
    expect(await guard(meta).canActivate(ctx('admin'))).toBe(false);
  });
  it('@Permisos: admin siempre pasa; otros solo con alguno de los permisos', async () => {
    const meta = { [PERMISOS_KEY]: ['reportes.ver', 'tasas.gestionar'] };
    expect(await guard(meta).canActivate(ctx('admin'))).toBe(true);
    expect(await guard(meta, ['reportes.ver']).canActivate(ctx('contabilidad'))).toBe(true);
    expect(await guard(meta, ['inventario.ver']).canActivate(ctx('almacen'))).toBe(false);
    expect(await guard(meta, []).canActivate(ctx(undefined))).toBe(false);
  });
  it('un rol sin permisos no entra a ninguna ruta con @Permisos', async () => {
    const meta = { [PERMISOS_KEY]: ['solicitudes.ver'] };
    expect(await guard(meta, []).canActivate(ctx('cliente'))).toBe(false);
  });
  it('@Roles("admin"): solo el admin, aunque otro rol tenga permisos', async () => {
    const meta = { [ROLES_KEY]: ['admin'] };
    expect(await guard(meta).canActivate(ctx('admin'))).toBe(true);
    expect(await guard(meta, ['reportes.ver']).canActivate(ctx('ventas'))).toBe(false);
  });
  it('@Permisos y @Roles a la vez: se exigen los dos', async () => {
    const meta = { [PERMISOS_KEY]: ['presupuestos.gestionar'], [ROLES_KEY]: ['admin', 'ventas'] };
    // rol permitido y con el permiso
    expect(await guard(meta, ['presupuestos.gestionar']).canActivate(ctx('ventas'))).toBe(true);
    // rol permitido pero sin el permiso
    expect(await guard(meta, []).canActivate(ctx('ventas'))).toBe(false);
    // tiene el permiso pero su rol no está en @Roles (antes @Roles se ignoraba)
    expect(await guard(meta, ['presupuestos.gestionar']).canActivate(ctx('asesor'))).toBe(false);
    // admin cumple ambos
    expect(await guard(meta).canActivate(ctx('admin'))).toBe(true);
  });
});
