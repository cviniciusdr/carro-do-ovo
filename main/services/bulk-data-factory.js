'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { CdoError } = require('../errors');
const { createSeededRng } = require('../../renderer/lib/prng');
const { GENERATOR_MAP } = require('../../renderer/lib/generators-br');
const { createPersonaScope } = require('../../renderer/lib/persona-br');
const { interpolateString } = require('../../renderer/lib/interpolate');
const customGenLib = require('../../renderer/lib/custom-generators');

const SQL_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const COL_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function sqlLiteral(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function createBulkDataFactory({ dbEngine = null, broadcast = () => {} } = {}) {
  const cancelledJobs = new Set();

  function cancel(jobId) {
    if (jobId) cancelledJobs.add(jobId);
    return { ok: true };
  }

  function buildGeneratorMap(customGenerators = []) {
    const custom = {};
    for (const def of customGenerators || []) {
      if (!def || !def.token) continue;
      const tok = String(def.token).startsWith('$') ? def.token : `$${def.token}`;
      custom[tok] = customGenLib.createCustomGeneratorFn({ ...def, token: tok });
    }
    return { ...GENERATOR_MAP, ...custom };
  }

  function* iterateRows({ columns = [], count = 10, seed = undefined, customGenerators = [] } = {}) {
    const total = Math.max(1, Math.min(100000, Number(count) || 1));
    const rng = seed !== undefined && seed !== null && seed !== '' ? createSeededRng(seed) : Math.random;
    const generators = buildGeneratorMap(customGenerators);
    const uniqueSets = new Map();
    for (const col of columns) {
      if (col.unique) uniqueSets.set(col.name, new Set());
    }

    for (let i = 0; i < total; i++) {
      const personaScope = createPersonaScope(rng);
      const row = {};
      for (const col of columns) {
        const tpl = String(col.generator || col.template || '');
        let val = '';
        const set = uniqueSets.get(col.name);
        const maxAttempts = set ? 50 : 1;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          val = tpl.includes('{{')
            ? interpolateString(tpl, { generators, rng, context: { personaScope } })
            : tpl.startsWith('$')
            ? interpolateString(`{{${tpl}}}`, { generators, rng, context: { personaScope } })
            : tpl;
          if (!set) break;
          if (!set.has(val)) {
            set.add(val);
            break;
          }
          if (attempt === maxAttempts - 1) {
            throw new CdoError('UNIQUE_COLLISION_EXHAUSTED', `Não foi possível gerar valor único para coluna "${col.name}" após ${maxAttempts} tentativas.`);
          }
        }
        row[col.name] = val;
      }
      yield row;
    }
  }

  async function exportToFile({ jobId = null, filePath, format = 'csv', tableName = 'massa', columns = [], count = 100, seed = undefined, customGenerators = [] } = {}) {
    if (!filePath) throw new CdoError('INVALID_PATH', 'Caminho do arquivo de saída obrigatório.');
    if (!Array.isArray(columns) || columns.length === 0) throw new CdoError('INVALID_COLUMNS', 'Defina ao menos 1 coluna.');
    if (!path.isAbsolute(filePath)) throw new CdoError('INVALID_PATH', 'Informe o caminho completo do arquivo de saída.');
    const resolved = path.resolve(filePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const stream = fs.createWriteStream(resolved, 'utf8');
    const fmt = String(format || 'csv').toLowerCase();
    const total = Math.max(1, Math.min(100000, Number(count) || 1));

    const writeChunk = async (str) => {
      if (!stream.write(str)) {
        await new Promise((res) => stream.once('drain', res));
      }
    };

    try {
      if (fmt === 'csv') {
        await writeChunk(`${columns.map((c) => csvEscape(c.name)).join(',')}\n`);
      } else if (fmt === 'json') {
        await writeChunk('[\n');
      } else if (fmt === 'sql') {
        if (!SQL_IDENT_RE.test(tableName)) throw new CdoError('INVALID_SQL_IDENTIFIER', 'Nome de tabela SQL inválido.');
        for (const c of columns) {
          if (!COL_IDENT_RE.test(c.name)) throw new CdoError('INVALID_SQL_IDENTIFIER', `Nome de coluna inválido: ${c.name}`);
        }
      }

      let idx = 0;
      for (const row of iterateRows({ columns, count: total, seed, customGenerators })) {
        if (jobId && cancelledJobs.has(jobId)) {
          cancelledJobs.delete(jobId);
          return { ok: false, canceled: true, written: idx };
        }
        if (fmt === 'csv') {
          await writeChunk(`${columns.map((c) => csvEscape(row[c.name])).join(',')}\n`);
        } else if (fmt === 'ndjson') {
          await writeChunk(`${JSON.stringify(row)}\n`);
        } else if (fmt === 'json') {
          await writeChunk(`${idx > 0 ? ',\n' : ''}  ${JSON.stringify(row)}`);
        } else if (fmt === 'sql') {
          const cols = columns.map((c) => c.name).join(', ');
          const vals = columns.map((c) => sqlLiteral(row[c.name])).join(', ');
          await writeChunk(`INSERT INTO ${tableName} (${cols}) VALUES (${vals});\n`);
        }
        idx++;
        if (idx % 1000 === 0 || idx === total) {
          broadcast('pm:datagen:progress', { jobId, current: idx, total });
          // Libera o event loop para o pedido de cancelamento chegar.
          await new Promise((resolve) => setImmediate(resolve));
        }
      }

      if (fmt === 'json') await writeChunk('\n]\n');
      await new Promise((res, rej) => {
        stream.end(res);
        stream.on('error', rej);
      });
      return { ok: true, filePath: resolved, format: fmt, written: idx };
    } catch (err) {
      stream.destroy();
      throw err;
    }
  }

  async function seedTable({ profile, connection, tableName, columns = [], count = 10, seed = undefined, customGenerators = [] } = {}) {
    if (profile?.isProduction === true) {
      throw new CdoError('SEED_FORBIDDEN_IN_PROD', 'Seed direto bloqueado em Profile marcado como Produção.');
    }
    if (!dbEngine) throw new CdoError('DB_ENGINE_UNAVAILABLE', 'Motor de banco indisponível.');
    if (!SQL_IDENT_RE.test(String(tableName || ''))) {
      throw new CdoError('INVALID_SQL_IDENTIFIER', 'Nome de tabela SQL inválido.');
    }
    for (const c of columns) {
      if (!COL_IDENT_RE.test(String(c.name || ''))) {
        throw new CdoError('INVALID_SQL_IDENTIFIER', `Nome de coluna SQL inválido: ${c.name}`);
      }
    }
    const client = String(connection?.client || 'postgres').toLowerCase();
    const colNames = columns.map((c) => c.name);
    const placeholders = colNames.map((_, idx) => (client === 'postgres' ? `$${idx + 1}` : '?')).join(', ');
    const sql = `INSERT INTO ${tableName} (${colNames.join(', ')}) VALUES (${placeholders})`;

    let inserted = 0;
    for (const row of iterateRows({ columns, count, seed, customGenerators })) {
      const params = colNames.map((n) => row[n]);
      const res = await dbEngine.executeQuery({ connection, query: sql, params });
      if (!res?.ok) {
        throw new CdoError('SEED_QUERY_FAILED', res?.error || 'Falha ao inserir linha no banco.');
      }
      inserted++;
    }
    return { ok: true, tableName, inserted };
  }

  return {
    iterateRows,
    exportToFile,
    seedTable,
    cancel
  };
}

module.exports = {
  createBulkDataFactory
};
