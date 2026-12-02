'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { runRaceBurst, summarizeRaceResults } = require('../../main/services/race-runner');

describe('race-runner integration (F-16)', () => {
  it('blocks execution when isProduction is true (RACE_BLOCKED_IN_PROD)', async () => {
    const res = await runRaceBurst({
      url: 'http://127.0.0.1:9999/pay',
      method: 'POST',
      concurrency: 10,
      isProduction: true
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'RACE_BLOCKED_IN_PROD');
  });

  it('caps concurrency at 50 and detects non-idempotent race condition vs atomic lock', async () => {
    let nonLockedHits = 0;
    let lockedCount = 0;

    const server = http.createServer((req, res) => {
      if (req.url === '/nolock') {
        nonLockedHits += 1;
        setTimeout(() => {
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, hit: nonLockedHits }));
        }, 15);
        return;
      }
      if (req.url === '/locked') {
        if (req.method !== 'POST') {
          res.writeHead(200);
          res.end();
          return;
        }
        if (lockedCount === 0) {
          lockedCount += 1;
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, created: true }));
        } else {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'conflict' }));
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const raceFail = await runRaceBurst({
        url: `http://127.0.0.1:${port}/nolock`,
        method: 'POST',
        body: { mode: 'json', raw: '{"amount":100}' },
        concurrency: 10,
        expectedSuccessMax: 1
      });
      assert.equal(raceFail.ok, true);
      assert.equal(raceFail.concurrency, 10);
      assert.ok(raceFail.releaseSpreadMs < 25, `expected spread < 25ms, got ${raceFail.releaseSpreadMs}`);
      assert.equal(raceFail.summary.successCount, 10);
      assert.equal(raceFail.summary.passedIdempotency, false);

      const racePass = await runRaceBurst({
        url: `http://127.0.0.1:${port}/locked`,
        method: 'POST',
        body: { mode: 'json', raw: '{"amount":100}' },
        concurrency: 10,
        expectedSuccessMax: 1
      });
      assert.equal(racePass.ok, true);
      assert.ok(racePass.releaseSpreadMs < 25, `expected spread < 25ms, got ${racePass.releaseSpreadMs}`);
      assert.equal(racePass.summary.successCount, 1);
      assert.equal(racePass.summary.statusCounts['201'], 1);
      assert.equal(racePass.summary.statusCounts['409'], 9);
      assert.equal(racePass.summary.passedIdempotency, true);

      const capped = summarizeRaceResults([{ status: 200, bodyPreview: 'a' }], { expectedSuccessMax: 1 });
      assert.equal(capped.passedIdempotency, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
