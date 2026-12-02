(function () {
  'use strict';

  function decodeBase64UrlUtf8(str) {
    const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function tryDecodeJwt(rawToken) {
    const app = window.CDO?.app;
    const interpolated = app?.interpolateVariables ? app.interpolateVariables(String(rawToken || '').trim()) : String(rawToken || '').trim();
    const clean = interpolated.replace(/^Bearer\s+/i, '').trim();
    const parts = clean.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1]) return null;
    try {
      const header = JSON.parse(decodeBase64UrlUtf8(parts[0]));
      const payload = JSON.parse(decodeBase64UrlUtf8(parts[1]));
      if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return null;
      return { header, payload, raw: clean };
    } catch {
      return null;
    }
  }

  function resolveKeyForIpc(rawKey) {
    const trimmed = String(rawKey || '').trim();
    if (!trimmed) return '';
    if (/\{\{\s*vault\.[^}]+\}\}/i.test(trimmed)) {
      return trimmed;
    }
    const app = window.CDO?.app;
    return app?.interpolateVariables ? app.interpolateVariables(trimmed) : trimmed;
  }

  function safeParseJson(text, label) {
    try {
      const val = JSON.parse(text);
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        throw new Error(`${label} deve ser um objeto JSON.`);
      }
      return val;
    } catch (err) {
      throw new Error(`${label} inválido: ${err.message}`);
    }
  }

  function initJwtStudioUi() {
    const bearerPane = document.getElementById('authBearerPane');
    const bearerInput = document.getElementById('authBearerToken');
    const inspectorBox = document.getElementById('jwtInspectorBox');
    if (!bearerPane || !bearerInput || !inspectorBox || document.getElementById('btnToggleJwtStudio')) return;

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex; align-items:center; justify-content:flex-end; margin-top:8px; gap:8px;';
    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'btnToggleJwtStudio';
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn-small';
    toggleBtn.textContent = 'Editar / Forjar JWT';
    toggleBtn.title = 'Abrir JWT Studio offline para editar claims, assinar ou verificar assinatura';
    btnRow.appendChild(toggleBtn);
    bearerPane.appendChild(btnRow);

    const studioHtml = `
      <div id="jwtStudioEditPane" class="hidden" style="margin-top:8px; padding-top:8px; border-top:1px solid var(--border-color); display:flex; flex-direction:column; gap:8px;">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <label for="jwtStudioAlgSelect" style="font-size:var(--text-xs);">Algoritmo:</label>
            <select id="jwtStudioAlgSelect" class="select-input" style="width:auto;">
              <option value="HS256">HS256</option>
              <option value="HS384">HS384</option>
              <option value="HS512">HS512</option>
              <option value="RS256">RS256</option>
              <option value="ES256">ES256</option>
              <option value="none">none</option>
            </select>
          </div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <button id="btnJwtQuickExp1h" type="button" class="btn-small">+1h exp</button>
            <button id="btnJwtQuickExpire" type="button" class="btn-small">Expirar (-5m)</button>
            <button id="btnJwtQuickIatNow" type="button" class="btn-small">iat = agora</button>
          </div>
        </div>
        <div id="jwtStudioNoneWarn" class="hidden" style="padding:8px 8px; border-radius:6px; border:1px solid var(--status-warn); background:color-mix(in oklab, var(--status-warn) 12%, transparent); color:var(--status-warn); font-size:var(--text-xs);">
          Aviso: algoritmo <code>none</code> é inseguro (sem assinatura criptográfica). Use apenas para testes de segurança.
        </div>
        <div class="chain-grid" style="grid-template-columns: 1fr 2fr; gap:8px;">
          <div>
            <label for="jwtStudioHeaderInput" style="font-size:var(--text-2xs);">Header JSON:</label>
            <textarea id="jwtStudioHeaderInput" class="text-input" rows="5" style="font-family:var(--font-mono, monospace); font-size:var(--text-2xs);"></textarea>
          </div>
          <div>
            <label for="jwtStudioPayloadInput" style="font-size:var(--text-2xs);">Payload / Claims JSON:</label>
            <textarea id="jwtStudioPayloadInput" class="text-input" rows="5" style="font-family:var(--font-mono, monospace); font-size:var(--text-2xs);"></textarea>
          </div>
        </div>
        <div>
          <label for="jwtStudioKeyInput" style="font-size:var(--text-2xs);">Segredo HMAC ou Chave PEM (suporta <code>{{vault.chave}}</code>):</label>
          <textarea id="jwtStudioKeyInput" class="text-input" rows="2" placeholder="Segredo HMAC, Chave PEM (PKCS#8) ou {{vault.*}}" style="font-family:var(--font-mono, monospace); font-size:var(--text-2xs);"></textarea>
        </div>
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button id="btnJwtStudioSign" type="button" class="btn-primary btn-small">Assinar e Aplicar</button>
            <button id="btnJwtStudioVerify" type="button" class="btn-small">Verificar Assinatura</button>
          </div>
          <span id="jwtStudioVerifyStatus" style="font-size:var(--text-xs); font-weight:600;"></span>
        </div>
      </div>
    `;
    inspectorBox.insertAdjacentHTML('beforeend', studioHtml);

    const editPane = document.getElementById('jwtStudioEditPane');
    const algSelect = document.getElementById('jwtStudioAlgSelect');
    const headerInput = document.getElementById('jwtStudioHeaderInput');
    const payloadInput = document.getElementById('jwtStudioPayloadInput');
    const keyInput = document.getElementById('jwtStudioKeyInput');
    const noneWarn = document.getElementById('jwtStudioNoneWarn');
    const verifyStatus = document.getElementById('jwtStudioVerifyStatus');

    let isStudioOpen = false;

    function updateNoneWarning() {
      if (!noneWarn || !algSelect) return;
      noneWarn.classList.toggle('hidden', algSelect.value !== 'none');
    }

    function populateFromCurrentToken() {
      const decoded = tryDecodeJwt(bearerInput.value);
      const nowSec = Math.floor(Date.now() / 1000);
      if (decoded) {
        const alg = decoded.header.alg || 'HS256';
        if ([...algSelect.options].some((o) => o.value === alg)) {
          algSelect.value = alg;
        }
        headerInput.value = JSON.stringify(decoded.header, null, 2);
        payloadInput.value = JSON.stringify(decoded.payload, null, 2);
      } else {
        algSelect.value = 'HS256';
        headerInput.value = JSON.stringify({ alg: 'HS256', typ: 'JWT' }, null, 2);
        payloadInput.value = JSON.stringify({ sub: '1234567890', iat: nowSec, exp: nowSec + 3600 }, null, 2);
      }
      verifyStatus.textContent = '';
      updateNoneWarning();
    }

    function openStudio() {
      isStudioOpen = true;
      populateFromCurrentToken();
      inspectorBox.classList.remove('hidden');
      editPane.classList.remove('hidden');
    }

    function closeStudio() {
      isStudioOpen = false;
      editPane.classList.add('hidden');
      const decoded = tryDecodeJwt(bearerInput.value);
      if (!decoded) {
        inspectorBox.classList.add('hidden');
      }
    }

    toggleBtn.addEventListener('click', () => {
      if (isStudioOpen) {
        closeStudio();
      } else {
        openStudio();
      }
    });

    algSelect.addEventListener('change', () => {
      updateNoneWarning();
      try {
        const hdr = safeParseJson(headerInput.value, 'Header');
        hdr.alg = algSelect.value;
        headerInput.value = JSON.stringify(hdr, null, 2);
      } catch {
        // leave user's malformed JSON intact
      }
    });

    function mutatePayload(fn) {
      try {
        const payload = safeParseJson(payloadInput.value, 'Payload');
        fn(payload, Math.floor(Date.now() / 1000));
        payloadInput.value = JSON.stringify(payload, null, 2);
      } catch (err) {
        verifyStatus.textContent = `✕ ${err.message}`;
        verifyStatus.style.color = 'var(--status-err)';
      }
    }

    document.getElementById('btnJwtQuickExp1h')?.addEventListener('click', () => {
      mutatePayload((p, now) => { p.exp = now + 3600; });
    });
    document.getElementById('btnJwtQuickExpire')?.addEventListener('click', () => {
      mutatePayload((p, now) => { p.exp = now - 300; });
    });
    document.getElementById('btnJwtQuickIatNow')?.addEventListener('click', () => {
      mutatePayload((p, now) => { p.iat = now; });
    });

    document.getElementById('btnJwtStudioSign')?.addEventListener('click', async () => {
      const ipc = window.CDO?.app?.ipc;
      if (!ipc?.invoke) return;
      try {
        const header = safeParseJson(headerInput.value, 'Header');
        const claims = safeParseJson(payloadInput.value, 'Payload');
        const algorithm = algSelect.value;
        header.alg = algorithm;
        const secretOrPrivateKey = resolveKeyForIpc(keyInput.value);
        const res = await ipc.invoke('pm:jwt:sign', {
          header,
          claims,
          algorithm,
          secretOrPrivateKey,
          secretEncoding: 'utf8'
        });
        if (!res?.ok || !res.token) {
          verifyStatus.textContent = `✕ Erro ao assinar: ${res?.error?.message || 'Falha desconhecida'}`;
          verifyStatus.style.color = 'var(--status-err)';
          return;
        }
        bearerInput.value = res.token;
        bearerInput.dispatchEvent(new Event('input', { bubbles: true }));
        inspectorBox.classList.remove('hidden');
        verifyStatus.textContent = '✓ Token assinado e aplicado';
        verifyStatus.style.color = 'var(--status-ok)';
        window.CDO?.toast?.show?.({ message: 'Token JWT assinado e aplicado.', type: 'success' });
      } catch (err) {
        verifyStatus.textContent = `✕ ${err.message}`;
        verifyStatus.style.color = 'var(--status-err)';
      }
    });

    document.getElementById('btnJwtStudioVerify')?.addEventListener('click', async () => {
      const ipc = window.CDO?.app?.ipc;
      if (!ipc?.invoke) return;
      const rawToken = String(bearerInput.value || '').trim();
      const interpolatedToken = window.CDO?.app?.interpolateVariables
        ? window.CDO.app.interpolateVariables(rawToken)
        : rawToken;
      const token = interpolatedToken.replace(/^Bearer\s+/i, '').trim();
      const secretOrPublicKey = resolveKeyForIpc(keyInput.value);
      if (!token && !/\{\{\s*vault\./i.test(secretOrPublicKey)) {
        verifyStatus.textContent = '✕ Assinatura Inválida (token vazio)';
        verifyStatus.style.color = 'var(--status-err)';
        return;
      }
      const res = await ipc.invoke('pm:jwt:verify', {
        token,
        secretOrPublicKey,
        secretEncoding: 'utf8'
      });
      if (res?.ok && res.valid) {
        verifyStatus.textContent = '✓ Assinatura Válida';
        verifyStatus.style.color = 'var(--status-ok)';
      } else {
        const detail = res?.reason || res?.error?.message || 'Falha na verificação';
        verifyStatus.textContent = `✕ Assinatura Inválida (${detail})`;
        verifyStatus.style.color = 'var(--status-err)';
      }
    });

    bearerInput.addEventListener('input', () => {
      if (isStudioOpen) {
        inspectorBox.classList.remove('hidden');
      }
    });

    document.getElementById('authType')?.addEventListener('change', (e) => {
      if (e.target?.value !== 'bearer') {
        isStudioOpen = false;
        editPane.classList.add('hidden');
      }
    });

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('tab:activated', () => {
        if (isStudioOpen && document.getElementById('authType')?.value === 'bearer') {
          inspectorBox.classList.remove('hidden');
          populateFromCurrentToken();
        }
      });
    }
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initJwtStudioUi);
  } else {
    window.addEventListener('DOMContentLoaded', initJwtStudioUi);
  }
})();
