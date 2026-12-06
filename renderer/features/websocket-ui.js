(function () {
  'use strict';

  function app() { return window.CDO?.app || null; }
  function statusEl() { return document.getElementById('statusMessage'); }

  function initWebSocketUI() {
    const actions = document.getElementById('toolsMenuSlot') || document.querySelector('.request-header-actions');
    if (!actions || document.getElementById('btnOpenWsModal')) return;
    const btn = document.createElement('button');
    btn.id = 'btnOpenWsModal'; btn.type = 'button'; btn.className = 'btn-secondary'; btn.innerHTML = `${window.CDO?.icons?.svg?.('plug') || ''} WS`; btn.title = 'Cliente WebSocket ws:// / wss://';
    actions.appendChild(btn);

    document.body.insertAdjacentHTML('beforeend', `
      <div id="wsModal" class="modal-backdrop hidden"><div class="modal modal-large">
        <div class="modal-header"><h3>WebSocket Client</h3><button id="btnCloseWsModal" class="btn-icon" aria-label="Fechar">${window.CDO?.icons?.svg?.('x') || ''}</button></div>
        <div class="modal-body">
          <div class="pane-header s-wrap-wrap s-gap-xs">
            <input id="wsUrlInput" class="text-input s-flex-1 s-minw-260" placeholder="ws://127.0.0.1:8080/socket ou wss://..." />
            <button id="btnWsConnect" class="btn-send s-h-32">Conectar</button>
            <button id="btnWsDisconnect" class="btn-small btn-danger-ghost">Desconectar</button>
            <label class="check-row s-fs-xs"><input type="checkbox" id="wsUseMainEngine" checked /> <span>Motor Main (mTLS/Vault/DNS)</span></label>
            <select id="wsSaveCollectionSelect" class="select-input s-minw-150"></select>
            <button id="btnWsSaveTemplate" class="btn-small">Salvar Template</button>
          </div>
          <div class="chain-grid s-mt-xs">
            <input id="wsMessageInput" class="text-input" placeholder="Mensagem para enviar..." />
            <button id="btnWsSend" class="btn-small">Enviar</button>
          </div>
          <pre id="wsLogPre" class="response-pre s-minh-220 s-mt-xs"></pre>
        </div>
      </div></div>`);

    const modal = document.getElementById('wsModal');
    const log = document.getElementById('wsLogPre');
    let socket = null;
    let mainWsId = null;
    const lines = [];
    function renderLog(){ log.textContent = lines.slice(-300).join('\n'); log.scrollTop = log.scrollHeight; }
    function addLine(text){ lines.push(`[${new Date().toLocaleTimeString('pt-BR')}] ${text}`); renderLog(); }
    function populate(){ const sel=document.getElementById('wsSaveCollectionSelect'); sel.innerHTML=''; for(const c of app()?.state?.collections||[]){const o=document.createElement('option');o.value=c.id;o.textContent=c.name||c.id;sel.appendChild(o);} }

    if (typeof app()?.ipc?.subscribe === 'function') {
      app().ipc.subscribe('pm:ws:event', (_event, ev) => {
        if (!ev || ev.id !== mainWsId) return;
        if (ev.type === 'open') addLine(`OPEN (main) ${document.getElementById('wsUrlInput').value.trim()}`);
        else if (ev.type === 'message') addLine(`◀ ${ev.data ?? ''}`);
        else if (ev.type === 'error') addLine(`ERROR ${ev.error || ''}`);
        else if (ev.type === 'close') { addLine('CLOSE (main)'); mainWsId = null; }
      });
    }

    btn.addEventListener('click',()=>{ const t=app()?.getActiveTab?.(); const url=t?.url||''; document.getElementById('wsUrlInput').value=url.replace(/^http/,'ws'); populate(); modal.classList.remove('hidden'); });
    const closeWsModal = async () => {
      if (((socket && socket.readyState === WebSocket.OPEN) || mainWsId) && window.CDO?.dialog?.confirm) {
        const ok = await window.CDO.dialog.confirm({ title: 'Fechar WebSocket', message: 'Há uma conexão WebSocket ativa. Deseja desconectar e fechar?', confirmLabel: 'Desconectar', danger: true });
        if (!ok) return;
      }
      if (mainWsId) { try { await app()?.ipc?.invoke('pm:ws:close', { id: mainWsId }); } catch {} mainWsId = null; }
      try{socket?.close();}catch{} socket=null; modal.classList.add('hidden');
    };
    document.getElementById('btnCloseWsModal').onclick = closeWsModal;
    modal.addEventListener('click', (e) => { if (e.target === modal) closeWsModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeWsModal(); });
    document.getElementById('btnWsConnect').onclick=async()=>{
      try{socket?.close();}catch{}
      if (mainWsId) { try { await app()?.ipc?.invoke('pm:ws:close', { id: mainWsId }); } catch {} mainWsId = null; }
      const url=document.getElementById('wsUrlInput').value.trim();
      if(!/^wss?:\/\//i.test(url)){ addLine('URL inválida: use ws:// ou wss://'); return; }
      const useMain = document.getElementById('wsUseMainEngine')?.checked && typeof app()?.ipc?.invoke === 'function';
      if (useMain) {
        const a = app();
        const t = a?.getActiveTab?.();
        const prof = a?.getActiveProfile?.();
        const res = await a.ipc.invoke('pm:ws:connect', {
          url: a.interpolateVariables ? a.interpolateVariables(url) : url,
          headers: t?.headers || [],
          auth: a.resolveEffectiveTabAuth?.(t) || { type: 'none' },
          network: {
            ignoreCertErrors: Boolean(a.state?.settings?.network?.ignoreCertErrors),
            hostOverrides: prof?.hostOverrides || [],
            mtls: prof?.mtls?.enabled ? prof.mtls : (a.state?.settings?.network?.mtls || {})
          }
        }).catch((err) => ({ ok: false, error: err.message }));
        if (res?.ok) mainWsId = res.id;
        else addLine(`ERROR ${res?.error || 'Falha ao conectar via main'}`);
        return;
      }
      socket=new WebSocket(url);
      socket.onopen=()=>addLine(`OPEN ${url}`);
      socket.onmessage=(e)=>addLine(`◀ ${typeof e.data==='string'?e.data:'[binary/data]'}`);
      socket.onerror=()=>addLine('ERROR no WebSocket');
      socket.onclose=(e)=>addLine(`CLOSE code=${e.code} reason=${e.reason||''}`);
    };
    document.getElementById('btnWsDisconnect').onclick=async()=>{
      if (mainWsId) { try { await app()?.ipc?.invoke('pm:ws:close', { id: mainWsId }); } catch {} mainWsId = null; addLine('CLOSE (main)'); }
      try{socket?.close();}catch{} socket=null;
    };
    document.getElementById('btnWsSend').onclick=async()=>{
      const msg=document.getElementById('wsMessageInput').value;
      if (mainWsId) {
        const r = await app()?.ipc?.invoke('pm:ws:send', { id: mainWsId, message: msg }).catch(() => null);
        if (r?.ok) { addLine(`▶ ${msg}`); document.getElementById('wsMessageInput').value=''; }
        else addLine(`ERROR ${r?.error || 'Falha ao enviar'}`);
        return;
      }
      if(!socket || socket.readyState!==WebSocket.OPEN){ addLine('Socket não está OPEN'); return; }
      socket.send(msg); addLine(`▶ ${msg}`); document.getElementById('wsMessageInput').value='';
    };
    document.getElementById('wsMessageInput').addEventListener('keydown',(e)=>{ if(e.key==='Enter') document.getElementById('btnWsSend').click(); });
    document.getElementById('btnWsSaveTemplate').onclick=async()=>{
      const a=app(); const col=a?.state?.collections?.find(c=>c.id===document.getElementById('wsSaveCollectionSelect').value);
      const url=document.getElementById('wsUrlInput').value.trim(); if(!col||!url) return;
      const messages=lines.filter(l=>l.includes('▶')).map(l=>l.replace(/^\[[^\]]+\]\s*/,''));
      col.items=[...(col.items||[]),{id:`ws_${Date.now()}`,name:`WS ${new URL(url.replace(/^ws/,'http')).hostname}`,folder:'WebSocket',method:'WS',url,params:[],headers:[],auth:{type:'none'},body:{mode:'raw',raw:messages.join('\n'),graphqlQuery:'',graphqlVars:'{}',urlencoded:[],formdata:[]},assertions:[],captures:[],preRequestScript:'',postResponseScript:''}];
      await a.persistStore('collections'); if(statusEl()) statusEl().textContent='Template WebSocket salvo na Collection.';
    };
  }

  if (window.CDO?.hookBus) window.CDO.hookBus.on('app:ready', initWebSocketUI); else window.addEventListener('DOMContentLoaded', initWebSocketUI);
})();
