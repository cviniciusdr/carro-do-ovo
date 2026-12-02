(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.sqlPeek = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const IDENTIFIER_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

  function isSafeIdentifier(name) {
    return typeof name === 'string' && IDENTIFIER_REGEX.test(name);
  }

  function assertSafeIdentifier(name, kind = 'identifier') {
    if (!isSafeIdentifier(name)) {
      throw new Error(`Identificador SQL inválido (${kind}): ${String(name)}`);
    }
    return name;
  }

  function normalizeDialect(dialect) {
    const d = String(dialect || 'postgres').trim().toLowerCase();
    if (d === 'mysql' || d === 'mysql2' || d === 'mariadb') return 'mysql';
    if (d === 'sqlite' || d === 'sqlite3' || d === 'better-sqlite3') return 'sqlite';
    return 'postgres';
  }

  function quoteIdentifier(dialect, name, kind = 'identifier') {
    assertSafeIdentifier(name, kind);
    const norm = normalizeDialect(dialect);
    if (norm === 'mysql') {
      return `\`${name}\``;
    }
    return `"${name}"`;
  }

  function quoteQualified(dialect, table, column) {
    return `${quoteIdentifier(dialect, table, 'table')}.${quoteIdentifier(dialect, column, 'column')}`;
  }

  function toSnakeCase(str) {
    return String(str || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[-\s]+/g, '_')
      .toLowerCase();
  }

  function expandEntityNames(raw) {
    const base = toSnakeCase(raw).replace(/^_+|_+$/g, '');
    if (!base) return [];
    const set = new Set([base]);
    set.add(`${base}s`);
    set.add(`${base}es`);
    if (base.endsWith('y') && base.length > 1) {
      set.add(`${base.slice(0, -1)}ies`);
    }
    if (base.endsWith('ies') && base.length > 3) {
      set.add(`${base.slice(0, -3)}y`);
    }
    if (base.endsWith('es') && base.length > 2) {
      set.add(base.slice(0, -2));
    }
    if (base.endsWith('s') && base.length > 1) {
      set.add(base.slice(0, -1));
    }
    return Array.from(set);
  }

  function extractParentFromJsonPath(jsonPath) {
    if (!jsonPath || typeof jsonPath !== 'string') return '';
    const cleaned = jsonPath.replace(/\[\d+\]/g, '');
    const parts = cleaned.split('.').filter(Boolean);
    if (parts.length >= 2) {
      return parts[parts.length - 2];
    }
    return '';
  }

  function extractResourceFromUrl(requestUrl) {
    if (!requestUrl || typeof requestUrl !== 'string') return '';
    const withoutQuery = requestUrl.split('?')[0].split('#')[0];
    const pathPart = withoutQuery.replace(/^[a-z]+:\/\/[^/]+/i, '');
    const segments = pathPart
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => !/^v\d+$/i.test(s))
      .filter((s) => !/^\d+$/.test(s))
      .filter((s) => !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s))
      .filter((s) => !/^[:{]/.test(s) && !/^\{\{/.test(s));
    return segments.length > 0 ? segments[segments.length - 1] : '';
  }

  function inferCandidateQueries(jsonKey, value, tablesCatalog, { jsonPath = '', requestUrl = '' } = {}) {
    if (!Array.isArray(tablesCatalog) || tablesCatalog.length === 0) {
      return [];
    }

    let effectiveKey = String(jsonKey || '').trim();
    if (!effectiveKey && jsonPath) {
      const cleaned = String(jsonPath).replace(/\[\d+\]/g, '');
      const parts = cleaned.split('.').filter(Boolean);
      effectiveKey = parts.length > 0 ? parts[parts.length - 1] : '';
    }
    if (!effectiveKey) return [];

    const keyLower = effectiveKey.toLowerCase();
    const keySnake = toSnakeCase(effectiveKey);
    const parentSegment = extractParentFromJsonPath(jsonPath);
    const urlSegment = extractResourceFromUrl(requestUrl);
    const parentVariants = new Set(expandEntityNames(parentSegment));
    const urlVariants = new Set(expandEntityNames(urlSegment));

    let fkEntity = '';
    if (keySnake.endsWith('_id') && keySnake.length > 3) {
      fkEntity = keySnake.slice(0, -3);
    } else if (/^[a-z0-9]+Id$/.test(effectiveKey) && effectiveKey.length > 2) {
      fkEntity = toSnakeCase(effectiveKey.slice(0, -2));
    }
    const fkVariants = new Set(expandEntityNames(fkEntity));

    const bestByKey = new Map();
    function addCandidate(table, column, score) {
      if (!isSafeIdentifier(table) || !isSafeIdentifier(column)) return;
      const mapKey = `${table}.${column}`;
      const prev = bestByKey.get(mapKey);
      if (!prev || score > prev.score) {
        bestByKey.set(mapKey, { table, column, score });
      }
    }

    for (const entry of tablesCatalog) {
      if (!entry || !isSafeIdentifier(entry.name) || !Array.isArray(entry.columns)) continue;
      const table = entry.name;
      const tableLower = table.toLowerCase();
      const tableSnake = toSnakeCase(table);
      const columns = entry.columns.filter((c) => isSafeIdentifier(c));

      const matchesParent = parentVariants.has(tableLower) || parentVariants.has(tableSnake);
      const matchesUrl = urlVariants.has(tableLower) || urlVariants.has(tableSnake);

      // 1. Foreign key inference: customer_id -> customers.id
      if (fkVariants.size > 0 && (fkVariants.has(tableLower) || fkVariants.has(tableSnake))) {
        const idCol = columns.find((c) => c.toLowerCase() === 'id')
          || columns.find((c) => c.toLowerCase() === `${fkEntity}_id`)
          || columns.find((c) => c.toLowerCase() === 'uuid');
        if (idCol) {
          let score = idCol.toLowerCase() === 'id' ? 100 : 90;
          if (tableLower === `${fkEntity}s` || tableLower === fkEntity) score += 5;
          addCandidate(table, idCol, score);
        }
      }

      // 2. Context-aware id inference: orders[0].id or /v1/orders + id -> orders.id
      if (keyLower === 'id' || keyLower === 'uuid') {
        const matchingCol = columns.find((c) => c.toLowerCase() === keyLower);
        if (matchingCol) {
          if (matchesParent) {
            addCandidate(table, matchingCol, 95);
          } else if (matchesUrl) {
            addCandidate(table, matchingCol, 85);
          } else {
            addCandidate(table, matchingCol, 30);
          }
        }
      }

      // 3. Direct column match (e.g., email -> users.email, customer_id -> orders.customer_id)
      for (const col of columns) {
        const colLower = col.toLowerCase();
        const colSnake = toSnakeCase(col);
        if (colLower === keyLower || colSnake === keySnake) {
          let score = colLower === keyLower ? 70 : 65;
          if (keyLower === 'id' || keyLower === 'uuid') {
            score = matchesParent ? 95 : matchesUrl ? 85 : 30;
          } else {
            if (matchesParent) score += 20;
            if (matchesUrl) score += 10;
          }
          addCandidate(table, col, score);
        }
      }
    }

    return Array.from(bestByKey.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const tCmp = a.table.localeCompare(b.table);
      return tCmp !== 0 ? tCmp : a.column.localeCompare(b.column);
    });
  }

  function buildSafeSelectSql(dialect, table, column, limit = 20) {
    const qTable = quoteIdentifier(dialect, table, 'table');
    const qCol = quoteIdentifier(dialect, column, 'column');
    const numLimit = limit === undefined || limit === null ? 20 : Number(limit);
    if (!Number.isInteger(numLimit) || numLimit <= 0 || numLimit > 1000) {
      throw new Error(`LIMIT inválido: ${String(limit)}`);
    }
    return `SELECT * FROM ${qTable} WHERE ${qCol} = $1 LIMIT ${numLimit}`;
  }

  return {
    IDENTIFIER_REGEX,
    isSafeIdentifier,
    assertSafeIdentifier,
    normalizeDialect,
    quoteIdentifier,
    quoteQualified,
    inferCandidateQueries,
    buildSafeSelectSql
  };
});
