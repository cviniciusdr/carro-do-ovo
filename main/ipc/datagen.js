'use strict';

function registerDatagenIpc(ctx) {
  const { ipcMain, bulkDataFactory } = ctx;
  ipcMain.handle('pm:datagen:exportFile', async (_ev, payload) => {
    try {
      return await bulkDataFactory.exportToFile(payload || {});
    } catch (err) {
      return { ok: false, error: { code: err.code || 'DATAGEN_ERROR', message: err.message } };
    }
  });

  ipcMain.handle('pm:datagen:seedTable', async (_ev, payload) => {
    try {
      return await bulkDataFactory.seedTable(payload || {});
    } catch (err) {
      return { ok: false, error: { code: err.code || 'SEED_ERROR', message: err.message } };
    }
  });

  ipcMain.handle('pm:datagen:cancel', async (_ev, payload) => {
    return bulkDataFactory.cancel(payload?.jobId);
  });
}

module.exports = registerDatagenIpc;
