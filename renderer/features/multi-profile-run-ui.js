(function () {
  'use strict';

  function initMultiProfileRunUi() {
    const app = window.CDO?.app;
    const diffLib = window.CDO?.multiProfileDiff;
    if (!app || !diffLib) return;
    const { state, ipc } = app;

    const slot = document.getElementById('toolsMenuSlot') || document.querySelector('.topbar-actions');
    if (slot && !document.getElementById('btnMultiProfileRun')) {
      const btn = document.createElement('button');
      btn.id = 'btnMultiProfileRun';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = 'Comparar Profiles';
      btn.title = 'Executar Request em 2 Profiles em Paralelo (N-14)';
      btn.addEventListener('click', openModal);
      slot.appendChild(btn);
    }

    function openModal() {
      const tab = app.getActiveTab?.();
      if (!tab) return;
      let modal = document.getElementById('multiProfileModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'multiProfileModal';
        modal.className = 'modal-backdrop hidden';
        modal.innerHTML = `
          <div class="modal modal-large">
            <div class="modal-header">
              <h3>Execução Paralela Multi-Profile</h3>
              <button type="button" class="btn-small" id="btnCloseMultiProf">✕</button>
            </div>
            <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;gap:8px;align-items:center;">
                <select id="mpSelectA" class="select-input"></select>
                <span>×</span>
                <select id="mpSelectB" class="select-input"></select>
                <button type="button" id="btnRunMultiProf" class="btn-send">Disparar Ambos</button>
              </div>
              <pre id="mpDiffOutput" class="code-textarea" style="min-height:220px;max-height:380px;overflow:auto;"></pre>
            </div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelector('#btnCloseMultiProf').addEventListener('click', () => modal.classList.add('hidden'));
        modal.querySelector('#btnRunMultiProf').addEventListener('click', async () => {
          const curTab = app.getActiveTab?.();
          if (!curTab || typeof buildExecutableRequestForProfile !== 'function') return;
          const pA = state.profiles.find((p) => p.id === modal.querySelector('#mpSelectA').value);
          const pB = state.profiles.find((p) => p.id === modal.querySelector('#mpSelectB').value);
          if (!pA || !pB) return;
          const unsafeMethod = !['GET', 'HEAD', 'OPTIONS'].includes(String(curTab.method || 'GET').toUpperCase());
          if (unsafeMethod && (pA.isProduction || pB.isProduction)) {
            const ok = await window.CDO?.dialog?.confirm?.({
              title: 'Profile de Produção selecionado',
              message: `Deseja executar ${curTab.method} incluindo Profile de Produção?`
            });
            if (!ok) return;
          }
          const outEl = modal.querySelector('#mpDiffOutput');
          outEl.textContent = 'Executando em paralelo...';
          const specA = buildExecutableRequestForProfile(curTab, pA);
          const specB = buildExecutableRequestForProfile(curTab, pB);
          const [rA, rB] = await Promise.allSettled([
            ipc.invoke('pm:runtime:request', specA),
            ipc.invoke('pm:runtime:request', specB)
          ]);
          const resA = rA.status === 'fulfilled' ? rA.value : { status: 0, body: rA.reason?.message || 'Erro' };
          const resB = rB.status === 'fulfilled' ? rB.value : { status: 0, body: rB.reason?.message || 'Erro' };
          const summary = diffLib.compareProfileResponses(resA, resB);
          outEl.textContent = JSON.stringify(summary, null, 2);
        });
      }
      const selA = modal.querySelector('#mpSelectA');
      const selB = modal.querySelector('#mpSelectB');
      for (const sel of [selA, selB]) sel.replaceChildren(...(state.profiles || []).map((p) => new Option(p.name || p.id, p.id)));
      if (state.profiles?.length > 1) selB.selectedIndex = 1;
      modal.classList.remove('hidden');
    }

    window.CDO.multiProfileRunUi = { openModal };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initMultiProfileRunUi);
  else window.addEventListener('DOMContentLoaded', initMultiProfileRunUi);
})();
