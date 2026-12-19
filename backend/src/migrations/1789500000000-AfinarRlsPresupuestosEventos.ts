import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Afina la RLS de presupuestos, sus items y el historial de eventos del carrito.
 *
 * Problema: `presupuestos_personal`, `presupuesto_items_personal` y
 * `eventos_carrito_permiso` eran políticas FOR ALL con USING de lectura
 * (`*.ver`). En Postgres el USING es lo único que evalúa un DELETE (y qué filas
 * puede tocar un UPDATE), así que un rol de solo lectura —o uno que puede editar
 * pero no eliminar— podía borrar filas directamente en la base. Hoy lo frenaban
 * solo los controladores; la RLS debe ser la segunda barrera.
 *
 * Ahora cada operación tiene su política:
 *  - presupuestos: SELECT ver|gestionar · INSERT gestionar ·
 *    UPDATE gestionar|convertir · DELETE eliminar.
 *  - presupuesto_items: SELECT ver|gestionar · INSERT/UPDATE/DELETE gestionar
 *    (editar un presupuesto reemplaza sus items). Borrar un presupuesto sigue
 *    llevándose sus items por la cascada de la FK, que no pasa por RLS.
 *  - eventos_solicitud_carrito: SELECT ver|gestionar · INSERT gestionar.
 *    Es un historial: sin UPDATE ni DELETE para nadie (ni admin) desde la app.
 *
 * No se tocan `presupuestos_publico_lectura` ni `presupuesto_items_publico_lectura`
 * (enlace público al PDF, rol service_auth).
 */
export class AfinarRlsPresupuestosEventos1789500000000 implements MigrationInterface {
  name = 'AfinarRlsPresupuestosEventos1789500000000';

  public async up(q: QueryRunner): Promise<void> {
    // --- presupuestos ---
    await q.query(`DROP POLICY IF EXISTS presupuestos_personal ON "presupuestos"`);
    await q.query(`
      CREATE POLICY presupuestos_ver ON "presupuestos" FOR SELECT
      USING (app_permiso('presupuestos.ver') OR app_permiso('presupuestos.gestionar'))
    `);
    await q.query(`
      CREATE POLICY presupuestos_crear ON "presupuestos" FOR INSERT
      WITH CHECK (app_permiso('presupuestos.gestionar'))
    `);
    await q.query(`
      CREATE POLICY presupuestos_editar ON "presupuestos" FOR UPDATE
      USING (app_permiso('presupuestos.gestionar') OR app_permiso('presupuestos.convertir'))
      WITH CHECK (app_permiso('presupuestos.gestionar') OR app_permiso('presupuestos.convertir'))
    `);
    await q.query(`
      CREATE POLICY presupuestos_eliminar ON "presupuestos" FOR DELETE
      USING (app_permiso('presupuestos.eliminar'))
    `);

    // --- presupuesto_items ---
    await q.query(`DROP POLICY IF EXISTS presupuesto_items_personal ON "presupuesto_items"`);
    await q.query(`
      CREATE POLICY presupuesto_items_ver ON "presupuesto_items" FOR SELECT
      USING (app_permiso('presupuestos.ver') OR app_permiso('presupuestos.gestionar'))
    `);
    await q.query(`
      CREATE POLICY presupuesto_items_crear ON "presupuesto_items" FOR INSERT
      WITH CHECK (app_permiso('presupuestos.gestionar'))
    `);
    await q.query(`
      CREATE POLICY presupuesto_items_editar ON "presupuesto_items" FOR UPDATE
      USING (app_permiso('presupuestos.gestionar'))
      WITH CHECK (app_permiso('presupuestos.gestionar'))
    `);
    await q.query(`
      CREATE POLICY presupuesto_items_borrar ON "presupuesto_items" FOR DELETE
      USING (app_permiso('presupuestos.gestionar'))
    `);

    // --- eventos_solicitud_carrito (historial: solo se agrega) ---
    await q.query(`DROP POLICY IF EXISTS eventos_carrito_permiso ON "eventos_solicitud_carrito"`);
    await q.query(`
      CREATE POLICY eventos_carrito_ver ON "eventos_solicitud_carrito" FOR SELECT
      USING (app_permiso('solicitudes.ver') OR app_permiso('solicitudes.gestionar'))
    `);
    await q.query(`
      CREATE POLICY eventos_carrito_crear ON "eventos_solicitud_carrito" FOR INSERT
      WITH CHECK (app_permiso('solicitudes.gestionar'))
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    // Restaura exactamente las políticas FOR ALL que dejó RolesPermisos1789400000000.
    await q.query(`DROP POLICY IF EXISTS presupuestos_ver ON "presupuestos"`);
    await q.query(`DROP POLICY IF EXISTS presupuestos_crear ON "presupuestos"`);
    await q.query(`DROP POLICY IF EXISTS presupuestos_editar ON "presupuestos"`);
    await q.query(`DROP POLICY IF EXISTS presupuestos_eliminar ON "presupuestos"`);
    await q.query(`
      CREATE POLICY presupuestos_personal ON "presupuestos"
      USING (app_permiso('presupuestos.ver') OR app_permiso('presupuestos.gestionar'))
      WITH CHECK (app_permiso('presupuestos.gestionar') OR app_permiso('presupuestos.convertir'))
    `);

    await q.query(`DROP POLICY IF EXISTS presupuesto_items_ver ON "presupuesto_items"`);
    await q.query(`DROP POLICY IF EXISTS presupuesto_items_crear ON "presupuesto_items"`);
    await q.query(`DROP POLICY IF EXISTS presupuesto_items_editar ON "presupuesto_items"`);
    await q.query(`DROP POLICY IF EXISTS presupuesto_items_borrar ON "presupuesto_items"`);
    await q.query(`
      CREATE POLICY presupuesto_items_personal ON "presupuesto_items"
      USING (app_permiso('presupuestos.ver') OR app_permiso('presupuestos.gestionar'))
      WITH CHECK (app_permiso('presupuestos.gestionar') OR app_permiso('presupuestos.convertir'))
    `);

    await q.query(`DROP POLICY IF EXISTS eventos_carrito_ver ON "eventos_solicitud_carrito"`);
    await q.query(`DROP POLICY IF EXISTS eventos_carrito_crear ON "eventos_solicitud_carrito"`);
    await q.query(`
      CREATE POLICY eventos_carrito_permiso ON "eventos_solicitud_carrito"
      USING (app_permiso('solicitudes.ver') OR app_permiso('solicitudes.gestionar'))
      WITH CHECK (app_permiso('solicitudes.gestionar'))
    `);
  }
}
