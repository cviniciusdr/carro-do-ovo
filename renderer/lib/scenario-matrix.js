(function (root) {
  'use strict';

  function cloneSafe(val) {
    if (val === undefined) return undefined;
    return JSON.parse(JSON.stringify(val));
  }

  function applyScenarioToTabClone(tab, scenario) {
    const base = tab && typeof tab === 'object' ? cloneSafe(tab) : {};
    const scn = scenario && typeof scenario === 'object' ? scenario : {};

    const assertions = Array.isArray(base.assertions) ? base.assertions.slice() : [];
    const expectedStatus = scn.expectedStatus;
    if (expectedStatus !== undefined && expectedStatus !== null && String(expectedStatus).trim() !== '') {
      const idx = assertions.findIndex((a) => a && a.source === 'status' && a.operator === '==');
      const statusRule = { source: 'status', operator: '==', target: String(expectedStatus), enabled: true };
      if (idx >= 0) {
        assertions[idx] = statusRule;
      } else {
        assertions.unshift(statusRule);
      }
    }

    if (Array.isArray(scn.extraAssertions)) {
      for (const ea of scn.extraAssertions) {
        if (ea && ea.source) {
          assertions.push({
            source: String(ea.source),
            operator: String(ea.operator || '=='),
            target: String(ea.target ?? ''),
            enabled: ea.enabled !== false
          });
        }
      }
    }

    base.assertions = assertions;
    const overrides = scn.overrides && typeof scn.overrides === 'object' && !Array.isArray(scn.overrides)
      ? cloneSafe(scn.overrides)
      : {};

    return {
      tabClone: base,
      overrides,
      scenarioId: scn.id || '',
      scenarioName: scn.name || 'Cenário'
    };
  }

  function summarizeScenarioRun(results) {
    const list = Array.isArray(results) ? results : [];
    let passed = 0;
    let failed = 0;
    let durationMs = 0;

    for (const r of list) {
      if (r && r.passed) passed += 1;
      else failed += 1;
      durationMs += Number(r?.durationMs || 0);
    }

    return {
      total: list.length,
      passed,
      failed,
      durationMs: Math.round(durationMs * 100) / 100
    };
  }

  const api = {
    applyScenarioToTabClone,
    summarizeScenarioRun
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.scenarioMatrix = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
