'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { CdoError } = require('./errors');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(input) {
  const clean = String(input || '').toUpperCase().replace(/[\s=]+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) throw new Error('Segredo Base32 inválido para TOTP.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function computeTotp(secretBase32, { digits = 6, period = 30, algorithm = 'sha1', nowMs = Date.now() } = {}) {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(Math.floor(nowMs / 1000) / period);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac(String(algorithm || 'sha1').toLowerCase(), key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(binCode % mod).padStart(digits, '0');
}

function splitArgs(raw) {
  const args = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\' && i + 1 < raw.length) cur += raw[++i];
      else if (ch === quote) { args.push(cur); cur = ''; quote = null; }
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur = ''; continue; }
    if (ch === ',') { args.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '') args.push(cur.trim());
  return args;
}

function resolveSecretArg(arg, vault, secrets) {
  const trimmed = String(arg || '').trim();
  if (trimmed.startsWith('vault.')) {
    const key = trimmed.slice('vault.'.length).trim();
    if (!vault || vault.status?.().unlocked === false) {
      throw new CdoError('VAULT_LOCKED', 'Cofre bloqueado para resolver função criptográfica inline.');
    }
    const res = vault.getSecret(key);
    if (!res?.ok || res.value === undefined) {
      throw new CdoError('VAULT_KEY_NOT_FOUND', `Chave "${key}" não encontrada no cofre.`);
    }
    if (res.value) secrets.push(String(res.value));
    return String(res.value);
  }
  return trimmed;
}

function resolveInlineString(str, { vault, allowedDir, nowMs, requestBody, secrets }) {
  if (typeof str !== 'string' || !str.includes('{{$')) return str;
  return str.replace(/\{\{\s*(\$(?:totp|hmacSha256Base64|hmacSha256|sha256|base64Url|base64|file)\([^}]*\))\s*\}\}/g, (match, expr) => {
    const m = /^\$([A-Za-z0-9_]+)\(([\s\S]*)\)$/.exec(expr.trim());
    if (!m) return match;
    const fn = m[1];
    const args = splitArgs(m[2]);

    if (fn === 'totp') {
      const secret = resolveSecretArg(args[0], vault, secrets);
      const digits = Number(args[1]) || 6;
      const period = Number(args[2]) || 30;
      const alg = args[3] || 'sha1';
      return computeTotp(secret, { digits, period, algorithm: alg, nowMs });
    }
    if (fn === 'hmacSha256' || fn === 'hmacSha256Base64') {
      const secret = resolveSecretArg(args[0], vault, secrets);
      const dataArg = args[1] === 'request.body' ? String(requestBody ?? '') : String(args[1] ?? '');
      const digest = crypto.createHmac('sha256', secret).update(dataArg, 'utf8');
      return fn === 'hmacSha256Base64' ? digest.digest('base64') : digest.digest('hex');
    }
    if (fn === 'sha256') {
      const dataArg = args[0] === 'request.body' ? String(requestBody ?? '') : String(args[0] ?? '');
      return crypto.createHash('sha256').update(dataArg, 'utf8').digest('hex');
    }
    if (fn === 'base64') {
      return Buffer.from(String(args[0] ?? ''), 'utf8').toString('base64');
    }
    if (fn === 'base64Url') {
      return Buffer.from(String(args[0] ?? ''), 'utf8').toString('base64url');
    }
    if (fn === 'file') {
      if (!allowedDir) {
        throw new CdoError('FILE_INLINE_FORBIDDEN', 'Nenhuma pasta permitida configurada para {{$file(...)}}.');
      }
      const target = path.resolve(allowedDir, String(args[0] || ''));
      const rel = path.relative(path.resolve(allowedDir), target);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new CdoError('FILE_INLINE_PATH_TRAVERSAL', 'Caminho fora da pasta permitida para {{$file(...)}}.');
      }
      const stat = fs.statSync(target);
      if (stat.size > 512 * 1024) {
        throw new CdoError('FILE_INLINE_TOO_LARGE', 'Arquivo excede limite de 512 KB para {{$file(...)}}.');
      }
      return fs.readFileSync(target, 'utf8');
    }
    return match;
  });
}

function resolveInlineFunctions(requestSpec, { vault = null, allowedDir = null, nowMs = Date.now() } = {}) {
  const secrets = [];
  const cloned = structuredClone(requestSpec || {});
  const ctx = { vault, allowedDir, nowMs, requestBody: '', secrets };

  if (cloned.body) {
    if (typeof cloned.body.raw === 'string') {
      cloned.body.raw = resolveInlineString(cloned.body.raw, ctx);
      ctx.requestBody = cloned.body.raw;
    }
    if (typeof cloned.body.graphqlQuery === 'string') {
      cloned.body.graphqlQuery = resolveInlineString(cloned.body.graphqlQuery, ctx);
    }
    if (typeof cloned.body.graphqlVars === 'string') {
      cloned.body.graphqlVars = resolveInlineString(cloned.body.graphqlVars, ctx);
    }
  }

  if (typeof cloned.url === 'string') {
    cloned.url = resolveInlineString(cloned.url, ctx);
  }
  if (Array.isArray(cloned.headers)) {
    for (const h of cloned.headers) {
      if (h && typeof h.value === 'string') h.value = resolveInlineString(h.value, ctx);
    }
  }
  if (cloned.auth && typeof cloned.auth === 'object') {
    for (const k of ['token', 'username', 'password', 'keyValue']) {
      if (typeof cloned.auth[k] === 'string') cloned.auth[k] = resolveInlineString(cloned.auth[k], ctx);
    }
  }

  return { ok: true, spec: cloned, secrets };
}

module.exports = {
  decodeBase32,
  computeTotp,
  resolveInlineFunctions
};
