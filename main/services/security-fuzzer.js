'use strict';

const {
  MAX_PROBES,
  generateSecurityProbes,
  evaluateProbeFindings
} = require('../../renderer/lib/security-probes');

function createSecurityFuzzerService({ httpEngine, broadcast } = {}) {
  const activeRuns = new Map();

  function emit(channel, payload) {
    if (typeof broadcast === 'function') {
      broadcast(channel, payload);
    }
  }

  async function start(payload = {}) {
    const input = payload && typeof payload === 'object' ? payload : {};

    if (
      input.isProduction === true ||
      input.secondaryIsProduction === true ||
      input.profile?.isProduction === true ||
      input.secondaryProfile?.isProduction === true
    ) {
      return {
        ok: false,
        error: {
          code: 'FUZZER_FORBIDDEN_IN_PROD',
          message: 'Execução do Security Fuzzer bloqueada em Profile de Produção.'
        }
      };
    }

    const baseSpec = input.baseSpec && typeof input.baseSpec === 'object'
      ? input.baseSpec
      : input.request && typeof input.request === 'object'
        ? input.request
        : null;

    if (!baseSpec || !String(baseSpec.url || '').trim()) {
      return {
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'URL da requisição base é obrigatória para o Security Fuzzer.'
        }
      };
    }

    if (!httpEngine || typeof httpEngine.executeHttpRequest !== 'function') {
      return {
        ok: false,
        error: {
          code: 'HTTP_ENGINE_UNAVAILABLE',
          message: 'httpEngine indisponível.'
        }
      };
    }

    const runId = input.runId || `fuzz_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const concurrency = Math.min(10, Math.max(1, Math.floor(Number(input.concurrency) || 3)));
    const secondaryAuthSpec = input.secondaryAuthSpec || null;
    const categories = Array.isArray(input.categories) ? input.categories : null;

    let aborted = false;
    activeRuns.set(runId, {
      stop: () => {
        aborted = true;
      }
    });

    try {
      const baselineRaw = await httpEngine.executeHttpRequest(baseSpec);
      const baselineResponse = {
        ...baselineRaw,
        url: baseSpec.url
      };

      const probes = generateSecurityProbes(baseSpec, { secondaryAuthSpec, categories }).slice(0, MAX_PROBES);
      const passiveProbes = probes.filter((p) => p.passive === true);
      const activeProbes = probes.filter((p) => p.passive !== true);

      const probeResults = passiveProbes.map((probe) => ({
        probe,
        response: baselineResponse
      }));

      let cursor = 0;
      let completed = passiveProbes.length;
      const totalProbes = probes.length;

      emit('pm:fuzzer:progress', {
        runId,
        completed,
        total: totalProbes,
        currentProbeId: passiveProbes[0]?.id || null
      });

      async function worker() {
        while (!aborted) {
          const idx = cursor;
          cursor += 1;
          if (idx >= activeProbes.length) break;

          const probe = activeProbes[idx];
          let response;
          try {
            response = await httpEngine.executeHttpRequest(probe.spec);
          } catch (err) {
            response = {
              ok: false,
              status: 0,
              headers: {},
              body: '',
              error: { code: 'PROBE_ERROR', message: err?.message || String(err) }
            };
          }

          probeResults.push({ probe, response });
          completed += 1;
          emit('pm:fuzzer:progress', {
            runId,
            completed,
            total: totalProbes,
            currentProbeId: probe.id
          });
        }
      }

      if (!aborted && activeProbes.length > 0) {
        const workerCount = Math.min(concurrency, activeProbes.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }

      const evaluation = evaluateProbeFindings(baselineResponse, probeResults);
      const summary = {
        ok: true,
        runId,
        aborted,
        totalProbes,
        executedProbes: probeResults.length,
        baselineStatus: Number(baselineResponse.status || 0),
        grade: evaluation.grade,
        findings: evaluation.findings,
        results: probeResults.map(({ probe, response }) => ({
          id: probe.id,
          category: probe.category,
          label: probe.label,
          passive: Boolean(probe.passive),
          status: Number(response?.status || 0),
          timeMs: Number(response?.timeMs || 0)
        }))
      };

      emit('pm:fuzzer:done', summary);
      return summary;
    } catch (err) {
      const failSummary = {
        ok: false,
        runId,
        aborted,
        error: {
          code: 'FUZZER_RUN_ERROR',
          message: err?.message || String(err)
        }
      };
      emit('pm:fuzzer:done', failSummary);
      return failSummary;
    } finally {
      activeRuns.delete(runId);
    }
  }

  function stop(runId) {
    if (runId) {
      const ctrl = activeRuns.get(runId);
      if (!ctrl) return false;
      ctrl.stop();
      return true;
    }
    for (const ctrl of activeRuns.values()) {
      ctrl.stop();
    }
    return true;
  }

  function status() {
    return { activeRuns: activeRuns.size };
  }

  return {
    start,
    stop,
    status
  };
}

module.exports = {
  createSecurityFuzzerService
};
