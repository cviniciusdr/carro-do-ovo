'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateAssertions, resolveResponseSourceValue } = require('../../renderer/lib/assertions');

describe('assertions', () => {
  it('evaluates status, header, json path, and operators', () => {
    const response = {
      status: 201,
      timeMs: 45,
      headers: { 'Content-Type': 'application/json' },
      body: '{"id":10,"name":"Carteiro"}'
    };
    const parsedJson = { id: 10, name: 'Carteiro' };

    const results = evaluateAssertions(
      [
        { source: 'status', operator: '==', target: '201', enabled: true },
        { source: 'timeMs', operator: '<', target: '100', enabled: true },
        { source: 'header.content-type', operator: 'contains', target: 'json', enabled: true },
        { source: 'json.id', operator: 'exists', target: '', enabled: true },
        { source: 'json.name', operator: '!=', target: 'Outro', enabled: true },
        { source: 'status', operator: '==', target: '500', enabled: false }
      ],
      response,
      parsedJson
    );

    assert.equal(results.length, 5);
    assert.equal(results.every((r) => r.passed), true);
  });

  it('resolves sizeBytes preferring explicit finite value and falling back to UTF-8 length', () => {
    assert.equal(resolveResponseSourceValue({ sizeBytes: 0, body: 'abc' }, null, 'sizeBytes'), 0);
    assert.equal(resolveResponseSourceValue({ sizeBytes: 42, body: 'abc' }, null, 'sizeBytes'), 42);
    assert.equal(resolveResponseSourceValue({ body: 'olá' }, null, 'sizeBytes'), 4);
    assert.equal(resolveResponseSourceValue({ sizeBytes: NaN, body: 'olá' }, null, 'sizeBytes'), 4);
    assert.equal(resolveResponseSourceValue({ body: null }, null, 'sizeBytes'), 0);
    assert.equal(resolveResponseSourceValue(null, null, 'sizeBytes'), undefined);
  });

  it('resolves timings.* preserving 0 and mapping null/undefined/unknown to undefined', () => {
    const response = {
      timings: {
        dnsMs: 0,
        connectMs: 12,
        tlsMs: null,
        ttfbMs: 85,
        downloadMs: undefined,
        totalMs: 97
      }
    };

    assert.equal(resolveResponseSourceValue(response, null, 'timings.dnsMs'), 0);
    assert.equal(resolveResponseSourceValue(response, null, 'timings.connectMs'), 12);
    assert.equal(resolveResponseSourceValue(response, null, 'timings.tlsMs'), undefined);
    assert.equal(resolveResponseSourceValue(response, null, 'timings.ttfbMs'), 85);
    assert.equal(resolveResponseSourceValue(response, null, 'timings.downloadMs'), undefined);
    assert.equal(resolveResponseSourceValue(response, null, 'timings.totalMs'), undefined);
    assert.equal(resolveResponseSourceValue(response, null, 'timings.unknown'), undefined);
  });

  it('evaluates <= and >= operators including boundary equality', () => {
    const response = {
      status: 200,
      timeMs: 100,
      sizeBytes: 1024,
      timings: { ttfbMs: 50, dnsMs: 0 },
      body: '{}'
    };

    const results = evaluateAssertions(
      [
        { source: 'timeMs', operator: '<=', target: '100', enabled: true },
        { source: 'timeMs', operator: '>=', target: '100', enabled: true },
        { source: 'sizeBytes', operator: '<=', target: '1024', enabled: true },
        { source: 'timings.ttfbMs', operator: '<', target: '200', enabled: true },
        { source: 'timings.dnsMs', operator: '>=', target: '0', enabled: true },
        { source: 'timeMs', operator: '<=', target: '99', enabled: true },
        { source: 'timeMs', operator: '>=', target: '101', enabled: true }
      ],
      response,
      {}
    );

    assert.equal(results[0].passed, true);
    assert.equal(results[1].passed, true);
    assert.equal(results[2].passed, true);
    assert.equal(results[3].passed, true);
    assert.equal(results[4].passed, true);
    assert.equal(results[5].passed, false);
    assert.equal(results[6].passed, false);
  });

  it('fails numeric operators safely when actual or target is undefined, NaN, or non-numeric', () => {
    const response = {
      status: 200,
      timeMs: 100,
      timings: { tlsMs: null },
      body: '{"blank":"","bool":false,"txt":"abc"}'
    };
    const parsedJson = { blank: '', bool: false, txt: 'abc', inf: Infinity };

    const results = evaluateAssertions(
      [
        { source: 'timings.tlsMs', operator: '<=', target: '50', enabled: true },
        { source: 'json.missing', operator: '<', target: '10', enabled: true },
        { source: 'json.blank', operator: '<=', target: '0', enabled: true },
        { source: 'json.bool', operator: '<=', target: '1', enabled: true },
        { source: 'json.txt', operator: '>=', target: '0', enabled: true },
        { source: 'json.inf', operator: '>', target: '0', enabled: true },
        { source: 'timeMs', operator: '<=', target: '', enabled: true },
        { source: 'timeMs', operator: '>=', target: 'not-a-number', enabled: true }
      ],
      response,
      parsedJson
    );

    assert.equal(results[0].actual, 'undefined');
    assert.equal(results[1].actual, 'undefined');
    for (const r of results) {
      assert.equal(r.passed, false, `Expected failure for ${r.source} ${r.operator} ${r.target}`);
    }
  });
});
