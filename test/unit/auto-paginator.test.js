'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { detectPagination, mergePages } = require('../../renderer/lib/auto-paginator');

describe('auto-paginator (F-19)', () => {
  it('detects Link RFC 8288 header next URL', () => {
    const strat = detectPagination(
      'https://api.test/items?page=1',
      { items: [{ id: 1 }] },
      { Link: '<https://api.test/items?page=2>; rel="next", <https://api.test/items?page=5>; rel="last"' }
    );
    assert.deepEqual(strat, {
      kind: 'next-url',
      nextUrl: 'https://api.test/items?page=2',
      itemsPath: 'items'
    });
  });

  it('detects relative next URL in JSON body', () => {
    const strat = detectPagination(
      'https://api.test/v1/orders?page=1',
      { data: [{ id: 1 }], next: '/v1/orders?page=2' },
      {}
    );
    assert.deepEqual(strat, {
      kind: 'next-url',
      nextUrl: 'https://api.test/v1/orders?page=2',
      itemsPath: 'data'
    });
  });

  it('detects cursor and pageInfo.endCursor strategies', () => {
    const rest = detectPagination(
      'https://api.test/logs',
      { records: [{ id: 1 }], nextCursor: 'cur_abc' },
      {}
    );
    assert.equal(rest.kind, 'cursor');
    assert.equal(rest.nextUrl, 'https://api.test/logs?cursor=cur_abc');

    const gql = detectPagination(
      'https://api.test/graphql',
      { nodes: [{ id: 1 }], pageInfo: { hasNextPage: true, endCursor: 'YXJyYXk=' } },
      {}
    );
    assert.equal(gql.kind, 'cursor');
    assert.equal(gql.nextUrl, 'https://api.test/graphql?after=YXJyYXk%3D');
  });

  it('detects numeric page + totalPages and merges pages cleanly', () => {
    const strat = detectPagination(
      'https://api.test/users?page=2',
      { results: [{ id: 3 }], page: 2, totalPages: 4 },
      {}
    );
    assert.equal(strat.kind, 'page');
    assert.equal(strat.nextPage, 3);
    assert.equal(strat.nextUrl, 'https://api.test/users?page=3');

    const last = detectPagination(
      'https://api.test/users?page=4',
      { results: [{ id: 7 }], page: 4, totalPages: 4 },
      {}
    );
    assert.equal(last, null);

    const merged = mergePages([{ results: [1, 2] }, { results: [3] }, { results: [] }], 'results');
    assert.deepEqual(merged, { mergedArray: [1, 2, 3], totalItems: 3, pagesFetched: 3 });
  });
});
