'use strict';

const { test, expect } = require('@playwright/test');
const crypto = require('node:crypto');
const {
  launchApp,
  addProfileVariable,
  unlockVaultAndSetSecret,
  lockVault,
  openJwtStudioEditMode,
  setJwtKeyInput,
  signAndApplyJwt,
  captureJwtFeedbackBaseline,
  expectJwtFeedback
} = require('./helpers/v12-harness');

function b64urlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

test.describe('F-14 — Estúdio & Assinador JWT Offline (E2E)', () => {
  test('E2E-T1-F14-01: edit/forge mode and quick claims (+1h exp, Expirar -5m, iat = agora)', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);

      const payloadArea = box.locator('textarea').nth(1);
      await payloadArea.fill(JSON.stringify({ sub: 'qa-user', role: 'tester' }, null, 2));

      await box.getByRole('button', { name: /iat\s*=\s*agora/i }).click();
      await box.getByRole('button', { name: /\+1h exp/i }).click();

      const claimsAfter1h = JSON.parse(await payloadArea.inputValue());
      const nowSec = Math.floor(Date.now() / 1000);
      expect(claimsAfter1h.iat).toBeGreaterThanOrEqual(nowSec - 15);
      expect(claimsAfter1h.exp).toBeGreaterThanOrEqual(nowSec + 3500);

      await box.locator('select').first().selectOption('HS256');
      await setJwtKeyInput(box, 'quick-claims-secret');
      await signAndApplyJwt(page);

      await expect(page.locator('#jwtStatusBadge')).toContainText(/Válido/i, { timeout: 5000 });

      await box.getByRole('button', { name: /Expirar/i }).click();
      const claimsExpired = JSON.parse(await payloadArea.inputValue());
      expect(claimsExpired.exp).toBeLessThan(Math.floor(Date.now() / 1000));
      await signAndApplyJwt(page);

      await expect(page.locator('#jwtStatusBadge')).toContainText(/Expirado/i, { timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F14-02: sign and verify HS256, HS384, HS512 and send Authorization Bearer header', async () => {
    let lastAuthHeader = '';
    const app = await launchApp({
      handler: (req, res) => {
        lastAuthHeader = req.headers.authorization || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ auth: lastAuthHeader }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await page.fill('#reqUrl', `${baseUrl}/whoami-jwt`);
      const box = await openJwtStudioEditMode(page);
      const secret = 'super-secret-hmac-key';

      for (const alg of ['HS256', 'HS384', 'HS512']) {
        await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: '123', algCheck: alg }));
        await box.locator('select').first().selectOption(alg);
        await setJwtKeyInput(box, secret);
        await signAndApplyJwt(page);

        await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
        await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });

        await page.click('#btnSend');
        await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

        expect(lastAuthHeader.startsWith('Bearer ')).toBe(true);
        const token = lastAuthHeader.slice(7);
        const [h, p, s] = token.split('.');
        expect(JSON.parse(b64urlDecode(h).toString('utf8')).alg).toBe(alg);
        const hashAlg = alg === 'HS256' ? 'sha256' : alg === 'HS384' ? 'sha384' : 'sha512';
        const expectedSig = b64urlEncode(crypto.createHmac(hashAlg, secret).update(`${h}.${p}`).digest());
        expect(s).toBe(expectedSig);
      }
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F14-03: sign and verify RS256 with PKCS#8 PEM keypair', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });

    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'rsa-user', scope: 'read' }));
      await box.locator('select').first().selectOption('RS256');
      await setJwtKeyInput(box, privateKey);
      const token = await signAndApplyJwt(page);
      const [h, p, s] = token.split('.');
      const verified = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${h}.${p}`),
        publicKey,
        b64urlDecode(s)
      );
      expect(verified).toBe(true);

      await setJwtKeyInput(box, publicKey);
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F14-04: sign and verify ES256 producing exact 64-byte IEEE P1363 signature', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });

    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'ec-user' }));
      await box.locator('select').first().selectOption('ES256');
      await setJwtKeyInput(box, privateKey);
      const token = await signAndApplyJwt(page);
      const [h, p, s] = token.split('.');
      const sigBytes = b64urlDecode(s);
      expect(sigBytes.length).toBe(64);

      const verified = crypto.verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        sigBytes
      );
      expect(verified).toBe(true);

      await setJwtKeyInput(box, publicKey);
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F14-05: tampered payload or wrong verification key fails verification', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'alice', admin: false }));
      await box.locator('select').first().selectOption('HS256');
      await setJwtKeyInput(box, 'secret-A');
      const validToken = await signAndApplyJwt(page);

      // Verify valid token first -> Assinatura Válida
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });

      // Wrong key -> Assinatura Inválida
      await setJwtKeyInput(box, 'secret-B');
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Inválida/i, { timeout: 5000 });

      // Reset to valid state before tampering payload
      await setJwtKeyInput(box, 'secret-A');
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });

      // Tampered payload with correct key -> Assinatura Inválida
      const [h, , s] = validToken.split('.');
      const tamperedPayload = b64urlEncode(JSON.stringify({ sub: 'alice', admin: true }));
      await page.fill('#authBearerToken', `${h}.${tamperedPayload}.${s}`);
      await setJwtKeyInput(box, 'secret-A');
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Inválida/i, { timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F14-06: {{vault.*}} and {{var}} resolution without leaking secret values in DOM', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      await unlockVaultAndSetSecret(page, {
        password: 'master-pass-123',
        key: 'jwt_key',
        value: 'vault-secret-xyz'
      });
      await addProfileVariable(page, { key: 'prof_secret', value: 'prof-secret-abc', secret: true });

      const box = await openJwtStudioEditMode(page);
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'vault-user' }));
      await box.locator('select').first().selectOption('HS256');
      await setJwtKeyInput(box, '{{vault.jwt_key}}');
      const vaultToken = await signAndApplyJwt(page);

      const [vh, vp, vs] = vaultToken.split('.');
      const expectedVaultSig = b64urlEncode(crypto.createHmac('sha256', 'vault-secret-xyz').update(`${vh}.${vp}`).digest());
      expect(vs).toBe(expectedVaultSig);

      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });

      const domText = await page.locator('#jwtInspectorBox').innerText();
      const toastText = await page.locator('#uiToastContainer').innerText();
      expect(domText).not.toContain('vault-secret-xyz');
      expect(toastText).not.toContain('vault-secret-xyz');

      // Reset verification status using mismatched key before signing with Profile variable
      await setJwtKeyInput(box, '{{prof_secret}}');
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Inválida/i, { timeout: 5000 });

      const profToken = await signAndApplyJwt(page);
      const [ph, pp, ps] = profToken.split('.');
      const expectedProfSig = b64urlEncode(crypto.createHmac('sha256', 'prof-secret-abc').update(`${ph}.${pp}`).digest());
      expect(ps).toBe(expectedProfSig);

      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Válida/i, { timeout: 5000 });
      expect(await page.locator('#jwtInspectorBox').innerText()).not.toContain('prof-secret-abc');
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F14-01: alg:none shows yellow security warning and always verifies as invalid', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'anon' }));
      const beforeWarning = await captureJwtFeedbackBaseline(page);
      await box.locator('select').first().selectOption('none');

      await expectJwtFeedback(page, {
        before: beforeWarning,
        includeToasts: false,
        includeStatusMessage: false,
        pattern: /insegur|aviso|sem assinatura|unsecured|não assinado|alerta|cuidado|risc|vulnerab/i
      });
      const token = await signAndApplyJwt(page);
      expect(token.endsWith('.')).toBe(true);
      expect(token.split('.').length).toBe(3);
      expect(token.split('.')[2]).toBe('');

      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Inválida/i, { timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F14-02: locked Vault or missing vault key fails cleanly without corrupting token', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      await unlockVaultAndSetSecret(page, {
        password: 'master-pass-123',
        key: 'existing_key',
        value: 'secret-val'
      });
      await lockVault(page);

      const box = await openJwtStudioEditMode(page);
      const tokenBefore = await page.inputValue('#authBearerToken');
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'locked' }));
      await box.locator('select').first().selectOption('HS256');
      const beforeLocked = await captureJwtFeedbackBaseline(page);
      await setJwtKeyInput(box, '{{vault.existing_key}}');
      await box.getByRole('button', { name: /Assinar e Aplicar/i }).click();

      await expectJwtFeedback(page, {
        before: beforeLocked,
        pattern: /bloquead|desbloque|cofre|erro|falh|inválid/i
      });
      expect(await page.inputValue('#authBearerToken')).toBe(tokenBefore);

      // Missing key while unlocked
      await unlockVaultAndSetSecret(page, { password: 'master-pass-123' });
      const beforeMissing = await captureJwtFeedbackBaseline(page);
      await setJwtKeyInput(box, '{{vault.does_not_exist}}');
      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expectJwtFeedback(page, {
        before: beforeMissing,
        pattern: /não encontrad|missing|not found|inexistent|ausent/i
      });
      expect(await page.inputValue('#authBearerToken')).toBe(tokenBefore);
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F14-03: malformed JSON payload and invalid PEM key show validation errors and recover', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);
      const tokenBefore = await page.inputValue('#authBearerToken');
      const beforeJsonErr = await captureJwtFeedbackBaseline(page);
      await box.locator('textarea').nth(1).fill('{bad json');
      await box.locator('select').first().selectOption('HS256');
      await setJwtKeyInput(box, 'valid-secret');
      await box.getByRole('button', { name: /Assinar e Aplicar/i }).click();

      await expectJwtFeedback(page, {
        before: beforeJsonErr,
        pattern: /inválid|sintaxe|parse|erro|falh|malformad|unexpected|expected/i
      });
      expect(await page.inputValue('#authBearerToken')).toBe(tokenBefore);

      // Fix JSON, test invalid PEM under RS256
      await box.locator('textarea').nth(1).fill('{"sub":"recovered"}');
      await box.locator('select').first().selectOption('RS256');
      const beforePemErr = await captureJwtFeedbackBaseline(page);
      await setJwtKeyInput(box, 'not-a-valid-pem');
      await box.getByRole('button', { name: /Assinar e Aplicar/i }).click();

      await expectJwtFeedback(page, {
        before: beforePemErr,
        pattern: /inválid|incompat|erro|falh|malformad/i
      });
      expect(await page.inputValue('#authBearerToken')).toBe(tokenBefore);

      // Recover cleanly with HS256
      await box.locator('select').first().selectOption('HS256');
      await setJwtKeyInput(box, 'recovery-secret');
      await signAndApplyJwt(page);
      await expect(page.locator('#jwtPayloadPre')).toContainText('recovered', { timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F14-04: nbf/exp boundary badges and empty HMAC secret rejection', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);
      const nowSec = Math.floor(Date.now() / 1000);

      // Empty secret rejection
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'empty-sec', exp: nowSec + 60 }));
      await box.locator('select').first().selectOption('HS256');
      const tokenBefore = await page.inputValue('#authBearerToken');
      const beforeEmpty = await captureJwtFeedbackBaseline(page);
      await setJwtKeyInput(box, '');
      await box.getByRole('button', { name: /Assinar e Aplicar/i }).click();
      await expectJwtFeedback(page, {
        before: beforeEmpty,
        pattern: /vazio|obrigatório|informe|preencha|erro|falh|inválid/i
      });
      expect(await page.inputValue('#authBearerToken')).toBe(tokenBefore);

      // exp in past by 1s -> Expirado
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'past', exp: nowSec - 1 }));
      await setJwtKeyInput(box, 'boundary-secret');
      await signAndApplyJwt(page);
      await expect(page.locator('#jwtStatusBadge')).toContainText(/Expirado/i, { timeout: 5000 });

      // nbf in future -> not yet valid or pending/valid check without crash
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'future', nbf: nowSec + 3600, exp: nowSec + 7200 }));
      await signAndApplyJwt(page);
      await expect(page.locator('#jwtStatusBadge')).toBeVisible();
      await expect(page.locator('#jwtPayloadPre')).toContainText('future');
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F14-05: algorithm/key mismatch and alg downgrade to none are rejected', async () => {
    const { privateKey: ecPriv } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' }
    });

    const app = await launchApp();
    try {
      const { page } = app;
      const box = await openJwtStudioEditMode(page);

      // EC private key used with RS256 must fail cleanly
      await box.locator('textarea').nth(1).fill(JSON.stringify({ sub: 'mismatch' }));
      await box.locator('select').first().selectOption('RS256');
      const tokenBefore = await page.inputValue('#authBearerToken');
      const beforeMismatch = await captureJwtFeedbackBaseline(page);
      await setJwtKeyInput(box, ecPriv);
      await box.getByRole('button', { name: /Assinar e Aplicar/i }).click();
      await expectJwtFeedback(page, {
        before: beforeMismatch,
        pattern: /incompat|inválid|erro|falh|esperado/i
      });
      expect(await page.inputValue('#authBearerToken')).toBe(tokenBefore);

      // Sign valid HS256 token, then downgrade header alg -> none keeping old signature
      await box.locator('select').first().selectOption('HS256');
      await setJwtKeyInput(box, 'downgrade-secret');
      const token = await signAndApplyJwt(page);
      const [, p, s] = token.split('.');
      const noneHeader = b64urlEncode(JSON.stringify({ alg: 'none', typ: 'JWT' }));
      await page.fill('#authBearerToken', `${noneHeader}.${p}.${s}`);

      await box.getByRole('button', { name: /Verificar Assinatura/i }).click();
      await expect(box).toContainText(/Assinatura Inválida/i, { timeout: 5000 });
    } finally {
      await app.close();
    }
  });
});
