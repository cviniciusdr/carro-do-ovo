'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const docsBr = require('../../renderer/lib/generators-docs-br');
const logBr = require('../../renderer/lib/generators-logistics-br');
const timeTech = require('../../renderer/lib/generators-time-tech');
const { createSeededRng } = require('../../renderer/lib/prng');

describe('CARD-03: generators-docs-br, logistics-br, time-tech', () => {
  it('generates and validates 2026 alphanumeric CNPJ, PIS, CNH, Titulo, CNS, RENAVAM, and NF-e 44', () => {
    const rng = createSeededRng(777);
    for (let i = 0; i < 50; i++) {
      const alfa = docsBr.generateRandomCnpjAlfa(rng);
      assert.equal(docsBr.validateCnpjAlfa(alfa), true);
      assert.match(alfa, /^[0-9A-Z]{12}\d{2}$/);
      assert.equal(docsBr.validatePis(docsBr.generateRandomPis(rng)), true);
      assert.equal(docsBr.validateCnh(docsBr.generateRandomCnh(rng)), true);
      assert.equal(docsBr.validateTituloEleitor(docsBr.generateRandomTituloEleitor(rng)), true);
      assert.equal(docsBr.validateCns(docsBr.generateRandomCns(rng)), true);
      assert.equal(docsBr.validateRenavam(docsBr.generateRandomRenavam(rng)), true);
      assert.equal(docsBr.validateChaveNfe(docsBr.generateRandomChaveNfe(rng)), true);
    }
    assert.equal(docsBr.validateCnpjAlfa('12ABC345000199'), false);
    assert.match(docsBr.generateRandomCnpjAlfa(rng, ['mask']), /^[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/0001-\d{2}$/);
    assert.ok(docsBr.generateRandomInscricaoEstadual(rng, ['PR']).length >= 9);
  });

  it('generates valid Correios SRO (UPU S10), CIOT, and UF-matched CEP ranges', () => {
    const rng = createSeededRng(888);
    for (let i = 0; i < 50; i++) {
      const sro = logBr.generateRandomRastreioCorreios(rng);
      assert.equal(logBr.validateRastreioCorreios(sro), true);
      assert.equal(logBr.validateCepUf(logBr.generateRandomCepReal(rng, ['SP']), 'SP'), true);
      assert.equal(logBr.validateCepUf(logBr.generateRandomCepReal(rng, ['BA']), 'BA'), true);
      assert.equal(logBr.validateCepUf(logBr.generateRandomCepReal(rng, ['RS']), 'RS'), true);
    }
    assert.equal(logBr.validateRastreioCorreios('AA000000000BR'), false);
    assert.match(logBr.generateRandomPlacaAntiga(rng), /^[A-Z]{3}-\d{4}$/);
    assert.match(logBr.generateRandomCiot(rng), /^\d{16}$/);
  });

  it('computes FEBRABAN movable holidays (Carnival/Good Friday/Corpus Christi) and sortable UUIDv7/ULID', () => {
    const holidays2026 = timeTech.getFebrabanHolidays(2026);
    assert.equal(holidays2026.has('2026-02-17'), true); // Terça de Carnaval 2026
    assert.equal(holidays2026.has('2026-04-03'), true); // Sexta-Feira Santa 2026
    assert.equal(holidays2026.has('2026-06-04'), true); // Corpus Christi 2026
    assert.equal(holidays2026.has('2026-11-20'), true); // Consciência Negra

    // Sexta 2026-04-03 é feriado, +1 dia útil a partir de 2026-04-02 deve cair em 2026-04-06 (segunda)
    const nextBiz = timeTech.generateBusinessDay(Math.random, ['+1d', 'YYYY-MM-DD'], {
      now: () => Date.UTC(2026, 3, 2)
    });
    assert.equal(nextBiz, '2026-04-06');

    const rng = createSeededRng(999);
    const u1 = timeTech.generateUuidV7(rng, [], { now: () => 1765000000000 });
    const u2 = timeTech.generateUuidV7(rng, [], { now: () => 1765000001000 });
    assert.match(u1, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(u1 < u2);

    const ul1 = timeTech.generateUlid(rng, [], { now: () => 1765000000000 });
    const ul2 = timeTech.generateUlid(rng, [], { now: () => 1765000001000 });
    assert.equal(ul1.length, 26);
    assert.ok(ul1 < ul2);
  });
});
