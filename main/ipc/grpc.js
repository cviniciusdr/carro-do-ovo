'use strict';

const { toIpcError } = require('../errors');

const ACTIONS = {
  'pm:grpc:loadProto': (client, p) => client.loadProto(p),
  'pm:grpc:invoke': (client, p) => client.invoke(p),
  'pm:grpc:streamStart': (client, p) => client.streamStart(p),
  'pm:grpc:streamSend': (client, p) => client.streamSend(p.streamId, p.message),
  'pm:grpc:streamEnd': (client, p) => client.streamEnd(p.streamId),
  'pm:grpc:streamCancel': (client, p) => client.streamCancel(p.streamId)
};

async function handleGrpc(channel, grpcClient, payload) {
  try {
    if (!grpcClient) return { ok: false, error: { code: 'UNSUPPORTED', message: 'Cliente gRPC indisponível' } };
    return await ACTIONS[channel](grpcClient, payload || {});
  } catch (err) {
    return toIpcError(err);
  }
}

function register({ ipcMain, grpcClient }) {
  ipcMain.handle('pm:grpc:loadProto', (_event, payload) => handleGrpc('pm:grpc:loadProto', grpcClient, payload));
  ipcMain.handle('pm:grpc:invoke', (_event, payload) => handleGrpc('pm:grpc:invoke', grpcClient, payload));
  ipcMain.handle('pm:grpc:streamStart', (_event, payload) => handleGrpc('pm:grpc:streamStart', grpcClient, payload));
  ipcMain.handle('pm:grpc:streamSend', (_event, payload) => handleGrpc('pm:grpc:streamSend', grpcClient, payload));
  ipcMain.handle('pm:grpc:streamEnd', (_event, payload) => handleGrpc('pm:grpc:streamEnd', grpcClient, payload));
  ipcMain.handle('pm:grpc:streamCancel', (_event, payload) => handleGrpc('pm:grpc:streamCancel', grpcClient, payload));
}

register.handleGrpc = handleGrpc;
register.CHANNELS = Object.keys(ACTIONS);

module.exports = register;
