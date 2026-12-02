(function () {
  'use strict';

  function collectSecretValues() {
    const app = window.CDO?.app;
    const secrets = [];
    const profile = app?.getActiveProfile?.();
    if (Array.isArray(profile?.variables)) {
      for (const v of profile.variables) {
        if (v && v.enabled !== false && v.secret && v.value) {
          secrets.push(String(v.value));
        }
      }
    }
    const globals = app?.state?.store?.globals;
    if (Array.isArray(globals)) {
      for (const v of globals) {
        if (v && v.enabled !== false && v.secret && v.value) {
          secrets.push(String(v.value));
        }
      }
    }
    return secrets;
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function slugifyName(name) {
    return String(name || 'request')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'request';
  }

  function buildReportPack(maxBodyBytes = 262144) {
    const app = window.CDO?.app;
    const bugReport = window.CDO?.bugReport;
    const tab = app?.getActiveTab?.();
    if (!tab || !bugReport) return null;

    const maskPii = Boolean(document.getElementById('bugReportMaskPii')?.checked);
    const profile = app?.getActiveProfile?.();
    return bugReport.sanitizeExecution(tab, {
      secretValues: collectSecretValues(),
      maskPii,
      maxBodyBytes,
      environmentLabel: profile?.name || ''
    });
  }

  function renderPreview() {
    const pre = document.getElementById('bugReportPreviewPre');
    const bugReport = window.CDO?.bugReport;
    if (!pre || !bugReport) return;

    const pack = buildReportPack();
    if (!pack) {
      pre.textContent = 'Nenhuma aba ativa para gerar relatório.';
      return;
    }
    const userNotes = document.getElementById('bugReportNotes')?.value || '';
    pre.textContent = bugReport.toMarkdown(pack, { userNotes });
  }

  function openModal(prefillNotes) {
    const tab = window.CDO?.app?.getActiveTab?.();
    if (!tab?.response) {
      const msg = 'Nenhuma resposta capturada ainda. Envie a requisição antes de reportar um bug.';
      window.CDO?.toast?.show?.({ message: msg, type: 'warning' });
      const statusEl = document.getElementById('statusMessage');
      if (statusEl) statusEl.textContent = msg;
      return;
    }
    const modal = document.getElementById('bugReportModal');
    if (!modal) return;
    const notesEl = document.getElementById('bugReportNotes');
    if (notesEl && typeof prefillNotes === 'string' && prefillNotes.trim()) {
      notesEl.value = prefillNotes;
    }
    renderPreview();
    modal.classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('bugReportModal')?.classList.add('hidden');
  }

  function initBugReportUi() {
    const toolbar =
      document.getElementById('resGenerateMenuSlot') ||
      document.querySelector('.res-body-toolbar .chain-actions');
    if (!toolbar || document.getElementById('btnOpenBugReportModal')) return;

    const btn = document.createElement('button');
    btn.id = 'btnOpenBugReportModal';
    btn.type = 'button';
    btn.className = 'btn-small';
    btn.title = 'Gerar pacote sanitizado de Bug Report (Markdown, HTML offline ou .ovo)';
    btn.textContent = '🐞 Reportar Bug';
    toolbar.appendChild(btn);

    const modalHtml = `
      <div id="bugReportModal" class="modal-backdrop hidden">
        <div class="modal modal-large">
          <div class="modal-header">
            <h3>🐞 Reportar Bug (Bug Report Pack)</h3>
            <button id="btnCloseBugReportModal" class="btn-icon" type="button" title="Fechar">✕</button>
          </div>
          <div class="modal-body" style="display:flex; flex-direction:column; gap:10px;">
            <div>
              <label for="bugReportNotes" style="display:block; margin-bottom:4px;">Notas / Passos para reproduzir:</label>
              <textarea id="bugReportNotes" class="text-input" rows="3" placeholder="Descreva o comportamento observado, passos e resultado esperado..."></textarea>
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
              <label style="display:inline-flex; align-items:center; gap:6px; cursor:pointer; font-size:12px;">
                <input id="bugReportMaskPii" type="checkbox" />
                Mascarar PII (e-mail, CPF, telefone)
              </label>
              <div class="chain-actions" style="display:flex; gap:6px; flex-wrap:wrap;">
                <button id="btnBugReportCopyMd" class="btn-small" type="button">📋 Copiar Markdown</button>
                <button id="btnBugReportDownloadHtml" class="btn-small" type="button">🌐 Baixar HTML Offline</button>
                <button id="btnBugReportDownloadOvo" class="btn-small" type="button">📦 Baixar .ovo Reproduzível</button>
              </div>
            </div>
            <pre id="bugReportPreviewPre" class="response-pre" style="min-height:220px; max-height:340px;"></pre>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    btn.addEventListener('click', () => openModal());
    if (window.CDO?.commands?.register && !window.CDO.commands.get?.('response.bugReport')) {
      window.CDO.commands.register({
        id: 'response.bugReport',
        title: '🐞 Reportar Bug (Bug Report Pack)',
        category: 'Resposta',
        defaultKeys: 'Ctrl+Shift+B',
        run: () => openModal()
      });
    }
    document.getElementById('btnCloseBugReportModal')?.addEventListener('click', closeModal);
    document.getElementById('bugReportNotes')?.addEventListener('input', renderPreview);
    document.getElementById('bugReportMaskPii')?.addEventListener('change', renderPreview);

    document.getElementById('btnBugReportCopyMd')?.addEventListener('click', async () => {
      const pre = document.getElementById('bugReportPreviewPre');
      const md = pre?.textContent || '';
      if (!md) return;
      try {
        await navigator.clipboard?.writeText(md);
      } catch {
        // ignore clipboard error in restricted headless contexts
      }
      window.CDO?.toast?.show?.({ message: 'Markdown do Bug Report copiado!', type: 'success' });
      const statusEl = document.getElementById('statusMessage');
      if (statusEl) statusEl.textContent = 'Markdown do Bug Report copiado!';
    });

    document.getElementById('btnBugReportDownloadHtml')?.addEventListener('click', () => {
      const pack = buildReportPack();
      const bugReport = window.CDO?.bugReport;
      if (!pack || !bugReport) return;
      const userNotes = document.getElementById('bugReportNotes')?.value || '';
      const html = bugReport.toStandaloneHtml(pack, { userNotes });
      const slug = slugifyName(pack.request?.name || pack.request?.url);
      triggerDownload(`bug-report-${slug}.html`, html, 'text/html;charset=utf-8');
    });

    document.getElementById('btnBugReportDownloadOvo')?.addEventListener('click', () => {
      const pack = buildReportPack(2 * 1024 * 1024);
      const bugReport = window.CDO?.bugReport;
      if (!pack || !bugReport) return;
      const json = bugReport.toOvoReproJson(pack);
      const slug = slugifyName(pack.request?.name || pack.request?.url);
      triggerDownload(`repro-${slug}.ovo`, json, 'application/json;charset=utf-8');
    });
  }

  window.CDO = window.CDO || {};
  window.CDO.bugReportUi = {
    openModal,
    closeModal
  };

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initBugReportUi);
  } else {
    window.addEventListener('DOMContentLoaded', initBugReportUi);
  }
})();
