'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_ENV_BYTES = 512 * 1024;

function parseEnvContent(text) {
  const vars = {};
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) continue;
    let val = withoutExport.slice(eqIdx + 1).trim();

    if ((val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2) ||
        (val.startsWith('`') && val.endsWith('`') && val.length >= 2)) {
      const quote = val[0];
      val = val.slice(1, -1);
      if (quote === '"') {
        val = val
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }
    vars[key] = val;
  }
  return vars;
}

function readEnvFiles(filePaths = []) {
  const merged = {};
  const files = [];
  for (const rawPath of filePaths || []) {
    const p = String(rawPath || '').trim();
    if (!p) continue;
    const resolved = path.resolve(p);
    if (!fs.existsSync(resolved)) {
      files.push({ path: p, resolvedPath: resolved, exists: false, count: 0 });
      continue;
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      files.push({ path: p, resolvedPath: resolved, exists: false, count: 0, error: 'Não é um arquivo' });
      continue;
    }
    if (stat.size > MAX_ENV_BYTES) {
      files.push({ path: p, resolvedPath: resolved, exists: true, count: 0, error: 'Arquivo excede 512 KB' });
      continue;
    }
    const parsed = parseEnvContent(fs.readFileSync(resolved, 'utf8'));
    Object.assign(merged, parsed);
    files.push({ path: p, resolvedPath: resolved, exists: true, count: Object.keys(parsed).length });
  }
  return { ok: true, vars: merged, files };
}

function createEnvWatcher({ broadcast = () => {} } = {}) {
  const watchersByProfile = new Map();
  const timersByProfile = new Map();

  function clearProfile(profileId) {
    const timer = timersByProfile.get(profileId);
    if (timer) {
      clearTimeout(timer);
      timersByProfile.delete(profileId);
    }
    const list = watchersByProfile.get(profileId) || [];
    for (const w of list) {
      try { w.close(); } catch {}
    }
    watchersByProfile.delete(profileId);
  }

  function watchProfile(profileId, filePaths = []) {
    if (!profileId) return { ok: false, error: 'profileId obrigatório' };
    clearProfile(profileId);
    const paths = (filePaths || []).map((p) => String(p || '').trim()).filter(Boolean);
    const initial = readEnvFiles(paths);

    const watchers = [];
    const scheduleReload = () => {
      const prev = timersByProfile.get(profileId);
      if (prev) clearTimeout(prev);
      const t = setTimeout(() => {
        timersByProfile.delete(profileId);
        const res = readEnvFiles(paths);
        broadcast('pm:envfile:changed', { profileId, vars: res.vars, files: res.files });
      }, 150);
      timersByProfile.set(profileId, t);
    };

    for (const p of paths) {
      const resolved = path.resolve(p);
      if (!fs.existsSync(resolved)) continue;
      try {
        const w = fs.watch(resolved, { persistent: false }, scheduleReload);
        watchers.push(w);
      } catch {}
    }
    watchersByProfile.set(profileId, watchers);
    return { ok: true, profileId, vars: initial.vars, files: initial.files, watching: watchers.length };
  }

  function stop() {
    for (const pid of Array.from(watchersByProfile.keys())) {
      clearProfile(pid);
    }
    return { ok: true };
  }

  function status() {
    return { ok: true, watchedProfiles: watchersByProfile.size };
  }

  return {
    parseEnvContent,
    readFiles: readEnvFiles,
    watchProfile,
    clearProfile,
    stop,
    status
  };
}

module.exports = {
  parseEnvContent,
  readEnvFiles,
  createEnvWatcher
};
