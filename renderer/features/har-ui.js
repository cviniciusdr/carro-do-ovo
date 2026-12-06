(function () {
  'use strict';

  // Diálogo de opções do import. Resolve null quando cancelado.
  function askImportOptions() {
    return new Promise((resolve) => {
      const box = (id, label, checked) =>
        `<label class="check-row"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} /> ${label}</label>`;
      const dlg = document.createElement('dialog');
      dlg.className = 'modal';
      dlg.setAttribute('aria-label', 'Importar HAR');
      dlg.innerHTML = `
        <form method="dialog" class="modal-body s-d-flex s-dir-column s-gap-xs">
          <h3>Importar HAR</h3>
          ${box('harGroup', 'Agrupar em pastas por host', true)}
          ${box('harStatic', 'Ignorar arquivos estáticos (imagens, CSS, JS, fontes)', true)}
          ${box('harDedupe', 'Remover requisições repetidas', true)}
          ${box('harExamples', 'Salvar as respostas como exemplos', false)}
          ${box('harKeep', 'Manter credenciais (tokens, cookies, senhas)', false)}
          <label for="harHost">Só este host (opcional):</label>
          <input id="harHost" type="text" class="text-input" />
          <div class="chain-actions">
            <button value="ok" class="btn-send">Importar</button>
            <button value="cancel" class="btn-small">Cancelar</button>
          </div>
        </form>`;
      document.body.appendChild(dlg);
      dlg.addEventListener('close', () => {
        const checked = (id) => dlg.querySelector(`#${id}`).checked;
        const options = dlg.returnValue === 'ok'
          ? {
              groupByHost: checked('harGroup'),
              skipStatic: checked('harStatic'),
              dedupe: checked('harDedupe'),
              withExamples: checked('harExamples'),
              keepCredentials: checked('harKeep'),
              hostFilter: dlg.querySelector('#harHost').value.trim()
            }
          : null;
        dlg.remove();
        resolve(options);
      });
      dlg.showModal();
    });
  }

  function exportHistory() {
    const state = window.CDO?.app?.state;
    if (!state) return;
    const tabs = document.getElementById('histGlobalToggle')?.checked
      ? state.tabs || []
      : [window.CDO.app.getActiveTab?.()].filter(Boolean);
    const entries = tabs.flatMap((t) => t.history || []);
    if (!entries.length) {
      window.CDO?.toast?.show({ message: 'Histórico vazio: nada para exportar.', type: 'warn' });
      return;
    }
    const secrets = [...(state.profiles || []), ...(state.collections || [])]
      .flatMap((p) => p.variables || [])
      .filter((v) => v.secret && v.value)
      .map((v) => v.value);
    const blob = new Blob([window.CDO.har.toHar(entries, { secrets })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'historico.har';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  window.CDO = window.CDO || {};
  window.CDO.harUi = { askImportOptions, exportHistory };
  document.getElementById('btnExportHar')?.addEventListener('click', exportHistory);
})();
