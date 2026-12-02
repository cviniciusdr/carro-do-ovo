(function (root) {
  'use strict';

  function getVarResolution() {
    if (root && root.CDO && root.CDO.varResolution) return root.CDO.varResolution;
    if (typeof require === 'function') {
      try {
        return require('./var-resolution');
      } catch {
        return null;
      }
    }
    return null;
  }

  function decodeJwtPayload(token) {
    if (typeof token !== 'string') return null;
    const trimmed = token.trim();
    if (!/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(trimmed)) return null;
    try {
      const part = trimmed.split('.')[1];
      const pad = part.length % 4 === 0 ? '' : '='.repeat(4 - (part.length % 4));
      const b64 = part.replace(/-/g, '+').replace(/_/g, '/') + pad;
      let jsonStr;
      if (typeof Buffer === 'function') {
        jsonStr = Buffer.from(b64, 'base64').toString('utf8');
      } else {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        jsonStr = new TextDecoder('utf-8').decode(bytes);
      }
      const parsed = JSON.parse(jsonStr);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function collectRefsFromValue(val, outSet, findRefsFn) {
    if (!val) return;
    if (typeof val === 'string') {
      if (findRefsFn) {
        const refs = findRefsFn(val);
        for (const r of refs) {
          if (r && r.kind === 'var' && r.key) {
            outSet.add(r.key);
          }
        }
      } else {
        const re = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;
        let m;
        while ((m = re.exec(val)) !== null) {
          const k = m[1];
          if (!k.startsWith('$') && !k.startsWith('@') && !k.startsWith('vault.')) {
            outSet.add(k);
          }
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) collectRefsFromValue(item, outSet, findRefsFn);
      return;
    }
    if (typeof val === 'object') {
      for (const v of Object.values(val)) collectRefsFromValue(v, outSet, findRefsFn);
    }
  }

  function maskValuePreview(value, isSecret) {
    const str = String(value ?? '');
    if (!str) return '';
    if (isSecret) return '••••••';
    return str.length > 48 ? `${str.slice(0, 45)}...` : str;
  }

  function buildProfileMatrix(profiles, collections, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    const vr = getVarResolution();
    const findRefsFn = vr && typeof vr.findRefs === 'function' ? vr.findRefs : null;

    const profList = Array.isArray(profiles) ? profiles : [];
    const colList = Array.isArray(collections) ? collections : [];
    const tabList = Array.isArray(opts.tabs) ? opts.tabs : [];

    const usedKeys = new Set();
    const collectionDefinedKeys = new Set();

    for (const col of colList) {
      if (!col || typeof col !== 'object') continue;
      if (Array.isArray(col.variables)) {
        for (const cv of col.variables) {
          if (cv && cv.enabled !== false && cv.key) {
            collectionDefinedKeys.add(String(cv.key).trim());
          }
        }
      }
      collectRefsFromValue(col.items, usedKeys, findRefsFn);
      collectRefsFromValue(col.auth, usedKeys, findRefsFn);
    }

    for (const tab of tabList) {
      collectRefsFromValue(tab, usedKeys, findRefsFn);
    }

    const allKeysSet = new Set();
    const profileVarMaps = new Map();
    const expiredJwtVars = [];

    for (const p of profList) {
      if (!p || !p.id) continue;
      const varMap = new Map();
      const vars = Array.isArray(p.variables) ? p.variables : [];
      for (const v of vars) {
        if (!v || !v.key) continue;
        const key = String(v.key).trim();
        if (!key) continue;
        allKeysSet.add(key);
        varMap.set(key, v);

        if (v.enabled !== false && v.value) {
          const payload = decodeJwtPayload(String(v.value));
          if (payload && typeof payload.exp === 'number' && payload.exp * 1000 < now) {
            expiredJwtVars.push({
              profileId: p.id,
              profileName: p.name || p.id,
              key,
              expiredAt: new Date(payload.exp * 1000).toISOString()
            });
          }
        }
      }
      profileVarMaps.set(p.id, varMap);
    }

    for (const uk of usedKeys) {
      if (!collectionDefinedKeys.has(uk)) {
        allKeysSet.add(uk);
      }
    }

    const keys = Array.from(allKeysSet).sort();
    const matrix = {};
    const missingByProfile = {};
    for (const p of profList) {
      if (p && p.id) missingByProfile[p.id] = [];
    }

    for (const key of keys) {
      matrix[key] = {};
      for (const p of profList) {
        if (!p || !p.id) continue;
        const v = profileVarMaps.get(p.id)?.get(key);
        const defined = Boolean(v && v.enabled !== false);
        const rawVal = defined ? String(v.value ?? '') : '';
        const empty = defined ? rawVal.trim() === '' : true;
        const secret = Boolean(v && v.secret);

        matrix[key][p.id] = {
          defined,
          empty,
          secret,
          valuePreview: defined ? maskValuePreview(rawVal, secret) : ''
        };

        if (!defined && !collectionDefinedKeys.has(key)) {
          missingByProfile[p.id].push(key);
        }
      }
    }

    const orphanKeys = keys.filter((k) => !usedKeys.has(k));

    return {
      keys,
      matrix,
      usedKeys,
      missingByProfile,
      orphanKeys,
      expiredJwtVars
    };
  }

  const api = {
    buildProfileMatrix,
    decodeJwtPayload
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.profileDoctor = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
