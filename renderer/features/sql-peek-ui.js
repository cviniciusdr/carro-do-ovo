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
    drawerEl.style.cssText = [
      'position:fixed',
      'right:16px',
      'bottom:16px',
      'width:min(680px, calc(100vw - 32px))',
      'max-height:70vh',
      'display:flex',
      'flex-direction:column',
      'z-index:10020',
      'background:var(--bg-secondary)',
      'color:var(--text-primary)',
      'border:1px solid var(--border-color)',
      'border-radius:10px',
      'box-shadow:0 16px 40px color-mix(in oklab, var(--color-shadow) 100%, transparent)',
      'overflow:hidden',
      'font-size:var(--text-xs)'
    ].join(';');

    drawerEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid var(--border-color);gap:8px;">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <strong>SQL Peek</strong>
          <span id="sqlPeekTargetBadge" style="opacity:0.8;font-family:monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button id="btnSqlPeekRefreshTables" type="button" class="btn-small" title="Recarregar catálogo de tabelas">↻ Atualizar tabelas</button>
          <button id="btnSqlPeekClose" type="button" class="btn-small" title="Fechar">✕</button>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border-color);background:color-mix(in oklab, var(--color-shadow) 24%, transparent);">
        <label style="display:flex;align-items:center;gap:4px;">
          <span>Tabela:</span>
          <select id="sqlPeekTableSelect" class="kv-input" style="min-width:140px;padding:4px 8px;"></select>
        </label>
        <label style="display:flex;align-items:center;gap:4px;">
          <span>Coluna:</span>
          <select id="sqlPeekColumnSelect" class="kv-input" style="min-width:130px;padding:4px 8px;"></select>
        </label>
        <button id="btnSqlPeekRun" type="button" class="btn-small">Consultar (LIMIT 20)</button>
        <span id="sqlPeekMetaInfo" style="margin-left:auto;opacity:0.75;font-size:var(--text-2xs);"></span>
      </div>
      <div id="sqlPeekQueryPreview" style="padding:8px 12px;font-family:monospace;font-size:var(--text-2xs);opacity:0.85;border-bottom:1px solid var(--border-color);word-break:break-all;"></div>
      <div id="sqlPeekResultsBody" style="flex:1;min-height:120px;overflow:auto;padding:8px 12px;"></div>
      <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:8px 12px;border-top:1px solid var(--border-color);">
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
      body.innerHTML = `<div style="opacity:0.75;padding:12px 0;">${escapeHtml(msg)}</div>`;
    }
  }

  function renderError(msg) {
    const body = drawerEl?.querySelector('#sqlPeekResultsBody');
    if (body) {
      body.innerHTML = `<div style="color:var(--status-err);padding:8px;border:1px solid color-mix(in oklab, var(--status-err) 35%, transparent);border-radius:6px;">✕ ${escapeHtml(msg)}</div>`;
    }
  }

  function renderRowsTable(rows) {
    const body = drawerEl?.querySelector('#sqlPeekResultsBody');
    if (!body) return;
    if (!Array.isArray(rows) || rows.length === 0) {
      body.innerHTML = '<div style="opacity:0.75;padding:12px 0;">Nenhum registro encontrado para este valor.</div>';
      return;
    }
    const cols = Array.from(new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : []))));
    const headHtml = cols.map((c) => `<th style="text-align:left;padding:4px 8px;border-bottom:1px solid var(--border-color);white-space:nowrap;">${escapeHtml(c)}</th>`).join('');
    const rowsHtml = rows.map((row) => {
      const cells = cols.map((c) => {
        const raw = row?.[c];
        const text = raw === null ? 'NULL' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw ?? '');
        return `<td style="padding:4px 8px;border-bottom:1px solid var(--border-color);font-family:monospace;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(text)}">${escapeHtml(text)}</td>`;
      }).join('');
      return `<tr>${cells}</tr>`;
    }).join('');

    body.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:var(--text-2xs);"><thead><tr>${headHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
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
