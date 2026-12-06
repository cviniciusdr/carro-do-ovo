'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { withCollectionBudget } = require('../../renderer/lib/perf-budget');
const { evaluateAssertions } = require('../../renderer/lib/assertions');
const { createLoadRunner } = require('../../main/services/load-runner');

describe('perf-budget (FUT-15)', () => {
  it('request assertion overrides collection budget; invalid values ignored', () => {
    const own = [{ source: 'timeMs', operator: '<=', target: '900' }];
    const out = withCollectionBudget(own, { timeMs: 100, sizeBytes: 10, ttfbMs: 1.5, dnsMs: -1 });
    assert.deepEqual(out.map((a) => `${a.source} ${a.target}`), ['timeMs 900', 'sizeBytes 10']);
    assert.equal(withCollectionBudget(own, null), own);
  });

  it('missing timing passes only for collection budget; exact limit passes', () => {
    const response = { timeMs: 100, timings: { tlsMs: null } };
    const results = evaluateAssertions(withCollectionBudget([], { tlsMs: 5, timeMs: 100 }), response, null);
    assert.ok(results.every((r) => r.passed));
    assert.equal(evaluateAssertions([{ source: 'timings.tlsMs', operator: '<=', target: '5' }], response, null)[0].passed, false);
  });

  it('load runner reports p95 budget', async () => {
    const runner = createLoadRunner({ httpEngine: { executeHttpRequest: async () => ({ ok: true, status: 200, timeMs: 50 }) } });
    const res = await runner.start({ spec: { url: 'http://x' }, iterations: 3, concurrency: 1, budget: { p95Ms: 10 } });
    assert.equal(res.budget.passed, false);
    assert.equal(res.budget.actual, 50);
  });
});
