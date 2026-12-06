(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.prng = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function hashSeedString(str) {
    let h = 0x811c9dc5;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function normalizeSeed(input) {
    if (typeof input === 'number' && Number.isFinite(input)) {
      return input >>> 0;
    }
    if (typeof input === 'string' && input.trim() !== '') {
      const trimmed = input.trim();
      if (/^-?\d+$/.test(trimmed)) {
        return Number(trimmed) >>> 0;
      }
      return hashSeedString(trimmed);
    }
    return Math.floor(Math.random() * 0x100000000) >>> 0;
  }

  function createSeededRng(seed) {
    const normalized = normalizeSeed(seed);
    let state = normalized || 1;
    function next() {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    next.seed = normalized;
    return next;
  }

  return {
    normalizeSeed,
    createSeededRng
  };
});
