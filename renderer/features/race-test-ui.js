(function () {
  'use strict';

  function openRaceModal() {
    const modal = document.getElementById('raceTestModal');
    if (!modal) return;
    const out = document.getElementById('raceTestOutput');
    if (out) out.innerHTML = '<div class="empty-hint">Configure a rajada e clique em Disparar Rajada Simultânea.</div>';
    modal.classList.remove('hidden');
  }

  function closeRaceModal() {
    document.getElementById('raceTestModal')?.classList.add('hidden');
  }

  async function runRaceFromModal() {
    const app = window.CDO?.app;
    const ipc = app?.ipc;
    const tab = app?.getActiveTab?.();
    const out = document.getElementById('raceTestOutput');
    if (!app || !ipc?.invoke || !tab || !out) return;

    const profile = app.getActiveProfile?.();
    if (profile?.isProduction === true) {
      out.innerHTML = '<div class="test-badge-fail s-p-xs">Bloqueado: Race Condition Burst não pode ser executado com Profile de Produção ativo (RACE_BLOCKED_IN_PROD).</div>';
      return;
    }

    const concurrency = Math.min(50, Math.max(2, Number(document.getElementById('raceConcurrencyInput')?.value || 10)));
    const expectedSuccessMax = Math.max(0, Number(document.getElementById('raceExpectedMaxInput')?.value ?? 1));
    const runPostSql = Boolean(document.getElementById('raceRunPostSqlCheckbox')?.checked);

    const interp = app.interpolateVariables ? app.interpolateVariables : (s) => s;
    const headers = (tab.headers || [])
      .filter((h) => h && h.enabled !== false && h.key)
      .map((h) => ({ key: interp(h.key), value: interp(h.value ?? ''), enabled: true }));

    const spec = {
      method: tab.method || 'POST',
      url: interp(tab.url || ''),
      headers,
      body: tab.body ? { ...tab.body, raw: interp(tab.body.raw || '') } : { mode: 'none', raw: '' }
    };

    out.innerHTML = '<div class="empty-hint">Disparando rajada simultânea...</div>';
    let res;
    try {
      res = await ipc.invoke('pm:race:run', {
        request: spec,
        concurrency,
        expectedSuccessMax,
        isProduction: Boolean(profile?.isProduction)
      });
    } catch (err) {
      out.innerHTML = `<div class="test-badge-fail s-p-xs">✕ Erro IPC: ${String(err?.message || err)}</div>`;
      return;
    }

    if (!res?.ok) {
      out.innerHTML = `<div class="test-badge-fail s-p-xs">✕ ${res?.error?.code || 'ERRO'}: ${res?.error?.message || 'Falha ao executar rajada.'}</div>`;
      return;
    }

    let postSqlHtml = '';
    if (runPostSql && profile?.database?.enabled && Array.isArray(tab.postDbQueries) && tab.postDbQueries.length > 0) {
      const sqlLogs = [];
      for (const q of tab.postDbQueries) {
        if (!q || q.enabled === false || !q.query) continue;
        try {
          const qRes = await ipc.invoke('pm:db:query', {
            connection: profile.database,
            query: interp(q.query),
            params: []
          });
          sqlLogs.push(`${q.name || 'SQL'}: ${qRes?.ok ? `${qRes.rowCount ?? 0} linhas` : qRes?.error?.message || 'erro'}`);
        } catch (err) {
          sqlLogs.push(`${q.name || 'SQL'}: ${err.message}`);
        }
      }
      if (sqlLogs.length > 0) {
        postSqlHtml = `<div class="s-mt-xs s-fs-2xs"><strong>Post-SQL:</strong> ${sqlLogs.join(' | ')}</div>`;
      }
    }

    const s = res.summary;
    const verdict = s.passedIdempotency
      ? '<span class="test-badge-pass">✓ Idempotente</span>'
      : '<span class="test-badge-fail">Condição de Corrida Detectada</span>';

    const dist = Object.entries(s.statusCounts || {})
      .map(([code, cnt]) => `${code}: ${cnt}x`)
      .join(', ');

    const rowsHtml = (res.responses || [])
      .map((r) => `<tr><td class="s-p-2xs">#${r.index + 1}</td><td class="s-p-2xs">${r.status || 'ERR'}</td><td class="s-p-2xs">${r.timeMs}ms</td><td class="s-p-2xs s-ff-font-mono">${String(r.bodyPreview || r.error || '').slice(0, 80).replace(/</g, '&lt;')}</td></tr>`)
      .join('');

    out.innerHTML = `
      <div class="s-d-flex s-ai-center s-gap-xs s-wrap-wrap s-mb-xs">
        ${verdict}
        <span class="badge">Disparos: ${s.total}</span>
        <span class="badge">2xx: ${s.successCount} (máx. ${res.expectedSuccessMax})</span>
        <span class="badge">Spread: ${res.releaseSpreadMs}ms</span>
        <span class="badge">Status: ${dist}</span>
      </div>
      ${postSqlHtml}
      <div class="s-maxh-260 s-ov-auto s-bd-1-solid-border-color s-r-control">
        <table class="s-w-100 s-border-collapse-collapse s-fs-2xs">
          <thead><tr><th class="s-ta-left s-p-2xs">#</th><th class="s-ta-left s-p-2xs">Status</th><th class="s-ta-left s-p-2xs">Tempo</th><th class="s-ta-left s-p-2xs">Preview</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function initRaceTestUi() {
    const slot = document.getElementById('reqMoreMenuSlot');
    if (!slot || document.getElementById('btnOpenRaceTestModal')) return;

    const btn = document.createElement('button');
    btn.id = 'btnOpenRaceTestModal';
    btn.type = 'button';
    btn.className = 'btn-small';
    btn.textContent = 'Race Condition (Simultâneo)';
    slot.appendChild(btn);

    const modalHtml = `
      <div id="raceTestModal" class="modal-backdrop hidden">
        <div class="modal modal-large">
          <div class="modal-header">
            <h3>Race Condition Burst (Testador de Idempotência)</h3>
            <button id="btnCloseRaceTestModal" class="btn-icon" type="button" title="Fechar" aria-label="Fechar">${window.CDO?.icons?.svg?.('x') || ''}</button>
          </div>
          <div class="modal-body s-d-flex s-dir-column s-gap-xs">
            <div class="s-d-flex s-gap-sm s-wrap-wrap s-ai-flex-end">
              <div>
                <label class="s-fs-2xs s-d-block" for="raceConcurrencyInput">Quantidade na rajada (2–50):</label>
                <input id="raceConcurrencyInput" type="number" class="text-input s-w-120" min="2" max="50" value="10" />
              </div>
              <div>
                <label class="s-fs-2xs s-d-block" for="raceExpectedMaxInput">Máximo de 2xx esperados:</label>
                <input id="raceExpectedMaxInput" type="number" class="text-input s-w-120" min="0" max="50" value="1" />
              </div>
              <label class="s-d-inline-flex s-ai-center s-gap-xs s-fs-xs s-cur-pointer">
                <input id="raceRunPostSqlCheckbox" type="checkbox" />
                Executar Post-SQL da requisição após a rajada
              </label>
              <button id="btnRunRaceBurst" type="button" class="btn-primary btn-small">Disparar Rajada</button>
            </div>
            <div id="raceTestOutput"></div>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    btn.addEventListener('click', openRaceModal);
    document.getElementById('btnCloseRaceTestModal')?.addEventListener('click', closeRaceModal);
    document.getElementById('btnRunRaceBurst')?.addEventListener('click', runRaceFromModal);
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initRaceTestUi);
  } else {
    window.addEventListener('DOMContentLoaded', initRaceTestUi);
  }
})();
