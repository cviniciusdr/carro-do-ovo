'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createDbEngine } = require('../../main/db-engine');
const sqlPeek = require('../../renderer/lib/sql-peek');

describe('sql-peek integration (F-15)', () => {
  it('introspects SQLite schema and executes parameterized SELECT query', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdo-sqlpeek-'));
    const dbEngine = createDbEngine({ dataDir: tmpDir });
    const conn = { enabled: true, client: 'sqlite', filename: ':memory:' };

    try {
      const createRes = await dbEngine.executeQuery({
        connection: conn,
        query: 'CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT)',
        params: []
      });
      assert.equal(createRes.ok, true);
      const insRes = await dbEngine.executeQuery({
        connection: conn,
        query: "INSERT INTO customers (id, name, email) VALUES (4821, 'Alice', 'alice@test.com')",
        params: []
      });
      assert.equal(insRes.ok, true);

      const schemaRes = await dbEngine.introspectSchema({ connection: conn });
      assert.equal(schemaRes.ok, true);
      const custTable = schemaRes.tables.find((t) => t.name === 'customers');
      assert.ok(custTable);
      assert.deepEqual(custTable.columns, ['id', 'name', 'email']);

      const candidates = sqlPeek.inferCandidateQueries('customer_id', 4821, schemaRes.tables);
      assert.ok(candidates.length > 0);
      assert.equal(candidates[0].table, 'customers');
      assert.equal(candidates[0].column, 'id');

      const sql = sqlPeek.buildSafeSelectSql('sqlite', candidates[0].table, candidates[0].column, 20);
      const queryRes = await dbEngine.executeQuery({ connection: conn, query: sql, params: [4821] });
      assert.equal(queryRes.ok, true);
      assert.equal(queryRes.rows.length, 1);
      assert.equal(queryRes.rows[0].name, 'Alice');
    } finally {
      dbEngine.closeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
