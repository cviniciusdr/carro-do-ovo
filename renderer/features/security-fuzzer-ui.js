(function () {
  'use strict';

  const CATEGORIES = [
    { id: 'AUTH_MISSING', label: 'AUTH_MISSING — Sem Autenticação (API2)' },
    { id: 'AUTH_INVALID_TOKEN', label: 'AUTH_INVALID_TOKEN / JWT alg: none (API2)' },
    { id: 'BOLA_CROSS_PROFILE', label: 'BOLA_CROSS_PROFILE — BOLA/IDOR Profile B (API1)' },
    { id: 'MASS_ASSIGNMENT', label: 'MASS_ASSIGNMENT — Mass Assignment (API3)' },
    { id: 'BOUNDARY_NEGATIVE_AND_OVERFLOW', label: 'BOUNDARY — Limites Numéricos (API8)' },
    { id: 'ERROR_DISCLOSURE_AND_INJECTION', label: 'INJECTION — Canário & Stack Trace (API8)' },
    { id: 'SECURITY_HEADERS_PASSIVE', label: 'HEADERS — Análise Passiva (API8)' }
  ];

  const SEVERITY_COLORS = {
    CRITICAL: 'var(--status-err)',
    HIGH: 'var(--status-warn)',
    MEDIUM: 'var(--status-warn)',
    LOW: 'var(--color-info)'
  };

  let currentRunId = null;
  let lastReport = null;
  let subscribedProgress = false;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function variablesToMap(profile) {
    const map = {};
    const globals = window.CDO?.app?.state?.store?.globals;
    if (Array.isArray(globals)) {
      for (const v of globals) {
        if (v && v.enabled !== false && v.key) map[v.key] = String(v.value ?? '');
      }
    }
    if (Array.isArray(profile?.variables)) {
      for (const v of profile.variables) {
        if (v && v.enabled !== false && v.key) map[v.key] = String(v.value ?? '');
      }
    }
    return map;
  }

  function interpolateWithProfile(str, profile) {
    const interp = window.CDO?.interpolate?.interpolateString;
    if (typeof interp === 'function') {
      return interp(String(str ?? ''), { variables: variablesToMap(profile) });
    }
    return String(str ?? '');
  }

  function buildTabSpecForProfile(tab, profile, useAppInterp) {
    const interp = useAppInterp && window.CDO?.app?.interpolateVariables
      ? window.CDO.app.interpolateVariables
      : (s) => interpolateWithProfile(s, profile);

    const headers = (tab.headers || [])
      .filter((h) => h && h.enabled !== false && h.key)
      .map((h) => ({ key: interp(h.key), value: interp(h.value ?? ''), enabled: true }));

    const auth = tab.auth && typeof tab.auth === 'object' ? { ...tab.auth } : { type: 'none' };
    if (auth.token) auth.token = interp(auth.token);
    if (auth.password) auth.password = interp(auth.password);
    if (auth.value) auth.value = interp(auth.value);

    return {
      method: tab.method || 'GET',
      url: interp(tab.url || ''),
      headers,
      auth,
      body: tab.body ? { ...tab.body, raw: interp(tab.body.raw || '') } : { mode: 'none', raw: '' }
    };
  }

  function populateProfileBSelect() {
    const select = document.getElementById('fuzzerProfileBSelect');
    if (!select) return;
    const app = window.CDO?.app;
    const profiles = Array.isArray(app?.state?.profiles) ? app.state.profiles : [];
    const active = app?.getActiveProfile?.();

    const options = ['<option value="">(Nenhum — pular teste BOLA/IDOR)</option>'];
    for (const p of profiles) {
      if (!p || p.id === active?.id) continue;
      const prodTag = p.isProduction ? ' [PRODUÇÃO]' : '';
      options.push(`<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}${prodTag}</option>`);
    }
    select.innerHTML = options.join('');
  }

  function openFuzzerModal() {
    const modal = document.getElementById('securityFuzzerModal');
    if (!modal) return;
    populateProfileBSelect();
    const out = document.getElementById('fuzzerOutput');
    if (out && !lastReport) {
      out.innerHTML = '<div class="empty-hint">Selecione as categorias e clique em Iniciar Auditoria.</div>';
    }
    modal.classList.remove('hidden');
  }

  function closeFuzzerModal() {
    document.getElementById('securityFuzzerModal')?.classList.add('hidden');
  }

  function renderReport(res) {
    const out = document.getElementById('fuzzerOutput');
    const exportBtn = document.getElementById('btnExportFuzzerMd');
    if (!out) return;

    if (!res?.ok) {
      if (exportBtn) exportBtn.disabled = true;
      out.innerHTML = `<div class="test-badge-fail s-p-xs">✕ ${escapeHtml(res?.error?.code || 'ERRO')}: ${escapeHtml(res?.error?.message || 'Falha ao executar auditoria.')}</div>`;
      return;
    }

    lastReport = res;
    if (exportBtn) exportBtn.disabled = false;

    const findings = Array.isArray(res.findings) ? res.findings : [];
    const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    for (const f of findings) {
      if (counts[f.severity] !== undefined) counts[f.severity] += 1;
    }

    const gradeColor = res.grade === 'A' ? 'var(--status-ok)' : res.grade === 'B' ? 'var(--color-info)' : res.grade === 'C' ? 'var(--status-warn)' : 'var(--status-err)';

    const findingsHtml = findings.length === 0
      ? '<div class="test-badge-pass s-p-xs">✓ Nenhuma vulnerabilidade detectada pelas sondas selecionadas.</div>'
      : findings.map((f) => {
          const color = SEVERITY_COLORS[f.severity] || 'var(--text-muted)';
          return `
            <div class="s-bd-1-solid-border-color s-r-control s-p-xs s-mb-xs" style="border-left:4px solid ${color};">
              <div class="s-d-flex s-ai-center s-gap-xs s-mb-2xs">
                <span class="s-c-paper s-fw-700 s-fs-2xs s-p-3xs-xs s-r-chip" style="background:${color};">${escapeHtml(f.severity)}</span>
                <strong class="s-fs-xs">${escapeHtml(f.title)}</strong>
                <span class="s-ml-auto s-fs-2xs s-op-0-7">${escapeHtml(f.category)}</span>
              </div>
              <div class="s-fs-2xs s-op-0-9">${escapeHtml(f.detail)}</div>
            </div>
          `;
        }).join('');

    out.innerHTML = `
      <div class="s-d-flex s-ai-center s-gap-xs s-wrap-wrap s-mb-xs s-p-xs s-bd-1-solid-border-color s-r-control">
        <span class="s-fs-lg s-fw-800" style="color:${gradeColor};">Nota ${escapeHtml(res.grade)}</span>
        <span class="badge">Sondas: ${res.executedProbes}/${res.totalProbes}</span>
        <span class="badge">Baseline: HTTP ${res.baselineStatus || 'ERR'}</span>
        <span class="badge" style="color:${SEVERITY_COLORS.CRITICAL};">CRITICAL: ${counts.CRITICAL}</span>
        <span class="badge" style="color:${SEVERITY_COLORS.HIGH};">HIGH: ${counts.HIGH}</span>
        <span class="badge" style="color:${SEVERITY_COLORS.MEDIUM};">MEDIUM: ${counts.MEDIUM}</span>
        <span class="badge" style="color:${SEVERITY_COLORS.LOW};">LOW: ${counts.LOW}</span>
        ${res.aborted ? '<span class="badge">Interrompido</span>' : ''}
      </div>
      <div class="s-maxh-280 s-ov-auto">${findingsHtml}</div>
    `;
  }

  function toMarkdownReport(res, tab) {
    const lines = [
      `# Relatório de Auditoria de Segurança (OWASP API)`,
      '',
      `- **Alvo:** \`${tab?.method || 'GET'} ${tab?.url || ''}\``,
      `- **Nota:** **${res.grade}**`,
      `- **Baseline HTTP:** ${res.baselineStatus || 'ERR'}`,
      `- **Sondas executadas:** ${res.executedProbes}/${res.totalProbes}`,
      '',
      '## Achados',
      ''
    ];
    if (!res.findings || res.findings.length === 0) {
      lines.push('Nenhuma vulnerabilidade detectada.');
    } else {
      for (const f of res.findings) {
        lines.push(`### [${f.severity}] ${f.title}`);
        lines.push(`- **Categoria:** \`${f.category}\``);
        lines.push(`- **HTTP:** ${f.status || '-'}`);
        lines.push(`- **Detalhe:** ${f.detail}`);
        lines.push('');
      }
    }
    return lines.join('\n');
  }

  function exportMarkdownReport() {
    if (!lastReport) return;
    const tab = window.CDO?.app?.getActiveTab?.();
    const md = toMarkdownReport(lastReport, tab);
    const slug = String(tab?.name || 'audit')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'audit';

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `security-audit-${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    navigator.clipboard?.writeText?.(md).catch(() => {});
    window.CDO?.toast?.show?.({ message: 'Relatório Markdown exportado.', type: 'success' });
  }

  function setRunningState(running) {
    const startBtn = document.getElementById('btnStartFuzzer');
    const stopBtn = document.getElementById('btnStopFuzzer');
    if (startBtn) startBtn.disabled = running;
    if (stopBtn) stopBtn.disabled = !running;
  }

  async function startFuzzerFromModal() {
    const app = window.CDO?.app;
    const ipc = app?.ipc;
    const tab = app?.getActiveTab?.();
    const out = document.getElementById('fuzzerOutput');
    if (!app || !ipc?.invoke || !tab || !out) return;

    const activeProfile = app.getActiveProfile?.();
    const profileBId = document.getElementById('fuzzerProfileBSelect')?.value || '';
    const profiles = Array.isArray(app.state?.profiles) ? app.state.profiles : [];
    const profileB = profileBId ? profiles.find((p) => p.id === profileBId) || null : null;

    if (activeProfile?.isProduction === true || profileB?.isProduction === true) {
      out.innerHTML = '<div class="test-badge-fail s-p-xs">Bloqueado: Security Fuzzer não pode ser executado com Profile de Produção (FUZZER_FORBIDDEN_IN_PROD).</div>';
      return;
    }

    const categories = Array.from(document.querySelectorAll('.fuzzer-cat-checkbox:checked'))
      .map((el) => el.value);
    const concurrency = Math.min(10, Math.max(1, Number(document.getElementById('fuzzerConcurrencyInput')?.value || 3)));

    const baseSpec = buildTabSpecForProfile(tab, activeProfile, true);
    const secondaryAuthSpec = profileB ? buildTabSpecForProfile(tab, profileB, false) : null;

    currentRunId = `fuzz_${Date.now()}`;
    setRunningState(true);
    out.innerHTML = '<div class="empty-hint">Executando auditoria de segurança...</div>';

    if (!subscribedProgress && window.pm?.sdk?.IPC?.subscribe) {
      subscribedProgress = true;
      window.pm.sdk.IPC.subscribe('pm:fuzzer:progress', (snap) => {
        if (!snap || snap.runId !== currentRunId) return;
        const el = document.getElementById('fuzzerOutput');
        if (el) {
          el.innerHTML = `<div class="empty-hint">Executando sondas: ${snap.completed}/${snap.total} (${escapeHtml(snap.currentProbeId || '')})...</div>`;
        }
      });
    }

    try {
      const res = await ipc.invoke('pm:fuzzer:start', {
        runId: currentRunId,
        baseSpec,
        secondaryAuthSpec,
        categories,
        concurrency,
        isProduction: Boolean(activeProfile?.isProduction),
        secondaryIsProduction: Boolean(profileB?.isProduction)
      });
      renderReport(res);
    } catch (err) {
      out.innerHTML = `<div class="test-badge-fail s-p-xs">✕ Erro IPC: ${escapeHtml(err?.message || err)}</div>`;
    } finally {
      currentRunId = null;
      setRunningState(false);
    }
  }

  async function stopFuzzerFromModal() {
    const ipc = window.CDO?.app?.ipc;
    if (!ipc?.invoke || !currentRunId) return;
    try {
      await ipc.invoke('pm:fuzzer:stop', { runId: currentRunId });
    } catch {}
  }

  function initSecurityFuzzerUi() {
    const slot = document.getElementById('reqMoreMenuSlot');
    if (!slot || document.getElementById('btnOpenSecurityFuzzerModal')) return;

    const btn = document.createElement('button');
    btn.id = 'btnOpenSecurityFuzzerModal';
    btn.type = 'button';
    btn.className = 'btn-small';
    btn.textContent = 'Auditoria de Segurança (OWASP)';
    slot.appendChild(btn);

    const catHtml = CATEGORIES.map((c) => `
      <label class="s-d-flex s-ai-center s-gap-xs s-fs-2xs s-cur-pointer">
        <input type="checkbox" class="fuzzer-cat-checkbox" value="${escapeHtml(c.id)}" checked />
        ${escapeHtml(c.label)}
      </label>
    `).join('');

    const modalHtml = `
      <div id="securityFuzzerModal" class="modal-backdrop hidden">
        <div class="modal modal-large">
          <div class="modal-header">
            <h3>Auditoria de Segurança Local (OWASP API)</h3>
            <button id="btnCloseSecurityFuzzerModal" class="btn-icon" type="button" title="Fechar" aria-label="Fechar">${window.CDO?.icons?.svg?.('x') || ''}</button>
          </div>
          <div class="modal-body s-d-flex s-dir-column s-gap-xs">
            <div class="s-d-flex s-gap-sm s-wrap-wrap s-ai-flex-end">
              <div class="s-flex-1 s-minw-220">
                <label class="s-fs-2xs s-d-block" for="fuzzerProfileBSelect">Comparar permissão contra Profile B (Teste BOLA/IDOR):</label>
                <select id="fuzzerProfileBSelect" class="text-input s-w-100"></select>
              </div>
              <div>
                <label class="s-fs-2xs s-d-block" for="fuzzerConcurrencyInput">Concorrência (1–10):</label>
                <input id="fuzzerConcurrencyInput" type="number" class="text-input s-w-90" min="1" max="10" value="3" />
              </div>
            </div>
            <div class="s-d-grid s-cols-repeat-auto-fit-minmax-240-1fr s-gap-xs s-p-xs s-bd-1-solid-border-color s-r-control">
              ${catHtml}
            </div>
            <div class="s-d-flex s-gap-xs s-ai-center">
              <button id="btnStartFuzzer" type="button" class="btn-primary btn-small">Iniciar Auditoria</button>
              <button id="btnStopFuzzer" type="button" class="btn-small" disabled>Parar</button>
              <button id="btnExportFuzzerMd" type="button" class="btn-small s-ml-auto" disabled>Exportar Markdown</button>
            </div>
            <div id="fuzzerOutput"></div>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    btn.addEventListener('click', openFuzzerModal);
    document.getElementById('btnCloseSecurityFuzzerModal')?.addEventListener('click', closeFuzzerModal);
    document.getElementById('btnStartFuzzer')?.addEventListener('click', startFuzzerFromModal);
    document.getElementById('btnStopFuzzer')?.addEventListener('click', stopFuzzerFromModal);
    document.getElementById('btnExportFuzzerMd')?.addEventListener('click', exportMarkdownReport);
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initSecurityFuzzerUi);
  } else {
    window.addEventListener('DOMContentLoaded', initSecurityFuzzerUi);
  }
})();
