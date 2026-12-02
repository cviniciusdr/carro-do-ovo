'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { applyScenarioToTabClone, summarizeScenarioRun } = require('../../renderer/lib/scenario-matrix');

describe('scenario-matrix (F-13)', () => {
  it('clones tab without mutating original, injects expectedStatus & extraAssertions, and summarizes run', () => {
    const originalTab = {
      id: 't1',
      name: 'Pix',
      method: 'POST',
      url: '{{base}}/pix',
      assertions: [{ source: 'status', operator: '==', target: '200', enabled: true }]
    };

    const scenario = {
      id: 'scn_1',
      name: 'Caminho Feliz',
      enabled: true,
      overrides: { valor: '150.00' },
      expectedStatus: 201,
      extraAssertions: [{ source: 'json.status', operator: '==', target: 'APPROVED', enabled: true }]
    };

    const { tabClone, overrides, scenarioName } = applyScenarioToTabClone(originalTab, scenario);
    assert.equal(scenarioName, 'Caminho Feliz');
    assert.deepEqual(overrides, { valor: '150.00' });
    assert.equal(tabClone.assertions.length, 2);
    assert.equal(tabClone.assertions[0].target, '201');
    assert.equal(tabClone.assertions[1].source, 'json.status');
    // Original tab unmutated
    assert.equal(originalTab.assertions.length, 1);
    assert.equal(originalTab.assertions[0].target, '200');

    const summary = summarizeScenarioRun([
      { passed: true, durationMs: 12.34 },
      { passed: false, durationMs: 20.11 },
      { passed: true, durationMs: 7.55 }
    ]);
    assert.deepEqual(summary, { total: 3, passed: 2, failed: 1, durationMs: 40 });
  });
});
