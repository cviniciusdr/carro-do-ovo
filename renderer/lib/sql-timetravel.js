(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.sqlTimeTravel = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const IDENTIFIER_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
  const MAX_SNAPSHOT_ROWS = 50;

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
    return normalizeDialect(dialect) === 'mysql' ? `\`${name}\`` : `"${name}"`;
  }

  function validateSnapshotLimit(rows) {
    if (!Array.isArray(rows)) {
      throw new Error('Snapshot inválido: esperado array de linhas.');
    }
    if (rows.length > MAX_SNAPSHOT_ROWS) {
      throw new Error(`Snapshot limitado a ${MAX_SNAPSHOT_ROWS} linhas por segurança (recebido: ${rows.length}).`);
    }
    return true;
  }

  function valuesEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (a === null || b === null || a === undefined || b === undefined) return false;
    if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
    if (typeof a === 'object' && typeof b === 'object') {
      try {
        return JSON.stringify(a) === JSON.stringify(b);
      } catch {
        return false;
      }
    }
    return false;
  }

  function indexRowsByPk(rows, pkColumn) {
    const map = new Map();
    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        throw new Error('Linha de snapshot inválida.');
      }
      const pkVal = row[pkColumn];
      if (pkVal === undefined || pkVal === null) {
        throw new Error(`Linha sem valor na coluna PK "${pkColumn}".`);
      }
      map.set(String(pkVal), row);
    }
    return map;
  }

  function buildSnapshotSelectSql(dialect, table, whereSql = '', limit = MAX_SNAPSHOT_ROWS + 1) {
    const qTable = quoteIdentifier(dialect, table, 'table');
    const numLimit = Number(limit);
    if (!Number.isInteger(numLimit) || numLimit <= 0 || numLimit > 1000) {
      throw new Error(`LIMIT inválido: ${String(limit)}`);
    }
    const whereClause = String(whereSql || '').trim();
    if (whereClause) {
      return `SELECT * FROM ${qTable} WHERE ${whereClause} LIMIT ${numLimit}`;
    }
    return `SELECT * FROM ${qTable} LIMIT ${numLimit}`;
  }

  function buildRestoreStatements(dialect, table, pkColumn, beforeRows, afterRows) {
    const qTable = quoteIdentifier(dialect, table, 'table');
    const pk = assertSafeIdentifier(pkColumn || 'id', 'pkColumn');
    const qPk = quoteIdentifier(dialect, pk, 'pkColumn');

    validateSnapshotLimit(beforeRows);
    validateSnapshotLimit(afterRows);

    const beforeMap = indexRowsByPk(beforeRows, pk);
    const afterMap = indexRowsByPk(afterRows, pk);
    const statements = [];

    // 1. Deleted rows (in beforeRows, missing in afterRows) -> INSERT
    for (const [pkKey, beforeRow] of beforeMap.entries()) {
      if (!afterMap.has(pkKey)) {
        const cols = Object.keys(beforeRow);
        if (cols.length === 0) continue;
        const qCols = cols.map((c) => quoteIdentifier(dialect, c, 'column'));
        const placeholders = cols.map((_, idx) => `$${idx + 1}`);
        const params = cols.map((c) => beforeRow[c]);
        statements.push({
          sql: `INSERT INTO ${qTable} (${qCols.join(', ')}) VALUES (${placeholders.join(', ')})`,
          params
        });
      }
    }

    // 2. Updated rows (in both, changed columns) -> UPDATE only changed columns
    for (const [pkKey, beforeRow] of beforeMap.entries()) {
      if (!afterMap.has(pkKey)) continue;
      const afterRow = afterMap.get(pkKey);
      const allCols = Array.from(new Set([...Object.keys(beforeRow), ...Object.keys(afterRow)]));
      const changedCols = [];
      for (const col of allCols) {
        if (col === pk) continue;
        assertSafeIdentifier(col, 'column');
        if (!valuesEqual(beforeRow[col], afterRow[col])) {
          changedCols.push(col);
        }
      }
      if (changedCols.length === 0) continue;

      const setClauses = changedCols.map((col, idx) => `${quoteIdentifier(dialect, col, 'column')} = $${idx + 1}`);
      const params = changedCols.map((col) => (Object.prototype.hasOwnProperty.call(beforeRow, col) ? beforeRow[col] : null));
      params.push(beforeRow[pk]);
      statements.push({
        sql: `UPDATE ${qTable} SET ${setClauses.join(', ')} WHERE ${qPk} = $${changedCols.length + 1}`,
        params
      });
    }

    // 3. Inserted rows (missing in beforeRows, present in afterRows) -> DELETE
    for (const [pkKey, afterRow] of afterMap.entries()) {
      if (!beforeMap.has(pkKey)) {
        statements.push({
          sql: `DELETE FROM ${qTable} WHERE ${qPk} = $1`,
          params: [afterRow[pk]]
        });
      }
    }

    return statements;
  }

  return {
    IDENTIFIER_REGEX,
    MAX_SNAPSHOT_ROWS,
    isSafeIdentifier,
    assertSafeIdentifier,
    normalizeDialect,
    quoteIdentifier,
    validateSnapshotLimit,
    buildSnapshotSelectSql,
    buildRestoreStatements
  };
});
