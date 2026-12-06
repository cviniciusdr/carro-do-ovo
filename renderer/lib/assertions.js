(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.assertions = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const TIMING_KEYS = new Set(['dnsMs', 'connectMs', 'tlsMs', 'ttfbMs', 'downloadMs']);

  function utf8ByteLength(str) {
    const s = String(str ?? '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(s, 'utf8');
    return s.length;
  }

  function toFiniteNumber(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    if (typeof val === 'string') {
      if (val.trim() === '') return NaN;
      const num = Number(val);
      return Number.isFinite(num) ? num : NaN;
    }
    return NaN;
  }

  function getByPath(obj, pathExpr) {
    if (!obj || !pathExpr) return undefined;
    const parts = String(pathExpr).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let current = obj;
    for (const part of parts) {
      if (UNSAFE_KEYS.has(String(part))) return undefined;
      if (current == null || typeof current !== 'object') return undefined;
      current = current[part];
    }
    return current;
  }

  function resolveResponseSourceValue(response, parsedJson, sourceExpr, dbContext = null) {
    const src = String(sourceExpr || '').trim();
    if (src === 'status') return response?.status;
    if (src === 'grpcStatus') return response?.grpcStatusName;
    if (src === 'timeMs') return response?.timeMs;
    if (src === 'sizeBytes') {
      if (!response || typeof response !== 'object') return undefined;
      const explicit = toFiniteNumber(response.sizeBytes);
      if (!Number.isNaN(explicit)) return explicit;
      if (response.body === undefined || response.body === null) return 0;
      return utf8ByteLength(response.body);
    }
    if (src === 'body') return response?.body;
    if (src.startsWith('timings.')) {
      const key = src.slice('timings.'.length);
      if (!TIMING_KEYS.has(key)) return undefined;
      const val = response?.timings?.[key];
      return val === null || val === undefined ? undefined : val;
    }
    if (src.startsWith('header.')) {
      const hName = src.slice('header.'.length).toLowerCase();
      const headers = response?.headers || {};
      const matchKey = Object.keys(headers).find((k) => k.toLowerCase() === hName);
      return matchKey ? headers[matchKey] : undefined;
    }
    if (src.startsWith('json.')) {
      return getByPath(parsedJson, src.slice('json.'.length));
    }
    if (src.startsWith('dbResult.') || src.startsWith('db.')) {
      const subPath = src.startsWith('dbResult.') ? src.slice('dbResult.'.length) : src.slice('db.'.length);
      const lastDb = dbContext?.dbResult || response?.dbResult || null;
      return getByPath(lastDb, subPath);
    }
    if (src.startsWith('dbResults.')) {
      const subPath = src.slice('dbResults.'.length);
      const namedDb = dbContext?.dbResults || response?.dbResults || null;
      return getByPath(namedDb, subPath);
    }
    return undefined;
  }

  function evaluateAssertions(assertions, response, parsedJson, dbContext = null) {
    const results = [];
    for (const rule of assertions || []) {
      if (!rule || rule.enabled === false) continue;
      const actual = resolveResponseSourceValue(response, parsedJson, rule.source, dbContext);
      const target = rule.target;
      let passed = false;

      // Timing que não existe (ex.: TLS em HTTP) não reprova o budget herdado da Collection.
      if (rule.origin === 'collection-budget' && actual === undefined) {
        results.push({ source: rule.source, operator: rule.operator, target, actual: 'n/a', passed: true });
        continue;
      }

      switch (rule.operator) {
        case '==':
          passed = String(actual) === String(target);
          break;
        case '!=':
          passed = String(actual) !== String(target);
          break;
        case 'contains':
          passed = actual !== undefined && String(actual).includes(String(target));
          break;
        case 'exists':
          passed = actual !== undefined && actual !== null && actual !== '';
          break;
        case '>': {
          const a = toFiniteNumber(actual);
          const t = toFiniteNumber(target);
          passed = !Number.isNaN(a) && !Number.isNaN(t) && a > t;
          break;
        }
        case '>=': {
          const a = toFiniteNumber(actual);
          const t = toFiniteNumber(target);
          passed = !Number.isNaN(a) && !Number.isNaN(t) && a >= t;
          break;
        }
        case '<': {
          const a = toFiniteNumber(actual);
          const t = toFiniteNumber(target);
          passed = !Number.isNaN(a) && !Number.isNaN(t) && a < t;
          break;
        }
        case '<=': {
          const a = toFiniteNumber(actual);
          const t = toFiniteNumber(target);
          passed = !Number.isNaN(a) && !Number.isNaN(t) && a <= t;
          break;
        }
        default:
          passed = false;
      }

      results.push({
        source: rule.source,
        operator: rule.operator,
        target,
        actual: actual === undefined ? 'undefined' : typeof actual === 'object' ? JSON.stringify(actual) : String(actual),
        passed
      });
    }
    return results;
  }

  return {
    resolveResponseSourceValue,
    evaluateAssertions
  };
});
