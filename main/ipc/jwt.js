'use strict';

const { signJwt, verifyJwt } = require('../jwt-studio');
const { resolveVaultRefs, maskSecrets } = require('../vault-resolver');
const { toIpcError } = require('../errors');

function normalizeKeyInput(rawKey) {
  if (rawKey === undefined || rawKey === null) {
    return { ok: true, value: '' };
  }
  if (typeof rawKey !== 'string') {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_INPUT',
        message: 'Chave/segredo JWT deve ser uma string.'
      }
    };
  }
  return { ok: true, value: rawKey };
}

function safeErrorResponse(errOrResult, secrets) {
  const base = errOrResult instanceof Error
    ? toIpcError(errOrResult)
    : {
        ok: false,
        error: errOrResult?.error && typeof errOrResult.error === 'object'
          ? errOrResult.error
          : { code: 'JWT_ERROR', message: String(errOrResult?.error || 'Falha na operação JWT.') }
      };
  return maskSecrets(base, secrets);
}

async function handleJwtSign(payload, vault) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_INPUT',
        message: 'Payload inválido para pm:jwt:sign.'
      }
    };
  }

  let secrets = new Set();
  let resolvedKey = '';

  if (payload.algorithm !== 'none') {
    const keyCheck = normalizeKeyInput(payload.secretOrPrivateKey);
    if (!keyCheck.ok) {
      return { ok: false, error: keyCheck.error };
    }

    const vaultResult = resolveVaultRefs({ key: keyCheck.value }, vault);
    if (!vaultResult.ok) {
      return { ok: false, error: vaultResult.error };
    }

    resolvedKey = vaultResult.spec.key;
    secrets = vaultResult.secrets;
  }

  try {
    const res = signJwt({
      header: payload.header,
      claims: payload.claims,
      algorithm: payload.algorithm,
      secretOrPrivateKey: resolvedKey,
      secretEncoding: payload.secretEncoding
    });
    if (!res || res.ok !== true) {
      return safeErrorResponse(res, secrets);
    }
    return { ok: true, token: res.token };
  } catch (err) {
    return safeErrorResponse(err, secrets);
  }
}

async function handleJwtVerify(payload, vault) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: false,
      error: {
        code: 'JWT_INVALID_INPUT',
        message: 'Payload inválido para pm:jwt:verify.'
      }
    };
  }

  const keyCheck = normalizeKeyInput(payload.secretOrPublicKey);
  if (!keyCheck.ok) {
    return { ok: false, error: keyCheck.error };
  }

  const vaultResult = resolveVaultRefs({ key: keyCheck.value }, vault);
  if (!vaultResult.ok) {
    return { ok: false, error: vaultResult.error };
  }

  const resolvedKey = vaultResult.spec.key;
  const secrets = vaultResult.secrets;

  try {
    const res = verifyJwt({
      token: payload.token,
      secretOrPublicKey: resolvedKey,
      secretEncoding: payload.secretEncoding
    });
    if (!res || res.ok !== true) {
      return safeErrorResponse(res, secrets);
    }
    const out = {
      ok: true,
      valid: Boolean(res.valid),
      header: res.header,
      claims: res.claims
    };
    if (res.reason !== undefined) {
      out.reason = maskSecrets(String(res.reason), secrets);
    }
    return out;
  } catch (err) {
    return safeErrorResponse(err, secrets);
  }
}

function register({ ipcMain, vault }) {
  ipcMain.handle('pm:jwt:sign', async (_event, payload) => {
    return await handleJwtSign(payload, vault);
  });

  ipcMain.handle('pm:jwt:verify', async (_event, payload) => {
    return await handleJwtVerify(payload, vault);
  });
}

module.exports = register;
module.exports.handleJwtSign = handleJwtSign;
module.exports.handleJwtVerify = handleJwtVerify;
