'use strict';

const fs = require('node:fs');
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const protobuf = require('protobufjs');
const descriptor = require('protobufjs/ext/descriptor');
const { CdoError } = require('../errors');
const { resolveVaultRefs, maskSecrets } = require('../vault-resolver');

const LOAD_OPTIONS = { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true };

const REFLECTION_PROTO = (version) => `
syntax = "proto3";
package grpc.reflection.${version};
service ServerReflection {
  rpc ServerReflectionInfo(stream ServerReflectionRequest) returns (stream ServerReflectionResponse);
}
message ServerReflectionRequest {
  string host = 1;
  oneof message_request {
    string file_by_filename = 3;
    string file_containing_symbol = 4;
    string list_services = 7;
  }
}
message ServerReflectionResponse {
  oneof message_response {
    FileDescriptorResponse file_descriptor_response = 4;
    ListServiceResponse list_services_response = 6;
    ErrorResponse error_response = 7;
  }
}
message FileDescriptorResponse { repeated bytes file_descriptor_proto = 1; }
message ListServiceResponse { repeated ServiceResponse service = 1; }
message ServiceResponse { string name = 1; }
message ErrorResponse { int32 error_code = 1; string error_message = 2; }
`;

function parseTarget(url) {
  const match = /^(grpcs?):\/\/([^/?#\s]+)\/?$/i.exec(String(url || '').trim());
  if (!match) throw new CdoError('GRPC_INVALID_URL', 'URL gRPC inválida: use grpc://host:porta ou grpcs://host:porta.');
  return { tls: match[1].toLowerCase() === 'grpcs', host: match[2] };
}

function validateProtoPaths(protoPath, includeDirs = []) {
  const fail = (msg) => { throw new CdoError('GRPC_INVALID_PROTO', msg); };
  if (!protoPath || !path.isAbsolute(protoPath)) fail('Informe o caminho absoluto do arquivo .proto.');
  if (path.extname(protoPath).toLowerCase() !== '.proto') fail('O arquivo precisa terminar em .proto.');
  if (!fs.existsSync(protoPath)) fail(`Arquivo não encontrado: ${protoPath}`);
  for (const dir of includeDirs) {
    if (!path.isAbsolute(dir) || !fs.existsSync(dir)) fail(`Pasta de include inválida: ${dir}`);
  }
  const inside = (dir) => {
    const rel = path.relative(dir, protoPath);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  if (includeDirs.length && !includeDirs.some(inside)) fail('O .proto precisa estar dentro de uma das pastas de include.');
}

function buildCredentials(tls, network = {}) {
  if (!tls) return grpc.credentials.createInsecure();
  let key = null;
  let cert = null;
  const mtls = network.mtls;
  if (mtls?.enabled && mtls.certBase64) {
    const pem = Buffer.from(mtls.certBase64, 'base64').toString('utf8');
    const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    const privateKey = pem.match(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/);
    if (/\.(pfx|p12)$/i.test(mtls.fileName || '') || !certs || !privateKey || /ENCRYPTED/.test(privateKey[0])) {
      throw new CdoError('GRPC_MTLS_UNSUPPORTED', 'gRPC aceita só certificado e chave PEM sem senha, no mesmo arquivo.');
    }
    cert = Buffer.from(certs.join('\n'));
    key = Buffer.from(privateKey[0]);
  }
  return grpc.credentials.createSsl(null, key, cert, network.ignoreCertErrors ? { rejectUnauthorized: false } : {});
}

function buildMetadata(rows) {
  const metadata = new grpc.Metadata();
  for (const row of rows || []) {
    if (!row || row.enabled === false || !row.key) continue;
    const key = String(row.key).trim().toLowerCase();
    try {
      metadata.add(key, key.endsWith('-bin') ? Buffer.from(String(row.value || ''), 'base64') : String(row.value ?? ''));
    } catch (err) {
      throw new CdoError('GRPC_INVALID_METADATA', `Metadata inválida (${key}): ${err.message}`);
    }
  }
  return metadata;
}

function metadataToObject(metadata) {
  const out = {};
  for (const key of Object.keys(metadata?.getMap?.() || {})) {
    out[key] = metadata.get(key).map((v) => (Buffer.isBuffer(v) ? v.toString('base64') : String(v))).join(', ');
  }
  return out;
}

function sampleFor(type, definition, seen = new Set()) {
  const out = {};
  for (const field of type?.field || []) {
    let value = '';
    if (field.type === 'TYPE_BOOL') value = false;
    else if (/TYPE_(DOUBLE|FLOAT|INT32|UINT32|SINT32|FIXED32|SFIXED32)$/.test(field.type)) value = 0;
    else if (/64$/.test(field.type)) value = '0';
    else if (field.type === 'TYPE_MESSAGE') {
      const name = String(field.typeName || '').replace(/^\./, '');
      const key = Object.keys(definition).find((k) => definition[k].format && (k === name || k.endsWith(`.${name}`)));
      value = key && !seen.has(key) ? sampleFor(definition[key].type, definition, new Set([...seen, key])) : {};
    }
    out[field.name] = field.label === 'LABEL_REPEATED' ? [value] : value;
  }
  return out;
}

function describe(definition) {
  return Object.entries(definition)
    .filter(([name, value]) => !value.format && !name.startsWith('grpc.reflection.'))
    .map(([name, methods]) => ({
      name,
      methods: Object.entries(methods).map(([method, def]) => ({
        name: method,
        requestStream: def.requestStream,
        responseStream: def.responseStream,
        sampleRequest: sampleFor(def.requestType?.type, definition)
      }))
    }));
}

// Pergunta ao servidor quais serviços existem e baixa os descritores (com dependências).
async function reflect(target, credentials, metadata, deadlineMs, version) {
  const root = protobuf.parse(REFLECTION_PROTO(version), { keepCase: true }).root;
  const definition = protoLoader.fromJSON(root.toJSON(), LOAD_OPTIONS);
  const method = definition[`grpc.reflection.${version}.ServerReflection`].ServerReflectionInfo;
  const client = new grpc.Client(target, credentials);
  const call = client.makeBidiStreamRequest(method.path, method.requestSerialize, method.responseDeserialize, metadata, {
    deadline: Date.now() + deadlineMs
  });
  const waiting = [];
  let failure = null;
  call.on('data', (data) => waiting.shift()?.resolve(data));
  call.on('error', (err) => {
    failure = err;
    waiting.splice(0).forEach((w) => w.reject(err));
  });
  const ask = (request) =>
    new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      waiting.push({ resolve, reject });
      call.write(request);
    });

  try {
    const listed = await ask({ list_services: '*' });
    const files = new Map();
    const pending = [];
    const collect = (response) => {
      if (response.error_response) throw new CdoError('GRPC_REFLECTION', response.error_response.error_message);
      for (const bytes of response.file_descriptor_response?.file_descriptor_proto || []) {
        const file = descriptor.FileDescriptorProto.decode(bytes);
        if (files.has(file.name)) continue;
        files.set(file.name, bytes);
        pending.push(...(file.dependency || []));
      }
    };
    for (const service of listed.list_services_response?.service || []) {
      if (!service.name.startsWith('grpc.reflection.')) collect(await ask({ file_containing_symbol: service.name }));
    }
    while (pending.length) {
      const name = pending.shift();
      if (!files.has(name)) collect(await ask({ file_by_filename: name }));
    }
    // FileDescriptorSet = campo 1 repetido, um por arquivo.
    const writer = protobuf.Writer.create();
    for (const bytes of files.values()) writer.uint32(10).bytes(bytes);
    return protoLoader.loadFileDescriptorSetFromBuffer(Buffer.from(writer.finish()), LOAD_OPTIONS);
  } finally {
    call.end();
    client.close();
  }
}

function createGrpcClient({ vault = null, broadcast = null } = {}) {
  const protoCache = new Map();
  const streams = new Map();

  function resolveSecrets(value) {
    const res = resolveVaultRefs(value, vault);
    if (!res.ok) throw new CdoError(res.error.code, res.error.message);
    return res;
  }

  async function loadDefinition(spec) {
    const cfg = spec.grpc || {};
    const deadlineMs = Number(cfg.deadlineMs) || 10000;
    if (cfg.useReflection) {
      const { host, tls } = parseTarget(spec.url);
      const credentials = buildCredentials(tls, spec.network);
      const metadata = buildMetadata(cfg.metadata);
      try {
        return await reflect(host, credentials, metadata, deadlineMs, 'v1');
      } catch (err) {
        if (err.code !== grpc.status.UNIMPLEMENTED) throw err;
        return reflect(host, credentials, metadata, deadlineMs, 'v1alpha');
      }
    }
    const includeDirs = (cfg.includeDirs || []).filter(Boolean);
    validateProtoPaths(cfg.protoPath, includeDirs);
    const key = JSON.stringify([cfg.protoPath, includeDirs, fs.statSync(cfg.protoPath).mtimeMs]);
    if (!protoCache.has(key)) {
      const dirs = includeDirs.length ? includeDirs : [path.dirname(cfg.protoPath)];
      try {
        protoCache.set(key, await protoLoader.load(cfg.protoPath, { ...LOAD_OPTIONS, includeDirs: dirs }));
      } catch (err) {
        throw new CdoError('GRPC_INVALID_PROTO', `Falha ao ler o .proto: ${err.message}`);
      }
    }
    return protoCache.get(key);
  }

  async function loadProto(spec) {
    const resolved = resolveSecrets(spec);
    return { ok: true, services: describe(await loadDefinition(resolved.spec)) };
  }

  function parseMessage(text) {
    try {
      return JSON.parse(String(text || '').trim() || '{}');
    } catch (err) {
      throw new CdoError('GRPC_INVALID_MESSAGE', `Mensagem não é um JSON válido: ${err.message}`);
    }
  }

  async function prepare(spec) {
    const { spec: resolved, secrets } = resolveSecrets(spec);
    const cfg = resolved.grpc || {};
    const { host, tls } = parseTarget(resolved.url);
    const definition = await loadDefinition(resolved);
    const method = definition[cfg.service]?.[cfg.method];
    if (!method?.path) throw new CdoError('GRPC_METHOD_NOT_FOUND', `Método não encontrado: ${cfg.service}/${cfg.method}`);
    return { cfg, secrets, method, host, credentials: buildCredentials(tls, resolved.network), metadata: buildMetadata(cfg.metadata) };
  }

  function buildResult({ code, details, message, headers, trailers, startedAt }) {
    const name = grpc.status[code] || 'UNKNOWN';
    const body = message === undefined ? '' : JSON.stringify(message, null, 2);
    // Sem resposta do servidor = falha de transporte, como no HTTP.
    const transport = [grpc.status.UNAVAILABLE, grpc.status.DEADLINE_EXCEEDED, grpc.status.CANCELLED].includes(code);
    return {
      ok: !transport,
      status: code === grpc.status.OK ? 200 : 500,
      statusText: name,
      grpcStatus: code,
      grpcStatusName: name,
      headers: { ...headers, ...trailers, ...(details ? { 'grpc-message': details } : {}) },
      body,
      timeMs: Date.now() - startedAt,
      sizeBytes: Buffer.byteLength(body),
      ...(transport ? { error: { code: name, message: details || name } } : {})
    };
  }

  function failure(err) {
    return {
      ok: false,
      status: 0,
      statusText: 'Erro gRPC',
      headers: {},
      body: '',
      timeMs: 0,
      sizeBytes: 0,
      error: { code: err.code || 'GRPC_ERROR', message: err.message }
    };
  }

  async function invoke(spec) {
    let client = null;
    try {
      const { cfg, secrets, method, host, credentials, metadata } = await prepare(spec);
      if (method.requestStream || method.responseStream) {
        throw new CdoError('GRPC_STREAMING_METHOD', 'Método com streaming: use Iniciar stream no app (a CLI só faz unary).');
      }
      const message = parseMessage(cfg.message);
      client = new grpc.Client(host, credentials);
      const startedAt = Date.now();
      const result = await new Promise((resolve) => {
        let headers = {};
        let response;
        const call = client.makeUnaryRequest(
          method.path,
          method.requestSerialize,
          method.responseDeserialize,
          message,
          metadata,
          { deadline: startedAt + (Number(cfg.deadlineMs) || 10000) },
          (_err, value) => { response = value; }
        );
        call.on('metadata', (md) => { headers = metadataToObject(md); });
        // 'status' chega depois do callback e traz os trailers.
        call.on('status', (status) => setImmediate(() => resolve(buildResult({
          code: status.code,
          details: status.details,
          message: response,
          headers,
          trailers: metadataToObject(status.metadata),
          startedAt
        }))));
      });
      return maskSecrets(result, secrets);
    } catch (err) {
      return failure(err);
    } finally {
      client?.close();
    }
  }

  async function streamStart(spec) {
    const streamId = String(spec.streamId || `grpc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    if (streams.has(streamId)) throw new CdoError('GRPC_STREAM_EXISTS', 'Stream já aberto.');
    const { cfg, secrets, method, host, credentials, metadata } = await prepare(spec);
    if (!method.requestStream && !method.responseStream) throw new CdoError('GRPC_UNARY_METHOD', 'Método unary: use Enviar.');
    const first = method.requestStream ? null : parseMessage(cfg.message);
    const client = new grpc.Client(host, credentials);
    const emit = (type, data) => broadcast?.('pm:grpc:message', { streamId, type, data: maskSecrets(data, secrets) });
    const args = [method.path, method.requestSerialize, method.responseDeserialize];
    const onReply = (err, value) => { if (!err) emit('message', value); };
    let call;
    if (method.requestStream && method.responseStream) call = client.makeBidiStreamRequest(...args, metadata, {});
    else if (method.requestStream) call = client.makeClientStreamRequest(...args, metadata, {}, onReply);
    else call = client.makeServerStreamRequest(...args, first, metadata, {});
    streams.set(streamId, { call, client, secrets, requestStream: method.requestStream });
    call.on('metadata', (md) => emit('metadata', metadataToObject(md)));
    if (method.responseStream) call.on('data', (data) => emit('message', data));
    call.on('error', () => {}); // o evento 'status' já informa o erro
    call.on('status', (status) => {
      emit('status', { code: status.code, name: grpc.status[status.code], details: status.details, trailers: metadataToObject(status.metadata) });
      streams.delete(streamId);
      client.close();
    });
    return { ok: true, streamId, requestStream: method.requestStream, responseStream: method.responseStream };
  }

  function writable(streamId) {
    const entry = streams.get(String(streamId));
    if (!entry || !entry.requestStream) throw new CdoError('GRPC_STREAM_CLOSED', 'Stream fechado ou sem envio pelo cliente.');
    return entry;
  }

  async function streamSend(streamId, message) {
    const entry = writable(streamId);
    const { spec: resolved, secrets } = resolveSecrets({ message });
    for (const s of secrets) entry.secrets.add(s);
    entry.call.write(parseMessage(resolved.message));
    return { ok: true };
  }

  async function streamEnd(streamId) {
    writable(streamId).call.end();
    return { ok: true };
  }

  async function streamCancel(streamId) {
    streams.get(String(streamId))?.call.cancel();
    return { ok: true };
  }

  async function stop() {
    for (const { call, client } of streams.values()) {
      call.cancel();
      client.close();
    }
    streams.clear();
    return { ok: true };
  }

  function status() {
    return { running: streams.size > 0, count: streams.size };
  }

  return { loadProto, invoke, streamStart, streamSend, streamEnd, streamCancel, stop, status };
}

module.exports = { createGrpcClient, validateProtoPaths, parseTarget };
