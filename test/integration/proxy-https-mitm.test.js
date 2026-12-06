'use strict';

const net = require('node:net');
const tls = require('node:tls');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createProxyInterceptor } = require('../../main/services/proxy-interceptor');

describe('CARD-14: captura HTTPS (MITM)', () => {
  it('entrega um certificado que o cliente valida contra a CA exportada', async () => {
    const secrets = new Map();
    let upstream;
    const proxy = createProxyInterceptor({
      httpEngine: { executeHttpRequest: async (spec) => { upstream = spec; return { status: 200, statusText: 'OK', body: 'interceptado' }; } },
      vault: {
        status: () => ({ unlocked: true }),
        getSecret: (k) => ({ ok: secrets.has(k), value: secrets.get(k) }),
        setSecret: (k, v) => secrets.set(k, v)
      }
    });
    const started = await proxy.start({ port: 0, mitmEnabled: true, mitmHosts: ['api.dev.local'] });
    try {
      assert.match(started.caCertPem, /BEGIN CERTIFICATE/);
      assert.ok(!JSON.stringify(started).includes('PRIVATE KEY'));
      const socket = net.connect(started.port, '127.0.0.1');
      socket.write('CONNECT api.dev.local:443 HTTP/1.1\r\nHost: api.dev.local:443\r\n\r\n');
      await new Promise((resolve) => socket.once('data', resolve));
      const body = await new Promise((resolve, reject) => {
        const secure = tls.connect({ socket, servername: 'api.dev.local', ca: started.caCertPem }, () => {
          secure.write('GET /x HTTP/1.1\r\nHost: api.dev.local\r\n\r\n');
        });
        let data = '';
        secure.on('data', (c) => { data += c; });
        secure.on('end', () => resolve(data));
        secure.on('error', reject);
      });
      assert.match(body, /interceptado/);
      assert.equal(upstream.network.ignoreCertErrors, false);
    } finally {
      await proxy.stop();
    }
  });
});
