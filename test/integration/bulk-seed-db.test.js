'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createDbEngine } = require('../../main/db-engine');
const { createBulkDataFactory } = require('../../main/services/bulk-data-factory');

describe('CARD-12: massa em lote', () => {
  it('insere em um SQLite real e recusa Produção', async () => {
    const dbEngine = createDbEngine();
    const connection = { client: 'sqlite', file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ovo-seed-')), 'a.db') };
    connection.database = connection.file;
    await dbEngine.executeQuery({ connection, query: 'CREATE TABLE pessoas (nome TEXT, cpf TEXT)' });
    const factory = createBulkDataFactory({ dbEngine });
    const columns = [{ name: 'nome', generator: '{{$persona.nome}}' }, { name: 'cpf', generator: '{{$persona.cpf}}' }];
    try {
      assert.equal((await factory.seedTable({ connection, tableName: 'pessoas', columns, count: 5 })).inserted, 5);
      const res = await dbEngine.executeQuery({ connection, query: 'SELECT COUNT(*) AS n FROM pessoas WHERE length(cpf) > 0' });
      assert.equal(Number(res.rows[0].n), 5);
      await assert.rejects(factory.seedTable({ profile: { isProduction: true }, connection, tableName: 'pessoas', columns }), /Produção/);
    } finally {
      await dbEngine.closeAll();
    }
  });

  it('exige caminho completo e permite cancelar', async () => {
    let factory;
    factory = createBulkDataFactory({ broadcast: (_c, p) => setImmediate(() => factory.cancel(p.jobId)) });
    const columns = [{ name: 'a', generator: 'x' }];
    await assert.rejects(factory.exportToFile({ filePath: 'massa.csv', columns }), /caminho completo/);
    const filePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ovo-bulk-')), 'a.csv');
    const res = await factory.exportToFile({ jobId: 'j', filePath, columns, count: 50000 });
    assert.equal(res.canceled, true);
  });
});
