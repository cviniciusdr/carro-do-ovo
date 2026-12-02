(function () {
  'use strict';

  function updateScenarioBadge(tab) {
    const badge = document.getElementById('badgeReqScenarios');
    if (!badge) return;
    const count = Array.isArray(tab?.scenarios) ? tab.scenarios.filter((s) => s && s.enabled !== false).length : 0;
    badge.textContent = count > 0 ? `(${count})` : '';
  }

  function renderScenariosTable() {
    const app = window.CDO?.app;
    const tab = app?.getActiveTab?.();
    const listEl = document.getElementById('scenariosTable');
    if (!listEl || !tab) return;

    tab.scenarios = Array.isArray(tab.scenarios) ? tab.scenarios : [];
    updateScenarioBadge(tab);
    listEl.innerHTML = '';

    if (tab.scenarios.length === 0) {
      listEl.innerHTML = '<div class="empty-hint">Nenhum cenário cadastrado. Clique em + Cenário para testar variações na mesma requisição.</div>';
      return;
    }

    tab.scenarios.forEach((scn, idx) => {
      const row = document.createElement('div');
      row.className = 'assertion-row scenario-row';
      row.style.cssText = 'display:grid; grid-template-columns:24px 1.4fr 2fr 90px auto; gap:8px; align-items:center;';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = scn.enabled !== false;
      chk.addEventListener('change', () => {
        scn.enabled = chk.checked;
        updateScenarioBadge(tab);
        app.saveSessionState?.();
      });

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'kv-input';
      nameInput.placeholder = 'Nome do cenário';
      nameInput.value = scn.name || '';
      nameInput.addEventListener('input', () => {
        scn.name = nameInput.value;
      });

      const ovInput = document.createElement('input');
      ovInput.type = 'text';
      ovInput.className = 'kv-input';
      ovInput.placeholder = '{"valor":"150.00"}';
      ovInput.value = JSON.stringify(scn.overrides || {});
      ovInput.addEventListener('change', () => {
        try {
          const parsed = JSON.parse(ovInput.value || '{}');
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            scn.overrides = parsed;
            ovInput.style.borderColor = '';
          }
        } catch {
          ovInput.style.borderColor = 'var(--status-err)';
        }
      });

      const statusInput = document.createElement('input');
      statusInput.type = 'number';
      statusInput.className = 'kv-input';
      statusInput.placeholder = '200';
      statusInput.value = scn.expectedStatus ?? '';
      statusInput.addEventListener('input', () => {
        const val = statusInput.value.trim();
        scn.expectedStatus = val ? Number(val) : '';
      });

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex; gap:4px;';

      const runOneBtn = document.createElement('button');
      runOneBtn.type = 'button';
      runOneBtn.className = 'btn-small';
      runOneBtn.innerHTML = window.CDO?.icons?.svg?.('play', 13) || '▶';
      runOneBtn.setAttribute('aria-label', 'Executar cenário');
      runOneBtn.title = 'Rodar este cenário';
      runOneBtn.addEventListener('click', () => runScenarios([scn]));

      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'btn-small';
      dupBtn.innerHTML = window.CDO?.icons?.svg?.('copy', 13) || '⧉';
      dupBtn.setAttribute('aria-label', 'Duplicar cenário');
      dupBtn.title = 'Duplicar cenário';
      dupBtn.addEventListener('click', () => {
        const copy = JSON.parse(JSON.stringify(scn));
        copy.id = `scn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        copy.name = `${scn.name || 'Cenário'} (Cópia)`;
        tab.scenarios.splice(idx + 1, 0, copy);
        renderScenariosTable();
        app.saveSessionState?.();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-icon';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        tab.scenarios.splice(idx, 1);
        renderScenariosTable();
        app.saveSessionState?.();
      });

      actions.appendChild(runOneBtn);
      actions.appendChild(dupBtn);
      actions.appendChild(delBtn);

      row.appendChild(chk);
      row.appendChild(nameInput);
      row.appendChild(ovInput);
      row.appendChild(statusInput);
      row.appendChild(actions);
      listEl.appendChild(row);
    });
  }

  async function runScenarios(scenariosToRun) {
    const app = window.CDO?.app;
    const sm = window.CDO?.scenarioMatrix;
    const resultsHost = document.getElementById('scenariosResultsList');
    const tab = app?.getActiveTab?.();
    if (!app || !sm || !tab || !resultsHost) return;

    const list = (scenariosToRun || tab.scenarios || []).filter((s) => s && s.enabled !== false);
    if (list.length === 0) {
      resultsHost.innerHTML = '<div class="empty-hint">Nenhum cenário habilitado para executar.</div>';
      return;
    }

    resultsHost.innerHTML = '<div class="empty-hint">Executando cenários...</div>';
    const runResults = [];

    for (const scn of list) {
      const { tabClone, overrides, scenarioName } = sm.applyScenarioToTabClone(tab, scn);
      const t0 = performance.now();
      app.state._activeScenarioOverrides = overrides;
      let resp;
      try {
        resp = await app.executeTabRequestObject(tabClone, { updateActiveUi: false });
      } finally {
        app.state._activeScenarioOverrides = null;
      }
      const durationMs = Math.round((performance.now() - t0) * 100) / 100;
      const assertions = tabClone.testResults?.assertions || [];
      const passed = Boolean(resp && resp.ok !== false && assertions.every((a) => a.passed));
      runResults.push({
        scenario: scn,
        scenarioName,
        status: resp?.status || 0,
        passed,
        durationMs,
        assertions,
        overrides
      });
    }

    const summary = sm.summarizeScenarioRun(runResults);
    resultsHost.innerHTML = `<div style="margin-bottom:8px; font-size:var(--text-xs); font-weight:600;">Placar: ${summary.passed}/${summary.total} passaram (${summary.durationMs}ms)</div>`;

    for (const r of runResults) {
      const item = document.createElement('div');
      item.className = 'test-result-item';
      item.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px;';
      item.innerHTML = `
        <div>
          <span class="${r.passed ? 'test-badge-pass' : 'test-badge-fail'}">${r.passed ? 'PASS' : 'FAIL'}</span>
          <strong>${String(r.scenarioName).replace(/</g, '&lt;')}</strong>
          <span class="badge">HTTP ${r.status}</span>
          <span class="badge">${r.durationMs}ms</span>
        </div>
      `;
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn-small';
      loadBtn.textContent = 'Carregar no Editor';
      loadBtn.addEventListener('click', () => {
        app.state._activeScenarioOverrides = r.overrides;
        app.executeTabRequestObject(tab, { updateActiveUi: true }).finally(() => {
          app.state._activeScenarioOverrides = null;
        });
      });
      item.appendChild(loadBtn);
      resultsHost.appendChild(item);
    }
  }

  function initScenarioMatrixUi() {
    const subtabs = document.querySelector('.request-editor .subtabs');
    const editorEl = document.querySelector('.request-editor');
    if (!subtabs || !editorEl || subtabs.querySelector('[data-req-tab="scenarios"]')) return;

    const tabBtn = document.createElement('button');
    tabBtn.className = 'subtab';
    tabBtn.setAttribute('data-req-tab', 'scenarios');
    tabBtn.innerHTML = 'Cenários <span id="badgeReqScenarios" class="badge"></span>';
    subtabs.appendChild(tabBtn);

    const pane = document.createElement('div');
    pane.id = 'req-tab-scenarios';
    pane.className = 'req-tab-pane';
    pane.innerHTML = `
      <div class="pane-header">
        <span>Matriz de Cenários (<code>tab.scenarios</code>)</span>
        <div class="chain-actions">
          <button id="btnRunAllScenarios" type="button" class="btn-primary btn-small">Rodar Todos os Cenários</button>
          <button id="btnAddScenario" type="button" class="btn-small">+ Cenário</button>
        </div>
      </div>
      <div id="scenariosTable" class="kv-table" style="margin-bottom:8px;"></div>
      <div id="scenariosResultsList" class="res-tests-list"></div>
    `;
    editorEl.appendChild(pane);

    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.request-editor .subtab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.request-editor .req-tab-pane').forEach((p) => p.classList.remove('active'));
      tabBtn.classList.add('active');
      pane.classList.add('active');
      renderScenariosTable();
    });

    document.getElementById('btnAddScenario')?.addEventListener('click', () => {
      const app = window.CDO?.app;
      const tab = app?.getActiveTab?.();
      if (!tab) return;
      tab.scenarios = Array.isArray(tab.scenarios) ? tab.scenarios : [];
      tab.scenarios.push({
        id: `scn_${Date.now()}`,
        name: `Cenário ${tab.scenarios.length + 1}`,
        enabled: true,
        overrides: {},
        expectedStatus: 200,
        extraAssertions: []
      });
      renderScenariosTable();
      app.saveSessionState?.();
    });

    document.getElementById('btnRunAllScenarios')?.addEventListener('click', () => runScenarios());

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('tab:activated', renderScenariosTable);
    }
    renderScenariosTable();
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initScenarioMatrixUi);
  } else {
    window.addEventListener('DOMContentLoaded', initScenarioMatrixUi);
  }
})();
