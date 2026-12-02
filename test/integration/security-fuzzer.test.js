'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createStorage } = require('../../main/storage');
const { createHttpEngine } = require('../../main/http-engine');
const { createSecurityFuzzerService } = require('../../main/services/security-fuzzer');

function makeJwt(headerObj, payloadObj, sig = 'valid-sig-a') {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${b64(headerObj)}.${b64(payloadObj)}.${sig}`;
}

describe('security-fuzzer integration (F-10)', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let fuzzer;
  const broadcasts = [];

  const tokenA = makeJwt({ alg: 'HS256', typ: 'JWT' }, { sub: 'user-a' }, 'sigA');
  const tokenB = makeJwt({ alg: 'HS256', typ: 'JWT' }, { sub: 'user-b' }, 'sigB');

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdo-fuzzer-'));
    const storage = createStorage({ dataDir: tmpDir });
    storage.ensurePortableDataDir();
    const httpEngine = createHttpEngine({ storage });
    fuzzer = createSecurityFuzzerService({
      httpEngine,
      broadcast: (channel, payload) => broadcasts.push({ channel, payload })
    });

    server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      const filter = reqUrl.searchParams.get('filter') || '';

      if (filter.includes("'")) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end("Error: You have an error in your SQL syntax; check the manual near '''");
        return;
      }

      const auth = String(req.headers.authorization || '');
      if (!auth.startsWith('Bearer ')) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }

      const rawToken = auth.slice('Bearer '.length).trim();
      if (rawToken === 'invalid.token.signature') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid token' }));
        return;
      }

      let algNoneAccepted = false;
      const parts = rawToken.split('.');
      if (parts.length === 3) {
        try {
          const hdr = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
          if (hdr.alg === 'none' && parts[2] === '') {
            algNoneAccepted = true;
          }
        } catch {}
      }

      if (rawToken === tokenA || rawToken === tokenB || algNoneAccepted) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(JSON.stringify({ id: 1, owner: 'user-a', secretOrderTotal: 950 }));
        return;
      }

      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'forbidden' }));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    fuzzer.stop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks execution when isProduction or secondaryIsProduction is true (FUZZER_FORBIDDEN_IN_PROD)', async () => {
    const res1 = await fuzzer.start({
      baseSpec: { method: 'GET', url: `${baseUrl}/api/orders/1` },
      isProduction: true
    });
    assert.equal(res1.ok, false);
    assert.equal(res1.error.code, 'FUZZER_FORBIDDEN_IN_PROD');

    const res2 = await fuzzer.start({
      baseSpec: { method: 'GET', url: `${baseUrl}/api/orders/1` },
      isProduction: false,
      secondaryIsProduction: true
    });
    assert.equal(res2.ok, false);
    assert.equal(res2.error.code, 'FUZZER_FORBIDDEN_IN_PROD');
  });

  it('detects BOLA (CRITICAL), JWT alg:none (HIGH), and SQL stack trace 500 (HIGH)', async () => {
    broadcasts.length = 0;

    const result = await fuzzer.start({
      runId: 'fuzz-int-1',
      baseSpec: {
        method: 'GET',
        url: `${baseUrl}/api/orders/1?filter=open`,
        headers: [{ key: 'Authorization', value: `Bearer ${tokenA}`, enabled: true }]
      },
      secondaryAuthSpec: {
        headers: [{ key: 'Authorization', value: `Bearer ${tokenB}`, enabled: true }]
      },
      concurrency: 3
    });

    assert.equal(result.ok, true);
    assert.equal(result.grade, 'F');
    assert.equal(result.baselineStatus, 200);

    const bola = result.findings.find((f) => f.category === 'BOLA_CROSS_PROFILE');
    assert.ok(bola, 'Expected BOLA_CROSS_PROFILE finding');
    assert.equal(bola.severity, 'CRITICAL');

    const algNone = result.findings.find((f) => f.category === 'AUTH_JWT_ALG_NONE');
    assert.ok(algNone, 'Expected AUTH_JWT_ALG_NONE finding');
    assert.equal(algNone.severity, 'HIGH');

    const sqli = result.findings.find((f) => f.category === 'ERROR_DISCLOSURE_AND_INJECTION');
    assert.ok(sqli, 'Expected ERROR_DISCLOSURE_AND_INJECTION finding');
    assert.equal(sqli.severity, 'HIGH');

    assert.ok(broadcasts.some((b) => b.channel === 'pm:fuzzer:progress'));
    assert.ok(broadcasts.some((b) => b.channel === 'pm:fuzzer:done' && b.payload.runId === 'fuzz-int-1'));
  });
});
