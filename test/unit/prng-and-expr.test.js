'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createSeededRng, normalizeSeed } = require('../../renderer/lib/prng');
const { parseDynamicExpr, evaluateDynamicExpr, interpolateString } = require('../../renderer/lib/interpolate');
const { GENERATOR_MAP } = require('../../renderer/lib/generators-br');

describe('CARD-01: PRNG & Dynamic Expression Parser', () => {
  it('produces identical sequence for identical numeric or string seeds', () => {
    const r1 = createSeededRng(20261205);
    const r2 = createSeededRng('20261205');
    assert.equal(r1.seed, r2.seed);
    const seq1 = Array.from({ length: 10 }, () => r1());
    const seq2 = Array.from({ length: 10 }, () => r2());
    assert.deepEqual(seq1, seq2);

    const s1 = createSeededRng('sprint-qa');
    const s2 = createSeededRng('sprint-qa');
    assert.equal(normalizeSeed('sprint-qa'), s1.seed);
    assert.deepEqual(
      Array.from({ length: 5 }, () => s1()),
      Array.from({ length: 5 }, () => s2())
    );
  });

  it('parses dynamic expressions with args, index and subPath', () => {
    const p1 = parseDynamicExpr('$randomCPF(mask)');
    assert.equal(p1.name, '$randomCPF');
    assert.deepEqual(p1.args, ['mask']);
    assert.equal(p1.index, null);
    assert.equal(p1.subPath, '');

    const p2 = parseDynamicExpr('$persona[1].endereco.cep');
    assert.equal(p2.name, '$persona');
    assert.equal(p2.index, 1);
    assert.equal(p2.subPath, 'endereco.cep');

    const p3 = parseDynamicExpr('$randomCEP("SP", 5, true)');
    assert.equal(p3.name, '$randomCEP');
    assert.deepEqual(p3.args, ['SP', 5, true]);
  });

  it('interpolates deterministic values and masked CPF/CNPJ with seed', () => {
    const r1 = createSeededRng(42);
    const r2 = createSeededRng(42);
    const out1 = interpolateString('cpf={{$randomCPF(mask)}} cnpj={{$randomCNPJ(mask)}}', {
      generators: GENERATOR_MAP,
      rng: r1
    });
    const out2 = interpolateString('cpf={{$randomCPF(mask)}} cnpj={{$randomCNPJ(mask)}}', {
      generators: GENERATOR_MAP,
      rng: r2
    });
    assert.equal(out1, out2);
    assert.match(out1, /cpf=\d{3}\.\d{3}\.\d{3}-\d{2} cnpj=\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
  });

  it('evaluates subPath on object-returning generators', () => {
    const fakeGens = {
      $obj: () => ({ a: { b: 'ok' }, formatted: 'FMT' })
    };
    assert.equal(evaluateDynamicExpr(parseDynamicExpr('$obj.a.b'), { generators: fakeGens }), 'ok');
    assert.equal(evaluateDynamicExpr(parseDynamicExpr('$obj'), { generators: fakeGens }), 'FMT');
  });
});
