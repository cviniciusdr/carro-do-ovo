'use strict';

const crypto = require('node:crypto');

const SUPPORTED_ALGORITHMS = Object.freeze(['HS256', 'HS384', 'HS512', 'RS256', 'ES256', 'none']);

const HMAC_DIGESTS = Object.freeze({
  HS256: 'sha256',
  HS384: 'sha384',
  HS512: 'sha512'
});

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const BASE64_FLEX_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function encodeBase64Url(input) {
  if (Buffer.isBuffer(input)) return input.toString('base64url');
  return Buffer.from(String(input), 'utf8').toString('base64url');
}

function decodeBase64UrlJson(segment) {
  if (typeof segment !== 'string' || segment.length === 0) return null;
  if (!BASE64URL_RE.test(segment) || segment.length % 4 === 1) return null;
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function decodeHmacKey(secret, secretEncoding = 'utf8') {
  if (secretEncoding !== 'utf8' && secretEncoding !== 'base64') {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_ENCODING',
        message: 'Encoding de segredo não suportado (use utf8 ou base64).'
      }
    };
  }
  if (secret === undefined || secret === null || secret === '') {
    return {
      ok: false,
      error: {
        code: 'JWT_MISSING_KEY',
        message: 'Segredo HMAC obrigatório.'
      }
    };
  }
  if (typeof secret !== 'string') {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Segredo HMAC deve ser uma string.'
      }
    };
  }
  if (secretEncoding === 'utf8') {
    return { ok: true, key: Buffer.from(secret, 'utf8') };
  }

  const trimmed = secret.trim();
  const unpaddedLen = trimmed.replace(/=+$/, '').length;
  if (!trimmed || !BASE64_FLEX_RE.test(trimmed) || unpaddedLen === 0 || unpaddedLen % 4 === 1) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Segredo base64/base64url inválido.'
      }
    };
  }

  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const buf = Buffer.from(normalized, 'base64');
  if (buf.length === 0) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Segredo base64 inválido ou vazio.'
      }
    };
  }
  return { ok: true, key: buf };
}

function signJwt(options) {
  if (!isPlainObject(options)) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_INPUT',
        message: 'Parâmetros inválidos para assinatura JWT.'
      }
    };
  }

  const {
    header,
    claims,
    algorithm,
    secretOrPrivateKey,
    secretEncoding = 'utf8'
  } = options;

  if (header !== undefined && !isPlainObject(header)) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_HEADER',
        message: 'Header JWT deve ser um objeto JSON.'
      }
    };
  }

  if (!isPlainObject(claims)) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_CLAIMS',
        message: 'Claims JWT devem ser um objeto JSON.'
      }
    };
  }

  if (typeof algorithm !== 'string' || !SUPPORTED_ALGORITHMS.includes(algorithm)) {
    return {
      ok: false,
      error: {
        code: 'JWT_UNSUPPORTED_ALG',
        message: `Algoritmo JWT não suportado: ${String(algorithm || '(ausente)')}.`
      }
    };
  }

  const effectiveHeader = {
    ...(header || {}),
    alg: algorithm,
    typ: header && header.typ !== undefined ? header.typ : 'JWT'
  };

  let headerJson;
  let claimsJson;
  try {
    headerJson = JSON.stringify(effectiveHeader);
    claimsJson = JSON.stringify(claims);
  } catch {
    return {
      ok: false,
      error: {
        code: 'JWT_SERIALIZE_ERROR',
        message: 'Não foi possível serializar header ou claims do JWT.'
      }
    };
  }

  const signingInput = `${encodeBase64Url(headerJson)}.${encodeBase64Url(claimsJson)}`;

  if (algorithm === 'none') {
    return { ok: true, token: `${signingInput}.` };
  }

  if (HMAC_DIGESTS[algorithm]) {
    const keyRes = decodeHmacKey(secretOrPrivateKey, secretEncoding);
    if (!keyRes.ok) return keyRes;

    const sig = crypto
      .createHmac(HMAC_DIGESTS[algorithm], keyRes.key)
      .update(signingInput, 'utf8')
      .digest();
    return { ok: true, token: `${signingInput}.${sig.toString('base64url')}` };
  }

  if (secretOrPrivateKey === undefined || secretOrPrivateKey === null || (typeof secretOrPrivateKey === 'string' && secretOrPrivateKey.trim().length === 0)) {
    return {
      ok: false,
      error: {
        code: 'JWT_MISSING_KEY',
        message: 'Chave privada PEM obrigatória para assinatura assimétrica.'
      }
    };
  }

  if (typeof secretOrPrivateKey !== 'string') {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Chave privada PEM deve ser uma string.'
      }
    };
  }

  let keyObj;
  try {
    keyObj = crypto.createPrivateKey(secretOrPrivateKey);
  } catch {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Chave privada PEM inválida para assinatura.'
      }
    };
  }

  if (algorithm === 'RS256') {
    if (keyObj.asymmetricKeyType !== 'rsa') {
      return {
        ok: false,
        error: {
          code: 'JWT_INVALID_KEY',
          message: 'Chave privada incompatível com RS256 (esperado RSA).'
        }
      };
    }
    try {
      const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), keyObj);
      return { ok: true, token: `${signingInput}.${sig.toString('base64url')}` };
    } catch {
      return {
        ok: false,
        error: {
          code: 'JWT_SIGN_FAILED',
          message: 'Falha ao assinar JWT com RS256.'
        }
      };
    }
  }

  if (algorithm === 'ES256') {
    if (keyObj.asymmetricKeyType !== 'ec' || keyObj.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return {
        ok: false,
        error: {
          code: 'JWT_INVALID_KEY',
          message: 'Chave privada incompatível com ES256 (esperado EC P-256 / prime256v1).'
        }
      };
    }
    try {
      const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
        key: keyObj,
        dsaEncoding: 'ieee-p1363'
      });
      if (sig.length !== 64) {
        return {
          ok: false,
          error: {
            code: 'JWT_SIGN_FAILED',
            message: 'Assinatura ES256 gerada com comprimento inesperado.'
          }
        };
      }
      return { ok: true, token: `${signingInput}.${sig.toString('base64url')}` };
    } catch {
      return {
        ok: false,
        error: {
          code: 'JWT_SIGN_FAILED',
          message: 'Falha ao assinar JWT com ES256.'
        }
      };
    }
  }

  return {
    ok: false,
    error: {
      code: 'JWT_UNSUPPORTED_ALG',
      message: 'Algoritmo JWT não suportado.'
    }
  };
}

function verifyJwt(options) {
  if (!isPlainObject(options)) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_INPUT',
        message: 'Parâmetros inválidos para verificação JWT.'
      }
    };
  }

  const { token, secretOrPublicKey, secretEncoding = 'utf8' } = options;

  if (typeof token !== 'string' || token.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: 'JWT_MALFORMED',
        message: 'Token JWT ausente ou inválido.'
      }
    };
  }

  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      error: {
        code: 'JWT_MALFORMED',
        message: 'Token JWT malformado: esperado formato header.payload.signature.'
      }
    };
  }

  const header = decodeBase64UrlJson(parts[0]);
  const claims = decodeBase64UrlJson(parts[1]);
  if (!header || !claims) {
    return {
      ok: false,
      error: {
        code: 'JWT_MALFORMED',
        message: 'Header ou payload JWT inválido.'
      }
    };
  }

  const alg = typeof header.alg === 'string' ? header.alg : '';

  if (alg.toLowerCase() === 'none') {
    return {
      ok: true,
      valid: false,
      reason: 'Algoritmo "none" não é aceito na verificação criptográfica.',
      header,
      claims
    };
  }

  if (!['HS256', 'HS384', 'HS512', 'RS256', 'ES256'].includes(alg)) {
    return {
      ok: true,
      valid: false,
      reason: `Algoritmo JWT não suportado: ${alg || '(ausente)'}.`,
      header,
      claims
    };
  }

  if (secretEncoding !== 'utf8' && secretEncoding !== 'base64') {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_ENCODING',
        message: 'Encoding de segredo não suportado (use utf8 ou base64).'
      }
    };
  }

  const isHmac = Boolean(HMAC_DIGESTS[alg]);
  if (
    secretOrPublicKey === undefined ||
    secretOrPublicKey === null ||
    secretOrPublicKey === '' ||
    (!isHmac && typeof secretOrPublicKey === 'string' && secretOrPublicKey.trim().length === 0)
  ) {
    return {
      ok: false,
      error: {
        code: 'JWT_MISSING_KEY',
        message: 'Segredo ou chave pública obrigatória para verificar assinatura.'
      }
    };
  }

  if (!parts[2] || !BASE64URL_RE.test(parts[2]) || parts[2].length % 4 === 1) {
    return {
      ok: true,
      valid: false,
      reason: 'Assinatura ausente ou malformada.',
      header,
      claims
    };
  }

  const signingInput = `${parts[0]}.${parts[1]}`;
  const actualSig = Buffer.from(parts[2], 'base64url');

  if (isHmac) {
    const keyRes = decodeHmacKey(secretOrPublicKey, secretEncoding);
    if (!keyRes.ok) return keyRes;

    const expectedSig = crypto
      .createHmac(HMAC_DIGESTS[alg], keyRes.key)
      .update(signingInput, 'utf8')
      .digest();
    const valid =
      actualSig.length === expectedSig.length &&
      crypto.timingSafeEqual(actualSig, expectedSig);

    return valid
      ? { ok: true, valid: true, header, claims }
      : { ok: true, valid: false, reason: 'Assinatura HMAC inválida.', header, claims };
  }

  if (typeof secretOrPublicKey !== 'string') {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Chave pública PEM deve ser uma string.'
      }
    };
  }

  let keyObj;
  try {
    keyObj = crypto.createPublicKey(secretOrPublicKey);
  } catch {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_KEY',
        message: 'Chave pública ou certificado PEM inválido.'
      }
    };
  }

  if (alg === 'RS256') {
    if (keyObj.asymmetricKeyType !== 'rsa') {
      return {
        ok: false,
        error: {
          code: 'JWT_INVALID_KEY',
          message: 'Chave pública incompatível com RS256 (esperado RSA).'
        }
      };
    }
    try {
      const valid = crypto.verify('sha256', Buffer.from(signingInput, 'utf8'), keyObj, actualSig);
      return valid
        ? { ok: true, valid: true, header, claims }
        : { ok: true, valid: false, reason: 'Assinatura RS256 inválida.', header, claims };
    } catch {
      return { ok: true, valid: false, reason: 'Assinatura RS256 inválida.', header, claims };
    }
  }

  if (alg === 'ES256') {
    if (keyObj.asymmetricKeyType !== 'ec' || keyObj.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return {
        ok: false,
        error: {
          code: 'JWT_INVALID_KEY',
          message: 'Chave pública incompatível com ES256 (esperado EC P-256 / prime256v1).'
        }
      };
    }
    if (actualSig.length !== 64) {
      return {
        ok: true,
        valid: false,
        reason: 'Assinatura ES256 inválida (esperado 64 bytes IEEE P1363).',
        header,
        claims
      };
    }
    try {
      const valid = crypto.verify(
        'sha256',
        Buffer.from(signingInput, 'utf8'),
        { key: keyObj, dsaEncoding: 'ieee-p1363' },
        actualSig
      );
      return valid
        ? { ok: true, valid: true, header, claims }
        : { ok: true, valid: false, reason: 'Assinatura ES256 inválida.', header, claims };
    } catch {
      return { ok: true, valid: false, reason: 'Assinatura ES256 inválida.', header, claims };
    }
  }

  return {
    ok: true,
    valid: false,
    reason: 'Algoritmo JWT não suportado.',
    header,
    claims
  };
}

module.exports = {
  SUPPORTED_ALGORITHMS,
  signJwt,
  verifyJwt
};
