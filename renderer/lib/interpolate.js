(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.interpolate = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function isSafeKey(part) {
    return !UNSAFE_KEYS.has(String(part));
  }

  function getByPath(obj, pathExpr) {
    if (!obj || !pathExpr) return undefined;
    const parts = String(pathExpr).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let current = obj;
    for (const part of parts) {
      if (!isSafeKey(part)) return undefined;
      if (current == null || typeof current !== 'object') return undefined;
      current = current[part];
    }
    return current;
  }

  function parseArgList(rawArgs) {
    const s = String(rawArgs || '').trim();
    if (!s) return [];
    const args = [];
    let cur = '';
    let quote = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        if (ch === '\\' && i + 1 < s.length) {
          cur += s[++i];
        } else if (ch === quote) {
          args.push(cur);
          cur = '';
          quote = null;
        } else {
          cur += ch;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur = '';
        continue;
      }
      if (ch === ',') {
        const t = cur.trim();
        if (t !== '') args.push(coerceBareArg(t));
        cur = '';
        continue;
      }
      cur += ch;
    }
    const tail = cur.trim();
    if (tail !== '') args.push(coerceBareArg(tail));
    return args;
  }

  function coerceBareArg(token) {
    if (token === 'true') return true;
    if (token === 'false') return false;
    if (token === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(token)) return Number(token);
    return token;
  }

  function parseDynamicExpr(rawKey) {
    const key = String(rawKey || '').trim();
    if (!key.startsWith('$')) return { isDynamic: false, raw: key };
    const m = /^(\$[A-Za-z0-9_]+)(?:\[(\d+)\])?(?:\(([^)]*)\))?(?:\.(.+))?$/.exec(key);
    if (!m) {
      return { isDynamic: true, name: key, args: [], index: null, subPath: '', raw: key };
    }
    return {
      isDynamic: true,
      name: m[1],
      index: m[2] !== undefined ? Number(m[2]) : null,
      args: m[3] !== undefined ? parseArgList(m[3]) : [],
      subPath: m[4] ? m[4].trim() : '',
      raw: key
    };
  }

  function evaluateDynamicExpr(parsed, { generators = null, now = Date.now, rng = Math.random, context = null } = {}) {
    if (!parsed || !parsed.isDynamic) return undefined;
    const { name, args, index, subPath } = parsed;
    if (name === '$timestamp') return String(Math.floor(now() / 1000));
    if (name === '$isoDate' || name === '$isoTimestamp') return new Date(now()).toISOString();
    if (name === '$guid' || name === '$uuid') {
      const fn = generators && (generators.$uuid || generators.$guid);
      if (typeof fn === 'function') return String(fn(rng, args, { now, context, index, subPath }));
    }
    if (name === '$randomInt') {
      const max = typeof args[0] === 'number' && args[0] > 0 ? Math.floor(args[0]) : 1000;
      const min = typeof args[1] === 'number' ? Math.floor(args[1]) : 0;
      if (args.length >= 2 && args[1] > args[0]) {
        return String(Math.floor(args[0] + rng() * (args[1] - args[0] + 1)));
      }
      return String(Math.floor(min + rng() * max));
    }

    const genEntry = generators && generators[name];
    const fn = typeof genEntry === 'function' ? genEntry : genEntry && typeof genEntry.generate === 'function' ? genEntry.generate : null;
    if (!fn) return undefined;

    const val = fn(rng, args, { now, context, index, subPath });
    if (val === undefined || val === null) return undefined;
    if (subPath && typeof val === 'object') {
      const sub = getByPath(val, subPath);
      if (sub === undefined || sub === null) return undefined;
      return typeof sub === 'object' ? JSON.stringify(sub) : String(sub);
    }
    if (typeof val === 'object') {
      if (Object.prototype.hasOwnProperty.call(val, 'formatted') && typeof val.formatted === 'string') {
        return val.formatted;
      }
      if (Object.prototype.hasOwnProperty.call(val, 'value')) {
        return String(val.value);
      }
      return JSON.stringify(val);
    }
    return String(val);
  }

  function interpolateString(str, { variables = {}, resolveChainRef = null, generators = null, now = Date.now, rng = Math.random, context = null } = {}) {
    if (typeof str !== 'string') return str;
    return str.replace(/\{\{([^}]+)\}\}/g, (match, rawKey) => {
      const key = String(rawKey).trim();
      if (UNSAFE_KEYS.has(key)) return match;
      if (key.startsWith('vault.')) return match;

      if (key.startsWith('$')) {
        const parsed = parseDynamicExpr(key);
        const evaluated = evaluateDynamicExpr(parsed, { generators, now, rng, context });
        if (evaluated !== undefined) return evaluated;
        return match;
      }

      if (key.includes('.')) {
        const resolved = getByPath(variables, key);
        if (resolved !== undefined) return String(resolved);
      }

      if (key.startsWith('@') && typeof resolveChainRef === 'function') {
        const resolved = resolveChainRef(key);
        if (resolved !== undefined) return String(resolved);
      }

      if (Object.prototype.hasOwnProperty.call(variables, key)) {
        return String(variables[key]);
      }

      return match;
    });
  }

  return {
    getByPath,
    parseDynamicExpr,
    evaluateDynamicExpr,
    interpolateString
  };
});
