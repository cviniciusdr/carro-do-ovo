'use strict';

function registerRealtimeIpc(ctx) {
  const { ipcMain, realtimeClient } = ctx;
  ipcMain.handle('pm:ws:connect', async (_ev, payload) => realtimeClient.connectWs(payload || {}));
  ipcMain.handle('pm:ws:send', async (_ev, payload) => realtimeClient.sendWs(payload?.id, payload?.message));
  ipcMain.handle('pm:ws:close', async (_ev, payload) => realtimeClient.closeWs(payload?.id));
  ipcMain.handle('pm:sse:connect', async (_ev, payload) => realtimeClient.connectSse(payload || {}));
  ipcMain.handle('pm:sse:close', async (_ev, payload) => realtimeClient.closeSse(payload?.id));
}

module.exports = registerRealtimeIpc;
