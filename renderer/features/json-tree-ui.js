(function () {
  'use strict';

  const ROW_HEIGHT = 22;
  const OVERSCAN = 12;
  const AUTO_TREE_BYTES = 2 * 1024 * 1024;

  let treeActive = false;
  let flatNodes = [];
  let currentParsed = null;
  const collapsedPaths = new Set();
  const prevPinnedByTab = new Map();

  function getValueClass(type) {
    if (type === 'string') return 'json-string';
    if (type === 'number') return 'json-number';
    if (type === 'boolean') return 'json-boolean';
    if (type === 'null') return 'json-null';
    return 'json-punct';
  }

  function renderWatchBar(tab, parsed) {
    const bar = document.getElementById('resPinnedWatchBar');
    const jsonTree = window.CDO?.jsonTree;
    if (!bar || !jsonTree) return;

    const pinned = Array.isArray(tab?.pinnedJsonPaths) ? tab.pinnedJsonPaths : [];
    if (pinned.length === 0 || parsed === undefined) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }

    const prevMap = prevPinnedByTab.get(tab.id) || {};
    const entries = jsonTree.extractPinnedValues(parsed, pinned, prevMap);
    const nextMap = {};
    for (const e of entries) nextMap[e.path] = e.formatted;
    prevPinnedByTab.set(tab.id, nextMap);

    bar.classList.remove('hidden');
    bar.innerHTML = '';

    for (const entry of entries) {
      const pill = document.createElement('span');
      pill.className = 'badge watch-pill';
      pill.classList.toggle('is-changed', Boolean(entry.changed));

      const shortPath = entry.path.replace(/^\$\./, '');
      const text = entry.changed
        ? `${shortPath}: ${entry.formatted} (antes: ${entry.prevFormatted})`
        : `${shortPath}: ${entry.formatted}`;

      const lbl = document.createElement('span');
      lbl.textContent = text;
      pill.appendChild(lbl);

      const unpinBtn = document.createElement('button');
      unpinBtn.type = 'button';
      unpinBtn.className = 'btn-icon';
      unpinBtn.innerHTML = window.CDO?.icons?.svg?.('x', 12) || '';
      unpinBtn.setAttribute('aria-label', `Desafixar ${entry.path}`);
      unpinBtn.title = `Desafixar ${entry.path}`;
      unpinBtn.classList.add('s-p-0-3xs', 's-fs-xs');
      unpinBtn.addEventListener('click', () => {
        tab.pinnedJsonPaths = (tab.pinnedJsonPaths || []).filter((p) => p !== entry.path);
        window.CDO?.app?.syncTabBackToCollectionItem?.(tab);
        window.CDO?.app?.saveSessionState?.();
        renderWatchBar(tab, currentParsed);
      });
      pill.appendChild(unpinBtn);
      bar.appendChild(pill);
    }
  }

  function renderVisibleTreeSlice() {
    const container = document.getElementById('resJsonTreeContainer');
    const inner = document.getElementById('resJsonTreeInner');
    const app = window.CDO?.app;
    const tab = app?.getActiveTab?.();
    if (!container || !inner || !treeActive) return;

    const totalHeight = flatNodes.length * ROW_HEIGHT;
    inner.style.height = `${totalHeight}px`;

    const scrollTop = container.scrollTop || 0;
    const viewHeight = container.clientHeight || 400;
    const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const endIdx = Math.min(flatNodes.length, Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + OVERSCAN);

    inner.innerHTML = '';
    for (let i = startIdx; i < endIdx; i++) {
      const node = flatNodes[i];
      const row = document.createElement('div');
      row.className = 'json-tree-row';
      row.style.top = `${i * ROW_HEIGHT}px`;
      row.style.height = `${ROW_HEIGHT}px`;
      row.style.paddingLeft = `${8 + node.depth * 16}px`;

      if (node.collapsible) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn-icon';
        toggle.classList.add('s-w-16', 's-h-16', 's-p-0', 's-fs-2xs', 's-shrink-0');
        toggle.innerHTML = window.CDO?.icons?.svg?.(node.collapsed ? 'chevron-right' : 'chevron-down', 12) || '';
        toggle.setAttribute('aria-label', node.collapsed ? 'Expandir' : 'Recolher');
        toggle.setAttribute('aria-expanded', String(!node.collapsed));
        toggle.addEventListener('click', () => {
          if (collapsedPaths.has(node.path)) collapsedPaths.delete(node.path);
          else collapsedPaths.add(node.path);
          rebuildTreeNodes();
        });
        row.appendChild(toggle);
      } else {
        const spacer = document.createElement('span');
        spacer.classList.add('s-d-inline-block', 's-w-16', 's-shrink-0');
        row.appendChild(spacer);
      }

      const keySpan = document.createElement('span');
      keySpan.className = 'json-key';
      keySpan.textContent = node.key;
      row.appendChild(keySpan);

      const colon = document.createElement('span');
      colon.className = 'json-punct';
      colon.textContent = ':';
      row.appendChild(colon);

      const valSpan = document.createElement('span');
      valSpan.className = getValueClass(node.valueType);
      valSpan.textContent = node.preview;
      row.appendChild(valSpan);

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'btn-icon json-tree-hover-btn';
      pinBtn.textContent = 'Fixar';
      pinBtn.title = `Fixar ${node.path} na Watch Bar`;
      pinBtn.classList.add('s-fs-2xs', 's-p-0-2xs', 's-op-0-65');
      pinBtn.addEventListener('click', () => {
        if (!tab) return;
        tab.pinnedJsonPaths = Array.isArray(tab.pinnedJsonPaths) ? tab.pinnedJsonPaths : [];
        if (!tab.pinnedJsonPaths.includes(node.path)) {
          tab.pinnedJsonPaths.push(node.path);
          app?.syncTabBackToCollectionItem?.(tab);
          app?.saveSessionState?.();
        }
        renderWatchBar(tab, currentParsed);
      });
      row.appendChild(pinBtn);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-icon json-tree-hover-btn';
      copyBtn.innerHTML = window.CDO?.icons?.svg?.('copy', 12) || 'Copiar';
      copyBtn.setAttribute('aria-label', 'Copiar');
      copyBtn.title = `Copiar caminho e valor (${node.path})`;
      copyBtn.classList.add('s-fs-2xs', 's-p-0-2xs', 's-op-0-65');
      copyBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(`${node.path}: ${node.preview}`);
      });
      row.appendChild(copyBtn);

      inner.appendChild(row);
    }
  }

  function rebuildTreeNodes() {
    const jsonTree = window.CDO?.jsonTree;
    if (!jsonTree || currentParsed === undefined) return;
    flatNodes = jsonTree.buildFlatTree(currentParsed, collapsedPaths);
    renderVisibleTreeSlice();
  }

  function setTreeVisible(visible) {
    treeActive = Boolean(visible);
    const btnTree = document.getElementById('btnViewJsonTree');
    const container = document.getElementById('resJsonTreeContainer');
    const pre = document.getElementById('responseBodyPre');
    const tableBox = document.getElementById('responseTableWrap');
    if (btnTree) btnTree.classList.toggle('active', treeActive);
    if (container) container.classList.toggle('hidden', !treeActive);
    if (treeActive) {
      if (pre) pre.classList.add('hidden');
      if (tableBox) tableBox.classList.add('hidden');
      document.getElementById('btnViewPretty')?.classList.remove('active');
      document.getElementById('btnViewRaw')?.classList.remove('active');
      document.getElementById('btnViewTable')?.classList.remove('active');
      rebuildTreeNodes();
    } else if (pre && !tableBox?.classList.contains('hidden')) {
      // table is active
    } else if (pre) {
      pre.classList.remove('hidden');
    }
  }

  function onResponseRendered() {
    const app = window.CDO?.app;
    const tab = app?.getActiveTab?.();
    const bodyStr = tab?.response?.body;

    currentParsed = undefined;
    flatNodes = [];

    if (typeof bodyStr === 'string' && bodyStr.trim()) {
      try {
        currentParsed = JSON.parse(bodyStr);
      } catch {
        currentParsed = undefined;
      }
    }

    renderWatchBar(tab, currentParsed);

    if (currentParsed !== undefined && (tab?.response?.sizeBytes || 0) > AUTO_TREE_BYTES) {
      setTreeVisible(true);
    } else if (treeActive && currentParsed !== undefined) {
      // O render da resposta volta a mostrar o <pre>: reaplica a árvore.
      setTreeVisible(true);
    } else if (treeActive) {
      setTreeVisible(false);
    }
  }

  function initJsonTreeUi() {
    const btnGroup = document.querySelector('.res-body-toolbar .btn-group');
    const resTabBody = document.getElementById('res-tab-body');
    const pre = document.getElementById('responseBodyPre');
    if (!btnGroup || !resTabBody || !pre || document.getElementById('btnViewJsonTree')) return;

    const btn = document.createElement('button');
    btn.id = 'btnViewJsonTree';
    btn.type = 'button';
    btn.className = 'btn-toggle';
    btn.textContent = 'Árvore';
    btn.title = 'Árvore JSON virtualizada + Pin de Campos';
    btnGroup.appendChild(btn);

    const watchBar = document.createElement('div');
    watchBar.id = 'resPinnedWatchBar';
    watchBar.className = 'hidden';
    watchBar.classList.add('json-watch-bar');
    resTabBody.insertBefore(watchBar, pre);

    const treeContainer = document.createElement('div');
    treeContainer.id = 'resJsonTreeContainer';
    treeContainer.className = 'hidden';
    treeContainer.classList.add('json-tree-container');
    const treeInner = document.createElement('div');
    treeInner.id = 'resJsonTreeInner';
    treeInner.classList.add('s-position-relative', 's-w-100');
    treeContainer.appendChild(treeInner);
    resTabBody.insertBefore(treeContainer, pre);

    treeContainer.addEventListener('scroll', renderVisibleTreeSlice);

    btn.addEventListener('click', () => {
      if (currentParsed === undefined) return;
      setTreeVisible(!treeActive);
    });

    ['btnViewPretty', 'btnViewRaw', 'btnViewTable'].forEach((id) => {
      document.getElementById(id)?.addEventListener('click', () => {
        if (treeActive) setTreeVisible(false);
      });
    });

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('response:rendered', onResponseRendered);
      window.CDO.hookBus.on('tab:activated', onResponseRendered);
    }
    onResponseRendered();
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initJsonTreeUi);
  } else {
    window.addEventListener('DOMContentLoaded', initJsonTreeUi);
  }
})();
