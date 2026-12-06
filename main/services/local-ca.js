'use strict';

const crypto = require('node:crypto');

// Codificador DER mínimo para X.509 v3 ECDSA P-256 (zero dependências externas)
function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}

function derInt(numOrBuf) {
  let b = Buffer.isBuffer(numOrBuf) ? numOrBuf : Buffer.from([numOrBuf]);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return derTag(0x02, b);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    const stack = [v & 0x7f];
    while (v >= 128) {
      v >>= 7;
      stack.unshift((v & 0x7f) | 0x80);
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const s = `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derTag(0x17, Buffer.from(s, 'ascii'));
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0]), buf]));
}

function buildName(cn) {
  return derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8(cn))));
}

function spkiFromPublicKey(publicKeyPem) {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  return keyObj.export({ type: 'spki', format: 'der' });
}

function toPemCert(der) {
  const b64 = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

function signTbs(tbsDer, issuerKeyPem) {
  const sig = crypto.sign('sha256', tbsDer, issuerKeyPem);
  const certDer = derSeq(
    tbsDer,
    derSeq(derOid('1.2.840.10045.4.3.2')), // ecdsa-with-SHA256
    derBitString(sig)
  );
  return toPemCert(certDer);
}

function generateRootCa(cn = 'Ovo Frito Local MITM CA') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const now = new Date();
  const later = new Date(now.getTime() + 3650 * 86400000);
  const serial = crypto.randomBytes(8);
  serial[0] &= 0x7f;
  const bcExt = derSeq(derOid('2.5.29.19'), Buffer.from([0x01, 0x01, 0xff]), derTag(0x04, derSeq(Buffer.from([0x01, 0x01, 0xff]))));
  const tbs = derSeq(
    derTag(0xa0, derInt(2)), // v3
    derInt(serial),
    derSeq(derOid('1.2.840.10045.4.3.2')),
    buildName(cn),
    derSeq(derUtcTime(now), derUtcTime(later)),
    buildName(cn),
    spkiFromPublicKey(publicKey),
    derTag(0xa3, derSeq(bcExt))
  );
  return { keyPem: privateKey, certPem: signTbs(tbs, privateKey) };
}

function generateLeafCert({ hostname, caKeyPem, caCertCn = 'Ovo Frito Local MITM CA' }) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const now = new Date(Date.now() - 60000);
  const later = new Date(Date.now() + 90 * 86400000);
  const serial = crypto.randomBytes(8);
  serial[0] &= 0x7f;
  const sanTag = /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
    ? derTag(0x87, Buffer.from(hostname.split('.').map(Number)))
    : derTag(0x82, Buffer.from(hostname, 'ascii'));
  const sanExt = derSeq(derOid('2.5.29.17'), derTag(0x04, derSeq(sanTag)));
  const tbs = derSeq(
    derTag(0xa0, derInt(2)),
    derInt(serial),
    derSeq(derOid('1.2.840.10045.4.3.2')),
    buildName(caCertCn),
    derSeq(derUtcTime(now), derUtcTime(later)),
    buildName(hostname),
    spkiFromPublicKey(publicKey),
    derTag(0xa3, derSeq(sanExt))
  );
  return { key: privateKey, cert: signTbs(tbs, caKeyPem) };
}

const VAULT_CA_KEY = '__proxy_mitm_ca_key';
const VAULT_CA_CERT = '__proxy_mitm_ca_cert';

function ensureMitmCaInVault(vault) {
  if (!vault || vault.status?.().unlocked === false) {
    throw new Error('Desbloqueie o Cofre antes de ativar a captura HTTPS (MITM).');
  }
  const existingKey = vault.getSecret(VAULT_CA_KEY);
  const existingCert = vault.getSecret(VAULT_CA_CERT);
  if (existingKey?.ok && existingCert?.ok && existingKey.value && existingCert.value) {
    return { keyPem: existingKey.value, certPem: existingCert.value };
  }
  const ca = generateRootCa();
  vault.setSecret(VAULT_CA_KEY, ca.keyPem);
  vault.setSecret(VAULT_CA_CERT, ca.certPem);
  return ca;
}

function matchesMitmAllowlist(hostname, allowlist = []) {
  const h = String(hostname || '').toLowerCase();
  for (const pat of allowlist || []) {
    const p = String(pat || '').trim().toLowerCase();
    if (!p) continue;
    if (p === h) return true;
    if (p.startsWith('*.') && (h === p.slice(2) || h.endsWith(p.slice(1)))) return true;
  }
  return false;
}

module.exports = {
  generateRootCa,
  generateLeafCert,
  ensureMitmCaInVault,
  matchesMitmAllowlist
};
