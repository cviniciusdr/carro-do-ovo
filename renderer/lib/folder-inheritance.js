(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.folderInheritance = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function getAncestorFolderPaths(folder) {
    const raw = String(folder || '').trim().replace(/^\/+|\/+$/g, '');
    if (!raw) return [];
    const parts = raw.split('/').map((p) => p.trim()).filter(Boolean);
    const out = [];
    let acc = '';
    for (const p of parts) {
      acc = acc ? `${acc}/${p}` : p;
      out.push(acc);
    }
    return out;
  }

  function resolveInheritedAuth(requestLike, collection) {
    const own = requestLike?.auth;
    if (own && own.type && own.type !== 'inherit') return own;
    if (!collection) return { type: 'none' };
    const ancestors = getAncestorFolderPaths(requestLike?.folder);
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const fAuth = collection.folderAuth?.[ancestors[i]];
      if (fAuth && fAuth.type && fAuth.type !== 'inherit') return fAuth;
    }
    if (collection.auth && collection.auth.type && collection.auth.type !== 'inherit') {
      return collection.auth;
    }
    return { type: 'none' };
  }

  function resolveInheritedHeaders(requestLike, collection) {
    const merged = new Map();
    const applyList = (list, origin) => {
      if (!Array.isArray(list)) return;
      for (const h of list) {
        if (!h || h.enabled === false || !String(h.key || '').trim()) continue;
        const k = String(h.key).trim();
        merged.set(k.toLowerCase(), { key: k, value: String(h.value ?? ''), enabled: true, origin });
      }
    };
    if (collection) {
      applyList(collection.defaultHeaders, 'collection');
      for (const p of getAncestorFolderPaths(requestLike?.folder)) {
        applyList(collection.folderHeaders?.[p], `folder:${p}`);
      }
    }
    applyList(requestLike?.headers, 'request');
    return Array.from(merged.values());
  }

  function resolveInheritedAssertions(requestLike, collection) {
    const out = [];
    const pushList = (list, origin) => {
      if (!Array.isArray(list)) return;
      for (const a of list) {
        if (!a || a.enabled === false) continue;
        out.push({ ...a, origin: a.origin || origin });
      }
    };
    if (collection) {
      pushList(collection.defaultAssertions, 'collection');
      for (const p of getAncestorFolderPaths(requestLike?.folder)) {
        pushList(collection.folderAssertions?.[p], `folder:${p}`);
      }
    }
    pushList(requestLike?.assertions, 'request');
    return out;
  }

  return {
    getAncestorFolderPaths,
    resolveInheritedAuth,
    resolveInheritedHeaders,
    resolveInheritedAssertions
  };
});
