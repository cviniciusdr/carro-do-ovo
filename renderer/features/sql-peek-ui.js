(function () {
  'use strict';

  const schemaCache = new Map();
  let drawerEl = null;
  let currentContext = {
    key: '',
    value: null,
    path: '',
    tables: [],
    selectedTable: '',
    selectedColumn: '',
    lastSql: '',
    profileId: ''
  };

  function getApp() {
    return window.CDO?.app || null;
  }

  function getSqlPeek() {
    return window.CDO?.sqlPeek || null;
  }

  function escapeHtml(value) {
    if (window.CDO?.escape?.escapeHtml) {
      return window.CDO.escape.escapeHtml(value);
    }
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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
      filename: interp(String(dbCfg.filename || '')),
      ssl: Boolean(dbCfg.ssl)
    };
  }

  function clearSchemaCache(profileId) {
    if (profileId) {
      schemaCache.delete(profileId);
    } else {
      schemaCache.clear();
    }
  }

  async function loadTablesCatalog(conn, profileId, forceRefresh = false) {
    const cacheKey = profileId || 'default';
    if (!forceRefresh && schemaCache.has(cacheKey)) {
      return schemaCache.get(cacheKey);
    }
    const app = getApp();
    if (!app?.ipc?.invoke) {
      throw new Error('Bridge IPC indisponível.');
    }
    const res = await app.ipc.invoke('pm:db:introspectTables', {
      connection: conn,
      timeoutMs: 8000
    });
    if (!res || res.ok === false) {
      throw new Error(res?.error || 'Falha ao introspecionar tabelas do banco.');
    }
    const tables = Array.isArray(res.tables) ? res.tables : [];
    schemaCache.set(cacheKey, tables);
    return tables;
  }

  function ensureDrawer() {
    if (drawerEl) return drawerEl;
    drawerEl = document.createElement('div');
    drawerEl.id = 'sqlPeekDrawer';
    drawerEl.className = 'hidden';
    drawerEl.classList.add('sql-peek-drawer');

    drawerEl.innerHTML = `
      <div class="s-d-flex s-ai-center s-jc-space-between s-p-xs-sm s-bdb-1-solid-border-color s-gap-xs">
        <div class="s-d-flex s-ai-center s-gap-xs s-minw-0">
          <strong>SQL Peek</strong>
          <span class="s-op-0-8 s-ff-font-mono s-ov-hidden s-to-ellipsis s-ws-nowrap" id="sqlPeekTargetBadge"></span>
        </div>
        <div class="s-d-flex s-ai-center s-gap-xs">
          <button id="btnSqlPeekRefreshTables" type="button" class="btn-small" title="Recarregar catálogo de tabelas">${window.CDO?.icons?.svg?.('refresh') || ''} Atualizar tabelas</button>
          <button id="btnSqlPeekClose" type="button" class="btn-small" title="Fechar" aria-label="Fechar">${window.CDO?.icons?.svg?.('x') || ''}</button>
        </div>
      </div>
      <div class="s-d-flex s-wrap-wrap s-ai-center s-gap-xs s-p-xs-sm s-bdb-1-solid-border-color s-bg-color-shadow-24">
        <label class="s-d-flex s-ai-center s-gap-2xs">
          <span>Tabela:</span>
          <select id="sqlPeekTableSelect" class="kv-input s-minw-140 s-p-2xs-xs"></select>
        </label>
        <label class="s-d-flex s-ai-center s-gap-2xs">
          <span>Coluna:</span>
          <select id="sqlPeekColumnSelect" class="kv-input s-minw-130 s-p-2xs-xs"></select>
        </label>
        <button id="btnSqlPeekRun" type="button" class="btn-small">Consultar (LIMIT 20)</button>
        <span class="s-ml-auto s-op-0-75 s-fs-2xs" id="sqlPeekMetaInfo"></span>
      </div>
      <div class="s-p-xs-sm s-ff-font-mono s-fs-2xs s-op-0-85 s-bdb-1-solid-border-color s-wb-break-all" id="sqlPeekQueryPreview"></div>
      <div class="s-flex-1 s-minh-120 s-ov-auto s-p-xs-sm" id="sqlPeekResultsBody"></div>
      <div class="s-d-flex s-ai-center s-jc-flex-end s-gap-xs s-p-xs-sm s-bdt-1-solid-border-color">
        <button id="btnSqlPeekCreateAssertion" type="button" class="btn-small">+ Criar Post-SQL Assertion com esta query</button>
      </div>
    `;

    document.body.appendChild(drawerEl);

    drawerEl.querySelector('#btnSqlPeekClose')?.addEventListener('click', closeDrawer);
    drawerEl.querySelector('#btnSqlPeekRefreshTables')?.addEventListener('click', async () => {
      const app = getApp();
      const profile = app?.getActiveProfile?.();
      const conn = resolveDbConnection(profile);
      if (!conn) {
        renderError('Conexão de banco de dados não configurada ou desativada no Profile ativo.');
        return;
      }
      renderLoading('Atualizando catálogo de tabelas...');
      try {
        const tables = await loadTablesCatalog(conn, profile?.id || 'default', true);
        currentContext.tables = tables;
        populateSelectors(tables, currentContext.key, currentContext.value, currentContext.path);
        await runPeekQuery();
      } catch (err) {
        renderError(err.message || String(err));
      }
    });

    drawerEl.querySelector('#sqlPeekTableSelect')?.addEventListener('change', (e) => {
      currentContext.selectedTable = e.target.value;
      populateColumnSelector(currentContext.tables, currentContext.selectedTable);
      runPeekQuery();
    });

    drawerEl.querySelector('#sqlPeekColumnSelect')?.addEventListener('change', (e) => {
      currentContext.selectedColumn = e.target.value;
      runPeekQuery();
    });

    drawerEl.querySelector('#btnSqlPeekRun')?.addEventListener('click', () => {
      runPeekQuery();
    });

    drawerEl.querySelector('#btnSqlPeekCreateAssertion')?.addEventListener('click', createPostSqlAssertion);

    return drawerEl;
  }

  function closeDrawer() {
    if (drawerEl) {
      drawerEl.classList.add('hidden');
    }
  }

  function renderLoading(msg) {
    const body = drawerEl?.querySelector('#sqlPeekResultsBody');
    if (body) {
      body.innerHTML = `<div class="s-op-0-75 s-p-sm-0">${escapeHtml(msg)}</div>`;
    }
  }

  function renderError(msg) {
    const body = drawerEl?.querySelector('#sqlPeekResultsBody');
    if (body) {
      body.innerHTML = `<div class="s-c-err s-p-xs s-bd-1-solid-status-err-35 s-r-control">✕ ${escapeHtml(msg)}</div>`;
    }
  }

  function renderRowsTable(rows) {
    const body = drawerEl?.querySelector('#sqlPeekResultsBody');
    if (!body) return;
    if (!Array.isArray(rows) || rows.length === 0) {
      body.innerHTML = '<div class="s-op-0-75 s-p-sm-0">Nenhum registro encontrado para este valor.</div>';
      return;
    }
    const cols = Array.from(new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : []))));
    const headHtml = cols.map((c) => `<th class="s-ta-left s-p-2xs-xs s-bdb-1-solid-border-color s-ws-nowrap">${escapeHtml(c)}</th>`).join('');
    const rowsHtml = rows.map((row) => {
      const cells = cols.map((c) => {
        const raw = row?.[c];
        const text = raw === null ? 'NULL' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw ?? '');
        return `<td class="s-p-2xs-xs s-bdb-1-solid-border-color s-ff-font-mono s-maxw-260 s-ov-hidden s-to-ellipsis s-ws-nowrap" title="${escapeHtml(text)}">${escapeHtml(text)}</td>`;
      }).join('');
      return `<tr>${cells}</tr>`;
    }).join('');

    body.innerHTML = `<table class="s-w-100 s-border-collapse-collapse s-fs-2xs"><thead><tr>${headHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
  }

  function populateColumnSelector(tables, selectedTable, preferredColumn = '') {
    const colSelect = drawerEl?.querySelector('#sqlPeekColumnSelect');
    if (!colSelect) return;
    const entry = tables.find((t) => t.name === selectedTable);
    const cols = Array.isArray(entry?.columns) ? entry.columns : [];
    colSelect.innerHTML = cols.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (preferredColumn && cols.includes(preferredColumn)) {
      colSelect.value = preferredColumn;
    } else if (cols.length > 0) {
      colSelect.value = cols[0];
    }
    currentContext.selectedColumn = colSelect.value || '';
  }

  function populateSelectors(tables, key, value, path) {
    const tableSelect = drawerEl?.querySelector('#sqlPeekTableSelect');
    if (!tableSelect) return;
    tableSelect.innerHTML = tables.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('');

    const sqlPeek = getSqlPeek();
    const tab = getApp()?.getActiveTab?.();
    const candidates = sqlPeek?.inferCandidateQueries
      ? sqlPeek.inferCandidateQueries(key, value, tables, {
          jsonPath: path || '',
          requestUrl: tab?.url || ''
        })
      : [];

    const best = candidates[0];
    if (best && tables.some((t) => t.name === best.table)) {
      tableSelect.value = best.table;
      currentContext.selectedTable = best.table;
      populateColumnSelector(tables, best.table, best.column);
    } else if (tables.length > 0) {
      tableSelect.value = tables[0].name;
      currentContext.selectedTable = tables[0].name;
      populateColumnSelector(tables, tables[0].name);
    } else {
      currentContext.selectedTable = '';
      currentContext.selectedColumn = '';
    }
  }

  async function runPeekQuery() {
    const app = getApp();
    const sqlPeek = getSqlPeek();
    const profile = app?.getActiveProfile?.();
    const conn = resolveDbConnection(profile);
    if (!conn) {
      renderError('Conexão de banco de dados não configurada ou desativada no Profile ativo.');
      return;
    }
    if (!currentContext.selectedTable || !currentContext.selectedColumn) {
      renderError('Selecione uma tabela e coluna válidas.');
      return;
    }

    let sql = '';
    try {
      sql = sqlPeek.buildSafeSelectSql(conn.client || 'postgres', currentContext.selectedTable, currentContext.selectedColumn, 20);
    } catch (err) {
      renderError(err.message || String(err));
      return;
    }

    currentContext.lastSql = sql;
    const previewEl = drawerEl?.querySelector('#sqlPeekQueryPreview');
    if (previewEl) {
      previewEl.textContent = `${sql}   [$1 = ${JSON.stringify(currentContext.value)}]`;
    }

    renderLoading('Consultando banco de dados...');
    try {
      const res = await app.ipc.invoke('pm:db:query', {
        connection: conn,
        query: sql,
        params: [currentContext.value],
        timeoutMs: 8000
      });
      if (!res || res.ok === false) {
        renderError(res?.error || 'Erro ao executar consulta SQL.');
        return;
      }
      const rows = Array.isArray(res.rows) ? res.rows : [];
      const metaEl = drawerEl?.querySelector('#sqlPeekMetaInfo');
      if (metaEl) {
        metaEl.textContent = `${rows.length} linha(s) · ${res.durationMs || 0}ms`;
      }
      renderRowsTable(rows);
    } catch (err) {
      renderError(err.message || String(err));
    }
  }

  function createPostSqlAssertion() {
    const app = getApp();
    const tab = app?.getActiveTab?.();
    if (!tab) return;
    if (!currentContext.lastSql) {
      showToast('Execute uma consulta válida antes de criar a Post-SQL Assertion.', 'warning');
      return;
    }
    if (!Array.isArray(tab.postDbQueries)) tab.postDbQueries = [];
    const paramRef = currentContext.path ? `response.body.${currentContext.path}` : currentContext.value;
    tab.postDbQueries.push({
      id: `dbq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: `peek_${currentContext.selectedTable}_${currentContext.selectedColumn}`,
      query: currentContext.lastSql,
      params: JSON.stringify([paramRef]),
      captures: '',
      enabled: true
    });
    app.renderAll?.();
    app.saveSessionState?.();
    showToast('Post-SQL Assertion adicionada à aba Database (SQL)!', 'success');
  }

  async function openDrawer({ key, value, path = '' } = {}) {
    const el = ensureDrawer();
    el.classList.remove('hidden');

    const derivedKey = key || (path ? String(path).replace(/\[\d+\]/g, '').split('.').pop() : '');
    currentContext.key = derivedKey || '';
    currentContext.value = value;
    currentContext.path = path || '';
    currentContext.lastSql = '';

    const badge = el.querySelector('#sqlPeekTargetBadge');
    if (badge) {
      badge.textContent = `${currentContext.key || currentContext.path} = ${JSON.stringify(value)}`;
    }

    const app = getApp();
    const profile = app?.getActiveProfile?.();
    const conn = resolveDbConnection(profile);
    if (!conn) {
      renderError('Conexão de banco de dados não configurada ou desativada no Profile ativo.');
      return;
    }

    currentContext.profileId = profile?.id || 'default';
    renderLoading('Carregando tabelas do banco...');
    try {
      const tables = await loadTablesCatalog(conn, currentContext.profileId, false);
      currentContext.tables = tables;
      if (tables.length === 0) {
        renderError('Nenhuma tabela encontrada no banco configurado.');
        return;
      }
      populateSelectors(tables, currentContext.key, value, currentContext.path);
      await runPeekQuery();
    } catch (err) {
      renderError(err.message || String(err));
    }
  }

  window.CDO = window.CDO || {};
  window.CDO.sqlPeekUi = {
    openDrawer,
    closeDrawer,
    clearSchemaCache
  };
})();
