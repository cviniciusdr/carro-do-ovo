(function () {
  'use strict';

  const app = () => window.CDO?.app || null;

  function currentItem() {
    const a = app();
    const tab = a?.getActiveTab?.();
    const col = a?.state?.collections?.find((c) => c.id === tab?.collectionId);
    const item = (col?.items || []).find((it) => it.id === tab?.collectionItemId);
    return { col, item };
  }

  async function save() {
    await app()?.persistStore?.('collections');
    render();
  }

  function button(label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-small';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function render() {
    const list = document.getElementById('examplesList');
    const preview = document.getElementById('examplePreviewPre');
    if (!list || !preview) return;
    const { col, item } = currentItem();
    const examples = Array.isArray(item?.mockExamples) ? item.mockExamples : [];
    const badge = document.getElementById('badgeReqExamples');
    if (badge) badge.textContent = examples.length ? String(examples.length) : '';
    list.innerHTML = '';
    preview.classList.add('hidden');

    if (!examples.length) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = item
        ? 'Nenhum exemplo. Envie a request e use o botão Exemplo na resposta.'
        : 'Salve a requisição em uma Collection para guardar exemplos.';
      list.appendChild(hint);
      return;
    }

    examples.forEach((ex, index) => {
      const row = document.createElement('div');
      row.className = 'kv-row';
      row.classList.add('s-d-flex', 's-ai-center', 's-gap-xs');

      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'defaultExample';
      radio.checked = Boolean(ex.isDefault);
      radio.setAttribute('aria-label', `Usar ${ex.name} como padrão do Mock`);
      radio.addEventListener('change', () => {
        examples.forEach((other) => { other.isDefault = other === ex; });
        save();
      });

      const name = document.createElement('input');
      name.type = 'text';
      name.className = 'text-input';
      name.value = ex.name || '';
      name.setAttribute('aria-label', 'Nome do exemplo');
      name.addEventListener('change', () => {
        ex.name = name.value.trim() || ex.name;
        save();
      });

      const meta = document.createElement('span');
      meta.className = 'badge';
      const date = ex.savedAt ? new Date(ex.savedAt).toLocaleDateString() : '—';
      meta.textContent = `${ex.status} · ${new TextEncoder().encode(ex.body || '').length} B · ${date}`;

      row.append(radio, name, meta,
        button('Ver', () => {
          preview.textContent = ex.body || '(sem body)';
          preview.classList.remove('hidden');
        }),
        button('Apagar', () => {
          window.CDO?.trash?.remove({
            type: 'mockExample',
            item: ex,
            origin: { collectionId: col.id, itemId: item.id, index }
          }).then(render);
        }));
      list.appendChild(row);
    });
  }

  function init() {
    const subtabs = document.querySelector('.request-editor .subtabs');
    const editorEl = document.querySelector('.request-editor');
    if (!subtabs || !editorEl || subtabs.querySelector('[data-req-tab="examples"]')) return;

    const tabBtn = document.createElement('button');
    tabBtn.className = 'subtab';
    tabBtn.setAttribute('data-req-tab', 'examples');
    tabBtn.innerHTML = 'Exemplos <span id="badgeReqExamples" class="badge"></span>';
    subtabs.appendChild(tabBtn);

    const pane = document.createElement('div');
    pane.id = 'req-tab-examples';
    pane.className = 'req-tab-pane';
    pane.innerHTML = `
      <div class="pane-header"><span>Exemplos salvos (o marcado é a resposta padrão do Mock)</span></div>
      <div id="examplesList" class="kv-table s-mb-xs"></div>
      <pre id="examplePreviewPre" class="response-pre hidden"></pre>
    `;
    editorEl.appendChild(pane);

    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.request-editor .subtab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.request-editor .req-tab-pane').forEach((p) => p.classList.remove('active'));
      tabBtn.classList.add('active');
      pane.classList.add('active');
      render();
    });

    window.CDO?.hookBus?.on('tab:activated', render);
    window.CDO.examples = { render };
    render();
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', init);
  } else {
    window.addEventListener('DOMContentLoaded', init);
  }
})();
