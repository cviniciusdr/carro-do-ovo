(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.jsonQuery = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

  function safeGet(obj, key) {
    if (obj === null || obj === undefined || UNSAFE.has(String(key))) return undefined;
    return obj[key];
  }

  function collectRecursive(node, key, out = []) {
    if (node === null || node === undefined || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const item of node) collectRecursive(item, key, out);
      return out;
    }
    if (Object.prototype.hasOwnProperty.call(node, key) && !UNSAFE.has(key)) {
      out.push(node[key]);
    }
    for (const k of Object.keys(node)) {
      if (!UNSAFE.has(k)) collectRecursive(node[k], key, out);
    }
    return out;
  }

  function parseLiteral(raw) {
    const t = raw.trim();
    if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1);
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    return undefined;
  }

  function evalPredicate(item, cond) {
    const clauses = cond.split('&&').map((s) => s.trim());
    return clauses.every((cl) => {
      const m = /^@?\.?([A-Za-z0-9_.\[\]]+)\s*(==|!=|>=|<=|>|<|contains)\s*(.+)$/.exec(cl);
      if (!m) return false;
      const lhs = resolvePathSimple(item, m[1]);
      const rhsLit = parseLiteral(m[3]);
      const rhs = rhsLit !== undefined ? rhsLit : m[3].trim();
      const op = m[2];
      if (op === '==') return lhs == rhs;
      if (op === '!=') return lhs != rhs;
      if (op === '>') return Number(lhs) > Number(rhs);
      if (op === '<') return Number(lhs) < Number(rhs);
      if (op === '>=') return Number(lhs) >= Number(rhs);
      if (op === '<=') return Number(lhs) <= Number(rhs);
      if (op === 'contains') return String(lhs ?? '').includes(String(rhs ?? ''));
      return false;
    });
  }

  function resolvePathSimple(obj, pathStr) {
    let cur = obj;
    for (const part of String(pathStr || '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
      cur = safeGet(cur, part);
    }
    return cur;
  }

  function tokenizeSteps(expr) {
    let s = String(expr || '').trim();
    if (s.startsWith('$')) s = s.slice(1);
    const steps = [];
    let i = 0;
    while (i < s.length) {
      if (s[i] === '.' && s[i + 1] === '.') {
        i += 2;
        let name = '';
        while (i < s.length && /[A-Za-z0-9_$]/.test(s[i])) name += s[i++];
        if (name) steps.push({ type: 'recurse', key: name });
        continue;
      }
      if (s[i] === '.') {
        i++;
        if (s[i] === '{') {
          const close = s.indexOf('}', i);
          if (close === -1) throw new Error('Projeção .{...} não fechada');
          steps.push({ type: 'project', spec: s.slice(i + 1, close) });
          i = close + 1;
          continue;
        }
        let name = '';
        while (i < s.length && /[A-Za-z0-9_$]/.test(s[i])) name += s[i++];
        if (name) steps.push({ type: 'prop', key: name });
        continue;
      }
      if (s[i] === '[') {
        const close = s.indexOf(']', i);
        if (close === -1) throw new Error('Colchete [ não fechado');
        steps.push({ type: 'bracket', inner: s.slice(i + 1, close).trim() });
        i = close + 1;
        continue;
      }
      let name = '';
      while (i < s.length && /[A-Za-z0-9_$]/.test(s[i])) name += s[i++];
      if (name) steps.push({ type: 'prop', key: name });
      else i++;
    }
    return steps;
  }

  function applyPipe(val, pipeExpr) {
    const p = pipeExpr.trim();
    if (p === 'length()') return Array.isArray(val) || typeof val === 'string' ? val.length : val && typeof val === 'object' ? Object.keys(val).length : 0;
    if (p === 'keys()') return val && typeof val === 'object' ? Object.keys(val) : [];
    if (p === 'unique()') return Array.isArray(val) ? [...new Set(val)] : val;
    if (p === 'sum()') return Array.isArray(val) ? val.reduce((a, b) => a + Number(b || 0), 0) : 0;
    const sortMatch = /^sortBy\(([^)]+)\)$/.exec(p);
    if (sortMatch && Array.isArray(val)) {
      const field = sortMatch[1].trim();
      return [...val].sort((a, b) => {
        const va = resolvePathSimple(a, field);
        const vb = resolvePathSimple(b, field);
        return va < vb ? -1 : va > vb ? 1 : 0;
      });
    }
    return val;
  }

  function evaluateQuery(data, rawExpr) {
    const expr = String(rawExpr || '').trim();
    if (!expr || expr === '$' || expr === '.') return data;
    const [mainExpr, ...pipes] = expr.split('|');
    const steps = tokenizeSteps(mainExpr);
    let current = data;

    for (const step of steps) {
      if (current === undefined || current === null) {
        current = undefined;
        break;
      }
      if (step.type === 'prop') {
        if (Array.isArray(current)) current = current.map((it) => safeGet(it, step.key)).filter((x) => x !== undefined);
        else current = safeGet(current, step.key);
      } else if (step.type === 'recurse') {
        current = collectRecursive(current, step.key, []);
      } else if (step.type === 'project') {
        const pairs = step.spec.split(',').map((p) => p.split(':').map((x) => x.trim())).filter((p) => p.length === 2);
        const projectOne = (obj) => {
          const res = {};
          for (const [alias, path] of pairs) {
            if (!UNSAFE.has(alias)) res[alias] = resolvePathSimple(obj, path);
          }
          return res;
        };
        current = Array.isArray(current) ? current.map(projectOne) : projectOne(current);
      } else if (step.type === 'bracket') {
        const inner = step.inner;
        if (inner === '*') {
          current = Array.isArray(current) ? current : typeof current === 'object' ? Object.values(current) : [];
        } else if (inner.startsWith('?')) {
          const cond = inner.slice(1).trim().replace(/^\(/, '').replace(/\)$/, '');
          current = Array.isArray(current) ? current.filter((it) => evalPredicate(it, cond)) : [];
        } else if (/^-?\d+$/.test(inner)) {
          const idx = Number(inner);
          current = Array.isArray(current) ? (idx < 0 ? current[current.length + idx] : current[idx]) : undefined;
        } else if (/^\d*:\d*$/.test(inner)) {
          const [s, e] = inner.split(':');
          current = Array.isArray(current) ? current.slice(s ? Number(s) : 0, e ? Number(e) : undefined) : [];
        }
      }
    }

    for (const p of pipes) {
      current = applyPipe(current, p);
    }
    return current;
  }

  return {
    evaluateQuery
  };
});
