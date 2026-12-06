(function () {
  'use strict';

  function initCustomGeneratorsUi() {
    const app = window.CDO?.app;
    const lib = window.CDO?.customGenerators;
    if (!app || !lib) return;
    const { state, ipc, persistStore } = app;

    function syncFromState() {
      lib.setWorkspaceDefinitions(state.settings?.customGenerators || []);
      for (const c of state.collections || []) {
        if (Array.isArray(c.customGenerators)) {
          lib.setCollectionDefinitions(c.id, c.customGenerators);
        }
      }
    }
    syncFromState();

    const slot = document.getElementById('toolsMenuSlot') || document.querySelector('.topbar-actions');
    if (slot && !document.getElementById('btnOpenCustomGenerators')) {
      const btn = document.createElement('button');
      btn.id = 'btnOpenCustomGenerators';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = 'Geradores';
      btn.title = 'Estúdio de Geradores de Massa Customizados (N-33)';
      btn.addEventListener('click', openModal);
      slot.appendChild(btn);
    }

    function openModal() {
      let modal = document.getElementById('customGeneratorsModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'customGeneratorsModal';
        modal.className = 'modal-backdrop hidden';
        modal.innerHTML = `
          <div class="modal modal-large">
            <div class="modal-header">
              <h3>Estúdio de Geradores Customizados</h3>
              <button type="button" class="btn-small" id="btnCloseCustomGen">✕</button>
            </div>
            <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:grid;grid-template-columns:1fr 140px;gap:8px;">
                <input id="cgTokenInput" class="kv-input" placeholder="$minhaMatricula" />
                <select id="cgModeSelect" class="select-input">
                  <option value="mask">Máscara + DV</option>
                  <option value="weighted">Lista Ponderada</option>
                  <option value="composite">Objeto Composto</option>
                  <option value="js">Função JS (vm)</option>
                </select>
              </div>
              <textarea id="cgSpecInput" class="code-textarea" rows="4" placeholder="MAT-#{YYYY}-#{000000}-#{DV:mod11:2..9}"></textarea>
              <div style="display:flex;gap:8px;">
                <button type="button" id="btnCgPreview" class="btn-small">Gerar 5 Amostras</button>
                <button type="button" id="btnCgSave" class="btn-send">Salvar no Workspace</button>
              </div>
              <pre id="cgPreviewOut" class="code-textarea" style="min-height:80px;max-height:160px;overflow:auto;"></pre>
              <div id="cgSavedList" style="max-height:140px;overflow:auto;font-size:12px;"></div>
            </div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelector('#btnCloseCustomGen').addEventListener('click', () => modal.classList.add('hidden'));
        modal.querySelector('#btnCgPreview').addEventListener('click', async () => {
          const def = readForm();
          const outEl = modal.querySelector('#cgPreviewOut');
          if (def.mode === 'js') {
            const res = await ipc.invoke('pm:generators:evalJs', { code: def.code, count: 5 }).catch(() => null);
            outEl.textContent = res?.ok ? res.samples.join('\n') : `Erro: ${res?.error || 'falha'}`;
          } else {
            const fn = lib.createCustomGeneratorFn(def);
            outEl.textContent = Array.from({ length: 5 }, () => fn()).join('\n');
          }
        });
        modal.querySelector('#btnCgSave').addEventListener('click', async () => {
          const def = readForm();
          if (!def.token) return;
          state.settings = state.settings || {};
          const list = Array.isArray(state.settings.customGenerators) ? state.settings.customGenerators : [];
          const idx = list.findIndex((x) => x.token === def.token);
          if (idx >= 0) list[idx] = def;
          else list.push(def);
          state.settings.customGenerators = list;
          syncFromState();
          await persistStore('settings');
          renderSaved(modal);
          window.CDO?.toast?.show?.({ message: `Gerador ${def.token} salvo!`, type: 'success' });
        });
      }
      function readForm() {
        const rawTok = modal.querySelector('#cgTokenInput').value.trim();
        const token = rawTok ? (rawTok.startsWith('$') ? rawTok : `$${rawTok}`) : '';
        const mode = modal.querySelector('#cgModeSelect').value;
        const spec = modal.querySelector('#cgSpecInput').value;
        if (mode === 'mask') return { token, mode, pattern: spec };
        if (mode === 'weighted') {
          const items = spec.split(/\r?\n/).filter(Boolean).map((line) => {
            const [value, w] = line.split('|');
            return { value: (value || '').trim(), weight: Number(w) || 1 };
          });
          return { token, mode, items };
        }
        if (mode === 'composite') return { token, mode, template: spec };
        return { token, mode: 'js', code: spec };
      }
      renderSaved(modal);
      modal.classList.remove('hidden');
    }

    function renderSaved(modal) {
      const box = modal.querySelector('#cgSavedList');
      const defs = lib.getDefinitions(app.getActiveTab?.()?.collectionId);
      box.textContent = defs.length ? `Ativos: ${defs.map((d) => d.token).join(', ')}` : 'Nenhum gerador customizado salvo.';
    }

    window.CDO.customGeneratorsUi = { openModal, syncFromState };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initCustomGeneratorsUi);
  else window.addEventListener('DOMContentLoaded', initCustomGeneratorsUi);
})();
