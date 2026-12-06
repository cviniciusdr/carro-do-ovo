(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.perfBudget = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KEY_TO_SOURCE = {
    timeMs: 'timeMs',
    sizeBytes: 'sizeBytes',
    ttfbMs: 'timings.ttfbMs',
    dnsMs: 'timings.dnsMs',
    connectMs: 'timings.connectMs',
    tlsMs: 'timings.tlsMs',
    downloadMs: 'timings.downloadMs'
  };

  // Assertions da request + as do budget da Collection que a request não sobrescreve.
  function withCollectionBudget(assertions = [], budget = null) {
    if (!budget || typeof budget !== 'object') return assertions;
    const own = new Set(assertions.filter((a) => a && a.enabled !== false).map((a) => a.source));
    const extra = Object.entries(KEY_TO_SOURCE)
      .filter(([key, source]) => Number.isInteger(budget[key]) && budget[key] > 0 && !own.has(source))
      .map(([key, source]) => ({ enabled: true, source, operator: '<=', target: String(budget[key]), origin: 'collection-budget' }));
    return [...assertions, ...extra];
  }

  return { KEY_TO_SOURCE, withCollectionBudget };
});
