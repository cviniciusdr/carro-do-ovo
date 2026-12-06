(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.csv = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FORMULA_PREFIX = /^[=+\-@\t\r]/;

  function sanitizeFormula(str) {
    return FORMULA_PREFIX.test(str) ? `'${str}` : str;
  }

  function escapeCell(val, delimiter) {
    let str = val === null || val === undefined ? '' : String(val);
    str = sanitizeFormula(str);
    if (str.includes('"') || str.includes('\n') || str.includes('\r') || str.includes(delimiter)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function toCsv(columns, rows, { delimiter = ';', bom = true } = {}) {
    const header = columns.map((c) => escapeCell(c, delimiter)).join(delimiter);
    const lines = rows.map((r) => r.map((cell) => escapeCell(cell, delimiter)).join(delimiter));
    const content = [header, ...lines].join('\r\n');
    return bom ? `\uFEFF${content}` : content;
  }

  // RFC 4180. delimiter 'auto' escolhe ';' quando a 1ª linha tem mais ';' que ','.
  function parseCsv(text, { delimiter = 'auto' } = {}) {
    const src = String(text ?? '').replace(/^\uFEFF/, '');
    let sep = delimiter;
    if (sep === 'auto') {
      const first = src.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
      sep = first.split(';').length > first.split(',').length ? ';' : ',';
    }
    const records = [];
    let cells = [];
    let cell = '';
    let quoted = false;
    let line = 1;
    let startLine = 1;
    const endRecord = () => {
      cells.push(cell);
      if (cells.length > 1 || cells[0].trim() !== '') records.push({ cells, line: startLine });
      cells = [];
      cell = '';
    };
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\n') line++;
      if (quoted) {
        if (ch !== '"') cell += ch;
        else if (src[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else if (ch === '"' && cell.trim() === '') {
        quoted = true;
        cell = '';
      } else if (ch === sep) {
        cells.push(cell);
        cell = '';
      } else if (ch === '\n') {
        endRecord();
        startLine = line;
      } else if (ch !== '\r') {
        cell += ch;
      }
    }
    if (quoted) throw new Error(`Linha ${startLine}: aspas sem fechamento.`);
    if (cell !== '' || cells.length) endRecord();
    if (records.length === 0) return { header: [], rows: [] };
    const header = records[0].cells.map((h) => h.trim());
    const rows = records.slice(1).map((r) => {
      if (r.cells.length !== header.length) {
        throw new Error(`Linha ${r.line}: esperado ${header.length} colunas, veio ${r.cells.length}.`);
      }
      return Object.fromEntries(header.map((h, i) => [h, r.cells[i]]).filter(([h]) => h));
    });
    return { header, rows };
  }

  return {
    escapeCell,
    toCsv,
    sanitizeFormula,
    parseCsv
  };
});
