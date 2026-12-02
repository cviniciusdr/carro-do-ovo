'use strict';

const http = require('node:http');
const https = require('node:https');
const { performance } = require('node:perf_hooks');
const { resolveVaultRefs, maskSecrets } = require('../vault-resolver');

const MAX_CONCURRENCY = 50;
const MIN_CONCURRENCY = 2;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_BODY_PREVIEW = 512;

function summarizeRaceResults(responses, { expectedSuccessMax = 1 } = {}) {
  const list = Array.isArray(responses) ? responses : [];
  const statusCounts = {};
  let successCount = 0;
  let errorCount = 0;
  const bodies2xx = new Set();

  for (const item of list) {
    const status = Number(item?.status || 0);
    const key = String(status);
    statusCounts[key] = (statusCounts[key] || 0) + 1;
    if (status >= 200 && status < 300) {
      successCount += 1;
      bodies2xx.add(String(item?.bodyPreview || ''));
    }
    if (status === 0 || item?.error) {
      errorCount += 1;
    }
  }

  return {
    total: list.length,
    successCount,
    errorCount,
    statusCounts,
    distinctBodies: bodies2xx.size,
    passedIdempotency: successCount <= Math.max(0, Number(expectedSuccessMax ?? 1))
  };
}

function buildBodyBuffer(requestSpec) {
  const method = String(requestSpec?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return Buffer.alloc(0);
  const body = requestSpec?.body;
  if (!body || body.mode === 'none') return Buffer.alloc(0);
  if (typeof body.raw === 'string') return Buffer.from(body.raw, 'utf8');
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  return Buffer.alloc(0);
}

function normalizeHeaders(headersInput) {
  const out = {};
  if (Array.isArray(headersInput)) {
    for (const h of headersInput) {
      if (h && h.enabled !== false && h.key) {
        out[String(h.key).trim()] = String(h.value ?? '');
      }
    }
  } else if (headersInput && typeof headersInput === 'object') {
    for (const [k, v] of Object.entries(headersInput)) {
      if (k) out[String(k).trim()] = String(v ?? '');
    }
  }
  return out;
}

function preWarmConnection(parsedUrl, agent, timeoutMs) {
  const mod = parsedUrl.protocol === 'https:' ? https : http;
  return new Promise((resolve) => {
    try {
      const req = mod.request(
        {
          protocol: parsedUrl.protocol,
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
          path: parsedUrl.pathname + parsedUrl.search,
          method: 'HEAD',
          agent,
          timeout: Math.min(timeoutMs, 3000)
        },
        (res) => {
          res.resume();
          res.on('end', resolve);
        }
      );
      req.on('error', resolve);
      req.on('timeout', () => {
        req.destroy();
        resolve();
      });
      req.end();
    } catch {
      resolve();
    }
  });
}

async function runRaceBurst(payload, { vault = null } = {}) {
  const input = payload && typeof payload === 'object' ? payload : {};

  if (input.isProduction === true || input.profile?.isProduction === true) {
    return {
      ok: false,
      error: {
        code: 'RACE_BLOCKED_IN_PROD',
        message: 'Execução de Race Condition Burst bloqueada em Profile de Produção.'
      }
    };
  }

  let spec = input.request && typeof input.request === 'object' ? input.request : input;
  let secretValues = [];

  if (vault) {
    const resolved = resolveVaultRefs(spec, vault);
    if (!resolved.ok) {
      return { ok: false, error: resolved.error };
    }
    spec = resolved.spec;
    secretValues = Array.from(resolved.secrets || []);
  }

  const rawUrl = String(spec.url || '').trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { ok: false, error: { code: 'INVALID_URL', message: 'URL inválida para Race Condition Burst.' } };
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return { ok: false, error: { code: 'INVALID_URL', message: 'Apenas HTTP/HTTPS são suportados.' } };
  }

  const concurrency = Math.min(
    MAX_CONCURRENCY,
    Math.max(MIN_CONCURRENCY, Math.floor(Number(input.concurrency) || 10))
  );
  const expectedSuccessMax = Math.max(0, Math.floor(Number(input.expectedSuccessMax ?? 1)));
  const timeoutMs = Math.max(500, Number(input.timeoutMs) || DEFAULT_TIMEOUT_MS);
  const method = String(spec.method || 'POST').toUpperCase();
  const headers = normalizeHeaders(spec.headers);
  const bodyBuf = buildBodyBuffer(spec);

  if (bodyBuf.length > 0 && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = String(bodyBuf.length);
  }
  if (bodyBuf.length > 0 && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }

  const isHttps = parsedUrl.protocol === 'https:';
  const mod = isHttps ? https : http;
  const AgentCtor = isHttps ? https.Agent : http.Agent;
  const agent = new AgentCtor({ keepAlive: true, maxSockets: concurrency });

  try {
    if (input.preWarm !== false) {
      await preWarmConnection(parsedUrl, agent, timeoutMs);
    }

    const headBuf = bodyBuf.length > 1 ? bodyBuf.subarray(0, bodyBuf.length - 1) : null;
    const tailBuf = bodyBuf.length > 0 ? bodyBuf.subarray(bodyBuf.length - 1) : null;

    const prepared = [];
    const promises = [];

    for (let i = 0; i < concurrency; i++) {
      let resolveOne;
      const p = new Promise((r) => {
        resolveOne = r;
      });
      promises.push(p);

      const startedAt = performance.now();
      const req = mod.request({
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (isHttps ? 443 : 80),
        path: parsedUrl.pathname + parsedUrl.search,
        method,
        headers,
        agent,
        timeout: timeoutMs,
        rejectUnauthorized: spec.sslVerify !== false
      });

      req.on('response', (res) => {
        const chunks = [];
        let totalBytes = 0;
        res.on('data', (chunk) => {
          if (totalBytes < MAX_BODY_PREVIEW * 2) {
            chunks.push(chunk);
            totalBytes += chunk.length;
          }
        });
        res.on('end', () => {
          const rawPreview = Buffer.concat(chunks).toString('utf8').slice(0, MAX_BODY_PREVIEW);
          resolveOne({
            index: i,
            status: res.statusCode || 0,
            timeMs: Math.round((performance.now() - startedAt) * 100) / 100,
            bodyPreview: secretValues.length ? maskSecrets(rawPreview, secretValues) : rawPreview,
            error: null
          });
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error('ETIMEDOUT'));
      });

      req.on('error', (err) => {
        const msg = secretValues.length ? maskSecrets(err.message || 'Erro de rede', secretValues) : (err.message || 'Erro de rede');
        resolveOne({
          index: i,
          status: 0,
          timeMs: Math.round((performance.now() - startedAt) * 100) / 100,
          bodyPreview: '',
          error: msg
        });
      });

      req.flushHeaders();
      if (headBuf) {
        req.write(headBuf);
      }
      prepared.push(req);
    }

    // Last-byte synchronization: release all N requests in the same event loop tick
    const tReleaseStart = performance.now();
    for (let i = 0; i < prepared.length; i++) {
      if (tailBuf) {
        prepared[i].end(tailBuf);
      } else {
        prepared[i].end();
      }
    }
    const releaseSpreadMs = Math.round((performance.now() - tReleaseStart) * 1000) / 1000;

    const responses = await Promise.all(promises);
    const summary = summarizeRaceResults(responses, { expectedSuccessMax });

    return {
      ok: true,
      concurrency,
      expectedSuccessMax,
      releaseSpreadMs,
      summary,
      responses
    };
  } finally {
    agent.destroy();
  }
}

module.exports = {
  runRaceBurst,
  summarizeRaceResults,
  MAX_CONCURRENCY,
  MIN_CONCURRENCY
};
