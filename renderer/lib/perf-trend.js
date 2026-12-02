(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.perfTrend = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function toValidNumber(val, { allowZero = true } = {}) {
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return null;
      return allowZero ? (val >= 0 ? val : null) : (val > 0 ? val : null);
    }
    if (typeof val === 'string') {
      if (val.trim() === '') return null;
      const n = Number(val);
      if (!Number.isFinite(n)) return null;
      return allowZero ? (n >= 0 ? n : null) : (n > 0 ? n : null);
    }
    return null;
  }

  function toValidTimestamp(ts) {
    if (ts === null || ts === undefined || typeof ts === 'boolean') return null;
    if (typeof ts === 'number') return Number.isFinite(ts) ? ts : null;
    if (typeof ts === 'string') {
      if (ts.trim() === '') return null;
      const parsed = Date.parse(ts);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  function normalizeChronologicalOrder(entries) {
    if (entries.length <= 1) return entries;
    let firstValidIdx = -1;
    let lastValidIdx = -1;
    let validCount = 0;

    for (let i = 0; i < entries.length; i++) {
      if (entries[i].ts !== null) {
        if (firstValidIdx === -1) firstValidIdx = i;
        lastValidIdx = i;
        validCount += 1;
      }
    }

    if (validCount < 2) {
      return entries;
    }

    const work = entries.slice();
    if (work[firstValidIdx].ts > work[lastValidIdx].ts) {
      work.reverse();
    }

    // Fill any missing timestamps from neighbors so comparator is transitive and stable.
    let firstKnownTs = 0;
    for (let i = 0; i < work.length; i++) {
      if (work[i].ts !== null) {
        firstKnownTs = work[i].ts;
        break;
      }
    }
    let lastKnownTs = firstKnownTs;
    for (let i = 0; i < work.length; i++) {
      if (work[i].ts !== null) {
        lastKnownTs = work[i].ts;
        work[i].sortTs = work[i].ts;
      } else {
        work[i].sortTs = lastKnownTs;
      }
    }

    work.sort((a, b) => a.sortTs - b.sortTs);
    return work;
  }

  function computeMedian(sorted) {
    if (sorted.length === 0) return 0;
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function computePercentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
  }

  function analyzeHistoryTrend(historyEntries, currentResponse, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    let windowSize = 10;
    if (opts.windowSize === 0) {
      windowSize = 0;
    } else {
      const parsedWin = toValidNumber(opts.windowSize, { allowZero: false });
      if (parsedWin !== null) windowSize = Math.floor(parsedWin);
    }

    const rawEntries = Array.isArray(historyEntries) ? historyEntries : [];
    const kept = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const entry = rawEntries[i];
      if (!entry || typeof entry !== 'object') continue;
      const status = toValidNumber(entry.status ?? entry.response?.status, { allowZero: false });
      if (status === null) continue;
      const timeMs = toValidNumber(entry.timeMs ?? entry.response?.timeMs, { allowZero: true });
      if (timeMs === null) continue;
      const ts = toValidTimestamp(entry.timestamp ?? entry.response?.timestamp);
      kept.push({ timeMs, ts, sortTs: 0 });
    }

    const ordered = normalizeChronologicalOrder(kept);
    const windowed = windowSize > 0 ? ordered.slice(-windowSize) : [];
    const points = windowed.map((e) => e.timeMs);

    const sorted = points.slice().sort((a, b) => a - b);
    const medianMs = computeMedian(sorted);
    const p95Ms = computePercentile(sorted, 95);

    const curObj = currentResponse && typeof currentResponse === 'object' ? currentResponse : null;
    const curTime = curObj ? toValidNumber(curObj.timeMs, { allowZero: true }) : null;
    const curStatus = curObj
      ? (curObj.status === undefined ? 200 : toValidNumber(curObj.status, { allowZero: false }))
      : null;
    const hasValidCurrent = curTime !== null && curStatus !== null && curStatus > 0;

    let deltaPct = 0;
    if (hasValidCurrent && points.length > 0 && medianMs > 0) {
      deltaPct = Math.round(((curTime - medianMs) / medianMs) * 100) || 0;
    }

    const regressed = Boolean(
      hasValidCurrent &&
      points.length >= 3 &&
      curTime > 150 &&
      curTime > medianMs * 1.5
    );

    return {
      points,
      medianMs,
      p95Ms,
      deltaPct,
      regressed
    };
  }

  function fmtCoord(n) {
    return Number(n.toFixed(2));
  }

  function renderSparklineSvg(points, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const w = toValidNumber(opts.width, { allowZero: false }) ?? 68;
    const h = toValidNumber(opts.height, { allowZero: false }) ?? 18;

    const rawPoints = Array.isArray(points) ? points : [];
    const pts = [];
    for (let i = 0; i < rawPoints.length; i++) {
      const n = toValidNumber(rawPoints[i], { allowZero: true });
      if (n !== null) pts.push(n);
    }

    const openTag = `<svg class="cdo-sparkline" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">`;
    if (pts.length === 0) {
      return `${openTag}</svg>`;
    }

    const pad = Math.min(2, w / 4, h / 4);
    const innerW = Math.max(1, w - pad * 2);
    const innerH = Math.max(1, h - pad * 2);

    if (pts.length === 1) {
      const midY = fmtCoord(h / 2);
      const y1 = fmtCoord(h / 2 + 0.01);
      const x1 = fmtCoord(pad);
      const x2 = fmtCoord(w - pad);
      return `${openTag}<polyline fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" points="${x1},${y1} ${x2},${midY}" /><circle cx="${x2}" cy="${midY}" r="2" fill="currentColor" /></svg>`;
    }

    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min;
    const mapped = pts.map((v, i) => {
      const x = fmtCoord(pad + (i / (pts.length - 1)) * innerW);
      const y = span === 0
        ? fmtCoord(h / 2 + (i === 0 ? 0.01 : 0))
        : fmtCoord(pad + innerH - ((v - min) / span) * innerH);
      return { x, y };
    });

    const coords = mapped.map((p) => `${p.x},${p.y}`).join(' ');
    const last = mapped[mapped.length - 1];
    return `${openTag}<polyline fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" points="${coords}" /><circle cx="${last.x}" cy="${last.y}" r="2" fill="currentColor" /></svg>`;
  }

  return {
    analyzeHistoryTrend,
    renderSparklineSvg
  };
});
