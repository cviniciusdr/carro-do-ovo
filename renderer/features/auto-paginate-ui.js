(function () {
  'use strict';

  let activeAbort = null;
  let detectedStrategy = null;

  function updatePaginateButton() {
    const btn = document.getElementById('btnAutoPaginate');
    const ap = window.CDO?.autoPaginator;
    const tab = window.CDO?.app?.getActiveTab?.();
    if (!btn || !ap) return;

    detectedStrategy = null;
    if (tab?.response && tab.response.status >= 200 && tab.response.status < 300 && tab.response.body) {
      try {
        const parsed = JSON.parse(tab.response.body);
        const url = window.CDO.app.interpolateVariables
          ? window.CDO.app.interpolateVariables(tab.url || '')
          : tab.url || '';
        detectedStrategy = ap.detectPagination(url, parsed, tab.response.headers || {});
      } catch {
        detectedStrategy = null;
      }
    }
    btn.classList.toggle('hidden', !detectedStrategy && !activeAbort);
  }

  async function runPagination() {
    const app = window.CDO?.app;
    const ap = window.CDO?.autoPaginator;
    const ipc = app?.ipc;
    const tab = app?.getActiveTab?.();
    const statusEl = document.getElementById('statusMessage');
    if (!app || !ap || !ipc?.invoke || !tab || !detectedStrategy) return;

    const maxInput = document.getElementById('autoPaginateMaxPages');
    const maxPages = ap.clampMaxPages(maxInput?.value || ap.DEFAULT_MAX_PAGES);

    activeAbort = new AbortController();
    const signal = activeAbort.signal;

    const btnRun = document.getElementById('btnStartAutoPaginate');
    const btnStop = document.getElementById('btnStopAutoPaginate');
    if (btnRun) btnRun.disabled = true;
    if (btnStop) btnStop.classList.remove('hidden');

    const visitedUrls = new Set();
    const pages = [];
    let totalBytes = 0;

    try {
      const firstParsed = JSON.parse(tab.response.body);
      pages.push(firstParsed);
      totalBytes += new TextEncoder().encode(tab.response.body).length;

      const baseUrl = app.interpolateVariables ? app.interpolateVariables(tab.url || '') : tab.url || '';
      visitedUrls.add(baseUrl);

      let currStrat = detectedStrategy;
      const itemsPath = currStrat.itemsPath;

      for (let pageIdx = 1; pageIdx < maxPages; pageIdx++) {
        if (signal.aborted || !currStrat || !currStrat.nextUrl) break;
        if (visitedUrls.has(currStrat.nextUrl)) break;
        visitedUrls.add(currStrat.nextUrl);

        if (statusEl) statusEl.textContent = `Paginando... (${pageIdx + 1}/${maxPages})`;

        const interp = app.interpolateVariables ? app.interpolateVariables : (s) => s;
        const headers = (tab.headers || [])
          .filter((h) => h && h.enabled !== false && h.key)
          .map((h) => ({ key: interp(h.key), value: interp(h.value ?? ''), enabled: true }));

        const res = await ipc.invoke('pm:runtime:request', {
          method: tab.method || 'GET',
          url: currStrat.nextUrl,
          headers,
          body: { mode: 'none', raw: '' }
        });

        if (!res?.ok || res.status < 200 || res.status >= 300 || !res.body) break;
        totalBytes += res.sizeBytes || res.body.length;
        if (totalBytes > ap.MAX_TOTAL_BYTES) break;

        let parsedPage;
        try {
          parsedPage = JSON.parse(res.body);
        } catch {
          break;
        }
        const pageItems = ap.extractItemsByPath(parsedPage, itemsPath);
        if (pageItems.length === 0) break;

        pages.push(parsedPage);
        currStrat = ap.detectPagination(currStrat.nextUrl, parsedPage, res.headers || {});
      }

      const merged = ap.mergePages(pages, itemsPath);
      const mergedJson = JSON.stringify(merged.mergedArray, null, 2);
      tab.response = {
        ...tab.response,
        body: mergedJson,
        sizeBytes: mergedJson.length
      };
      app.renderResponse?.(tab);
      if (statusEl) {
        statusEl.textContent = `Consolidado: ${merged.totalItems} itens de ${merged.pagesFetched} páginas`;
      }
      window.CDO?.toast?.show?.({
        message: `Consolidado: ${merged.totalItems} itens de ${merged.pagesFetched} páginas`,
        type: 'success'
      });
    } finally {
      activeAbort = null;
      if (btnRun) btnRun.disabled = false;
      if (btnStop) btnStop.classList.add('hidden');
      document.getElementById('autoPaginatePopover')?.classList.add('hidden');
      updatePaginateButton();
    }
  }

  function initAutoPaginateUi() {
    const toolbar = document.querySelector('.res-body-toolbar .chain-actions');
    if (!toolbar || document.getElementById('btnAutoPaginate')) return;

    const wrap = document.createElement('div');
    wrap.className = 'cdo-dropdown';
    wrap.style.position = 'relative';

    const btn = document.createElement('button');
    btn.id = 'btnAutoPaginate';
    btn.type = 'button';
    btn.className = 'btn-small hidden';
    btn.textContent = 'Paginar Tudo';
    btn.title = 'Buscar todas as páginas e consolidar para Tabela/CSV';

    const popover = document.createElement('div');
    popover.id = 'autoPaginatePopover';
    popover.className = 'cdo-menu-popover hidden';
    popover.style.cssText = 'padding:8px; min-width:200px; display:flex; flex-direction:column; gap:8px;';
    popover.innerHTML = `
      <label for="autoPaginateMaxPages" style="font-size:var(--text-2xs);">Máx. páginas (1–100):</label>
      <input id="autoPaginateMaxPages" type="number" class="text-input" min="1" max="100" value="10" />
      <div style="display:flex; gap:8px;">
        <button id="btnStartAutoPaginate" type="button" class="btn-primary btn-small">Iniciar</button>
        <button id="btnStopAutoPaginate" type="button" class="btn-small hidden">Parar</button>
      </div>
    `;

    wrap.appendChild(btn);
    wrap.appendChild(popover);
    toolbar.insertBefore(wrap, toolbar.firstChild);

    btn.addEventListener('click', () => {
      popover.classList.toggle('hidden');
    });
    document.getElementById('btnStartAutoPaginate')?.addEventListener('click', runPagination);
    document.getElementById('btnStopAutoPaginate')?.addEventListener('click', () => {
      activeAbort?.abort();
    });

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('response:rendered', updatePaginateButton);
      window.CDO.hookBus.on('tab:activated', updatePaginateButton);
    }
    updatePaginateButton();
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initAutoPaginateUi);
  } else {
    window.addEventListener('DOMContentLoaded', initAutoPaginateUi);
  }
})();
