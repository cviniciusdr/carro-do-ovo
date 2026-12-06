(function () {
  'use strict';

  const app = () => window.CDO?.app || null;
  const ipc = () => window.pm?.sdk?.IPC || app()?.ipc;
  const $ = (id) => document.getElementById(id);
  const MAX_LOG = 1000;
  const HTTP_TABS = ['params', 'auth', 'headers', 'body'];

  let services = [];
  let stream = null; // { streamId, tabId, requestStream, lines }

  const interpolate = (text) => app()?.interpolateVariables?.(String(text ?? '')) ?? String(text ?? '');

  function config(tab) {
    if (!tab.grpc) {
      tab.grpc = { protoPath: '', includeDirs: [], useReflection: false, service: '', method: '', metadata: [], message: '{}', deadlineMs: 10000 };
    }
    return tab.grpc;
  }

  function buildSpec(tab, network) {
    const cfg = config(tab);
    return {
      url: interpolate(tab.url),
      network: network || app()?.ensureNetworkSettings?.() || {},
      grpc: {
        ...cfg,
        metadata: (cfg.metadata || []).map((m) => ({ ...m, value: interpolate(m.value) })),
        message: interpolate(cfg.message)
      }
    };
  }

  function currentMethod(cfg) {
    return services.find((s) => s.name === cfg.service)?.methods.find((m) => m.name === cfg.method) || null;
  }

  function save(tab) {
    app()?.syncTabBackToCollectionItem?.(tab, { includeHistory: false });
    app()?.saveSessionState?.();
  }

  function setValue(id, value) {
    const el = $(id);
    if (el && el.value !== value) el.value = value;
  }

  function fillSelect(id, names, selected) {
    const el = $(id);
    const all = selected && !names.includes(selected) ? [selected, ...names] : names;
    el.replaceChildren(...['', ...all].map((n) => new Option(n || '—', n)));
    el.value = selected || '';
  }

  function render() {
    const tab = app()?.getActiveTab?.();
    const select = $('reqProtocol');
    if (!tab || !select) return;
    const isGrpc = tab.protocol === 'grpc';
    select.value = isGrpc ? 'grpc' : 'http';
    $('reqMethod').classList.toggle('hidden', isGrpc);
    for (const name of HTTP_TABS) {
      document.querySelector(`.request-editor [data-req-tab="${name}"]`)?.classList.toggle('hidden', isGrpc);
    }
    const tabBtn = document.querySelector('.request-editor [data-req-tab="grpc"]');
    tabBtn.classList.toggle('hidden', !isGrpc);
    const activeBtn = document.querySelector('.request-editor .subtab.active');
    if (isGrpc && HTTP_TABS.includes(activeBtn?.dataset.reqTab)) tabBtn.click();
    else if (!isGrpc && activeBtn === tabBtn) document.querySelector('.request-editor [data-req-tab="params"]')?.click();
    if (!isGrpc) return;

    const cfg = config(tab);
    setValue('grpcProtoPath', cfg.protoPath || '');
    setValue('grpcIncludeDirs', (cfg.includeDirs || []).join('; '));
    $('grpcUseReflection').checked = Boolean(cfg.useReflection);
    $('grpcProtoPath').disabled = Boolean(cfg.useReflection);
    setValue('grpcDeadline', String(cfg.deadlineMs || 10000));
    setValue('grpcMessage', cfg.message || '');
    if (document.activeElement !== $('grpcMetadata')) {
      setValue('grpcMetadata', (cfg.metadata || []).map((m) => `${m.key}: ${m.value}`).join('\n'));
    }
    fillSelect('grpcService', services.map((s) => s.name), cfg.service);
    fillSelect('grpcMethod', (services.find((s) => s.name === cfg.service)?.methods || []).map((m) => m.name), cfg.method);

    const method = currentMethod(cfg);
    const streaming = Boolean(method && (method.requestStream || method.responseStream));
    const mine = stream && stream.tabId === tab.id;
    $('grpcStreamBox').classList.toggle('hidden', !streaming && !mine);
    $('grpcStreamSend').disabled = !mine || !stream.requestStream || stream.closed;
    $('grpcStreamEnd').disabled = $('grpcStreamSend').disabled;
    $('grpcStreamCancel').disabled = !mine || stream.closed;
    $('grpcStreamLog').textContent = mine ? stream.lines.join('\n') : '';
  }

  function status(text) {
    $('grpcStatusText').textContent = text;
  }

  async function load() {
    const tab = app()?.getActiveTab?.();
    if (!tab) return;
    status('Carregando…');
    const res = await ipc().invoke('pm:grpc:loadProto', buildSpec(tab));
    if (!res?.ok) {
      status(`Erro: ${res?.error?.message || 'falha'}`);
      return;
    }
    services = res.services;
    const cfg = config(tab);
    if (!services.some((s) => s.name === cfg.service)) cfg.service = services[0]?.name || '';
    const methods = services.find((s) => s.name === cfg.service)?.methods || [];
    if (!methods.some((m) => m.name === cfg.method)) cfg.method = methods[0]?.name || '';
    status(`${services.length} serviço(s) carregado(s).`);
    save(tab);
    render();
  }

  function log(line) {
    stream.lines.push(line);
    if (stream.lines.length > MAX_LOG) stream.lines.shift();
    render();
  }

  async function startStream(tab) {
    if (stream && !stream.closed) await ipc().invoke('pm:grpc:streamCancel', { streamId: stream.streamId });
    const streamId = `grpc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    stream = { streamId, tabId: tab.id, requestStream: false, closed: false, lines: [] };
    const res = await ipc().invoke('pm:grpc:streamStart', { ...buildSpec(tab), streamId });
    if (!res?.ok) {
      stream.closed = true;
      log(`Erro: ${res?.error?.message || 'falha ao abrir o stream'}`);
      return;
    }
    stream.requestStream = res.requestStream;
    log('— stream aberto —');
  }

  // Chamado pelo executor no lugar da chamada HTTP.
  async function send(tab, network) {
    const method = currentMethod(config(tab));
    if (method && (method.requestStream || method.responseStream)) {
      await startStream(tab);
      const failed = stream.closed && stream.lines[0]?.startsWith('Erro');
      return {
        ok: false,
        status: 0,
        statusText: failed ? 'Erro gRPC' : 'Stream aberto',
        headers: {},
        body: '',
        timeMs: 0,
        sizeBytes: 0,
        error: { code: failed ? 'GRPC_ERROR' : 'GRPC_STREAM', message: failed ? stream.lines[0] : 'Acompanhe as mensagens na aba gRPC.' }
      };
    }
    return ipc().invoke('pm:grpc:invoke', buildSpec(tab, network));
  }

  function onMessage(_event, event) {
    if (!stream || event?.streamId !== stream.streamId) return;
    if (event.type === 'status') {
      stream.closed = true;
      log(`— ${event.data.name}${event.data.details ? `: ${event.data.details}` : ''} —`);
    } else {
      log(`${event.type === 'metadata' ? 'metadata' : '←'} ${JSON.stringify(event.data)}`);
    }
  }

  function init() {
    const method = $('reqMethod');
    const subtabs = document.querySelector('.request-editor .subtabs');
    const editor = document.querySelector('.request-editor');
    if (!method || !subtabs || $('reqProtocol')) return;

    const protocol = document.createElement('select');
    protocol.id = 'reqProtocol';
    protocol.className = 'method-select';
    protocol.setAttribute('aria-label', 'Protocolo');
    protocol.append(new Option('HTTP', 'http'), new Option('gRPC', 'grpc'));
    method.before(protocol);

    const tabBtn = document.createElement('button');
    tabBtn.className = 'subtab hidden';
    tabBtn.setAttribute('data-req-tab', 'grpc');
    tabBtn.textContent = 'gRPC';
    subtabs.prepend(tabBtn);

    const pane = document.createElement('div');
    pane.id = 'req-tab-grpc';
    pane.className = 'req-tab-pane';
    pane.innerHTML = `
      <div class="s-d-flex s-dir-column s-gap-xs">
        <label for="grpcProtoPath">Arquivo .proto (caminho completo):</label>
        <input id="grpcProtoPath" type="text" class="text-input" placeholder="C:\\protos\\user.proto" />
        <label for="grpcIncludeDirs">Pastas de include (separadas por ;):</label>
        <input id="grpcIncludeDirs" type="text" class="text-input" />
        <label class="check-row"><input id="grpcUseReflection" type="checkbox" /> Usar reflection do servidor (dispensa o .proto)</label>
        <div class="chain-actions">
          <button id="grpcLoad" type="button" class="btn-small">Carregar serviços</button>
          <span id="grpcStatusText" class="badge" role="status"></span>
        </div>
        <label for="grpcService">Serviço:</label>
        <select id="grpcService" class="select-input"></select>
        <label for="grpcMethod">Método:</label>
        <select id="grpcMethod" class="select-input"></select>
        <div class="pane-header">
          <label for="grpcMessage">Mensagem (JSON):</label>
          <button id="grpcSample" type="button" class="btn-small">Gerar exemplo</button>
        </div>
        <textarea id="grpcMessage" class="code-textarea col-script" spellcheck="false"></textarea>
        <label for="grpcMetadata">Metadata (chave: valor, uma por linha):</label>
        <textarea id="grpcMetadata" class="code-textarea col-script" spellcheck="false"></textarea>
        <label for="grpcDeadline">Deadline (ms):</label>
        <input id="grpcDeadline" type="number" min="1" class="text-input" />
        <div id="grpcStreamBox" class="chain-box hidden">
          <div class="chain-actions">
            <button id="grpcStreamSend" type="button" class="btn-small">Enviar mensagem</button>
            <button id="grpcStreamEnd" type="button" class="btn-small">Encerrar envio</button>
            <button id="grpcStreamCancel" type="button" class="btn-small">Cancelar</button>
          </div>
          <pre id="grpcStreamLog" class="response-pre s-minh-120" aria-live="polite"></pre>
        </div>
      </div>`;
    editor.appendChild(pane);

    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.request-editor .subtab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.request-editor .req-tab-pane').forEach((p) => p.classList.remove('active'));
      tabBtn.classList.add('active');
      pane.classList.add('active');
    });

    const bind = (id, eventName, apply) => $(id).addEventListener(eventName, (e) => {
      const tab = app()?.getActiveTab?.();
      if (!tab) return;
      apply(config(tab), e.target, tab);
      save(tab);
      render();
    });

    protocol.addEventListener('change', () => {
      const tab = app()?.getActiveTab?.();
      if (!tab) return;
      tab.protocol = protocol.value === 'grpc' ? 'grpc' : 'http';
      if (tab.protocol === 'grpc') {
        config(tab);
        if (!/^grpcs?:\/\//i.test(tab.url || '')) tab.url = 'grpc://localhost:50051';
        // A assertion padrão "status == 200" continua válida: gRPC OK vira 200.
      }
      save(tab);
      app().renderAll();
      render();
    });

    bind('grpcProtoPath', 'change', (cfg, el) => { cfg.protoPath = el.value.trim(); });
    bind('grpcIncludeDirs', 'change', (cfg, el) => { cfg.includeDirs = el.value.split(';').map((s) => s.trim()).filter(Boolean); });
    bind('grpcUseReflection', 'change', (cfg, el) => { cfg.useReflection = el.checked; });
    bind('grpcDeadline', 'change', (cfg, el) => { cfg.deadlineMs = Number(el.value) || 10000; });
    bind('grpcMessage', 'input', (cfg, el) => { cfg.message = el.value; });
    bind('grpcMetadata', 'input', (cfg, el) => {
      cfg.metadata = el.value.split('\n').flatMap((line) => {
        const at = line.indexOf(':');
        return at > 0 ? [{ key: line.slice(0, at).trim(), value: line.slice(at + 1).trim(), enabled: true }] : [];
      });
    });
    bind('grpcService', 'change', (cfg, el) => { cfg.service = el.value; cfg.method = ''; });
    bind('grpcMethod', 'change', (cfg, el) => { cfg.method = el.value; });
    bind('grpcSample', 'click', (cfg) => {
      const found = currentMethod(cfg);
      if (found) cfg.message = JSON.stringify(found.sampleRequest, null, 2);
      else status('Carregue os serviços e escolha um método.');
    });

    $('grpcLoad').addEventListener('click', load);
    $('grpcStreamSend').addEventListener('click', async () => {
      const tab = app()?.getActiveTab?.();
      if (!tab || !stream) return;
      const message = interpolate(config(tab).message);
      const res = await ipc().invoke('pm:grpc:streamSend', { streamId: stream.streamId, message });
      log(res?.ok ? `→ ${message.replace(/\s+/g, ' ')}` : `Erro: ${res?.error?.message}`);
    });
    $('grpcStreamEnd').addEventListener('click', () => stream && ipc().invoke('pm:grpc:streamEnd', { streamId: stream.streamId }));
    $('grpcStreamCancel').addEventListener('click', () => stream && ipc().invoke('pm:grpc:streamCancel', { streamId: stream.streamId }));

    if (window.pm?.sdk?.IPC?.subscribe) window.pm.sdk.IPC.subscribe('pm:grpc:message', onMessage);
    window.CDO.hookBus?.on('tab:activated', render);
    window.CDO.hookBus?.on('response:rendered', render);
    render();
  }

  window.CDO = window.CDO || {};
  window.CDO.grpcUi = { send, render };
  if (window.CDO.hookBus) {
    window.CDO.hookBus.on('app:ready', init);
  } else {
    window.addEventListener('DOMContentLoaded', init);
  }
})();
