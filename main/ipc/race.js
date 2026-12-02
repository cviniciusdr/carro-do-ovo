'use strict';

const { runRaceBurst } = require('../services/race-runner');

async function handleRaceRun(payload, vault) {
  return runRaceBurst(payload, { vault });
}

function registerRaceHandlers({ ipcMain, vault }) {
  ipcMain.handle('pm:race:run', (_event, payload) => handleRaceRun(payload, vault));
}

registerRaceHandlers.handleRaceRun = handleRaceRun;

module.exports = registerRaceHandlers;
