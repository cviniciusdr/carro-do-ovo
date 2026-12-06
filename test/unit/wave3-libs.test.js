'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { computeTotp } = require('../../main/inline-functions');
const { analyzeCorsPreflight } = require('../../renderer/lib/cors-analyzer');
const { parseYaml, stringifyYaml } = require('../../renderer/lib/yaml-lite');
const oa = require('../../renderer/lib/openapi-sync');
const { generateRootCa, generateLeafCert, matchesMitmAllowlist } = require('../../main/services/local-ca');

describe('Wave 3 libs (CARD-10, CARD-11, CARD-14)', () => {
  it('CARD-10: computes RFC 6238 TOTP test vector (ASCII "12345678901234567890" at t=59s)', () => {
    // Base32 of "12345678901234567890" = GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
    const code = computeTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', { digits: 8, period: 30, algorithm: 'sha1', nowMs: 59000 });
    assert.equal(code, '94287082');
  });

  it('CARD-10: analyzes CORS preflight rules including wildcard+credentials block', () => {
    const blocked = analyzeCorsPreflight({
      origin: 'http://localhost:3000',
      method: 'POST',
      requestHeaders: ['X-Custom'],
      withCredentials: true,
      preflightResponse: {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST',
          'access-control-allow-headers': 'Content-Type'
        }
      }
    });
    assert.equal(blocked.passed, false);
    assert.ok(blocked.checks.some((c) => c.rule.includes('Credenciais') && !c.passed));
  });

  it('CARD-11: parses & stringifies OpenAPI YAML and preserves user assertions/scripts on sync', () => {
    const yaml = `
openapi: 3.0.3
info:
  title: Demo API
  version: 1.0.0
servers:
  - url: https://api.demo.local
paths:
  /users/{id}:
    get:
      summary: Buscar usuário
      tags:
        - Users
      responses:
        '200':
          description: OK
`;
    const spec = parseYaml(yaml);
    assert.equal(spec.openapi, '3.0.3');
    assert.equal(spec.servers[0].url, 'https://api.demo.local');
    const existingCol = {
      id: 'c1',
      name: 'Demo',
      items: [
        {
          id: 'r1',
          name: 'Old Name',
          method: 'GET',
          url: 'https://api.demo.local/users/:id',
          assertions: [{ enabled: true, source: 'status', operator: '==', target: '200' }],
          preRequestScript: 'console.log("keep");'
        }
      ]
    };
    const plan = oa.planOpenApiSync(existingCol, spec);
    assert.equal(plan.updated.length, 1);
    const merged = oa.applyOpenApiSync(existingCol, plan);
    assert.equal(merged.items[0].name, 'Buscar usuário');
    assert.equal(merged.items[0].assertions.length, 1);
    assert.equal(merged.items[0].preRequestScript, 'console.log("keep");');
    const exportedYaml = oa.exportCollectionToOpenApi(merged, { format: 'yaml' });
    assert.ok(exportedYaml.includes('openapi: 3.0.3'));
    assert.ok(stringifyYaml(spec).includes('/users/{id}:'));
  });

  it('CARD-14: local-ca generates Root CA + leaf cert and enforces MITM allowlist', () => {
    const ca = generateRootCa();
    assert.ok(ca.certPem.includes('BEGIN CERTIFICATE'));
    const leaf = generateLeafCert({ hostname: 'api.dev.local', caKeyPem: ca.keyPem });
    assert.ok(leaf.cert.includes('BEGIN CERTIFICATE'));
    assert.equal(matchesMitmAllowlist('api.dev.local', ['api.dev.local', '*.staging.local']), true);
    assert.equal(matchesMitmAllowlist('sub.staging.local', ['*.staging.local']), true);
    assert.equal(matchesMitmAllowlist('banco-real.com.br', ['api.dev.local', '*.staging.local']), false);
  });
});
