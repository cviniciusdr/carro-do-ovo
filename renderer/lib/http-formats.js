(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.httpFormats = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
  const SENSITIVE_HEADER_RE = /(authorization|proxy-authorization|cookie|set-cookie|x-api-key|token|secret|api[-_]?key|password|credential|session)/i;

  class ParseAbort extends Error {}

  function defaultAuth() {
    return {
      type: 'none',
      token: '',
      username: '',
      password: '',
      keyName: '',
      keyValue: '',
      addTo: 'header'
    };
  }

  function defaultBody() {
    return {
      mode: 'none',
      raw: '',
      urlencoded: [],
      formdata: []
    };
  }

  function safeDecodeURIComponent(val) {
    try {
      return decodeURIComponent(String(val).replace(/\+/g, ' '));
    } catch {
      return String(val);
    }
  }

  function decodeBase64Utf8(b64) {
    try {
      if (typeof atob === 'function') {
        const bin = atob(b64);
        if (typeof TextDecoder !== 'undefined') {
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        }
        return bin;
      }
      if (typeof Buffer !== 'undefined') {
        return Buffer.from(b64, 'base64').toString('utf8');
      }
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      const clean = String(b64).replace(/=+$/, '');
      if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) return null;
      const bytes = [];
      for (let i = 0; i < clean.length; i += 4) {
        const c0 = alphabet.indexOf(clean[i]);
        const c1 = alphabet.indexOf(clean[i + 1]);
        const c2 = i + 2 < clean.length ? alphabet.indexOf(clean[i + 2]) : -1;
        const c3 = i + 3 < clean.length ? alphabet.indexOf(clean[i + 3]) : -1;
        bytes.push((c0 << 2) | (c1 >> 4));
        if (c2 !== -1) bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
        if (c3 !== -1) bytes.push(((c2 & 0x03) << 6) | c3);
      }
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
      }
      return String.fromCharCode(...bytes);
    } catch {
      return null;
    }
  }

  function extractParamsFromUrl(url) {
    const str = String(url || '');
    const qIdx = str.indexOf('?');
    if (qIdx === -1) return [];
    const queryStr = str.slice(qIdx + 1).split('#')[0];
    if (!queryStr) return [];
    const params = [];
    for (const part of queryStr.split('&')) {
      if (part === '') continue;
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) {
        params.push({ key: safeDecodeURIComponent(part), value: '', enabled: true });
      } else {
        params.push({
          key: safeDecodeURIComponent(part.slice(0, eqIdx)),
          value: safeDecodeURIComponent(part.slice(eqIdx + 1)),
          enabled: true
        });
      }
    }
    return params;
  }

  function classifyHeadersAndAuth(rawHeaderEntries) {
    const headers = [];
    const auth = defaultAuth();

    for (const entry of rawHeaderEntries || []) {
      if (!entry) continue;
      const key = String(entry.key ?? '').trim();
      const value = String(entry.value ?? '').trim();
      if (!key) continue;

      if (key.toLowerCase() === 'authorization') {
        const bearerMatch = value.match(/^bearer\s+(.+)$/i);
        if (bearerMatch) {
          auth.type = 'bearer';
          auth.token = bearerMatch[1].trim();
          continue;
        }
        const basicMatch = value.match(/^basic\s+([A-Za-z0-9+/=]+)$/i);
        if (basicMatch && !value.includes('{{')) {
          const decoded = decodeBase64Utf8(basicMatch[1]);
          if (decoded !== null && decoded.includes(':')) {
            const colon = decoded.indexOf(':');
            auth.type = 'basic';
            auth.username = decoded.slice(0, colon);
            auth.password = decoded.slice(colon + 1);
            continue;
          }
        }
      }

      headers.push({ key, value, enabled: entry.enabled !== false });
    }

    return { headers, auth };
  }

  function parseUrlEncodedString(str) {
    const pairs = [];
    const s = String(str ?? '').trim();
    if (!s) return pairs;
    for (const part of s.split('&')) {
      if (part === '') continue;
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) {
        pairs.push({ key: safeDecodeURIComponent(part), value: '', enabled: true });
      } else {
        pairs.push({
          key: safeDecodeURIComponent(part.slice(0, eqIdx)),
          value: safeDecodeURIComponent(part.slice(eqIdx + 1)),
          enabled: true
        });
      }
    }
    return pairs;
  }

  function findContentType(headers) {
    for (const h of headers || []) {
      if (h && String(h.key || '').toLowerCase() === 'content-type') {
        return String(h.value || '').toLowerCase();
      }
    }
    return '';
  }

  function buildBodySpec(rawBody, headers, explicitUrlEncodedPairs = null) {
    if (Array.isArray(explicitUrlEncodedPairs)) {
      return {
        mode: 'urlencoded',
        raw: '',
        urlencoded: explicitUrlEncodedPairs.map((p) => ({
          key: String(p.key ?? ''),
          value: String(p.value ?? ''),
          enabled: p.enabled !== false
        })),
        formdata: []
      };
    }

    if (rawBody == null || String(rawBody) === '') {
      return defaultBody();
    }

    const bodyStr = String(rawBody);
    const contentType = findContentType(headers);

    if (contentType.includes('application/x-www-form-urlencoded')) {
      return {
        mode: 'urlencoded',
        raw: '',
        urlencoded: parseUrlEncodedString(bodyStr),
        formdata: []
      };
    }

    let isJson = false;
    try {
      JSON.parse(bodyStr);
      isJson = true;
    } catch {
      isJson = contentType.includes('json');
    }

    return {
      mode: isJson ? 'json' : 'raw',
      raw: bodyStr,
      urlencoded: [],
      formdata: []
    };
  }

  function buildRequestSpec({ name, method, url, headers = [], auth = null, body = null }) {
    const cleanMethod = String(method || 'GET').toUpperCase();
    const finalMethod = HTTP_METHODS.has(cleanMethod) ? cleanMethod : 'GET';
    const cleanUrl = String(url || '').trim();
    const { headers: classifiedHeaders, auth: extractedAuth } = classifyHeadersAndAuth(headers);
    const finalAuth = auth && auth.type && auth.type !== 'none' ? auth : extractedAuth;
    const finalBody = body && body.mode ? body : defaultBody();

    return {
      name: String(name || `${finalMethod} ${cleanUrl.split('?')[0].slice(0, 32)}`).trim(),
      method: finalMethod,
      url: cleanUrl,
      params: extractParamsFromUrl(cleanUrl),
      headers: classifiedHeaders,
      auth: finalAuth,
      body: finalBody
    };
  }

  /* ==========================================================================
   * Format Detection
   * ========================================================================== */
  function stripLeadingJsComments(src) {
    let i = 0;
    const len = src.length;
    while (i < len) {
      while (i < len && /\s/.test(src[i])) i++;
      if (src[i] === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n') i++;
      } else if (src[i] === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        if (end === -1) return src.slice(i);
        i = end + 2;
      } else {
        break;
      }
    }
    return src.slice(i);
  }

  function looksLikeHttpTarget(target) {
    if (!target || typeof target !== 'string') return false;
    const t = target.trim();
    if (!t) return false;
    if (/^https?:\/\/\S+/i.test(t)) return true;
    if (/^\/\S*/.test(t)) return true;
    if (/^@[A-Za-z_][\w.-]*/.test(t)) return true;
    if (/^\{\{[^}]+\}\}/.test(t)) return true;
    if (/^localhost(?::\d+)?(?:[/?#].*)?$/i.test(t)) return true;
    if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/?#].*)?$/.test(t)) return true;
    if (/^\[[0-9a-fA-F:]+\](?::\d+)?(?:[/?#].*)?$/.test(t)) return true;
    if (/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?::\d+)?(?:[/?#].*)?$/.test(t)) return true;
    if (/^[A-Za-z0-9-]+:\d+(?:[/?#].*)?$/.test(t)) return true;
    return false;
  }

  function detectFormat(text) {
    if (typeof text !== 'string') return null;
    const trimmed = text.trim();
    if (!trimmed) return null;

    if (/^curl(\.exe)?(\s|$)/i.test(trimmed)) {
      return 'curl';
    }

    // Reject Bruno (.bru) files early
    if (/^\s*meta\s*\{/m.test(trimmed)) {
      return null;
    }

    // JS fetch(...) snippet (leading comments, optional const/let/var + await)
    const jsStart = stripLeadingJsComments(trimmed);
    if (/^(?:(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*)?(?:await\s+)?(?:(?:window|globalThis)\.)?fetch\s*\(/i.test(jsStart)) {
      return 'fetch';
    }

    // .http / .rest markers (### or @var =) take precedence over body content (e.g. PowerShell snippet in body)
    const hasDotHttpMarkers = /^\s*###/m.test(trimmed) || /^\s*@[A-Za-z_][\w.-]*\s*=/m.test(trimmed);
    if (hasDotHttpMarkers) {
      return 'dot-http';
    }

    const lines = trimmed.split(/\r?\n/);
    const firstNonEmpty = lines.find((l) => l.trim().length > 0) || '';
    if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+\s+HTTP\/\d(?:\.\d)?\s*$/i.test(firstNonEmpty.trim())) {
      return 'raw-http';
    }

    // Markerless single-request .http (e.g. leading # / // comments + METHOD url [HTTP/1.1], or METHOD https://...)
    // Checked before PowerShell cmdlets so request bodies containing Invoke-RestMethod/iwr do not shadow HTTP lines.
    for (const line of lines) {
      const l = line.trim();
      if (!l || l.startsWith('#') || l.startsWith('//')) continue;
      const reqMatch = l.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)(?:\s+(HTTP\/\d(?:\.\d)?))?\s*$/i);
      if (reqMatch) {
        const rawVerb = reqMatch[1];
        const target = reqMatch[2];
        const hasHttpVersion = Boolean(reqMatch[3]);
        if (hasHttpVersion || (rawVerb === rawVerb.toUpperCase() && looksLikeHttpTarget(target))) {
          return 'dot-http';
        }
      }
      break;
    }

    // PowerShell Invoke-WebRequest / Invoke-RestMethod / iwr / irm (with optional $var = prefix)
    const hasPsCmdlet = /(?:^|\r?\n)\s*(?:\$[A-Za-z_]\w*\s*=\s*\(?\s*)?(?:Invoke-WebRequest|Invoke-RestMethod|(?:iwr|irm)(?=\s+(?:-Uri\b|-Method\b|-Headers\b|-Body\b|-ContentType\b|-UseBasicParsing\b|-WebSession\b|-UserAgent\b|https?:\/\/|['"$])))/i.test(trimmed);
    const hasPsWebSession = /^\s*\$\w+\s*=\s*New-Object\s+Microsoft\.PowerShell\.Commands\.WebRequestSession/im.test(trimmed);
    const hasPsParam = /(?:^|\s)-(?:Uri|Method|Headers|Body|ContentType|UseBasicParsing|WebSession|UserAgent)\b/i.test(trimmed);
    if (hasPsCmdlet && (hasPsParam || hasPsWebSession || /\bhttps?:\/\//i.test(trimmed))) {
      return 'powershell';
    }

    return null;
  }

  /* ==========================================================================
   * Lexical / Recursive-Descent Fetch Parser (static literal parsing only)
   * ========================================================================== */
  function tokenizeFetchArgs(src, startIdx) {
    const tokens = [];
    let i = startIdx;
    const len = src.length;

    function readEscape() {
      if (i >= len) throw new ParseAbort('Unexpected end in escape');
      const ch = src[i++];
      switch (ch) {
        case 'n': return '\n';
        case 'r': return '\r';
        case 't': return '\t';
        case 'b': return '\b';
        case 'f': return '\f';
        case '\\': return '\\';
        case '"': return '"';
        case "'": return "'";
        case '`': return '`';
        case 'x': {
          const hex = src.slice(i, i + 2);
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new ParseAbort('Bad hex escape');
          i += 2;
          return String.fromCharCode(parseInt(hex, 16));
        }
        case 'u': {
          if (src[i] === '{') {
            const close = src.indexOf('}', i + 1);
            if (close === -1) throw new ParseAbort('Bad unicode escape');
            const hex = src.slice(i + 1, close);
            if (!/^[0-9a-fA-F]+$/.test(hex)) throw new ParseAbort('Bad unicode escape');
            i = close + 1;
            return String.fromCodePoint(parseInt(hex, 16));
          }
          const hex = src.slice(i, i + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new ParseAbort('Bad unicode escape');
          i += 4;
          return String.fromCharCode(parseInt(hex, 16));
        }
        default:
          return ch;
      }
    }

    let parenDepth = 1;
    while (i < len && parenDepth > 0) {
      const ch = src[i];

      if (/\s/.test(ch)) {
        i++;
        continue;
      }

      // Line comment
      if (ch === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n') i++;
        continue;
      }

      // Block comment
      if (ch === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        if (end === -1) throw new ParseAbort('Unterminated block comment');
        i = end + 2;
        continue;
      }

      // String literal '...' or "..."
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        let val = '';
        let closed = false;
        while (i < len) {
          const c = src[i++];
          if (c === '\\') {
            val += readEscape();
          } else if (c === quote) {
            closed = true;
            break;
          } else {
            val += c;
          }
        }
        if (!closed) throw new ParseAbort('Unterminated string');
        tokens.push({ type: 'STRING', value: val });
        continue;
      }

      // Static template literal `...` (reject ${...} interpolation!)
      if (ch === '`') {
        i++;
        let val = '';
        let closed = false;
        while (i < len) {
          const c = src[i++];
          if (c === '\\') {
            val += readEscape();
          } else if (c === '$' && src[i] === '{') {
            throw new ParseAbort('Dynamic template literal rejected');
          } else if (c === '`') {
            closed = true;
            break;
          } else {
            val += c;
          }
        }
        if (!closed) throw new ParseAbort('Unterminated template literal');
        tokens.push({ type: 'STRING', value: val });
        continue;
      }

      // Number literal (optional leading -)
      if (/[0-9]/.test(ch) || (ch === '-' && i + 1 < len && /[0-9]/.test(src[i + 1]))) {
        const numMatch = src.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
        if (!numMatch) throw new ParseAbort('Invalid number');
        i += numMatch[0].length;
        tokens.push({ type: 'NUMBER', value: Number(numMatch[0]) });
        continue;
      }

      // Identifier
      if (/[A-Za-z_$]/.test(ch)) {
        const idMatch = src.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
        i += idMatch[0].length;
        tokens.push({ type: 'IDENT', value: idMatch[0] });
        continue;
      }

      // Punctuation
      if ('{}[]():,.'.includes(ch)) {
        if (ch === '(') parenDepth++;
        else if (ch === ')') {
          parenDepth--;
          if (parenDepth === 0) {
            i++;
            break;
          }
        }
        tokens.push({ type: 'PUNCT', value: ch });
        i++;
        continue;
      }

      throw new ParseAbort(`Unexpected character: ${ch}`);
    }

    if (parenDepth !== 0) {
      throw new ParseAbort('Unbalanced fetch parentheses');
    }

    return tokens;
  }

  function parseFetchSnippet(text) {
    if (typeof text !== 'string' || !text.trim()) return null;

    const stripped = stripLeadingJsComments(text.trim());
    const prefixMatch = stripped.match(/^(?:(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*)?(?:await\s+)?(?:(?:window|globalThis)\.)?fetch\s*\(/i);
    if (!prefixMatch) return null;

    let tokens;
    try {
      tokens = tokenizeFetchArgs(stripped, prefixMatch[0].length);
    } catch {
      return null;
    }

    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];
    const expectPunct = (ch) => {
      const t = next();
      if (!t || t.type !== 'PUNCT' || t.value !== ch) {
        throw new ParseAbort(`Expected ${ch}`);
      }
      return t;
    };

    function parsePureLiteral() {
      const t = peek();
      if (!t) throw new ParseAbort('Unexpected EOF');

      if (t.type === 'STRING' || t.type === 'NUMBER') {
        next();
        return t.value;
      }

      if (t.type === 'IDENT') {
        if (t.value === 'true') { next(); return true; }
        if (t.value === 'false') { next(); return false; }
        if (t.value === 'null') { next(); return null; }
        if (t.value === 'undefined') { next(); return undefined; }

        // Safe JSON.stringify(<pureLiteral>, ...)
        if (t.value === 'JSON') {
          next();
          expectPunct('.');
          const fn = next();
          if (!fn || fn.type !== 'IDENT' || fn.value !== 'stringify') {
            throw new ParseAbort('Unsupported JSON method');
          }
          expectPunct('(');
          const arg0 = parsePureLiteral();
          let space;
          if (peek() && peek().type === 'PUNCT' && peek().value === ',') {
            next();
            if (peek() && !(peek().type === 'PUNCT' && peek().value === ')')) {
              const replacer = parsePureLiteral();
              if (replacer !== null && replacer !== undefined) {
                throw new ParseAbort('Unsupported JSON.stringify replacer');
              }
              if (peek() && peek().type === 'PUNCT' && peek().value === ',') {
                next();
                if (peek() && !(peek().type === 'PUNCT' && peek().value === ')')) {
                  space = parsePureLiteral();
                }
              }
            }
          }
          expectPunct(')');
          return JSON.stringify(arg0, null, space);
        }

        // Safe new URLSearchParams(...) or new Headers(...)
        if (t.value === 'new') {
          next();
          const ctor = next();
          if (!ctor || ctor.type !== 'IDENT') throw new ParseAbort('Invalid constructor');
          if (ctor.value !== 'URLSearchParams' && ctor.value !== 'Headers') {
            throw new ParseAbort(`Unsupported constructor: ${ctor.value}`);
          }
          expectPunct('(');
          let arg;
          if (peek() && !(peek().type === 'PUNCT' && peek().value === ')')) {
            arg = parsePureLiteral();
            if (peek() && peek().type === 'PUNCT' && peek().value === ',') next();
          }
          expectPunct(')');

          if (ctor.value === 'URLSearchParams') {
            const pairs = [];
            if (typeof arg === 'string') {
              pairs.push(...parseUrlEncodedString(arg));
            } else if (Array.isArray(arg)) {
              for (const item of arg) {
                if (Array.isArray(item) && item.length >= 1) {
                  pairs.push({ key: String(item[0] ?? ''), value: String(item[1] ?? ''), enabled: true });
                }
              }
            } else if (arg && typeof arg === 'object') {
              for (const [k, v] of Object.entries(arg)) {
                pairs.push({ key: k, value: String(v ?? ''), enabled: true });
              }
            }
            return { __ovoType: 'urlSearchParams', pairs };
          }

          // Headers
          const pairs = [];
          if (Array.isArray(arg)) {
            for (const item of arg) {
              if (Array.isArray(item) && item.length >= 2) {
                pairs.push({ key: String(item[0] ?? ''), value: String(item[1] ?? ''), enabled: true });
              }
            }
          } else if (arg && typeof arg === 'object') {
            for (const [k, v] of Object.entries(arg)) {
              pairs.push({ key: k, value: String(v ?? ''), enabled: true });
            }
          }
          return { __ovoType: 'headers', pairs };
        }

        throw new ParseAbort(`Unsupported identifier/call: ${t.value}`);
      }

      if (t.type === 'PUNCT' && t.value === '{') {
        next();
        const obj = {};
        while (peek() && !(peek().type === 'PUNCT' && peek().value === '}')) {
          const keyTok = next();
          if (!keyTok || (keyTok.type !== 'STRING' && keyTok.type !== 'IDENT' && keyTok.type !== 'NUMBER')) {
            throw new ParseAbort('Invalid object key');
          }
          const key = String(keyTok.value);
          expectPunct(':');
          const val = parsePureLiteral();
          if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
            obj[key] = val;
          }
          if (peek() && peek().type === 'PUNCT' && peek().value === ',') {
            next();
          } else {
            break;
          }
        }
        expectPunct('}');
        return obj;
      }

      if (t.type === 'PUNCT' && t.value === '[') {
        next();
        const arr = [];
        while (peek() && !(peek().type === 'PUNCT' && peek().value === ']')) {
          arr.push(parsePureLiteral());
          if (peek() && peek().type === 'PUNCT' && peek().value === ',') {
            next();
          } else {
            break;
          }
        }
        expectPunct(']');
        return arr;
      }

      throw new ParseAbort('Unexpected token in fetch options');
    }

    try {
      const urlTok = peek();
      if (!urlTok || urlTok.type !== 'STRING') return null;
      const url = parsePureLiteral();
      if (typeof url !== 'string' || !url.trim()) return null;

      let options = {};
      if (peek() && peek().type === 'PUNCT' && peek().value === ',') {
        next();
        if (peek()) {
          const parsedOpt = parsePureLiteral();
          if (parsedOpt != null && typeof parsedOpt !== 'object') return null;
          if (parsedOpt) options = parsedOpt;
          if (peek() && peek().type === 'PUNCT' && peek().value === ',') next();
        }
      }

      if (pos < tokens.length) return null;

      // Extract headers
      const rawHeaders = [];
      if (options.headers) {
        if (options.headers.__ovoType === 'headers') {
          rawHeaders.push(...options.headers.pairs);
        } else if (Array.isArray(options.headers)) {
          for (const pair of options.headers) {
            if (Array.isArray(pair) && pair.length >= 2) {
              rawHeaders.push({ key: String(pair[0]), value: String(pair[1]), enabled: true });
            }
          }
        } else if (typeof options.headers === 'object') {
          for (const [k, v] of Object.entries(options.headers)) {
            rawHeaders.push({ key: k, value: String(v ?? ''), enabled: true });
          }
        }
      }

      // Extract body
      let explicitUrlEncoded = null;
      let rawBody = null;
      if (options.body !== undefined && options.body !== null) {
        if (options.body.__ovoType === 'urlSearchParams') {
          explicitUrlEncoded = options.body.pairs;
        } else if (typeof options.body === 'string') {
          rawBody = options.body;
        } else if (typeof options.body === 'object') {
          rawBody = JSON.stringify(options.body);
        } else {
          rawBody = String(options.body);
        }
      }

      const hasBody = Boolean(explicitUrlEncoded) || (rawBody !== null && rawBody !== '');
      const method = options.method
        ? String(options.method).toUpperCase()
        : (hasBody ? 'POST' : 'GET');

      const bodySpec = buildBodySpec(rawBody, rawHeaders, explicitUrlEncoded);

      return buildRequestSpec({
        name: `fetch: ${method} ${url.split('?')[0].slice(0, 32)}`,
        method,
        url,
        headers: rawHeaders,
        body: bodySpec
      });
    } catch {
      return null;
    }
  }

  /* ==========================================================================
   * PowerShell Parser (Chrome Copy as PowerShell + exporter.js + iwr / irm)
   * ========================================================================== */
  function parsePowerShellSnippet(text) {
    if (typeof text !== 'string' || !text.trim()) return null;

    const src = text;
    const len = src.length;
    let i = 0;

    function skipHorizontalSpace() {
      while (i < len && (src[i] === ' ' || src[i] === '\t')) i++;
    }

    function skipSpaceAndContinuations(stopAtNewline = false) {
      while (i < len) {
        const ch = src[i];
        if (ch === ' ' || ch === '\t') {
          i++;
          continue;
        }
        if ((ch === '\r' || ch === '\n') && !stopAtNewline) {
          i++;
          continue;
        }
        // Backtick line continuation: ` followed by optional spaces and \r?\n
        if (ch === '`') {
          let j = i + 1;
          while (j < len && (src[j] === ' ' || src[j] === '\t')) j++;
          if (src[j] === '\r') j++;
          if (src[j] === '\n') {
            i = j + 1;
            continue;
          }
        }
        if (ch === '#') {
          while (i < len && src[i] !== '\n') i++;
          continue;
        }
        break;
      }
    }

    function decodePsEscape(ch) {
      switch (ch) {
        case 'n': return '\n';
        case 'r': return '\r';
        case 't': return '\t';
        case '0': return '\0';
        case 'a': return '\x07';
        case 'b': return '\b';
        case 'f': return '\f';
        case 'v': return '\v';
        case '"': return '"';
        case "'": return "'";
        case '$': return '$';
        case '`': return '`';
        default: return ch;
      }
    }

    function readSingleQuoted() {
      i++; // skip opening '
      let out = '';
      while (i < len) {
        const ch = src[i++];
        if (ch === "'") {
          if (src[i] === "'") {
            out += "'";
            i++;
          } else {
            return out;
          }
        } else {
          out += ch;
        }
      }
      return out;
    }

    function readDoubleQuoted() {
      i++; // skip opening "
      let out = '';
      while (i < len) {
        const ch = src[i++];
        if (ch === '`') {
          if (i < len) {
            out += decodePsEscape(src[i++]);
          }
        } else if (ch === '"') {
          return out;
        } else {
          out += ch;
        }
      }
      return out;
    }

    function readHereString(quoteChar) {
      i += 2; // skip @' or @"
      while (i < len && (src[i] === ' ' || src[i] === '\t')) i++;
      if (src[i] === '\r') i++;
      if (src[i] === '\n') i++;

      const closingMarker = quoteChar + '@';
      const outLines = [];
      while (i < len) {
        // Closing marker must appear at start of line
        const lineEndIdx = src.indexOf('\n', i);
        const line = lineEndIdx === -1 ? src.slice(i) : src.slice(i, lineEndIdx);
        const cleanLine = line.endsWith('\r') ? line.slice(0, -1) : line;
        if (cleanLine === closingMarker) {
          i = lineEndIdx === -1 ? len : lineEndIdx + 1;
          break;
        }
        if (quoteChar === '"') {
          let decoded = '';
          for (let k = 0; k < cleanLine.length; k++) {
            if (cleanLine[k] === '`' && k + 1 < cleanLine.length) {
              decoded += decodePsEscape(cleanLine[++k]);
            } else {
              decoded += cleanLine[k];
            }
          }
          outLines.push(decoded);
        } else {
          outLines.push(cleanLine);
        }
        i = lineEndIdx === -1 ? len : lineEndIdx + 1;
      }
      return outLines.join('\n');
    }

    function readBareToken(stopRe = /[\s;{}()=]/, stopAtUnmatchedCloseParen = false) {
      let out = '';
      let parenDepth = 0;
      while (i < len) {
        const ch = src[i];
        if (stopRe.test(ch)) break;
        if (stopAtUnmatchedCloseParen) {
          if (ch === '(') {
            parenDepth++;
          } else if (ch === ')') {
            if (parenDepth === 0) break;
            parenDepth--;
          }
        }
        if (ch === '`') {
          if (src[i + 1] === '\r' || src[i + 1] === '\n') break;
          if (i + 1 < len) {
            i++;
            out += decodePsEscape(src[i++]);
            continue;
          }
        }
        out += ch;
        i++;
      }
      return out;
    }

    function readHashtable(vars) {
      i += 2; // skip @{
      const entries = [];
      while (i < len) {
        skipSpaceAndContinuations(false);
        if (i >= len) break;
        if (src[i] === '}') {
          i++;
          break;
        }
        if (src[i] === ';') {
          i++;
          continue;
        }

        const prevI = i;
        // Key
        let key = '';
        if (src[i] === '"') key = readDoubleQuoted();
        else if (src[i] === "'") key = readSingleQuoted();
        else key = readBareToken(/[\s;{}()=]/);

        if (!key && i === prevI) {
          // Consume unexpected char (e.g. '(', '{', '=') to guarantee monotonic forward progress
          i++;
          continue;
        }

        skipSpaceAndContinuations(false);
        if (src[i] === '=') {
          i++;
          skipSpaceAndContinuations(false);
          const val = readValueExpr(vars, /[\s;{}]/);
          if (key) {
            entries.push({ key: String(key), value: val == null ? '' : String(val), enabled: true });
          }
        }
        skipSpaceAndContinuations(false);
        if (src[i] === ';') i++;
        if (i === prevI) i++;
      }
      return entries;
    }

    function readValueExpr(vars, bareStopRe = /[\s;|]/, stopAtUnmatchedCloseParen = false) {
      skipSpaceAndContinuations(false);
      if (i >= len) return '';
      if (src[i] === '@' && (src[i + 1] === "'" || src[i + 1] === '"')) {
        return readHereString(src[i + 1]);
      }
      if (src[i] === '@' && src[i + 1] === '{') {
        return readHashtable(vars);
      }
      if (src[i] === '"') return readDoubleQuoted();
      if (src[i] === "'") return readSingleQuoted();
      if (src[i] === '(') {
        // Balanced parenthesized expression (captured raw, e.g. New-Object)
        let depth = 0;
        const start = i;
        while (i < len) {
          if (src[i] === '"') readDoubleQuoted();
          else if (src[i] === "'") readSingleQuoted();
          else if (src[i] === '(') { depth++; i++; }
          else if (src[i] === ')') { depth--; i++; if (depth === 0) break; }
          else i++;
        }
        return src.slice(start, i);
      }
      const tok = readBareToken(bareStopRe, stopAtUnmatchedCloseParen);
      if (tok.startsWith('$') && vars && Object.prototype.hasOwnProperty.call(vars, tok.toLowerCase())) {
        return vars[tok.toLowerCase()];
      }
      return tok;
    }

    const vars = {};
    const sessionCookies = [];
    let sessionUserAgent = '';
    let cmdletArgs = null;
    let unwrappedOuterParen = false;

    // Parse statements sequentially until we parse the HTTP cmdlet
    while (i < len) {
      skipSpaceAndContinuations(false);
      if (i >= len) break;

      if (src[i] === ';') {
        i++;
        continue;
      }

      const prevOuterI = i;

      // Check for $session.Cookies.Add((New-Object System.Net.Cookie("k", "v", ...)))
      const cookieSlice = src.slice(i);
      const cookieCallMatch = cookieSlice.match(/^\$[A-Za-z_]\w*\.Cookies\.Add\s*\(/i);
      if (cookieCallMatch) {
        const lineEnd = src.indexOf('\n', i);
        const stmt = lineEnd === -1 ? src.slice(i) : src.slice(i, lineEnd);
        const m = stmt.match(/System\.Net\.Cookie\s*\(\s*["']([^"']+)["']\s*,\s*["']([^"']*)["']/i);
        if (m) {
          sessionCookies.push(`${m[1]}=${m[2]}`);
        }
        i = lineEnd === -1 ? len : lineEnd + 1;
        continue;
      }

      // Variable or property assignment: $var = ... or $session.UserAgent = ...
      const assignMatch = src.slice(i).match(/^(\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*=/);
      if (assignMatch) {
        const lhs = assignMatch[1].toLowerCase();
        i += assignMatch[0].length;
        skipSpaceAndContinuations(true);
        // Support $res = Invoke-RestMethod ... / $res = (Invoke-WebRequest ...)
        if (src[i] === '(' && /^\(\s*(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?=\s|$)/i.test(src.slice(i))) {
          i++;
          unwrappedOuterParen = true;
          skipSpaceAndContinuations(true);
          continue;
        }
        if (/^(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?=\s|$)/i.test(src.slice(i))) {
          continue;
        }
        const isHereString = src[i] === '@' && (src[i + 1] === "'" || src[i + 1] === '"');
        const val = readValueExpr(vars, /[\s;|]/);
        if (lhs.endsWith('.useragent') && typeof val === 'string') {
          sessionUserAgent = val;
        } else {
          vars[lhs] = val;
        }
        // Consume remainder of current line if any (e.g. New-Object args), unless readHereString already moved past '\n'
        if (!isHereString) {
          while (i < len && src[i] !== '\n' && src[i] !== ';') {
            if (src[i] === '"') readDoubleQuoted();
            else if (src[i] === "'") readSingleQuoted();
            else i++;
          }
        }
        continue;
      }

      // Check if this statement is Invoke-WebRequest / Invoke-RestMethod / iwr / irm
      const cmdMatch = src.slice(i).match(/^(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)(?=\s|$)/i);
      if (cmdMatch) {
        i += cmdMatch[0].length;
        const args = [];
        while (i < len) {
          skipSpaceAndContinuations(true);
          if (i >= len) break;
          if (unwrappedOuterParen && src[i] === ')') {
            i++;
            unwrappedOuterParen = false;
            break;
          }
          if (src[i] === '\r' || src[i] === '\n' || src[i] === ';') {
            i++;
            break;
          }
          if (src[i] === '|' && src[i + 1] !== '|') {
            // Stop at pipeline operator
            break;
          }
          const prevArgI = i;
          if (src[i] === '-' && i + 1 < len && /[A-Za-z]/.test(src[i + 1])) {
            args.push({ type: 'FLAG', value: readBareToken(/[\s;|]/, unwrappedOuterParen).toLowerCase() });
          } else {
            args.push({ type: 'VAL', value: readValueExpr(vars, /[\s;|]/, unwrappedOuterParen) });
          }
          if (i === prevArgI) {
            i++;
          }
        }
        cmdletArgs = args;
        break;
      }

      // Unknown line/statement: advance to next line
      while (i < len && src[i] !== '\n') i++;
      if (i === prevOuterI) i++;
    }

    if (!cmdletArgs) return null;

    let url = '';
    let method = '';
    let rawHeaders = [];
    let rawBody = null;
    let contentType = '';
    let userAgent = '';
    let usesWebSession = false;

    const VALUE_FLAGS = new Set([
      '-uri', '-method', '-headers', '-body', '-contenttype', '-useragent',
      '-websession', '-timeoutsec', '-maximumredirection', '-infile', '-outfile',
      '-proxy', '-authentication', '-token'
    ]);

    for (let idx = 0; idx < cmdletArgs.length; idx++) {
      const arg = cmdletArgs[idx];
      if (arg.type === 'FLAG') {
        const flag = arg.value;
        const nextArg = cmdletArgs[idx + 1];
        if (!VALUE_FLAGS.has(flag)) continue;
        if (!nextArg || nextArg.type === 'FLAG') continue;
        idx++;
        const val = nextArg.value;

        if (flag === '-uri') {
          url = String(val ?? '');
        } else if (flag === '-method') {
          method = String(val ?? '').toUpperCase();
        } else if (flag === '-headers') {
          if (Array.isArray(val)) {
            rawHeaders.push(...val);
          }
        } else if (flag === '-body') {
          if (Array.isArray(val)) {
            // Hashtable passed directly to -Body (form urlencoded / JSON map)
            rawBody = val;
          } else {
            rawBody = val == null ? null : String(val);
          }
        } else if (flag === '-contenttype') {
          contentType = String(val ?? '');
        } else if (flag === '-useragent') {
          userAgent = String(val ?? '');
        } else if (flag === '-websession') {
          usesWebSession = true;
        }
      } else if (!url && typeof arg.value === 'string' && /^https?:\/\//i.test(arg.value)) {
        url = arg.value;
      }
    }

    if (!url || !url.trim()) return null;

    if (contentType && !rawHeaders.some((h) => String(h.key || '').toLowerCase() === 'content-type')) {
      rawHeaders.push({ key: 'Content-Type', value: contentType, enabled: true });
    }
    const effectiveUA = userAgent || (usesWebSession ? sessionUserAgent : '');
    if (effectiveUA && !rawHeaders.some((h) => String(h.key || '').toLowerCase() === 'user-agent')) {
      rawHeaders.push({ key: 'User-Agent', value: effectiveUA, enabled: true });
    }
    if (usesWebSession && sessionCookies.length > 0 && !rawHeaders.some((h) => String(h.key || '').toLowerCase() === 'cookie')) {
      rawHeaders.push({ key: 'Cookie', value: sessionCookies.join('; '), enabled: true });
    }

    let explicitUrlEncoded = null;
    let bodyString = null;
    if (Array.isArray(rawBody)) {
      if (findContentType(rawHeaders).includes('json')) {
        const obj = {};
        for (const p of rawBody) {
          if (p && p.key !== '__proto__' && p.key !== 'constructor' && p.key !== 'prototype') {
            obj[p.key] = p.value;
          }
        }
        bodyString = JSON.stringify(obj);
      } else {
        explicitUrlEncoded = rawBody;
      }
    } else {
      bodyString = rawBody;
    }

    const hasBody = Boolean(explicitUrlEncoded) || (bodyString !== null && bodyString !== '');
    const finalMethod = method || (hasBody ? 'POST' : 'GET');
    const bodySpec = buildBodySpec(bodyString, rawHeaders, explicitUrlEncoded);

    return buildRequestSpec({
      name: `PowerShell: ${finalMethod} ${url.split('?')[0].slice(0, 32)}`,
      method: finalMethod,
      url,
      headers: rawHeaders,
      body: bodySpec
    });
  }

  /* ==========================================================================
   * RFC 7230 Raw HTTP Message Parser
   * ========================================================================== */
  function parseRawHttpMessage(text) {
    if (typeof text !== 'string' || !text.trim()) return null;

    const cleaned = text.replace(/^(?:[ \t]*\r?\n)+/, '');
    const blankSplitMatch = cleaned.match(/\r?\n\r?\n/);
    const headPart = blankSplitMatch ? cleaned.slice(0, blankSplitMatch.index) : cleaned;
    const rawBody = blankSplitMatch ? cleaned.slice(blankSplitMatch.index + blankSplitMatch[0].length) : '';

    const headLines = headPart.split(/\r?\n/);
    if (headLines.length === 0) return null;

    const reqLineMatch = headLines[0].trim().match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)\s+HTTP\/\d(?:\.\d)?\s*$/i);
    if (!reqLineMatch) return null;

    const method = reqLineMatch[1].toUpperCase();
    const target = reqLineMatch[2];
    const headers = [];
    let hostHeader = '';

    for (let idx = 1; idx < headLines.length; idx++) {
      const line = headLines[idx];
      if (!line.trim()) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trim();
      if (!key) continue;
      if (key.toLowerCase() === 'host') {
        hostHeader = value;
      }
      headers.push({ key, value, enabled: true });
    }

    let url = target;
    if (!/^https?:\/\//i.test(target) && hostHeader) {
      const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(hostHeader);
      const scheme = isLocal ? 'http://' : 'https://';
      const pathPart = target.startsWith('/') ? target : `/${target}`;
      url = `${scheme}${hostHeader}${pathPart}`;
    }

    const effectiveBody = rawBody.trim() === '' ? null : rawBody;
    const bodySpec = buildBodySpec(effectiveBody, headers);

    return buildRequestSpec({
      name: `HTTP: ${method} ${url.split('?')[0].slice(0, 32)}`,
      method,
      url,
      headers,
      body: bodySpec
    });
  }

  /* ==========================================================================
   * .http / .rest File Parser (VS Code REST Client / JetBrains)
   * ========================================================================== */
  function replaceDeclaredVars(text, declaredKeys) {
    if (typeof text !== 'string' || !text || declaredKeys.size === 0) return text;
    return text.replace(/(^|[^A-Za-z0-9_])@([A-Za-z_][\w.-]*)/g, (full, prefix, varName, offset, whole) => {
      if (!declaredKeys.has(varName)) return full;
      // Avoid touching {{@Chain.json.id}}
      const before = whole.slice(0, offset + prefix.length);
      if (before.endsWith('{{')) return full;
      return `${prefix}{{${varName}}}`;
    });
  }

  function parseDotHttpFile(text) {
    if (typeof text !== 'string' || !text.trim()) return null;

    const parts = text.split(/^\s*###(.*)$/m);
    const rawBlocks = [];
    if (parts.length === 1) {
      rawBlocks.push({ title: '', body: parts[0] });
    } else {
      if (parts[0].trim()) {
        rawBlocks.push({ title: '', body: parts[0] });
      }
      for (let i = 1; i < parts.length; i += 2) {
        rawBlocks.push({
          title: String(parts[i] || '').trim(),
          body: String(parts[i + 1] || '')
        });
      }
    }

    const hasFileMarkers = parts.length > 1 || /^\s*@[A-Za-z_][\w.-]*\s*=/m.test(text);
    const variablesMap = new Map();
    const parsedBlocks = [];

    for (const block of rawBlocks) {
      const lines = block.body.split(/\r?\n/);
      let idx = 0;
      let commentName = '';

      // Preamble: comments, blank lines, @var = value
      while (idx < lines.length) {
        const line = lines[idx];
        const trimmed = line.trim();
        if (!trimmed) {
          idx++;
          continue;
        }
        const commentMatch = trimmed.match(/^(?:#|\/\/)\s*(.*)$/);
        if (commentMatch) {
          const nameTag = commentMatch[1].match(/^@name\s+(.+)$/i);
          if (nameTag && !commentName) {
            commentName = nameTag[1].trim();
          }
          idx++;
          continue;
        }
        const varMatch = trimmed.match(/^@([A-Za-z_][\w.-]*)\s*=\s*(.*)$/);
        if (varMatch) {
          variablesMap.set(varMatch[1], varMatch[2].trim());
          idx++;
          continue;
        }
        break;
      }

      if (idx >= lines.length) continue;

      const reqLineMatch = lines[idx].trim().match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)(?:\s+(HTTP\/\d(?:\.\d)?))?\s*$/i);
      if (!reqLineMatch) continue;

      const rawVerb = reqLineMatch[1];
      const rawTarget = reqLineMatch[2];
      const hasHttpVersion = Boolean(reqLineMatch[3]);
      if (!hasHttpVersion) {
        if (!hasFileMarkers && rawVerb !== rawVerb.toUpperCase()) continue;
        if (!looksLikeHttpTarget(rawTarget)) continue;
      }

      const method = rawVerb.toUpperCase();
      let rawUrl = rawTarget;
      idx++;

      // Optional multi-line query continuations (?foo=1 / &bar=2)
      while (idx < lines.length) {
        const trimmed = lines[idx].trim();
        if (/^[?&]\S+/.test(trimmed)) {
          rawUrl += trimmed;
          idx++;
        } else {
          break;
        }
      }

      // Headers until first blank line
      const rawHeaders = [];
      while (idx < lines.length) {
        const line = lines[idx];
        const trimmed = line.trim();
        if (!trimmed) {
          idx++;
          break;
        }
        if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
          idx++;
          continue;
        }
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1) {
          const key = line.slice(0, colonIdx).trim();
          const value = line.slice(colonIdx + 1).trim();
          if (key) rawHeaders.push({ key, value, enabled: true });
        }
        idx++;
      }

      // Body: everything remaining, trimming trailing blank lines
      while (idx < lines.length && lines[idx].trim() === '') idx++;
      let endIdx = lines.length;
      while (endIdx > idx && lines[endIdx - 1].trim() === '') endIdx--;
      const rawBody = idx < endIdx ? lines.slice(idx, endIdx).join('\n') : '';

      parsedBlocks.push({
        title: block.title || commentName || '',
        method,
        rawUrl,
        rawHeaders,
        rawBody
      });
    }

    if (parsedBlocks.length === 0) return null;

    const declaredKeys = new Set(variablesMap.keys());
    const requests = parsedBlocks.map((b) => {
      const url = replaceDeclaredVars(b.rawUrl, declaredKeys);
      const headers = b.rawHeaders.map((h) => ({
        key: replaceDeclaredVars(h.key, declaredKeys),
        value: replaceDeclaredVars(h.value, declaredKeys),
        enabled: true
      }));
      const rawBody = b.rawBody ? replaceDeclaredVars(b.rawBody, declaredKeys) : null;
      const bodySpec = buildBodySpec(rawBody, headers);
      return buildRequestSpec({
        name: b.title || `${b.method} ${url.split('?')[0].slice(0, 40)}`,
        method: b.method,
        url,
        headers,
        body: bodySpec
      });
    });

    const variables = Array.from(variablesMap.entries()).map(([key, value]) => ({ key, value }));
    return { variables, requests };
  }

  /* ==========================================================================
   * Sanitized .http Collection Serializer
   * ========================================================================== */
  function isTemplateRef(value) {
    const s = String(value ?? '').trim();
    return /^\{\{[^}]+\}\}$/.test(s);
  }

  const REDACTED_SECRET_MARKER = '[REDACTED_SECRET]';
  const AUTH_SECRET_FIELDS = ['token', 'password', 'keyValue', 'clientSecret', 'secretKey', 'sessionToken'];

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function addSecretVariants(set, val) {
    if (typeof val !== 'string' || val.length === 0) return;
    set.add(val);
    try {
      const jsonEscaped = JSON.stringify(val).slice(1, -1);
      if (jsonEscaped && jsonEscaped !== val) set.add(jsonEscaped);
    } catch {
      // Ignore unserializable values
    }
    try {
      const encoded = encodeURIComponent(val);
      if (encoded !== val) {
        set.add(encoded);
        const lowerEncoded = encoded.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
        if (lowerEncoded !== encoded) set.add(lowerEncoded);
        const plusEncoded = encoded.replace(/%20/g, '+');
        if (plusEncoded !== encoded) set.add(plusEncoded);
        const lowerPlusEncoded = lowerEncoded.replace(/%20/g, '+');
        if (lowerPlusEncoded !== lowerEncoded) set.add(lowerPlusEncoded);
      }
    } catch {
      // Ignore malformed surrogate pairs
    }
  }

  function prepareSecretValues(variables) {
    const set = new Set();
    for (const v of variables || []) {
      if (v && v.secret === true && typeof v.value === 'string' && v.value.length > 0) {
        addSecretVariants(set, v.value);
      }
    }
    return Array.from(set).sort((a, b) => b.length - a.length);
  }

  function compileSecretRegex(sortedSecrets) {
    if (!sortedSecrets || sortedSecrets.length === 0) return null;
    const longer = [];
    const shorterOrEqual = [];
    for (const s of sortedSecrets) {
      if (!s) continue;
      if (s.length > REDACTED_SECRET_MARKER.length) longer.push(escapeRegExp(s));
      else shorterOrEqual.push(escapeRegExp(s));
    }
    if (longer.length === 0 && shorterOrEqual.length === 0) return null;
    const parts = [...longer, escapeRegExp(REDACTED_SECRET_MARKER), ...shorterOrEqual];
    return new RegExp(parts.join('|'), 'g');
  }

  const QUERY_PART_TARGETS = ['{{', REDACTED_SECRET_MARKER];

  function safeEncodeQueryComponent(str) {
    try {
      return encodeURIComponent(str);
    } catch {
      let sanitized = '';
      for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF) {
          if (i + 1 < str.length) {
            const next = str.charCodeAt(i + 1);
            if (next >= 0xDC00 && next <= 0xDFFF) {
              sanitized += str[i] + str[i + 1];
              i++;
              continue;
            }
          }
          sanitized += '\uFFFD';
        } else if (code >= 0xDC00 && code <= 0xDFFF) {
          sanitized += '\uFFFD';
        } else {
          sanitized += str[i];
        }
      }
      return encodeURIComponent(sanitized);
    }
  }

  function encodeQueryPartPreservingPlaceholders(value) {
    const str = String(value ?? '');
    if (!str) return '';
    const out = [];
    let pos = 0;
    const len = str.length;
    const nextHits = [-2, -2];
    let noMoreTemplates = false;

    while (pos < len) {
      let next = -1;
      let isRedacted = false;

      if (!noMoreTemplates) {
        if (nextHits[0] === -2 || (nextHits[0] !== -1 && nextHits[0] < pos)) {
          nextHits[0] = str.indexOf(QUERY_PART_TARGETS[0], pos);
        }
      }
      if (nextHits[1] === -2 || (nextHits[1] !== -1 && nextHits[1] < pos)) {
        nextHits[1] = str.indexOf(QUERY_PART_TARGETS[1], pos);
      }

      const nextTpl = noMoreTemplates ? -1 : nextHits[0];
      const nextRed = nextHits[1];

      if (nextTpl !== -1 && (nextRed === -1 || nextTpl <= nextRed)) {
        next = nextTpl;
      } else if (nextRed !== -1) {
        next = nextRed;
        isRedacted = true;
      }

      if (next === -1) {
        out.push(safeEncodeQueryComponent(str.slice(pos)));
        break;
      }

      if (isRedacted) {
        if (next > pos) out.push(safeEncodeQueryComponent(str.slice(pos, next)));
        out.push(REDACTED_SECRET_MARKER);
        pos = next + REDACTED_SECRET_MARKER.length;
      } else {
        const close = str.indexOf('}', next + 2);
        if (close === -1) {
          out.push(safeEncodeQueryComponent(str.slice(pos, next + 2)));
          pos = next + 2;
          noMoreTemplates = true;
          nextHits[0] = -1;
        } else if (close + 1 < len && str[close + 1] === '}' && close > next + 2) {
          if (next > pos) out.push(safeEncodeQueryComponent(str.slice(pos, next)));
          out.push(str.slice(next, close + 2));
          pos = close + 2;
        } else {
          out.push(safeEncodeQueryComponent(str.slice(pos, close + 1)));
          pos = close + 1;
        }
      }
    }
    return out.join('');
  }

  function redactSecretsInText(text, sortedSecretsOrRegex) {
    const s = String(text ?? '');
    if (!s || !sortedSecretsOrRegex) return s;
    const re = sortedSecretsOrRegex instanceof RegExp
      ? sortedSecretsOrRegex
      : compileSecretRegex(sortedSecretsOrRegex);
    if (!re) return s;
    return s.replace(re, REDACTED_SECRET_MARKER);
  }

  function redactUrlUserinfo(url) {
    return String(url ?? '').replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/?#]+)/, (full, scheme, authority) => {
      const atIdx = authority.lastIndexOf('@');
      if (atIdx === -1) return full;
      const rawInfo = authority.slice(0, atIdx);
      const hostPart = authority.slice(atIdx + 1);
      const colonIdx = rawInfo.indexOf(':');
      if (colonIdx !== -1) {
        const u = rawInfo.slice(0, colonIdx);
        const p = rawInfo.slice(colonIdx + 1);
        return `${scheme}${isTemplateRef(u) ? u : '[REDACTED]'}:${isTemplateRef(p) ? p : '[REDACTED]'}@${hostPart}`;
      }
      return `${scheme}${isTemplateRef(rawInfo) ? rawInfo : '[REDACTED]'}@${hostPart}`;
    });
  }

  function collectItemAuthSecrets(auth) {
    if (!auth || typeof auth !== 'object') return [];
    const set = new Set();
    for (const field of AUTH_SECRET_FIELDS) {
      const val = auth[field];
      if (typeof val === 'string' && val.length > 0 && !isTemplateRef(val)) {
        addSecretVariants(set, val);
      }
    }
    return Array.from(set);
  }

  function serializeCollectionToDotHttp(collection) {
    if (!collection || typeof collection !== 'object') return '';

    const vars = Array.isArray(collection.variables) ? collection.variables : [];
    const items = Array.isArray(collection.items) ? collection.items : [];
    const baseSecrets = prepareSecretValues(vars);
    const baseSecretRegex = compileSecretRegex(baseSecrets);
    const scrubVars = (val) => redactSecretsInText(val, baseSecretRegex);

    const lines = [];
    lines.push(`# ${collection.name || 'Collection'}`);

    const activeVars = vars.filter((v) => v && v.key && v.enabled !== false);
    if (activeVars.length > 0) {
      lines.push('');
      for (const v of activeVars) {
        if (v.secret) {
          lines.push(`@${v.key} = `);
        } else {
          lines.push(`@${v.key} = ${scrubVars(v.value ?? '')}`);
        }
      }
    }

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const authSecrets = collectItemAuthSecrets(item.auth);
      const itemRegex = authSecrets.length > 0
        ? compileSecretRegex(Array.from(new Set([...baseSecrets, ...authSecrets])).sort((a, b) => b.length - a.length))
        : baseSecretRegex;
      const scrub = (val) => redactSecretsInText(val, itemRegex);

      const method = String(item.method || 'GET').toUpperCase();
      let fullUrl = String(item.url || '').trim();

      if (Array.isArray(item.params) && item.params.length > 0 && !fullUrl.includes('?')) {
        const qp = item.params
          .filter((p) => p && p.key && p.enabled !== false)
          .map((p) => `${encodeQueryPartPreservingPlaceholders(scrub(p.key ?? ''))}=${encodeQueryPartPreservingPlaceholders(scrub(p.value ?? ''))}`);
        if (qp.length > 0) {
          fullUrl += `?${qp.join('&')}`;
        }
      }

      fullUrl = scrub(redactUrlUserinfo(fullUrl));

      lines.push('');
      lines.push(`### ${item.name || `${method} ${fullUrl}`}`);
      lines.push(`${method} ${fullUrl}`);

      const itemHeaders = Array.isArray(item.headers) ? item.headers : [];
      let hasAuthorizationHeader = false;
      for (const h of itemHeaders) {
        if (!h || !h.key || h.enabled === false) continue;
        const key = String(h.key).trim();
        if (!key) continue;
        if (key.toLowerCase() === 'authorization') hasAuthorizationHeader = true;

        if (SENSITIVE_HEADER_RE.test(key)) {
          const valStr = String(h.value ?? '').trim();
          if (isTemplateRef(valStr) || /^bearer\s+\{\{[^}]+\}\}$/i.test(valStr)) {
            lines.push(`${key}: ${valStr}`);
          } else {
            lines.push(`${key}: [REDACTED]`);
          }
        } else {
          lines.push(`${key}: ${scrub(h.value ?? '')}`);
        }
      }

      const auth = item.auth;
      if (auth && typeof auth === 'object' && auth.type && auth.type !== 'none' && auth.type !== 'inherit') {
        if ((auth.type === 'bearer' || auth.type === 'oauth2') && !hasAuthorizationHeader) {
          const tok = String(auth.token ?? '').trim();
          lines.push(`Authorization: Bearer ${isTemplateRef(tok) ? tok : '[REDACTED]'}`);
        } else if (auth.type === 'basic' && !hasAuthorizationHeader) {
          lines.push('Authorization: Basic [REDACTED]');
        } else if (auth.type === 'apikey' && auth.addTo !== 'query' && auth.keyName) {
          const kv = String(auth.keyValue ?? '').trim();
          lines.push(`${auth.keyName}: ${isTemplateRef(kv) ? kv : '[REDACTED]'}`);
        }
      }

      const body = item.body;
      if (body && typeof body === 'object' && body.mode && body.mode !== 'none') {
        let bodyOut = '';
        if (body.mode === 'json' || body.mode === 'raw') {
          bodyOut = scrub(body.raw ?? '');
        } else if (body.mode === 'graphql') {
          const scrubDeepForJson = (value) => {
            if (typeof value === 'string') return scrub(value);
            if (Array.isArray(value)) return value.map((entry) => scrubDeepForJson(entry));
            if (value && typeof value === 'object') {
              const out = {};
              for (const [k, v] of Object.entries(value)) {
                if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
                out[k] = scrubDeepForJson(v);
              }
              return out;
            }
            return value;
          };
          let varsObj = {};
          if (typeof body.graphqlVars === 'string' && body.graphqlVars.trim()) {
            try {
              varsObj = scrubDeepForJson(JSON.parse(body.graphqlVars));
            } catch {
              varsObj = scrub(body.graphqlVars);
            }
          } else if (body.graphqlVars && typeof body.graphqlVars === 'object') {
            varsObj = scrubDeepForJson(body.graphqlVars);
          }
          bodyOut = scrub(JSON.stringify({ query: scrub(body.graphqlQuery || ''), variables: varsObj }, null, 2));
        } else if (body.mode === 'urlencoded') {
          const pairs = Array.isArray(body.urlencoded) ? body.urlencoded : [];
          bodyOut = pairs
            .filter((p) => p && p.enabled !== false)
            .map((p) => `${encodeQueryPartPreservingPlaceholders(scrub(p.key ?? ''))}=${encodeQueryPartPreservingPlaceholders(scrub(p.value ?? ''))}`)
            .join('&');
        } else if (body.mode === 'formdata') {
          const pairs = Array.isArray(body.formdata) ? body.formdata : [];
          bodyOut = pairs
            .filter((p) => p && p.enabled !== false)
            .map((p) => (p.type === 'file' ? `${scrub(p.key ?? '')}=[FILE:${scrub(p.fileName || 'file')}]` : `${scrub(p.key ?? '')}=${scrub(p.value ?? '')}`))
            .join('\n');
        }
        if (bodyOut) {
          lines.push('');
          lines.push(bodyOut);
        }
      }
    }

    return lines.join('\n');
  }

  return {
    detectFormat,
    parseFetchSnippet,
    parsePowerShellSnippet,
    parseRawHttpMessage,
    parseDotHttpFile,
    serializeCollectionToDotHttp
  };
});
