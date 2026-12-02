'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_PROBES,
  forgeJwtAlgNone,
  generateSecurityProbes,
  evaluateProbeFindings
} = require('../../renderer/lib/security-probes');

function makeJwt(headerObj, payloadObj, sig = 'sig123') {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${b64(headerObj)}.${b64(payloadObj)}.${sig}`;
}

describe('security-probes unit (F-10)', () => {
  it('generates probes for all 7 categories and respects MAX_PROBES (40)', () => {
    const jwt = makeJwt({ alg: 'HS256', typ: 'JWT' }, { sub: 'user-a', role: 'user' });
    const baseSpec = {
      method: 'POST',
      url: 'https://api.local.test/orders?limit=10&search=books',
      headers: [
        { key: 'Authorization', value: `Bearer ${jwt}`, enabled: true },
        { key: 'Content-Type', value: 'application/json', enabled: true }
      ],
      body: {
        mode: 'json',
        raw: JSON.stringify({ itemId: 42, quantity: 2, note: 'urgent' })
      }
    };

    const probes = generateSecurityProbes(baseSpec, {
      secondaryAuthSpec: { headers: [{ key: 'Authorization', value: 'Bearer user-b-token', enabled: true }] }
    });

    assert.ok(probes.length > 0 && probes.length <= MAX_PROBES);
    const categories = new Set(probes.map((p) => p.category));
    assert.ok(categories.has('AUTH_MISSING'));
    assert.ok(categories.has('AUTH_INVALID_TOKEN'));
    assert.ok(categories.has('AUTH_JWT_ALG_NONE'));
    assert.ok(categories.has('BOLA_CROSS_PROFILE'));
    assert.ok(categories.has('MASS_ASSIGNMENT'));
    assert.ok(categories.has('BOUNDARY_NEGATIVE_AND_OVERFLOW'));
    assert.ok(categories.has('ERROR_DISCLOSURE_AND_INJECTION'));
    assert.ok(categories.has('SECURITY_HEADERS_PASSIVE'));

    const missing = probes.find((p) => p.category === 'AUTH_MISSING');
    assert.equal(
      missing.spec.headers.some((h) => h.key.toLowerCase() === 'authorization'),
      false
    );

    const mass = probes.find((p) => p.category === 'MASS_ASSIGNMENT');
    const massJson = JSON.parse(mass.spec.body.raw);
    assert.equal(massJson.role, 'admin');
    assert.equal(massJson.isAdmin, true);
    assert.deepEqual(massJson.permissions, ['*']);

    const boundaryVals = new Set(
      probes
        .filter((p) => p.category === 'BOUNDARY_NEGATIVE_AND_OVERFLOW')
        .map((p) => String(p.meta?.value))
    );
    assert.ok(boundaryVals.has('-1'));
    assert.ok(boundaryVals.has('0'));
    assert.ok(boundaryVals.has(String(Number.MAX_SAFE_INTEGER)));
    assert.ok(boundaryVals.has('NaN'));
  });

  it('forges JWT alg: "none" preserving payload and removing signature', () => {
    const jwt = makeJwt({ alg: 'RS256', typ: 'JWT' }, { sub: '42', admin: false }, 'deadbeef');
    const forged = forgeJwtAlgNone(jwt);
    assert.ok(forged);
    const parts = forged.split('.');
    assert.equal(parts.length, 3);
    assert.equal(parts[2], '');

    const decodedHeader = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    assert.equal(decodedHeader.alg, 'none');
    assert.equal(decodedHeader.typ, 'JWT');

    const decodedPayload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    assert.equal(decodedPayload.sub, '42');
  });

  it('evaluates findings and assigns severities + A-F grades accurately', () => {
    const baselineClean = {
      status: 200,
      url: 'https://api.local.test/me',
      headers: {
        'x-content-type-options': 'nosniff',
        'strict-transport-security': 'max-age=31536000'
      },
      body: JSON.stringify({ id: 1, name: 'Alice' })
    };

    const cleanEval = evaluateProbeFindings(baselineClean, [
      { probe: { id: 'AUTH_MISSING', category: 'AUTH_MISSING' }, response: { status: 401, body: '' } },
      { probe: { id: 'SECURITY_HEADERS_PASSIVE', category: 'SECURITY_HEADERS_PASSIVE' }, response: baselineClean }
    ]);
    assert.equal(cleanEval.grade, 'A');
    assert.equal(cleanEval.findings.length, 0);

    const vulnBaseline = {
      status: 200,
      url: 'https://api.local.test/orders/1',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-credentials': 'true',
        'x-powered-by': 'Express'
      },
      body: JSON.stringify({ id: 1, owner: 'alice', total: 100 })
    };

    const vulnEval = evaluateProbeFindings(vulnBaseline, [
      {
        probe: { id: 'BOLA_CROSS_PROFILE', category: 'BOLA_CROSS_PROFILE' },
        response: { status: 200, body: JSON.stringify({ id: 1, owner: 'alice', total: 100 }) }
      },
      {
        probe: { id: 'AUTH_JWT_ALG_NONE', category: 'AUTH_JWT_ALG_NONE' },
        response: { status: 200, body: JSON.stringify({ id: 1 }) }
      },
      {
        probe: { id: 'INJECTION_QUERY_sqli_quote', category: 'ERROR_DISCLOSURE_AND_INJECTION', meta: { canary: 'sqli_quote' } },
        response: { status: 500, body: 'Error: You have an error in your SQL syntax near ...' }
      },
      {
        probe: { id: 'BOUNDARY_BODY_total_-1', category: 'BOUNDARY_NEGATIVE_AND_OVERFLOW', meta: { field: 'total', value: -1 } },
        response: { status: 500, body: 'Internal Server Error' }
      },
      {
        probe: { id: 'SECURITY_HEADERS_PASSIVE', category: 'SECURITY_HEADERS_PASSIVE' },
        response: vulnBaseline
      }
    ]);

    assert.equal(vulnEval.grade, 'F');
    const byCategory = new Map(vulnEval.findings.map((f) => [f.category, f]));
    assert.equal(byCategory.get('BOLA_CROSS_PROFILE').severity, 'CRITICAL');
    assert.equal(byCategory.get('AUTH_JWT_ALG_NONE').severity, 'HIGH');
    assert.equal(byCategory.get('ERROR_DISCLOSURE_AND_INJECTION').severity, 'HIGH');
    assert.equal(byCategory.get('BOUNDARY_NEGATIVE_AND_OVERFLOW').severity, 'MEDIUM');

    const headerSeverities = vulnEval.findings
      .filter((f) => f.category === 'SECURITY_HEADERS_PASSIVE')
      .map((f) => f.id);
    assert.ok(headerSeverities.includes('HEADER_CORS_WILDCARD_CREDENTIALS'));
    assert.ok(headerSeverities.includes('HEADER_MISSING_NOSNIFF'));
    assert.ok(headerSeverities.includes('HEADER_VERBOSE_SERVER'));
    assert.ok(headerSeverities.includes('HEADER_MISSING_HSTS'));
  });
});
