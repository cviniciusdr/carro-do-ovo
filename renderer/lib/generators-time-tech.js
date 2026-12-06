(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./generators-br') : root.CDO?.generatorsBr
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CDO = root.CDO || {};
    root.CDO.generatorsTimeTech = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (baseGen) {
  'use strict';

  function pick(arr, rng = Math.random) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDatePattern(d, fmt = 'YYYY-MM-DD') {
    const yyyy = String(d.getUTCFullYear());
    const mm = pad2(d.getUTCMonth() + 1);
    const dd = pad2(d.getUTCDate());
    const hh = pad2(d.getUTCHours());
    const mi = pad2(d.getUTCMinutes());
    const ss = pad2(d.getUTCSeconds());
    return String(fmt)
      .replace('YYYY', yyyy)
      .replace('MM', mm)
      .replace('DD', dd)
      .replace('HH', hh)
      .replace('mm', mi)
      .replace('ss', ss);
  }

  // Algoritmo de Meeus/Jones/Butcher para domingo de Páscoa (UTC)
  function getEasterUtc(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
  }

  function addDaysUtc(date, days) {
    const copy = new Date(date.getTime());
    copy.setUTCDate(copy.getUTCDate() + days);
    return copy;
  }

  function isoDayKey(d) {
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }

  function getFebrabanHolidays(year) {
    const set = new Set([
      `${year}-01-01`, // Confraternização Universal
      `${year}-04-21`, // Tiradentes
      `${year}-05-01`, // Dia do Trabalho
      `${year}-09-07`, // Independência
      `${year}-10-12`, // N. Sra. Aparecida
      `${year}-11-02`, // Finados
      `${year}-11-15`, // Proclamação da República
      `${year}-11-20`, // Consciência Negra (nacional)
      `${year}-12-25`  // Natal
    ]);
    const easter = getEasterUtc(year);
    set.add(isoDayKey(addDaysUtc(easter, -48))); // Segunda de Carnaval
    set.add(isoDayKey(addDaysUtc(easter, -47))); // Terça de Carnaval
    set.add(isoDayKey(addDaysUtc(easter, -2)));  // Sexta-Feira Santa
    set.add(isoDayKey(addDaysUtc(easter, 60)));  // Corpus Christi
    return set;
  }

  function isFebrabanBusinessDay(date) {
    const dow = date.getUTCDay();
    if (dow === 0 || dow === 6) return false;
    return !getFebrabanHolidays(date.getUTCFullYear()).has(isoDayKey(date));
  }

  function parseOffsetDays(offsetArg) {
    if (typeof offsetArg === 'number' && Number.isFinite(offsetArg)) return Math.trunc(offsetArg);
    const s = String(offsetArg || '+1d').trim();
    const m = /^([+-]?\d+)\s*d?$/i.exec(s);
    return m ? Number(m[1]) : 1;
  }

  function shiftBusinessDays(baseDate, offsetDays) {
    const step = offsetDays >= 0 ? 1 : -1;
    let remaining = Math.abs(offsetDays);
    let cur = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate()));
    if (remaining === 0) {
      while (!isFebrabanBusinessDay(cur)) cur = addDaysUtc(cur, 1);
      return cur;
    }
    while (remaining > 0) {
      cur = addDaysUtc(cur, step);
      if (isFebrabanBusinessDay(cur)) remaining--;
    }
    return cur;
  }

  function getNowDate(opts = {}) {
    return new Date(typeof opts.now === 'function' ? opts.now() : Date.now());
  }

  function generateDataBr(_rng = Math.random, _args = [], opts = {}) {
    return formatDatePattern(getNowDate(opts), 'DD/MM/YYYY');
  }

  function generateDataHoraBr(_rng = Math.random, _args = [], opts = {}) {
    return formatDatePattern(getNowDate(opts), 'DD/MM/YYYY HH:mm:ss');
  }

  function generateCompetenciaBr(_rng = Math.random, _args = [], opts = {}) {
    const d = getNowDate(opts);
    return `${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  }

  function generateFusoHorarioBr(rng = Math.random) {
    return pick(['America/Sao_Paulo', 'America/Manaus', 'America/Cuiaba', 'America/Recife', 'America/Belem', 'America/Noronha'], rng);
  }

  function generateDatePlus(_rng = Math.random, args = [], opts = {}) {
    const days = parseOffsetDays(args[0] ?? '+1d');
    const fmt = typeof args[1] === 'string' ? args[1] : 'YYYY-MM-DD';
    const d = addDaysUtc(getNowDate(opts), days);
    return formatDatePattern(d, fmt);
  }

  function generateBusinessDay(_rng = Math.random, args = [], opts = {}) {
    const days = parseOffsetDays(args[0] ?? '+1d');
    const fmt = typeof args[1] === 'string' ? args[1] : 'YYYY-MM-DD';
    const d = shiftBusinessDays(getNowDate(opts), days);
    return formatDatePattern(d, fmt);
  }

  function generateBirthDate(rng = Math.random, args = [], opts = {}) {
    const minAge = Number.isFinite(Number(args[0])) ? Number(args[0]) : 18;
    const maxAge = Number.isFinite(Number(args[1])) ? Number(args[1]) : 70;
    const now = getNowDate(opts);
    const age = minAge + Math.floor(rng() * Math.max(1, maxAge - minAge + 1));
    const year = now.getUTCFullYear() - age;
    const month = Math.floor(rng() * 12);
    const day = 1 + Math.floor(rng() * 28);
    const d = new Date(Date.UTC(year, month, day));
    return formatDatePattern(d, typeof args[2] === 'string' ? args[2] : 'YYYY-MM-DD');
  }

  // UUIDv7 (RFC 9562): 48-bit unix_ts_ms + ver(7) + 12-bit rand_a + var(10) + 62-bit rand_b
  function generateUuidV7(rng = Math.random, _args = [], opts = {}) {
    const ts = typeof opts.now === 'function' ? opts.now() : Date.now();
    const bytes = new Uint8Array(16);
    bytes[0] = (ts / 2 ** 40) & 0xff;
    bytes[1] = (ts / 2 ** 32) & 0xff;
    bytes[2] = (ts / 2 ** 24) & 0xff;
    bytes[3] = (ts / 2 ** 16) & 0xff;
    bytes[4] = (ts / 2 ** 8) & 0xff;
    bytes[5] = ts & 0xff;
    for (let i = 6; i < 16; i++) bytes[i] = Math.floor(rng() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function generateUlid(rng = Math.random, _args = [], opts = {}) {
    const enc = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let ts = typeof opts.now === 'function' ? opts.now() : Date.now();
    let timePart = '';
    for (let i = 0; i < 10; i++) {
      timePart = enc[ts % 32] + timePart;
      ts = Math.floor(ts / 32);
    }
    let randPart = '';
    for (let i = 0; i < 16; i++) randPart += enc[Math.floor(rng() * 32)];
    return `${timePart}${randPart}`;
  }

  function generateNanoid(rng = Math.random, args = []) {
    const len = Number.isFinite(Number(args[0])) && Number(args[0]) > 0 ? Math.min(128, Number(args[0])) : 21;
    const alpha = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-';
    let out = '';
    for (let i = 0; i < len; i++) out += alpha[Math.floor(rng() * alpha.length)];
    return out;
  }

  function generateObjectId(rng = Math.random, _args = [], opts = {}) {
    const ts = Math.floor((typeof opts.now === 'function' ? opts.now() : Date.now()) / 1000);
    const tsHex = (ts >>> 0).toString(16).padStart(8, '0');
    let rest = '';
    for (let i = 0; i < 16; i++) rest += Math.floor(rng() * 16).toString(16);
    return `${tsHex}${rest}`;
  }

  function generateRandomUsernameBr(rng = Math.random) {
    const adj = pick(['lucas', 'mariana', 'rafael', 'camila', 'thiago', 'beatriz', 'bruno', 'aline'], rng);
    const suf = pick(['silva', 'dev', 'sp', 'br', 'qa', 'costa', 'lima'], rng);
    return `${adj}.${suf}${Math.floor(10 + rng() * 90)}`;
  }

  function generateRandomSenhaForte(rng = Math.random, args = []) {
    const len = Number.isFinite(Number(args[0])) && Number(args[0]) >= 8 ? Math.min(64, Number(args[0])) : 14;
    const up = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const low = 'abcdefghijkmnopqrstuvwxyz';
    const num = '23456789';
    const sym = '@#$%&*!';
    const all = up + low + num + sym;
    let out = pick(up, rng) + pick(low, rng) + pick(num, rng) + pick(sym, rng);
    while (out.length < len) out += all[Math.floor(rng() * all.length)];
    return out;
  }

  function generateRandomAvaliacaoBr(rng = Math.random) {
    return pick([
      'Entrega super rápida e produto bem embalado.',
      'Atendimento ágil pelo aplicativo, resolveu na hora.',
      'Sistema estável, mas o boleto demorou um dia útil para compensar.',
      'Excelente custo-benefício, recomendo para equipes pequenas.',
      'Tive dificuldade no cadastro inicial, porém o suporte ajudou.'
    ], rng);
  }

  function generateLoremBr(rng = Math.random, args = []) {
    const count = Number.isFinite(Number(args[0])) && Number(args[0]) > 0 ? Math.min(20, Number(args[0])) : 2;
    const sentences = [
      'A integração local-first garante previsibilidade em testes de API.',
      'Cada requisição valida contratos e assinaturas digitais sem depender de rede externa.',
      'O ambiente de homologação utiliza dados sintéticos coerentes com o mercado brasileiro.',
      'Registros financeiros respeitam feriados bancários e regras oficiais de liquidação.'
    ];
    return Array.from({ length: count }, () => pick(sentences, rng)).join(' ');
  }

  function generateEdgeUnicode(rng = Math.random) {
    return pick([
      'Ação, Coração & Pão Quentinho — R$ 1.234,56 🚀',
      'João d’Ávila / Concepción-Ñuñoa ✅',
      'Café ☕ + Código 💻 = Produção 🔒',
      'Texto com crase à, trema ü e cedilha ç — 100%'
    ], rng);
  }

  const ENTRIES = [
    { token: '$dataBR', label: 'Data BR (DD/MM/AAAA)', category: 'geral', generate: generateDataBr },
    { token: '$dataHoraBR', label: 'Data/Hora BR', category: 'geral', generate: generateDataHoraBr },
    { token: '$competenciaBR', label: 'Competência (MM/AAAA)', category: 'fintech', generate: generateCompetenciaBr },
    { token: '$fusoHorarioBR', label: 'Fuso Horário BR (IANA)', category: 'br', generate: generateFusoHorarioBr },
    { token: '$datePlus', label: 'Data Relativa (+Nd)', category: 'geral', generate: generateDatePlus },
    { token: '$businessDay', label: 'Dia Útil FEBRABAN (+Nd)', category: 'fintech', generate: generateBusinessDay },
    { token: '$proximoDiaUtil', label: 'Próximo Dia Útil FEBRABAN', category: 'fintech', generate: generateBusinessDay },
    { token: '$birthDate', label: 'Data de Nascimento (18..70)', category: 'br', generate: generateBirthDate },
    { token: '$uuidv7', label: 'UUID v7 (RFC 9562)', category: 'geral', generate: generateUuidV7 },
    { token: '$ulid', label: 'ULID (26 chars ordenável)', category: 'geral', generate: generateUlid },
    { token: '$nanoid', label: 'NanoID', category: 'geral', generate: generateNanoid },
    { token: '$objectId', label: 'Mongo ObjectId (24 hex)', category: 'geral', generate: generateObjectId },
    { token: '$randomUsernameBR', label: 'Username BR', category: 'br', generate: generateRandomUsernameBr },
    { token: '$randomSenhaForte', label: 'Senha Forte (14+ chars)', category: 'geral', generate: generateRandomSenhaForte },
    { token: '$randomAvaliacaoBR', label: 'Avaliação / Review PT-BR', category: 'br', generate: generateRandomAvaliacaoBr },
    { token: '$loremBR', label: 'Lorem Ipsum PT-BR', category: 'br', generate: generateLoremBr },
    { token: '$edgeUnicode', label: 'Texto Borda Unicode / Emoji', category: 'geral', generate: generateEdgeUnicode }
  ];

  if (baseGen && typeof baseGen.registerGenerators === 'function') {
    baseGen.registerGenerators(ENTRIES);
  }

  return {
    ENTRIES,
    getEasterUtc,
    getFebrabanHolidays,
    isFebrabanBusinessDay,
    shiftBusinessDays,
    generateDataBr,
    generateDataHoraBr,
    generateCompetenciaBr,
    generateFusoHorarioBr,
    generateDatePlus,
    generateBusinessDay,
    generateBirthDate,
    generateUuidV7,
    generateUlid,
    generateNanoid,
    generateObjectId,
    generateRandomUsernameBr,
    generateRandomSenhaForte,
    generateRandomAvaliacaoBr,
    generateLoremBr,
    generateEdgeUnicode
  };
});
