(function () {
  'use strict';

  function openDoctorModal() {
    const modal = document.getElementById('profileDoctorModal');
    if (!modal) return;
    renderMatrix();
    modal.classList.remove('hidden');
  }

  function closeDoctorModal() {
    document.getElementById('profileDoctorModal')?.classList.add('hidden');
  }

  function renderMatrix(connectivityMap = {}) {
    const app = window.CDO?.app;
    const doctor = window.CDO?.profileDoctor;
    const summaryEl = document.getElementById('profileDoctorSummary');
    const tableHost = document.getElementById('profileDoctorTableHost');
    if (!app || !doctor || !summaryEl || !tableHost) return;

    const profiles = Array.isArray(app.state?.profiles) ? app.state.profiles : [];
    const collections = Array.isArray(app.state?.collections) ? app.state.collections : [];
    const tabs = Array.isArray(app.state?.tabs) ? app.state.tabs : [];

    const report = doctor.buildProfileMatrix(profiles, collections, { tabs });
    const missingTotal = Object.values(report.missingByProfile).reduce((acc, arr) => acc + arr.length, 0);

    summaryEl.innerHTML = '';
    const pills = [
      { label: `Variáveis faltantes: ${missingTotal}`, cls: missingTotal > 0 ? 'test-badge-fail' : 'test-badge-pass' },
      { label: `JWTs expirados: ${report.expiredJwtVars.length}`, cls: report.expiredJwtVars.length > 0 ? 'test-badge-fail' : 'test-badge-pass' },
      { label: `Variáveis órfãs: ${report.orphanKeys.length}`, cls: 'badge' }
    ];
    for (const p of pills) {
      const span = document.createElement('span');
      span.className = p.cls;
      span.textContent = p.label;
      summaryEl.appendChild(span);
    }

    tableHost.innerHTML = '';
    if (profiles.length === 0) {
      tableHost.innerHTML = '<div class="empty-hint">Nenhum Profile cadastrado.</div>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'res-table';
    table.style.cssText = 'width:100%; border-collapse:collapse; font-size:var(--text-xs);';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const thKey = document.createElement('th');
    thKey.textContent = 'Chave';
    thKey.style.textAlign = 'left';
    thKey.style.padding = '6px';
    headRow.appendChild(thKey);

    for (const prof of profiles) {
      const th = document.createElement('th');
      th.style.cssText = 'text-align:left; padding:8px;';
      const conn = connectivityMap[prof.id];
      th.textContent = conn ? `${prof.name} (${conn})` : prof.name;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (report.keys.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = profiles.length + 1;
      td.textContent = 'Nenhuma variável encontrada nos Profiles ou Collections.';
      td.style.padding = '10px';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const key of report.keys) {
        const tr = document.createElement('tr');
        const tdKey = document.createElement('td');
        tdKey.style.cssText = 'padding:8px; font-family:var(--font-mono, monospace); font-weight:600; border-top:1px solid var(--border-color);';
        tdKey.textContent = report.orphanKeys.includes(key) ? `${key} (órfã)` : key;
        tr.appendChild(tdKey);

        for (const prof of profiles) {
          const td = document.createElement('td');
          td.style.cssText = 'padding:8px; border-top:1px solid var(--border-color);';
          const cell = report.matrix[key]?.[prof.id];
          if (!cell || !cell.defined) {
            td.style.background = 'color-mix(in oklab, var(--status-err) 12%, transparent)';
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'btn-small';
            addBtn.textContent = '+ Criar';
            addBtn.addEventListener('click', () => {
              prof.variables = Array.isArray(prof.variables) ? prof.variables : [];
              prof.variables.push({ key, value: '', secret: false, enabled: true });
              app.persistStore?.('profiles');
              app.renderAll?.();
              renderMatrix(connectivityMap);
            });
            td.appendChild(addBtn);
          } else {
            const wrap = document.createElement('div');
            wrap.style.cssText = 'display:flex; align-items:center; gap:4px;';
            const input = document.createElement('input');
            input.type = cell.secret ? 'password' : 'text';
            input.className = 'kv-input';
            input.style.flex = '1';
            const targetVar = (prof.variables || []).find((v) => v && v.key === key && v.enabled !== false);
            input.value = targetVar ? String(targetVar.value ?? '') : '';
            input.addEventListener('change', () => {
              if (targetVar) {
                targetVar.value = input.value;
                app.persistStore?.('profiles');
                renderMatrix(connectivityMap);
              }
            });
            wrap.appendChild(input);

            if (cell.secret) {
              const eyeBtn = document.createElement('button');
              eyeBtn.type = 'button';
              eyeBtn.className = 'btn-icon';
              eyeBtn.innerHTML = window.CDO?.icons?.svg?.('eye', 13) || 'Ver';
            eyeBtn.setAttribute('aria-label', 'Mostrar valor');
              eyeBtn.title = 'Mostrar/ocultar segredo';
              eyeBtn.addEventListener('click', () => {
                input.type = input.type === 'password' ? 'text' : 'password';
              });
              wrap.appendChild(eyeBtn);
            }

            const isExpired = report.expiredJwtVars.some((e) => e.profileId === prof.id && e.key === key);
            if (isExpired) {
              const expBadge = document.createElement('span');
              expBadge.className = 'test-badge-fail';
              expBadge.textContent = 'JWT Expirado';
              wrap.appendChild(expBadge);
            }
            td.appendChild(wrap);
          }
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    }
    table.appendChild(tbody);
    tableHost.appendChild(table);
  }

  async function runConnectivityCheck() {
    const app = window.CDO?.app;
    const ipc = app?.ipc;
    if (!app || !ipc?.invoke) return;
    const profiles = Array.isArray(app.state?.profiles) ? app.state.profiles : [];
    const results = {};

    for (const prof of profiles) {
      const baseVar = (prof.variables || []).find(
        (v) => v && v.enabled !== false && /^(base_url|baseUrl|host|url)$/i.test(String(v.key || ''))
      );
      const checks = [];
      if (baseVar?.value && /^https?:\/\//i.test(String(baseVar.value).trim())) {
        try {
          const res = await ipc.invoke('pm:runtime:request', {
            method: 'HEAD',
            url: String(baseVar.value).trim(),
            timeoutMs: 4000
          });
          if (res?.ok && res.status > 0) {
            checks.push(`✓ OK (${res.timeMs}ms)`);
          } else {
            checks.push('✕ Falha HTTP');
          }
        } catch {
          checks.push('✕ Falha HTTP');
        }
      }
      if (prof.database?.enabled) {
        try {
          const dbRes = await ipc.invoke('pm:db:testConnection', prof.database);
          checks.push(dbRes?.ok ? '✓ SQL OK' : '✕ SQL Falha');
        } catch {
          checks.push('✕ SQL Falha');
        }
      }
      results[prof.id] = checks.length > 0 ? checks.join(' | ') : '—';
    }
    renderMatrix(results);
  }

  function initProfileDoctorUi() {
    const toolbar = document.querySelector('#sidebar-profiles .sidebar-toolbar');
    if (!toolbar || document.getElementById('btnOpenProfileDoctor')) return;

    const btn = document.createElement('button');
    btn.id = 'btnOpenProfileDoctor';
    btn.type = 'button';
    btn.className = 'btn-small';
    btn.textContent = 'Matriz / Checkup';
    btn.title = 'Comparar variáveis entre Profiles, detectar JWTs expirados e testar conectividade';
    toolbar.appendChild(btn);

    const modalHtml = `
      <div id="profileDoctorModal" class="modal-backdrop hidden">
        <div class="modal modal-large" style="max-width:960px;">
          <div class="modal-header">
            <h3>Profile Doctor — Matriz Comparativa &amp; Checkup</h3>
            <button id="btnCloseProfileDoctorModal" class="btn-icon" type="button" title="Fechar">✕</button>
          </div>
          <div class="modal-body" style="display:flex; flex-direction:column; gap:8px;">
            <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
              <div id="profileDoctorSummary" style="display:flex; gap:8px; flex-wrap:wrap;"></div>
              <button id="btnProfileDoctorTestConn" type="button" class="btn-small">Testar Conectividade dos Profiles</button>
            </div>
            <div id="profileDoctorTableHost" style="max-height:420px; overflow:auto; border:1px solid var(--border-color); border-radius:6px;"></div>
          </div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    btn.addEventListener('click', openDoctorModal);
    document.getElementById('btnCloseProfileDoctorModal')?.addEventListener('click', closeDoctorModal);
    document.getElementById('btnProfileDoctorTestConn')?.addEventListener('click', runConnectivityCheck);

    if (window.CDO?.commands?.register && !window.CDO.commands.get?.('profiles.doctor')) {
      window.CDO.commands.register({
        id: 'profiles.doctor',
        title: 'Profile Doctor (Matriz Comparativa)',
        category: 'Profiles',
        run: openDoctorModal
      });
    }
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initProfileDoctorUi);
  } else {
    window.addEventListener('DOMContentLoaded', initProfileDoctorUi);
  }
})();
