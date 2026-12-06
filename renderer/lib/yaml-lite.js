(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.yamlLite = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function stripComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (ch === '\\' && quote === '"') i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        return line.slice(0, i);
      }
    }
    return line;
  }

  function parseScalar(raw) {
    const t = String(raw || '').trim();
    if (t === '' || t === 'null' || t === '~') return null;
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1);
    }
    if (t.startsWith('[') && t.endsWith(']')) {
      const inner = t.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(',').map((s) => parseScalar(s));
    }
    if (t.startsWith('{') && t.endsWith('}')) {
      const inner = t.slice(1, -1).trim();
      if (!inner) return {};
      const obj = {};
      for (const pair of inner.split(',')) {
        const idx = pair.indexOf(':');
        if (idx > 0) obj[pair.slice(0, idx).trim()] = parseScalar(pair.slice(idx + 1));
      }
      return obj;
    }
    return t;
  }

  function splitKeyVal(text) {
    let quote = null;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\' && quote === '"') i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ':' && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
        return [text.slice(0, i).trim().replace(/^['"]|['"]$/g, ''), text.slice(i + 1).trim()];
      }
    }
    return null;
  }

  function parseYaml(rawText) {
    const rawLines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
    const tokens = [];
    for (let i = 0; i < rawLines.length; i++) {
      const cleaned = stripComment(rawLines[i]);
      if (!cleaned.trim() || cleaned.trim() === '---' || cleaned.trim() === '...') continue;
      const indent = cleaned.match(/^(\s*)/)[1].length;
      tokens.push({ indent, text: cleaned.trim() });
    }
    if (tokens.length === 0) return {};

    let pos = 0;

    function parseBlock(minIndent) {
      if (pos >= tokens.length) return null;
      if (tokens[pos].text.startsWith('- ') || tokens[pos].text === '-') {
        return parseArray(tokens[pos].indent);
      }
      return parseObject(minIndent);
    }

    function parseArray(arrIndent) {
      const arr = [];
      while (pos < tokens.length && tokens[pos].indent === arrIndent && (tokens[pos].text.startsWith('- ') || tokens[pos].text === '-')) {
        const rest = tokens[pos].text.slice(1).trim();
        pos++;
        if (!rest) {
          if (pos < tokens.length && tokens[pos].indent > arrIndent) arr.push(parseBlock(tokens[pos].indent));
          else arr.push(null);
          continue;
        }
        const kv = splitKeyVal(rest);
        if (kv) {
          const itemObj = {};
          const [k, v] = kv;
          if (v === '' && pos < tokens.length && tokens[pos].indent > arrIndent) {
            itemObj[k] = parseBlock(tokens[pos].indent);
          } else {
            itemObj[k] = parseScalar(v);
          }
          if (pos < tokens.length && tokens[pos].indent > arrIndent) {
            const extra = parseObject(tokens[pos].indent);
            if (extra && typeof extra === 'object') Object.assign(itemObj, extra);
          }
          arr.push(itemObj);
        } else {
          arr.push(parseScalar(rest));
        }
      }
      return arr;
    }

    function parseObject(objIndent) {
      const obj = {};
      while (pos < tokens.length && tokens[pos].indent >= objIndent) {
        if (tokens[pos].indent > objIndent) break;
        if (tokens[pos].text.startsWith('- ') || tokens[pos].text === '-') break;
        const kv = splitKeyVal(tokens[pos].text);
        if (!kv) { pos++; continue; }
        const [k, v] = kv;
        pos++;
        if (v === '|' || v === '>') {
          const blockLines = [];
          const baseInd = pos < tokens.length ? tokens[pos].indent : objIndent + 2;
          while (pos < tokens.length && tokens[pos].indent >= baseInd) {
            blockLines.push(tokens[pos].text);
            pos++;
          }
          obj[k] = blockLines.join(v === '|' ? '\n' : ' ');
        } else if (v === '') {
          if (pos < tokens.length && tokens[pos].indent > objIndent) {
            obj[k] = parseBlock(tokens[pos].indent);
          } else {
            obj[k] = {};
          }
        } else {
          obj[k] = parseScalar(v);
        }
      }
      return obj;
    }

    return parseBlock(tokens[0].indent);
  }

  function stringifyYaml(val, indent = 0) {
    const pad = ' '.repeat(indent);
    if (val === null || val === undefined) return 'null';
    if (typeof val === 'boolean' || typeof val === 'number') return String(val);
    if (typeof val === 'string') {
      if (val === '' || /[:#\[\]{}&*!|>'",@`]|\n/.test(val) || /^(true|false|null|\d+(\.\d+)?)$/i.test(val)) {
        return JSON.stringify(val);
      }
      return val;
    }
    if (Array.isArray(val)) {
      if (val.length === 0) return '[]';
      return val.map((item) => {
        if (item !== null && typeof item === 'object') {
          const inner = stringifyYaml(item, indent + 2).replace(/^\s+/, '');
          return `${pad}- ${inner}`;
        }
        return `${pad}- ${stringifyYaml(item, indent + 2)}`;
      }).join('\n');
    }
    const keys = Object.keys(val);
    if (keys.length === 0) return '{}';
    return keys.map((k) => {
      const v = val[k];
      const safeKey = /^\/[A-Za-z0-9_./{}-]+$/.test(k) ? k : /[:\s#\[\]{}]/.test(k) ? JSON.stringify(k) : k;
      if (v !== null && typeof v === 'object' && (!Array.isArray(v) || v.length > 0) && Object.keys(v).length > 0) {
        return `${pad}${safeKey}:\n${stringifyYaml(v, indent + 2)}`;
      }
      return `${pad}${safeKey}: ${stringifyYaml(v, indent + 2)}`;
    }).join('\n');
  }

  return {
    parseYaml,
    stringifyYaml
  };
});
