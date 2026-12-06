(function () {
  'use strict';

  function initJsonQueryUi() {
    const jq = window.CDO?.jsonQuery;
    const app = window.CDO?.app;
    if (!jq || !app) return;

    const bodyPane = document.getElementById('res-tab-body');
    const pre = document.getElementById('responseBodyPre');
    if (!bodyPane || !pre || document.getElementById('jsonQueryBar')) return;

    const bar = document.createElement('div');
    bar.id = 'jsonQueryBar';
    bar.style.cssText = 'display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--border-color);background:var(--bg-secondary);';
    bar.innerHTML = `
      <input id="jsonQueryInput" class="kv-input" style="flex:1;font-family:var(--font-mono);" placeholder="Filtro jq / JSONPath: ex. .items[?status=='OK'].id | length()" />
      <span id="jsonQueryCount" class="badge"></span>
      <button type="button" id="btnJqToAssert" class="btn-small" title="Transformar em Assertion">+ Assertion</button>
      <button type="button" id="btnJqToCapture" class="btn-small" title="Capturar o valor em uma variável">+ Captura</button>
    `;
    bodyPane.insertBefore(bar, bodyPane.firstChild);

    const input = bar.querySelector('#jsonQueryInput');
    const countEl = bar.querySelector('#jsonQueryCount');
    let timer = null;

    function runFilter() {
      const tab = app.getActiveTab?.();
      const raw = tab?.response?.body || '';
      const expr = input.value.trim();
      if (!expr) {
        countEl.textContent = '';
        if (tab?.response && typeof renderResponseBody === 'function') renderResponseBody(tab.response);
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        const result = jq.evaluateQuery(parsed, expr);
        countEl.textContent = Array.isArray(result) ? `${result.length} itens` : '1 valor';
        pre.textContent = typeof result === 'object' ? JSON.stringify(result, null, 2) : String(result);
      } catch (err) {
        countEl.textContent = 'erro';
      }
    }

    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(runFilter, 120);
    });

    bar.querySelector('#btnJqToCapture').addEventListener('click', () => {
      const tab = app.getActiveTab?.();
      const path = input.value.trim().replace(/^\$?\.?/, '');
      // Capturas aceitam só caminho simples, sem filtro nem pipe.
      if (!tab || !/^[\w.[\]-]+$/.test(path)) {
        window.CDO?.toast?.show?.({ message: 'Use um caminho simples, ex.: .items[0].id', type: 'error' });
        return;
      }
      tab.captures = Array.isArray(tab.captures) ? tab.captures : [];
      tab.captures.push({ key: `json.${path}`, value: path.split(/[.[\]]+/).filter(Boolean).pop(), enabled: true });
      app.renderAll?.();
      window.CDO?.toast?.show?.({ message: 'Captura adicionada em Tests & Captura', type: 'success' });
    });

    bar.querySelector('#btnJqToAssert').addEventListener('click', () => {
      const tab = app.getActiveTab?.();
      const expr = input.value.trim().replace(/^\$\.?/, '');
      if (!tab || !expr) return;
      tab.assertions = Array.isArray(tab.assertions) ? tab.assertions : [];
      tab.assertions.push({ enabled: true, source: `json.${expr.replace(/^\./, '')}`, operator: 'exists', target: '' });
      window.CDO?.toast?.show?.({ message: 'Assertion adicionada em Tests & Captura', type: 'success' });
    });
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initJsonQueryUi);
  else window.addEventListener('DOMContentLoaded', initJsonQueryUi);
})();
