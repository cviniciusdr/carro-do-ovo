(function () {
  'use strict';

  const cd = window.CDO?.curlDetect;
  const importer = window.CDO?.importer;
  const hf = window.CDO?.httpFormats;
  if (!cd && !hf) return;

  const FIELDS = ['method', 'url', 'params', 'headers', 'auth', 'body', 'name'];
  const DEFAULT_AUTH = {
    type: 'none',
    token: '',
    username: '',
    password: '',
    keyName: '',
    keyValue: '',
    addTo: 'header'
  };
  const DEFAULT_BODY = {
    mode: 'none',
    raw: '',
    graphqlQuery: '',
    graphqlVars: '{\n  \n}',
    urlencoded: [],
    formdata: []
  };
  const FORMAT_LABELS = {
    curl: 'cURL',
    fetch: 'fetch',
    powershell: 'PowerShell',
    'raw-http': 'Raw HTTP',
    'dot-http': '.http'
  };

  function snapshotTab(tab) {
    const snap = {};
    FIELDS.forEach((f) => { snap[f] = tab[f] ? JSON.parse(JSON.stringify(tab[f])) : tab[f]; });
    return snap;
  }

  function restoreTab(tab, snap) {
    FIELDS.forEach((f) => { tab[f] = snap[f]; });
  }

  function isDefaultBlankHeaders(headers) {
    const active = (headers || []).filter((h) => h && h.key && h.enabled !== false);
    if (active.length === 0) return true;
    return (
      active.length === 1 &&
      String(active[0].key).toLowerCase() === 'accept' &&
      String(active[0].value) === 'application/json'
    );
  }

  function isDirty(tab) {
    if (!tab) return false;
    if (tab.collectionItemId) return true;
    const method = String(tab.method || 'GET').toUpperCase();
    const url = String(tab.url || '').trim();
    const name = String(tab.name || '').trim();
    const hasCustomUrl = Boolean(url && url !== 'https://jsonplaceholder.typicode.com/posts?_limit=3');
    const hasCustomName = Boolean(name && name !== 'Nova Requisição');
    const hasCustomMethod = method !== 'GET';
    const hasAuth = Boolean(tab.auth && tab.auth.type && tab.auth.type !== 'none');
    const hasBody = Boolean(tab.body && tab.body.mode && tab.body.mode !== 'none');
    const hasCustomHeaders = !isDefaultBlankHeaders(tab.headers);
    return hasCustomUrl || hasCustomName || hasCustomMethod || hasAuth || hasBody || hasCustomHeaders;
  }

  function applyParsed(tab, parsed) {
    ['method', 'url', 'params', 'headers'].forEach((f) => {
      if (parsed[f] !== undefined) tab[f] = JSON.parse(JSON.stringify(parsed[f]));
    });
    if (parsed.auth !== undefined) {
      tab.auth = { ...DEFAULT_AUTH, ...JSON.parse(JSON.stringify(parsed.auth || {})) };
    }
    if (parsed.body !== undefined) {
      tab.body = { ...DEFAULT_BODY, ...JSON.parse(JSON.stringify(parsed.body || {})) };
      if (!Array.isArray(tab.body.urlencoded)) tab.body.urlencoded = [];
      if (!Array.isArray(tab.body.formdata)) tab.body.formdata = [];
    }
    if (parsed.name) tab.name = parsed.name;
  }

  async function handlePaste(e) {
    const text = e.clipboardData?.getData?.('text') || '';
    const fmt = hf?.detectFormat
      ? hf.detectFormat(text)
      : cd?.looksLikeCurl?.(text)
      ? 'curl'
      : null;
    if (!fmt) return;

    e.preventDefault();
    e.stopPropagation();

    const formatLabel = FORMAT_LABELS[fmt] || fmt;
    let parsed = null;
    let dotHasVars = false;
    if (fmt === 'curl') {
      if (!cd || !importer?.parseCurlCommand) return;
      parsed = importer.parseCurlCommand(cd.normalizeWindowsCurl(text));
    } else if (fmt === 'fetch') {
      parsed = hf?.parseFetchSnippet?.(text) || null;
    } else if (fmt === 'powershell') {
      parsed = hf?.parsePowerShellSnippet?.(text) || null;
    } else if (fmt === 'raw-http') {
      parsed = hf?.parseRawHttpMessage?.(text) || null;
    } else if (fmt === 'dot-http') {
      const dotRes = hf?.parseDotHttpFile?.(text) || null;
      if (dotRes && Array.isArray(dotRes.requests) && dotRes.requests.length > 1) {
        window.CDO?.toast?.show?.({
          message: `Arquivo .http com ${dotRes.requests.length} requisições detectado. Use Importar ou arraste o arquivo para criar uma Collection.`,
          type: 'warning'
        });
        return;
      }
      dotHasVars = Boolean(dotRes && Array.isArray(dotRes.variables) && dotRes.variables.length > 0);
      parsed = dotRes?.requests?.[0] || null;
    }

    if (!parsed || !parsed.url) {
      const errMsg = fmt === 'curl'
        ? 'Não foi possível interpretar o comando cURL.'
        : `Não foi possível interpretar o snippet ${formatLabel}.`;
      window.CDO?.toast?.show?.({ message: errMsg, type: 'error' });
      return;
    }

    const app = window.CDO.app;
    const tab = app?.getActiveTab?.();
    if (!tab) return;

    const doApply = async (target) => {
      const before = snapshotTab(target);
      applyParsed(target, parsed);
      app.renderAll();
      app.saveSessionState?.();
      const varSuffix = dotHasVars ? ' — variáveis @var detectadas; use Importar para salvar na Collection' : '';
      window.CDO?.toast?.show?.({
        message: `Convertido de ${formatLabel} (${parsed.method} ${parsed.url.slice(0, 60)})${varSuffix}`,
        type: 'success',
        action: {
          label: 'Desfazer',
          run: () => {
            restoreTab(target, before);
            app.renderAll();
            app.saveSessionState?.();
          }
        }
      });
    };

    if (isDirty(tab)) {
      const replace = await window.CDO?.dialog?.confirm?.({
        title: `Colar ${formatLabel}`,
        message: `A aba atual tem conteúdo. Substituir esta aba pelos dados de ${formatLabel}?\n(Cancelar abre em nova aba)`,
        confirmLabel: 'Substituir',
        danger: false
      });
      if (replace) {
        await doApply(tab);
      } else {
        const nt = app.createBlankTab();
        app.state.tabs.push(nt);
        app.state.activeTabId = nt.id;
        await doApply(nt);
      }
    } else {
      await doApply(tab);
    }
  }

  function init() {
    const urlInput = document.getElementById('reqUrl');
    if (!urlInput || urlInput.dataset.curlPasteBound) return;
    urlInput.dataset.curlPasteBound = '1';
    urlInput.addEventListener('paste', handlePaste);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
