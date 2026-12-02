(function (root, factory) {
  const schemaIr =
    typeof module === 'object' && module.exports && typeof require === 'function'
      ? require('./schema-ir')
      : root.CDO && root.CDO.schemaIr;
  const api = factory(schemaIr);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.contractDrift = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (schemaIr) {
  'use strict';

  const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
  const MAX_DEPTH = 16;

  function utf8ByteLength(str) {
    const s = String(str ?? '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(s, 'utf8');
    return s.length;
  }

  function cmpKeys(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function describeNode(node) {
    if (!node || typeof node !== 'object') return 'unknown';
    if (node.kind === 'union') {
      if (!Array.isArray(node.variants) || node.variants.length === 0) return 'union';
      return node.variants.map(describeNode).sort(cmpKeys).join(' | ');
    }
    return String(node.kind || 'unknown');
  }

  function isNullable(node) {
    if (!node || typeof node !== 'object') return false;
    if (node.kind === 'null') return true;
    return node.kind === 'union' && Array.isArray(node.variants) && node.variants.some((v) => v && v.kind === 'null');
  }

  function nonNullVariants(node) {
    if (!node || typeof node !== 'object' || node.kind === 'null') return [];
    if (node.kind === 'union') {
      return Array.isArray(node.variants) ? node.variants.filter((v) => v && v.kind !== 'null') : [];
    }
    return [node];
  }

  function isKindCompatible(expectedKind, actualKind) {
    if (expectedKind === actualKind) return true;
    if (expectedKind === 'number' && actualKind === 'integer') return true;
    return false;
  }

  function walk(baseNode, currNode, currPath, depth, maxDepth, changes) {
    if (depth > maxDepth) return;
    if (!baseNode || !currNode || typeof baseNode !== 'object' || typeof currNode !== 'object') return;
    if (!baseNode.kind || !currNode.kind) return;
    if (baseNode.kind === 'unknown' || currNode.kind === 'unknown') return;

    // 1. Non-union baseline vs null current
    if (baseNode.kind !== 'union' && currNode.kind === 'null') {
      if (baseNode.kind === 'null') return;
      changes.push({
        severity: 'breaking',
        kind: 'became_nullable',
        path: currPath,
        expected: describeNode(baseNode),
        actual: 'null'
      });
      return;
    }

    // 2. Non-union baseline vs union current
    if (baseNode.kind !== 'union' && currNode.kind === 'union') {
      const currNonNull = nonNullVariants(currNode);
      if (baseNode.kind === 'null') {
        if (currNonNull.length > 0) {
          changes.push({
            severity: 'breaking',
            kind: 'type_changed',
            path: currPath,
            expected: 'null',
            actual: describeNode(currNode)
          });
        }
        return;
      }

      if (isNullable(currNode)) {
        changes.push({
          severity: 'breaking',
          kind: 'became_nullable',
          path: currPath,
          expected: describeNode(baseNode),
          actual: describeNode(currNode)
        });
      }

      if (currNonNull.length === 1) {
        walk(baseNode, currNonNull[0], currPath, depth, maxDepth, changes);
      } else if (currNonNull.length > 1) {
        const allCompatible = currNonNull.every((v) => isKindCompatible(baseNode.kind, v.kind));
        if (!allCompatible) {
          changes.push({
            severity: 'breaking',
            kind: 'type_changed',
            path: currPath,
            expected: describeNode(baseNode),
            actual: describeNode(currNode)
          });
        }
        if (baseNode.kind === 'object' || baseNode.kind === 'array') {
          const matching = currNonNull.find((v) => v.kind === baseNode.kind);
          if (matching) {
            walk(baseNode, matching, currPath, depth, maxDepth, changes);
          }
        }
      }
      return;
    }

    // 3. Union baseline vs non-union current
    if (baseNode.kind === 'union' && currNode.kind !== 'union') {
      if (currNode.kind === 'null') {
        if (isNullable(baseNode)) return;
        changes.push({
          severity: 'breaking',
          kind: 'became_nullable',
          path: currPath,
          expected: describeNode(baseNode),
          actual: 'null'
        });
        return;
      }

      const baseNonNull = nonNullVariants(baseNode);
      const exactMatch = baseNonNull.find((v) => v.kind === currNode.kind);
      const compatMatch = exactMatch || baseNonNull.find((v) => isKindCompatible(v.kind, currNode.kind));
      if (!compatMatch) {
        changes.push({
          severity: 'breaking',
          kind: 'type_changed',
          path: currPath,
          expected: describeNode(baseNode),
          actual: describeNode(currNode)
        });
        return;
      }
      if (compatMatch.kind === 'object' || compatMatch.kind === 'array') {
        walk(compatMatch, currNode, currPath, depth, maxDepth, changes);
      }
      return;
    }

    // 4. Union baseline vs union current
    if (baseNode.kind === 'union' && currNode.kind === 'union') {
      if (!isNullable(baseNode) && isNullable(currNode)) {
        changes.push({
          severity: 'breaking',
          kind: 'became_nullable',
          path: currPath,
          expected: describeNode(baseNode),
          actual: describeNode(currNode)
        });
      }
      const baseNonNull = nonNullVariants(baseNode);
      const currNonNull = nonNullVariants(currNode);
      const incompatible = currNonNull.some(
        (cv) => !baseNonNull.some((bv) => isKindCompatible(bv.kind, cv.kind))
      );
      if (incompatible) {
        changes.push({
          severity: 'breaking',
          kind: 'type_changed',
          path: currPath,
          expected: describeNode(baseNode),
          actual: describeNode(currNode)
        });
      }
      for (const cv of currNonNull) {
        if (cv.kind === 'object' || cv.kind === 'array') {
          const bv = baseNonNull.find((b) => b.kind === cv.kind);
          if (bv) walk(bv, cv, currPath, depth, maxDepth, changes);
        }
      }
      return;
    }

    // 5. Same-level non-union checks
    if (baseNode.kind === 'null' && currNode.kind === 'null') return;
    if (baseNode.kind === 'null' && currNode.kind !== 'null') {
      changes.push({
        severity: 'breaking',
        kind: 'type_changed',
        path: currPath,
        expected: 'null',
        actual: describeNode(currNode)
      });
      return;
    }

    if (!isKindCompatible(baseNode.kind, currNode.kind)) {
      changes.push({
        severity: 'breaking',
        kind: 'type_changed',
        path: currPath,
        expected: describeNode(baseNode),
        actual: describeNode(currNode)
      });
      return;
    }

    // 6. Object recursion
    if (baseNode.kind === 'object') {
      const baseMap = new Map();
      for (const f of Array.isArray(baseNode.fields) ? baseNode.fields : []) {
        if (f && f.name) baseMap.set(f.name, f);
      }
      const currMap = new Map();
      for (const f of Array.isArray(currNode.fields) ? currNode.fields : []) {
        if (f && f.name) currMap.set(f.name, f);
      }

      const keySet = new Set([...baseMap.keys(), ...currMap.keys()]);
      const keys = Array.from(keySet).sort(cmpKeys);

      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const baseField = baseMap.get(key);
        const currField = currMap.get(key);
        const childPath = `${currPath}.${key}`;

        if (!currField) {
          if (!baseField.optional) {
            changes.push({
              severity: 'breaking',
              kind: 'field_removed',
              path: childPath,
              expected: describeNode(baseField.node),
              actual: 'absent'
            });
          }
          continue;
        }

        if (!baseField) {
          changes.push({
            severity: 'info',
            kind: 'field_added',
            path: childPath,
            expected: 'absent',
            actual: describeNode(currField.node)
          });
          continue;
        }

        if (!baseField.optional && currField.optional) {
          changes.push({
            severity: 'breaking',
            kind: 'field_removed',
            path: childPath,
            expected: describeNode(baseField.node),
            actual: 'optional'
          });
        }

        walk(baseField.node, currField.node, childPath, depth + 1, maxDepth, changes);
      }
      return;
    }

    // 7. Array recursion
    if (baseNode.kind === 'array') {
      walk(baseNode.items, currNode.items, `${currPath}[]`, depth + 1, maxDepth, changes);
    }
  }

  function diffSchemaIr(baselineIr, currentIr, path = '$', options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const maxDepth = Number.isInteger(opts.maxDepth) && opts.maxDepth >= 0 ? opts.maxDepth : MAX_DEPTH;
    const changes = [];
    walk(baselineIr, currentIr, String(path || '$'), 0, maxDepth, changes);
    return changes;
  }

  function diffJsonPayload(baselineIr, rawBodyOrParsed, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : MAX_PAYLOAD_BYTES;
    const maxDepth = Number.isInteger(opts.maxDepth) && opts.maxDepth >= 0 ? opts.maxDepth : MAX_DEPTH;
    const path = String(opts.path || '$');

    if (!baselineIr || typeof baselineIr !== 'object' || !baselineIr.kind) {
      return { skipped: true, reason: 'invalid_baseline', changes: [] };
    }
    if (!schemaIr || typeof schemaIr.inferIr !== 'function') {
      return { skipped: true, reason: 'missing_schema_ir', changes: [] };
    }

    let parsed = rawBodyOrParsed;
    if (typeof rawBodyOrParsed === 'string') {
      if (utf8ByteLength(rawBodyOrParsed) > maxBytes) {
        return { skipped: true, reason: 'payload_too_large', changes: [] };
      }
      try {
        parsed = JSON.parse(rawBodyOrParsed);
      } catch {
        return { skipped: true, reason: 'invalid_json', changes: [] };
      }
    } else if (rawBodyOrParsed === undefined) {
      return { skipped: true, reason: 'empty_payload', changes: [] };
    }

    const currentIr = schemaIr.inferIr(parsed, 0, maxDepth + 1);
    const changes = diffSchemaIr(baselineIr, currentIr, path, { maxDepth });
    return {
      skipped: false,
      currentIr,
      changes
    };
  }

  return {
    MAX_PAYLOAD_BYTES,
    MAX_DEPTH,
    diffSchemaIr,
    diffJsonPayload
  };
});
