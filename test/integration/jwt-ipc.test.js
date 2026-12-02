'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppContext } = require('../../main/bootstrap');
const { registerAllIpcHandlers } = require('../../main/ipc');
const { dispatchWebIpc } = require('../../main/ipc/http-bridge');

describe('JWT IPC & web-bridge integration', () => {
  let tmpDir;
  let ctx;
  let handlers;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdo-jwt-int-'));
    ctx = createAppContext({ dataDir: tmpDir });
    handlers = new Map();
    registerAllIpcHandlers({
      ipcMain: {
        handle(channel, fn) {
          handlers.set(channel, fn);
        }
      },
      dialog: {},
      ...ctx
    });
  });

  after(async () => {
    if (ctx?.serviceManager) await ctx.serviceManager.stopAll?.().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers pm:jwt:sign and pm:jwt:verify via registerAllIpcHandlers', () => {
    assert.equal(typeof handlers.get('pm:jwt:sign'), 'function');
    assert.equal(typeof handlers.get('pm:jwt:verify'), 'function');
  });

  it('returns VAULT_LOCKED when vault is locked and resolves {{vault.*}} when unlocked without leaking secrets', async () => {
    ctx.vault.lock();
    const lockedSign = await handlers.get('pm:jwt:sign')(null, {
      header: {},
      claims: { sub: 'u1' },
      algorithm: 'HS256',
      secretOrPrivateKey: '{{vault.jwt_secret}}'
    });
    assert.equal(lockedSign.ok, false);
    assert.equal(lockedSign.error.code, 'VAULT_LOCKED');
    assert.deepEqual(lockedSign.error.keys, ['jwt_secret']);

    const lockedVerify = await dispatchWebIpc(ctx, 'pm:jwt:verify', {
      token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.abc',
      secretOrPublicKey: '{{vault.jwt_secret}}'
    });
    assert.equal(lockedVerify.ok, false);
    assert.equal(lockedVerify.error.code, 'VAULT_LOCKED');

    ctx.vault.unlock('master-pass');
    const missing = await handlers.get('pm:jwt:sign')(null, {
      header: {},
      claims: { sub: 'u1' },
      algorithm: 'HS256',
      secretOrPrivateKey: '{{vault.nonexistent_secret}}'
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'VAULT_KEY_NOT_FOUND');
    assert.deepEqual(missing.error.keys, ['nonexistent_secret']);

    const hmacSecret = 'SUPER-SECRET-JWT-SIGNING-KEY-999';
    ctx.vault.setSecret('jwt_secret', hmacSecret);

    const signed = await handlers.get('pm:jwt:sign')(null, {
      header: { kid: 'v1' },
      claims: { sub: 'u1', literalRef: '{{vault.jwt_secret}}' },
      algorithm: 'HS256',
      secretOrPrivateKey: '{{vault.jwt_secret}}'
    });
    assert.equal(signed.ok, true);
    assert.equal(typeof signed.token, 'string');
    assert.ok(!JSON.stringify(signed).includes(hmacSecret), 'signed IPC response must never leak secret');

    const verified = await dispatchWebIpc(ctx, 'pm:jwt:verify', {
      token: signed.token,
      secretOrPublicKey: '{{vault.jwt_secret}}'
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.valid, true);
    assert.equal(verified.claims.literalRef, '{{vault.jwt_secret}}', 'claims must not expand vault refs');
    assert.ok(!JSON.stringify(verified).includes(hmacSecret), 'verify IPC response must never leak secret');
  });

  it('resolves PEM private and public keys from vault for RS256 and ES256 and masks secrets on errors', async () => {
    ctx.vault.unlock('master-pass');
    const rsa = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const ec = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });

    ctx.vault.setSecret('rsa_priv', rsa.privateKey);
    ctx.vault.setSecret('rsa_pub', rsa.publicKey);
    ctx.vault.setSecret('ec_priv', ec.privateKey);
    ctx.vault.setSecret('ec_pub', ec.publicKey);
    ctx.vault.setSecret('bad_pem', 'BAD-SECRET-PEM-MARKER');

    const rsaSign = await dispatchWebIpc(ctx, 'pm:jwt:sign', {
      header: {},
      claims: { iss: 'web-bridge' },
      algorithm: 'RS256',
      secretOrPrivateKey: '{{vault.rsa_priv}}'
    });
    assert.equal(rsaSign.ok, true);
    assert.ok(!JSON.stringify(rsaSign).includes(rsa.privateKey));

    const rsaVerify = await handlers.get('pm:jwt:verify')(null, {
      token: rsaSign.token,
      secretOrPublicKey: '{{vault.rsa_pub}}'
    });
    assert.equal(rsaVerify.ok, true);
    assert.equal(rsaVerify.valid, true);
    assert.ok(!JSON.stringify(rsaVerify).includes(rsa.publicKey));

    const ecSign = await handlers.get('pm:jwt:sign')(null, {
      header: {},
      claims: { sub: 'ec-ipc' },
      algorithm: 'ES256',
      secretOrPrivateKey: '{{vault.ec_priv}}'
    });
    assert.equal(ecSign.ok, true);
    assert.equal(Buffer.from(ecSign.token.split('.')[2], 'base64url').length, 64);

    const ecVerify = await dispatchWebIpc({ vault: ctx.vault }, 'pm:jwt:verify', {
      token: ecSign.token,
      secretOrPublicKey: '{{vault.ec_pub}}'
    });
    assert.equal(ecVerify.ok, true);
    assert.equal(ecVerify.valid, true);

    const errRes = await dispatchWebIpc(ctx, 'pm:jwt:sign', {
      header: {},
      claims: { sub: 'err' },
      algorithm: 'RS256',
      secretOrPrivateKey: '{{vault.bad_pem}}'
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.error.code, 'JWT_INVALID_KEY');
    assert.ok(!JSON.stringify(errRes).includes('BAD-SECRET-PEM-MARKER'));
  });

  it('does not corrupt token or claims when vault secret is short (e.g. "123")', async () => {
    ctx.vault.unlock('master-pass');
    ctx.vault.setSecret('short_sec', '123');

    const signed = await dispatchWebIpc(ctx, 'pm:jwt:sign', {
      header: { kid: '123' },
      claims: { sub: '123', code: '12345' },
      algorithm: 'HS256',
      secretOrPrivateKey: '{{vault.short_sec}}'
    });
    assert.equal(signed.ok, true);
    assert.ok(!signed.token.includes('••••'));

    const verified = await handlers.get('pm:jwt:verify')(null, {
      token: signed.token,
      secretOrPublicKey: '{{vault.short_sec}}'
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.valid, true);
    assert.equal(verified.header.kid, '123');
    assert.equal(verified.claims.sub, '123');
    assert.equal(verified.claims.code, '12345');
  });

  it('handles alg "none" with locked vault and rejects alg "none" on verify', async () => {
    ctx.vault.lock();

    const signedNone = await dispatchWebIpc(ctx, 'pm:jwt:sign', {
      header: {},
      claims: { sub: 'guest' },
      algorithm: 'none',
      secretOrPrivateKey: '{{vault.jwt_secret}}'
    });
    assert.equal(signedNone.ok, true);
    assert.equal(signedNone.token.endsWith('.'), true);

    const verifiedNone = await dispatchWebIpc(ctx, 'pm:jwt:verify', {
      token: signedNone.token,
      secretOrPublicKey: ''
    });
    assert.equal(verifiedNone.ok, true);
    assert.equal(verifiedNone.valid, false);
    assert.deepEqual(verifiedNone.claims, { sub: 'guest' });
  });

  it('returns structured errors for invalid IPC payloads', async () => {
    const badPayload = await dispatchWebIpc(ctx, 'pm:jwt:sign', null);
    assert.equal(badPayload.ok, false);
    assert.equal(badPayload.error.code, 'JWT_INVALID_INPUT');

    const badKeyType = await handlers.get('pm:jwt:verify')(null, {
      token: 'a.b.c',
      secretOrPublicKey: { nested: 'object' }
    });
    assert.equal(badKeyType.ok, false);
    assert.equal(badKeyType.error.code, 'JWT_INVALID_INPUT');
  });

  it('maintains Electron vs Web parity when payload is omitted (undefined)', async () => {
    const electronSign = await handlers.get('pm:jwt:sign')(null);
    const webSign = await dispatchWebIpc(ctx, 'pm:jwt:sign');
    assert.equal(electronSign.ok, false);
    assert.equal(electronSign.error.code, 'JWT_INVALID_INPUT');
    assert.deepEqual(electronSign, webSign);

    const electronVerify = await handlers.get('pm:jwt:verify')(null);
    const webVerify = await dispatchWebIpc(ctx, 'pm:jwt:verify');
    assert.equal(electronVerify.ok, false);
    assert.equal(electronVerify.error.code, 'JWT_INVALID_INPUT');
    assert.deepEqual(electronVerify, webVerify);
  });
});
