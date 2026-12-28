// Zónový soubor DNS, jak ho čte BIND 9.18: záznamy, relativní jména, TTL a stejné hlášky jako named-checkzone. Umí jen to, co potřebují lekce.

/** Doba platnosti: vteřiny, nebo zápis s jednotkami jako 5m a 1h30m. Vrací vteřiny, nebo null. */
export function duration(text = '') {
  if (/^\d+$/.test(text)) return Number(text);
  if (!/^(\d+[smhdw])+$/i.test(text)) return null;
  return [...text.toLowerCase().matchAll(/(\d+)([smhdw])/g)].reduce((sum, [, count, unit]) => sum + count * { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[unit], 0);
}

/** Doba, která se BINDu vejde do 32 bitů. Delší za číslo nepovažuje. */
const seconds = (text) => { const time = duration(text); return time !== null && time <= 4294967295 ? time : null; };
const MAX_TTL = 2147483647;

export const TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'SOA', 'TXT'];
/** Typy, které DNS zná a lekce je nepotřebují. Zeptat se na ně jde, zapsat do zóny ne. */
export const OTHER_TYPES = ['CAA', 'DNAME', 'DNSKEY', 'DS', 'HINFO', 'HTTPS', 'LOC', 'NAPTR', 'NSEC', 'PTR', 'RP', 'RRSIG', 'SPF', 'SRV', 'SSHFP', 'SVCB', 'TLSA'];

/** Leží jméno v doméně, nebo je to ona sama? */
export const within = (name, domain) => name === domain || name.endsWith(`.${domain}`);
/** Jméno, na které záznam ukazuje. */
export const targetOf = ({ data }) => data.split(' ').at(-1).slice(0, -1);
/** Je serial `one` novější než `other`? Počítá se dokola (RFC 1982), takže skok o víc než 2^31 je návrat. */
export const newer = (one, other) => ((one - other) | 0) > 0;
/** Čísla ze SOA: serial, refresh, retry, expire, minimum. */
export const numbersOf = ({ data }) => data.split(' ').slice(2).map(Number);

/** Text v podobě, jakou BIND vypisuje i ukládá: co není běžný znak ASCII, je zapsané jako bajty. Ve jménech je to i mezera. */
const shown = (text, lowest = 33) => [...new TextEncoder().encode(text)].map((byte) => (byte > 126 || byte < lowest ? `\\${String(byte).padStart(3, '0')}` : String.fromCharCode(byte))).join('');
/** Kolik bajtů má takový text ve skutečnosti. */
export const bytesOf = (text) => text.replace(/\\\d{3}/g, '?').length;
/** Co je na jménu špatně, nebo null. */
export const nameTrouble = (name) => (name.split('.').some((label) => !label) ? 'empty label' : name.split('.').some((label) => bytesOf(label) > 63) ? 'label too long' : null);
const isHostname = (name) => name.split('.').every((label) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(label));
const isIPv4 = (text) => /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(text) && text.split('.').every((part) => Number(part) <= 255);
/** Zkrácený zápis IPv6 adresy, nebo null. */
function shortIPv6(text) {
  const halves = text.toLowerCase().split('::').map((half) => (half ? half.split(':') : []));
  const missing = 8 - halves.flat().length;
  if (halves.length > 2 || (halves.length === 2 ? missing < 1 : missing) || !halves.flat().every((part) => /^[0-9a-f]{1,4}$/.test(part))) return null;
  const parts = [...halves[0], ...Array(halves.length === 2 ? missing : 0).fill('0'), ...(halves[1] ?? [])].map((part) => parseInt(part, 16).toString(16));
  const zeros = [...parts.join(':').matchAll(/(?<![0-9a-f])0(:0)+(?![0-9a-f])/g)].sort((a, b) => b[0].length - a[0].length)[0];
  if (!zeros) return parts.join(':');
  const whole = parts.join(':');
  return `${whole.slice(0, zeros.index).replace(/:$/, '')}::${whole.slice(zeros.index + zeros[0].length).replace(/^:/, '')}`;
}

/** Rozdělí soubor na záznamy. Závorka drží záznam pohromadě přes víc řádků, středník začíná poznámku. */
function split(text) {
  const rows = [];
  let row = null;
  let [line, last, depth, lead] = [1, 1, 0, false];
  const open = () => { row ??= { line, lead, words: [], broken: null }; };
  const close = () => { if (row) rows.push(Object.assign(row, { end: line })); [row, lead] = [null, false]; };
  const pattern = /(\n)|([ \t\r]+)|(;[^\n]*)|([()])|"((?:[^"\\\n]|\\.)*)("?)|((?:[^ \t\r\n;()"\\]|\\.?)+)/gy;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const [, newline, space, comment, bracket, quoted, quote, word] = match;
    if (newline) {
      if (!depth) close();
      line += 1;
    } else if (space) { if (!row) lead = true; } else if (!comment) {
      open();
      if (bracket) depth += bracket === '(' ? 1 : -1;
      if (depth < 0 || quote === '') {
        row.broken ??= { at: line, why: depth < 0 ? 'unbalanced parentheses' : 'unbalanced quotes' };
        depth = 0;
      }
      if (!bracket) row.words.push({ v: word ?? quoted, quoted: word === undefined, at: row.words.length ? last : line });
      last = line;
    }
  }
  if (depth && row) row.broken ??= { at: line, why: 'unbalanced parentheses' };
  close();
  return rows;
}

class RdataError extends Error {
  constructor(at, near, why) { super(`${at}: ${near === null ? 'near eol: ' : near ? `near '${near}': ` : ''}${why}`); this.why = why; }
}

/** Přečte data záznamu a vrátí je v podobě, v jaké je vypisuje dig. */
function rdata(type, row, words, { absolute, warn, strict }) {
  const next = () => {
    if (!words.length) throw row.broken ? new RdataError(row.broken.at, '', row.broken.why) : new RdataError(row.end, null, 'unexpected end of input');
    return words.shift();
  };
  const wrong = ({ at, v }, why) => { throw new RdataError(at, v, why); };
  const name = (fits = () => true) => {
    const word = next();
    const full = absolute(word.v);
    const trouble = nameTrouble(full);
    if (trouble) wrong(word, trouble);
    if (!fits(full)) {
      if (strict) wrong(word, 'bad name (check-names)');
      warn(`warning: ${full}: bad name (check-names)`);
    }
    return `${full}.`;
  };
  const isMailbox = (full) => !full.split('.')[0].includes('\\') && isHostname(full.split('.').slice(1).join('.'));
  const number = (limit) => {
    const word = next();
    if (!/^\d+$/.test(word.v)) wrong(word, 'not a valid number');
    return Number(word.v) > limit ? wrong(word, 'out of range') : Number(word.v);
  };
  const address = () => {
    const word = next();
    const value = type === 'A' ? isIPv4(word.v) && word.v : shortIPv6(word.v);
    return value || wrong(word, type === 'A' ? 'bad dotted quad' : 'bad IPv6 address');
  };
  const time = () => { const word = next(); return seconds(word.v) ?? wrong(word, 'syntax error'); };
  const strings = () => {
    const all = [next(), ...words.splice(0)];
    return all.map(({ v }) => `"${shown(v, 32)}"`).join(' ');
  };
  const read = {
    A: address, AAAA: address, CNAME: () => name(), TXT: strings,
    NS: () => { if (isIPv4(words[0]?.v ?? '')) warn(`NS record '${words[0].v}' appears to be an address`); return name(isHostname); },
    MX: () => { const level = number(65535); if (isIPv4(words[0]?.v ?? '')) warn(`warning: '${words[0].v}': MX is an address`); return `${level} ${name(isHostname)}`; },
    SOA: () => [name(isHostname), name(isMailbox), number(4294967295), time(), time(), time(), time()].join(' '),
  };
  const data = read[type]();
  if (words.length) wrong(words[0], 'extra input text');
  if (row.broken) throw new RdataError(row.broken.at, '', row.broken.why);
  return data;
}

/**
 * Přečte zónový soubor. Vrací { zone, log, error, fault, unable }: `zone` je { serial, records } nebo null, `log` jsou hlášky BINDu, `fault` ta z nich, kvůli které se zóna nenačte, `unable` věc, kterou simulátor neumí.
 * `strict` je běžící server: jméno se zakázaným znakem mu na rozdíl od named-checkzone vadí.
 */
export function parseZone(text, origin, path, { strict = false } = {}) {
  const log = [];
  const records = [];
  const kinds = new Map(); // jméno → typy, které už v zóně má
  let [error, unable, owner, ttl, lastTtl, group, skip] = [null, null, null, null, null, [], false];
  let base = origin;
  const absolute = (word) => shown((word === '@' ? base : word.endsWith('.') ? word.slice(0, -1) : `${word}${base ? `.${base}` : ''}`).toLowerCase());
  let fault = null; // první opravdová chyba, varování před ní nevadí
  const fail = (why, line) => { error ??= why; if (line) { log.push(line); fault ??= line; } };
  const loader = (line, what) => `dns_master_load: ${path}:${line}: ${what}`;
  const capped = (time, line) => { if (time <= MAX_TTL) return time; log.push(loader(line, `$TTL ${time} > MAXTTL, setting $TTL to 0`)); return 0; };
  let last = 0; // řádek posledního záznamu, na něj se odkazuje chyba celé skupiny
  const commit = () => {
    for (const one of group.reverse()) {
      const types = kinds.get(one.name) ?? new Set();
      kinds.set(one.name, types.add(one.type));
      if (types.has('CNAME') && types.size > 1) fail('CNAME and other data', loader(last, `${one.name}: CNAME and other data`));
    }
    group = [];
  };

  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (text && !text.endsWith('\n')) log.push(`${path}:${lines}: file does not end with newline`);
  const rows = split(text);
  /** Chyba, po které BIND dál nečte, na posledním řádku vypadá jako useknutý soubor. */
  const cut = (row) => { if (row === rows.at(-1)) log.push(`${path}: file does not end with newline`); };
  for (const row of rows) {
    const words = [...row.words];
    const warn = (what) => log.push(`${path}:${row.line}: ${what}`);
    if (skip || (!words.length && !row.broken)) { skip = false; continue; }
    if (words.some(({ v }) => v.includes('\\'))) { unable ??= 'zpětné lomítko'; continue; }
    if (!row.lead && words[0]?.v.startsWith('$')) {
      const [{ v: order }, value] = words;
      if (/^\$ttl$/i.test(order) && value) {
        ttl = seconds(value.v);
        if (ttl === null) { fail('bad ttl'); break; }
        ttl = capped(ttl, row.line);
      } else if (/^\$origin$/i.test(order) && value) base = absolute(value.v);
      else unable ??= `řádek ${order}`;
      continue;
    }
    if (!row.lead && words.length) {
      const name = absolute(words.shift().v);
      const trouble = nameTrouble(name);
      if (trouble) { fail(trouble, loader(row.line, trouble)); continue; }
      if (name !== owner) commit();
      owner = name;
    } else if (owner === null) { fail('no owner', `${path}:${row.line}: no current owner name`); continue; }
    let own = null;
    let known = false;
    for (; words.length; words.shift()) {
      if (!known && /^in$/i.test(words[0].v)) known = true;
      else if (own === null && seconds(words[0].v) !== null) own = capped(seconds(words[0].v), words[0].at);
      else break;
    }
    if (!words.length) {
      const { at, why } = row.broken ?? { at: row.end };
      if (why) { fail(why, loader(at, `isc_lex_gettoken() failed: ${why}`)); log.push(loader(at, why)); continue; }
      fail('unexpected end of input', loader(at, 'unexpected end of line'));
      log.push(loader(at, 'unexpected end of input'));
      cut(row);
      skip = true; // zbytek chyby spolkne i následující řádek, stejně jako BIND
      continue;
    }
    const { v: word } = words.shift();
    last = row.end;
    const type = word.toUpperCase();
    if ([...OTHER_TYPES, 'CH', 'HS'].includes(type)) { unable ??= `záznam typu ${type}`; continue; }
    if (!TYPES.includes(type)) { fail('unknown class/type', `${path}:${row.line}: unknown RR type '${word}'`); continue; }
    let data;
    try {
      data = rdata(type, row, words, { absolute, warn, strict });
    } catch (trouble) {
      if (!(trouble instanceof RdataError)) throw trouble;
      fail(trouble.why, `dns_rdata_fromtext: ${path}:${trouble.message}`);
      continue;
    }
    if (own === null && ttl === null && type === 'SOA') {
      ttl = numbersOf({ data })[4];
      warn('no TTL specified; using SOA MINTTL instead');
    }
    lastTtl = own ?? lastTtl;
    const lasts = own ?? ttl ?? lastTtl;
    if (lasts === null) { fail('no ttl', `${path}:${row.line}: no TTL specified; zone rejected`); continue; }
    if (!within(owner, origin)) { warn(`ignoring out-of-zone data (${owner})`); continue; }
    if (owner.split('.').includes('*')) { unable ??= 'hvězdičku ve jméně'; continue; }
    if (type === 'NS' && owner !== origin) { unable ??= 'předání poddomény jinému serveru'; continue; }
    if (type === 'SOA' && owner !== origin) { fail('not at top of zone', `${path}:${row.line}: SOA record not at top of zone (${owner})`); cut(row); break; }
    if (['A', 'AAAA', 'MX'].includes(type) && !isHostname(owner)) {
      warn(`${owner}: bad owner name (check-names)`);
      if (strict) { fail('bad owner name (check-names)'); fault ??= log.at(-1); continue; }
    }
    const same = records.filter((one) => one.name === owner && one.type === type);
    if (same.length && ['CNAME', 'SOA'].includes(type)) { fail('multiple RRs of singleton type', loader(row.line, `${owner}: multiple RRs of singleton type`)); continue; }
    if (same.length && same[0].ttl !== lasts && group.includes(same.at(-1))) warn(`TTL set to prior TTL (${same[0].ttl})`);
    if (same.some((one) => one.data === data)) continue;
    const record = { name: owner, ttl: same[0]?.ttl ?? lasts, type, data };
    records.push(record);
    if (!group.some((one) => one.type === type)) group.push(record);
  }
  commit();
  const about = (what) => `zone ${origin}/IN: ${what}`;
  if (error) log.push(about(`loading from master file ${path} failed: ${error}`));
  else {
    const top = (type) => records.filter((one) => one.type === type);
    const lost = (name) => {
      if (!within(name, origin)) return null; // na cizí jména by se BIND ptal jinde
      const types = records.filter((one) => one.name === name).map((one) => one.type);
      return types.includes('CNAME') ? 'is a CNAME (illegal)' : types.includes('A') || types.includes('AAAA') ? null : 'has no address records (A or AAAA)';
    };
    const troubles = [...(top('SOA').length ? [] : ['has 0 SOA records']), ...(top('NS').length ? [] : ['has no NS records']), ...top('NS').filter((one) => lost(targetOf(one))).map((one) => `NS '${targetOf(one)}' ${lost(targetOf(one))}`)];
    if (troubles.length) [error, fault] = ['bad zone', about(troubles[0])];
    log.push(...troubles.map(about));
    if (!error) log.push(...top('MX').filter((one) => lost(targetOf(one))).map((one) => about(`${one.name}/MX '${targetOf(one)}' ${lost(targetOf(one))}`)));
  }
  if (error) log.push(about('not loaded due to errors.'));
  fault ??= error && about(error);
  return { zone: error || unable ? null : { serial: numbersOf(records.find(({ type }) => type === 'SOA'))[0], records }, log, error, fault, unable };
}
