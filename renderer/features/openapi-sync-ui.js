(function () {
  'use strict';

  function initOpenApiSyncUi() {
    const app = window.CDO?.app;
    const oa = window.CDO?.openapiSync;
    if (!app || !oa) return;
    const { state, persistStore } = app;

    const slot = document.getElementById('toolsMenuSlot') || document.querySelector('.topbar-actions');
    if (slot && !document.getElementById('btnOpenApiSync')) {
      const btn = document.createElement('button');
      btn.id = 'btnOpenApiSync';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = 'OpenAPI Sync';
      btn.title = 'Sincronização Bidirecional OpenAPI YAML/JSON (N-09)';
      btn.addEventListener('click', openModal);
      slot.appendChild(btn);
    }

    function openModal() {
      let modal = document.getElementById('openapiSyncModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'openapiSyncModal';
        modal.className = 'modal-backdrop hidden';
        modal.innerHTML = `
          <div class="modal modal-large">
            <div class="modal-header">
              <h3>OpenAPI 3.0 / 3.1 Sync (YAML & JSON)</h3>
              <button type="button" class="btn-small" id="btnCloseOaModal">✕</button>
            </div>
            <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;">
              <textarea id="oaSpecInput" class="code-textarea" rows="8" placeholder="Cole aqui seu openapi.yaml ou openapi.json..."></textarea>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" id="btnOaPreview" class="btn-small">Preview Diff</button>
                <button type="button" id="btnOaApply" class="btn-send">Aplicar Sync (Preservar Testes)</button>
                <button type="button" id="btnOaExportYaml" class="btn-small">Exportar Collection → YAML</button>
              </div>
              <pre id="oaDiffPreview" class="code-textarea" style="min-height:120px;max-height:220px;overflow:auto;"></pre>
            </div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelector('#btnCloseOaModal').addEventListener('click', () => modal.classList.add('hidden'));
        modal.querySelector('#btnOaPreview').addEventListener('click', () => {
          try {
            const spec = oa.parseOpenApiSpec(modal.querySelector('#oaSpecInput').value);
            const col = state.collections[0] || { id: 'col_1', name: 'OpenAPI', items: [] };
            const plan = oa.planOpenApiSync(col, spec);
            modal.querySelector('#oaDiffPreview').textContent = JSON.stringify({
              added: plan.added.map((a) => a.key),
              updated: plan.updated.map((u) => u.op.key),
              orphaned: plan.orphaned.map((o) => `${o.method} ${o.url}`)
            }, null, 2);
          } catch (err) {
            modal.querySelector('#oaDiffPreview').textContent = `Erro: ${err.message}`;
          }
        });
        modal.querySelector('#btnOaApply').addEventListener('click', async () => {
          try {
            const spec = oa.parseOpenApiSpec(modal.querySelector('#oaSpecInput').value);
            const col = state.collections[0];
            if (!col) return;
            const plan = oa.planOpenApiSync(col, spec);
            const updated = oa.applyOpenApiSync(col, plan);
            col.items = updated.items;
            await persistStore('collections');
            if (typeof window.renderSidebar === 'function') window.renderSidebar();
            window.CDO?.toast?.show?.({ message: `Sync OpenAPI: +${plan.added.length} novas, ${plan.updated.length} atualizadas`, type: 'success' });
          } catch (err) {
            window.CDO?.toast?.show?.({ message: err.message, type: 'error' });
          }
        });
        modal.querySelector('#btnOaExportYaml').addEventListener('click', () => {
          const col = state.collections[0];
          if (!col) return;
          modal.querySelector('#oaSpecInput').value = oa.exportCollectionToOpenApi(col, { format: 'yaml' });
        });
      }
      modal.classList.remove('hidden');
    }

    window.CDO.openapiSyncUi = { openModal };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initOpenApiSyncUi);
  else window.addEventListener('DOMContentLoaded', initOpenApiSyncUi);
})();
