'use strict';

const { runUserScript, runUserScriptAsync } = require('../script-sandbox');
const { loadAllStores } = require('./storage');
const { handleJwtSign, handleJwtVerify } = require('./jwt');
const { handleRaceRun } = require('./race');
const { handleFuzzerStart, handleFuzzerStop } = require('./fuzzer');
const { handleSshConnect, handleSshDisconnect, handleSshStatus, handleSshTest, handleSshAwsLogin } = require('./ssh');
const { handleGrpc, CHANNELS: GRPC_CHANNELS } = require('./grpc');
const { handleEvalGeneratorJs } = require('./scripts');

/**
 * Dispatch dos canais IPC suportados no modo web (server-fallback.js).
 * Recebe o contexto de main/bootstrap.js. Canais não suportados retornam null
 * para o caller responder UNSUPPORTED_IN_WEB_MODE.
 */
async function dispatchWebIpc(ctx, channel, payload) {
  const { storage, httpEngine, vault, dbEngine, oauthTokenManager, gitSync } = ctx;

  if (channel === 'pm:storage:loadAll') {
    return loadAllStores(storage, ctx.dataDir);
  }
  if (channel === 'pm:storage:save') {
    return { ok: storage.writeStore(payload.key, payload.data) };
  }
  if (channel === 'pm:runtime:request') {
    return await httpEngine.executeHttpRequest(payload);
  }
  if (channel === 'pm:script:run') {
    const dbConnection = payload?.dbConnection && typeof payload.dbConnection === 'object' ? payload.dbConnection : null;
    const dbExecutor = dbEngine && dbConnection && dbConnection.enabled !== false
      ? async (sql, params) => dbEngine.executeQuery({ connection: dbConnection, query: sql, params, timeoutMs: payload?.timeoutMs || 10000 })
      : null;
    if (dbExecutor || (typeof payload?.code === 'string' && (/\bawait\b/.test(payload.code) || /\bpm\.db\.query\b/.test(payload.code)))) {
      return await runUserScriptAsync({ ...(payload || {}), dbExecutor });
    }
    return runUserScript(payload || {});
  }
  if (channel === 'pm:db:query') {
    return await dbEngine.executeQuery(payload || {});
  }
  if (channel === 'pm:db:testConnection') {
    return await dbEngine.testConnection(payload || {});
  }
  if (channel === 'pm:vault:unlock') {
    return vault.unlock(payload?.password);
  }
  if (channel === 'pm:vault:lock') {
    return vault.lock();
  }
  if (channel === 'pm:vault:status') {
    return vault.status();
  }
  if (channel === 'pm:vault:set') {
    return vault.setSecret(payload?.key, payload?.value);
  }
  if (channel === 'pm:vault:get') {
    return vault.getSecret(payload?.key);
  }
  if (channel === 'pm:vault:delete') {
    return vault.deleteSecret(payload?.key);
  }
  if (channel === 'pm:vault:list') {
    return vault.listKeys();
  }
  if (channel === 'pm:oauth:token:fetch') {
    if (!oauthTokenManager) return { ok: false, error: { code: 'UNSUPPORTED', message: 'Token Manager indisponível' } };
    const res = await oauthTokenManager.getToken(payload || {});
    if (!res || res.ok !== true) {
      return { ok: false, error: res?.error || { code: 'OAUTH_TOKEN_ERROR', message: 'Falha ao obter token' } };
    }
    return { ok: true, accessToken: res.accessToken, expiresAt: res.expiresAt, tokenType: res.tokenType };
  }
  if (channel === 'pm:oauth:token:status') {
    if (!oauthTokenManager) return { ok: true, cached: false, expiresAt: null, hasRefreshToken: false };
    return oauthTokenManager.status(payload || {});
  }
  if (channel === 'pm:oauth:token:clear') {
    if (!oauthTokenManager) return { ok: false, error: 'Token Manager indisponível' };
    const key = payload?.cacheKey || (payload && typeof payload === 'object' ? oauthTokenManager.cacheKeyFor(payload) : null);
    return oauthTokenManager.clear(key || undefined);
  }
  if (channel.startsWith('pm:git:') && gitSync) {
    const p = payload || {};
    const repoId = p.repoId || p.id;
    switch (channel) {
      case 'pm:git:detect': return gitSync.detect();
      case 'pm:git:testConnection': return gitSync.testConnection(p);
      case 'pm:git:connect': return gitSync.connect(p);
      case 'pm:git:list': return { ok: true, repos: gitSync.listRepos() };
      case 'pm:git:status': return gitSync.status(repoId);
      case 'pm:git:pull': return gitSync.pull(repoId);
      case 'pm:git:push': return gitSync.push(repoId);
      case 'pm:git:sync': return gitSync.sync(repoId, { commitMessage: p.commitMessage });
      case 'pm:git:resolveConflict': return gitSync.resolveConflict(repoId, { strategy: p.strategy });
      case 'pm:git:disconnect': return gitSync.disconnect(repoId, { deleteLocalClone: Boolean(p.deleteLocalClone) });
      case 'pm:git:setCredentials': return gitSync.setCredentials(repoId, { username: p.username, password: p.password });
      case 'pm:git:clearCredentials': return gitSync.clearCredentials(repoId);
    }
  }
  if (channel === 'pm:backup:export') {
    const { exportBackup } = require('../services/backup');
    return { ok: true, backup: exportBackup({ storage, dataDir: ctx.dataDir }) };
  }
  if (channel === 'pm:backup:preview') {
    const { parseAndPreviewBackup } = require('../services/backup');
    try { return parseAndPreviewBackup(payload?.raw); } catch (err) { return { ok: false, error: { code: 'BACKUP_INVALID', message: err.message } }; }
  }
  if (channel === 'pm:backup:restore') {
    const { restoreBackup } = require('../services/backup');
    try { return restoreBackup({ storage, dataDir: ctx.dataDir, vault, rawInput: payload?.raw, mode: payload?.mode, restoreVault: payload?.restoreVault }); } catch (err) { return { ok: false, error: { code: 'BACKUP_RESTORE_FAILED', message: err.message } }; }
  }
  if (channel === 'pm:jwt:sign') {
    return await handleJwtSign(payload, vault);
  }
  if (channel === 'pm:jwt:verify') {
    return await handleJwtVerify(payload, vault);
  }
  if (channel === 'pm:race:run') {
    return await handleRaceRun(payload, vault);
  }
  if (channel === 'pm:db:introspectTables') {
    return await ctx.dbEngine.introspectSchema(payload || {});
  }
  if (channel === 'pm:fuzzer:start') {
    return await handleFuzzerStart(payload, ctx.securityFuzzer);
  }
  if (channel === 'pm:fuzzer:stop') {
    return await handleFuzzerStop(payload, ctx.securityFuzzer);
  }
  if (channel === 'pm:ssh:connect') {
    return await handleSshConnect(ctx.sshTunnel, payload);
  }
  if (channel === 'pm:ssh:disconnect') {
    return await handleSshDisconnect(ctx.sshTunnel, payload);
  }
  if (channel === 'pm:ssh:status') {
    return await handleSshStatus(ctx.sshTunnel, payload);
  }
  if (channel === 'pm:ssh:test') {
    return await handleSshTest(ctx.sshTunnel, payload);
  }
  if (channel === 'pm:ssh:awsLogin') {
    return await handleSshAwsLogin(ctx.sshTunnel, payload);
  }

  if (GRPC_CHANNELS.includes(channel)) {
    return await handleGrpc(channel, ctx.grpcClient, payload);
  }
  if (channel === 'pm:envfile:pick') {
    return { ok: false, canceled: true, paths: [], error: { code: 'UNSUPPORTED_IN_WEB_MODE', message: 'Seletor nativo indisponível no modo web.' } };
  }
  if (channel === 'pm:envfile:read') {
    return ctx.envWatcher.readFiles(payload?.paths || []);
  }
  if (channel === 'pm:envfile:watch') {
    return ctx.envWatcher.watchProfile(payload?.profileId, payload?.paths || []);
  }
  if (channel === 'pm:generators:evalJs') {
    return handleEvalGeneratorJs(payload);
  }
  if (channel === 'pm:datagen:exportFile') {
    try { return await ctx.bulkDataFactory.exportToFile(payload || {}); } catch (err) { return { ok: false, error: { code: err.code || 'DATAGEN_ERROR', message: err.message } }; }
  }
  if (channel === 'pm:datagen:seedTable') {
    try { return await ctx.bulkDataFactory.seedTable(payload || {}); } catch (err) { return { ok: false, error: { code: err.code || 'SEED_ERROR', message: err.message } }; }
  }
  if (channel === 'pm:datagen:cancel') {
    return ctx.bulkDataFactory.cancel(payload?.jobId);
  }
  if (channel === 'pm:ws:connect') return ctx.realtimeClient.connectWs(payload || {});
  if (channel === 'pm:ws:send') return ctx.realtimeClient.sendWs(payload?.id, payload?.message);
  if (channel === 'pm:ws:close') return ctx.realtimeClient.closeWs(payload?.id);
  if (channel === 'pm:sse:connect') return ctx.realtimeClient.connectSse(payload || {});
  if (channel === 'pm:sse:close') return ctx.realtimeClient.closeSse(payload?.id);

  return null;
}

module.exports = { dispatchWebIpc };
