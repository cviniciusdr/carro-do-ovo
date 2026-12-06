
/* ============================================================================
 * US-09: Avaliador de Assertions Declarativas & Captura Pós-Resposta
 * ============================================================================ */
function getByPath(obj, pathExpr) {
  if (!obj || !pathExpr) return undefined;
  const parts = String(pathExpr)
    .replace(/^json\.?/i, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let cur = obj;
  for (const p of parts) {
    if (p === '__proto__' || p === 'prototype' || p === 'constructor') return undefined;
    if (cur === null || cur === undefined) return undefined;
    cur = cur[p];
  }
  return cur;
}


const TIMING_KEYS = new Set(['dnsMs', 'connectMs', 'tlsMs', 'ttfbMs', 'downloadMs']);

function utf8ByteLength(str) {
  const s = String(str ?? '');
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
  if (typeof Buffer !== 'undefined') return Buffer.byteLength(s, 'utf8');
  return s.length;
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'string') {
    if (val.trim() === '') return NaN;
    const num = Number(val);
    return Number.isFinite(num) ? num : NaN;
  }
  return NaN;
}

function resolveResponseSourceValue(response, parsedJson, sourceExpr, dbContext = null) {
  const s = (sourceExpr || '').trim();
  if (s === 'status') return response?.status;
  if (s === 'timeMs') return response?.timeMs;
  if (s === 'sizeBytes') {
    if (!response || typeof response !== 'object') return undefined;
    const explicit = toFiniteNumber(response.sizeBytes);
    if (!Number.isNaN(explicit)) return explicit;
    if (response.body === undefined || response.body === null) return 0;
    return utf8ByteLength(response.body);
  }
  if (s === 'body') return response?.body || '';
  if (s.startsWith('timings.')) {
    const key = s.slice('timings.'.length);
    if (!TIMING_KEYS.has(key)) return undefined;
    const val = response?.timings?.[key];
    return val === null || val === undefined ? undefined : val;
  }
  if (s.toLowerCase().startsWith('header.')) {
    const hName = s.slice(7).trim().toLowerCase();
    for (const [k, v] of Object.entries(response?.headers || {})) {
      if (k.toLowerCase() === hName) return Array.isArray(v) ? v.join(', ') : String(v);
    }
    return undefined;
  }
  if (s.startsWith('dbResult.') || s.startsWith('db.')) {
    const subPath = s.startsWith('dbResult.') ? s.slice('dbResult.'.length) : s.slice('db.'.length);
    const lastDb = dbContext?.dbResult || response?.dbResult || null;
    return getByPath(lastDb, subPath);
  }
  if (s.startsWith('dbResults.')) {
    const subPath = s.slice('dbResults.'.length);
    const namedDb = dbContext?.dbResults || response?.dbResults || null;
    return getByPath(namedDb, subPath);
  }
  if (s.toLowerCase().startsWith('json.') || s.toLowerCase() === 'json') {
    return getByPath(parsedJson, s);
  }
  return getByPath(parsedJson, s);
}


function resolveDbQueryParameterValue(rawToken, response, parsedJson, dbContext) {
  if (rawToken === null || rawToken === undefined || typeof rawToken === 'number' || typeof rawToken === 'boolean') {
    return rawToken;
  }
  const str = String(rawToken).trim();
  if (!str) return '';

  // Suporte direto a response.body.<path> ou json.<path> ou response.status
  if (/^response\.body\./i.test(str)) {
    const val = getByPath(parsedJson, str.replace(/^response\.body\./i, ''));
    if (val !== undefined) return val;
  }
  if (/^json\./i.test(str)) {
    const val = getByPath(parsedJson, str.slice(5));
    if (val !== undefined) return val;
  }
  if (/^response\.status$/i.test(str)) {
    return response?.status;
  }
  if (/^(dbResult|db)\./.test(str)) {
    const val = resolveResponseSourceValue(response, parsedJson, str, dbContext);
    if (val !== undefined) return val;
  }

  // Interpola {{var}}, {{@Req.json.x}} e também {{response.body.x}}
  const interpolated = interpolateVariables(str).replace(/\{\{\s*response\.body\.([^}]+?)\s*\}\}/gi, (_m, p) => {
    const v = getByPath(parsedJson, p.trim());
    return v !== undefined && v !== null ? String(v) : '';
  });

  if (/^-?\d+(\.\d+)?$/.test(interpolated) && str.startsWith('response.')) {
    return Number(interpolated);
  }
  return interpolated;
}


function parseDbQueryParamsList(rawParams, response = null, parsedJson = null, dbContext = null) {
  if (Array.isArray(rawParams)) {
    return rawParams.map((item) => resolveDbQueryParameterValue(item, response, parsedJson, dbContext));
  }
  const text = String(rawParams ?? '').trim();
  if (!text) return [];

  // Se o usuário digitou um array JSON ou estilo JS `[response.body.id, "ativo"]`
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsedArr = JSON.parse(text);
      if (Array.isArray(parsedArr)) {
        return parsedArr.map((item) => resolveDbQueryParameterValue(item, response, parsedJson, dbContext));
      }
    } catch {
      const inner = text.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(',').map((part) => {
        const clean = part.trim().replace(/^['"]|['"]$/g, '');
        return resolveDbQueryParameterValue(clean, response, parsedJson, dbContext);
      });
    }
  }

  return text.split(',').map((part) => {
    const clean = part.trim().replace(/^['"]|['"]$/g, '');
    return resolveDbQueryParameterValue(clean, response, parsedJson, dbContext);
  });
}


async function executeDeclarativeDbSteps(tab, phase = 'pre', response = null, parsedJson = null) {
  const list = phase === 'post' ? tab.postDbQueries : tab.preDbQueries;
  const steps = Array.isArray(list) ? list.filter((q) => q && q.enabled !== false && String(q.query || '').trim()) : [];
  const captureOutcomes = [];
  const assertionOutcomes = [];
  if (steps.length === 0) {
    return { dbResult: tab.dbContext?.dbResult || null, dbResults: tab.dbContext?.dbResults || {}, captures: captureOutcomes, assertions: assertionOutcomes };
  }

  if (!tab.dbContext) {
    tab.dbContext = { dbResult: null, dbResults: {}, history: [] };
  }

  const conn = typeof resolveActiveDbConnection === 'function' ? resolveActiveDbConnection() : null;
  const scriptConsole = createScriptConsoleProxy(tab, phase === 'post' ? 'Post-DB' : 'Pre-DB');

  if (!conn) {
    const msg = 'Conexão de banco de dados não configurada ou desativada no Profile atual.';
    scriptConsole.error(msg);
    assertionOutcomes.push({
      source: `DB (${phase})`,
      operator: '=>',
      target: 'Conexão ativa no Profile',
      actual: msg,
      passed: false
    });
    return { dbResult: tab.dbContext.dbResult, dbResults: tab.dbContext.dbResults, captures: captureOutcomes, assertions: assertionOutcomes };
  }

  let envUpdated = false;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepName = String(step.name || `query_${i + 1}`).trim();
    const sql = interpolateVariables(String(step.query || '').trim());
    const params = parseDbQueryParamsList(step.params, response, parsedJson, tab.dbContext);

    const res = await IPC.invoke('pm:db:query', {
      connection: conn,
      query: sql,
      params,
      timeoutMs: Number(state.settings?.timeoutMs) || 10000
    });

    const normalizedRes = {
      ok: Boolean(res?.ok),
      rows: Array.isArray(res?.rows) ? res.rows : [],
      rowCount: typeof res?.rowCount === 'number' ? res.rowCount : 0,
      fields: Array.isArray(res?.fields) ? res.fields : [],
      command: res?.command || '',
      durationMs: res?.durationMs || 0,
      error: res?.error || null
    };

    tab.dbContext.dbResult = normalizedRes;
    tab.dbContext.dbResults[stepName] = normalizedRes;
    tab.dbContext.history.push({
      phase,
      name: stepName,
      sql,
      params,
      ...normalizedRes
    });

    if (!normalizedRes.ok) {
      scriptConsole.error(`[${stepName}] Falha SQL: ${normalizedRes.error}`);
      assertionOutcomes.push({
        source: `DB Query (${stepName})`,
        operator: '=>',
        target: sql,
        actual: normalizedRes.error || 'Erro SQL',
        passed: false
      });
      continue;
    }

    scriptConsole.log(`[${stepName}] SQL OK (${normalizedRes.rowCount} row(s), ${normalizedRes.durationMs}ms): ${sql}`);

    // Capturas da query para o Profile (formato "rows.0.id -> user_id; rowCount -> total_rows" ou "rows.0.id=user_id")
    const capturesRaw = String(step.captures || '').trim();
    if (capturesRaw) {
      const pairs = capturesRaw.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
      for (const pair of pairs) {
        const parts = pair.includes('->') ? pair.split('->') : pair.split('=');
        if (parts.length < 2) continue;
        const srcPath = parts[0].trim().replace(/^(dbResult|db)\./, '');
        const targetVarName = parts.slice(1).join('=').trim().replace(/^\{\{|\}\}$/g, '');
        if (!srcPath || !targetVarName) continue;
        const extracted = getByPath(normalizedRes, srcPath);
        if (extracted !== undefined) {
          const env = getOrInitActiveProfileForScripts();
          const strVal = typeof extracted === 'object' && extracted !== null ? JSON.stringify(extracted) : String(extracted);
          const existingVar = (env.variables || []).find((v) => v.key === targetVarName);
          if (existingVar) {
            existingVar.value = strVal;
            existingVar.enabled = true;
          } else {
            env.variables.push({ key: targetVarName, value: strVal, enabled: true, secret: false });
          }
          envUpdated = true;
          captureOutcomes.push({ source: `db.${srcPath}`, varName: targetVarName, value: strVal, ok: true });
        } else {
          captureOutcomes.push({ source: `db.${srcPath}`, varName: targetVarName, value: 'não encontrado', ok: false });
        }
      }
    }
  }

  if (envUpdated) {
    await persistStore('profiles');
    await persistStore('settings');
  }

  return {
    dbResult: tab.dbContext.dbResult,
    dbResults: tab.dbContext.dbResults,
    captures: captureOutcomes,
    assertions: assertionOutcomes
  };
}


async function evaluateAssertionsAndCaptures(tab, response) {
  let parsedJson = null;
  try {
    parsedJson = JSON.parse(response.body);
  } catch {}

  const assertionOutcomes = [];
  const captureOutcomes = [];

  // 1. Executa Queries SQL Pós-request declarativas antes de avaliar as assertions declarativas e o script pós-request
  const postDbOut = await executeDeclarativeDbSteps(tab, 'post', response, parsedJson);
  assertionOutcomes.push(...postDbOut.assertions);
  captureOutcomes.push(...postDbOut.captures);

  // 2. Executa Post-response Script (pm.test / pm.expect / pm.db.query / dbResult) se configurado
  if (tab.postResponseScript && tab.postResponseScript.trim()) {
    const scriptResults = await executePostResponseScript(tab, response, parsedJson);
    assertionOutcomes.push(...scriptResults.assertions);
    captureOutcomes.push(...scriptResults.captures);
  }

  // 3. Avalia Assertions Declarativas (suportando status, json.*, header.*, dbResult.rows.0.*, dbResult.rowCount, dbResults.<nome>.*)
  const col = typeof state === 'undefined' ? null : state.collections?.find((c) => c.id === tab.collectionId);
  const budget = col?.perfBudget;
  const declared = typeof window !== 'undefined' && window.CDO?.folderInheritance?.resolveInheritedAssertions
    ? window.CDO.folderInheritance.resolveInheritedAssertions(tab, col)
    : (tab.assertions || []);
  const withBudget = budget ? window.CDO.perfBudget.withCollectionBudget(declared, budget) : declared;
  for (const a of withBudget) {
    if (!a || a.enabled === false || !a.source) continue;
    const actual = resolveResponseSourceValue(response, parsedJson, a.source, tab.dbContext);
    if (a.origin === 'collection-budget' && actual === undefined) {
      assertionOutcomes.push({ source: a.source, operator: a.operator, target: a.target, actual: 'n/a', passed: true });
      continue;
    }
    const op = a.operator || '==';
    const expected = interpolateVariables(String(a.target ?? ''));
    let passed = false;

    if (op === 'exists') {
      passed = actual !== undefined && actual !== null;
    } else if (op === '==') {
      passed = String(actual) === expected;
    } else if (op === '!=') {
      passed = String(actual) !== expected;
    } else if (op === '<' || op === '<=' || op === '>' || op === '>=') {
      const aNum = toFiniteNumber(actual);
      const tNum = toFiniteNumber(expected);
      if (!Number.isNaN(aNum) && !Number.isNaN(tNum)) {
        if (op === '<') passed = aNum < tNum;
        else if (op === '<=') passed = aNum <= tNum;
        else if (op === '>') passed = aNum > tNum;
        else if (op === '>=') passed = aNum >= tNum;
      }
    } else if (op === 'contains') {
      passed = String(actual ?? '').toLowerCase().includes(expected.toLowerCase());
    }

    assertionOutcomes.push({
      source: a.source,
      operator: op,
      target: expected,
      actual: actual === undefined ? 'undefined' : typeof actual === 'object' ? JSON.stringify(actual) : String(actual),
      passed
    });
  }

  let envUpdated = false;
  for (const c of tab.captures || []) {
    if (!c || c.enabled === false || !c.key || !c.value) continue;
    const sourcePath = c.key.trim();
    const targetVarName = c.value.trim().replace(/^\{\{|\}\}$/g, '');
    const extracted = resolveResponseSourceValue(response, parsedJson, sourcePath, tab.dbContext);

    if (extracted !== undefined) {
      const profile = getOrInitActiveProfileForScripts();
      const strVal = typeof extracted === 'object' ? JSON.stringify(extracted) : String(extracted);
      const existingVar = profile.variables.find((v) => v.key === targetVarName);
      if (existingVar) {
        existingVar.value = strVal;
        existingVar.enabled = true;
      } else {
        profile.variables.push({ key: targetVarName, value: strVal, enabled: true, secret: /token|secret|key|pass/i.test(targetVarName) });
      }
      envUpdated = true;
      captureOutcomes.push({ source: sourcePath, varName: targetVarName, value: strVal, ok: true });
    } else {
      captureOutcomes.push({ source: sourcePath, varName: targetVarName, value: 'não encontrado', ok: false });
    }
  }

  if (envUpdated) {
    await persistStore('profiles');
    await persistStore('settings');
  }

  tab.testResults = {
    assertions: assertionOutcomes,
    captures: captureOutcomes
  };
}


function createScriptConsoleProxy(tab, phase = 'Pre-request') {
  if (!Array.isArray(tab.scriptConsoleLogs)) tab.scriptConsoleLogs = [];
  const pushLog = (level, args) => {
    const formatted = args
      .map((a) => {
        if (typeof a === 'object' && a !== null) {
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        }
        return String(a);
      })
      .join(' ');
    tab.scriptConsoleLogs.push({
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour12: false }),
      phase,
      level,
      message: formatted
    });
  };
  return {
    log: (...args) => {
      console.log(...args);
      pushLog('INFO', args);
    },
    info: (...args) => {
      console.info(...args);
      pushLog('INFO', args);
    },
    warn: (...args) => {
      console.warn(...args);
      pushLog('WARN', args);
    },
    error: (...args) => {
      console.error(...args);
      pushLog('ERROR', args);
    }
  };
}


// FUT-06: Coleta scripts herdados na ordem Collection -> Pastas (ancestrais -> folha) -> Request
function collectInheritedScripts(tab, phase) {
  const scripts = [];
  const field = phase === 'pre' ? 'preRequestScript' : 'postResponseScript';
  if (tab?.collectionId) {
    const col = state.collections.find((c) => c.id === tab.collectionId);
    if (col) {
      if (col[field] && col[field].trim()) {
        scripts.push({ label: `Collection (${col.name})`, code: col[field] });
      }
      const folderPath = String(tab.folder || '').trim();
      if (folderPath && col.folderScripts && typeof col.folderScripts === 'object') {
        const parts = folderPath.split('/').map((s) => s.trim()).filter(Boolean);
        let acc = '';
        for (const p of parts) {
          acc = acc ? `${acc}/${p}` : p;
          const fsCode = col.folderScripts[acc]?.[field];
          if (fsCode && fsCode.trim()) {
            scripts.push({ label: `Pasta (${acc})`, code: fsCode });
          }
        }
      }
    }
  }
  if (tab?.[field] && tab[field].trim()) {
    scripts.push({ label: phase === 'pre' ? 'Pre-request' : 'Post-response', code: tab[field] });
  }
  return scripts;
}

async function executePreRequestScript(tab) {
  tab.scriptConsoleLogs = [];
  tab.dbContext = { dbResult: null, dbResults: {}, history: [] };

  // 1. Executa steps SQL declarativos pré-request (Data Seeding / Data Fetching)
  const preDbOut = await executeDeclarativeDbSteps(tab, 'pre', null, null);
  tab._preDbOutcomes = preDbOut;

  const scripts = collectInheritedScripts(tab, 'pre');
  if (scripts.length === 0) return;

  for (const sc of scripts) {
    let envDirty = false;
    const env = getOrInitActiveProfileForScripts();
    const dbConnection = typeof resolveActiveDbConnection === 'function' ? resolveActiveDbConnection(env) : null;

    const result = await IPC.invoke('pm:script:run', {
      phase: 'pre',
      code: sc.code,
      envVars: (env.variables || []).map((v) => ({ key: v.key, value: v.value, enabled: v.enabled !== false })),
      request: {},
      dbConnection,
      dbResult: tab.dbContext?.dbResult || null,
      dbResults: tab.dbContext?.dbResults || {},
      timeoutMs: 5000
    });

    const scriptConsole = createScriptConsoleProxy(tab, sc.label);
    if (!result || result.ok === false) {
      scriptConsole.error(`Erro no Script (${sc.label}): ${(result && result.error) || 'falha no sandbox'}`);
    }
    for (const log of result?.logs || []) {
      if (log.level === 'WARN') scriptConsole.warn(log.message);
      else if (log.level === 'ERROR') scriptConsole.error(log.message);
      else scriptConsole.log(log.message);
    }
    for (const q of result?.dbQueries || []) {
      tab.dbContext.dbResult = { ok: q.ok, rows: q.rowsPreview || [], rowCount: q.rowCount || 0, durationMs: q.durationMs || 0, error: q.error || null };
      tab.dbContext.history.push(q);
    }

    for (const h of result?.headersAdded || []) {
      tab.headers.push({ key: String(h.key), value: String(h.value ?? ''), enabled: true });
    }
    for (const set of result?.envSets || []) {
      const strVal = String(set.value ?? '');
      const found = (env.variables || []).find((v) => v.key === set.key);
      if (found) {
        found.value = strVal;
        found.enabled = true;
      } else {
        env.variables.push({ key: String(set.key), value: strVal, enabled: true, secret: false });
      }
      envDirty = true;
    }

    if (envDirty) {
      await persistStore('profiles');
      await persistStore('settings');
    }
  }
}


async function executePostResponseScript(tab, response, parsedJson) {
  const scripts = collectInheritedScripts(tab, 'post');
  const assertions = [];
  const captures = [];
  if (scripts.length === 0) return { assertions, captures };

  for (const sc of scripts) {
    let envDirty = false;
    const env = getOrInitActiveProfileForScripts();
    const dbConnection = typeof resolveActiveDbConnection === 'function' ? resolveActiveDbConnection(env) : null;

    const result = await IPC.invoke('pm:script:run', {
      phase: 'post',
      code: sc.code,
      envVars: (env.variables || []).map((v) => ({ key: v.key, value: v.value, enabled: v.enabled !== false })),
      request: {},
      response: {
        status: response.status,
        statusText: response.statusText,
        timeMs: response.timeMs,
        headers: response.headers || {},
        body: response.body || '',
        parsedJson: parsedJson ?? null
      },
      dbConnection,
      dbResult: tab.dbContext?.dbResult || null,
      dbResults: tab.dbContext?.dbResults || {},
      timeoutMs: 5000
    });

    const scriptConsole = createScriptConsoleProxy(tab, sc.label);
    if (!result || result.ok === false) {
      scriptConsole.error(`Erro no Script (${sc.label}): ${(result && result.error) || 'falha no sandbox'}`);
      assertions.push({
        source: `Script Error (${sc.label})`,
        operator: '=>',
        target: 'Execução do Script JS',
        actual: (result && result.error) || 'falha no sandbox',
        passed: false
      });
    }
    for (const log of result?.logs || []) {
      if (log.level === 'WARN') scriptConsole.warn(log.message);
      else if (log.level === 'ERROR') scriptConsole.error(log.message);
      else scriptConsole.log(log.message);
    }
    for (const q of result?.dbQueries || []) {
      if (!tab.dbContext) tab.dbContext = { dbResult: null, dbResults: {}, history: [] };
      tab.dbContext.dbResult = { ok: q.ok, rows: q.rowsPreview || [], rowCount: q.rowCount || 0, durationMs: q.durationMs || 0, error: q.error || null };
      tab.dbContext.history.push(q);
    }

    for (const set of result?.envSets || []) {
      const strVal = String(set.value ?? '');
      const found = (env.variables || []).find((v) => v.key === set.key);
      if (found) {
        found.value = strVal;
        found.enabled = true;
      } else {
        env.variables.push({ key: String(set.key), value: strVal, enabled: true, secret: /token|secret|key|pass/i.test(set.key) });
      }
      envDirty = true;
      captures.push({ source: 'pm.environment.set', varName: String(set.key), value: strVal, ok: true });
    }

    for (const t of result?.tests || []) {
      assertions.push({
        source: 'pm.test',
        operator: '=>',
        target: t.name,
        actual: t.passed ? 'OK' : t.actual,
        passed: !!t.passed
      });
    }

    if (envDirty) {
      await persistStore('profiles');
      await persistStore('settings');
    }
  }

  return { assertions, captures };
}


function buildExecutableRequestForProfile(tab, profile) {
  const activeCol = tab?.collectionId ? state.collections?.find((c) => c.id === tab.collectionId) : null;
  const rawHeaders = window.CDO?.folderInheritance?.resolveInheritedHeaders
    ? window.CDO.folderInheritance.resolveInheritedHeaders(tab, activeCol)
    : (tab.headers || []);
  const interp = (s) => interpolateVariables(String(s ?? ''), { tab, profile });
  let resolvedUrl = interp(tab.url || '');
  if (window.CDO?.pathVars?.applyPathVars && Array.isArray(tab.pathVars) && tab.pathVars.length > 0) {
    resolvedUrl = window.CDO.pathVars.applyPathVars(resolvedUrl, tab.pathVars, interp);
  }
  const resolvedHeaders = rawHeaders.map((h) => ({
    key: interp(h.key || ''),
    value: interp(h.value || ''),
    enabled: h.enabled !== false
  }));
  const effectiveAuth = resolveEffectiveTabAuth(tab);
  const resolvedAuth = {
    type: effectiveAuth?.type || 'none',
    token: interp(effectiveAuth?.token || ''),
    username: interp(effectiveAuth?.username || ''),
    password: interp(effectiveAuth?.password || ''),
    keyName: interp(effectiveAuth?.keyName || ''),
    keyValue: interp(effectiveAuth?.keyValue || ''),
    addTo: effectiveAuth?.addTo || 'header'
  };
  const resolvedBody = {
    mode: tab.body?.mode || 'none',
    raw: interp(tab.body?.raw || ''),
    urlencoded: (tab.body?.urlencoded || []).map((u) => ({ key: interp(u.key || ''), value: interp(u.value || ''), enabled: u.enabled !== false })),
    formdata: (tab.body?.formdata || []).map((f) => ({ ...f, key: interp(f.key || ''), value: interp(f.value || '') }))
  };
  return {
    method: tab.method || 'GET',
    url: resolvedUrl,
    headers: resolvedHeaders,
    auth: resolvedAuth,
    body: resolvedBody,
    followRedirects: tab.followRedirects !== false,
    maxRedirects: Number.isFinite(Number(tab.maxRedirects)) ? Number(tab.maxRedirects) : 10,
    timeoutMs: Number(state.settings?.timeoutMs) || 30000
  };
}

/* Execução de uma Requisição (usada tanto pelo botão Send quanto pelo Collection Runner) */
async function executeTabRequestObject(tab) {
  // Restaura o contexto (persona por execução) mesmo se a execução falhar.
  const prevExecContext = state.activeExecContext;
  try {
    return await runTabRequestInContext(tab);
  } finally {
    state.activeExecContext = prevExecContext;
  }
}

async function runTabRequestInContext(tab) {
  const latestStore = await IPC.invoke('pm:storage:loadAll');
  if (latestStore.profiles) state.profiles = latestStore.profiles;
  if (latestStore.cookies) state.cookies = latestStore.cookies;
  if (latestStore.sessions?.responseCache) {
    state.sessions.responseCache = {
      ...latestStore.sessions.responseCache,
      ...(state.sessions.responseCache || {})
    };
  }

  // 1. Executa Pre-request Script (pm.*) antes de interpolar variáveis
  await executePreRequestScript(tab);

  state.activeExecContext = {
    personaScope: window.CDO?.personaBr?.createPersonaScope ? window.CDO.personaBr.createPersonaScope(state.activeSeedRng || Math.random) : null
  };
  const activeCol = tab.collectionId ? state.collections?.find((c) => c.id === tab.collectionId) : null;
  const rawHeaders = window.CDO?.folderInheritance?.resolveInheritedHeaders
    ? window.CDO.folderInheritance.resolveInheritedHeaders(tab, activeCol)
    : (tab.headers || []);
  let resolvedUrl = interpolateVariables(tab.url || '');
  if (window.CDO?.pathVars?.applyPathVars && Array.isArray(tab.pathVars) && tab.pathVars.length > 0) {
    resolvedUrl = window.CDO.pathVars.applyPathVars(resolvedUrl, tab.pathVars, interpolateVariables);
  }
  const resolvedHeaders = rawHeaders.map((h) => ({
    key: interpolateVariables(h.key || ''),
    value: interpolateVariables(h.value || ''),
    enabled: h.enabled !== false
  }));
  const effectiveAuth = resolveEffectiveTabAuth(tab);
  const resolvedAuth = {
    type: effectiveAuth?.type || 'none',
    inheritedFromCollection: effectiveAuth?.inheritedFromCollection || undefined,
    token: interpolateVariables(effectiveAuth?.token || ''),
    username: interpolateVariables(effectiveAuth?.username || ''),
    password: interpolateVariables(effectiveAuth?.password || ''),
    keyName: interpolateVariables(effectiveAuth?.keyName || ''),
    keyValue: interpolateVariables(effectiveAuth?.keyValue || ''),
    addTo: effectiveAuth?.addTo || 'header',
    autoRefresh: effectiveAuth?.autoRefresh === true,
    grantType: effectiveAuth?.grantType || 'client_credentials',
    tokenUrl: interpolateVariables(effectiveAuth?.tokenUrl || ''),
    clientId: interpolateVariables(effectiveAuth?.clientId || ''),
    clientSecret: interpolateVariables(effectiveAuth?.clientSecret || ''),
    authorizationUrl: interpolateVariables(effectiveAuth?.authorizationUrl || ''),
    scopes: interpolateVariables(effectiveAuth?.scopes || ''),
    redirectPort: effectiveAuth?.redirectPort || '',
    accessKey: interpolateVariables(effectiveAuth?.accessKey || ''),
    secretKey: interpolateVariables(effectiveAuth?.secretKey || ''),
    region: effectiveAuth?.region || 'us-east-1',
    service: effectiveAuth?.service || 'execute-api',
    sessionToken: interpolateVariables(effectiveAuth?.sessionToken || '')
  };

  let effectiveBodyMode = tab.body?.mode || 'none';
  let effectiveRaw = interpolateVariables(tab.body?.raw || '');
  if (effectiveBodyMode === 'graphql') {
    const gqlQuery = interpolateVariables(tab.body?.graphqlQuery || '');
    const gqlVarsRaw = interpolateVariables(tab.body?.graphqlVars || '{}');
    let parsedVars = {};
    try {
      parsedVars = JSON.parse(gqlVarsRaw);
    } catch {
      parsedVars = gqlVarsRaw;
    }
    effectiveBodyMode = 'json';
    effectiveRaw = JSON.stringify({ query: gqlQuery, variables: parsedVars }, null, 2);
  }

  const resolvedBody = {
    mode: effectiveBodyMode,
    raw: effectiveRaw,
    urlencoded: (tab.body?.urlencoded || []).map((u) => ({
      key: interpolateVariables(u.key || ''),
      value: interpolateVariables(u.value || ''),
      enabled: u.enabled !== false
    })),
    formdata: (tab.body?.formdata || []).map((f) => ({
      ...f,
      key: interpolateVariables(f.key || ''),
      value: interpolateVariables(f.value || '')
    }))
  };

  const netSettings = ensureNetworkSettings();
  const activeProfileObj = typeof getActiveProfile === 'function' ? getActiveProfile() : null;
  const effectiveMtls = activeProfileObj?.mtls?.enabled ? activeProfileObj.mtls : netSettings.mtls;
  const resolvedNetwork = {
    ignoreCertErrors: Boolean(netSettings.ignoreCertErrors),
    hostOverrides: Array.isArray(activeProfileObj?.hostOverrides) ? activeProfileObj.hostOverrides : [],
    proxy: {
      enabled: Boolean(netSettings.proxy?.enabled),
      protocol: netSettings.proxy?.protocol || 'http',
      host: interpolateVariables(netSettings.proxy?.host || ''),
      port: interpolateVariables(String(netSettings.proxy?.port || '8080')),
      username: interpolateVariables(netSettings.proxy?.username || ''),
      password: interpolateVariables(netSettings.proxy?.password || ''),
      bypass: interpolateVariables(netSettings.proxy?.bypass || 'localhost, 127.0.0.1, ::1')
    },
    mtls: {
      enabled: Boolean(effectiveMtls?.enabled),
      fileName: effectiveMtls?.fileName || '',
      certBase64: effectiveMtls?.certBase64 || '',
      caPem: effectiveMtls?.caPem || '',
      caPemPath: effectiveMtls?.caPemPath || '',
      clientCertPath: effectiveMtls?.clientCertPath || '',
      clientKeyPath: effectiveMtls?.clientKeyPath || '',
      pfxPath: effectiveMtls?.pfxPath || '',
      passphrase: interpolateVariables(effectiveMtls?.passphrase || '')
    }
  };

  tab.lastSentInspector = {
    timestamp: new Date().toISOString(),
    method: tab.method,
    resolvedUrl,
    network: {
      ignoreCertErrors: resolvedNetwork.ignoreCertErrors,
      proxy: resolvedNetwork.proxy.enabled && resolvedNetwork.proxy.host
        ? `${resolvedNetwork.proxy.protocol}://${resolvedNetwork.proxy.host}:${resolvedNetwork.proxy.port}`
        : 'direct'
    },
    resolvedHeaders: resolvedHeaders.filter((h) => h.enabled !== false && h.key),
    resolvedAuth: resolvedAuth.type !== 'none' ? resolvedAuth : undefined,
    resolvedBody: effectiveBodyMode !== 'none' ? resolvedBody : undefined
  };

  // U-11: variáveis {{...}} não resolvidas — avisa (ou bloqueia se configurado). Só na aba ativa da UI.
  const isActiveUiTab = tab === getActiveTab();
  const unresolved = isActiveUiTab && window.CDO?.varResolution?.findUnresolved
    ? window.CDO.varResolution.findUnresolved(tab, (k) => { try { return isVariableDefined(k); } catch { return false; } })
    : [];
  if (unresolved.length > 0) {
    const keys = [...new Set(unresolved.map((u) => u.key))];
    const msg = `Variáveis não resolvidas: ${keys.join(', ')}`;
    if (state.settings?.blockUnresolvedVars) {
      const statusMsg = document.getElementById('statusMessage');
      if (statusMsg) statusMsg.textContent = `Envio bloqueado — ${msg}`;
      window.CDO?.toast?.show?.({ message: msg, type: 'warning', action: { label: 'Revisar', run: () => document.getElementById('reqUrl')?.focus() } });
      tab.loading = false;
      renderAll();
      // Nada foi enviado: devolve uma resposta de erro sem gravar em tab.response,
      // porque Runner, A/B e GraphQL leem os campos do retorno.
      return { ok: false, blocked: true, status: 0, statusText: 'Envio bloqueado', headers: {}, body: '', timeMs: 0, sizeBytes: 0, error: { code: 'UNRESOLVED_VARS', message: msg } };
    }
    window.CDO?.toast?.show?.({
      message: `${msg} — serão enviadas literalmente`,
      type: 'warning',
      durationMs: 8000,
      action: { label: 'Revisar', run: () => document.getElementById('reqUrl')?.focus() }
    });
  }

  const requestSpec = {
    method: tab.method,
    url: resolvedUrl,
    headers: resolvedHeaders,
    auth: resolvedAuth,
    body: resolvedBody,
    followRedirects: tab.followRedirects !== false,
    maxRedirects: Number.isFinite(Number(tab.maxRedirects)) ? Number(tab.maxRedirects) : 10,
    timeoutMs: Number(state.settings.timeoutMs) || 30000,
    network: resolvedNetwork
  };
  emitAppHook('request:beforeSend', { tab, spec: requestSpec });
  const activeProf = getActiveProfile();
  if (activeProf?.sshTunnel?.enabled === true) {
    await IPC.invoke('pm:ssh:connect', { profile: activeProf }).catch(() => null);
  }
  let sqlTimeTravelBefore = null;
  if (tab.sqlTimeTravel?.enabled && tab.sqlTimeTravel.table && activeProf?.database?.enabled && window.CDO?.sqlTimeTravel) {
    try {
      const tt = tab.sqlTimeTravel;
      const client = String(activeProf.database.client || activeProf.database.type || 'postgres').toLowerCase();
      const sql = window.CDO.sqlTimeTravel.buildSnapshotSelectSql(client, tt.table, tt.whereSql || '', 51);
      const params = Array.isArray(tt.whereParams) ? tt.whereParams.map((p) => interpolateVariables(String(p))) : [];
      const snapRes = await IPC.invoke('pm:db:query', { connection: activeProf.database, query: sql, params });
      if (snapRes?.ok) {
        window.CDO.sqlTimeTravel.validateSnapshotLimit(snapRes.rows || []);
        sqlTimeTravelBefore = snapRes.rows || [];
      }
    } catch (ttErr) {
      window.CDO?.toast?.show?.({ message: ttErr.message || String(ttErr), type: 'warning' });
    }
  }
  let response;
  if (state.settings?.offlineReplayMode === true && !tab._skipOfflineReplay && window.CDO?.offlineReplay) {
    const col = tab.collectionId ? state.collections.find((c) => c.id === tab.collectionId) : null;
    const item = col && tab.collectionItemId && Array.isArray(col.items)
      ? col.items.find((it) => it.id === tab.collectionItemId)
      : null;
    const matched = window.CDO.offlineReplay.matchOfflineResponse(item);
    response = matched || {
      ok: false,
      status: 503,
      statusText: 'Sem Snapshot Offline',
      headers: {},
      body: '',
      timeMs: 0,
      sizeBytes: 0,
      error: {
        code: 'OFFLINE_SNAPSHOT_MISSING',
        message: 'Nenhum snapshot offline gravado para esta requisição.'
      }
    };
  } else if (tab.protocol === 'grpc') {
    response = await window.CDO.grpcUi.send(tab, resolvedNetwork);
  } else {
    response = await IPC.invoke('pm:runtime:request', requestSpec);
  }

  if (
    response &&
    response.ok === false &&
    response.error &&
    response.error.code === 'VAULT_LOCKED' &&
    typeof window.CDO?.vault?.requestUnlock === 'function'
  ) {
    const unlocked = await window.CDO.vault.requestUnlock().catch(() => false);
    if (unlocked) {
      response = await IPC.invoke('pm:runtime:request', requestSpec);
    }
  }

  tab.response = response;

  if (response.ok) {
    if (!state.sessions.responseCache) state.sessions.responseCache = {};
    const reqKey = (tab.name || tab.url || tab.id).trim();
    const cacheEntry = {
      name: reqKey,
      method: tab.method,
      url: tab.url,
      timestamp: new Date().toISOString(),
      response
    };
    state.sessions.responseCache[reqKey] = cacheEntry;
    state.sessions.responseCache.__last = cacheEntry;

    // Limita o cache usado para request chaining (@Req) — evita crescimento ilimitado em disco/memória
    const cacheKeys = Object.keys(state.sessions.responseCache).filter((k) => k !== '__last');
    if (cacheKeys.length > 100) {
      const pruned = {};
      for (const k of cacheKeys.slice(-100)) pruned[k] = state.sessions.responseCache[k];
      pruned.__last = cacheEntry;
      state.sessions.responseCache = pruned;
    }

    if (Array.isArray(response.cookies) && response.cookies.length > 0) {
      const fresh = await IPC.invoke('pm:storage:loadAll');
      if (fresh.cookies) state.cookies = fresh.cookies;
    }

    await evaluateAssertionsAndCaptures(tab, response);
    if (tab._preDbOutcomes) {
      tab.testResults.assertions.unshift(...(tab._preDbOutcomes.assertions || []));
      tab.testResults.captures.unshift(...(tab._preDbOutcomes.captures || []));
    }

    if (sqlTimeTravelBefore !== null && tab.sqlTimeTravel?.enabled && window.CDO?.sqlTimeTravel) {
      const prof = getActiveProfile();
      const tt = tab.sqlTimeTravel;
      const client = String(prof?.database?.client || prof?.database?.type || 'postgres').toLowerCase();
      try {
        const afterSql = window.CDO.sqlTimeTravel.buildSnapshotSelectSql(client, tt.table, tt.whereSql || '', 51);
        const afterParams = Array.isArray(tt.whereParams) ? tt.whereParams.map((p) => interpolateVariables(String(p))) : [];
        const afterRes = await IPC.invoke('pm:db:query', { connection: prof.database, query: afterSql, params: afterParams });
        const afterRows = afterRes?.ok ? (afterRes.rows || []) : [];
        tab.sqlTimeTravelSnapshot = {
          table: tt.table,
          pkColumn: tt.pkColumn || 'id',
          beforeRows: sqlTimeTravelBefore,
          afterRows,
          client
        };
        if (tt.autoRollbackAfterTest && !prof?.isProduction) {
          const stmts = window.CDO.sqlTimeTravel.buildRestoreStatements(client, tt.table, tt.pkColumn || 'id', sqlTimeTravelBefore, afterRows);
          for (const st of stmts) {
            await IPC.invoke('pm:db:query', { connection: prof.database, query: st.sql, params: st.params });
          }
          tab.sqlTimeTravelSnapshot = null;
        }
        window.CDO?.sqlTimeTravelUi?.renderRollbackButton?.(tab);
      } catch {
        // ignore snapshot post errors
      }
    }
  }

  // Registra no Histórico Individual desta Requisição
  if (!Array.isArray(tab.history)) tab.history = [];
  tab.history.unshift({
    id: uid('hist'),
    timestamp: new Date().toISOString(),
    name: tab.name || tab.url,
    method: tab.protocol === 'grpc' ? 'GRPC' : tab.method,
    url: tab.url,
    ...(tab.protocol === 'grpc' ? { protocol: 'grpc', grpc: structuredClone(tab.grpc || {}) } : {}),
    resolvedUrl,
    status: response.status,
    statusText: response.statusText || '',
    timeMs: response.timeMs || 0,
    sizeBytes: response.sizeBytes || 0,
    params: structuredClone(tab.params || []),
    headers: structuredClone(tab.headers || []),
    auth: structuredClone(tab.auth || {}),
    body: structuredClone(tab.body || {}),
    response: structuredClone(response),
    testResults: tab.testResults ? structuredClone(tab.testResults) : null,
    requestSent: tab.lastSentInspector ? structuredClone(tab.lastSentInspector) : null
  });
  if (tab.history.length > 30) tab.history.length = 30;

  await syncTabBackToCollectionItem(tab);
  await saveSessionState();
  emitAppHook('request:completed', { tab, response });

  return response;
}


async function sendActiveRequest() {
  const tab = getActiveTab();
  if (!tab || tab.loading) return;

  const method = (tab.method || 'GET').toUpperCase();
  const env = getActiveProfile();
  if (isActiveProfileProduction(env)) {
    const meta = getProfileMeta(env);
    const ctxName = meta.label || env.name || 'Profile';
    let resolvedUrl = interpolateVariables(tab.url || '');
  if (window.CDO?.pathVars?.applyPathVars && Array.isArray(tab.pathVars) && tab.pathVars.length > 0) {
    resolvedUrl = window.CDO.pathVars.applyPathVars(resolvedUrl, tab.pathVars, interpolateVariables);
  }
    const msg = `PRODUÇÃO ATIVA em ${ctxName}\n\nDeseja realmente enviar ${method} para:\n${resolvedUrl} ?`;
    const confirmed = window.CDO?.dialog?.confirm
      ? await window.CDO.dialog.confirm({ title: 'Enviar em Produção', message: msg, confirmLabel: 'Enviar em PROD', danger: true })
      : window.confirm(msg);
    if (!confirmed) {
      document.getElementById('statusMessage').textContent = `Envio de ${method} cancelado — ambiente de Produção.`;
      return;
    }
  } else if (isActiveProfileConfirmDestructive(env) && ['DELETE', 'PUT', 'PATCH', 'POST'].includes(method)) {
    const meta = getProfileMeta(env);
    const ctxName = meta.label || env.name || 'Profile';
    let resolvedUrl = interpolateVariables(tab.url || '');
  if (window.CDO?.pathVars?.applyPathVars && Array.isArray(tab.pathVars) && tab.pathVars.length > 0) {
    resolvedUrl = window.CDO.pathVars.applyPathVars(resolvedUrl, tab.pathVars, interpolateVariables);
  }
    const msg = `Trava Anti-Acidente Ativa em ${ctxName}\n\nDeseja realmente enviar a requisição ${method} para:\n${resolvedUrl} ?`;
    const confirmed = window.CDO?.dialog?.confirm
      ? await window.CDO.dialog.confirm({ title: 'Trava Anti-Acidente', message: msg, confirmLabel: 'Enviar', danger: true })
      : window.confirm(msg);
    if (!confirmed) {
      document.getElementById('statusMessage').textContent = `Envio de ${method} cancelado pela trava de segurança do Profile.`;
      return;
    }
  }

  tab.loading = true;
  renderActiveRequest();

  const statusMsg = document.getElementById('statusMessage');
  statusMsg.textContent = `Enviando ${tab.method} ${interpolateVariables(tab.url || '')}...`;

  const response = await executeTabRequestObject(tab);
  tab.loading = false;
  if (response.blocked) return; // a barra de status já diz o motivo

  statusMsg.textContent = response.ok
    ? `Concluído: ${response.status} ${response.statusText} (${response.timeMs} ms) — Salvo no histórico individual da requisição`
    : `${response.error?.code === 'GRPC_STREAM' ? '' : 'Erro: '}${(response.error && (response.error.message || response.error)) || response.statusText}`;

  renderAll();
}

(function (root) {
  const api = {
    getByPath,
    resolveResponseSourceValue,
    resolveDbQueryParameterValue,
    parseDbQueryParamsList,
    executeDeclarativeDbSteps,
    evaluateAssertionsAndCaptures,
    createScriptConsoleProxy,
    executePreRequestScript,
    executePostResponseScript,
    executeTabRequestObject,
    sendActiveRequest
  };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.core = root.CDO.core || {};
    root.CDO.core.executor = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

