(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.mockExamples = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_EXAMPLES = 20;
  const MAX_BODY_BYTES = 1024 * 1024;
  const DROPPED_HEADERS = new Set([
    'content-length', 'transfer-encoding', 'connection',
    'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key'
  ]);

  function sanitizeHeaders(headers) {
    return Object.entries(headers || {})
      .filter(([k]) => !DROPPED_HEADERS.has(String(k).toLowerCase()))
      .map(([key, value]) => ({ key, value: Array.isArray(value) ? value.join(', ') : String(value), enabled: true }));
  }

  // Devolve { ok, example } ou { ok: false, reason } sem mexer em `existing`.
  function buildExample(response, name, existing = [], { id, now = Date.now() } = {}) {
    if (existing.length >= MAX_EXAMPLES) return { ok: false, reason: `Limite de ${MAX_EXAMPLES} exemplos por request.` };
    const binary = response?.bodyEncoding === 'base64';
    const body = binary ? '' : String(response?.body || '');
    if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return { ok: false, reason: 'Body maior que 1 MB: exemplo não salvo.' };
    return {
      ok: true,
      binary,
      example: {
        id: id || `mock_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name: String(name || '').trim() || `Exemplo ${existing.length + 1}`,
        status: Number(response?.status) || 200,
        headers: sanitizeHeaders(response?.headers),
        body,
        delayMs: 0,
        isDefault: existing.length === 0,
        savedAt: new Date(now).toISOString()
      }
    };
  }

  return { MAX_EXAMPLES, MAX_BODY_BYTES, sanitizeHeaders, buildExample };
});
