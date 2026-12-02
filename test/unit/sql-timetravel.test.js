'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlTimeTravel = require('../../renderer/lib/sql-timetravel');

describe('sql-timetravel (F-08)', () => {
  it('generates INSERT for rows deleted during request', () => {
    const beforeRows = [{ id: 1, name: 'Alice', email: 'alice@example.com' }];
    const afterRows = [];

    const stmts = sqlTimeTravel.buildRestoreStatements('postgres', 'users', 'id', beforeRows, afterRows);
    assert.equal(stmts.length, 1);
    assert.equal(
      stmts[0].sql,
      'INSERT INTO "users" ("id", "name", "email") VALUES ($1, $2, $3)'
    );
    assert.deepEqual(stmts[0].params, [1, 'Alice', 'alice@example.com']);
  });

  it('generates UPDATE with ONLY changed columns for modified rows', () => {
    const beforeRows = [{ id: 10, name: 'Bob', status: 'pending', total: 100 }];
    const afterRows = [{ id: 10, name: 'Bob', status: 'paid', total: 150 }];

    const stmts = sqlTimeTravel.buildRestoreStatements('mysql', 'orders', 'id', beforeRows, afterRows);
    assert.equal(stmts.length, 1);
    assert.equal(
      stmts[0].sql,
      'UPDATE `orders` SET `status` = $1, `total` = $2 WHERE `id` = $3'
    );
    assert.deepEqual(stmts[0].params, ['pending', 100, 10]);
  });

  it('emits no statements when rows are unchanged', () => {
    const rows = [{ id: 1, name: 'Same' }];
    const stmts = sqlTimeTravel.buildRestoreStatements('sqlite', 'users', 'id', rows, [{ id: 1, name: 'Same' }]);
    assert.deepEqual(stmts, []);
  });

  it('generates DELETE for rows inserted during request', () => {
    const beforeRows = [];
    const afterRows = [{ id: 99, name: 'NewUser' }];

    const stmts = sqlTimeTravel.buildRestoreStatements('sqlite', 'users', 'id', beforeRows, afterRows);
    assert.equal(stmts.length, 1);
    assert.equal(stmts[0].sql, 'DELETE FROM "users" WHERE "id" = $1');
    assert.deepEqual(stmts[0].params, [99]);
  });

  it('throws when snapshot exceeds 50 rows', () => {
    const fiftyOne = Array.from({ length: 51 }, (_, i) => ({ id: i + 1 }));
    assert.throws(() => {
      sqlTimeTravel.validateSnapshotLimit(fiftyOne);
    }, /50/);

    assert.throws(() => {
      sqlTimeTravel.buildRestoreStatements('postgres', 'users', 'id', fiftyOne, []);
    }, /50/);

    const fifty = Array.from({ length: 50 }, (_, i) => ({ id: i + 1 }));
    assert.equal(sqlTimeTravel.validateSnapshotLimit(fifty), true);
  });

  it('rejects invalid SQL identifiers for table, pkColumn, and columns', () => {
    assert.throws(() => {
      sqlTimeTravel.buildRestoreStatements('postgres', 'users; DROP TABLE--', 'id', [], []);
    }, /Identificador SQL inválido/);

    assert.throws(() => {
      sqlTimeTravel.buildRestoreStatements('postgres', 'users', 'id; --', [], []);
    }, /Identificador SQL inválido/);

    assert.throws(() => {
      sqlTimeTravel.buildRestoreStatements('postgres', 'users', 'id', [{ id: 1, 'bad col': 'x' }], []);
    }, /Identificador SQL inválido/);
  });
});
