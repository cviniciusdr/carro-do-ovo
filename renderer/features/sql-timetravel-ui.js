(function () {
  'use strict';

  function getApp() {
    return window.CDO?.app || null;
  }

  function getTimeTravelLib() {
    return window.CDO?.sqlTimeTravel || null;
  }

  function showToast(message, type = 'info') {
    window.CDO?.toast?.show?.({ message, type });
  }

  function resolveDbConnection(profile) {
    if (!profile) return null;
    if (window.CDO?.core?.profiles?.resolveActiveDbConnection) {
      return window.CDO.core.profiles.resolveActiveDbConnection(profile);
    }
    const dbCfg = profile.database;
    if (!dbCfg || !dbCfg.enabled) return null;
    const interp = getApp()?.interpolateVariables || ((v) => v);
    const client = String(interp(String(dbCfg.client || 'postgres'))).trim().toLowerCase();
    return {
      enabled: true,
      profileId: profile.id,
      client,
      connectionString: interp(String(dbCfg.connectionString || '')),
      host: interp(String(dbCfg.host || '127.0.0.1')),
      port: Number(interp(String(dbCfg.port || (client === 'mysql' ? 3306 : 5432)))) || 5432,
      user: interp(String(dbCfg.user || '')),
      password: interp(String(dbCfg.password || '')),
      database: interp(String(dbCfg.database || '')),
      ssl: Boolean(dbCfg.ssl)
    };
  }

  function ensureTabTimeTravelConfig(tab) {
    if (!tab) return null;
    if (!tab.sqlTimeTravel || typeof tab.sqlTimeTravel !== 'object') {
      tab.sqlTimeTravel = {
        enabled: false,
        table: '',
        pkColumn: 'id',
        whereSql: '',
        whereParams: '[]',
        autoRollbackAfterTest: false
      };
    }
    return tab.sqlTimeTravel;
  }

  function formatWhereParamsForInput(whereParams) {
    if (Array.isArray(whereParams)) {
      return JSON.stringify(whereParams);
    }
    if (typeof whereParams === 'string') return whereParams;
    return '[]';
  }

  function parseWhereParamsInput(raw) {
    const text = String(raw || '').trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return text;
    }
  }

  function ensureSectionDom() {
    const dbPane = document.getElementById('req-tab-database');
    if (!dbPane) return null;
    let section = document.getElementById('sqlTimeTravelSection');
    if (section) return section;

    section = document.createElement('details');
    section.id = 'sqlTimeTravelSection';
    section.classList.add('tt-section');

    section.innerHTML = `
      <summary class="s-cur-pointer s-fw-600 s-us-none s-d-flex s-ai-center s-gap-xs">
        <span>SQL Time-Travel (Snapshot &amp; Rollback)</span>
        <span class="s-fs-2xs s-fw-400 s-op-0-75" id="ttStatusPill"></span>
      </summary>
      <div id="ttProdWarning" class="hidden s-mt-xs s-p-xs-xs s-r-control s-bg-status-err-14 s-bd-1-solid-status-err-45 s-c-err s-fs-2xs">
        Bloqueado em Produção: Auto-Rollback e Rollback manual são proibidos quando <code>profile.isProduction === true</code>.
      </div>
      <div class="s-d-grid s-cols-repeat-auto-fit-minmax-170-1fr s-gap-xs s-mt-xs s-ai-end">
        <label class="s-d-flex s-ai-center s-gap-xs s-pb-2xs">
          <input id="ttEnabled" type="checkbox" />
          <span>Ativar Snapshot Pré-Request</span>
        </label>
        <label class="s-d-flex s-dir-column s-gap-2xs">
          <span class="s-fs-2xs s-op-0-8">Tabela</span>
          <input id="ttTable" type="text" class="kv-input" placeholder="orders" />
        </label>
        <label class="s-d-flex s-dir-column s-gap-2xs">
          <span class="s-fs-2xs s-op-0-8">Coluna PK (default: id)</span>
          <input id="ttPkColumn" type="text" class="kv-input" placeholder="id" />
        </label>
        <label class="s-d-flex s-dir-column s-gap-2xs">
          <span class="s-fs-2xs s-op-0-8">Condição WHERE</span>
          <input id="ttWhereSql" type="text" class="kv-input" placeholder="id = $1" />
        </label>
        <label class="s-d-flex s-dir-column s-gap-2xs">
          <span class="s-fs-2xs s-op-0-8">Parâmetros (JSON)</span>
          <input id="ttWhereParams" type="text" class="kv-input" placeholder='["{{order_id}}"]' />
        </label>
        <label class="s-d-flex s-ai-center s-gap-xs s-pb-2xs">
          <input id="ttAutoRollback" type="checkbox" />
          <span>Auto-Rollback após avaliar Assertions</span>
        </label>
      </div>
    `;

    dbPane.appendChild(section);

    const syncFromInputs = () => {
      const app = getApp();
      const tab = app?.getActiveTab?.();
      if (!tab) return;
      const cfg = ensureTabTimeTravelConfig(tab);
      const profile = app.getActiveProfile?.();
      const isProd = Boolean(profile?.isProduction);

      cfg.enabled = Boolean(section.querySelector('#ttEnabled')?.checked);
      cfg.table = String(section.querySelector('#ttTable')?.value || '').trim();
      cfg.pkColumn = String(section.querySelector('#ttPkColumn')?.value || 'id').trim() || 'id';
      cfg.whereSql = String(section.querySelector('#ttWhereSql')?.value || '').trim();
      cfg.whereParams = parseWhereParamsInput(section.querySelector('#ttWhereParams')?.value);

      const autoEl = section.querySelector('#ttAutoRollback');
      if (isProd && autoEl?.checked) {
        autoEl.checked = false;
        cfg.autoRollbackAfterTest = false;
        showToast('Auto-Rollback proibido em Profile de Produção.', 'error');
      } else {
        cfg.autoRollbackAfterTest = Boolean(autoEl?.checked);
      }

      updateStatusPill(section, cfg);
      app.saveSessionState?.();
    };

    section.querySelectorAll('input').forEach((input) => {
      input.addEventListener('change', syncFromInputs);
      if (input.type === 'text') {
        input.addEventListener('input', syncFromInputs);
      }
    });

    return section;
  }

  function updateStatusPill(section, cfg) {
    const pill = section?.querySelector('#ttStatusPill');
    if (!pill || !cfg) return;
    if (!cfg.enabled) {
      pill.textContent = '(desativado)';
    } else if (cfg.table) {
      pill.textContent = `(${cfg.table} · ${cfg.autoRollbackAfterTest ? 'Auto-Rollback' : 'Manual'})`;
    } else {
      pill.textContent = '(ativo)';
    }
  }

  function renderSection() {
    const section = ensureSectionDom();
    if (!section) return;
    const app = getApp();
    const tab = app?.getActiveTab?.();
    const profile = app?.getActiveProfile?.();
    const isProd = Boolean(profile?.isProduction);
    const cfg = ensureTabTimeTravelConfig(tab) || {
      enabled: false,
      table: '',
      pkColumn: 'id',
      whereSql: '',
      whereParams: [],
      autoRollbackAfterTest: false
    };

    const enabledEl = section.querySelector('#ttEnabled');
    const tableEl = section.querySelector('#ttTable');
    const pkEl = section.querySelector('#ttPkColumn');
    const whereEl = section.querySelector('#ttWhereSql');
    const paramsEl = section.querySelector('#ttWhereParams');
    const autoEl = section.querySelector('#ttAutoRollback');
    const warnEl = section.querySelector('#ttProdWarning');

    if (enabledEl) enabledEl.checked = Boolean(cfg.enabled);
    if (tableEl) tableEl.value = cfg.table || '';
    if (pkEl) pkEl.value = cfg.pkColumn || 'id';
    if (whereEl) whereEl.value = cfg.whereSql || '';
    if (paramsEl) paramsEl.value = formatWhereParamsForInput(cfg.whereParams);

    if (warnEl) {
      warnEl.classList.toggle('hidden', !isProd);
    }
    if (autoEl) {
      if (isProd) {
        cfg.autoRollbackAfterTest = false;
        autoEl.checked = false;
        autoEl.disabled = true;
      } else {
        autoEl.disabled = false;
        autoEl.checked = Boolean(cfg.autoRollbackAfterTest);
      }
    }

    updateStatusPill(section, cfg);
  }

  async function executeRollback() {
    const app = getApp();
    const tt = getTimeTravelLib();
    const tab = app?.getActiveTab?.();
    const profile = app?.getActiveProfile?.();

    if (profile?.isProduction === true) {
      showToast('Rollback bloqueado: Profile marcado como Produção (isProduction).', 'error');
      return { ok: false, blocked: true, error: 'PRODUCTION_PROFILE_FORBIDDEN' };
    }

    const snap = tab?.sqlTimeTravelSnapshot || tab?._sqlTimeTravelSnapshot;
    if (!snap) {
      showToast('Nenhum snapshot pré-request disponível nesta aba.', 'warning');
      return { ok: false, error: 'NO_SNAPSHOT' };
    }

    const conn = resolveDbConnection(profile);
    if (!conn) {
      showToast('Conexão de banco de dados não configurada ou desativada no Profile ativo.', 'error');
      return { ok: false, error: 'NO_DB_CONNECTION' };
    }

    if (!tt?.buildRestoreStatements) {
      showToast('Módulo sqlTimeTravel não carregado.', 'error');
      return { ok: false, error: 'MISSING_LIB' };
    }

    let statements = [];
    try {
      statements = tt.buildRestoreStatements(
        snap.dialect || conn.client || 'postgres',
        snap.table,
        snap.pkColumn || 'id',
        snap.beforeRows || [],
        snap.afterRows || []
      );
    } catch (err) {
      showToast(`Erro ao gerar rollback: ${err.message || err}`, 'error');
      return { ok: false, error: err.message || String(err) };
    }

    if (statements.length === 0) {
      snap.reverted = true;
      renderRollbackButton();
      showToast('Nenhuma alteração detectada para reverter.', 'info');
      return { ok: true, executed: 0 };
    }

    try {
      for (const stmt of statements) {
        const res = await app.ipc.invoke('pm:db:query', {
          connection: conn,
          query: stmt.sql,
          params: stmt.params,
          timeoutMs: 8000
        });
        if (!res || res.ok === false) {
          throw new Error(res?.error || 'Falha ao executar statement de rollback.');
        }
      }
      snap.reverted = true;
      renderRollbackButton();
      showToast(`Banco revertido com sucesso (${statements.length} operação(ões)).`, 'success');
      return { ok: true, executed: statements.length };
    } catch (err) {
      showToast(`Falha no rollback: ${err.message || err}`, 'error');
      return { ok: false, error: err.message || String(err) };
    }
  }

  function renderRollbackButton() {
    const existing = document.getElementById('btnSqlTimeTravelRollback');
    if (existing) existing.remove();

    const app = getApp();
    const tab = app?.getActiveTab?.();
    if (!tab) return;

    const snap = tab.sqlTimeTravelSnapshot || tab._sqlTimeTravelSnapshot;
    const autoRollback = Boolean(tab.sqlTimeTravel?.autoRollbackAfterTest);
    if (!snap || autoRollback || snap.reverted) return;

    const host = document.querySelector('.response-topbar-right .subtabs-right-actions')
      || document.getElementById('responseMeta');
    if (!host) return;

    const rowCount = Array.isArray(snap.beforeRows) ? snap.beforeRows.length : 0;
    const btn = document.createElement('button');
    btn.id = 'btnSqlTimeTravelRollback';
    btn.type = 'button';
    btn.className = 'btn-small';
    btn.textContent = `Reverter Banco p/ Estado Pré-Request (${rowCount} linhas)`;

    const profile = app.getActiveProfile?.();
    if (profile?.isProduction === true) {
      btn.title = 'Bloqueado em Profile de Produção (isProduction === true)';
      btn.style.opacity = '0.6';
    }

    btn.addEventListener('click', () => {
      executeRollback();
    });

    if (host.classList.contains('subtabs-right-actions')) {
      host.insertBefore(btn, host.firstChild);
    } else {
      host.appendChild(btn);
    }
  }

  function initSqlTimeTravelUi() {
    renderSection();
    renderRollbackButton();

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('tab:activated', () => {
        renderSection();
        renderRollbackButton();
      });
      window.CDO.hookBus.on('response:rendered', () => {
        renderRollbackButton();
      });
    }
  }

  window.CDO = window.CDO || {};
  window.CDO.sqlTimeTravelUi = {
    renderSection,
    renderRollbackButton,
    executeRollback
  };

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initSqlTimeTravelUi);
  } else {
    window.addEventListener('DOMContentLoaded', initSqlTimeTravelUi);
  }
})();
