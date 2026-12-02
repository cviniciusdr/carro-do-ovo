(function (root) {
  'use strict';

  const OFFLINE_SNAPSHOT_ID = '__offline_latest__';
  const OFFLINE_SNAPSHOT_NAME = 'Snapshot Offline Automático';
  const DEFAULT_MAX_BYTES = 524288;
  const SENSITIVE_RESPONSE_HEADERS = new Set([
    'set-cookie',
    'set-cookie2',
    'authorization',
    'proxy-authenticate',
    'www-authenticate'
  ]);

  function utf8Bytes(str) {
    const s = String(str || '');
    if (typeof Buffer === 'function') return Buffer.byteLength(s, 'utf8');
    return new TextEncoder().encode(s).length;
  }

  function sanitizeHeadersForOffline(headers) {
    const out = {};
    if (!headers || typeof headers !== 'object') return out;
    if (Array.isArray(headers)) {
      for (const h of headers) {
        if (!h || !h.key) continue;
        const lower = String(h.key).toLowerCase();
        if (SENSITIVE_RESPONSE_HEADERS.has(lower)) continue;
        out[String(h.key)] = String(h.value ?? '');
      }
      return out;
    }
    for (const [k, v] of Object.entries(headers)) {
      const lower = String(k).toLowerCase();
      if (SENSITIVE_RESPONSE_HEADERS.has(lower)) continue;
      out[k] = v;
    }
    return out;
  }

  function upsertOfflineSnapshot(item, response, options = {}) {
    if (!item || typeof item !== 'object' || !response || typeof response !== 'object') return false;
    const status = Number(response.status || 0);
    if (status < 200 || status >= 300) return false;
    if (response.isBinary) return false;

    const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_BYTES;
    const bodyStr = typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? '');
    if (utf8Bytes(bodyStr) > maxBytes) return false;

    if (!Array.isArray(item.mockExamples)) {
      item.mockExamples = [];
    }

    const entry = {
      id: OFFLINE_SNAPSHOT_ID,
      name: OFFLINE_SNAPSHOT_NAME,
      isOfflineSnapshot: true,
      status,
      statusText: String(response.statusText || 'OK'),
      headers: sanitizeHeadersForOffline(response.headers),
      body: bodyStr,
      updatedAt: new Date().toISOString()
    };

    const idx = item.mockExamples.findIndex((ex) => ex && (ex.id === OFFLINE_SNAPSHOT_ID || ex.isOfflineSnapshot === true));
    if (idx >= 0) {
      item.mockExamples[idx] = entry;
    } else {
      item.mockExamples.push(entry);
    }
    return true;
  }

  function matchOfflineResponse(item) {
    if (!item || !Array.isArray(item.mockExamples) || item.mockExamples.length === 0) {
      return null;
    }
    const snap =
      item.mockExamples.find((ex) => ex && (ex.isOfflineSnapshot === true || ex.id === OFFLINE_SNAPSHOT_ID)) ||
      item.mockExamples.find((ex) => ex && ex.isDefault === true) ||
      item.mockExamples[0];
    if (!snap) return null;

    const body = typeof snap.body === 'string' ? snap.body : JSON.stringify(snap.body ?? '');
    return {
      ok: true,
      offlineReplay: true,
      status: Number(snap.status || 200),
      statusText: String(snap.statusText || 'OK (Offline Replay)'),
      headers: snap.headers && typeof snap.headers === 'object' ? { ...snap.headers } : {},
      body,
      timeMs: 1,
      sizeBytes: utf8Bytes(body),
      timings: { dnsMs: 0, connectMs: 0, tlsMs: null, ttfbMs: 1, downloadMs: 0 }
    };
  }

  const api = {
    upsertOfflineSnapshot,
    matchOfflineResponse,
    sanitizeHeadersForOffline,
    OFFLINE_SNAPSHOT_ID,
    DEFAULT_MAX_BYTES
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.offlineReplay = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
