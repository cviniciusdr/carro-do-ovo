(function () {
  'use strict';

  function initEnvSyncUi() {
    const app = window.CDO?.app;
    if (!app) return;
    const { state, ipc, persistStore } = app;
    state.runtimeEnvFileVars = state.runtimeEnvFileVars || {};

    if (typeof ipc?.subscribe === 'function') {
      ipc.subscribe('pm:envfile:changed', (_event, payload) => {
        if (!payload?.profileId) return;
        state.runtimeEnvFileVars[payload.profileId] = payload.vars || {};
        if (typeof window.applyActiveProfileContour === 'function') window.applyActiveProfileContour();
      });
    }

    async function syncAllProfilesEnvFiles() {
      for (const p of state.profiles || []) {
        if (Array.isArray(p.envFiles) && p.envFiles.length > 0) {
          const res = await ipc.invoke('pm:envfile:watch', { profileId: p.id, paths: p.envFiles }).catch(() => null);
          if (res?.ok) state.runtimeEnvFileVars[p.id] = res.vars || {};
        }
      }
    }

    async function pickAndAttachEnvFile(profileId) {
      const profile = (state.profiles || []).find((p) => p.id === profileId);
      if (!profile) return null;
      const picked = await ipc.invoke('pm:envfile:pick').catch(() => null);
      if (!picked?.ok || !Array.isArray(picked.paths) || picked.paths.length === 0) return null;
      profile.envFiles = [...new Set([...(profile.envFiles || []), ...picked.paths])];
      await persistStore('profiles');
      const res = await ipc.invoke('pm:envfile:watch', { profileId: profile.id, paths: profile.envFiles }).catch(() => null);
      if (res?.ok) state.runtimeEnvFileVars[profile.id] = res.vars || {};
      window.CDO?.toast?.show?.({ message: `.env vinculado (${picked.paths.length} arquivo(s))`, type: 'success' });
      return res;
    }

    syncAllProfilesEnvFiles();

    window.CDO = window.CDO || {};
    window.CDO.envSync = {
      syncAllProfilesEnvFiles,
      pickAndAttachEnvFile
    };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initEnvSyncUi);
  else window.addEventListener('DOMContentLoaded', initEnvSyncUi);
})();
