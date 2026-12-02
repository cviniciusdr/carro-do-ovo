'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createDbEngine } = require('../../main/db-engine');
const sqlTimeTravel = require('../../renderer/lib/sql-timetravel');

describe('sql-timetravel integration (F-08)', () => {
  it('snapshots row before DELETE, restores via rollback, and makes second DELETE succeed 200', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdo-sqltt-'));
    const dbEngine = createDbEngine({ dataDir: tmpDir });
    const conn = { enabled: true, client: 'sqlite', filename: ':memory:' };

    await dbEngine.executeQuery({
      connection: conn,
      query: 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)',
      params: []
    });
    await dbEngine.executeQuery({
      connection: conn,
      query: "INSERT INTO users (id, name) VALUES (1, 'Bob')",
      params: []
    });

    const server = http.createServer(async (req, res) => {
      if (req.method === 'DELETE' && req.url === '/users/1') {
        const existing = await dbEngine.executeQuery({ connection: conn, query: 'SELECT * FROM users WHERE id = $1', params: [1] });
        if (!existing.rows.length) {
          res.writeHead(404);
          res.end(JSON.stringify({ error: 'not found' }));
          return;
        }
        await dbEngine.executeQuery({ connection: conn, query: 'DELETE FROM users WHERE id = $1', params: [1] });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deleted: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      const snapSql = sqlTimeTravel.buildSnapshotSelectSql('sqlite', 'users', 'id = $1', 51);
      const beforeRes = await dbEngine.executeQuery({ connection: conn, query: snapSql, params: [1] });
      assert.equal(beforeRes.rows.length, 1);

      const del1 = await fetch(`http://127.0.0.1:${port}/users/1`, { method: 'DELETE' });
      assert.equal(del1.status, 200);

      const afterRes = await dbEngine.executeQuery({ connection: conn, query: snapSql, params: [1] });
      assert.equal(afterRes.rows.length, 0);

      const stmts = sqlTimeTravel.buildRestoreStatements('sqlite', 'users', 'id', beforeRes.rows, afterRes.rows);
      assert.equal(stmts.length, 1);
      for (const st of stmts) {
        const r = await dbEngine.executeQuery({ connection: conn, query: st.sql, params: st.params });
        assert.equal(r.ok, true);
      }

      const del2 = await fetch(`http://127.0.0.1:${port}/users/1`, { method: 'DELETE' });
      assert.equal(del2.status, 200);
    } finally {
      dbEngine.closeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
