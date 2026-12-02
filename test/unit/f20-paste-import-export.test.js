'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');

const coreState = require('../../renderer/core/state');
const coreTabs = require('../../renderer/core/tabs');
const coreReqEditor = require('../../renderer/core/request-editor');

globalThis.uid = coreState.uid;
globalThis.createBlankTab = coreTabs.createBlankTab;
globalThis.syncParamsFromUrl = coreReqEditor.syncParamsFromUrl;
globalThis.syncUrlFromParams = coreReqEditor.syncUrlFromParams;
globalThis.interpolateVariables = (v) => String(v ?? '');

const importer = require('../../renderer/core/importer');
const exporter = require('../../renderer/core/exporter');

describe('F-20 importer.parseHttpFormatImport', () => {
  it('converts fetch, PowerShell, and raw HTTP snippets into tabs without executing JS', () => {
    const fetchRes = importer.parseHttpFormatImport(
      'fetch("https://api.example.com/orders?status=open", {\n  method: "POST",\n  headers: { "Content-Type": "application/json", "X-Client": "web" },\n  body: "{\\"item\\":42}"\n});'
    );
    assert.equal(fetchRes.kind, 'request');
    assert.equal(fetchRes.format, 'fetch');
    assert.equal(fetchRes.tab.method, 'POST');
    assert.equal(fetchRes.tab.url, 'https://api.example.com/orders?status=open');
    assert.equal(fetchRes.tab.body.mode, 'json');
    assert.ok(fetchRes.tab.params.some((p) => p.key === 'status' && p.value === 'open'));

    const psRes = importer.parseHttpFormatImport(
      'Invoke-RestMethod -Uri "http://127.0.0.1:3000/ps" `\n  -Method PUT `\n  -Headers @{"X-Env"="qa"} `\n  -ContentType "application/json" `\n  -Body \'{"ok":true}\''
    );
    assert.equal(psRes.kind, 'request');
    assert.equal(psRes.format, 'powershell');
    assert.equal(psRes.tab.method, 'PUT');
    assert.equal(psRes.tab.url, 'http://127.0.0.1:3000/ps');

    const rawLocal = importer.parseHttpFormatImport(
      'GET /local-api HTTP/1.1\r\nHost: localhost:3000\r\n\r\n'
    );
    assert.equal(rawLocal.kind, 'request');
    assert.equal(rawLocal.tab.url, 'http://localhost:3000/local-api');

    const rawExt = importer.parseHttpFormatImport(
      'POST /v2/items HTTP/1.1\r\nHost: api.example.com\r\nContent-Type: application/json\r\n\r\n{"k":1}'
    );
    assert.equal(rawExt.tab.url, 'https://api.example.com/v2/items');
    assert.equal(rawExt.tab.body.mode, 'json');

    assert.equal(importer.parseHttpFormatImport('fetch(alert(1))'), null);
    assert.equal(importer.parseHttpFormatImport('# only comments\n  '), null);
  });

  it('converts single-request .http without @var to tab, and multi-request or @var .http to Collection', () => {
    const single = importer.parseHttpFormatImport('GET https://api.example.com/health\nX-Probe: 1');
    assert.equal(single.kind, 'request');
    assert.equal(single.format, 'dot-http');
    assert.equal(single.tab.url, 'https://api.example.com/health');

    const singleWithVar = importer.parseHttpFormatImport(
      '@baseUrl = https://api.example.com\n\n### Profile\nGET @baseUrl/profile',
      { collectionName: 'Team' }
    );
    assert.equal(singleWithVar.kind, 'collection');
    assert.equal(singleWithVar.collection.name, 'Team');
    assert.deepEqual(singleWithVar.collection.variables, [
      { key: 'baseUrl', value: 'https://api.example.com', enabled: true, secret: false }
    ]);
    assert.equal(singleWithVar.collection.items[0].url, '{{baseUrl}}/profile');

    const multi = importer.parseHttpFormatImport(
      '@host = http://127.0.0.1:4000\n@query = a=1&b=2\n\n### List\nGET {{host}}/items?{{query}}\n\n### Create\nPOST {{host}}/items\nContent-Type: application/json\n\n{"x":1}'
    );
    assert.equal(multi.kind, 'collection');
    assert.equal(multi.collection.items.length, 2);
    assert.equal(multi.collection.variables.length, 2);
  });
});

describe('F-20 exporter .http & secret redaction', () => {
  it('generateCodeSnippet(tab, "http") returns sanitized .http without interpolating secrets', () => {
    const tab = {
      name: 'Auth Call',
      method: 'POST',
      url: 'https://api.example.com/profile',
      params: [],
      headers: [
        { key: 'Authorization', value: 'Bearer raw-bearer-secret', enabled: true },
        { key: 'X-API-Key', value: 'raw-apikey', enabled: true },
        { key: 'X-Trace', value: 'trace-1', enabled: true }
      ],
      auth: { type: 'bearer', token: 'raw-auth-obj-secret' },
      body: { mode: 'json', raw: '{"active":true}' }
    };

    const out = exporter.generateCodeSnippet(tab, 'http');
    assert.match(out, /### Auth Call/);
    assert.match(out, /POST https:\/\/api\.example\.com\/profile/);
    assert.match(out, /X-Trace: trace-1/);
    assert.match(out, /\[REDACTED\]/);
    assert.equal(out.includes('raw-bearer-secret'), false);
    assert.equal(out.includes('raw-apikey'), false);
    assert.equal(out.includes('raw-auth-obj-secret'), false);
  });

  it('generateCollectionDotHttpContent redacts secret:true vars, resolves inherit auth safely, and preserves {{var}}/{{vault.*}}', () => {
    const col = {
      name: 'SecretHttpCol',
      auth: { type: 'bearer', token: 'inherited-secret-token' },
      variables: [
        { key: 'baseUrl', value: 'https://api.example.com', enabled: true, secret: false },
        { key: 'api_secret', value: 'super-secret-token-999', enabled: true, secret: true }
      ],
      items: [
        {
          name: 'Auth Call',
          method: 'GET',
          url: '{{baseUrl}}/secure?leak=super-secret-token-999',
          headers: [
            { key: 'Cookie', value: 'sid=raw-cookie', enabled: true },
            { key: 'X-Vault', value: '{{vault.gateway_key}}', enabled: true }
          ],
          params: [],
          auth: { type: 'inherit' },
          body: { mode: 'none' }
        }
      ]
    };

    const out = exporter.generateCollectionDotHttpContent(col);
    assert.ok(out.includes('@baseUrl = https://api.example.com'));
    assert.ok(out.includes('@api_secret = '));
    assert.ok(out.includes('[REDACTED_SECRET]'));
    assert.ok(out.includes('Authorization: Bearer [REDACTED]'));
    assert.ok(out.includes('Cookie: [REDACTED]'));
    assert.ok(out.includes('X-Vault: {{vault.gateway_key}}'));
    assert.equal(out.includes('super-secret-token-999'), false);
    assert.equal(out.includes('inherited-secret-token'), false);
    assert.equal(out.includes('raw-cookie'), false);
  });
});

describe('F-20 features/curl-paste.js universal paste', () => {
  function setupCurlPasteHarness(initialTabOverrides = {}) {
    const listeners = {};
    const toasts = [];
    const confirms = [];
    let nextConfirmResult = false;
    let renderCount = 0;

    const tabs = [coreTabs.createBlankTab(initialTabOverrides)];
    const urlInput = {
      dataset: {},
      addEventListener(type, fn) {
        listeners[type] = fn;
      }
    };

    const app = {
      state: { tabs, activeTabId: tabs[0].id },
      getActiveTab: () => app.state.tabs.find((t) => t.id === app.state.activeTabId) || null,
      createBlankTab: coreTabs.createBlankTab,
      renderAll() { renderCount += 1; },
      saveSessionState() {}
    };

    const sandbox = {
      console,
      CDO: {
        app,
        importer,
        toast: { show: (t) => toasts.push(t) },
        dialog: {
          confirm: async (opts) => {
            confirms.push(opts);
            return nextConfirmResult;
          }
        }
      },
      document: {
        readyState: 'complete',
        getElementById: (id) => (id === 'reqUrl' ? urlInput : null),
        addEventListener() {}
      }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    for (const rel of [
      'renderer/lib/curl-detect.js',
      'renderer/lib/http-formats.js',
      'renderer/features/curl-paste.js'
    ]) {
      vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
    }

    async function paste(text) {
      let prevented = false;
      let stopped = false;
      await listeners.paste({
        clipboardData: { getData: () => text },
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; }
      });
      return { prevented, stopped };
    }

    return {
      app,
      toasts,
      confirms,
      paste,
      setConfirm: (v) => { nextConfirmResult = v; },
      getRenderCount: () => renderCount
    };
  }

  it('converts fetch, PowerShell, raw-http, and single .http on untouched default blank tab with Desfazer', async () => {
    const h = setupCurlPasteHarness();
    const res = await h.paste('fetch("https://api.test/orders", { method: "POST", body: "{\\"a\\":1}" })');
    assert.equal(res.prevented, true);
    assert.equal(h.confirms.length, 0);
    assert.equal(h.app.getActiveTab().method, 'POST');
    assert.equal(h.app.getActiveTab().url, 'https://api.test/orders');
    assert.match(h.toasts[0].message, /^Convertido de fetch/);
    assert.equal(h.toasts[0].action.label, 'Desfazer');

    // Desfazer restores original blank defaults
    h.toasts[0].action.run();
    assert.equal(h.app.getActiveTab().method, 'GET');
    assert.equal(h.app.getActiveTab().url, 'https://jsonplaceholder.typicode.com/posts?_limit=3');

    // PowerShell on cleared tab
    const h2 = setupCurlPasteHarness({ name: '', url: '', headers: [] });
    await h2.paste('irm -Uri "http://127.0.0.1:9999/irm" -Method DELETE');
    assert.equal(h2.app.getActiveTab().method, 'DELETE');
    assert.equal(h2.app.getActiveTab().url, 'http://127.0.0.1:9999/irm');
    assert.match(h2.toasts[0].message, /^Convertido de PowerShell/);

    // Raw HTTP
    const h3 = setupCurlPasteHarness({ name: '', url: '', headers: [] });
    await h3.paste('GET /health HTTP/1.1\r\nHost: localhost:8080\r\n\r\n');
    assert.equal(h3.app.getActiveTab().url, 'http://localhost:8080/health');
    assert.match(h3.toasts[0].message, /^Convertido de Raw HTTP/);

    // Single .http
    const h4 = setupCurlPasteHarness({ name: '', url: '', headers: [] });
    await h4.paste('GET https://api.test/ping\nX-Probe: 1');
    assert.equal(h4.app.getActiveTab().url, 'https://api.test/ping');
    assert.match(h4.toasts[0].message, /^Convertido de \.http/);
  });

  it('prompts confirm on dirty tab (Cancel opens new tab, Confirm replaces), warns on multi-.http, ignores plain URL', async () => {
    const h = setupCurlPasteHarness({ url: 'https://custom.test/original' });
    h.setConfirm(false);
    await h.paste('fetch("https://api.test/second", { method: "POST" })');
    assert.equal(h.confirms.length, 1);
    assert.equal(h.app.state.tabs.length, 2);
    assert.equal(h.app.state.tabs[0].url, 'https://custom.test/original');
    assert.equal(h.app.getActiveTab().url, 'https://api.test/second');

    h.setConfirm(true);
    await h.paste('fetch("https://api.test/third", { method: "DELETE" })');
    assert.equal(h.app.state.tabs.length, 2);
    assert.equal(h.app.getActiveTab().url, 'https://api.test/third');
    assert.equal(h.app.getActiveTab().method, 'DELETE');

    // Multi-request .http warns without corrupting active tab
    const multiRes = await h.paste('### One\nGET https://a.test/1\n\n### Two\nGET https://a.test/2');
    assert.equal(multiRes.prevented, true);
    assert.equal(h.app.getActiveTab().url, 'https://api.test/third');
    assert.equal(h.toasts[h.toasts.length - 1].type, 'warning');

    // Plain URL does not preventDefault
    const plainRes = await h.paste('https://plain.example.com/path');
    assert.equal(plainRes.prevented, false);

    // Invalid fetch(alert(1)) shows error toast safely
    const badRes = await h.paste('fetch(alert(1))');
    assert.equal(badRes.prevented, true);
    assert.equal(h.toasts[h.toasts.length - 1].type, 'error');

    // Single-request .http with @var converts cleanly and informs user about @var
    const hVar = setupCurlPasteHarness({ name: '', url: '', headers: [] });
    await hVar.paste('@host = https://api.test\nGET @host/users');
    assert.equal(hVar.app.getActiveTab().url, '{{host}}/users');
    assert.match(hVar.toasts[0].message, /@var/);
    assert.equal(hVar.toasts[0].action.label, 'Desfazer');
  });
});

describe('F-20 stray % (%ZZ) safe URI decoding', () => {
  it('syncParamsFromUrl, parseCurlCommand, and normalizeRequestSpecToTab handle ?q=%ZZ without URIError', () => {
    const tab = { url: 'https://api.test/search?q=%ZZ&ok=1', params: [] };
    coreReqEditor.syncParamsFromUrl(tab);
    assert.deepEqual(tab.params, [
      { key: 'q', value: '%ZZ', enabled: true },
      { key: 'ok', value: '1', enabled: true }
    ]);

    const curlTab = importer.parseCurlCommand('curl "https://api.test/search?q=%ZZ"');
    assert.equal(curlTab.url, 'https://api.test/search?q=%ZZ');
    assert.deepEqual(curlTab.params, [{ key: 'q', value: '%ZZ', enabled: true }]);

    const normTab = importer.normalizeRequestSpecToTab({
      method: 'GET',
      url: 'https://api.test/search?q=%ZZ',
      params: []
    });
    assert.deepEqual(normTab.params, [{ key: 'q', value: '%ZZ', enabled: true }]);
  });
});
