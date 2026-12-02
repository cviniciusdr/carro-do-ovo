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
      <div class="ssh-forward-row" data-idx="${idx}" style="display:grid; grid-template-columns: 1fr 90px 1.2fr 90px auto; gap:8px; align-items:center; margin-top:4px;">
        <input type="text" class="text-input ssh-fwd-label" placeholder="Rótulo (ex: RDS)" value="${esc(fwd.label || '')}" />
        <input type="number" class="text-input ssh-fwd-local" placeholder="Local" min="0" max="65535" value="${esc(fwd.localPort ?? 0)}" />
        <input type="text" class="text-input ssh-fwd-remote-host" placeholder="Host remoto" value="${esc(fwd.remoteHost || '')}" />
        <input type="number" class="text-input ssh-fwd-remote-port" placeholder="Porta" min="1" max="65535" value="${esc(fwd.remotePort ?? 5432)}" />
        <button type="button" class="btn-icon ssh-fwd-remove" title="Remover forward">✕</button>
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

  function injectProfileModalSection() {
    const modalBody = document.querySelector('#profileModal .modal-body');
    if (!modalBody || document.getElementById('sshBastionSection')) return;

    const details = document.createElement('details');
    details.id = 'sshBastionSection';
    details.className = 'chain-box';
    details.style.cssText = 'margin-top: 8px; max-width: 100%;';
    details.innerHTML = `
      <summary style="cursor:pointer; font-size:var(--text-xs); font-weight:600; color:var(--text-primary); display:flex; align-items:center; justify-content:space-between; gap:8px;">
        <span>Túnel SSH Bastion</span>
        <span id="sshTestStatusBadge" class="badge"></span>
      </summary>
      <div style="margin-top:8px; display:flex; flex-direction:column; gap:8px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:var(--text-xs); margin:0;">
            <input id="sshEnabledCheckbox" type="checkbox" style="accent-color:var(--accent); width:14px; height:14px;" />
            <span>Habilitar Túnel SSH Bastion neste Profile</span>
          </label>
          <button id="btnTestSshTunnel" type="button" class="btn-small">Testar SSH</button>
        </div>
        <div class="chain-grid" style="grid-template-columns: 1.4fr 90px 1fr; gap:8px;">
          <div>
            <label for="sshBastionHostInput">Bastion Host:</label>
            <input id="sshBastionHostInput" type="text" class="text-input" placeholder="bastion.staging.empresa.com" />
          </div>
          <div>
            <label for="sshBastionPortInput">Porta:</label>
            <input id="sshBastionPortInput" type="number" class="text-input" min="1" max="65535" value="22" />
          </div>
          <div>
            <label for="sshUsernameInput">Usuário SSH:</label>
            <input id="sshUsernameInput" type="text" class="text-input" placeholder="ubuntu" />
          </div>
        </div>
        <div class="chain-grid" style="grid-template-columns: 1fr 1.4fr 1fr; gap:8px;">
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
          <div class="pane-header" style="margin-bottom:4px;">
            <span style="font-size:var(--text-2xs); color:var(--text-secondary);">Encaminhamentos locais (bind estrito em 127.0.0.1)</span>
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
    pill.style.cssText = 'cursor:pointer; text-decoration:underline dotted; font-size:var(--text-xs);';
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
