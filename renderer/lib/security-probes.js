(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.securityProbes = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_PROBES = 40;

  const PROBE_CATEGORIES = [
    'AUTH_MISSING',
    'AUTH_INVALID_TOKEN',
    'BOLA_CROSS_PROFILE',
    'MASS_ASSIGNMENT',
    'BOUNDARY_NEGATIVE_AND_OVERFLOW',
    'ERROR_DISCLOSURE_AND_INJECTION',
    'SECURITY_HEADERS_PASSIVE'
  ];

  const AUTH_HEADER_KEYS = new Set([
    'authorization',
    'x-api-key',
    'api-key',
    'x-auth-token',
    'cookie'
  ]);

  const STACK_TRACE_PATTERNS = [
    /SQL syntax/i,
    /SequelizeDatabaseError/i,
    /PrismaClient/i,
    /at Object\.<anonymous>/i,
    /Traceback \(most recent call last\)/i,
    /SQLiteException/i,
    /PDOException/i,
    /PG::SyntaxError/i,
    /ORA-\d{4,5}/i
  ];

  function toBase64Url(str) {
    let b64;
    if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(str, 'utf8').toString('base64');
    } else {
      b64 = btoa(unescape(encodeURIComponent(str)));
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(b64url) {
    const padded = String(b64url).replace(/-/g, '+').replace(/_/g, '/') +
      '==='.slice((String(b64url).length + 3) % 4);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    return decodeURIComponent(escape(atob(padded)));
  }

  function normalizeHeadersArray(headersInput) {
    if (Array.isArray(headersInput)) {
      return headersInput
        .filter((h) => h && h.enabled !== false && h.key)
        .map((h) => ({ key: String(h.key).trim(), value: String(h.value ?? ''), enabled: true }));
    }
    if (headersInput && typeof headersInput === 'object') {
      return Object.entries(headersInput)
        .filter(([k]) => Boolean(k))
        .map(([k, v]) => ({ key: String(k).trim(), value: String(v ?? ''), enabled: true }));
    }
    return [];
  }

  function cloneSpec(spec) {
    const src = spec && typeof spec === 'object' ? spec : {};
    return {
      method: String(src.method || 'GET').toUpperCase(),
      url: String(src.url || ''),
      headers: normalizeHeadersArray(src.headers),
      auth: src.auth && typeof src.auth === 'object' ? { ...src.auth } : { type: 'none' },
      body: src.body && typeof src.body === 'object'
        ? { ...src.body }
        : { mode: 'none', raw: '' }
    };
  }

  function stripAuthFromSpec(spec) {
    spec.headers = spec.headers.filter((h) => !AUTH_HEADER_KEYS.has(h.key.toLowerCase()));
    spec.auth = { type: 'none' };
    return spec;
  }

  function upsertHeader(headers, key, value) {
    const lower = key.toLowerCase();
    const filtered = headers.filter((h) => h.key.toLowerCase() !== lower);
    filtered.push({ key, value, enabled: true });
    return filtered;
  }

  function extractBearerToken(spec) {
    if (spec.auth && spec.auth.type === 'bearer' && spec.auth.token) {
      return String(spec.auth.token).trim();
    }
    const authHeader = spec.headers.find((h) => h.key.toLowerCase() === 'authorization');
    if (authHeader && /^Bearer\s+/i.test(authHeader.value)) {
      return authHeader.value.replace(/^Bearer\s+/i, '').trim();
    }
    return '';
  }

  function forgeJwtAlgNone(token) {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 3) return null;
    try {
      const headerJson = JSON.parse(fromBase64Url(parts[0]));
      if (!headerJson || typeof headerJson !== 'object') return null;
      const forgedHeader = { ...headerJson, alg: 'none' };
      const encodedHeader = toBase64Url(JSON.stringify(forgedHeader));
      return `${encodedHeader}.${parts[1]}.`;
    } catch {
      return null;
    }
  }

  function parseJsonBody(spec) {
    const raw = spec?.body?.raw;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  function setQueryParam(rawUrl, key, value) {
    try {
      const u = new URL(rawUrl);
      u.searchParams.set(key, String(value));
      return u.toString();
    } catch {
      const sep = rawUrl.includes('?') ? '&' : '?';
      return `${rawUrl}${sep}${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`;
    }
  }

  function getQueryEntries(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return Array.from(u.searchParams.entries());
    } catch {
      return [];
    }
  }

  function isCategoryEnabled(categories, cat) {
    if (!Array.isArray(categories) || categories.length === 0) return true;
    return categories.includes(cat);
  }

  function generateSecurityProbes(baseSpec, { secondaryAuthSpec = null, categories = null } = {}) {
    const base = cloneSpec(baseSpec);
    const probes = [];
    const enabled = (cat) => isCategoryEnabled(categories, cat);

    if (enabled('AUTH_MISSING')) {
      const spec = stripAuthFromSpec(cloneSpec(base));
      probes.push({
        id: 'AUTH_MISSING',
        category: 'AUTH_MISSING',
        label: 'Sem credenciais de autenticação',
        spec
      });
    }

    if (enabled('AUTH_INVALID_TOKEN') || enabled('AUTH_JWT_ALG_NONE')) {
      if (enabled('AUTH_INVALID_TOKEN')) {
        const spec = stripAuthFromSpec(cloneSpec(base));
        spec.headers = upsertHeader(spec.headers, 'Authorization', 'Bearer invalid.token.signature');
        probes.push({
          id: 'AUTH_INVALID_TOKEN',
          category: 'AUTH_INVALID_TOKEN',
          label: 'Token Bearer inválido',
          spec
        });
      }

      const bearerToken = extractBearerToken(base);
      const forgedJwt = forgeJwtAlgNone(bearerToken);
      if (forgedJwt && (enabled('AUTH_INVALID_TOKEN') || enabled('AUTH_JWT_ALG_NONE'))) {
        const spec = stripAuthFromSpec(cloneSpec(base));
        spec.headers = upsertHeader(spec.headers, 'Authorization', `Bearer ${forgedJwt}`);
        probes.push({
          id: 'AUTH_JWT_ALG_NONE',
          category: 'AUTH_JWT_ALG_NONE',
          label: 'JWT forjado com alg: "none"',
          spec
        });
      }
    }

    if (enabled('BOLA_CROSS_PROFILE') && secondaryAuthSpec && typeof secondaryAuthSpec === 'object') {
      const spec = stripAuthFromSpec(cloneSpec(base));
      const secHeaders = normalizeHeadersArray(secondaryAuthSpec.headers);
      for (const h of secHeaders) {
        spec.headers = upsertHeader(spec.headers, h.key, h.value);
      }
      if (secondaryAuthSpec.auth && typeof secondaryAuthSpec.auth === 'object') {
        spec.auth = { ...secondaryAuthSpec.auth };
      }
      if (secondaryAuthSpec.token && !secHeaders.some((h) => h.key.toLowerCase() === 'authorization')) {
        spec.headers = upsertHeader(spec.headers, 'Authorization', `Bearer ${secondaryAuthSpec.token}`);
      }
      probes.push({
        id: 'BOLA_CROSS_PROFILE',
        category: 'BOLA_CROSS_PROFILE',
        label: 'BOLA/IDOR com credenciais do Profile B',
        spec
      });
    }

    const jsonBody = parseJsonBody(base);

    if (enabled('MASS_ASSIGNMENT') && ['POST', 'PUT', 'PATCH'].includes(base.method) && jsonBody) {
      const injectedKeys = ['role', 'isAdmin', 'permissions'];
      const mutated = {
        ...jsonBody,
        role: 'admin',
        isAdmin: true,
        permissions: ['*']
      };
      const spec = cloneSpec(base);
      spec.body = {
        ...spec.body,
        mode: spec.body?.mode && spec.body.mode !== 'none' ? spec.body.mode : 'json',
        raw: JSON.stringify(mutated)
      };
      probes.push({
        id: 'MASS_ASSIGNMENT',
        category: 'MASS_ASSIGNMENT',
        label: 'Mass Assignment (role/isAdmin/permissions)',
        meta: { injectedKeys },
        spec
      });
    }

    if (enabled('BOUNDARY_NEGATIVE_AND_OVERFLOW')) {
      const boundaryValues = [-1, 0, Number.MAX_SAFE_INTEGER, 'NaN'];
      const queryEntries = getQueryEntries(base.url);
      let addedBoundary = 0;

      for (const [qKey, qVal] of queryEntries) {
        if (/^-?\d+(\.\d+)?$/.test(String(qVal).trim())) {
          for (const bVal of boundaryValues) {
            if (probes.length + addedBoundary >= MAX_PROBES) break;
            const spec = cloneSpec(base);
            spec.url = setQueryParam(base.url, qKey, bVal);
            probes.push({
              id: `BOUNDARY_QUERY_${qKey}_${bVal}`,
              category: 'BOUNDARY_NEGATIVE_AND_OVERFLOW',
              label: `Boundary query ${qKey}=${bVal}`,
              meta: { field: qKey, value: bVal },
              spec
            });
            addedBoundary += 1;
          }
        }
      }

      if (jsonBody) {
        for (const [k, v] of Object.entries(jsonBody)) {
          if (typeof v === 'number') {
            for (const bVal of boundaryValues) {
              if (probes.length >= MAX_PROBES) break;
              const spec = cloneSpec(base);
              spec.body = {
                ...spec.body,
                mode: spec.body?.mode && spec.body.mode !== 'none' ? spec.body.mode : 'json',
                raw: JSON.stringify({ ...jsonBody, [k]: bVal })
              };
              probes.push({
                id: `BOUNDARY_BODY_${k}_${bVal}`,
                category: 'BOUNDARY_NEGATIVE_AND_OVERFLOW',
                label: `Boundary body ${k}=${bVal}`,
                meta: { field: k, value: bVal },
                spec
              });
            }
          }
        }
      }
    }

    if (enabled('ERROR_DISCLOSURE_AND_INJECTION')) {
      const canaries = [
        { key: 'sqli_quote', payload: "'" },
        { key: 'ssti', payload: '{{7*7}}' },
        { key: 'path_traversal', payload: '../../../etc/passwd' }
      ];
      const queryEntries = getQueryEntries(base.url);
      const stringBodyKeys = jsonBody
        ? Object.entries(jsonBody).filter(([, v]) => typeof v === 'string').map(([k]) => k)
        : [];

      if (queryEntries.length > 0) {
        const [targetKey] = queryEntries[0];
        for (const c of canaries) {
          const spec = cloneSpec(base);
          spec.url = setQueryParam(base.url, targetKey, c.payload);
          probes.push({
            id: `INJECTION_QUERY_${c.key}`,
            category: 'ERROR_DISCLOSURE_AND_INJECTION',
            label: `Canário ${c.key} em query "${targetKey}"`,
            meta: { canary: c.key, payload: c.payload },
            spec
          });
        }
      } else if (stringBodyKeys.length > 0) {
        const targetKey = stringBodyKeys[0];
        for (const c of canaries) {
          const spec = cloneSpec(base);
          spec.body = {
            ...spec.body,
            mode: spec.body?.mode && spec.body.mode !== 'none' ? spec.body.mode : 'json',
            raw: JSON.stringify({ ...jsonBody, [targetKey]: c.payload })
          };
          probes.push({
            id: `INJECTION_BODY_${c.key}`,
            category: 'ERROR_DISCLOSURE_AND_INJECTION',
            label: `Canário ${c.key} em body "${targetKey}"`,
            meta: { canary: c.key, payload: c.payload },
            spec
          });
        }
      } else {
        for (const c of canaries) {
          const spec = cloneSpec(base);
          spec.url = setQueryParam(base.url, 'q', c.payload);
          probes.push({
            id: `INJECTION_PARAM_${c.key}`,
            category: 'ERROR_DISCLOSURE_AND_INJECTION',
            label: `Canário ${c.key} em query "q"`,
            meta: { canary: c.key, payload: c.payload },
            spec
          });
        }
      }
    }

    if (enabled('SECURITY_HEADERS_PASSIVE')) {
      probes.push({
        id: 'SECURITY_HEADERS_PASSIVE',
        category: 'SECURITY_HEADERS_PASSIVE',
        label: 'Análise passiva de Security Headers',
        passive: true,
        spec: cloneSpec(base)
      });
    }

    return probes.slice(0, MAX_PROBES);
  }

  function normalizeHeaderMap(headers) {
    const map = {};
    if (!headers) return map;
    if (Array.isArray(headers)) {
      for (const h of headers) {
        if (h && h.key) map[String(h.key).toLowerCase()] = String(h.value ?? '');
      }
      return map;
    }
    if (typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers)) {
        map[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
      }
    }
    return map;
  }

  function is2xx(status) {
    const s = Number(status || 0);
    return s >= 200 && s < 300;
  }

  function bodiesAreSimilar(a, b) {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!sb) return false;
    if (sa === sb) return true;
    try {
      const ja = JSON.parse(sa);
      const jb = JSON.parse(sb);
      if (ja && jb && typeof ja === 'object' && typeof jb === 'object') {
        const ka = Object.keys(ja);
        const kb = Object.keys(jb);
        if (ka.length === 0 || kb.length === 0) return false;
        const overlap = ka.filter((k) => kb.includes(k)).length;
        return overlap / Math.max(ka.length, kb.length) >= 0.5;
      }
    } catch {}
    const minLen = Math.min(sa.length, sb.length);
    const maxLen = Math.max(sa.length, sb.length);
    return maxLen > 0 && minLen / maxLen >= 0.5;
  }

  function computeGrade(findings) {
    let critical = 0;
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const f of findings) {
      if (f.severity === 'CRITICAL') critical += 1;
      else if (f.severity === 'HIGH') high += 1;
      else if (f.severity === 'MEDIUM') medium += 1;
      else if (f.severity === 'LOW') low += 1;
    }
    if (critical > 0 || high >= 2) return 'F';
    if (high > 0) return 'D';
    if (medium > 0) return 'C';
    if (low > 0) return 'B';
    return 'A';
  }

  function evaluateProbeFindings(baselineResponse, probeResults = []) {
    const base = baselineResponse && typeof baselineResponse === 'object' ? baselineResponse : {};
    const baseStatus = Number(base.status || 0);
    const baseBody = String(base.body || '');
    const findings = [];

    for (const entry of Array.isArray(probeResults) ? probeResults : []) {
      const probe = entry?.probe || entry || {};
      const res = entry?.response || entry || {};
      const category = probe.category;
      const status = Number(res.status || 0);
      const body = String(res.body || '');

      if (category === 'AUTH_MISSING') {
        if ((baseStatus === 0 || is2xx(baseStatus)) && is2xx(status)) {
          findings.push({
            id: probe.id || 'AUTH_MISSING',
            category: 'AUTH_MISSING',
            severity: 'HIGH',
            title: 'Endpoint acessível sem autenticação',
            detail: `Requisição sem credenciais retornou HTTP ${status}.`,
            status
          });
        }
      } else if (category === 'AUTH_INVALID_TOKEN') {
        if (is2xx(status)) {
          findings.push({
            id: probe.id || 'AUTH_INVALID_TOKEN',
            category: 'AUTH_INVALID_TOKEN',
            severity: 'HIGH',
            title: 'Token inválido aceito pelo servidor',
            detail: `Bearer token inválido retornou HTTP ${status}.`,
            status
          });
        }
      } else if (category === 'AUTH_JWT_ALG_NONE') {
        if (is2xx(status)) {
          findings.push({
            id: probe.id || 'AUTH_JWT_ALG_NONE',
            category: 'AUTH_JWT_ALG_NONE',
            severity: 'HIGH',
            title: 'JWT com alg: "none" aceito',
            detail: `Servidor aceitou JWT sem assinatura (alg: "none") com HTTP ${status}.`,
            status
          });
        }
      } else if (category === 'BOLA_CROSS_PROFILE') {
        if (is2xx(status) && bodiesAreSimilar(baseBody, body)) {
          findings.push({
            id: probe.id || 'BOLA_CROSS_PROFILE',
            category: 'BOLA_CROSS_PROFILE',
            severity: 'CRITICAL',
            title: 'Possível BOLA / IDOR entre Profiles',
            detail: `Profile B obteve HTTP ${status} com corpo similar ao recurso do Profile A.`,
            status
          });
        }
      } else if (category === 'MASS_ASSIGNMENT') {
        if (is2xx(status)) {
          let reflected = false;
          try {
            const parsed = JSON.parse(body);
            if (parsed && typeof parsed === 'object') {
              reflected =
                parsed.role === 'admin' ||
                parsed.isAdmin === true ||
                (Array.isArray(parsed.permissions) && parsed.permissions.includes('*'));
            }
          } catch {}
          if (reflected) {
            findings.push({
              id: probe.id || 'MASS_ASSIGNMENT',
              category: 'MASS_ASSIGNMENT',
              severity: 'HIGH',
              title: 'Possível Mass Assignment',
              detail: 'Campos privilegiados (role/isAdmin/permissions) foram refletidos na resposta 2xx.',
              status
            });
          }
        }
      } else if (category === 'BOUNDARY_NEGATIVE_AND_OVERFLOW') {
        if (status >= 500) {
          findings.push({
            id: probe.id || 'BOUNDARY_NEGATIVE_AND_OVERFLOW',
            category: 'BOUNDARY_NEGATIVE_AND_OVERFLOW',
            severity: 'MEDIUM',
            title: 'Erro 5xx em valor numérico de borda',
            detail: `Entrada "${probe.meta?.value}" no campo "${probe.meta?.field}" causou HTTP ${status}.`,
            status
          });
        }
      } else if (category === 'ERROR_DISCLOSURE_AND_INJECTION') {
        const matchedTrace = STACK_TRACE_PATTERNS.find((re) => re.test(body));
        const sstiReflected = probe.meta?.canary === 'ssti' && body.includes('49') && !baseBody.includes('49');
        if (matchedTrace) {
          findings.push({
            id: probe.id || 'ERROR_DISCLOSURE_AND_INJECTION',
            category: 'ERROR_DISCLOSURE_AND_INJECTION',
            severity: 'HIGH',
            title: 'Vazamento de Stack Trace / Erro Interno',
            detail: `Resposta HTTP ${status} expôs padrão interno (${matchedTrace.source}).`,
            status
          });
        } else if (sstiReflected) {
          findings.push({
            id: probe.id || 'ERROR_DISCLOSURE_AND_INJECTION',
            category: 'ERROR_DISCLOSURE_AND_INJECTION',
            severity: 'HIGH',
            title: 'Possível Server-Side Template Injection (SSTI)',
            detail: 'Payload {{7*7}} foi avaliado como 49 na resposta.',
            status
          });
        } else if (status >= 500) {
          findings.push({
            id: probe.id || 'ERROR_DISCLOSURE_AND_INJECTION',
            category: 'ERROR_DISCLOSURE_AND_INJECTION',
            severity: 'MEDIUM',
            title: 'Erro 5xx em payload canário',
            detail: `Canário "${probe.meta?.canary || ''}" retornou HTTP ${status}.`,
            status
          });
        }
      }
    }

    const hasPassiveFlag = (Array.isArray(probeResults) ? probeResults : []).some(
      (e) => (e?.probe?.category || e?.category) === 'SECURITY_HEADERS_PASSIVE'
    );
    if (base.headers && (hasPassiveFlag || (Array.isArray(probeResults) && probeResults.length === 0))) {
      const h = normalizeHeaderMap(base.headers);
      if (h['access-control-allow-origin'] === '*' && String(h['access-control-allow-credentials']).toLowerCase() === 'true') {
        findings.push({
          id: 'HEADER_CORS_WILDCARD_CREDENTIALS',
          category: 'SECURITY_HEADERS_PASSIVE',
          severity: 'HIGH',
          title: 'CORS inseguro: * com Allow-Credentials: true',
          detail: 'Access-Control-Allow-Origin: * combinado com Access-Control-Allow-Credentials: true.',
          status: baseStatus
        });
      }
      if (!String(h['x-content-type-options'] || '').toLowerCase().includes('nosniff')) {
        findings.push({
          id: 'HEADER_MISSING_NOSNIFF',
          category: 'SECURITY_HEADERS_PASSIVE',
          severity: 'LOW',
          title: 'Header X-Content-Type-Options: nosniff ausente',
          detail: 'Adicionar X-Content-Type-Options: nosniff previne MIME sniffing.',
          status: baseStatus
        });
      }
      if (h['server'] || h['x-powered-by']) {
        findings.push({
          id: 'HEADER_VERBOSE_SERVER',
          category: 'SECURITY_HEADERS_PASSIVE',
          severity: 'LOW',
          title: 'Header de tecnologia exposto (Server / X-Powered-By)',
          detail: `Exposição detectada: ${[h['server'] && `Server: ${h['server']}`, h['x-powered-by'] && `X-Powered-By: ${h['x-powered-by']}`].filter(Boolean).join(', ')}.`,
          status: baseStatus
        });
      }
      if (String(base.url || '').toLowerCase().startsWith('https://') && !h['strict-transport-security']) {
        findings.push({
          id: 'HEADER_MISSING_HSTS',
          category: 'SECURITY_HEADERS_PASSIVE',
          severity: 'MEDIUM',
          title: 'Header Strict-Transport-Security (HSTS) ausente em HTTPS',
          detail: 'Respostas HTTPS devem incluir Strict-Transport-Security.',
          status: baseStatus
        });
      }
    }

    return {
      grade: computeGrade(findings),
      findings
    };
  }

  return {
    MAX_PROBES,
    PROBE_CATEGORIES,
    forgeJwtAlgNone,
    generateSecurityProbes,
    evaluateProbeFindings
  };
});
