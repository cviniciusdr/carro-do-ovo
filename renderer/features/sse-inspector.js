(function () {
  'use strict';

  function app() { return window.CDO?.app || null; }

  function statusEl() { return document.getElementById('statusMessage'); }

  function initSseUI() {
    const actions = document.getElementById('toolsMenuSlot') || document.querySelector('.request-header-actions');
    if (!actions || document.getElementById('btnOpenSseModal')) return;
    const btn = document.createElement('button');
    btn.id = 'btnOpenSseModal'; btn.type = 'button'; btn.className = 'btn-secondary'; btn.innerHTML = `${window.CDO?.icons?.svg?.('zap', 14) || ''} SSE`; btn.title = 'Inspetor Server-Sent Events (text/event-stream)';
    actions.appendChild(btn);

    document.body.insertAdjacentHTML('beforeend', `
      <div id="sseModal" class="modal-backdrop hidden"><div class="modal modal-large">
        <div class="modal-header"><h3>Server-Sent Events Inspector</h3><button id="btnCloseSseModal" class="btn-icon" aria-label="Fechar">${window.CDO?.icons?.svg?.('x') || ''}</button></div>
        <div class="modal-body">
          <div class="pane-header s-wrap-wrap s-gap-xs">
            <input id="sseUrlInput" class="text-input s-flex-1 s-minw-260" placeholder="https://.../events" />
            <button id="btnSseStart" class="btn-send s-h-32">Start Stream</button>
            <button id="btnSseStop" class="btn-small btn-danger-ghost">Stop</button>
            <label class="check-row s-fs-xs"><input type="checkbox" id="sseUseMainEngine" checked /> <span>Motor Main (mTLS/Vault/DNS)</span></label>
          </div>
          <div id="sseEventsList" class="res-header-row s-dir-column s-ai-stretch s-mt-xs s-maxh-360 s-ov-auto"></div>
        </div>
      </div></div>`);

    const modal = document.getElementById('sseModal');
    const list = document.getElementById('sseEventsList');
    let controller = null;
    let mainSseId = null;

    function addEvent(text) {
      const row = document.createElement('div');
      row.className = 'res-header-row';
      row.innerHTML = `<code class="s-ws-pre-wrap s-wb-break-word">${window.CDO.escape.escapeHtml(String(text))}</code>`;
      list.appendChild(row);
      list.scrollTop = list.scrollHeight;
    }

    if (typeof app()?.ipc?.subscribe === 'function') {
      app().ipc.subscribe('pm:sse:event', (_event, ev) => {
        if (!ev || ev.id !== mainSseId) return;
        if (ev.type === 'open') addEvent(`[status] ${ev.status}`);
        else if (ev.type === 'message') addEvent(ev.event && ev.event !== 'message' ? `[${ev.event}] ${ev.data}` : ev.data);
        else if (ev.type === 'error') addEvent(`[error] ${ev.error || ''}`);
        else if (ev.type === 'close') { addEvent('[closed]'); mainSseId = null; }
      });
    }

    btn.addEventListener('click', () => {
      const t = app()?.getActiveTab?.();
      document.getElementById('sseUrlInput').value = t?.url || '';
      modal.classList.remove('hidden');
    });
    document.getElementById('btnCloseSseModal').onclick = async () => {
      if (mainSseId) { try { await app()?.ipc?.invoke('pm:sse:close', { id: mainSseId }); } catch {} mainSseId = null; }
      try { controller?.abort(); } catch {} controller = null; modal.classList.add('hidden');
    };
    modal.addEventListener('click', (e) => { if (e.target === modal) document.getElementById('btnCloseSseModal').click(); });

    document.getElementById('btnSseStop').onclick = async () => {
      if (mainSseId) { try { await app()?.ipc?.invoke('pm:sse:close', { id: mainSseId }); } catch {} mainSseId = null; }
      try { controller?.abort(); } catch {} controller = null; addEvent('[stream stopped]');
    };

    document.getElementById('btnSseStart').onclick = async () => {
      const a = app(); const t = a?.getActiveTab?.();
      const url = app()?.interpolateVariables?.(document.getElementById('sseUrlInput').value.trim()) || document.getElementById('sseUrlInput').value.trim();
      if (!url) return;
      if (mainSseId) { try { await a?.ipc?.invoke('pm:sse:close', { id: mainSseId }); } catch {} mainSseId = null; }
      try { controller?.abort(); } catch {}
      list.innerHTML = '';
      addEvent(`[connecting] ${url}`);

      const useMain = document.getElementById('sseUseMainEngine')?.checked && typeof a?.ipc?.invoke === 'function';
      if (useMain) {
        const prof = a?.getActiveProfile?.();
        const res = await a.ipc.invoke('pm:sse:connect', {
          url,
          headers: t?.headers || [],
          auth: a.resolveEffectiveTabAuth?.(t) || { type: 'none' },
          network: {
            ignoreCertErrors: Boolean(a.state?.settings?.network?.ignoreCertErrors),
            hostOverrides: prof?.hostOverrides || [],
            mtls: prof?.mtls?.enabled ? prof.mtls : (a.state?.settings?.network?.mtls || {})
          }
        }).catch((err) => ({ ok: false, error: err.message }));
        if (res?.ok) mainSseId = res.id;
        else addEvent(`[error] ${res?.error || 'Falha ao iniciar SSE no main'}`);
        return;
      }

      controller = new AbortController();
      const headers = { Accept: 'text/event-stream' };
      for (const h of t?.headers || []) {
        if (h?.enabled !== false && h?.key) headers[h.key] = a.interpolateVariables(h.value || '');
      }
      const auth = a.resolveEffectiveTabAuth?.(t) || {};
      if ((auth.type === 'bearer' || auth.type === 'oauth2') && auth.token) headers.Authorization = `Bearer ${a.interpolateVariables(auth.token)}`;
      if (auth.type === 'basic' && (auth.username || auth.password)) headers.Authorization = `Basic ${btoa(`${a.interpolateVariables(auth.username || '')}:${a.interpolateVariables(auth.password || '')}`)}`;
      try {
        const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
        addEvent(`[status] ${res.status} ${res.statusText}`);
        if (!res.body) throw new Error('Resposta sem stream');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const parts = buf.split(/\r?\n\r?\n/);
          buf = parts.pop() || '';
          for (const part of parts) {
            const data = part.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
            addEvent(data || part);
          }
        }
        addEvent('[closed]');
      } catch (err) {
        if (err?.name !== 'AbortError') addEvent(`[error] ${err?.message || err}`);
      }
    };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initSseUI); else window.addEventListener('DOMContentLoaded', initSseUI);
})();
