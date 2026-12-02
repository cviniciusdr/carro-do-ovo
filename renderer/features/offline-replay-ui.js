(function () {
  'use strict';

  function updateOfflinePill() {
    const app = window.CDO?.app;
    const btn = document.getElementById('btnToggleOfflineReplay');
    if (!app || !btn) return;
    const active = Boolean(app.state?.settings?.offlineReplayMode);
    btn.textContent = active ? 'Modo Offline Ativo' : 'Modo Offline';
    btn.style.borderColor = active ? 'var(--status-warn)' : '';
    btn.style.color = active ? 'var(--status-warn)' : '';
  }

  function handleRequestCompleted({ tab, response }) {
    const app = window.CDO?.app;
    const or = window.CDO?.offlineReplay;
    if (!app || !or || !tab || !response || response.offlineReplay) return;
    if (!tab.collectionId || !tab.collectionItemId) return;

    const col = app.state?.collections?.find((c) => c.id === tab.collectionId);
    if (!col || col.autoRecordOffline !== true || !Array.isArray(col.items)) return;

    const item = col.items.find((it) => it.id === tab.collectionItemId);
    if (!item) return;

    if (or.upsertOfflineSnapshot(item, response)) {
      app.persistStore?.('collections');
    }
  }

  function injectAutoRecordButtons() {
    const app = window.CDO?.app;
    if (!app?.state?.collections) return;

    document.querySelectorAll('.collection-header').forEach((headerEl) => {
      const colId = headerEl.getAttribute('data-col-id');
      const popover = headerEl.querySelector('.cdo-menu-popover');
      if (!colId || !popover || popover.querySelector('.btn-toggle-auto-record')) return;

      const col = app.state.collections.find((c) => c.id === colId);
      if (!col) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-small btn-toggle-auto-record';
      btn.textContent = col.autoRecordOffline ? 'Auto-Record: ON' : 'Auto-Record: OFF';
      btn.addEventListener('click', () => {
        col.autoRecordOffline = !col.autoRecordOffline;
        btn.textContent = col.autoRecordOffline ? 'Auto-Record: ON' : 'Auto-Record: OFF';
        app.persistStore?.('collections');
        window.CDO?.toast?.show?.({
          message: `Auto-Record Offline ${col.autoRecordOffline ? 'ativado' : 'desativado'} para "${col.name}".`,
          type: 'info'
        });
      });
      popover.appendChild(btn);
    });
  }

  function initOfflineReplayUi() {
    const host = document.getElementById('statusMessage')?.parentElement || document.querySelector('.statusbar');
    if (host && !document.getElementById('btnToggleOfflineReplay')) {
      const btn = document.createElement('button');
      btn.id = 'btnToggleOfflineReplay';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = 'Modo Offline';
      btn.title = 'Alternar Modo Replay Offline (responde localmente usando snapshots 2xx gravados)';
      host.appendChild(btn);

      btn.addEventListener('click', () => {
        const app = window.CDO?.app;
        if (!app?.state) return;
        app.state.settings = app.state.settings || {};
        app.state.settings.offlineReplayMode = !app.state.settings.offlineReplayMode;
        app.persistStore?.('settings');
        updateOfflinePill();
      });
      updateOfflinePill();
    }

    const colList = document.getElementById('collectionsList');
    if (colList) {
      const obs = new MutationObserver(injectAutoRecordButtons);
      obs.observe(colList, { childList: true, subtree: true });
      injectAutoRecordButtons();
    }

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('request:completed', handleRequestCompleted);
    }
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initOfflineReplayUi);
  } else {
    window.addEventListener('DOMContentLoaded', initOfflineReplayUi);
  }
})();
