(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./generators-br') : root.CDO?.generatorsBr
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.generatorsBankBr = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (baseGen) {
  'use strict';

  const BANKS_BR = [
    { compe: '001', ispb: '00000000', name: 'Banco do Brasil' },
    { compe: '341', ispb: '60701190', name: 'Itaú Unibanco' },
    { compe: '237', ispb: '60746948', name: 'Bradesco' },
    { compe: '033', ispb: '90400888', name: 'Santander' },
    { compe: '104', ispb: '00360305', name: 'Caixa Econômica Federal' },
    { compe: '260', ispb: '18236120', name: 'Nubank' },
    { compe: '077', ispb: '00416968', name: 'Banco Inter' },
    { compe: '208', ispb: '30306294', name: 'BTG Pactual' },
    { compe: '336', ispb: '31872495', name: 'C6 Bank' },
    { compe: '748', ispb: '01181521', name: 'Sicredi' },
    { compe: '756', ispb: '02038232', name: 'Sicoob' },
    { compe: '422', ispb: '58160789', name: 'Banco Safra' },
    { compe: '070', ispb: '00000208', name: 'BRB' },
    { compe: '041', ispb: '92702067', name: 'Banrisul' },
    { compe: '212', ispb: '92894922', name: 'Banco Original' },
    { compe: '655', ispb: '59588111', name: 'Banco BV' },
    { compe: '380', ispb: '22896431', name: 'PicPay Bank' },
    { compe: '290', ispb: '08561701', name: 'PagBank' },
    { compe: '323', ispb: '10573521', name: 'Mercado Pago' },
    { compe: '403', ispb: '37880206', name: 'Cora' }
  ];

  function randDigits(len, rng = Math.random) {
    let out = '';
    for (let i = 0; i < len; i++) out += String(Math.floor(rng() * 10));
    return out;
  }

  function pick(arr, rng = Math.random) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function mod10(numStr) {
    let sum = 0;
    let w = 2;
    for (let i = numStr.length - 1; i >= 0; i--) {
      let p = Number(numStr[i]) * w;
      if (p > 9) p = Math.floor(p / 10) + (p % 10);
      sum += p;
      w = w === 2 ? 1 : 2;
    }
    const rem = sum % 10;
    return rem === 0 ? 0 : 10 - rem;
  }

  function calcBbMod11(numStr) {
    let sum = 0;
    let w = 2;
    for (let i = numStr.length - 1; i >= 0; i--) {
      sum += Number(numStr[i]) * w;
      w++;
    }
    const dv = 11 - (sum % 11);
    if (dv === 10) return 'X';
    if (dv === 11) return '0';
    return String(dv);
  }

  function generateContaBB(rng = Math.random) {
    const agencia = randDigits(4, rng);
    const agenciaDv = calcBbMod11(agencia);
    const conta = randDigits(8, rng);
    const contaDv = calcBbMod11(conta);
    return {
      compe: '001',
      ispb: '00000000',
      banco: 'Banco do Brasil',
      tipo: 'CC',
      agencia,
      agenciaDv,
      conta,
      contaDv,
      formatted: `${agencia}-${agenciaDv} / ${conta}-${contaDv}`
    };
  }

  function validateContaBB({ agencia, agenciaDv, conta, contaDv }) {
    const ag = String(agencia || '').replace(/\D/g, '');
    const cc = String(conta || '').replace(/\D/g, '');
    if (ag.length !== 4 || cc.length !== 8) return false;
    return calcBbMod11(ag) === String(agenciaDv).toUpperCase() && calcBbMod11(cc) === String(contaDv).toUpperCase();
  }

  function generateContaItau(rng = Math.random) {
    const agencia = randDigits(4, rng);
    const conta = randDigits(5, rng);
    const dac = String(mod10(agencia + conta));
    return {
      compe: '341',
      ispb: '60701190',
      banco: 'Itaú Unibanco',
      tipo: 'CC',
      agencia,
      agenciaDv: '',
      conta,
      contaDv: dac,
      dac,
      formatted: `${agencia} / ${conta}-${dac}`
    };
  }

  function validateContaItau({ agencia, conta, contaDv, dac }) {
    const ag = String(agencia || '').replace(/\D/g, '');
    const cc = String(conta || '').replace(/\D/g, '');
    if (ag.length !== 4 || cc.length !== 5) return false;
    return String(mod10(ag + cc)) === String(contaDv ?? dac);
  }

  function calcBradescoAgDv(ag4) {
    const w = [5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += Number(ag4[i]) * w[i];
    const dv = 11 - (sum % 11);
    if (dv === 10) return 'P';
    if (dv === 11) return '0';
    return String(dv);
  }

  function calcBradescoContaDv(cc7) {
    const w = [2, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += Number(cc7[i]) * w[i];
    const rem = sum % 11;
    if (rem === 0) return '0';
    if (rem === 1) return 'P';
    return String(11 - rem);
  }

  function generateContaBradesco(rng = Math.random) {
    const agencia = randDigits(4, rng);
    const agenciaDv = calcBradescoAgDv(agencia);
    const conta = randDigits(7, rng);
    const contaDv = calcBradescoContaDv(conta);
    return {
      compe: '237',
      ispb: '60746948',
      banco: 'Bradesco',
      tipo: 'CC',
      agencia,
      agenciaDv,
      conta,
      contaDv,
      formatted: `${agencia}-${agenciaDv} / ${conta}-${contaDv}`
    };
  }

  function validateContaBradesco({ agencia, agenciaDv, conta, contaDv }) {
    const ag = String(agencia || '').replace(/\D/g, '');
    const cc = String(conta || '').replace(/\D/g, '');
    if (ag.length !== 4 || cc.length !== 7) return false;
    return calcBradescoAgDv(ag) === String(agenciaDv).toUpperCase() && calcBradescoContaDv(cc) === String(contaDv).toUpperCase();
  }

  function calcSantanderDv(ag4, cc8) {
    const seq = `${ag4}00${cc8}`;
    const w = [9, 7, 3, 1, 0, 0, 9, 7, 1, 3, 1, 9, 7, 3];
    let sum = 0;
    for (let i = 0; i < 14; i++) sum += (Number(seq[i]) * w[i]) % 10;
    const last = sum % 10;
    return String(last === 0 ? 0 : 10 - last);
  }

  function generateContaSantander(rng = Math.random) {
    const agencia = randDigits(4, rng);
    const conta = randDigits(8, rng);
    const contaDv = calcSantanderDv(agencia, conta);
    return {
      compe: '033',
      ispb: '90400888',
      banco: 'Santander',
      tipo: 'CC',
      agencia,
      agenciaDv: '',
      conta,
      contaDv,
      formatted: `${agencia} / ${conta}-${contaDv}`
    };
  }

  function validateContaSantander({ agencia, conta, contaDv }) {
    const ag = String(agencia || '').replace(/\D/g, '');
    const cc = String(conta || '').replace(/\D/g, '');
    if (ag.length !== 4 || cc.length !== 8) return false;
    return calcSantanderDv(ag, cc) === String(contaDv);
  }

  function calcCaixaDv(ag4, op3, cc8) {
    const seq = `${ag4}${op3}${cc8}`;
    const w = [8, 7, 6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < 15; i++) sum += Number(seq[i]) * w[i];
    const rem = (sum * 10) % 11;
    return String(rem === 10 ? 0 : rem);
  }

  function generateContaCaixa(rng = Math.random, args = []) {
    const agencia = randDigits(4, rng);
    const ops = ['001', '013', '1288'];
    const operacao = args[0] && ops.includes(String(args[0])) ? String(args[0]) : pick(ops, rng);
    const op3 = operacao.slice(-3).padStart(3, '0');
    const conta = randDigits(8, rng);
    const contaDv = calcCaixaDv(agencia, op3, conta);
    return {
      compe: '104',
      ispb: '00360305',
      banco: 'Caixa Econômica Federal',
      tipo: operacao === '001' ? 'CC' : 'CP',
      operacao,
      agencia,
      agenciaDv: '',
      conta,
      contaDv,
      formatted: `${agencia} / ${operacao} ${conta}-${contaDv}`
    };
  }

  function validateContaCaixa({ agencia, operacao, conta, contaDv }) {
    const ag = String(agencia || '').replace(/\D/g, '');
    const op3 = String(operacao || '001').replace(/\D/g, '').slice(-3).padStart(3, '0');
    const cc = String(conta || '').replace(/\D/g, '');
    if (ag.length !== 4 || cc.length !== 8) return false;
    return calcCaixaDv(ag, op3, cc) === String(contaDv);
  }

  function generateContaBancaria(rng = Math.random, args = []) {
    const code = String(args[0] || '').trim();
    const chosen = code || pick(['001', '341', '237', '033', '104', '260', '077'], rng);
    if (chosen === '001') return generateContaBB(rng);
    if (chosen === '341') return generateContaItau(rng);
    if (chosen === '237') return generateContaBradesco(rng);
    if (chosen === '033') return generateContaSantander(rng);
    if (chosen === '104') return generateContaCaixa(rng);
    const bank = BANKS_BR.find((b) => b.compe === chosen) || pick(BANKS_BR, rng);
    const agencia = '0001';
    const conta = randDigits(7, rng);
    const contaDv = String(mod10(conta));
    return {
      compe: bank.compe,
      ispb: bank.ispb,
      banco: bank.name,
      tipo: 'CC',
      agencia,
      agenciaDv: '',
      conta,
      contaDv,
      formatted: `${bank.compe} ${agencia} / ${conta}-${contaDv}`
    };
  }

  function generateRandomIspb(rng = Math.random) {
    return pick(BANKS_BR, rng).ispb;
  }

  function generateRandomCompe(rng = Math.random) {
    return pick(BANKS_BR, rng).compe;
  }

  function generateRandomChavePix(rng = Math.random, args = []) {
    const type = String(args[0] || '').toLowerCase() || pick(['cpf', 'cnpj', 'email', 'celular', 'evp'], rng);
    if (type === 'cpf') return baseGen ? baseGen.generateRandomCpf(rng) : randDigits(11, rng);
    if (type === 'cnpj') return baseGen ? baseGen.generateRandomCnpj(rng) : randDigits(14, rng);
    if (type === 'email') return baseGen ? baseGen.generateRandomEmail(rng) : `pix.${randDigits(4, rng)}@exemplo.com.br`;
    if (type === 'celular' || type === 'phone') {
      const cel = baseGen ? baseGen.generateRandomCelular(rng) : `119${randDigits(8, rng)}`;
      return `+55${cel}`;
    }
    return baseGen ? baseGen.generateUuidV4(rng) : `00000000-0000-4000-8000-${randDigits(12, rng)}`;
  }

  function generateRandomChavePixEvp(rng = Math.random) {
    return generateRandomChavePix(rng, ['evp']);
  }

  function emv(id, val) {
    return `${id}${String(val.length).padStart(2, '0')}${val}`;
  }

  function generateRandomPixDinamicoPayload(rng = Math.random) {
    const uuid = generateRandomChavePixEvp(rng);
    const url = `pix.exemplo.com.br/qr/v2/${uuid}`;
    const mai = emv('00', 'br.gov.bcb.pix') + emv('25', url);
    const add = emv('05', '***');
    const base =
      emv('00', '01') +
      emv('01', '12') +
      emv('26', mai) +
      emv('52', '0000') +
      emv('53', '986') +
      emv('58', 'BR') +
      emv('59', 'OVO FRITO') +
      emv('60', 'SAO PAULO') +
      emv('62', add) +
      '6304';
    const crc = baseGen ? baseGen.crc16CcittFalse(base) : '0000';
    return base + crc;
  }

  function generateRandomPixE2EId(rng = Math.random, args = [], opts = {}) {
    const ispb = generateRandomIspb(rng);
    const d = new Date(typeof opts.now === 'function' ? opts.now() : Date.now());
    const pad2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}`;
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let tail = '';
    for (let i = 0; i < 11; i++) tail += chars[Math.floor(rng() * chars.length)];
    return `E${ispb}${stamp}${tail}`;
  }

  function validatePixE2EId(id) {
    return /^[ED]\d{8}\d{12}[A-Za-z0-9]{11}$/.test(String(id || ''));
  }

  function mod11Boleto(bar43) {
    let sum = 0;
    let w = 2;
    for (let i = bar43.length - 1; i >= 0; i--) {
      sum += Number(bar43[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const dv = 11 - (sum % 11);
    return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
  }

  function generateRandomBoletoPar(rng = Math.random) {
    const bank = pick(['001', '237', '341', '033', '104'], rng);
    const currency = '9';
    const fator = String(Math.floor(1000 + rng() * 8999));
    const valorCentavos = Math.floor(500 + rng() * 99500);
    const valor = String(valorCentavos).padStart(10, '0');
    const campoLivre = randDigits(25, rng);
    const bar43 = `${bank}${currency}${fator}${valor}${campoLivre}`;
    const dvGeral = mod11Boleto(bar43);
    const codigoBarras = `${bank}${currency}${dvGeral}${fator}${valor}${campoLivre}`;

    const c1 = `${bank}${currency}${campoLivre.slice(0, 5)}`;
    const c2 = campoLivre.slice(5, 15);
    const c3 = campoLivre.slice(15, 25);
    const linhaDigitavel = `${c1}${mod10(c1)}${c2}${mod10(c2)}${c3}${mod10(c3)}${dvGeral}${fator}${valor}`;
    return {
      bank,
      valor: (valorCentavos / 100).toFixed(2),
      codigoBarras,
      linhaDigitavel,
      formatted: linhaDigitavel
    };
  }

  function generateRandomBoletoConcessionaria(rng = Math.random) {
    const seg = pick(['1', '2', '3', '4', '5', '6', '7'], rng);
    const val = randDigits(11, rng);
    const body43 = `8${seg}6${val}${randDigits(29, rng)}`;
    const dvGeral = mod10(body43);
    const bar44 = `${body43.slice(0, 3)}${dvGeral}${body43.slice(3)}`;
    let linha = '';
    for (let i = 0; i < 4; i++) {
      const blk = bar44.slice(i * 11, (i + 1) * 11);
      linha += blk + String(mod10(blk));
    }
    return linha;
  }

  function validateBoletoConcessionaria(line) {
    const s = String(line || '').replace(/\D/g, '');
    if (!/^8\d{47}$/.test(s)) return false;
    for (let i = 0; i < 4; i++) {
      const blk = s.slice(i * 12, i * 12 + 11);
      const dv = Number(s[i * 12 + 11]);
      if (mod10(blk) !== dv) return false;
    }
    return true;
  }

  function luhnComplete(prefix, totalLen, rng = Math.random) {
    let body = String(prefix);
    while (body.length < totalLen - 1) body += String(Math.floor(rng() * 10));
    let sum = 0;
    let dbl = true;
    for (let i = body.length - 1; i >= 0; i--) {
      let d = Number(body[i]);
      if (dbl) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      dbl = !dbl;
    }
    return body + String((10 - (sum % 10)) % 10);
  }

  function generateRandomCartaoElo(rng = Math.random) {
    return luhnComplete(pick(['401178', '5067', '636368', '650485'], rng), 16, rng);
  }

  function generateRandomCartaoHipercard(rng = Math.random) {
    return luhnComplete(pick(['606282', '384100'], rng), 16, rng);
  }

  function generateRandomCartaoAmex(rng = Math.random) {
    return luhnComplete(pick(['34', '37'], rng), 15, rng);
  }

  function generateRandomCartaoBeneficio(rng = Math.random, args = []) {
    const brand = String(args[0] || '').toLowerCase();
    const bins = {
      alelo: '6505',
      vr: '6274',
      ticket: '6036',
      pluxee: '6060'
    };
    const prefix = bins[brand] || pick(Object.values(bins), rng);
    return luhnComplete(prefix, 16, rng);
  }

  function generateRandomNomeImpressoCartao(rng = Math.random) {
    const first = pick(['MARIANA', 'LUCAS', 'GABRIEL', 'BEATRIZ', 'RAFAEL', 'CAMILA', 'THIAGO', 'ALINE'], rng);
    const mid = pick(['S', 'M', 'A', 'O', 'C', 'F'], rng);
    const last = pick(['SILVA', 'SANTOS', 'OLIVEIRA', 'SOUZA', 'COSTA', 'PEREIRA'], rng);
    return `${first} ${mid} ${last}`;
  }

  function generateRandomCvv(rng = Math.random, args = []) {
    const len = Number(args[0]) === 4 ? 4 : 3;
    return randDigits(len, rng);
  }

  function generateRandomValidadeCartao(rng = Math.random, args = [], opts = {}) {
    const now = new Date(typeof opts.now === 'function' ? opts.now() : Date.now());
    const month = String(Math.floor(1 + rng() * 12)).padStart(2, '0');
    const year = now.getUTCFullYear() + 1 + Math.floor(rng() * 5);
    return args[0] === 'YYYY' ? `${month}/${year}` : `${month}/${String(year).slice(-2)}`;
  }

  function generateRandomNsu(rng = Math.random) {
    return randDigits(12, rng);
  }

  function generateRandomTid(rng = Math.random) {
    const chars = '0123456789ABCDEF';
    let out = '';
    for (let i = 0; i < 20; i++) out += chars[Math.floor(rng() * chars.length)];
    return out;
  }

  function generateRandomCodigoAutorizacao(rng = Math.random) {
    const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[Math.floor(rng() * chars.length)];
    return out;
  }

  function generateRandomMcc(rng = Math.random) {
    return pick(['5411', '5812', '5814', '5541', '5912', '5999', '7011', '7372', '8011'], rng);
  }

  function generateRandomTickerB3(rng = Math.random) {
    return pick(['PETR4', 'VALE3', 'ITUB4', 'BBDC4', 'BBAS3', 'WEGE3', 'ABEV3', 'BOVA11', 'HGLG11', 'MXRF11'], rng);
  }

  function generateRandomIsinBr(rng = Math.random) {
    const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let body = 'BR';
    for (let i = 0; i < 9; i++) body += chars[Math.floor(rng() * chars.length)];
    let expanded = '';
    for (const ch of body) {
      const code = ch.charCodeAt(0);
      expanded += code >= 65 ? String(code - 55) : ch;
    }
    let sum = 0;
    let dbl = true;
    for (let i = expanded.length - 1; i >= 0; i--) {
      let d = Number(expanded[i]);
      if (dbl) {
        d *= 2;
        if (d > 9) d = Math.floor(d / 10) + (d % 10);
      }
      sum += d;
      dbl = !dbl;
    }
    return body + String((10 - (sum % 10)) % 10);
  }

  function validateIsinBr(isin) {
    const s = String(isin || '').toUpperCase();
    if (!/^BR[A-Z0-9]{9}\d$/.test(s)) return false;
    let expanded = '';
    for (const ch of s) {
      const code = ch.charCodeAt(0);
      expanded += code >= 65 ? String(code - 55) : ch;
    }
    let sum = 0;
    let dbl = false;
    for (let i = expanded.length - 1; i >= 0; i--) {
      let d = Number(expanded[i]);
      if (dbl) {
        d *= 2;
        if (d > 9) d = Math.floor(d / 10) + (d % 10);
      }
      sum += d;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  function generateRandomProcessoSusep(rng = Math.random) {
    const prefix = '15414';
    const seq = randDigits(6, rng);
    const year = String(2020 + Math.floor(rng() * 7));
    const base = `${prefix}${seq}${year}`;
    let sum = 0;
    let w = 2;
    for (let i = base.length - 1; i >= 0; i--) {
      sum += Number(base[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const dv1 = 11 - (sum % 11);
    const d1 = dv1 >= 10 ? 0 : dv1;
    const base2 = base + String(d1);
    sum = 0;
    w = 2;
    for (let i = base2.length - 1; i >= 0; i--) {
      sum += Number(base2[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const dv2 = 11 - (sum % 11);
    const d2 = dv2 >= 10 ? 0 : dv2;
    return `${prefix}.${seq}/${year}-${d1}${d2}`;
  }

  const ENTRIES = [
    { token: '$randomContaBB', label: 'Conta Banco do Brasil (001)', category: 'fintech', generate: generateContaBB },
    { token: '$randomContaItau', label: 'Conta Itaú (341 + DAC)', category: 'fintech', generate: generateContaItau },
    { token: '$randomContaBradesco', label: 'Conta Bradesco (237)', category: 'fintech', generate: generateContaBradesco },
    { token: '$randomContaSantander', label: 'Conta Santander (033)', category: 'fintech', generate: generateContaSantander },
    { token: '$randomContaCaixa', label: 'Conta Caixa (104)', category: 'fintech', generate: generateContaCaixa },
    { token: '$randomContaBancaria', label: 'Conta Bancária BR (por COMPE)', category: 'fintech', generate: generateContaBancaria },
    { token: '$randomISPB', label: 'ISPB Bancário (8 dígitos)', category: 'fintech', generate: generateRandomIspb },
    { token: '$randomCOMPE', label: 'Código COMPE Banco BR', category: 'fintech', generate: generateRandomCompe },
    { token: '$randomChavePix', label: 'Chave Pix DICT (tipada)', category: 'fintech', generate: generateRandomChavePix },
    { token: '$randomChavePixEVP', label: 'Chave Pix Aleatória (EVP)', category: 'fintech', generate: generateRandomChavePixEvp },
    { token: '$randomPixDinamicoPayload', label: 'Pix Dinâmico EMV (URL)', category: 'fintech', generate: generateRandomPixDinamicoPayload },
    { token: '$randomPixE2EId', label: 'Pix EndToEndId SPI (32 chars)', category: 'fintech', generate: generateRandomPixE2EId, validate: validatePixE2EId },
    { token: '$randomBoletoPar', label: 'Boleto Par (47 + 44 dígitos)', category: 'fintech', generate: generateRandomBoletoPar },
    { token: '$randomBoletoConcessionaria', label: 'Boleto Concessionária (48 dígitos)', category: 'fintech', generate: generateRandomBoletoConcessionaria, validate: validateBoletoConcessionaria },
    { token: '$randomCartaoElo', label: 'Cartão Elo (Luhn)', category: 'fintech', generate: generateRandomCartaoElo },
    { token: '$randomCartaoHipercard', label: 'Cartão Hipercard (Luhn)', category: 'fintech', generate: generateRandomCartaoHipercard },
    { token: '$randomCartaoAmex', label: 'Cartão Amex (15 dígitos)', category: 'fintech', generate: generateRandomCartaoAmex },
    { token: '$randomCartaoBeneficio', label: 'Cartão Benefício (Alelo/VR/Ticket)', category: 'fintech', generate: generateRandomCartaoBeneficio },
    { token: '$randomNomeImpressoCartao', label: 'Nome Impresso no Cartão', category: 'fintech', generate: generateRandomNomeImpressoCartao },
    { token: '$randomCVV', label: 'CVV Cartão', category: 'fintech', generate: generateRandomCvv },
    { token: '$randomValidadeCartao', label: 'Validade Cartão (MM/AA)', category: 'fintech', generate: generateRandomValidadeCartao },
    { token: '$randomNSU', label: 'NSU Adquirência (12 dígitos)', category: 'fintech', generate: generateRandomNsu },
    { token: '$randomTID', label: 'TID Adquirência (20 hex)', category: 'fintech', generate: generateRandomTid },
    { token: '$randomCodigoAutorizacao', label: 'Código Autorização ISO 8583', category: 'fintech', generate: generateRandomCodigoAutorizacao },
    { token: '$randomMCC', label: 'MCC Comercial', category: 'fintech', generate: generateRandomMcc },
    { token: '$randomTickerB3', label: 'Ticker B3 (Ações/FIIs)', category: 'fintech', generate: generateRandomTickerB3 },
    { token: '$randomISIN_BR', label: 'ISIN Brasil (ISO 6166)', category: 'fintech', generate: generateRandomIsinBr, validate: validateIsinBr },
    { token: '$randomProcessoSUSEP', label: 'Processo SUSEP', category: 'fintech', generate: generateRandomProcessoSusep }
  ];

  if (baseGen && typeof baseGen.registerGenerators === 'function') {
    baseGen.registerGenerators(ENTRIES);
  }

  return {
    BANKS_BR,
    ENTRIES,
    generateContaBB,
    validateContaBB,
    generateContaItau,
    validateContaItau,
    generateContaBradesco,
    validateContaBradesco,
    generateContaSantander,
    validateContaSantander,
    generateContaCaixa,
    validateContaCaixa,
    generateContaBancaria,
    generateRandomIspb,
    generateRandomCompe,
    generateRandomChavePix,
    generateRandomChavePixEvp,
    generateRandomPixDinamicoPayload,
    generateRandomPixE2EId,
    validatePixE2EId,
    generateRandomBoletoPar,
    generateRandomBoletoConcessionaria,
    validateBoletoConcessionaria,
    generateRandomCartaoElo,
    generateRandomCartaoHipercard,
    generateRandomCartaoAmex,
    generateRandomCartaoBeneficio,
    generateRandomNomeImpressoCartao,
    generateRandomCvv,
    generateRandomValidadeCartao,
    generateRandomNsu,
    generateRandomTid,
    generateRandomCodigoAutorizacao,
    generateRandomMcc,
    generateRandomTickerB3,
    generateRandomIsinBr,
    validateIsinBr,
    generateRandomProcessoSusep
  };
});
