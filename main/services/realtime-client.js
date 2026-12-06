'use strict';

const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const net = require('node:net');
const { resolveVaultRefs } = require('../vault-resolver');
const { buildMtlsOptions } = require('../http-engine');

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  const mask = crypto.randomBytes(4);
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    mask.copy(header, 10);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i % 4];
  return Buffer.concat([header, masked]);
}

function createRealtimeClient({ vault = null, cookieJar = null, broadcast = () => {} } = {}) {
  const wsSessions = new Map();
  const sseSessions = new Map();
  let seq = 0;

  function buildTransportOptions(rawUrl, spec = {}) {
    const resolved = resolveVaultRefs(spec, vault);
    if (!resolved.ok) throw new Error(resolved.error?.message || 'Cofre bloqueado');
    const s = resolved.spec;
    const u = new URL(rawUrl);
    const isTls = u.protocol === 'https:' || u.protocol === 'wss:';
    const headers = {};
    for (const h of s.headers || []) {
      if (h && h.enabled !== false && h.key) headers[h.key.trim()] = String(h.value ?? '');
    }
    if (s.auth?.type === 'bearer' && s.auth.token) headers['Authorization'] = `Bearer ${s.auth.token}`;
    if (cookieJar && !Object.keys(headers).some((k) => k.toLowerCase() === 'cookie')) {
      const ck = cookieJar.getHeaderForHost(u.hostname, u.pathname || '/', isTls);
      if (ck) headers['Cookie'] = ck;
    }
    const mtls = buildMtlsOptions(s.network?.mtls);
    const overrides = Array.isArray(s.network?.hostOverrides) ? s.network.hostOverrides : [];
    const ov = overrides.find((o) => o && o.enabled !== false && String(o.host || '').toLowerCase() === u.hostname.toLowerCase());
    if (ov && !headers.Host) headers.Host = u.host;
    return {
      u,
      isTls,
      headers,
      options: {
        hostname: u.hostname,
        port: ov?.targetPort || u.port || (isTls ? 443 : 80),
        path: u.pathname + u.search,
        headers,
        rejectUnauthorized: s.network?.ignoreCertErrors ? false : true,
        ...(isTls ? { servername: u.hostname, ...mtls } : {}),
        ...(ov ? {
          lookup: (_h, opts, cb) => {
            const family = net.isIP(ov.targetIp) === 6 ? 6 : 4;
            if (opts && opts.all) return cb(null, [{ address: ov.targetIp, family }]);
            return cb(null, ov.targetIp, family);
          }
        } : {})
      }
    };
  }

  function connectWs(spec = {}) {
    const id = `ws_${++seq}`;
    const { isTls, options } = buildTransportOptions(spec.url, spec);
    const key = crypto.randomBytes(16).toString('base64');
    options.method = 'GET';
    options.headers = {
      ...options.headers,
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Key': key,
      'Sec-WebSocket-Version': '13'
    };
    const transport = isTls ? https : http;
    const req = transport.request(options);
    const session = { id, socket: null, req };
    wsSessions.set(id, session);

    req.on('upgrade', (_res, socket, head) => {
      session.socket = socket;
      broadcast('pm:ws:event', { id, type: 'open' });
      let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);

      const processFrames = () => {
        while (buf.length >= 2) {
          const opcode = buf[0] & 0x0f;
          const masked = (buf[1] & 0x80) !== 0;
          let payloadLen = buf[1] & 0x7f;
          let offset = 2;
          if (payloadLen === 126) {
            if (buf.length < 4) return;
            payloadLen = buf.readUInt16BE(2);
            offset = 4;
          } else if (payloadLen === 127) {
            if (buf.length < 10) return;
            payloadLen = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + payloadLen) return;
          const payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
          buf = buf.subarray(offset + maskLen + payloadLen);
          if (opcode === 0x8) {
            socket.end();
            return;
          }
          if (opcode === 0x9) {
            socket.write(encodeWsFrame(0xA, payload));
            continue;
          }
          if (opcode === 0x1 || opcode === 0x2) {
            broadcast('pm:ws:event', { id, type: 'message', data: payload.toString('utf8') });
          }
        }
      };
      processFrames();
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        processFrames();
      });
      socket.on('close', () => {
        wsSessions.delete(id);
        broadcast('pm:ws:event', { id, type: 'close' });
      });
      socket.on('error', (err) => {
        broadcast('pm:ws:event', { id, type: 'error', error: err.message });
      });
    });

    req.on('error', (err) => {
      wsSessions.delete(id);
      broadcast('pm:ws:event', { id, type: 'error', error: err.message });
    });
    req.end();
    return { ok: true, id };
  }

  function sendWs(id, message) {
    const s = wsSessions.get(id);
    if (!s || !s.socket || s.socket.destroyed) return { ok: false, error: 'WebSocket desconectado.' };
    s.socket.write(encodeWsFrame(0x1, Buffer.from(String(message ?? ''), 'utf8')));
    return { ok: true };
  }

  function closeWs(id) {
    const s = wsSessions.get(id);
    if (!s) return { ok: true };
    try { s.socket?.write(encodeWsFrame(0x8, Buffer.alloc(0))); } catch {}
    try { s.socket?.destroy(); } catch {}
    try { s.req?.destroy(); } catch {}
    wsSessions.delete(id);
    return { ok: true };
  }

  function connectSse(spec = {}) {
    const id = `sse_${++seq}`;
    const { isTls, options } = buildTransportOptions(spec.url, spec);
    options.method = 'GET';
    options.headers = { Accept: 'text/event-stream', ...options.headers };
    const transport = isTls ? https : http;
    const req = transport.request(options, (res) => {
      broadcast('pm:sse:event', { id, type: 'open', status: res.statusCode });
      let buffer = '';
      let curEvent = 'message';
      let curData = [];
      let curId = '';
      res.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (line === '') {
            if (curData.length > 0) {
              broadcast('pm:sse:event', { id, type: 'message', event: curEvent, lastEventId: curId, data: curData.join('\n') });
            }
            curEvent = 'message';
            curData = [];
          } else if (line.startsWith('data:')) {
            curData.push(line.slice(5).trimStart());
          } else if (line.startsWith('event:')) {
            curEvent = line.slice(6).trim();
          } else if (line.startsWith('id:')) {
            curId = line.slice(3).trim();
          }
        }
      });
      res.on('end', () => {
        sseSessions.delete(id);
        broadcast('pm:sse:event', { id, type: 'close' });
      });
    });
    req.on('error', (err) => {
      sseSessions.delete(id);
      broadcast('pm:sse:event', { id, type: 'error', error: err.message });
    });
    req.end();
    sseSessions.set(id, { id, req });
    return { ok: true, id };
  }

  function closeSse(id) {
    const s = sseSessions.get(id);
    if (!s) return { ok: true };
    try { s.req?.destroy(); } catch {}
    sseSessions.delete(id);
    return { ok: true };
  }

  function stop() {
    for (const id of Array.from(wsSessions.keys())) closeWs(id);
    for (const id of Array.from(sseSessions.keys())) closeSse(id);
    return { ok: true };
  }

  function status() {
    return { ok: true, wsCount: wsSessions.size, sseCount: sseSessions.size };
  }

  return { connectWs, sendWs, closeWs, connectSse, closeSse, stop, status };
}

module.exports = { createRealtimeClient };
