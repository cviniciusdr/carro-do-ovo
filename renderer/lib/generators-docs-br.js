(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./generators-br') : root.CDO?.generatorsBr
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.generatorsDocsBr = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (baseGen) {
  'use strict';

  const UF_IBGE = {
    RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17',
    MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27',
    SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41',
    SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53'
  };

  const UF_TSE = {
    SP: '01', MG: '02', RJ: '03', RS: '04', BA: '05', PR: '06', CE: '07',
    PE: '08', SC: '09', GO: '10', MA: '11', PB: '12', PA: '13', ES: '14',
    PI: '15', RN: '16', AL: '17', MT: '18', MS: '19', DF: '20', SE: '21',
    AM: '22', RO: '23', AC: '24', AP: '25', RR: '26', TO: '27', ZZ: '28'
  };

  function randDigits(len, rng = Math.random) {
    let s = '';
    for (let i = 0; i < len; i++) s += String(Math.floor(rng() * 10));
    return s;
  }

  function pick(arr, rng = Math.random) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function isMask(args) {
    return Array.isArray(args) && (args[0] === 'mask' || args[0] === true || args[1] === 'mask' || args[1] === true);
  }

  // IN RFB nº 2.229/2026: 12 caracteres [0-9A-Z] + 2 DVs numéricos via (charCode - 48)
  function calcCnpjAlfaDv(chars12) {
    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const val = (ch) => ch.charCodeAt(0) - 48;
    let s1 = 0;
    for (let i = 0; i < 12; i++) s1 += val(chars12[i]) * w1[i];
    const r1 = s1 % 11;
    const d1 = r1 < 2 ? 0 : 11 - r1;
    const full13 = chars12 + String(d1);
    let s2 = 0;
    for (let i = 0; i < 13; i++) s2 += val(full13[i]) * w2[i];
    const r2 = s2 % 11;
    const d2 = r2 < 2 ? 0 : 11 - r2;
    return `${d1}${d2}`;
  }

  function generateRandomCnpjAlfa(rng = Math.random, args = []) {
    const alphanum = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let root8 = '';
    for (let i = 0; i < 8; i++) root8 += alphanum[Math.floor(rng() * alphanum.length)];
    // Garante pelo menos 1 letra para distinguir claramente do CNPJ legado nos testes
    if (!/[A-Z]/.test(root8)) {
      root8 = 'A' + root8.slice(1);
    }
    const base12 = `${root8}0001`;
    const raw = base12 + calcCnpjAlfaDv(base12);
    if (isMask(args)) {
      return `${raw.slice(0, 2)}.${raw.slice(2, 5)}.${raw.slice(5, 8)}/${raw.slice(8, 12)}-${raw.slice(12)}`;
    }
    return raw;
  }

  function validateCnpjAlfa(cnpj) {
    const clean = String(cnpj || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (!/^[0-9A-Z]{12}\d{2}$/.test(clean)) return false;
    return calcCnpjAlfaDv(clean.slice(0, 12)) === clean.slice(12);
  }

  function generateRandomPis(rng = Math.random, args = []) {
    const base = randDigits(10, rng);
    const w = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(base[i]) * w[i];
    const rem = 11 - (sum % 11);
    const dv = rem >= 10 ? 0 : rem;
    const raw = `${base}${dv}`;
    if (isMask(args)) return `${raw.slice(0, 3)}.${raw.slice(3, 8)}.${raw.slice(8, 10)}-${raw.slice(10)}`;
    return raw;
  }

  function validatePis(pis) {
    const s = String(pis || '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(s) || /^(\d)\1{10}$/.test(s)) return false;
    const w = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(s[i]) * w[i];
    const rem = 11 - (sum % 11);
    const dv = rem >= 10 ? 0 : rem;
    return Number(s[10]) === dv;
  }

  function generateRandomCnh(rng = Math.random) {
    const base = randDigits(9, rng);
    let s1 = 0;
    let dsc = 0;
    for (let i = 0, w = 9; i < 9; i++, w--) s1 += Number(base[i]) * w;
    let dv1 = s1 % 11;
    if (dv1 >= 10) {
      dv1 = 0;
      dsc = 2;
    }
    let s2 = 0;
    for (let i = 0, w = 1; i < 9; i++, w++) s2 += Number(base[i]) * w;
    let dv2 = (s2 % 11) - dsc;
    if (dv2 < 0) dv2 += 11;
    if (dv2 >= 10) dv2 = 0;
    return `${base}${dv1}${dv2}`;
  }

  function validateCnh(cnh) {
    const s = String(cnh || '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(s) || /^(\d)\1{10}$/.test(s)) return false;
    let s1 = 0;
    let dsc = 0;
    for (let i = 0, w = 9; i < 9; i++, w--) s1 += Number(s[i]) * w;
    let dv1 = s1 % 11;
    if (dv1 >= 10) {
      dv1 = 0;
      dsc = 2;
    }
    let s2 = 0;
    for (let i = 0, w = 1; i < 9; i++, w++) s2 += Number(s[i]) * w;
    let dv2 = (s2 % 11) - dsc;
    if (dv2 < 0) dv2 += 11;
    if (dv2 >= 10) dv2 = 0;
    return Number(s[9]) === dv1 && Number(s[10]) === dv2;
  }

  function generateRandomTituloEleitor(rng = Math.random, args = []) {
    const ufArg = typeof args[0] === 'string' && args[0] !== 'mask' ? args[0].toUpperCase() : '';
    const ufCode = UF_TSE[ufArg] || pick(Object.values(UF_TSE), rng);
    const seq = randDigits(8, rng);
    const w1 = [2, 3, 4, 5, 6, 7, 8, 9];
    let s1 = 0;
    for (let i = 0; i < 8; i++) s1 += Number(seq[i]) * w1[i];
    let dv1 = s1 % 11;
    if (dv1 === 10) dv1 = 0;
    if (dv1 === 0 && (ufCode === '01' || ufCode === '02')) dv1 = 1;
    const tail = `${ufCode}${dv1}`;
    const w2 = [7, 8, 9];
    let s2 = 0;
    for (let i = 0; i < 3; i++) s2 += Number(tail[i]) * w2[i];
    let dv2 = s2 % 11;
    if (dv2 === 10) dv2 = 0;
    if (dv2 === 0 && (ufCode === '01' || ufCode === '02')) dv2 = 1;
    return `${seq}${ufCode}${dv1}${dv2}`;
  }

  function validateTituloEleitor(titulo) {
    const s = String(titulo || '').replace(/\D/g, '');
    if (!/^\d{12}$/.test(s)) return false;
    const seq = s.slice(0, 8);
    const ufCode = s.slice(8, 10);
    if (Number(ufCode) < 1 || Number(ufCode) > 28) return false;
    const w1 = [2, 3, 4, 5, 6, 7, 8, 9];
    let s1 = 0;
    for (let i = 0; i < 8; i++) s1 += Number(seq[i]) * w1[i];
    let dv1 = s1 % 11;
    if (dv1 === 10) dv1 = 0;
    if (dv1 === 0 && (ufCode === '01' || ufCode === '02')) dv1 = 1;
    if (Number(s[10]) !== dv1) return false;
    const tail = `${ufCode}${dv1}`;
    const w2 = [7, 8, 9];
    let s2 = 0;
    for (let i = 0; i < 3; i++) s2 += Number(tail[i]) * w2[i];
    let dv2 = s2 % 11;
    if (dv2 === 10) dv2 = 0;
    if (dv2 === 0 && (ufCode === '01' || ufCode === '02')) dv2 = 1;
    return Number(s[11]) === dv2;
  }

  function generateRandomCns(rng = Math.random) {
    // Formato definitivo iniciado em 1 ou 2 com soma ponderada divisível por 11
    while (true) {
      const first = pick(['1', '2'], rng);
      const pis = first + randDigits(10, rng);
      let sum = 0;
      for (let i = 0; i < 11; i++) sum += Number(pis[i]) * (15 - i);
      let rem = sum % 11;
      let dv = 11 - rem;
      if (dv === 11) dv = 0;
      if (dv === 10) {
        sum += 2;
        rem = sum % 11;
        dv = 11 - rem;
        return `${pis}001${dv}`;
      }
      return `${pis}000${dv}`;
    }
  }

  function validateCns(cns) {
    const s = String(cns || '').replace(/\D/g, '');
    if (!/^[12789]\d{14}$/.test(s)) return false;
    let sum = 0;
    for (let i = 0; i < 15; i++) sum += Number(s[i]) * (15 - i);
    return sum % 11 === 0;
  }

  function generateRandomRg(rng = Math.random, args = []) {
    const base = randDigits(8, rng);
    let sum = 0;
    for (let i = 0; i < 8; i++) sum += Number(base[i]) * (2 + i);
    const rem = 11 - (sum % 11);
    const dv = rem === 10 ? 'X' : rem === 11 ? '0' : String(rem);
    const raw = `${base}${dv}`;
    if (isMask(args)) return `${raw.slice(0, 2)}.${raw.slice(2, 5)}.${raw.slice(5, 8)}-${raw.slice(8)}`;
    return raw;
  }

  function generateRandomRenavam(rng = Math.random) {
    const base = randDigits(10, rng);
    const w = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(base[i]) * w[i];
    const mod = (sum * 10) % 11;
    const dv = mod >= 10 ? 0 : mod;
    return `${base}${dv}`;
  }

  function validateRenavam(renavam) {
    const s = String(renavam || '').replace(/\D/g, '').padStart(11, '0');
    if (!/^\d{11}$/.test(s)) return false;
    const w = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(s[i]) * w[i];
    const mod = (sum * 10) % 11;
    const dv = mod >= 10 ? 0 : mod;
    return Number(s[10]) === dv;
  }

  function generateRandomChassi(rng = Math.random) {
    const chars = '0123456789ABCDEFGHJKLMNPRSTUVWXYZ'; // Sem I, O, Q
    const wmi = pick(['9BW', '9BG', '9BD', '93H', '9BR'], rng);
    let out = wmi;
    while (out.length < 17) out += chars[Math.floor(rng() * chars.length)];
    return out;
  }

  function generateRandomChaveNfe(rng = Math.random, args = [], opts = {}) {
    const ufCode = pick(Object.values(UF_IBGE), rng);
    const d = new Date(typeof opts.now === 'function' ? opts.now() : Date.now());
    const aamm = `${String(d.getUTCFullYear()).slice(-2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const cnpj = baseGen ? baseGen.generateRandomCnpj(rng) : randDigits(14, rng);
    const mod = pick(['55', '65'], rng);
    const serie = '001';
    const nNF = randDigits(9, rng);
    const tpEmis = '1';
    const cNF = randDigits(8, rng);
    const base43 = `${ufCode}${aamm}${cnpj}${mod}${serie}${nNF}${tpEmis}${cNF}`;
    let sum = 0;
    let w = 2;
    for (let i = base43.length - 1; i >= 0; i--) {
      sum += Number(base43[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const rem = sum % 11;
    const dv = rem < 2 ? 0 : 11 - rem;
    return `${base43}${dv}`;
  }

  function validateChaveNfe(chave) {
    const s = String(chave || '').replace(/\D/g, '');
    if (!/^\d{44}$/.test(s)) return false;
    let sum = 0;
    let w = 2;
    for (let i = 42; i >= 0; i--) {
      sum += Number(s[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const rem = sum % 11;
    const dv = rem < 2 ? 0 : 11 - rem;
    return Number(s[43]) === dv;
  }

  function mod11Std(digits, weights, zeroAs = 0, tenAs = 0) {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += Number(digits[i]) * weights[i];
    const rem = sum % 11;
    if (rem === 0) return zeroAs;
    if (rem === 1) return tenAs;
    return 11 - rem;
  }

  function generateRandomInscricaoEstadual(rng = Math.random, args = []) {
    const uf = (typeof args[0] === 'string' && UF_IBGE[args[0].toUpperCase()] ? args[0].toUpperCase() : pick(Object.keys(UF_IBGE), rng));
    if (uf === 'SP' && baseGen?.generateRandomIeSp) return baseGen.generateRandomIeSp(rng);
    if (uf === 'RJ') {
      const b = randDigits(7, rng);
      const dv = mod11Std(b, [2, 7, 6, 5, 4, 3, 2], 0, 0);
      return `${b}${dv}`;
    }
    if (uf === 'PR') {
      const b = randDigits(8, rng);
      const d1 = mod11Std(b, [3, 2, 7, 6, 5, 4, 3, 2], 0, 0);
      const d2 = mod11Std(b + d1, [4, 3, 2, 7, 6, 5, 4, 3, 2], 0, 0);
      return `${b}${d1}${d2}`;
    }
    if (uf === 'RS') {
      const b = randDigits(9, rng);
      const dv = mod11Std(b, [2, 9, 8, 7, 6, 5, 4, 3, 2], 0, 0);
      return `${b}${dv}`;
    }
    // Padrão genérico 8 + DV Mod11 com prefixo IBGE da UF para demais UFs
    const b = `${UF_IBGE[uf]}${randDigits(6, rng)}`;
    const dv = mod11Std(b, [9, 8, 7, 6, 5, 4, 3, 2], 0, 0);
    return `${b}${dv}`;
  }

  function generateRandomCnae(rng = Math.random) {
    return pick(['6201-5/01', '6202-3/00', '4711-3/02', '6422-1/00', '7319-0/02', '4930-2/02'], rng);
  }

  function generateRandomNcm(rng = Math.random) {
    return pick(['84713019', '85171300', '30049099', '61091000', '22021000', '87032210'], rng);
  }

  function generateRandomCodigoIbge(rng = Math.random) {
    return pick(['3550308', '3304557', '3106200', '4106902', '4314902', '5300108', '2927408', '2304400', '2611606', '1302603'], rng);
  }

  const ENTRIES = [
    { token: '$randomCNPJAlfa', label: 'CNPJ Alfanumérico 2026 (RFB)', category: 'br', generate: generateRandomCnpjAlfa, validate: validateCnpjAlfa },
    { token: '$randomPIS', label: 'PIS / PASEP / NIS', category: 'br', generate: generateRandomPis, validate: validatePis },
    { token: '$randomNIS', label: 'NIS (PIS)', category: 'br', generate: generateRandomPis, validate: validatePis },
    { token: '$randomCNH', label: 'CNH Válida (SENATRAN)', category: 'br', generate: generateRandomCnh, validate: validateCnh },
    { token: '$randomTituloEleitor', label: 'Título de Eleitor (TSE)', category: 'br', generate: generateRandomTituloEleitor, validate: validateTituloEleitor },
    { token: '$randomCNS', label: 'CNS / Cartão SUS', category: 'br', generate: generateRandomCns, validate: validateCns },
    { token: '$randomRG', label: 'RG (SSP-SP)', category: 'br', generate: generateRandomRg },
    { token: '$randomRENAVAM', label: 'RENAVAM (11 dígitos)', category: 'br', generate: generateRandomRenavam, validate: validateRenavam },
    { token: '$randomChassi', label: 'Chassi / VIN (17 chars)', category: 'br', generate: generateRandomChassi },
    { token: '$randomChaveNFe', label: 'Chave NF-e / NFC-e (44 dígitos)', category: 'erp', generate: generateRandomChaveNfe, validate: validateChaveNfe },
    { token: '$randomInscricaoEstadual', label: 'Inscrição Estadual (27 UFs)', category: 'erp', generate: generateRandomInscricaoEstadual },
    { token: '$randomCNAE', label: 'Código CNAE', category: 'erp', generate: generateRandomCnae },
    { token: '$randomNCM', label: 'Código NCM (8 dígitos)', category: 'erp', generate: generateRandomNcm },
    { token: '$randomCodigoIBGE', label: 'Código Município IBGE', category: 'br', generate: generateRandomCodigoIbge }
  ];

  if (baseGen && typeof baseGen.registerGenerators === 'function') {
    baseGen.registerGenerators(ENTRIES);
  }

  return {
    UF_IBGE,
    ENTRIES,
    generateRandomCnpjAlfa,
    validateCnpjAlfa,
    generateRandomPis,
    validatePis,
    generateRandomCnh,
    validateCnh,
    generateRandomTituloEleitor,
    validateTituloEleitor,
    generateRandomCns,
    validateCns,
    generateRandomRg,
    generateRandomRenavam,
    validateRenavam,
    generateRandomChassi,
    generateRandomChaveNfe,
    validateChaveNfe,
    generateRandomInscricaoEstadual,
    generateRandomCnae,
    generateRandomNcm,
    generateRandomCodigoIbge
  };
});
