'use strict';

const { toIpcError } = require('../errors');

function guard(sshTunnel, fn) {
  return async (payload) => {
    try {
      if (!sshTunnel) {
        return { ok: false, error: { code: 'UNSUPPORTED', message: 'Serviço SSH Tunnel indisponível' } };
      }
      return await fn(payload || {});
    } catch (err) {
      return toIpcError(err);
    }
  };
}

function handleSshConnect(sshTunnel, payload) {
  return guard(sshTunnel, (p) => sshTunnel.connect(p.profile || p))(payload);
}

function handleSshDisconnect(sshTunnel, payload) {
  return guard(sshTunnel, (p) => sshTunnel.disconnect(p.profileId || p.id))(payload);
}

function handleSshStatus(sshTunnel, payload) {
  return guard(sshTunnel, (p) => ({ ok: true, ...sshTunnel.getStatus(p.profileId || p.id) }))(payload);
}

function handleSshTest(sshTunnel, payload) {
  return guard(sshTunnel, (p) => sshTunnel.testConnection(p.profile || p))(payload);
}

function handleSshAwsLogin(sshTunnel, payload) {
  return guard(sshTunnel, (p) => sshTunnel.awsLogin(p.sshTunnel || p))(payload);
}

function registerSshHandlers({ ipcMain, sshTunnel }) {
  ipcMain.handle('pm:ssh:connect', (_event, payload) => handleSshConnect(sshTunnel, payload));
  ipcMain.handle('pm:ssh:disconnect', (_event, payload) => handleSshDisconnect(sshTunnel, payload));
  ipcMain.handle('pm:ssh:status', (_event, payload) => handleSshStatus(sshTunnel, payload));
  ipcMain.handle('pm:ssh:test', (_event, payload) => handleSshTest(sshTunnel, payload));
  ipcMain.handle('pm:ssh:awsLogin', (_event, payload) => handleSshAwsLogin(sshTunnel, payload));
}

registerSshHandlers.handleSshConnect = handleSshConnect;
registerSshHandlers.handleSshDisconnect = handleSshDisconnect;
registerSshHandlers.handleSshStatus = handleSshStatus;
registerSshHandlers.handleSshTest = handleSshTest;
registerSshHandlers.handleSshAwsLogin = handleSshAwsLogin;

module.exports = registerSshHandlers;
