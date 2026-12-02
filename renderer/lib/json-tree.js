(function (root) {
  'use strict';

  function getValueType(val) {
    if (val === null) return 'null';
    if (Array.isArray(val)) return 'array';
    return typeof val;
  }

  function formatPreview(val, type) {
    if (type === 'array') return `Array(${val.length})`;
    if (type === 'object') return `Object(${Object.keys(val).length})`;
    if (type === 'string') {
      const s = val.length > 120 ? `${val.slice(0, 117)}...` : val;
      return JSON.stringify(s);
    }
    return String(val);
  }

  function buildFlatTree(rootValue, collapsedPathsSet, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const maxNodes = Number.isFinite(opts.maxNodes) && opts.maxNodes > 0 ? opts.maxNodes : 250000;
    const collapsed = collapsedPathsSet instanceof Set ? collapsedPathsSet : new Set();

    const nodes = [];
    const stack = [{ path: '$', depth: 0, key: '$', value: rootValue }];

    while (stack.length > 0 && nodes.length < maxNodes) {
      const curr = stack.pop();
      const valueType = getValueType(curr.value);
      const isArray = valueType === 'array';
      const isObj = valueType === 'object';
      const childCount = isArray ? curr.value.length : isObj ? Object.keys(curr.value).length : 0;
      const collapsible = (isArray || isObj) && childCount > 0;
      const isCollapsed = collapsible && collapsed.has(curr.path);

      nodes.push({
        id: curr.path,
        path: curr.path,
        depth: curr.depth,
        key: curr.key,
        valueType,
        value: curr.value,
        preview: formatPreview(curr.value, valueType),
        childCount,
        collapsible,
        collapsed: isCollapsed
      });

      if (collapsible && !isCollapsed) {
        if (isArray) {
          for (let i = curr.value.length - 1; i >= 0; i--) {
            stack.push({
              path: `${curr.path}[${i}]`,
              depth: curr.depth + 1,
              key: `[${i}]`,
              value: curr.value[i]
            });
          }
        } else {
          const keys = Object.keys(curr.value);
          for (let i = keys.length - 1; i >= 0; i--) {
            const k = keys[i];
            const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
              ? `${curr.path}.${k}`
              : `${curr.path}[${JSON.stringify(k)}]`;
            stack.push({
              path: childPath,
              depth: curr.depth + 1,
              key: k,
              value: curr.value[k]
            });
          }
        }
      }
    }

    return nodes;
  }

  function parseJsonPathSegments(pathStr) {
    const s = String(pathStr || '').trim();
    if (!s) return [];
    const clean = s.startsWith('$.') ? s.slice(2) : s === '$' ? '' : s;
    if (!clean) return [];
    const segments = [];
    const re = /([^.[\]]+)|\[(\d+|"[^"]*"|'[^']*')\]/g;
    let m;
    while ((m = re.exec(clean)) !== null) {
      if (m[1] !== undefined) {
        segments.push(m[1]);
      } else if (m[2] !== undefined) {
        const inner = m[2];
        if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
          segments.push(inner.slice(1, -1));
        } else {
          segments.push(Number(inner));
        }
      }
    }
    return segments;
  }

  function getByJsonPath(rootValue, pathStr) {
    if (pathStr === '$' || pathStr === '') return rootValue;
    const segments = parseJsonPathSegments(pathStr);
    let curr = rootValue;
    for (const seg of segments) {
      if (curr === null || curr === undefined || typeof curr !== 'object') return undefined;
      if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return undefined;
      curr = curr[seg];
    }
    return curr;
  }

  function formatPinnedVal(val) {
    if (val === undefined) return '(ausente)';
    if (typeof val === 'string') return JSON.stringify(val);
    if (val === null || typeof val !== 'object') return String(val);
    const s = JSON.stringify(val);
    return s.length > 60 ? `${s.slice(0, 57)}...` : s;
  }

  function extractPinnedValues(parsedJson, pinnedPaths, previousPinnedMap = {}) {
    const paths = Array.isArray(pinnedPaths) ? pinnedPaths : [];
    const prevMap = previousPinnedMap && typeof previousPinnedMap === 'object' ? previousPinnedMap : {};
    const out = [];

    for (const p of paths) {
      const pathStr = String(p || '').trim();
      if (!pathStr) continue;
      const value = getByJsonPath(parsedJson, pathStr);
      const formatted = formatPinnedVal(value);
      const hasPrev = Object.prototype.hasOwnProperty.call(prevMap, pathStr);
      const prevFormatted = hasPrev ? String(prevMap[pathStr]) : undefined;
      const changed = hasPrev && prevFormatted !== formatted;
      out.push({
        path: pathStr,
        value,
        formatted,
        changed,
        prevFormatted
      });
    }

    return out;
  }

  const api = {
    buildFlatTree,
    extractPinnedValues,
    getByJsonPath
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.jsonTree = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
