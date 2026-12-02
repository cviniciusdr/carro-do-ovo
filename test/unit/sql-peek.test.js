'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlPeek = require('../../renderer/lib/sql-peek');

const SAMPLE_CATALOG = [
  { name: 'customers', columns: ['id', 'name', 'email'] },
  { name: 'orders', columns: ['id', 'customer_id', 'total', 'status'] },
  { name: 'users', columns: ['id', 'email', 'cpf'] }
];

describe('sql-peek (F-15)', () => {
  it('infers customer_id -> customers.id as top candidate', () => {
    const candidates = sqlPeek.inferCandidateQueries('customer_id', 4821, SAMPLE_CATALOG);
    assert.ok(candidates.length >= 2);
    assert.equal(candidates[0].table, 'customers');
    assert.equal(candidates[0].column, 'id');
    assert.ok(candidates.some((c) => c.table === 'orders' && c.column === 'customer_id'));
  });

  it('infers camelCase customerId -> customers.id', () => {
    const candidates = sqlPeek.inferCandidateQueries('customerId', 42, SAMPLE_CATALOG);
    assert.equal(candidates[0].table, 'customers');
    assert.equal(candidates[0].column, 'id');
  });

  it('infers orders[0].id -> orders.id using jsonPath context', () => {
    const candidates = sqlPeek.inferCandidateQueries('id', 101, SAMPLE_CATALOG, {
      jsonPath: 'orders[0].id'
    });
    assert.equal(candidates[0].table, 'orders');
    assert.equal(candidates[0].column, 'id');
  });

  it('infers table from requestUrl when jsonPath has only root id', () => {
    const candidates = sqlPeek.inferCandidateQueries('id', 99, SAMPLE_CATALOG, {
      jsonPath: 'id',
      requestUrl: 'https://api.local/v1/customers/99'
    });
    assert.equal(candidates[0].table, 'customers');
    assert.equal(candidates[0].column, 'id');
  });

  it('quotes identifiers safely for postgres, sqlite, and mysql with $1 placeholder', () => {
    assert.equal(
      sqlPeek.buildSafeSelectSql('postgres', 'customers', 'id', 20),
      'SELECT * FROM "customers" WHERE "id" = $1 LIMIT 20'
    );
    assert.equal(
      sqlPeek.buildSafeSelectSql('sqlite', 'customers', 'id', 10),
      'SELECT * FROM "customers" WHERE "id" = $1 LIMIT 10'
    );
    assert.equal(
      sqlPeek.buildSafeSelectSql('mysql', 'customers', 'id', 20),
      'SELECT * FROM `customers` WHERE `id` = $1 LIMIT 20'
    );
  });

  it('rejects malicious SQL identifiers like users; DROP TABLE--', () => {
    assert.throws(() => {
      sqlPeek.buildSafeSelectSql('postgres', 'users; DROP TABLE--', 'id');
    }, /Identificador SQL inválido/);

    assert.throws(() => {
      sqlPeek.buildSafeSelectSql('mysql', 'users', 'id OR 1=1');
    }, /Identificador SQL inválido/);

    assert.throws(() => {
      sqlPeek.assertSafeIdentifier('123invalid');
    }, /Identificador SQL inválido/);
  });
});
