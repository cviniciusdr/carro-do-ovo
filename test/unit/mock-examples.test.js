'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildExample, MAX_EXAMPLES } = require('../../renderer/lib/mock-examples');
const { collectionsToMarkdown, collectionsToHtml } = require('../../renderer/lib/api-docs');
const { inferIr, mergeNodes } = require('../../renderer/lib/schema-ir');
const { restore } = require('../../renderer/lib/trash');

describe('mock examples (FUT-14)', () => {
  it('drops sensitive headers and enforces limits', () => {
    const res = buildExample({ status: 201, headers: { 'Set-Cookie': 'a=1', Authorization: 'x', 'Content-Type': 'application/json' }, body: '{}' }, ' ok ');
    assert.deepEqual(res.example.headers.map((h) => h.key), ['Content-Type']);
    assert.equal(res.example.name, 'ok');
    assert.equal(res.example.isDefault, true);
    assert.equal(buildExample({}, 'x', new Array(MAX_EXAMPLES).fill({})).ok, false);
    assert.equal(buildExample({ body: 'a'.repeat(1024 * 1024 + 1) }, 'x').ok, false);
  });

  it('docs list examples, escaped', () => {
    const cols = [{ name: 'c', items: [{ name: 'r', mockExamples: [{ name: '<b>', status: 200, body: '<script>```' }] }] }];
    assert.match(collectionsToMarkdown(cols), /````\n<script>```\n````/);
    const html = collectionsToHtml(cols);
    assert.ok(html.includes('&lt;script&gt;') && !html.includes('<script>'));
  });

  it('merging examples marks missing field optional', () => {
    const ir = mergeNodes([inferIr({ a: 1, b: 2 }), inferIr({ a: 1 })]);
    assert.deepEqual(ir.fields.map((f) => [f.name, f.optional]), [['a', false], ['b', true]]);
  });

  it('trash restores an example without creating a second default', () => {
    const item = { id: 'i', mockExamples: [{ id: 'b', isDefault: true }] };
    const state = { collections: [{ id: 'c', items: [item] }] };
    const res = restore(state, { type: 'mockExample', item: { id: 'a', isDefault: true }, origin: { collectionId: 'c', itemId: 'i', index: 0 } });
    assert.equal(res.ok, true);
    assert.deepEqual(item.mockExamples.map((e) => [e.id, e.isDefault]), [['a', false], ['b', true]]);
  });
});
