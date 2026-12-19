import { Logger } from '@nestjs/common';
import { verificarConexionSegura, claveDeUrl } from './verificar-conexion';

const db = (fila: Record<string, unknown> | undefined) => ({ query: jest.fn().mockResolvedValue(fila ? [fila] : []) });
const normal = { usuario: 'app_backend', rolsuper: false, rolbypassrls: false };

describe('verificarConexionSegura', () => {
  let advertencia: jest.SpyInstance;
  beforeEach(() => {
    advertencia = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('app_backend normal: pasa en producción y en desarrollo, sin avisos', async () => {
    const url = 'postgres://app_backend:una-clave-larga-y-unica@host:5432/tienda';
    await expect(verificarConexionSegura(db(normal), 'production', url)).resolves.toBeUndefined();
    await expect(verificarConexionSegura(db(normal), 'development', url)).resolves.toBeUndefined();
    expect(advertencia).not.toHaveBeenCalled();
  });

  it('en producción se niega a arrancar con un superusuario', async () => {
    await expect(verificarConexionSegura(db({ usuario: 'postgres', rolsuper: true, rolbypassrls: true }), 'production')).rejects.toThrow(
      /"postgres" es superusuario/,
    );
  });

  it('en producción se niega a arrancar con un rol BYPASSRLS que no es superusuario', async () => {
    await expect(verificarConexionSegura(db({ usuario: 'otro', rolsuper: false, rolbypassrls: true }), 'production')).rejects.toThrow(
      /tiene BYPASSRLS/,
    );
  });

  it('en desarrollo solo avisa en el log y deja arrancar', async () => {
    await expect(verificarConexionSegura(db({ usuario: 'usuario', rolsuper: true, rolbypassrls: true }), 'development')).resolves.toBeUndefined();
    expect(advertencia).toHaveBeenCalledTimes(1);
    expect(advertencia.mock.calls[0][0]).toMatch(/app_backend/);
  });

  it('en producción rechaza la contraseña por defecto de app_backend', async () => {
    await expect(
      verificarConexionSegura(db(normal), 'production', 'postgres://app_backend:cambiar-en-produccion@host:5432/tienda'),
    ).rejects.toThrow(/contraseña por defecto/);
  });

  it('en desarrollo la contraseña por defecto es aceptable', async () => {
    await expect(
      verificarConexionSegura(db(normal), 'development', 'postgres://app_backend:cambiar-en-produccion@localhost:5432/tienda'),
    ).resolves.toBeUndefined();
  });

  it('acumula todos los problemas en un solo mensaje', async () => {
    let mensaje = '';
    try {
      await verificarConexionSegura(
        db({ usuario: 'postgres', rolsuper: true, rolbypassrls: true }),
        'production',
        'postgres://app_backend:cambiar-en-produccion@host/tienda',
      );
    } catch (e) {
      mensaje = (e as Error).message;
    }
    expect(mensaje).toMatch(/superusuario/);
    expect(mensaje).toMatch(/contraseña por defecto/);
  });

  it('claveDeUrl decodifica y tolera URLs inválidas', () => {
    expect(claveDeUrl('postgres://u:p%40ss@h/db')).toBe('p@ss');
    expect(claveDeUrl('esto no es una url')).toBeUndefined();
    expect(claveDeUrl(undefined)).toBeUndefined();
  });
});
