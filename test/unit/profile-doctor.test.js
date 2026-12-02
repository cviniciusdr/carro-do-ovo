'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildProfileMatrix } = require('../../renderer/lib/profile-doctor');

function makeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

describe('profile-doctor (F-17)', () => {
  it('detects missing keys across 3 profiles, orphan keys, expired JWTs, and masks secrets', () => {
    const now = Date.now();
    const expiredJwt = makeJwt({ sub: '1', exp: Math.floor((now - 600000) / 1000) });
    const validJwt = makeJwt({ sub: '1', exp: Math.floor((now + 600000) / 1000) });

    const profiles = [
      {
        id: 'local',
        name: 'Local',
        variables: [
          { key: 'base_url', value: 'http://localhost:3000', enabled: true },
          { key: 'api_key', value: 'local-secret', secret: true, enabled: true },
          { key: 'auth_token', value: expiredJwt, enabled: true },
          { key: 'unused_legacy', value: 'old', enabled: true }
        ]
      },
      {
        id: 'staging',
        name: 'Staging',
        variables: [
          { key: 'base_url', value: 'https://stg.api.local', enabled: true },
          { key: 'auth_token', value: validJwt, enabled: true }
        ]
      },
      {
        id: 'prod',
        name: 'Prod',
        variables: [
          { key: 'base_url', value: 'https://api.prod', enabled: true }
        ]
      }
    ];

    const collections = [
      {
        id: 'col1',
        variables: [{ key: 'col_only', value: '123', enabled: true }],
        items: [
          {
            method: 'GET',
            url: '{{base_url}}/users?col={{col_only}}',
            headers: [{ key: 'X-Api', value: '{{api_key}}' }],
            auth: { type: 'bearer', token: '{{auth_token}}' }
          }
        ]
      }
    ];

    const res = buildProfileMatrix(profiles, collections, { now });

    assert.ok(res.usedKeys.has('base_url'));
    assert.ok(res.usedKeys.has('api_key'));
    assert.ok(res.usedKeys.has('auth_token'));

    assert.equal(res.matrix.api_key.local.secret, true);
    assert.equal(res.matrix.api_key.local.valuePreview, '••••••');
    assert.equal(res.matrix.api_key.staging.defined, false);

    assert.ok(res.missingByProfile.staging.includes('api_key'));
    assert.ok(res.missingByProfile.prod.includes('api_key'));
    assert.ok(res.missingByProfile.prod.includes('auth_token'));
    assert.equal(res.missingByProfile.local.includes('col_only'), false);

    assert.deepEqual(res.orphanKeys, ['unused_legacy']);
    assert.equal(res.expiredJwtVars.length, 1);
    assert.equal(res.expiredJwtVars[0].profileId, 'local');
    assert.equal(res.expiredJwtVars[0].key, 'auth_token');
  });
});
