'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { buildFlatTree, extractPinnedValues } = require('../../renderer/lib/json-tree');

describe('json-tree (F-04)', () => {
  it('builds flat tree for 10,000 objects in < 80ms and supports collapse/expand', () => {
    const big = Array.from({ length: 10000 }, (_, i) => ({ id: i, status: i % 2 === 0 ? 'PAID' : 'PENDING' }));
    const t0 = performance.now();
    const full = buildFlatTree(big, new Set());
    const elapsed = performance.now() - t0;

    assert.ok(full.length > 30000);
    assert.ok(elapsed < 80, `expected < 80ms, got ${elapsed.toFixed(2)}ms`);

    const collapsed = buildFlatTree(big, new Set(['$']));
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].collapsed, true);
    assert.equal(collapsed[0].childCount, 10000);
  });

  it('extracts pinned values and flags changes against previous map', () => {
    const payload = { order: { status: 'PAID', total: 99.5 }, items: [{ sku: 'ABC' }] };
    const first = extractPinnedValues(payload, ['$.order.status', '$.items[0].sku']);
    assert.equal(first.length, 2);
    assert.equal(first[0].formatted, '"PAID"');
    assert.equal(first[0].changed, false);

    const prevMap = { '$.order.status': '"PENDING"', '$.items[0].sku': '"ABC"' };
    const second = extractPinnedValues(payload, ['$.order.status', '$.items[0].sku'], prevMap);
    assert.equal(second[0].changed, true);
    assert.equal(second[0].prevFormatted, '"PENDING"');
    assert.equal(second[1].changed, false);
  });
});
