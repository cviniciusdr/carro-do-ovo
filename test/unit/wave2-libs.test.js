'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseEnvContent } = require('../../main/services/env-watcher');
const fi = require('../../renderer/lib/folder-inheritance');
const cg = require('../../renderer/lib/custom-generators');
const mpd = require('../../renderer/lib/multi-profile-diff');
const jq = require('../../renderer/lib/json-query');
const { createSeededRng } = require('../../renderer/lib/prng');

describe('Wave 2 libs (CARD-05..09)', () => {
  it('CARD-05: parses .env syntax with export, quotes, escapes, and comments', () => {
    const vars = parseEnvContent(`
      # comment
      API_URL=https://local.test # inline
      export SECRET_KEY="line1\\nline2"
      SINGLE='a=b=c'
    `);
    assert.equal(vars.API_URL, 'https://local.test');
    assert.equal(vars.SECRET_KEY, 'line1\nline2');
    assert.equal(vars.SINGLE, 'a=b=c');
  });

  it('CARD-06: resolves folder cascade inheritance for Auth, Headers, and Assertions', () => {
    const col = {
      auth: { type: 'bearer', token: 'col-tok' },
      defaultHeaders: [{ key: 'X-App', value: 'ovo', enabled: true }],
      folderAuth: { 'Pagamentos/Pix': { type: 'bearer', token: 'pix-tok' } },
      folderHeaders: {
        Pagamentos: [{ key: 'X-Tenant', value: 't1', enabled: true }],
        'Pagamentos/Pix': [{ key: 'X-Tenant', value: 't2', enabled: true }]
      },
      folderAssertions: {
        Pagamentos: [{ enabled: true, source: 'timeMs', operator: '<=', target: '500' }]
      }
    };
    const req = {
      folder: 'Pagamentos/Pix',
      auth: { type: 'inherit' },
      headers: [{ key: 'X-Req', value: '1', enabled: true }],
      assertions: [{ enabled: true, source: 'status', operator: '==', target: '200' }]
    };
    assert.equal(fi.resolveInheritedAuth(req, col).token, 'pix-tok');
    const hdrs = fi.resolveInheritedHeaders(req, col);
    assert.equal(hdrs.find((h) => h.key === 'X-Tenant').value, 't2');
    assert.equal(hdrs.find((h) => h.key === 'X-App').value, 'ovo');
    const asserts = fi.resolveInheritedAssertions(req, col);
    assert.equal(asserts.length, 2);
  });

  it('CARD-07: custom generators support mask+DV, weighted sequential, and composite templates', () => {
    const rng = createSeededRng(10);
    const maskFn = cg.createCustomGeneratorFn({ token: '$mat', mode: 'mask', pattern: 'MAT-#{YYYY}-#{000000}-#{DV:mod11:2..9}' });
    const out = maskFn(rng, [], { now: () => Date.UTC(2026, 0, 1) });
    assert.match(out, /^MAT-2026-\d{6}-\d$/);

    const seqFn = cg.createCustomGeneratorFn({
      token: '$seq',
      mode: 'weighted',
      sequential: true,
      items: [{ value: 'PIX' }, { value: 'BOLETO' }]
    });
    assert.equal(seqFn(rng), 'PIX');
    assert.equal(seqFn(rng), 'BOLETO');
    assert.equal(seqFn(rng), 'PIX');

    const compFn = cg.createCustomGeneratorFn({
      token: '$comp',
      mode: 'composite',
      template: '{"cpf":"{{$randomCPF}}"}'
    });
    const parsed = JSON.parse(compFn(rng));
    assert.match(parsed.cpf, /^\d{11}$/);
  });

  it('CARD-08: multi-profile diff ignores volatile UUID/ISO fields and reports semantic changes', () => {
    const resA = { status: 200, timeMs: 40, body: JSON.stringify({ id: '550e8400-e29b-41d4-a716-446655440000', ts: '2026-01-01T00:00:00Z', total: 10 }) };
    const resB = { status: 200, timeMs: 90, body: JSON.stringify({ id: '660e8400-e29b-41d4-a716-446655440111', ts: '2026-01-02T00:00:00Z', total: 20 }) };
    const diff = mpd.compareProfileResponses(resA, resB);
    assert.equal(diff.statusMatch, true);
    assert.equal(diff.volatilePaths.length, 2);
    assert.equal(diff.changes.length, 1);
    assert.equal(diff.changes[0].path, 'total');
  });

  it('CARD-09: json-query evaluates filters, projections, pipes, and blocks prototype pollution', () => {
    const data = {
      items: [
        { id: 1, status: 'OK', valor: 50 },
        { id: 2, status: 'ERRO', valor: 150 },
        { id: 3, status: 'ERRO', valor: 250 }
      ]
    };
    assert.deepEqual(jq.evaluateQuery(data, ".items[?status=='ERRO' && valor >= 100].id"), [2, 3]);
    assert.equal(jq.evaluateQuery(data, ".items[?status=='ERRO'].valor | sum()"), 400);
    assert.equal(jq.evaluateQuery(data, ".items[?status=='ERRO'] | length()"), 2);
    assert.equal(jq.evaluateQuery(data, '.__proto__'), undefined);
  });
});
