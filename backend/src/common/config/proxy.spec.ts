import * as http from 'http';
import { AddressInfo } from 'net';
import express from 'express';
import { resolverTrustProxy } from './proxy';

describe('resolverTrustProxy', () => {
  it('sin valor: 1 salto en producción, ninguno en desarrollo', () => {
    expect(resolverTrustProxy(undefined, 'production')).toBe(1);
    expect(resolverTrustProxy('', 'production')).toBe(1);
    expect(resolverTrustProxy(undefined, 'development')).toBe(false);
    expect(resolverTrustProxy(undefined, undefined)).toBe(false);
  });
  it('enteros y false', () => {
    expect(resolverTrustProxy('2', 'production')).toBe(2);
    expect(resolverTrustProxy(' 1 ', 'development')).toBe(1);
    expect(resolverTrustProxy('0', 'production')).toBe(false);
    expect(resolverTrustProxy('false', 'production')).toBe(false);
  });
  it('rechaza "true" porque permitiría falsear la IP', () => {
    expect(() => resolverTrustProxy('true', 'production')).toThrow(/no es seguro/);
  });
  it('pasa tal cual valores de Express (subredes, loopback)', () => {
    expect(resolverTrustProxy('loopback', 'production')).toBe('loopback');
    expect(resolverTrustProxy('10.0.0.0/8', 'production')).toBe('10.0.0.0/8');
  });
});

describe('trust proxy en Express (comportamiento real de req.ip)', () => {
  async function ipVista(trustProxy: number | false, xff?: string): Promise<string> {
    const app = express();
    app.set('trust proxy', trustProxy);
    app.get('/ip', (req, res) => {
      res.send(req.ip);
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((ok) => server.once('listening', ok));
    const { port } = server.address() as AddressInfo;
    try {
      return await new Promise<string>((ok, fallo) => {
        http
          .get({ host: '127.0.0.1', port, path: '/ip', headers: xff ? { 'X-Forwarded-For': xff } : {} }, (res) => {
            let cuerpo = '';
            res.on('data', (c) => (cuerpo += c));
            res.on('end', () => ok(cuerpo));
          })
          .on('error', fallo);
      });
    } finally {
      server.close();
    }
  }

  it('sin trust proxy, req.ip es la del proxy y todos los clientes parecen el mismo', async () => {
    const a = await ipVista(false, '203.0.113.7');
    const b = await ipVista(false, '198.51.100.9');
    expect(a).toBe(b);
    expect(a).not.toContain('203.0.113.7');
  });
  it('con 1 salto, cada cliente tiene su propia IP', async () => {
    expect(await ipVista(1, '203.0.113.7')).toBe('203.0.113.7');
    expect(await ipVista(1, '198.51.100.9')).toBe('198.51.100.9');
  });
  it('con 1 salto, lo que el cliente antepone en X-Forwarded-For no le sirve para cambiar su IP', async () => {
    expect(await ipVista(1, '1.2.3.4, 203.0.113.7')).toBe('203.0.113.7');
  });
});
