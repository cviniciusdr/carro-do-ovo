'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const bankBr = require('../../renderer/lib/generators-bank-br');
const { createSeededRng } = require('../../renderer/lib/prng');
const { validateLuhn, validateBoleto } = require('../../renderer/lib/generators-br');

describe('CARD-02: generators-bank-br (N-31)', () => {
  it('generates and validates 200 BB, Itau, Bradesco, Santander, and Caixa accounts', () => {
    const rng = createSeededRng(1001);
    for (let i = 0; i < 200; i++) {
      assert.equal(bankBr.validateContaBB(bankBr.generateContaBB(rng)), true);
      assert.equal(bankBr.validateContaItau(bankBr.generateContaItau(rng)), true);
      assert.equal(bankBr.validateContaBradesco(bankBr.generateContaBradesco(rng)), true);
      assert.equal(bankBr.validateContaSantander(bankBr.generateContaSantander(rng)), true);
      assert.equal(bankBr.validateContaCaixa(bankBr.generateContaCaixa(rng)), true);
    }
    assert.equal(bankBr.validateContaBB({ agencia: '1234', agenciaDv: '?', conta: '12345678', contaDv: '?' }), false);
    assert.equal(bankBr.validateContaItau({ agencia: '1234', conta: '12345', contaDv: '99' }), false);
  });

  it('generates Pix DICT keys, dynamic EMV payload, and 32-char SPI EndToEndId', () => {
    const rng = createSeededRng(2026);
    assert.match(bankBr.generateRandomChavePix(rng, ['celular']), /^\+55\d{2}9\d{8}$/);
    assert.match(bankBr.generateRandomChavePix(rng, ['evp']), /^[0-9a-f-]{36}$/);
    const dyn = bankBr.generateRandomPixDinamicoPayload(rng);
    assert.ok(dyn.includes('pix.exemplo.com.br/qr/v2/'));
    const e2e = bankBr.generateRandomPixE2EId(rng);
    assert.equal(e2e.length, 32);
    assert.equal(bankBr.validatePixE2EId(e2e), true);
  });

  it('generates coupled Boleto Par (47 + 44) and valid 48-digit Concessionaria', () => {
    const rng = createSeededRng(303);
    const par = bankBr.generateRandomBoletoPar(rng);
    assert.equal(par.linhaDigitavel.length, 47);
    assert.equal(par.codigoBarras.length, 44);
    assert.equal(validateBoleto(par.linhaDigitavel), true);
    const conc = bankBr.generateRandomBoletoConcessionaria(rng);
    assert.equal(conc.length, 48);
    assert.equal(bankBr.validateBoletoConcessionaria(conc), true);
  });

  it('generates valid Elo/Hipercard/Amex/Beneficio Luhn, acquiring IDs, B3 ISIN, and SUSEP', () => {
    const rng = createSeededRng(404);
    assert.equal(validateLuhn(bankBr.generateRandomCartaoElo(rng)), true);
    assert.equal(validateLuhn(bankBr.generateRandomCartaoHipercard(rng)), true);
    assert.equal(validateLuhn(bankBr.generateRandomCartaoAmex(rng)), true);
    assert.equal(validateLuhn(bankBr.generateRandomCartaoBeneficio(rng, ['alelo'])), true);
    assert.match(bankBr.generateRandomNsu(rng), /^\d{12}$/);
    assert.match(bankBr.generateRandomTid(rng), /^[0-9A-F]{20}$/);
    assert.match(bankBr.generateRandomCodigoAutorizacao(rng), /^[0-9A-Z]{6}$/);
    const isin = bankBr.generateRandomIsinBr(rng);
    assert.equal(bankBr.validateIsinBr(isin), true);
    assert.match(bankBr.generateRandomProcessoSusep(rng), /^15414\.\d{6}\/\d{4}-\d{2}$/);
  });
});
