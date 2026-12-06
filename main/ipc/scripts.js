'use strict';

const vm = require('node:vm');
const { runUserScript, runUserScriptAsync } = require('../script-sandbox');
const { createSeededRng } = require('../../renderer/lib/prng');

function handleEvalGeneratorJs(payload = {}) {
  const code = String(payload?.code || '').trim();
  if (!code) return { ok: false, error: 'Código do gerador vazio.' };
  const count = Math.max(1, Math.min(25, Number(payload?.count) || 1));
  const rng = payload?.seed !== undefined && payload?.seed !== null && payload?.seed !== ''
    ? createSeededRng(payload.seed)
    : Math.random;
  const args = Array.isArray(payload?.args) ? payload.args : [];
  const ctxObj = payload?.ctx && typeof payload.ctx === 'object' ? payload.ctx : {};

  try {
    const sandbox = {
      Math,
      Date,
      JSON,
      String,
      Number,
      Boolean,
      Array,
      Object,
      RegExp,
      __rng: rng,
      __args: args,
      __ctx: ctxObj
    };
    const context = vm.createContext(sandbox);
    vm.runInContext(`"use strict"; const __fn = (${code}); if (typeof __fn !== 'function') throw new Error('O código deve exportar uma função (rng, args, ctx) => valor.');`, context, { timeout: 250 });
    const samples = [];
    for (let i = 0; i < count; i++) {
      const val = vm.runInContext(`__fn(__rng, __args, __ctx);`, context, { timeout: 250 });
      samples.push(val === undefined || val === null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val));
    }
    return { ok: true, value: samples[0], samples };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function register({ ipcMain, dbEngine }) {
  ipcMain.handle('pm:script:run', async (_event, payload = {}) => {
    const dbConnection = payload?.dbConnection && typeof payload.dbConnection === 'object' ? payload.dbConnection : null;
    const dbExecutor = dbEngine && dbConnection && dbConnection.enabled !== false
      ? async (sql, params) => dbEngine.executeQuery({ connection: dbConnection, query: sql, params, timeoutMs: payload?.timeoutMs || 10000 })
      : null;

    if (dbExecutor || (typeof payload?.code === 'string' && (/\bawait\b/.test(payload.code) || /\bpm\.db\.query\b/.test(payload.code)))) {
      return await runUserScriptAsync({ ...payload, dbExecutor });
    }
    return runUserScript(payload);
  });

  ipcMain.handle('pm:generators:evalJs', async (_event, payload = {}) => {
    return handleEvalGeneratorJs(payload);
  });
}

register.handleEvalGeneratorJs = handleEvalGeneratorJs;
module.exports = register;
