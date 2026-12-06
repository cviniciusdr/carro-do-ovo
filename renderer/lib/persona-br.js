(function (root, factory) {
  const baseGen = typeof require === 'function' ? require('./generators-br') : root.CDO?.generatorsBr;
  const bankGen = typeof require === 'function' ? require('./generators-bank-br') : root.CDO?.generatorsBankBr;
  const logGen = typeof require === 'function' ? require('./generators-logistics-br') : root.CDO?.generatorsLogisticsBr;
  const api = factory(baseGen, bankGen, logGen);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.personaBr = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (baseGen, bankGen, logGen) {
  'use strict';

  const MUNICIPALITIES_BR = [
    { uf: 'SP', cidade: 'São Paulo', ibge: '3550308', ddd: '11', cepMin: 1000, cepMax: 5999 },
    { uf: 'SP', cidade: 'Campinas', ibge: '3509502', ddd: '19', cepMin: 13000, cepMax: 13139 },
    { uf: 'SP', cidade: 'Ribeirão Preto', ibge: '3543402', ddd: '16', cepMin: 14000, cepMax: 14110 },
    { uf: 'RJ', cidade: 'Rio de Janeiro', ibge: '3304557', ddd: '21', cepMin: 20000, cepMax: 23799 },
    { uf: 'RJ', cidade: 'Niterói', ibge: '3303302', ddd: '21', cepMin: 24000, cepMax: 24379 },
    { uf: 'MG', cidade: 'Belo Horizonte', ibge: '3106200', ddd: '31', cepMin: 30000, cepMax: 31999 },
    { uf: 'MG', cidade: 'Uberlândia', ibge: '3170206', ddd: '34', cepMin: 38400, cepMax: 38439 },
    { uf: 'ES', cidade: 'Vitória', ibge: '3205309', ddd: '27', cepMin: 29000, cepMax: 29099 },
    { uf: 'PR', cidade: 'Curitiba', ibge: '4106902', ddd: '41', cepMin: 80000, cepMax: 82999 },
    { uf: 'SC', cidade: 'Florianópolis', ibge: '4205407', ddd: '48', cepMin: 88000, cepMax: 88099 },
    { uf: 'SC', cidade: 'Joinville', ibge: '4209102', ddd: '47', cepMin: 89200, cepMax: 89239 },
    { uf: 'RS', cidade: 'Porto Alegre', ibge: '4314902', ddd: '51', cepMin: 90000, cepMax: 91999 },
    { uf: 'DF', cidade: 'Brasília', ibge: '5300108', ddd: '61', cepMin: 70000, cepMax: 72799 },
    { uf: 'GO', cidade: 'Goiânia', ibge: '5208707', ddd: '62', cepMin: 74000, cepMax: 74894 },
    { uf: 'BA', cidade: 'Salvador', ibge: '2927408', ddd: '71', cepMin: 40000, cepMax: 42599 },
    { uf: 'PE', cidade: 'Recife', ibge: '2611606', ddd: '81', cepMin: 50000, cepMax: 52999 },
    { uf: 'CE', cidade: 'Fortaleza', ibge: '2304400', ddd: '85', cepMin: 60000, cepMax: 61599 },
    { uf: 'RN', cidade: 'Natal', ibge: '2408102', ddd: '84', cepMin: 59000, cepMax: 59139 },
    { uf: 'PB', cidade: 'João Pessoa', ibge: '2507507', ddd: '83', cepMin: 58000, cepMax: 58099 },
    { uf: 'AL', cidade: 'Maceió', ibge: '2704302', ddd: '82', cepMin: 57000, cepMax: 57099 },
    { uf: 'SE', cidade: 'Aracaju', ibge: '2800308', ddd: '79', cepMin: 49000, cepMax: 49099 },
    { uf: 'MA', cidade: 'São Luís', ibge: '2111300', ddd: '98', cepMin: 65000, cepMax: 65109 },
    { uf: 'PI', cidade: 'Teresina', ibge: '2211001', ddd: '86', cepMin: 64000, cepMax: 64099 },
    { uf: 'PA', cidade: 'Belém', ibge: '1501402', ddd: '91', cepMin: 66000, cepMax: 66999 },
    { uf: 'AM', cidade: 'Manaus', ibge: '1302603', ddd: '92', cepMin: 69000, cepMax: 69099 },
    { uf: 'MT', cidade: 'Cuiabá', ibge: '5103403', ddd: '65', cepMin: 78000, cepMax: 78109 },
    { uf: 'MS', cidade: 'Campo Grande', ibge: '5002704', ddd: '67', cepMin: 79000, cepMax: 79129 },
    { uf: 'RO', cidade: 'Porto Velho', ibge: '1100205', ddd: '69', cepMin: 76800, cepMax: 76834 },
    { uf: 'TO', cidade: 'Palmas', ibge: '1721000', ddd: '63', cepMin: 77000, cepMax: 77270 },
    { uf: 'AC', cidade: 'Rio Branco', ibge: '1200401', ddd: '68', cepMin: 69900, cepMax: 69924 },
    { uf: 'AP', cidade: 'Macapá', ibge: '1600303', ddd: '96', cepMin: 68900, cepMax: 68914 },
    { uf: 'RR', cidade: 'Boa Vista', ibge: '1400100', ddd: '95', cepMin: 69300, cepMax: 69339 }
  ];

  const FIRST_NAMES = ['Lucas', 'Mariana', 'Gabriel', 'Beatriz', 'Rafael', 'Camila', 'Thiago', 'Fernanda', 'Bruno', 'Aline', 'Mateus', 'Juliana'];
  const LAST_NAMES = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Costa', 'Ferreira', 'Almeida', 'Pereira', 'Carvalho', 'Ribeiro'];

  function stripAccents(str) {
    return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function pick(arr, rng = Math.random) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function randDigits(len, rng = Math.random) {
    let s = '';
    for (let i = 0; i < len; i++) s += String(Math.floor(rng() * 10));
    return s;
  }

  function buildPersona(rng = Math.random) {
    const first = pick(FIRST_NAMES, rng);
    const last = pick(LAST_NAMES, rng);
    const nome = `${first} ${last}`;
    const slug = `${stripAccents(first)}.${stripAccents(last)}`;
    const tag = Math.floor(10 + rng() * 89);
    const username = `${slug}${tag}`;
    const email = `${username}@exemplo.com.br`;
    const cpf = baseGen ? baseGen.generateRandomCpf(rng) : randDigits(11, rng);
    const cpfFormatado = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;

    const loc = pick(MUNICIPALITIES_BR, rng);
    const prefix5 = String(Math.floor(loc.cepMin + rng() * (loc.cepMax - loc.cepMin + 1))).padStart(5, '0');
    const cep = `${prefix5}${randDigits(3, rng)}`;
    const cepFormatado = `${cep.slice(0, 5)}-${cep.slice(5)}`;
    const logradouro = logGen ? logGen.generateRandomLogradouroBr(rng) : `Rua Brasil, ${Math.floor(10 + rng() * 900)}`;
    const bairro = logGen ? logGen.generateRandomBairroBr(rng) : 'Centro';
    const complemento = logGen ? logGen.generateRandomComplementoBr(rng) : 'Apto 101';

    const celBody = `9${randDigits(8, rng)}`;
    const celular = `${loc.ddd}${celBody}`;
    const celularFormatado = `(${loc.ddd}) 9${celBody.slice(1, 5)}-${celBody.slice(5)}`;
    const whatsapp = `+55${celular}`;

    const contaBancaria = bankGen ? bankGen.generateContaBancaria(rng) : { compe: '001', ispb: '00000000', agencia: '0001', conta: randDigits(7, rng), contaDv: '0', formatted: '001 0001 / 0000000-0' };

    return {
      nome,
      primeiroNome: first,
      sobrenome: last,
      username,
      email,
      cpf,
      cpfFormatado,
      celular,
      celularFormatado,
      whatsapp,
      ddd: loc.ddd,
      endereco: {
        cep,
        cepFormatado,
        logradouro,
        bairro,
        complemento,
        cidade: loc.cidade,
        uf: loc.uf,
        ibge: loc.ibge
      },
      contaBancaria
    };
  }

  function createPersonaScope(rng = Math.random) {
    const cache = new Map();
    return {
      get(index = 0) {
        const idx = Number.isInteger(index) && index >= 0 ? index : 0;
        if (!cache.has(idx)) {
          cache.set(idx, buildPersona(rng));
        }
        return cache.get(idx);
      }
    };
  }

  function resolvePersonaToken(rng = Math.random, _args = [], opts = {}) {
    const idx = typeof opts.index === 'number' ? opts.index : 0;
    const scope = opts.context?.personaScope;
    if (scope && typeof scope.get === 'function') {
      return scope.get(idx);
    }
    return buildPersona(rng);
  }

  const ENTRIES = [
    { token: '$persona', label: 'Persona Coerente BR (objeto completo)', category: 'br', generate: resolvePersonaToken }
  ];

  if (baseGen && typeof baseGen.registerGenerators === 'function') {
    baseGen.registerGenerators(ENTRIES);
  }

  return {
    MUNICIPALITIES_BR,
    ENTRIES,
    buildPersona,
    createPersonaScope,
    resolvePersonaToken
  };
});
