'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const perfTrend = require('../../renderer/lib/perf-trend');
const { analyzeHistoryTrend, renderSparklineSvg } = perfTrend;

describe('perf-trend', () => {
  it('handles empty, non-array, and invalid history entries safely', () => {
    const empty = analyzeHistoryTrend([], { status: 200, timeMs: 100 });
    assert.deepEqual(empty, { points: [], medianMs: 0, p95Ms: 0, deltaPct: 0, regressed: false });

    const nonArray = analyzeHistoryTrend(null, null);
    assert.deepEqual(nonArray, { points: [], medianMs: 0, p95Ms: 0, deltaPct: 0, regressed: false });

    const badEntries = analyzeHistoryTrend(
      [
        { status: 0, timeMs: 100 },
        { status: -1, timeMs: 50 },
        { status: 200, timeMs: null },
        { status: 200, timeMs: '' },
        { status: 200, timeMs: NaN },
        { status: 200, timeMs: Infinity },
        { status: 200, timeMs: -5 }
      ],
      { status: 200, timeMs: 200 }
    );
    assert.deepEqual(badEntries, { points: [], medianMs: 0, p95Ms: 0, deltaPct: 0, regressed: false });
  });

  it('filters out status <= 0 while preserving valid 2xx/4xx/5xx and 0ms latencies', () => {
    const res = analyzeHistoryTrend(
      [
        { status: 0, timeMs: 999 },
        { status: 200, timeMs: 0 },
        { status: 404, timeMs: 20 },
        { status: 500, timeMs: 40 }
      ],
      { status: 200, timeMs: 30 }
    );
    assert.deepEqual(res.points, [0, 20, 40]);
    assert.equal(res.medianMs, 20);
    assert.equal(res.p95Ms, 40);
    assert.equal(res.deltaPct, 50);
    assert.equal(res.regressed, false);
  });

  it('normalizes newest-first tab.history (unshift) into chronological order and respects windowSize', () => {
    // Newest first: 120ms (t=12) down to 10ms (t=1)
    const unshifted = [];
    for (let i = 12; i >= 1; i--) {
      unshifted.push({
        status: 200,
        timeMs: i * 10,
        timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
      });
    }

    const res = analyzeHistoryTrend(unshifted, { status: 200, timeMs: 120 }, { windowSize: 10 });
    assert.deepEqual(res.points, [30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    assert.equal(res.medianMs, 75);
    assert.equal(res.p95Ms, 120);
  });

  it('preserves tie order for reverse-chronological equal-millisecond timestamps', () => {
    const ts = '2026-01-01T00:00:00.000Z';
    const tsOlder = '2025-12-31T23:59:59.000Z';
    // Unshifted newest first: C (100ms, ts), B (200ms, ts), A (300ms, tsOlder)
    const res = analyzeHistoryTrend(
      [
        { status: 200, timeMs: 100, timestamp: ts },
        { status: 200, timeMs: 200, timestamp: ts },
        { status: 200, timeMs: 300, timestamp: tsOlder }
      ],
      { status: 200, timeMs: 100 }
    );
    assert.deepEqual(res.points, [300, 200, 100]);
  });

  it('computes arithmetic median and nearest-rank p95', () => {
    // 20 entries: 10, 20, ..., 200
    const entries = Array.from({ length: 20 }, (_, i) => ({ status: 200, timeMs: (i + 1) * 10 }));
    const res = analyzeHistoryTrend(entries, { status: 200, timeMs: 105 }, { windowSize: 20 });
    assert.equal(res.medianMs, 105);
    assert.equal(res.p95Ms, 190);
    assert.equal(res.deltaPct, 0);
  });

  it('guards deltaPct when medianMs is 0 or currentResponse is invalid/error', () => {
    const zeroMedian = analyzeHistoryTrend(
      [
        { status: 200, timeMs: 0 },
        { status: 200, timeMs: 0 },
        { status: 200, timeMs: 0 }
      ],
      { status: 200, timeMs: 200 }
    );
    assert.equal(zeroMedian.deltaPct, 0);
    assert.equal(zeroMedian.regressed, true);

    const errCurrent = analyzeHistoryTrend(
      [
        { status: 200, timeMs: 100 },
        { status: 200, timeMs: 100 },
        { status: 200, timeMs: 100 }
      ],
      { status: 0, timeMs: 500 }
    );
    assert.equal(errCurrent.deltaPct, 0);
    assert.equal(errCurrent.regressed, false);
  });

  it('enforces exact regression boundary rules', () => {
    // Fewer than 3 points -> false
    assert.equal(
      analyzeHistoryTrend(
        [{ status: 200, timeMs: 50 }, { status: 200, timeMs: 50 }],
        { status: 200, timeMs: 500 }
      ).regressed,
      false
    );

    // Exactly 150ms (must be > 150) -> false
    assert.equal(
      analyzeHistoryTrend(
        [{ status: 200, timeMs: 50 }, { status: 200, timeMs: 50 }, { status: 200, timeMs: 50 }],
        { status: 200, timeMs: 150 }
      ).regressed,
      false
    );

    // Exactly 1.5x median (300 === 200 * 1.5, must be >) -> false
    assert.equal(
      analyzeHistoryTrend(
        [{ status: 200, timeMs: 200 }, { status: 200, timeMs: 200 }, { status: 200, timeMs: 200 }],
        { status: 200, timeMs: 300 }
      ).regressed,
      false
    );

    // 151ms > 150 and > 100 * 1.5 -> true, deltaPct: 51
    const r1 = analyzeHistoryTrend(
      [{ status: 200, timeMs: 100 }, { status: 200, timeMs: 100 }, { status: 200, timeMs: 100 }],
      { status: 200, timeMs: 151 }
    );
    assert.equal(r1.regressed, true);
    assert.equal(r1.deltaPct, 51);

    // 301ms > 200 * 1.5 -> true
    const r2 = analyzeHistoryTrend(
      [{ status: 200, timeMs: 200 }, { status: 200, timeMs: 200 }, { status: 200, timeMs: 200 }],
      { status: 200, timeMs: 301 }
    );
    assert.equal(r2.regressed, true);
  });

  it('renders valid SVG sparklines for 0, 1, 2, 10, flat, and non-finite points', () => {
    const svg0 = renderSparklineSvg([]);
    assert.match(svg0, /^<svg[^>]*><\/svg>$/);
    assert.equal(svg0.includes('NaN'), false);

    const svg1 = renderSparklineSvg([42]);
    assert.match(svg1, /<polyline[^>]*points="[^"]+"[^>]*\/>/);
    assert.match(svg1, /<circle[^>]*fill="currentColor"/);
    assert.equal(svg1.includes('NaN'), false);

    const svg2 = renderSparklineSvg([10, 50]);
    assert.match(svg2, /stroke="currentColor"/);
    assert.equal(svg2.includes('NaN'), false);

    const pts10 = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const svg10 = renderSparklineSvg(pts10, { width: 68, height: 18 });
    const matchPoints = svg10.match(/points="([^"]+)"/);
    assert.ok(matchPoints);
    const pairs = matchPoints[1].split(' ').map((p) => p.split(',').map(Number));
    assert.equal(pairs.length, 10);
    // Lowest latency (first) has largest y (bottom); highest latency (last) has smallest y (top)
    assert.ok(pairs[0][1] > pairs[9][1]);
    assert.match(svg10, new RegExp(`<circle cx="${pairs[9][0]}" cy="${pairs[9][1]}"`));

    const svgFlat = renderSparklineSvg([120, 120, 120, 120], { width: 68, height: 18 });
    assert.equal(svgFlat.includes('NaN'), false);
    assert.match(svgFlat, /cy="9"/);

    const svgDirty = renderSparklineSvg([100, NaN, null, undefined, 'abc', 200]);
    assert.equal(svgDirty.includes('NaN'), false);
    const dirtyPairs = svgDirty.match(/points="([^"]+)"/)[1].split(' ');
    assert.equal(dirtyPairs.length, 2);
  });

  it('exposes window.CDO.perfTrend in browser UMD context', () => {
    const code = fs.readFileSync(path.resolve(__dirname, '../../renderer/lib/perf-trend.js'), 'utf8');
    const context = { globalThis: {} };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    assert.equal(typeof context.CDO.perfTrend.analyzeHistoryTrend, 'function');
    assert.equal(typeof context.CDO.perfTrend.renderSparklineSvg, 'function');
  });
});
