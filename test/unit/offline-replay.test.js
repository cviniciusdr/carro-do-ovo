'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { upsertOfflineSnapshot, matchOfflineResponse } = require('../../renderer/lib/offline-replay');

describe('offline-replay (F-21)', () => {
  it('records 2xx snapshot, strips Set-Cookie, ignores 5xx and oversized bodies', () => {
    const item = { id: 'req1', name: 'Users', mockExamples: [] };

    const ok = upsertOfflineSnapshot(item, {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json', 'set-cookie': 'sid=secret' },
      body: JSON.stringify({ users: ['Ana'] })
    });
    assert.equal(ok, true);
    assert.equal(item.mockExamples.length, 1);
    assert.equal(item.mockExamples[0].headers['set-cookie'], undefined);

    // 5xx must NOT overwrite good snapshot
    const errRes = upsertOfflineSnapshot(item, {
      status: 500,
      statusText: 'Internal Server Error',
      headers: {},
      body: '{"error":"boom"}'
    });
    assert.equal(errRes, false);
    assert.equal(item.mockExamples[0].status, 200);

    // Oversized body > 512KB ignored
    const bigRes = upsertOfflineSnapshot(item, {
      status: 200,
      headers: {},
      body: 'x'.repeat(600000)
    });
    assert.equal(bigRes, false);

    const matched = matchOfflineResponse(item);
    assert.equal(matched.ok, true);
    assert.equal(matched.status, 200);
    assert.equal(matched.offlineReplay, true);
    assert.match(matched.body, /Ana/);

    assert.equal(matchOfflineResponse({ id: 'empty', mockExamples: [] }), null);
  });
});
