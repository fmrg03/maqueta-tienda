import { Client } from 'pg';
import { ROLES_SISTEMA, expandirPermisos, todosLosPermisos } from '../../modules/roles/permisos';

/**
 * Pruebas de integración de las políticas RLS contra un Postgres REAL.
 *
 * Por qué existen: la RLS es la segunda barrera después de los guards. Una política
 * `FOR ALL` con `USING` de lectura deja BORRAR a quien solo puede leer, y eso no lo ve
 * ningún test unitario. Aquí se simula lo que hace el RlsInterceptor (app.rol,
 * app.usuario_id, app.permisos) y se intenta cada operación con cada rol.
 *
 * IMPORTANTE: debe conectarse como `app_backend` (sin BYPASSRLS ni superusuario).
 * Con el dueño de las tablas o un superusuario la RLS no aplica y la prueba no sirve.
 *
 * Se omite si no hay base de pruebas. Para correrlo:
 *   RLS_TEST_DATABASE_URL=postgres://app_backend:<clave>@localhost:5432/<base> pnpm test:rls
 * (la base debe tener todas las migraciones aplicadas: pnpm migration:run)
 *
 * Nota: no se prueba el borrado de solicitudes (app_backend no tiene DELETE sobre
 * solicitudes_carrito; la app nunca las elimina).
 *
 * Cada caso corre dentro de una transacción que siempre termina en ROLLBACK:
 * no deja datos ni requiere limpieza.
 */
const URL = process.env.RLS_TEST_DATABASE_URL;
const suite = URL ? describe : describe.skip;

type Contexto = { rol: string; permisos: string[] };
const CONTEXTOS: Record<string, Contexto> = {
  admin: { rol: 'admin', permisos: todosLosPermisos() },
  ...Object.fromEntries(ROLES_SISTEMA.map((r) => [r.clave, { rol: r.clave, permisos: expandirPermisos(r.permisos) }])),
  // rol personalizado (los roles son configurables): ve y elimina presupuestos, pero no los edita
  eliminador: { rol: 'eliminador', permisos: ['presupuestos.ver', 'presupuestos.eliminar'] },
  cliente: { rol: 'cliente', permisos: [] },
  service_auth: { rol: 'service_auth', permisos: [] }, // enlaces públicos (PDF por token)
};

/**
 * OK   = la operación afectó o leyó filas.
 * BLOQ = la RLS la impidió: ya sea con error 42501 (INSERT, o UPDATE rechazado por
 *        WITH CHECK) o con 0 filas (la fila no es visible/modificable). Para seguridad
 *        da igual cómo lo bloquea Postgres; lo que importa es que no ocurra.
 * Cualquier otro error (p. ej. otra causa) se devuelve tal cual para que el test falle.
 */
type Resultado = 'OK' | 'BLOQ' | string;
const OK: Resultado = 'OK';
const BLOQ: Resultado = 'BLOQ';

suite('Políticas RLS (Postgres real, rol app_backend)', () => {
  let db: Client;
  let sol: string;
  let pres: string;
  let item: string;

  beforeAll(async () => {
    db = new Client({ connectionString: URL });
    await db.connect();
    const { rows } = await db.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
    if (rows[0].rolsuper || rows[0].rolbypassrls) {
      throw new Error('La prueba debe correr como app_backend: este usuario se salta la RLS y la prueba no valdría nada.');
    }
  });
  afterAll(async () => {
    await db?.end();
  });

  beforeEach(async () => {
    await db.query('BEGIN');
    await como('admin');
    sol = (await db.query(`INSERT INTO solicitudes_carrito ("clienteNombre","clienteTelefono") VALUES ('T','0412') RETURNING id`)).rows[0].id;
    pres = (await db.query(`INSERT INTO presupuestos ("clienteNombre") VALUES ('Cliente') RETURNING id`)).rows[0].id;
    item = (
      await db.query(
        `INSERT INTO presupuesto_items ("presupuestoId", tipo, descripcion, cantidad, "precioUnitario") VALUES ($1,'producto','Cemento',1,10) RETURNING id`,
        [pres],
      )
    ).rows[0].id;
    await db.query(`INSERT INTO eventos_solicitud_carrito ("solicitudId", tipo) VALUES ($1,'estado')`, [sol]);
  });
  afterEach(async () => {
    await db.query('ROLLBACK');
  });

  /** Cambia el contexto igual que el RlsInterceptor (válido solo dentro de la transacción). */
  async function como(nombre: string) {
    const c = CONTEXTOS[nombre];
    await db.query(`SELECT set_config('app.rol', $1, true), set_config('app.usuario_id', '', true), set_config('app.permisos', $2, true)`, [
      c.rol,
      c.permisos.join(','),
    ]);
  }

  /** Ejecuta una sentencia sin romper la transacción si la RLS la rechaza. */
  async function intentar(sql: string, params: unknown[] = []): Promise<Resultado> {
    await db.query('SAVEPOINT intento');
    try {
      const r = await db.query(sql, params);
      await db.query('RELEASE SAVEPOINT intento');
      return (r.rowCount ?? 0) > 0 ? OK : BLOQ;
    } catch (e: any) {
      await db.query('ROLLBACK TO SAVEPOINT intento');
      return e.code === '42501' ? BLOQ : `error ${e.code}: ${e.message}`;
    }
  }

  // Cada rol se prueba sobre el mismo estado inicial: SAVEPOINT base se crea en cada intento.
  const probar = async (esperado: Record<string, Resultado>, sql: () => [string, unknown[]?]) => {
    const obtenido: Record<string, Resultado> = {};
    for (const rol of Object.keys(esperado)) {
      await db.query('SAVEPOINT base');
      await como(rol);
      const [q, p] = sql();
      obtenido[rol] = await intentar(q, p ?? []);
      await db.query('ROLLBACK TO SAVEPOINT base');
      await db.query('RELEASE SAVEPOINT base');
    }
    expect(obtenido).toEqual(esperado);
  };

  describe('presupuestos', () => {
    it('SELECT: lo ven quienes tienen presupuestos.ver o gestionar', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, contabilidad: OK, almacen: BLOQ, cliente: BLOQ },
        () => [`SELECT id FROM presupuestos WHERE id = $1`, [pres]],
      ));

    it('INSERT: solo con presupuestos.gestionar', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, contabilidad: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`INSERT INTO presupuestos ("clienteNombre") VALUES ('Nuevo')`],
      ));

    it('UPDATE: con presupuestos.gestionar o convertir', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, contabilidad: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`UPDATE presupuestos SET estado = 'enviado' WHERE id = $1`, [pres]],
      ));

    it('DELETE: solo con presupuestos.eliminar (un rol de solo lectura NO puede borrar)', () =>
      probar(
        { admin: OK, ventas: OK, eliminador: OK, asesor: BLOQ, contabilidad: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`DELETE FROM presupuestos WHERE id = $1`, [pres]],
      ));

    it('al borrar un presupuesto, sus items se van por cascada de FK aunque el rol no pueda borrar items', async () => {
      await como('eliminador');
      expect(await intentar(`DELETE FROM presupuesto_items WHERE id = $1`, [item])).toBe(BLOQ); // directo: no
      expect(await intentar(`DELETE FROM presupuestos WHERE id = $1`, [pres])).toBe(OK); // el presupuesto: sí
      await como('admin');
      const { rows } = await db.query(`SELECT count(*)::int AS n FROM presupuesto_items WHERE "presupuestoId" = $1`, [pres]);
      expect(rows[0].n).toBe(0);
    });

    it('enlace público (service_auth): puede leer, no puede borrar', async () => {
      await probar({ service_auth: OK }, () => [`SELECT id FROM presupuestos WHERE id = $1`, [pres]]);
      await probar({ service_auth: BLOQ }, () => [`DELETE FROM presupuestos WHERE id = $1`, [pres]]);
    });
  });

  describe('presupuesto_items', () => {
    it('SELECT: lo ven quienes tienen presupuestos.ver o gestionar; el enlace público también', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, contabilidad: OK, almacen: BLOQ, cliente: BLOQ, service_auth: OK },
        () => [`SELECT id FROM presupuesto_items WHERE id = $1`, [item]],
      ));

    it('INSERT: solo con presupuestos.gestionar', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, contabilidad: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [
          `INSERT INTO presupuesto_items ("presupuestoId", tipo, descripcion, cantidad, "precioUnitario") VALUES ('${pres}','producto','X',1,1)`,
        ],
      ));

    it('UPDATE: solo con presupuestos.gestionar', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, contabilidad: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`UPDATE presupuesto_items SET cantidad = 2 WHERE id = $1`, [item]],
      ));

    it('DELETE: solo con presupuestos.gestionar (reemplazar items al editar); lectura no borra', () =>
      probar(
        { admin: OK, ventas: OK, asesor: OK, eliminador: BLOQ, contabilidad: BLOQ, almacen: BLOQ, cliente: BLOQ, service_auth: BLOQ },
        () => [`DELETE FROM presupuesto_items WHERE id = $1`, [item]],
      ));
  });

  describe('eventos_solicitud_carrito (historial: solo se agrega)', () => {
    it('SELECT: con solicitudes.ver o gestionar', () =>
      probar(
        { admin: OK, ventas: OK, contabilidad: OK, asesor: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`SELECT id FROM eventos_solicitud_carrito WHERE "solicitudId" = $1`, [sol]],
      ));

    it('INSERT: solo con solicitudes.gestionar', () =>
      probar(
        { admin: OK, ventas: OK, contabilidad: BLOQ, asesor: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`INSERT INTO eventos_solicitud_carrito ("solicitudId", tipo) VALUES ('${sol}','estado')`],
      ));

    it('UPDATE: nadie, ni el admin (el historial no se reescribe)', () =>
      probar(
        { admin: BLOQ, ventas: BLOQ, contabilidad: BLOQ, asesor: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`UPDATE eventos_solicitud_carrito SET tipo = 'otro' WHERE "solicitudId" = $1`, [sol]],
      ));

    it('DELETE: nadie, ni el admin (el historial no se borra)', () =>
      probar(
        { admin: BLOQ, ventas: BLOQ, contabilidad: BLOQ, asesor: BLOQ, almacen: BLOQ, cliente: BLOQ },
        () => [`DELETE FROM eventos_solicitud_carrito WHERE "solicitudId" = $1`, [sol]],
      ));

  });
});
