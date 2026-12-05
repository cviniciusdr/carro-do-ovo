(function () {
  'use strict';

  function app() { return window.CDO?.app || null; }
  function ipc() { return app()?.ipc || window.pm?.sdk?.IPC || null; }
  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function defaultSshTunnel() {
    return {
      enabled: false,
      mode: 'host',
      awsInstanceId: '',
      awsProfile: '',
      awsRegion: '',
      bastionHost: '',
      bastionPort: 22,
      username: '',
      authMode: 'agent_or_key',
      privateKeyPath: '',
      strictHostKey: 'accept-new',
      forwards: [
        { id: 'fwd_1', label: 'RDS / API', localPort: 15432, remoteHost: '', remotePort: 5432 }
      ]
    };
  }

  function getEditingProfile() {
    const a = app();
    const profiles = a?.state?.profiles || [];
    const id = typeof editingProfileId !== 'undefined' && editingProfileId
      ? editingProfileId
      : a?.getActiveProfile?.()?.id;
    return profiles.find((p) => p.id === id) || a?.getActiveProfile?.() || null;
  }

  function renderForwardsRows(forwards) {
    const list = document.getElementById('sshForwardsList');
    if (!list) return;
    const rows = Array.isArray(forwards) && forwards.length ? forwards : defaultSshTunnel().forwards;
    list.innerHTML = rows.map((fwd, idx) => `
      <div class="ssh-forward-row s-d-grid s-cols-1fr-90-1-2fr-90-auto s-gap-xs s-ai-center s-mt-2xs" data-idx="${idx}">
        <input type="text" class="text-input ssh-fwd-label" placeholder="Rótulo (ex: RDS)" value="${esc(fwd.label || '')}" />
        <input type="number" class="text-input ssh-fwd-local" placeholder="Local" min="0" max="65535" value="${esc(fwd.localPort ?? 0)}" />
        <input type="text" class="text-input ssh-fwd-remote-host" placeholder="Host remoto" value="${esc(fwd.remoteHost || '')}" />
        <input type="number" class="text-input ssh-fwd-remote-port" placeholder="Porta" min="1" max="65535" value="${esc(fwd.remotePort ?? 5432)}" />
        <button type="button" class="btn-icon ssh-fwd-remove" title="Remover forward" aria-label="Remover forward">${window.CDO?.icons?.svg?.('x') || ''}</button>
      </div>
    `).join('');

    list.querySelectorAll('.ssh-fwd-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        const all = list.querySelectorAll('.ssh-forward-row');
        if (all.length <= 1) return;
        btn.closest('.ssh-forward-row')?.remove();
      });
    });
  }

  function readSshConfigFromDom(existingTunnel) {
    const existingForwards = Array.isArray(existingTunnel?.forwards) ? existingTunnel.forwards : [];
    const rows = Array.from(document.querySelectorAll('#sshForwardsList .ssh-forward-row'));
    const forwards = rows.map((row, idx) => ({
      id: existingForwards[idx]?.id || `fwd_${idx + 1}`,
      label: row.querySelector('.ssh-fwd-label')?.value?.trim() || '',
      localPort: Number(row.querySelector('.ssh-fwd-local')?.value || 0),
      remoteHost: row.querySelector('.ssh-fwd-remote-host')?.value?.trim() || '',
      remotePort: Number(row.querySelector('.ssh-fwd-remote-port')?.value || 5432)
    }));

    return {
      enabled: Boolean(document.getElementById('sshEnabledCheckbox')?.checked),
      mode: document.getElementById('sshModeSelect')?.value || 'host',
      awsInstanceId: document.getElementById('sshAwsInstanceIdInput')?.value?.trim() || '',
      awsProfile: document.getElementById('sshAwsProfileInput')?.value?.trim() || '',
      awsRegion: document.getElementById('sshAwsRegionInput')?.value?.trim() || '',
      bastionHost: document.getElementById('sshBastionHostInput')?.value?.trim() || '',
      bastionPort: Number(document.getElementById('sshBastionPortInput')?.value || 22),
      username: document.getElementById('sshUsernameInput')?.value?.trim() || '',
      authMode: document.getElementById('sshAuthModeSelect')?.value || 'agent_or_key',
      privateKeyPath: document.getElementById('sshPrivateKeyPathInput')?.value?.trim() || '',
      strictHostKey: document.getElementById('sshStrictHostKeySelect')?.value || 'accept-new',
      forwards
    };
  }

  function syncSshSection(profile) {
    const cfg = profile?.sshTunnel ? { ...defaultSshTunnel(), ...profile.sshTunnel } : defaultSshTunnel();
    const enabledEl = document.getElementById('sshEnabledCheckbox');
    const hostEl = document.getElementById('sshBastionHostInput');
    const portEl = document.getElementById('sshBastionPortInput');
    const userEl = document.getElementById('sshUsernameInput');
    const authEl = document.getElementById('sshAuthModeSelect');
    const keyEl = document.getElementById('sshPrivateKeyPathInput');
    const strictEl = document.getElementById('sshStrictHostKeySelect');
    const passEl = document.getElementById('sshVaultPassphraseInput');
    const badgeEl = document.getElementById('sshTestStatusBadge');

    if (enabledEl) enabledEl.checked = Boolean(cfg.enabled);
    const modeEl = document.getElementById('sshModeSelect');
    if (modeEl) modeEl.value = cfg.mode || 'host';
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
    setVal('sshAwsInstanceIdInput', cfg.awsInstanceId);
    setVal('sshAwsProfileInput', cfg.awsProfile);
    setVal('sshAwsRegionInput', cfg.awsRegion);
    applyModeVisibility();
    if (hostEl) hostEl.value = cfg.bastionHost || '';
    if (portEl) portEl.value = cfg.bastionPort ?? 22;
    if (userEl) userEl.value = cfg.username || '';
    if (authEl) authEl.value = cfg.authMode || 'agent_or_key';
    if (keyEl) keyEl.value = cfg.privateKeyPath || '';
    if (strictEl) strictEl.value = cfg.strictHostKey || 'accept-new';
    if (passEl) passEl.value = '';
    if (badgeEl) badgeEl.textContent = '';

    renderForwardsRows(cfg.forwards);
  }

  function applyModeVisibility() {
    const isAws = document.getElementById('sshModeSelect')?.value === 'aws_ssm';
    document.getElementById('sshHostFields')?.classList.toggle('hidden', isAws);
    document.getElementById('sshAwsFields')?.classList.toggle('hidden', !isAws);
  }

  function injectProfileModalSection() {
    const modalBody = document.querySelector('#profileModal .modal-body');
    if (!modalBody || document.getElementById('sshBastionSection')) return;

    const details = document.createElement('details');
    details.id = 'sshBastionSection';
    details.className = 'chain-box';
    details.classList.add('s-mt-xs', 's-maxw-100');
    details.innerHTML = `
      <summary class="s-cur-pointer s-fs-xs s-fw-600 s-c-primary s-d-flex s-ai-center s-jc-space-between s-gap-xs">
        <span>Túnel SSH Bastion</span>
        <span id="sshTestStatusBadge" class="badge"></span>
      </summary>
      <div class="s-mt-xs s-d-flex s-dir-column s-gap-xs">
        <div class="s-d-flex s-ai-center s-jc-space-between s-gap-xs">
          <label class="s-d-flex s-ai-center s-gap-xs s-cur-pointer s-fs-xs s-m-0">
            <input class="s-accent-color-accent s-w-14 s-h-14" id="sshEnabledCheckbox" type="checkbox" />
            <span>Habilitar Túnel SSH Bastion neste Profile</span>
          </label>
          <button id="btnTestSshTunnel" type="button" class="btn-small">Testar SSH</button>
        </div>
        <div>
          <label for="sshModeSelect">Bastion:</label>
          <select id="sshModeSelect" class="select-input w-full">
            <option value="host">Host SSH (endereço e porta)</option>
            <option value="aws_ssm">Instância EC2 na AWS (Session Manager)</option>
          </select>
        </div>
        <div id="sshAwsFields" class="hidden">
          <div class="chain-grid s-cols-1fr-1-4fr-1fr s-gap-xs">
            <div>
              <label for="sshAwsInstanceIdInput">ID da instância EC2:</label>
              <input id="sshAwsInstanceIdInput" type="text" class="text-input" placeholder="i-0abc1234def567890" />
            </div>
            <div>
              <label for="sshAwsProfileInput">Profile AWS (opcional):</label>
              <input id="sshAwsProfileInput" type="text" class="text-input" placeholder="default" />
            </div>
            <div>
              <label for="sshAwsRegionInput">Região (opcional):</label>
              <input id="sshAwsRegionInput" type="text" class="text-input" placeholder="us-east-1" />
            </div>
          </div>
          <div class="s-d-flex s-ai-center s-gap-xs s-mt-2xs">
            <button id="btnSshAwsLogin" type="button" class="btn-small">Login AWS (SSO)</button>
            <span id="sshAwsLoginStatus" class="s-fs-2xs s-c-secondary">Precisa do AWS CLI e do Session Manager plugin instalados.</span>
          </div>
        </div>
        <div class="chain-grid s-cols-1-4fr-90-1fr s-gap-xs">
          <div id="sshHostFields" class="s-d-contents">
            <div>
              <label for="sshBastionHostInput">Bastion Host:</label>
              <input id="sshBastionHostInput" type="text" class="text-input" placeholder="bastion.staging.empresa.com" />
            </div>
            <div>
              <label for="sshBastionPortInput">Porta:</label>
              <input id="sshBastionPortInput" type="number" class="text-input" min="1" max="65535" value="22" />
            </div>
          </div>
          <div>
            <label for="sshUsernameInput">Usuário SSH:</label>
            <input id="sshUsernameInput" type="text" class="text-input" placeholder="ubuntu" />
          </div>
        </div>
        <div class="chain-grid s-cols-1fr-1-4fr-1fr s-gap-xs">
          <div>
            <label for="sshAuthModeSelect">Autenticação:</label>
            <select id="sshAuthModeSelect" class="select-input w-full">
              <option value="agent_or_key">SSH Agent / Chave sem senha</option>
              <option value="key_passphrase">Chave com Passphrase (Cofre)</option>
              <option value="password">Senha SSH (Cofre)</option>
            </select>
          </div>
          <div>
            <label for="sshPrivateKeyPathInput">Caminho da Chave Privada (opcional):</label>
            <input id="sshPrivateKeyPathInput" type="text" class="text-input" placeholder="~/.ssh/id_ed25519" />
          </div>
          <div>
            <label for="sshStrictHostKeySelect">StrictHostKeyChecking:</label>
            <select id="sshStrictHostKeySelect" class="select-input w-full">
              <option value="accept-new">accept-new (Recomendado)</option>
              <option value="yes">yes (Estrito)</option>
            </select>
          </div>
        </div>
        <div>
          <label for="sshVaultPassphraseInput">Passphrase / Senha SSH (salva no Cofre AES-256-GCM em <code>ssh:&lt;profileId&gt;</code>, nunca em profiles.json):</label>
          <input id="sshVaultPassphraseInput" type="password" class="text-input" placeholder="Deixe em branco para manter segredo atual" />
        </div>
        <div>
          <div class="pane-header s-mb-2xs">
            <span class="s-fs-2xs s-c-secondary">Encaminhamentos locais (bind estrito em 127.0.0.1)</span>
            <button id="btnAddSshForward" type="button" class="btn-small">+ Forward</button>
          </div>
          <div id="sshForwardsList"></div>
        </div>
      </div>
    `;

    const varsHeader = modalBody.querySelector('#envVarsPaneHeaderTitle')?.closest('.pane-header');
    if (varsHeader) {
      modalBody.insertBefore(details, varsHeader);
    } else {
      modalBody.appendChild(details);
    }

    document.getElementById('btnAddSshForward')?.addEventListener('click', () => {
      const profile = getEditingProfile();
      const current = readSshConfigFromDom(profile?.sshTunnel);
      current.forwards.push({
        id: `fwd_${current.forwards.length + 1}`,
        label: '',
        localPort: 0,
        remoteHost: '',
        remotePort: 5432
      });
      renderForwardsRows(current.forwards);
    });

    document.getElementById('sshModeSelect')?.addEventListener('change', applyModeVisibility);

    document.getElementById('btnSshAwsLogin')?.addEventListener('click', async () => {
      const statusEl = document.getElementById('sshAwsLoginStatus');
      if (statusEl) statusEl.textContent = 'Abrindo o navegador para o login...';
      const res = await ipc()?.invoke('pm:ssh:awsLogin', {
        sshTunnel: { awsProfile: document.getElementById('sshAwsProfileInput')?.value?.trim() || '' }
      });
      if (statusEl) statusEl.textContent = res?.ok ? 'Login AWS feito.' : `Erro: ${res?.error?.message || 'falha'}`;
    });

    document.getElementById('btnTestSshTunnel')?.addEventListener('click', async () => {
      const profile = getEditingProfile();
      const badge = document.getElementById('sshTestStatusBadge');
      if (badge) badge.textContent = 'Testando...';
      const sshTunnel = readSshConfigFromDom(profile?.sshTunnel);
      const res = await ipc()?.invoke('pm:ssh:test', {
        profile: { id: profile?.id || 'test', sshTunnel }
      });
      if (badge) {
        badge.textContent = res?.ok ? `OK (${res.version || 'ssh'})` : `Erro: ${res?.error?.message || 'falha'}`;
      }
    });

    document.getElementById('btnSaveProfileModal')?.addEventListener('click', async () => {
      const profile = getEditingProfile();
      if (!profile) return;
      profile.sshTunnel = readSshConfigFromDom(profile.sshTunnel);
      const secret = document.getElementById('sshVaultPassphraseInput')?.value || '';
      if (secret && profile.id) {
        await ipc()?.invoke('pm:vault:set', { key: `ssh:${profile.id}`, value: secret });
      }
    }, true);

    const profileModal = document.getElementById('profileModal');
    if (profileModal && typeof MutationObserver !== 'undefined') {
      let wasHidden = profileModal.classList.contains('hidden');
      const observer = new MutationObserver(() => {
        const isHidden = profileModal.classList.contains('hidden');
        if (wasHidden && !isHidden) {
          syncSshSection(getEditingProfile());
        }
        wasHidden = isHidden;
      });
      observer.observe(profileModal, { attributes: true, attributeFilter: ['class'] });
    }
  }

  function ensureStatusPill() {
    let pill = document.getElementById('statusSshTunnelPill');
    if (pill) return pill;
    const container = document.querySelector('.statusbar > div') || document.querySelector('.statusbar');
    if (!container) return null;
    pill = document.createElement('span');
    pill.id = 'statusSshTunnelPill';
    pill.className = 'hidden';
    pill.classList.add('s-cur-pointer', 's-text-decoration-underline-dotted', 's-fs-xs');
    pill.title = 'Clique para desconectar o túnel SSH ativo';
    pill.addEventListener('click', async () => {
      const profileId = pill.dataset.profileId;
      if (!profileId) return;
      await ipc()?.invoke('pm:ssh:disconnect', { profileId });
      await refreshStatus();
    });
    container.appendChild(pill);
    return pill;
  }

  function updateStatusPill(statusPayload) {
    const pill = ensureStatusPill();
    if (!pill) return;
    const tunnels = Array.isArray(statusPayload?.tunnels)
      ? statusPayload.tunnels
      : (statusPayload?.connected ? [statusPayload] : []);
    const active = tunnels.find((t) => t && t.connected && t.bastionHost);
    if (active) {
      pill.textContent = `✓ SSH: ${active.bastionHost}`;
      pill.dataset.profileId = active.profileId || '';
      pill.classList.remove('hidden');
    } else {
      pill.textContent = '';
      pill.dataset.profileId = '';
      pill.classList.add('hidden');
    }
  }

  async function refreshStatus() {
    const res = await ipc()?.invoke('pm:ssh:status', {});
    if (res) updateStatusPill(res);
  }

  function initSshTunnelUI() {
    injectProfileModalSection();
    ensureStatusPill();
    refreshStatus();

    if (ipc()?.subscribe) {
      ipc().subscribe('pm:ssh:changed', () => {
        refreshStatus();
      });
    }

    window.CDO = window.CDO || {};
    window.CDO.ssh = {
      refreshStatus,
      syncSshSection,
      readSshConfigFromDom
    };
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initSshTunnelUI);
  } else {
    window.addEventListener('DOMContentLoaded', initSshTunnelUI);
  }
})();
