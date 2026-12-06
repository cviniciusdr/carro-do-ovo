(function () {
  'use strict';

  function initCorsDebuggerUi() {
    const app = window.CDO?.app;
    const analyzer = window.CDO?.corsAnalyzer;
    if (!app || !analyzer) return;

    const slot = document.getElementById('toolsMenuSlot') || document.querySelector('.topbar-actions');
    if (slot && !document.getElementById('btnOpenCorsDebugger')) {
      const btn = document.createElement('button');
      btn.id = 'btnOpenCorsDebugger';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = 'CORS';
      btn.title = 'Simulador de CORS Preflight OPTIONS (N-19)';
      btn.addEventListener('click', openModal);
      slot.appendChild(btn);
    }

    function openModal() {
      const tab = app.getActiveTab?.();
      if (!tab) return;
      let modal = document.getElementById('corsDebuggerModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'corsDebuggerModal';
        modal.className = 'modal-backdrop hidden';
        modal.innerHTML = `
          <div class="modal modal-large">
            <div class="modal-header">
              <h3>Simulador de CORS Preflight (OPTIONS)</h3>
              <button type="button" class="btn-small" id="btnCloseCorsModal">✕</button>
            </div>
            <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;">
              <input id="corsOriginInput" class="kv-input" value="http://localhost:3000" placeholder="Origin do Frontend" />
              <label class="check-row"><input type="checkbox" id="corsWithCreds" /> <span>withCredentials: true</span></label>
              <button type="button" id="btnRunCorsPreflight" class="btn-send">Simular Preflight</button>
              <pre id="corsResultOut" class="code-textarea" style="min-height:160px;max-height:280px;overflow:auto;"></pre>
            </div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelector('#btnCloseCorsModal').addEventListener('click', () => modal.classList.add('hidden'));
        modal.querySelector('#btnRunCorsPreflight').addEventListener('click', async () => {
          const cur = app.getActiveTab?.();
          if (!cur) return;
          const origin = modal.querySelector('#corsOriginInput').value.trim() || 'http://localhost:3000';
          const withCredentials = modal.querySelector('#corsWithCreds').checked;
          const reqHeaders = (cur.headers || []).filter((h) => h.enabled !== false && h.key).map((h) => h.key);
          const preflight = await app.ipc.invoke('pm:runtime:request', {
            method: 'OPTIONS',
            url: cur.url,
            headers: [
              { key: 'Origin', value: origin, enabled: true },
              { key: 'Access-Control-Request-Method', value: cur.method || 'GET', enabled: true },
              ...(reqHeaders.length ? [{ key: 'Access-Control-Request-Headers', value: reqHeaders.join(', '), enabled: true }] : [])
            ]
          });
          const report = analyzer.analyzeCorsPreflight({
            origin,
            method: cur.method || 'GET',
            requestHeaders: reqHeaders,
            withCredentials,
            preflightResponse: preflight
          });
          modal.querySelector('#corsResultOut').textContent = JSON.stringify(report, null, 2);
        });
      }
      modal.classList.remove('hidden');
    }

    window.CDO.corsDebuggerUi = { openModal };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initCorsDebuggerUi);
  else window.addEventListener('DOMContentLoaded', initCorsDebuggerUi);
})();
