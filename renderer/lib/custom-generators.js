(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./interpolate') : root.CDO?.interpolate,
    typeof require === 'function' ? require('./generators-br') : root.CDO?.generatorsBr
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.customGenerators = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (interpLib, baseGen) {
  'use strict';

  function computeMod10(digits) {
    let sum = 0;
    let w = 2;
    for (let i = digits.length - 1; i >= 0; i--) {
      let p = Number(digits[i]) * w;
      if (p > 9) p = Math.floor(p / 10) + (p % 10);
      sum += p;
      w = w === 2 ? 1 : 2;
    }
    const r = sum % 10;
    return String(r === 0 ? 0 : 10 - r);
  }

  function computeMod11(digits, minW = 2, maxW = 9) {
    let sum = 0;
    let w = minW;
    for (let i = digits.length - 1; i >= 0; i--) {
      sum += Number(digits[i]) * w;
      w = w >= maxW ? minW : w + 1;
    }
    const r = 11 - (sum % 11);
    return String(r >= 10 ? 0 : r);
  }

  function computeLuhn(digits) {
    let sum = 0;
    let dbl = true;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = Number(digits[i]);
      if (dbl) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      dbl = !dbl;
    }
    return String((10 - (sum % 10)) % 10);
  }

  function evaluateMaskPattern(pattern, rng = Math.random, opts = {}) {
    const d = new Date(typeof opts.now === 'function' ? opts.now() : Date.now());
    const dvQueue = [];
    let body = String(pattern || '').replace(/#\{([^}]+)\}/g, (_m, tok) => {
      const t = tok.trim();
      if (t === 'YYYY') return String(d.getUTCFullYear());
      if (t === 'MM') return String(d.getUTCMonth() + 1).padStart(2, '0');
      if (t === 'DD') return String(d.getUTCDate()).padStart(2, '0');
      if (/^0+$/.test(t)) {
        return Array.from({ length: t.length }, () => Math.floor(rng() * 10)).join('');
      }
      if (/^A+$/.test(t)) {
        const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        return Array.from({ length: t.length }, () => alpha[Math.floor(rng() * alpha.length)]).join('');
      }
      if (/^[ax]+$/i.test(t)) {
        const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
        return Array.from({ length: t.length }, () => chars[Math.floor(rng() * chars.length)]).join('');
      }
      if (t.startsWith('DV')) {
        const marker = `__DV_${dvQueue.length}__`;
        dvQueue.push(t);
        return marker;
      }
      return '';
    });

    for (let i = 0; i < dvQueue.length; i++) {
      const spec = dvQueue[i];
      const marker = `__DV_${i}__`;
      const before = body.split(marker)[0].replace(/\D/g, '');
      let dv = '0';
      if (spec.includes('mod10')) dv = computeMod10(before);
      else if (spec.includes('luhn')) dv = computeLuhn(before);
      else {
        const rangeMatch = /:(\d+)\.\.(\d+)/.exec(spec);
        const minW = rangeMatch ? Number(rangeMatch[1]) : 2;
        const maxW = rangeMatch ? Number(rangeMatch[2]) : 9;
        dv = computeMod11(before, minW, maxW);
      }
      body = body.replace(marker, dv);
    }
    return body;
  }

  function createCustomGeneratorFn(def, { seqCursors = new Map(), evalJsSync = null } = {}) {
    const mode = def?.mode || 'mask';
    if (mode === 'mask') {
      return (rng = Math.random, _args = [], opts = {}) => evaluateMaskPattern(def.pattern || '', rng, opts);
    }
    if (mode === 'weighted') {
      const items = Array.isArray(def.items) ? def.items.filter((x) => x && x.value !== undefined) : [];
      return (rng = Math.random) => {
        if (items.length === 0) return '';
        if (def.sequential) {
          const cur = seqCursors.get(def.token) || 0;
          const val = items[cur % items.length].value;
          seqCursors.set(def.token, cur + 1);
          return String(val);
        }
        const totalW = items.reduce((s, x) => s + (Number(x.weight) > 0 ? Number(x.weight) : 1), 0);
        let r = rng() * totalW;
        for (const item of items) {
          const w = Number(item.weight) > 0 ? Number(item.weight) : 1;
          r -= w;
          if (r <= 0) return String(item.value);
        }
        return String(items[items.length - 1].value);
      };
    }
    if (mode === 'composite') {
      return (rng = Math.random, _args = [], opts = {}) => {
        const tpl = typeof def.template === 'string' ? def.template : JSON.stringify(def.template || {});
        if (!interpLib?.interpolateString) return tpl;
        return interpLib.interpolateString(tpl, {
          generators: baseGen?.GENERATOR_MAP || {},
          rng,
          now: opts.now || Date.now,
          context: opts.context || null
        });
      };
    }
    if (mode === 'js' && typeof evalJsSync === 'function') {
      return (rng = Math.random, args = [], opts = {}) => evalJsSync(def.code || '', { rng, args, opts });
    }
    return () => '';
  }

  let _workspaceDefs = [];
  let _collectionDefsByColId = new Map();
  const _seqCursors = new Map();

  function setWorkspaceDefinitions(list = []) {
    _workspaceDefs = Array.isArray(list) ? list : [];
  }

  function setCollectionDefinitions(collectionId, list = []) {
    if (!collectionId) return;
    _collectionDefsByColId.set(collectionId, Array.isArray(list) ? list : []);
  }

  function getDefinitions(collectionId = null) {
    const map = new Map();
    for (const d of _workspaceDefs) {
      if (d && d.token) map.set(d.token, d);
    }
    if (collectionId && _collectionDefsByColId.has(collectionId)) {
      for (const d of _collectionDefsByColId.get(collectionId)) {
        if (d && d.token) map.set(d.token, d);
      }
    }
    return Array.from(map.values());
  }

  function getActiveMap(collectionId = null, opts = {}) {
    const out = {};
    for (const def of getDefinitions(collectionId)) {
      const tok = String(def.token).startsWith('$') ? def.token : `$${def.token}`;
      out[tok] = createCustomGeneratorFn({ ...def, token: tok }, { seqCursors: _seqCursors, ...opts });
    }
    return out;
  }

  function hasToken(token, collectionId = null) {
    const tok = String(token || '').trim();
    return Boolean(getActiveMap(collectionId)[tok]);
  }

  return {
    computeMod10,
    computeMod11,
    computeLuhn,
    evaluateMaskPattern,
    createCustomGeneratorFn,
    setWorkspaceDefinitions,
    setCollectionDefinitions,
    getDefinitions,
    getActiveMap,
    hasToken
  };
});
