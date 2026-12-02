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
      pill.style.cssText = entry.changed
        ? 'display:inline-flex; align-items:center; gap:4px; border:1px solid var(--status-warn); background:color-mix(in oklab, var(--status-warn) 16%, transparent); font-family:var(--font-mono, monospace); font-size:var(--text-2xs);'
        : 'display:inline-flex; align-items:center; gap:4px; font-family:var(--font-mono, monospace); font-size:var(--text-2xs);';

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
      unpinBtn.textContent = '×';
      unpinBtn.title = `Desafixar ${entry.path}`;
      unpinBtn.style.cssText = 'padding:0 2px; font-size:var(--text-xs);';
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
      row.style.cssText = [
        'position:absolute;',
        `top:${i * ROW_HEIGHT}px;`,
        'left:0; right:0;',
        `height:${ROW_HEIGHT}px;`,
        `padding-left:${8 + node.depth * 16}px;`,
        'display:flex; align-items:center; gap:8px;',
        'font-family:var(--font-mono, monospace); font-size:var(--text-xs); white-space:nowrap;'
      ].join(' ');

      if (node.collapsible) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn-icon';
        toggle.style.cssText = 'width:16px; height:16px; padding:0; font-size:var(--text-2xs); flex-shrink:0;';
        toggle.textContent = node.collapsed ? '▸' : '▾';
        toggle.addEventListener('click', () => {
          if (collapsedPaths.has(node.path)) collapsedPaths.delete(node.path);
          else collapsedPaths.add(node.path);
          rebuildTreeNodes();
        });
        row.appendChild(toggle);
      } else {
        const spacer = document.createElement('span');
        spacer.style.cssText = 'display:inline-block; width:16px; flex-shrink:0;';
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
      pinBtn.style.cssText = 'font-size:var(--text-2xs); padding:0 4px; opacity:0.65;';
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
      copyBtn.style.cssText = 'font-size:var(--text-2xs); padding:0 4px; opacity:0.65;';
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
    const tableBox = document.getElementById('responseTableContainer');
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
      rebuildTreeNodes();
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
    watchBar.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px; padding:8px 8px; margin-bottom:4px; border:1px solid var(--border-color); border-radius:6px; background:var(--bg-secondary);';
    resTabBody.insertBefore(watchBar, pre);

    const treeContainer = document.createElement('div');
    treeContainer.id = 'resJsonTreeContainer';
    treeContainer.className = 'hidden';
    treeContainer.style.cssText = 'position:relative; flex:1; min-height:220px; overflow:auto; border:1px solid var(--border-color); border-radius:6px; background:var(--bg-primary);';
    const treeInner = document.createElement('div');
    treeInner.id = 'resJsonTreeInner';
    treeInner.style.cssText = 'position:relative; width:100%;';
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
