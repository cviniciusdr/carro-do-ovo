(function (root, factory) {
  const jsonDiffLib = typeof require === 'function' ? require('./json-diff') : root.CDO?.jsonDiff;
  const api = factory(jsonDiffLib);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.multiProfileDiff = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (jsonDiffLib) {
  'use strict';

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

  function isVolatileValue(v) {
    if (typeof v !== 'string') return false;
    return UUID_RE.test(v) || ISO_RE.test(v);
  }

  function detectVolatilePaths(objA, objB, prefix = '', out = []) {
    if (objA === objB) return out;
    if (typeof objA !== typeof objB) return out;
    if (Array.isArray(objA) && Array.isArray(objB)) {
      const len = Math.min(objA.length, objB.length, 50);
      for (let i = 0; i < len; i++) detectVolatilePaths(objA[i], objB[i], `${prefix}[${i}]`, out);
      return out;
    }
    if (objA && objB && typeof objA === 'object') {
      for (const k of Object.keys(objA)) {
        if (!Object.prototype.hasOwnProperty.call(objB, k)) continue;
        const path = prefix ? `${prefix}.${k}` : k;
        if (isVolatileValue(objA[k]) && isVolatileValue(objB[k]) && objA[k] !== objB[k]) {
          out.push(path);
        } else if (typeof objA[k] === 'object') {
          detectVolatilePaths(objA[k], objB[k], path, out);
        }
      }
    }
    return out;
  }

  function compareProfileResponses(resA, resB, { ignoreVolatile = true, extraIgnorePaths = '' } = {}) {
    let jsonA = null;
    let jsonB = null;
    let isJson = false;
    try {
      jsonA = JSON.parse(resA?.body || '');
      jsonB = JSON.parse(resB?.body || '');
      isJson = true;
    } catch {}

    const volatilePaths = isJson && ignoreVolatile ? detectVolatilePaths(jsonA, jsonB) : [];
    const ignorePaths = [extraIgnorePaths, ...volatilePaths].filter(Boolean).join(', ');
    const changes = isJson && jsonDiffLib?.diffJson
      ? jsonDiffLib.diffJson(jsonA, jsonB, { ignorePaths })
      : [];

    return {
      statusMatch: (resA?.status ?? 0) === (resB?.status ?? 0),
      statusA: resA?.status ?? 0,
      statusB: resB?.status ?? 0,
      timeDeltaMs: (resB?.timeMs ?? 0) - (resA?.timeMs ?? 0),
      isJson,
      volatilePaths,
      changes,
      identicalBody: isJson ? changes.length === 0 : String(resA?.body || '') === String(resB?.body || '')
    };
  }

  return {
    detectVolatilePaths,
    compareProfileResponses
  };
});
