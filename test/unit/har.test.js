'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseHar, toHar } = require('../../renderer/lib/har');

const entry = (url, extra = {}) => ({
  request: { method: 'GET', url, headers: [{ name: ':authority', value: 'x' }, { name: 'Authorization', value: 'Bearer abc' }, { name: 'Accept', value: '*/*' }], ...extra },
  response: { status: 200, headers: [{ name: 'Set-Cookie', value: 'a=1' }], content: { text: '{"ok":1}' } }
});
const har = (entries) => JSON.stringify({ log: { version: '1.2', entries } });

describe('HAR (FUT-05)', () => {
  it('filters statics and duplicates, hides credentials by default', () => {
    const input = har([
      entry('https://api.test/users?access_token=zzz&page=1'),
      entry('https://api.test/users?access_token=zzz&page=1'),
      entry('https://api.test/logo.png'),
      entry('https://api.test/login', { method: 'POST', postData: { mimeType: 'application/json', text: '{"user":"a","password":"p4ss"}' } })
    ]);
    const { requests, warnings } = parseHar(input, { withExamples: true });
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, 'https://api.test/users?access_token=&page=1');
    assert.equal(requests[0].folder, 'api.test');
    assert.deepEqual(requests[0].headers.map((h) => [h.key, h.value, h.enabled]), [['Authorization', '', false], ['Accept', '*/*', true]]);
    assert.ok(!requests[1].body.raw.includes('p4ss'));
    assert.deepEqual(requests[0].mockExamples[0].headers, []);
    assert.equal(warnings.length, 1);
    assert.equal(parseHar(input, { keepCredentials: true }).requests[0].headers[0].value, 'Bearer abc');
    assert.throws(() => parseHar('{}'), /log.entries/);
  });

  it('round-trips method/url/status, masks secrets and uses -1 for missing timings', () => {
    const history = [{ method: 'GET', url: 'https://api.test/a?k=s3cr3t', headers: [{ key: 'X-Api-Key', value: 'v' }], status: 201, response: { headers: {}, body: 's3cr3t', timings: { ttfbMs: 5 } } }];
    const out = toHar(history, { secrets: ['s3cr3t'] });
    assert.ok(!out.includes('s3cr3t'));
    const parsed = JSON.parse(out).log.entries[0];
    assert.equal(parsed.response.status, 201);
    assert.equal(parsed.timings.dns, -1);
    assert.equal(parsed.timings.wait, 5);
    assert.equal(parsed.request.headers[0].value, '');
    assert.equal(parseHar(out, { dedupe: false }).requests[0].method, 'GET');
  });

  it('imports 5000 entries quickly', () => {
    const input = har(Array.from({ length: 5000 }, (_, i) => entry(`https://api.test/i/${i}`)));
    const start = Date.now();
    assert.equal(parseHar(input).requests.length, 5000);
    assert.ok(Date.now() - start < 3000);
  });
});
