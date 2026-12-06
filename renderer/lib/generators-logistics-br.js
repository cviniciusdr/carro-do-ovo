(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./generators-br') : root.CDO?.generatorsBr
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.generatorsLogisticsBr = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (baseGen) {
  'use strict';

  // Faixas postais oficiais dos Correios por UF (prefixo de 5 dígitos [min, max])
  const UF_CEP_RANGES = {
    SP: [1000, 19999], RJ: [20000, 28999], ES: [29000, 29999], MG: [30000, 39999],
    BA: [40000, 48999], SE: [49000, 49999], PE: [50000, 56999], AL: [57000, 57999],
    PB: [58000, 58999], RN: [59000, 59999], CE: [60000, 63999], PI: [64000, 64999],
    MA: [65000, 65999], PA: [66000, 68899], AP: [68900, 68999], AM: [69000, 69299],
    RR: [69300, 69399], AC: [69900, 69999], DF: [70000, 73699], GO: [72800, 76799],
    TO: [77000, 77999], MT: [78000, 78899], RO: [76800, 76999], MS: [79000, 79999],
    PR: [80000, 87999], SC: [88000, 89999], RS: [90000, 99999]
  };

  function pick(arr, rng = Math.random) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function randDigits(len, rng = Math.random) {
    let s = '';
    for (let i = 0; i < len; i++) s += String(Math.floor(rng() * 10));
    return s;
  }

  function calcSroDv(digits8) {
    const w = [8, 6, 4, 2, 3, 5, 9, 7];
    let sum = 0;
    for (let i = 0; i < 8; i++) sum += Number(digits8[i]) * w[i];
    const rem = sum % 11;
    if (rem === 0) return '5';
    if (rem === 1) return '0';
    return String(11 - rem);
  }

  function generateRandomRastreioCorreios(rng = Math.random, args = []) {
    const prefix = typeof args[0] === 'string' && /^[A-Z]{2}$/i.test(args[0])
      ? args[0].toUpperCase()
      : pick(['AA', 'AB', 'BR', 'DG', 'LB', 'NX', 'OA', 'PX', 'QB', 'SX'], rng);
    const num8 = randDigits(8, rng);
    const dv = calcSroDv(num8);
    return `${prefix}${num8}${dv}BR`;
  }

  function validateRastreioCorreios(code) {
    const s = String(code || '').trim().toUpperCase();
    const m = /^([A-Z]{2})(\d{8})(\d)BR$/.exec(s);
    if (!m) return false;
    return calcSroDv(m[2]) === m[3];
  }

  function generateRandomRntrc(rng = Math.random) {
    return randDigits(9, rng);
  }

  function generateRandomCiot(rng = Math.random) {
    const base15 = randDigits(15, rng);
    let sum = 0;
    let w = 2;
    for (let i = base15.length - 1; i >= 0; i--) {
      sum += Number(base15[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const rem = sum % 11;
    const dv = rem < 2 ? 0 : 11 - rem;
    return `${base15}${dv}`;
  }

  function generateRandomPlacaAntiga(rng = Math.random) {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const L = () => letters[Math.floor(rng() * letters.length)];
    return `${L()}${L()}${L()}-${randDigits(4, rng)}`;
  }

  function generateRandomCepReal(rng = Math.random, args = []) {
    const mask = args.includes('mask') || args.includes(true);
    const ufArg = args.find((a) => typeof a === 'string' && UF_CEP_RANGES[a.toUpperCase()]);
    const uf = ufArg ? ufArg.toUpperCase() : pick(Object.keys(UF_CEP_RANGES), rng);
    const [minP, maxP] = UF_CEP_RANGES[uf];
    const prefix5 = String(Math.floor(minP + rng() * (maxP - minP + 1))).padStart(5, '0');
    const suffix3 = randDigits(3, rng);
    const raw = `${prefix5}${suffix3}`;
    return mask ? `${prefix5}-${suffix3}` : raw;
  }

  function validateCepUf(cep, uf) {
    const clean = String(cep || '').replace(/\D/g, '');
    const range = UF_CEP_RANGES[String(uf || '').toUpperCase()];
    if (!/^\d{8}$/.test(clean) || !range) return false;
    const p5 = Number(clean.slice(0, 5));
    return p5 >= range[0] && p5 <= range[1];
  }

  function generateRandomLogradouroBr(rng = Math.random) {
    const tipos = ['Rua', 'Avenida', 'Alameda', 'Travessa', 'Praça'];
    const nomes = ['das Flores', 'Paulista', 'Brasil', 'Getúlio Vargas', 'Tiradentes', 'Santos Dumont', 'Sete de Setembro', 'Pinheiros', 'Ipiranga', 'Copacabana'];
    return `${pick(tipos, rng)} ${pick(nomes, rng)}, ${Math.floor(10 + rng() * 1990)}`;
  }

  function generateRandomBairroBr(rng = Math.random) {
    return pick(['Centro', 'Jardins', 'Pinheiros', 'Moema', 'Bela Vista', 'Savassi', 'Boa Viagem', 'Barra da Tijuca', 'Moinhos de Vento', 'Asa Sul'], rng);
  }

  function generateRandomComplementoBr(rng = Math.random) {
    return pick([
      `Apto ${Math.floor(11 + rng() * 140)}`,
      `Bloco ${pick(['A', 'B', 'C'], rng)} Apto ${Math.floor(101 + rng() * 800)}`,
      `Sala ${Math.floor(101 + rng() * 500)}`,
      `Casa ${Math.floor(1 + rng() * 20)}`,
      'Fundos'
    ], rng);
  }

  function generateRandomPontoReferenciaBr(rng = Math.random) {
    return pick(['Portaria 2', 'Próximo ao metrô', 'Em frente à praça', 'Ao lado da padaria', 'Esquina com a avenida principal'], rng);
  }

  function generateRandomRazaoSocial(rng = Math.random) {
    const base = pick(['Horizonte', 'Atlântico', 'Pampa', 'Cerrado', 'Alvorada', 'Vanguarda', 'Sulamericana', 'Planalto'], rng);
    const ramo = pick(['Tecnologia', 'Logística', 'Comércio', 'Serviços', 'Pagamentos', 'Alimentos', 'Consultoria'], rng);
    const tipo = pick(['Ltda.', 'S.A.', 'SLU', 'ME'], rng);
    return `${base} ${ramo} ${tipo}`;
  }

  function generateRandomNomeFantasia(rng = Math.random) {
    return pick(['Ovo Express', 'Pão & Ponto', 'Norte Sul', 'Verde Vale', 'Pixel BR', 'Rota Certa', 'Mercado Bom', 'Fast Pag'], rng);
  }

  function generateRandomTelefoneFixo(rng = Math.random, args = []) {
    const ddd = pick(['11', '21', '31', '41', '51', '61', '71', '81'], rng);
    const first = pick(['2', '3', '4', '5'], rng);
    const rest = randDigits(7, rng);
    if (args.includes('mask') || args.includes(true)) return `(${ddd}) ${first}${rest.slice(0, 3)}-${rest.slice(3)}`;
    return `${ddd}${first}${rest}`;
  }

  function generateRandomModeloVeiculoBr(rng = Math.random) {
    return pick(['Fiat Strada', 'VW Polo', 'Chevrolet Onix', 'Hyundai HB20', 'Toyota Corolla', 'Honda HR-V', 'Jeep Compass', 'Honda CG 160'], rng);
  }

  function generateRandomCorVeiculoBr(rng = Math.random) {
    return pick(['Branco', 'Prata', 'Preto', 'Cinza', 'Vermelho', 'Azul'], rng);
  }

  const ENTRIES = [
    { token: '$randomRastreioCorreios', label: 'Rastreio Correios SRO (UPU S10)', category: 'br', generate: generateRandomRastreioCorreios, validate: validateRastreioCorreios },
    { token: '$randomRNTRC', label: 'RNTRC (ANTT)', category: 'br', generate: generateRandomRntrc },
    { token: '$randomCIOT', label: 'CIOT Frete (16 dígitos)', category: 'br', generate: generateRandomCiot },
    { token: '$randomPlacaAntiga', label: 'Placa Antiga (ABC-1234)', category: 'br', generate: generateRandomPlacaAntiga },
    { token: '$randomCEPReal', label: 'CEP Real por UF', category: 'br', generate: generateRandomCepReal },
    { token: '$randomLogradouroBR', label: 'Logradouro BR', category: 'br', generate: generateRandomLogradouroBr },
    { token: '$randomBairroBR', label: 'Bairro BR', category: 'br', generate: generateRandomBairroBr },
    { token: '$randomComplementoBR', label: 'Complemento Endereço BR', category: 'br', generate: generateRandomComplementoBr },
    { token: '$randomPontoReferenciaBR', label: 'Ponto de Referência BR', category: 'br', generate: generateRandomPontoReferenciaBr },
    { token: '$randomRazaoSocial', label: 'Razão Social PJ', category: 'br', generate: generateRandomRazaoSocial },
    { token: '$randomNomeFantasia', label: 'Nome Fantasia PJ', category: 'br', generate: generateRandomNomeFantasia },
    { token: '$randomTelefoneFixo', label: 'Telefone Fixo BR', category: 'br', generate: generateRandomTelefoneFixo },
    { token: '$randomModeloVeiculoBR', label: 'Modelo Veículo BR', category: 'br', generate: generateRandomModeloVeiculoBr },
    { token: '$randomCorVeiculoBR', label: 'Cor Veículo BR', category: 'br', generate: generateRandomCorVeiculoBr }
  ];

  if (baseGen && typeof baseGen.registerGenerators === 'function') {
    baseGen.registerGenerators(ENTRIES);
  }

  return {
    UF_CEP_RANGES,
    ENTRIES,
    generateRandomRastreioCorreios,
    validateRastreioCorreios,
    generateRandomRntrc,
    generateRandomCiot,
    generateRandomPlacaAntiga,
    generateRandomCepReal,
    validateCepUf,
    generateRandomLogradouroBr,
    generateRandomBairroBr,
    generateRandomComplementoBr,
    generateRandomPontoReferenciaBr,
    generateRandomRazaoSocial,
    generateRandomNomeFantasia,
    generateRandomTelefoneFixo,
    generateRandomModeloVeiculoBr,
    generateRandomCorVeiculoBr
  };
});
