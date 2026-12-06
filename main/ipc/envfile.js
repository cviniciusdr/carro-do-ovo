'use strict';

function registerEnvFileIpc(ctx) {
  const { ipcMain, dialog, envWatcher } = ctx;
  ipcMain.handle('pm:envfile:pick', async () => {
    if (!dialog?.showOpenDialog) return { ok: false, canceled: true, paths: [] };
    const res = await dialog.showOpenDialog({
      title: 'Selecionar arquivo .env',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Arquivos .env', extensions: ['env', '*'] }]
    });
    if (res.canceled) return { ok: false, canceled: true, paths: [] };
    return { ok: true, paths: res.filePaths || [] };
  });

  ipcMain.handle('pm:envfile:read', async (_ev, payload) => {
    return envWatcher.readFiles(payload?.paths || []);
  });

  ipcMain.handle('pm:envfile:watch', async (_ev, payload) => {
    return envWatcher.watchProfile(payload?.profileId, payload?.paths || []);
  });
}

module.exports = registerEnvFileIpc;
