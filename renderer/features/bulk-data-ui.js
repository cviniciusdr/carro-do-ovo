(function () {
  'use strict';

  function initBulkDataUi() {
    const app = window.CDO?.app;
    if (!app) return;
    const { state, ipc } = app;

    const slot = document.getElementById('toolsMenuSlot') || document.querySelector('.topbar-actions');
    if (slot && !document.getElementById('btnOpenBulkData')) {
      const btn = document.createElement('button');
      btn.id = 'btnOpenBulkData';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = 'Bulk Massa';
      btn.title = 'Fábrica de Massa em Lote CSV/JSON/SQL (N-35)';
      btn.addEventListener('click', openModal);
      slot.appendChild(btn);
    }

    function openModal() {
      let modal = document.getElementById('bulkDataModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'bulkDataModal';
        modal.className = 'modal-backdrop hidden';
        modal.innerHTML = `
          <div class="modal modal-large">
            <div class="modal-header">
              <h3>Fábrica de Massa em Lote (Bulk Data Factory)</h3>
              <button type="button" class="btn-small" id="btnCloseBulkModal">✕</button>
            </div>
            <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:grid;grid-template-columns:1fr 120px 120px;gap:8px;">
                <input id="bdFilePath" class="kv-input" placeholder="Caminho completo (ex: C:\temp\massa.csv)" />
                <select id="bdFormat" class="select-input"><option value="csv">CSV</option><option value="json">JSON</option><option value="ndjson">NDJSON</option><option value="sql">SQL INSERT</option></select>
                <input id="bdCount" type="number" class="kv-input" min="1" max="100000" value="100" />
              </div>
              <textarea id="bdColumnsJson" class="code-textarea" rows="5">[{"name":"nome","generator":"{{$persona.nome}}"},{"name":"cpf","generator":"{{$persona.cpf}}","unique":true},{"name":"conta","generator":"{{$persona.contaBancaria.formatted}}"}]</textarea>
              <button type="button" id="btnRunBulkExport" class="btn-send">Gerar Arquivo em Streaming</button>
              <button type="button" id="btnCancelBulk" class="btn-small hidden">Cancelar geração</button>
              <div style="display:flex;gap:8px;">
                <input id="bdTable" class="kv-input" style="flex:1;" placeholder="Tabela para inserir no banco do Profile" />
                <button type="button" id="btnRunBulkSeed" class="btn-small">Inserir no banco</button>
              </div>
              <pre id="bdStatusOut" class="code-textarea" style="min-height:60px;"></pre>
            </div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelector('#btnCloseBulkModal').addEventListener('click', () => modal.classList.add('hidden'));
        modal.querySelector('#btnRunBulkSeed').addEventListener('click', async () => {
          const outEl = modal.querySelector('#bdStatusOut');
          try {
            const profile = app.getActiveProfile?.();
            const connection = typeof resolveActiveDbConnection === 'function' ? resolveActiveDbConnection(profile) : null;
            if (!connection) throw new Error('Configure o banco de dados no Profile ativo.');
            const tableName = modal.querySelector('#bdTable').value.trim();
            const count = Number(modal.querySelector('#bdCount').value) || 100;
            const ok = await window.CDO.dialog.confirm({
              title: 'Inserir no banco',
              message: `Inserir ${count} linha(s) na tabela "${tableName}" do Profile ${profile?.name || ''}?`,
              confirmLabel: 'Inserir',
              danger: true
            });
            if (!ok) return;
            const res = await ipc.invoke('pm:datagen:seedTable', {
              profile: { isProduction: profile?.isProduction === true },
              connection,
              tableName,
              columns: JSON.parse(modal.querySelector('#bdColumnsJson').value),
              count,
              customGenerators: state.settings?.customGenerators || []
            });
            outEl.textContent = JSON.stringify(res, null, 2);
          } catch (err) {
            outEl.textContent = `Erro: ${err.message}`;
          }
        });
        modal.querySelector('#btnRunBulkExport').addEventListener('click', async () => {
          const outEl = modal.querySelector('#bdStatusOut');
          const runBtn = modal.querySelector('#btnRunBulkExport');
          const cancelBtn = modal.querySelector('#btnCancelBulk');
          const jobId = `bulk_${Date.now()}`;
          const unsubscribe = window.pm?.sdk?.IPC?.subscribe?.('pm:datagen:progress', (_event, p) => {
            if (p?.jobId === jobId) outEl.textContent = `${p.current} de ${p.total} linhas…`;
          });
          cancelBtn.onclick = () => ipc.invoke('pm:datagen:cancel', { jobId });
          cancelBtn.classList.remove('hidden');
          runBtn.disabled = true;
          try {
            const columns = JSON.parse(modal.querySelector('#bdColumnsJson').value);
            const res = await ipc.invoke('pm:datagen:exportFile', {
              jobId,
              filePath: modal.querySelector('#bdFilePath').value.trim(),
              format: modal.querySelector('#bdFormat').value,
              count: Number(modal.querySelector('#bdCount').value) || 100,
              columns,
              customGenerators: state.settings?.customGenerators || []
            });
            outEl.textContent = JSON.stringify(res, null, 2);
          } catch (err) {
            outEl.textContent = `Erro: ${err.message}`;
          } finally {
            unsubscribe?.();
            cancelBtn.classList.add('hidden');
            runBtn.disabled = false;
          }
        });
      }
      modal.classList.remove('hidden');
    }

    window.CDO.bulkDataUi = { openModal };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initBulkDataUi);
  else window.addEventListener('DOMContentLoaded', initBulkDataUi);
})();
