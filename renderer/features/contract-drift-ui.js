(function () {
  'use strict';

  function formatDiffLine(d) {
    const icon = d.severity === 'breaking' ? '✕' : '!';
    const expected = d.expected !== undefined ? ` | esperado: ${d.expected}` : '';
    const actual = d.actual !== undefined ? ` | atual: ${d.actual}` : '';
    return `${icon} [${d.severity}] ${d.kind} em ${d.path}${expected}${actual}`;
  }

  function renderDriftBanner() {
    const resTabBody = document.getElementById('res-tab-body');
    const pre = document.getElementById('responseBodyPre');
    if (!resTabBody || !pre) return;

    const existing = document.getElementById('contractDriftBanner');
    if (existing) existing.remove();

    const app = window.CDO?.app;
    const tab = app?.getActiveTab?.();
    if (!tab || !tab.response) return;

    let diffs = Array.isArray(tab._lastContractDrift) ? tab._lastContractDrift : null;
    if (!diffs && tab.learnedSchemaIr?.ir && tab.response.status >= 200 && tab.response.status < 300 && tab.response.body) {
      try {
        const res = window.CDO?.contractDrift?.diffJsonPayload?.(tab.learnedSchemaIr.ir, tab.response.body);
        diffs = Array.isArray(res) ? res : (res?.changes || []);
        tab._lastContractDrift = diffs;
      } catch {
        diffs = [];
      }
    }

    if (!diffs || diffs.length === 0) return;

    const breakingCount = diffs.filter((d) => d.severity === 'breaking').length;
    const infoCount = diffs.length - breakingCount;
    const hasBreaking = breakingCount > 0;

    const banner = document.createElement('div');
    banner.id = 'contractDriftBanner';
    banner.className = `contract-drift-banner ${hasBreaking ? 'drift-breaking' : 'drift-info'}`;
    banner.style.cssText = [
      'margin: 8px 0;',
      'padding: 8px 8px;',
      'border-radius: 6px;',
      `border: 1px solid ${hasBreaking ? 'var(--status-err)' : 'var(--status-warn)'};`,
      `background: ${hasBreaking ? 'color-mix(in oklab, var(--status-err) 12%, transparent)' : 'color-mix(in oklab, var(--status-warn) 12%, transparent)'};`,
      'font-size: var(--text-xs);',
      'display: flex;',
      'flex-direction: column;',
      'gap: 8px;'
    ].join(' ');

    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;';

    const summary = document.createElement('span');
    summary.style.fontWeight = '600';
    summary.textContent = hasBreaking
      ? `Contract Drift detectado: ${breakingCount} quebra(s), ${infoCount} adição(ões)`
      : `Contract Drift (não-destrutivo): ${infoCount} adição(ões) de campo`;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

    const btnDetails = document.createElement('button');
    btnDetails.type = 'button';
    btnDetails.className = 'btn-small';
    btnDetails.textContent = 'Ver Detalhes';

    const btnAccept = document.createElement('button');
    btnAccept.type = 'button';
    btnAccept.className = 'btn-small';
    btnAccept.textContent = 'Aceitar Novo Formato';

    const btnBugReport = document.createElement('button');
    btnBugReport.type = 'button';
    btnBugReport.className = 'btn-small';
    btnBugReport.textContent = 'Enviar p/ Bug Report';

    actions.appendChild(btnDetails);
    actions.appendChild(btnAccept);
    actions.appendChild(btnBugReport);
    topRow.appendChild(summary);
    topRow.appendChild(actions);
    banner.appendChild(topRow);

    const detailsList = document.createElement('pre');
    detailsList.id = 'contractDriftDetails';
    detailsList.className = 'hidden';
    detailsList.style.cssText = 'margin:0; padding:8px 8px; border-radius:4px; background:color-mix(in oklab, var(--color-shadow) 40%, transparent); font-size:var(--text-2xs); white-space:pre-wrap; max-height:160px; overflow-y:auto;';
    detailsList.textContent = diffs.map(formatDiffLine).join('\n');
    banner.appendChild(detailsList);

    btnDetails.addEventListener('click', () => {
      openDetailsModal(diffs);
    });

    btnAccept.addEventListener('click', () => {
      if (!tab.response?.body || !window.CDO?.schemaIr) return;
      try {
        const parsed = JSON.parse(tab.response.body);
        const ir = window.CDO.schemaIr.inferIr(parsed);
        tab.learnedSchemaIr = {
          status: tab.response.status,
          updatedAt: new Date().toISOString(),
          ir
        };
        tab._lastContractDrift = [];
        app?.syncTabBackToCollectionItem?.(tab);
        app?.saveSessionState?.();
        banner.remove();
        window.CDO?.toast?.show?.('Novo formato de contrato aceito!', 'success');
      } catch {
        // ignore parse errors
      }
    });

    btnBugReport.addEventListener('click', () => {
      const notes = [
        'Contract Drift detectado na resposta:',
        ...diffs.map(formatDiffLine)
      ].join('\n');
      window.CDO?.bugReportUi?.openModal?.(notes);
    });

    resTabBody.insertBefore(banner, pre);
  }

  function handleRequestCompleted({ tab, response }) {
    if (!tab || !response || response.status < 200 || response.status >= 300 || !response.body) {
      if (tab) tab._lastContractDrift = [];
      return;
    }
    const schemaIr = window.CDO?.schemaIr;
    const contractDrift = window.CDO?.contractDrift;
    if (!schemaIr || !contractDrift) return;

    try {
      const parsed = JSON.parse(response.body);
      if (!tab.learnedSchemaIr || !tab.learnedSchemaIr.ir) {
        const ir = schemaIr.inferIr(parsed);
        tab.learnedSchemaIr = {
          status: response.status,
          updatedAt: new Date().toISOString(),
          ir
        };
        tab._lastContractDrift = [];
        window.CDO?.app?.syncTabBackToCollectionItem?.(tab);
        window.CDO?.app?.saveSessionState?.();
      } else {
        const res = contractDrift.diffJsonPayload(tab.learnedSchemaIr.ir, response.body);
        tab._lastContractDrift = Array.isArray(res) ? res : (res?.changes || []);
      }
      renderDriftBanner();
    } catch {
      tab._lastContractDrift = [];
    }
  }

  function openDetailsModal(diffs) {
    let modal = document.getElementById('contractDriftModal');
    if (!modal) {
      const html = `
        <div id="contractDriftModal" class="modal-backdrop hidden">
          <div class="modal modal-large">
            <div class="modal-header">
              <h3>Detalhes do Contract Drift</h3>
              <button id="btnCloseContractDriftModal" class="btn-icon" type="button" title="Fechar">✕</button>
            </div>
            <div class="modal-body">
              <pre id="contractDriftModalPre" class="response-pre" style="min-height:200px; max-height:420px; white-space:pre-wrap;"></pre>
            </div>
          </div>
        </div>
      `;
      document.body.insertAdjacentHTML('beforeend', html);
      modal = document.getElementById('contractDriftModal');
      document.getElementById('btnCloseContractDriftModal')?.addEventListener('click', () => {
        modal.classList.add('hidden');
      });
    }
    const pre = document.getElementById('contractDriftModalPre');
    if (pre) {
      pre.textContent = (diffs || []).map(formatDiffLine).join('\n');
    }
    modal?.classList.remove('hidden');
  }

  function initContractDriftUi() {
    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('request:completed', handleRequestCompleted);
      window.CDO.hookBus.on('response:rendered', renderDriftBanner);
      window.CDO.hookBus.on('tab:activated', renderDriftBanner);
    }
    renderDriftBanner();
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initContractDriftUi);
  } else {
    window.addEventListener('DOMContentLoaded', initContractDriftUi);
  }
})();
