'use strict';

async function handleFuzzerStart(payload, securityFuzzer) {
  if (!securityFuzzer || typeof securityFuzzer.start !== 'function') {
    return {
      ok: false,
      error: {
        code: 'FUZZER_UNAVAILABLE',
        message: 'Serviço Security Fuzzer indisponível.'
      }
    };
  }
  return securityFuzzer.start(payload);
}

async function handleFuzzerStop(payload, securityFuzzer) {
  if (!securityFuzzer || typeof securityFuzzer.stop !== 'function') {
    return { ok: false };
  }
  return { ok: Boolean(securityFuzzer.stop(payload?.runId)) };
}

function registerFuzzerHandlers({ ipcMain, securityFuzzer }) {
  ipcMain.handle('pm:fuzzer:start', (_event, payload) => handleFuzzerStart(payload, securityFuzzer));
  ipcMain.handle('pm:fuzzer:stop', (_event, payload) => handleFuzzerStop(payload, securityFuzzer));
}

registerFuzzerHandlers.handleFuzzerStart = handleFuzzerStart;
registerFuzzerHandlers.handleFuzzerStop = handleFuzzerStop;

module.exports = registerFuzzerHandlers;
