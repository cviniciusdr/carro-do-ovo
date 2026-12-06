'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPersonaScope } = require('../../renderer/lib/persona-br');
const { createSeededRng } = require('../../renderer/lib/prng');
const { interpolateString } = require('../../renderer/lib/interpolate');
const { GENERATOR_MAP, validateCpf } = require('../../renderer/lib/generators-br');
const { validateCepUf } = require('../../renderer/lib/generators-logistics-br');

describe('CARD-04: persona-br (N-34)', () => {
  it('keeps internal consistency across name, email, CPF, CEP/UF, DDD, and bank account within a request', () => {
    const rng = createSeededRng(2026);
    const personaScope = createPersonaScope(rng);
    const body = interpolateString(
      '{"nome":"{{$persona.nome}}","email":"{{$persona.email}}","cpf":"{{$persona.cpf}}","uf":"{{$persona.endereco.uf}}","cep":"{{$persona.endereco.cep}}","cel":"{{$persona.celular}}","banco":"{{$persona.contaBancaria.compe}}"}',
      { generators: GENERATOR_MAP, rng, context: { personaScope } }
    );
    const data = JSON.parse(body);
    assert.equal(validateCpf(data.cpf), true);
    assert.equal(validateCepUf(data.cep, data.uf), true);
    const firstWord = data.nome.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    assert.ok(data.email.startsWith(firstWord));
    assert.match(data.cel, /^\d{2}9\d{8}$/);
    assert.ok(data.banco.length === 3);
  });

  it('supports multiple distinct personas in the same request ($persona[0] vs $persona[1])', () => {
    const rng = createSeededRng(555);
    const personaScope = createPersonaScope(rng);
    const out = interpolateString('{{$persona[0].cpf}}|{{$persona[0].cpf}}|{{$persona[1].cpf}}', {
      generators: GENERATOR_MAP,
      rng,
      context: { personaScope }
    });
    const [p0a, p0b, p1] = out.split('|');
    assert.equal(p0a, p0b);
    assert.notEqual(p0a, p1);
  });
});
