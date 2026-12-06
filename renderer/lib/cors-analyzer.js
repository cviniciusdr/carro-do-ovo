(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.corsAnalyzer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function getHeader(headers, name) {
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headers || {})) {
      if (k.toLowerCase() === target) return Array.isArray(v) ? v.join(', ') : String(v);
    }
    return undefined;
  }

  function analyzeCorsPreflight({
    origin = 'http://localhost:3000',
    method = 'POST',
    requestHeaders = [],
    withCredentials = false,
    preflightResponse = {}
  } = {}) {
    const hdrs = preflightResponse.headers || {};
    const status = Number(preflightResponse.status || 0);
    const acao = getHeader(hdrs, 'access-control-allow-origin');
    const acac = getHeader(hdrs, 'access-control-allow-credentials');
    const acam = getHeader(hdrs, 'access-control-allow-methods');
    const acah = getHeader(hdrs, 'access-control-allow-headers');
    const vary = getHeader(hdrs, 'vary');

    const checks = [];
    const statusOk = status >= 200 && status < 300;
    checks.push({
      rule: 'Preflight HTTP 2xx',
      passed: statusOk,
      detail: statusOk ? `Status ${status}` : `Status ${status} (navegador exige 2xx no OPTIONS)`
    });

    const originMatches = acao === '*' || acao === origin;
    checks.push({
      rule: 'Access-Control-Allow-Origin',
      passed: Boolean(acao && originMatches),
      detail: acao ? `Recebido: ${acao}` : 'Header Access-Control-Allow-Origin ausente'
    });

    if (withCredentials) {
      const noWildcard = acao !== '*';
      const credTrue = String(acac || '').toLowerCase() === 'true';
      checks.push({
        rule: 'Credenciais (Fetch Spec)',
        passed: noWildcard && credTrue,
        detail: !noWildcard
          ? 'Bloqueado: Allow-Origin "*" não é permitido com withCredentials=true'
          : credTrue
          ? 'Allow-Credentials: true'
          : 'Header Access-Control-Allow-Credentials: true ausente'
      });
    }

    const allowedMethods = String(acam || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    const methodOk = allowedMethods.includes('*') || allowedMethods.includes(String(method).toUpperCase());
    checks.push({
      rule: 'Access-Control-Allow-Methods',
      passed: methodOk,
      detail: acam ? `Permitidos: ${acam}` : `Método ${method} não listado`
    });

    const reqHdrList = (Array.isArray(requestHeaders) ? requestHeaders : String(requestHeaders || '').split(','))
      .map((s) => s.trim().toLowerCase())
      .filter((h) => h && !['accept', 'accept-language', 'content-language'].includes(h));
    if (reqHdrList.length > 0) {
      const allowedHdrs = String(acah || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      const missing = allowedHdrs.includes('*') ? [] : reqHdrList.filter((h) => !allowedHdrs.includes(h));
      checks.push({
        rule: 'Access-Control-Allow-Headers',
        passed: missing.length === 0,
        detail: missing.length === 0 ? 'Todos os headers liberados' : `Headers bloqueados: ${missing.join(', ')}`
      });
    }

    if (acao && acao !== '*') {
      const hasVaryOrigin = String(vary || '').toLowerCase().includes('origin');
      checks.push({
        rule: 'Vary: Origin (Cache-safe)',
        passed: hasVaryOrigin,
        detail: hasVaryOrigin ? 'Vary inclui Origin' : 'Recomendado enviar Vary: Origin quando ACAO é dinâmico'
      });
    }

    const blocked = checks.some((c) => !c.passed && c.rule !== 'Vary: Origin (Cache-safe)');
    return { passed: !blocked, checks };
  }

  return {
    analyzeCorsPreflight
  };
});
