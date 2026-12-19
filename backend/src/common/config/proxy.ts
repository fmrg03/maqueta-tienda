/**
 * Interpreta TRUST_PROXY para `app.set('trust proxy', ...)`.
 *
 * Detrás de un proxy inverso (Railway, Cloudflare) `req.ip` sería la IP del proxy, no la
 * del cliente: el rate limit (100 req/min) lo compartirían TODOS los usuarios a la vez.
 * Con N saltos de confianza Express toma la IP del cliente de `X-Forwarded-For` contando
 * desde la derecha, así que lo que el cliente escriba a la izquierda no se puede falsear.
 *
 * - vacío: 1 salto en producción (el proxy de la plataforma) y ninguno en desarrollo.
 * - entero N: confía en N saltos. Usa 2 si hay Cloudflare delante de Railway.
 * - 'false' / '0': no confiar en ningún proxy.
 * - 'true': se RECHAZA. Confiaría en cualquier X-Forwarded-For y cualquiera podría
 *   evadir el límite inventando su IP.
 * - otro texto: se pasa a Express tal cual ('loopback', '10.0.0.0/8', ...).
 */
export function resolverTrustProxy(valor: string | undefined, entorno: string | undefined): number | false | string {
  const v = valor?.trim();
  if (!v) return entorno === 'production' ? 1 : false;
  if (v === 'false') return false;
  if (v === 'true') {
    throw new Error('TRUST_PROXY=true no es seguro (acepta cualquier X-Forwarded-For). Usa el número de proxies delante de la API, por ejemplo 1.');
  }
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    return n === 0 ? false : n;
  }
  return v;
}
