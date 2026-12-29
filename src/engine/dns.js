// DNS v kurzu: autoritativní servery s BINDem, resolvery s cache a příkazy, které se jich ptají. Výpisy odpovídají dig a BIND 9.18 z Ubuntu 24.04.
// Mise mají vlastní jednodušší DNS v net.js. Téhle části se netýkají, svět s DNS se pozná podle `S.dns.foreign`.
import * as vfs from './fs.js';
import { alike, each, fits, nullable, optional } from './course-save.js';
import { sha256 } from './sha256.js';
import { hostByAddress, noteSeen, stamp } from './world.js';
import { OTHER_TYPES, TYPES, bytesOf, nameTrouble, newer, numbersOf, parseZone, targetOf, within } from './zone.js';

export const RESOLVER = '198.51.100.53'; // resolver operátora, ptá se ho notebook i servery
export const MOBILE = '192.0.2.153'; // resolver jiného operátora, s vlastní cache
const PARENT = '192.0.2.2'; // server a.nic.example, který spravuje doménu example
const STUB = '127.0.0.53';
const VERSION = '9.18.39-0ubuntu0.24.04.9-Ubuntu';
export const CONF = '/etc/bind/named.conf.local';
const HOSTS = '/etc/hosts';
const RESOLV = '/etc/resolv.conf';
const WEEK = 604800; // déle si odpověď nenechá ani resolver s BINDem (max-cache-ttl)

const record = (name, ttl, type, data) => ({ name, ttl, type, data });

/**
 * Rozjede v lekci DNS. `foreign` jsou cizí domény: { doména: { ns, ip, text } }. Server `ns1` se přidává zvlášť přes `startNamed`.
 * O patro výš je doména example, která ví jen to, komu je která doména předaná.
 */
export function startDns(S, own, foreign = {}) {
  const all = { ...own, ...foreign };
  const servers = Object.fromEntries(Object.values(all).map(({ ns, ip }) => [ns, ip]));
  const given = [...Object.entries(all).map(([name, { ns }]) => record(name, 86400, 'NS', `${ns}.`)), ...Object.entries(servers).map(([ns, ip]) => record(ns, 86400, 'A', ip))];
  const top = [record('example', 3600, 'SOA', 'a.nic.example. nic.example. 2027010800 1800 900 604800 3600'), record('example', 172800, 'NS', 'a.nic.example.'), record('a.nic.example', 172800, 'A', PARENT)];
  S.dns = { records: {}, cache: { [RESOLVER]: {}, [MOBILE]: {} }, foreign: { [PARENT]: { example: { serial: 2027010800, records: [...top, ...given] } } } };
  for (const [name, { ip, text }] of Object.entries(foreign)) S.dns.foreign[ip] = { [name]: parseZone(text, name, '').zone };
  for (const host of Object.values(S.hosts)) {
    host.fs[HOSTS] = vfs.file(`127.0.0.1 localhost\n127.0.1.1 ${host.name}\n`);
    host.fs[RESOLV] = vfs.file(`# Řídí systemd-resolved. Na 127.0.0.53 poslouchá on a dotazy předává dál, komu, ukáže resolvectl.\nnameserver ${STUB}\noptions edns0 trust-ad\nsearch .\n`);
    host.fs['/etc/nsswitch.conf'] = vfs.file('passwd:         files systemd\ngroup:          files systemd\nhosts:          files resolve [!UNAVAIL=return] dns\n');
  }
}

// ---------------------------------------------------------------- server BIND

const note = (S, host, text) => { host.journal = [...host.journal, { unit: 'named.service', t: S.clock, from: `named[${host.named.pid}]`, text }].slice(-200); };

/** Nainstaluje na server BIND a načte zóny: { doména: text souboru }. */
export function startNamed(S, host, zones) {
  host.fs['/etc/bind'] = vfs.dir();
  host.fs['/etc/bind/named.conf'] = vfs.file('// Hlavní nastavení BINDu. Vlastní zóny patří do named.conf.local.\ninclude "/etc/bind/named.conf.options";\ninclude "/etc/bind/named.conf.local";\n');
  host.fs['/etc/bind/named.conf.options'] = vfs.file('options {\n    directory "/var/cache/bind";\n    recursion no;\n};\n');
  host.fs[CONF] = vfs.file(Object.keys(zones).map((name) => `zone "${name}" {\n    type primary;\n    file "/etc/bind/db.${name}";\n};\n`).join('\n'));
  for (const [name, text] of Object.entries(zones)) host.fs[`/etc/bind/db.${name}`] = vfs.file(text);
  host.named = { active: true, pid: 812, zones: {}, copies: {}, files: {}, past: { zones: [], copies: [] }, left: {}, changes: 0 };
  restart(S, host);
}

/** Zóny z named.conf.local: { doména: soubor }, nebo null, když je v souboru něco, co simulátor neumí. Třeba nová zóna: tu by neměly záložní servery. */
export function configured(S, host) {
  const text = (vfs.textAt(host.fs, CONF) ?? '').replace(/\/\*[^]*?\*\/|(\/\/|#).*/g, '');
  const found = {};
  const rest = text.replace(/zone\s+"([^"]+)"\s*(?:IN\s*)?\{\s*((?:type\s+(?:primary|master)|file\s+"[^"]+")\s*;\s*)+\}\s*;/gi, (block, name) => { found[name.toLowerCase().replace(/\.$/, '')] = /file\s+"([^"]+)"/i.exec(block)?.[1]; return ''; });
  const { example } = S.dns.foreign[PARENT];
  const given = example.records.filter((one) => one.type === 'NS' && addresses(example, [one])[0].data === host.ip).map(({ name }) => name);
  return rest.trim() || Object.entries(found).some(([name, file]) => !file?.startsWith('/') || !given.includes(name)) ? null : found;
}

/** Vezme si nastavení. O zónách, které v něm nejsou, server přestane vědět. */
function configure(S, { named }, files) {
  for (const [name, old] of Object.entries(named.zones)) if (!Object.hasOwn(files, name)) forget(named, 'zones', old, null, S.clock);
  Object.assign(named, { files, zones: Object.fromEntries(Object.keys(files).map((name) => [name, named.zones[name] ?? null])) });
}

/** Jsou to dvě stejné verze zóny? Na pořadí záznamů nezáleží. */
export const sameZone = (one, two) => {
  const look = ({ serial, records }) => JSON.stringify([serial, ...records.map(({ name, ttl, type, data }) => [name, ttl, type, data].join(' ')).sort()]);
  return Boolean(one && two) && look(one) === look(two);
};

/** Načte jednu zónu ze souboru. S chybou nechá platit to, co server znal dřív, po startu (`fresh`) zůstane nenačtená. Vrací { error, unable, was }. */
function load(S, host, name, path, fresh = false) {
  const { named } = host;
  const old = named.zones[name] ?? null;
  const node = host.fs[path];
  const missing = !node ? 'file not found' : node.t !== 'f' ? 'not a file' : vfs.readable(host.fs, path, 'bind') ? null : 'permission denied';
  const about = (text) => `zone ${name}/IN: ${text}`;
  const { zone, log, error, unable } = missing ? { zone: null, error: missing, log: [about(`loading from master file ${path} failed: ${missing}`), about('not loaded due to errors.')] } : parseZone(node.c, name, path, { strict: true });
  if (unable) return { unable };
  for (const line of log) note(S, host, line);
  if (!zone) {
    named.zones[name] = old && !fresh ? { ...old, text: null } : null; // příště se soubor zkusí znovu, i kdyby se vrátil do původní podoby
    if (fresh) forget(named, 'zones', old, null, S.clock);
    return { error, was: old };
  }
  if (old && !fresh && old.serial === zone.serial) note(S, host, about(`zone serial (${zone.serial}) unchanged. zone may fail to transfer to secondaries.`));
  if (old && !fresh && newer(old.serial, zone.serial)) note(S, host, about(`zone serial (${zone.serial}/${old.serial}) has gone backwards`));
  note(S, host, about(`loaded serial ${zone.serial}`));
  named.zones[name] = { ...zone, text: node.c };
  const left = old ? null : named.left[name];
  if ((old || left) && !sameZone(old ?? left.zone, zone)) named.changes += 1; // kolikrát server začal dávat něco jiného
  // Záložní servery si novou verzi vezmou, jen když má vyšší serial než ta, kterou už mají.
  if (!named.copies[name] || newer(zone.serial, named.copies[name].serial)) {
    forget(named, 'copies', named.copies[name], zone, S.clock);
    named.copies[name] = zone;
  }
  forget(named, 'zones', old, zone, S.clock);
  // Zónu server znal, přestal ji dávat a teď ji má zase. Pár vteřin restartu nikdo nepozná, delší výpadek ano.
  if (left) unanswered(named.past.zones, left.zone, zone, left.at);
  if (left && S.clock - left.at > 60) gone(named.past.zones, zone.records, 0, S.clock);
  return { error: null, was: old };
}

/**
 * Zapíše odpovědi, které od téhle chvíle nedává ns1 (`zones`) nebo záložní servery (`copies`). Kdo se zeptal těsně před změnou, si je ještě nechá.
 * U jména, které v zóně nebylo nebo nemělo adresu, je to odpověď bez adresy, tedy prázdná data.
 */
function forget({ past, left, zones }, whose, old, now, clock) {
  const kept = (one) => now?.records.some((other) => ['name', 'type', 'data', 'ttl'].every((key) => one[key] === other[key]));
  if (old && now) unanswered(past[whose], old, now, clock);
  if (old && !now) left[domainOf(old)] = { zone: old, at: clock };
  if (old && whose === 'zones') for (const one of led({ ...zones, [domainOf(old)]: old })) recall(past.zones, one, clock);
  for (const one of old?.records.filter(ways) ?? []) if (!kept(one)) recall(past[whose], one, clock);
}
/** Záznamy, po kterých se dá dojít k adrese. */
const ways = ({ type }) => ['A', 'AAAA', 'CNAME'].includes(type);
const domainOf = ({ records }) => records.find(({ type }) => type === 'SOA').name;
/** Ke kterým adresám dojdou přezdívky v zónách serveru. Sama přezdívka to neřekne, její cíl se mění zvlášť. */
const led = (zones) => Object.values(zones).flatMap((zone) => zone?.records.filter(({ type }) => type === 'CNAME') ?? [])
  .flatMap(({ name }) => ['A', 'AAAA'].flatMap((type) => follow((at) => authoritative(zones, at, type), name, type).filter((one) => one.type === type).map(({ data }) => ({ name, type: 'via', data, ttl: 0 }))));
/** Cesta od jména k adrese, kam až se dá dojít. K přezdívce do jiné zóny dá server jen ji, kdo se ptá, jde dál za jejím cílem. */
export function follow(ask, name, type, been = []) {
  const { status, answer } = ask(name) ?? { answer: [] };
  if (status !== 'NOERROR' || !answer.length || been.includes(name)) return [];
  return answer.at(-1).type === type ? answer : [...answer, ...follow(ask, targetOf(answer.at(-1)), type, [...been, name])];
}
/** Přidá do historie odpověď, která právě přestala platit. Stejná tam je jen jednou, s nejdelší platností. */
function recall(list, { name, type, data, ttl }, clock) {
  const at = list.findIndex((one) => one.name === name && one.type === type && one.data === data);
  const [before] = at < 0 ? [] : list.splice(at, 1);
  list.push({ name, type, data, at: clock, until: Math.max(clock + ttl, before?.until ?? 0) });
}
/** Totéž pro jména, která dostala adresu až v zóně `now`: kdo se zeptal dřív, pamatuje si, že žádnou nemají. */
function unanswered(list, old, now, clock) {
  const soa = old.records.find(({ type }) => type === 'SOA');
  const leads = ({ type }) => ['A', 'CNAME'].includes(type);
  gone(list, now.records.filter((one) => leads(one) && !old.records.some((other) => leads(other) && other.name === one.name)), Math.min(soa.ttl, numbersOf(soa)[4]), clock);
}
/** Totéž pro jména, na která se do téhle chvíle odpovědět nedalo. */
const gone = (list, records, ttl, clock) => { for (const name of new Set(records.map((one) => one.name))) recall(list, { name, type: 'A', data: '', ttl }, clock); };

/** Proč simulátor nastavení nenačte, nebo null. Ptá se dřív, než se cokoliv změní. */
function beyond(host, files, chosen = Object.keys(files ?? {})) {
  if (!files) return `simulátor: v ${CONF} umí jen bloky zone s type primary a file s celou cestou, a to pro domény, které tu jsou od začátku. Nic se nezměnilo\n`;
  const what = chosen.map((name) => parseZone(vfs.textAt(host.fs, files[name]) ?? '', name, '').unable).find(Boolean);
  return what ? `simulátor: ${what} tady BIND neumí, kurz to nepotřebuje. Nic se nezměnilo\n` : null;
}

/** Proč se služba nespustí, nebo null. */
export const startTrouble = (S, host) => beyond(host, configured(S, host));

/** Start služby: všechny zóny se načtou od nuly, takže rozbitá zůstane nenačtená. Vrací chybu simulátoru, nebo null. */
function restart(S, host) {
  const { named } = host;
  const files = configured(S, host);
  const error = beyond(host, files);
  if (error) return error;
  configure(S, host, files);
  named.active = true;
  for (const [name, path] of Object.entries(files)) load(S, host, name, path, true);
  note(S, host, 'all zones loaded');
  note(S, host, 'running');
  return null;
}

/** Načte znovu jednu zónu, nebo bez jména nastavení a všechny. Vrací, co na to řekne rndc: { out } nebo { err }. */
function reload(S, host, zone) {
  const { named } = host;
  const name = zone?.toLowerCase().replace(/\.$/, '');
  if (zone && !Object.hasOwn(named.files, name)) return { err: `rndc: 'reload' failed: not found\nno matching zone '${zone}' in any view\n` };
  const files = zone ? named.files : configured(S, host);
  const chosen = zone ? [name] : undefined;
  const error = beyond(host, files, chosen);
  if (error) return { err: error };
  note(S, host, `received control channel command 'reload${zone ? ` ${zone}` : ''}'`);
  const stale = (one) => !named.zones[one] || named.zones[one].text !== vfs.textAt(host.fs, files[one]);
  if (!zone) {
    configure(S, host, files);
    for (const one of Object.keys(files).filter(stale)) load(S, host, one, files[one]);
    return { out: 'server reload successful\n' };
  }
  if (!stale(name)) return { out: 'zone reload up-to-date\n' };
  const { error: trouble, was } = load(S, host, name, files[name]);
  // O zóně, kterou server už měl, řekne rndc jen to, že se do načtení pustil. Jak to dopadlo, ví až záznam služby.
  if (was) return { out: 'zone reload queued\n' };
  return trouble ? { err: `rndc: 'reload' failed: ${trouble}\n` } : { out: 'zone reload successful\n' };
}

export function rndc(ctx, args) {
  const { S, H: host } = ctx;
  const [order, zone, ...rest] = args;
  if (!['reload', 'flush'].includes(order) || rest.length || (zone && order !== 'reload')) {
    ctx.err('simulátor: rndc umí jen reload, reload DOMÉNA a flush, nic se nezměnilo\n');
    return 1;
  }
  const { named } = host;
  const said = ctx.user !== 'root' ? { err: 'rndc: error: open: /etc/bind/rndc.key: permission denied\nrndc: could not load rndc configuration\n' }
    : !named.active ? { err: 'rndc: connect failed: 127.0.0.1#953: connection refused\n' }
      : order === 'reload' ? reload(S, host, zone) : { out: '' };
  if (said.err) ctx.err(said.err);
  else ctx.out(said.out);
  return said.err ? 1 : 0;
}

export function checkzone(ctx, args) {
  const strange = args.find((arg) => arg.startsWith('-'));
  if (strange || args.length > 2) {
    ctx.err(`simulátor: named-checkzone chce jen doménu a soubor${strange ? `, volbu ${strange} neumí` : ''}\n`);
    return 1;
  }
  const [zone, file] = args;
  if (!file) {
    ctx.err('simulátor: named-checkzone chce doménu a za ní soubor\n');
    return 1;
  }
  const name = zone.toLowerCase().replace(/\.$/, '');
  const path = ctx.path(file);
  const node = ctx.fs[path];
  const missing = !node && vfs.reachable(ctx.fs, path, ctx.user) ? 'file not found' : node?.t === 'd' ? 'not a file' : vfs.readable(ctx.fs, path, ctx.user) ? null : 'permission denied';
  const about = (text) => `zone ${name}/IN: ${text}\n`;
  if (missing) {
    ctx.out(`${missing === 'not a file' ? `dns_master_load: ${file}:1: isc_lex_gettoken() failed: not a file\n` : ''}${about(`loading from master file ${file} failed: ${missing}`)}${about('not loaded due to errors.')}`);
    return 1;
  }
  const { zone: found, log, unable } = parseZone(node.c, name, file);
  if (unable) {
    ctx.err(`simulátor: ${unable} tady named-checkzone neumí, kurz to nepotřebuje\n`);
    return 1;
  }
  const text = `${log.map((line) => `${line}\n`).join('')}${found ? `${about(`loaded serial ${found.serial}`)}OK\n` : ''}`;
  noteSeen(ctx.S, `check:${name}`, text);
  ctx.out(text);
  return found ? 0 : 1;
}

/** Služba named pod systemctl. */
function namedService(ctx, verb, name, deny) {
  const { S, H: host } = ctx;
  const { named } = host;
  if (verb === 'is-active' || verb === 'is-enabled') {
    ctx.out(verb === 'is-enabled' ? 'enabled\n' : named.active ? 'active\n' : 'inactive\n');
    return verb === 'is-enabled' || named.active ? 0 : 3;
  }
  if (verb === 'status') {
    ctx.out(`${named.active ? '●' : '○'} named.service - BIND Domain Name Server\n     Loaded: loaded (/usr/lib/systemd/system/named.service; enabled; preset: enabled)\n     Active: ${named.active ? 'active (running)' : 'inactive (dead)'}\n\n`);
    const lines = host.journal.filter(({ unit }) => unit === 'named.service').slice(-10);
    noteSeen(S, `journal:${host.name}`, lines.map(({ text }) => text).join('\n'));
    for (const { t, from, text } of lines) ctx.out(`${stamp(t)} ${host.name} ${from}: ${text}\n`);
    return named.active ? 0 : 3;
  }
  if (!['start', 'stop', 'restart', 'reload'].includes(verb)) {
    ctx.err(`simulátor: systemctl ${verb} ${name} tady neumí, nic se nezměnilo\n`);
    return 1;
  }
  if (ctx.user !== 'root') return deny(`${verb} ${name}`);
  if (verb === 'start' && named.active) return 0;
  if (verb === 'stop') {
    configure(S, host, {}); // od téhle chvíle neodpovídá, po startu začne se soubory znovu
    named.active = false;
    note(S, host, 'exiting');
    return 0;
  }
  const trouble = verb !== 'reload' ? restart(S, host) : named.active ? reload(S, host).err : `${name} is not active, cannot reload.\n`;
  if (trouble) ctx.err(trouble);
  return trouble ? 1 : 0;
}

export const services = ({ named }) => (named ? [{ names: ['named.service', 'bind9.service'], active: named.active, run: namedService }] : []);

const DATA = { A: /^[\d.]+$/, AAAA: /^[\da-f:]+$/, CNAME: /\.$/, NS: /\.$/, MX: /^\d+ \S+\.$/, SOA: /^\S+\. \S+\.( \d+){5}$/, TXT: /^"/ };
const RECORD = (row) => fits({ name: 'string', ttl: 'number', type: 'string', data: 'string' }, row) && Object.hasOwn(DATA, row.type) && DATA[row.type].test(row.data);
const RECORDS = (rows) => fits([RECORD], rows) && rows.some(({ type }) => type === 'SOA');
const GONE = { name: 'string', type: 'string', data: 'string', at: 'number', until: 'number' };
const COPY = { serial: 'number', records: RECORDS };
const NAMED = { active: 'boolean', pid: 'number', zones: each(nullable(COPY)), copies: each(COPY), files: each('string'), past: { zones: [GONE], copies: [GONE] }, left: each({ zone: COPY, at: 'number' }), changes: 'number' };
/** Záporná odpověď bez SOA by neměla z čeho říct, jak dlouho platí. */
const CACHE = each(each((one) => fits({ until: 'number', rows: [RECORD], soa: optional(RECORD) }, one) && Boolean(one.rows.length || one.soa)));
/** Je v uloženém světě celé DNS? Cizí servery se během lekce nemění a každý resolver má svoji paměť. */
export const whole = ({ dns, hosts }, model) => alike(model.dns, dns) && fits(CACHE, dns.cache) && alike(model.dns.cache, dns.cache) && JSON.stringify(model.dns.foreign) === JSON.stringify(dns.foreign)
  && Object.entries(model.hosts).every(([name, { named }]) => !named || (fits(NAMED, hosts[name]?.named) && Object.entries(hosts[name].named.zones).every(([zone, one]) => !one || hosts[name].named.copies[zone])));

// ---------------------------------------------------------------- odpovědi

/** Co ví zóna o jménu: záznamy hledaného typu, přezdívka, nebo důkaz ze SOA, že tu nic není. */
function link(zone, name, type) {
  const own = zone.records.filter((one) => one.name === name);
  const rows = own.filter((one) => one.type === type);
  if (rows.length) return { rows };
  const alias = own.filter((one) => one.type === 'CNAME');
  if (alias.length) return { rows: alias };
  const soa = zone.records.find((one) => one.type === 'SOA');
  return { rows: [], missing: !own.length && !zone.records.some((one) => one.name.endsWith(`.${name}`)), soa: { ...soa, ttl: Math.min(soa.ttl, numbersOf(soa)[4]) } };
}

const REFUSED = { status: 'REFUSED', answer: [], authority: [], extra: [] };
const SERVFAIL = { ...REFUSED, status: 'SERVFAIL' };

/** Projde řetěz přezdívek až k odpovědi. `ask` vrací jeden článek, nebo null, když o jménu nemá kdo odpovědět. */
function chase(name, type, ask) {
  const answer = [];
  const been = [];
  for (let at = name; !been.includes(at); at = targetOf(answer.at(-1))) {
    been.push(at);
    const got = ask(at);
    if (!got) return { ...SERVFAIL, answer, open: true };
    answer.push(...got.rows);
    if (!got.rows.length) return { status: got.missing ? 'NXDOMAIN' : 'NOERROR', answer, authority: [got.soa], extra: [] };
    if (got.rows[0].type === type) return { status: 'NOERROR', answer, authority: [], extra: [] };
  }
  return { ...SERVFAIL, answer, open: true };
}
const mentioned = (rows) => [...new Set(rows.filter(({ type }) => ['MX', 'NS'].includes(type)).map(targetOf))];
const addresses = (zone, rows) => mentioned(rows).flatMap((name) => zone.records.filter((one) => one.name === name && ['A', 'AAAA'].includes(one.type)));

/** Autoritativní server odpovídá jen za svoje zóny. Doménu, kterou předal jinému, řekne komu. */
function authoritative(zones, name, type) {
  const domain = Object.keys(zones).filter((one) => within(name, one)).sort((a, b) => b.length - a.length)[0];
  if (!domain) return REFUSED;
  const zone = zones[domain];
  if (!zone) return SERVFAIL;
  const handed = zone.records.filter((one) => one.type === 'NS' && one.name !== domain && within(name, one.name));
  if (handed.length) return { status: 'NOERROR', answer: [], authority: handed, extra: addresses(zone, handed) };
  const { open, ...reply } = chase(name, type, (at) => (within(at, domain) ? link(zone, at, type) : null));
  return { ...reply, status: open ? 'NOERROR' : reply.status, aa: true, extra: addresses(zone, reply.answer) };
}

/** Zóny, za které server na téhle adrese odpovídá, nebo null, když tam DNS neběží. */
const zonesAt = (S, ip) => {
  if (Object.hasOwn(S.dns.foreign, ip)) return S.dns.foreign[ip];
  const host = hostByAddress(S, ip);
  return host?.up && host.named?.active ? host.named.zones : null;
};
/** Zóna, která o jménu rozhoduje. Cestu k ní ukáže server o patro výš. Null, když ji nikdo nemá nebo neodpovídá. */
function zoneFor(S, name) {
  if (!within(name, 'example')) return null;
  const { example } = S.dns.foreign[PARENT];
  const ns = example.records.filter((one) => one.type === 'NS' && one.name !== 'example' && within(name, one.name)).sort((a, b) => b.name.length - a.name.length)[0];
  return ns ? zonesAt(S, addresses(example, [ns])[0].data)?.[ns.name] ?? null : example;
}

/** Resolver: odpoví z cache, a co v ní není, zjistí u autoritativního serveru a zapamatuje si na dobu TTL. I to, že jméno neexistuje. */
function recursive(S, ip, name, type) {
  const cache = S.dns.cache[ip];
  let cached = true;
  const ask = (at, kind = type) => {
    const known = [`${at} ${kind}`, `${at} CNAME`, `${at} *`].map((key) => cache[key]).find((one) => one?.until > S.clock);
    if (known) {
      const left = (row) => ({ ...row, ttl: known.until - S.clock });
      return { ...known, rows: known.rows.map(left), ...(known.soa ? { soa: left(known.soa) } : {}) };
    }
    cached = false;
    const zone = zoneFor(S, at);
    if (!zone) return null;
    const got = link(zone, at, kind);
    const { ttl, type: found } = got.rows[0] ?? got.soa;
    cache[`${at} ${got.rows.length ? found : got.missing ? '*' : kind}`] = { until: S.clock + Math.min(ttl, WEEK), ...got };
    return got;
  };
  const { open, ...reply } = chase(name, type, ask);
  if (open) return { ...SERVFAIL, cached };
  // Adresu serveru jmen zná resolver od serveru o patro výš, dokud se na ni sám nezeptá.
  const glue = (one) => (cache[`${one} A`]?.until > S.clock ? [] : S.dns.foreign[PARENT].example.records.filter((row) => row.name === one && row.type === 'A'));
  const near = (one) => (glue(one).length ? glue(one) : (ask(one, 'A')?.rows ?? []).filter((row) => row.type === 'A'));
  return { ...reply, cached, extra: mentioned(reply.answer).flatMap(near) };
}

/** Co na dotaz odpoví `server`, aniž by se tím v cache něco změnilo. Tak se kurz dívá na svět, který hráč ještě neviděl. */
export function peek(S, server, name, type = 'A') {
  const zones = zonesAt(S, server);
  return zones ? authoritative(zones, name, type) : Object.hasOwn(S.dns.cache, server) ? recursive({ ...S, dns: structuredClone(S.dns) }, server, name, type) : null;
}
/** Zeptá se resolveru za někoho jiného: odpověď pak má v cache. */
export const warm = (S, server, name, type = 'A') => { recursive(S, server, name, type); };
/**
 * Kolik vteřin po tom, co ns1 přestal dávat pro jméno některou z adres `old`, mohl ještě někdo dostat něco jiného než `right`: starou adresu, špatnou, nebo přezdívku, která už nikam nevede.
 * Ptát se mohl ns1 i záložních serverů. Má smysl, až když ns1 dává `right`. Null, když starou adresu nikdy nedával, nekonečno, dokud něco jiného dávají záložní servery.
 */
export function stragglers({ named }, name, old, right) {
  const live = (records) => records.map((one) => ({ ...one, at: Infinity, until: Infinity }));
  const recordsOf = (zones) => Object.values(zones).flatMap((zone) => zone?.records ?? []);
  const all = [...Object.values(named.past).flat(), ...live(recordsOf(named.zones)), ...live(recordsOf(named.copies))].filter(ways);
  /** Do kdy může někdo skončit jinde než na `right`. Jméno, které teď v žádné zóně není, nevede nikam a samo se to nespraví. */
  const astray = (from, been = []) => {
    const mine = all.filter((one) => one.name === from);
    if (been.includes(from) || !mine.some(({ until }) => until === Infinity)) return Infinity;
    return Math.max(...mine.map((one) => (one.type === 'CNAME' ? Math.min(one.until, astray(targetOf(one), [...been, from])) : one.data === right ? -Infinity : one.until)));
  };
  const at = Math.max(-Infinity, ...named.past.zones.filter((one) => one.name === name && old.includes(one.data)).map((one) => one.at));
  return at === -Infinity ? null : astray(name) - at;
}
/** Do kdy si nejpozději někdo nechá odpověď, která už neplatí. */
export const staleUntil = (host, name) => Math.max(0, ...Object.values(host.named.past).flat().filter((one) => one.name === name && ways(one)).map(({ until }) => until));

// ---------------------------------------------------------------- jména očima počítače

/** Řádky z /etc/hosts: [{ ip, names }]. Programy ani systemd-resolved neběží jako root, takže soubor jen pro roota jim nic neřekne. */
function hostsTable(host) {
  const text = vfs.readable(host.fs, HOSTS, 'nobody') ? vfs.textAt(host.fs, HOSTS) : '';
  return text.split('\n').map((line) => line.replace(/#.*/, '').trim().split(/\s+/)).map(([ip, ...names]) => ({ ip, names })).filter(({ ip, names }) => names.length && /^[\d.]+$|:/.test(ip));
}
/** Ty z nich, které patří jménu. */
export const hostsRows = (host, name) => hostsTable(host).filter(({ names }) => names.some((one) => one.toLowerCase() === name));
const clean = (name) => name.toLowerCase().replace(/\.$/, '');
/** Adresy jména tak, jak je dostane každý program: nejdřív /etc/hosts, potom DNS. Vrací [{ ip, names }]. */
function lookup(ctx, text, type) {
  const name = clean(text);
  const rows = hostsRows(ctx.H, name);
  if (rows.length) return rows.filter(({ ip }) => ip.includes(':') === (type === 'AAAA'));
  const server = serverOf(ctx.H);
  const { answer = [] } = nameTrouble(name) ? {} : (server === STUB ? recursive(ctx.S, RESOLVER, name, type) : ask(ctx, server, name, type));
  return answer.filter((one) => one.type === type).map((row) => ({ ip: row.data, names: [row.name] }));
}
export const addressOf = (ctx, name) => lookup(ctx, name, 'A')[0]?.ip ?? null;
export const addressesOf = (ctx, name) => ['A', 'AAAA'].flatMap((type) => lookup(ctx, name, type).map(({ ip }) => ip));
/** Server z /etc/resolv.conf, kterého se počítač ptá. */
const serverOf = (host) => /^\s*nameserver\s+(\S+)/m.exec(vfs.textAt(host.fs, RESOLV) ?? '')?.[1] ?? '127.0.0.1';

/** Pošle dotaz na server. Vrací odpověď i s tím, kdo a jak odpovídal, nebo { fail }. */
function ask(ctx, server, name, type) {
  const { S, H } = ctx;
  const stub = server === STUB;
  const rows = stub ? hostsRows(H, name) : [];
  const local = { authority: [], extra: [], stub, ms: 0 };
  if (rows.length && ['A', 'AAAA'].includes(type)) {
    const main = clean(rows[0].names[0]); // první jméno na řádku je hlavní, ostatní jsou jeho přezdívky
    const found = rows.filter(({ ip }) => ip.includes(':') === (type === 'AAAA')).map(({ ip }) => record(main, 0, type, ip));
    const alias = main === name || !found.length ? [] : [record(name, 0, 'CNAME', `${main}.`)];
    return { ...local, status: 'NOERROR', from: 'hosts', flags: 'qr aa rd ra ad', answer: [...alias, ...found] };
  }
  // Adresu jména bez tečky systemd-resolved v DNS nehledá.
  if (stub && !name.includes('.') && ['A', 'AAAA'].includes(type)) return { ...local, ...SERVFAIL, from: 'stub', flags: 'qr aa rd ra' };
  const ip = stub ? RESOLVER : ['127.0.0.1', H.priv].includes(server) ? H.ip : server;
  if (Object.hasOwn(S.dns.cache, ip)) {
    const reply = recursive(S, ip, name, type);
    return { ...reply, from: ip, flags: 'qr rd ra', stub, ms: reply.cached ? 3 : 27 };
  }
  const zones = zonesAt(S, ip);
  if (!zones) return { fail: hostByAddress(S, ip)?.up ? 'connection refused' : 'timed out' };
  const reply = authoritative(zones, name, type);
  return { ...reply, from: ip, flags: `qr ${reply.aa ? 'aa ' : ''}rd`, deaf: true, ms: 12 };
}

// ---------------------------------------------------------------- dig

const PARTS = ['cmd', 'comments', 'question', 'answer', 'authority', 'additional', 'stats'];
/** Další volby skutečného digu. Jejich jméno není překlep, jen je simulátor neumí. */
const REAL = 'aaflag aaonly adflag badcookie besteffort bufsize cdflag class coflag cookie crypto defname dns64prefix dnssec domain edns ednsflags ednsnegotiation ednsopt expandaaaa expire fail header-only http-plain http-plain-get http-plain-post https https-get https-post identify idnin idnout ignore keepalive keepopen mapped multiline ndots nsid nssearch onesoa opcode padding qid qr raflag rdflag recurse norecurse retry rrcomments search showbadcookie showsearch split subnet tcflag tcp timeout time tls tls-ca tls-certfile tls-hostname tls-keyfile topdown trace tries ttlid ttlunits unknownformat vc yaml zflag'.split(' ');
const USAGE = 'Usage:  dig [@global-server] [domain] [q-type] [q-class] {q-opt}\n            {global-d-opt} host [@local-server] {local-d-opt}\n            [ host [@local-server] {local-d-opt} [...]]\n\nUse "dig -h" (or "dig -h | more") for complete list of options\n';
const WHY = { '+trace': '. V simulaci není kořen celého DNS, serveru o patro výš se zeptej sám přes @', '-x': ', překlad adresy na jméno kurz nepotřebuje' };

/** Rozebere parametry na dotazy, server a to, co se má ukázat. */
function digArgs(args) {
  const show = Object.fromEntries(PARTS.map((part) => [part, true]));
  const names = [];
  let [server, type, short, first] = [null, 'A', false, false]; // `first`: zavináč stojí před jménem
  const refuse = (what) => ({ error: `simulátor: dig neumí ${what}${WHY[what] ?? ''}\n` });
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const word = arg.toUpperCase();
    if (arg.startsWith('@')) {
      if (server) return { error: 'simulátor: dig se tu ptá jen jednoho serveru, napiš každý dotaz zvlášť\n' };
      [server, first] = [arg.slice(1), !names.length];
    }
    else if (arg.startsWith('+')) {
      const [, no, option] = /^\+(no)?(.*)$/.exec(arg.toLowerCase());
      if (option === 'all') for (const part of PARTS) show[part] = !no;
      else if (option === 'short') short = !no;
      else if (PARTS.includes(option)) show[option] = !no;
      else if (option && [...REAL, ...PARTS, 'short', 'all'].some((one) => one.startsWith(option.split('=')[0]))) return refuse(arg.split('=')[0]);
      else return { error: `Invalid option: ${arg}\n${USAGE}` };
    } else if (arg === '-t' || arg === '-q') {
      const value = args[(i += 1)];
      if (!value) return { error: `Invalid option: ${arg}\n${USAGE}` };
      if (arg === '-q') names.push(value);
      else if ([...TYPES, ...OTHER_TYPES].includes(value.toUpperCase())) type = value.toUpperCase();
      else return refuse(`typ ${value}`);
    } else if (arg.startsWith('-')) return refuse(arg.slice(0, 2));
    else if ([...TYPES, ...OTHER_TYPES].includes(word)) type = word;
    else if (['ANY', 'AXFR', 'CH', 'HS'].includes(word) || /^(TYPE|CLASS)\d+$|^IXFR=/.test(word)) return refuse(arg);
    else if (word !== 'IN') names.push(arg);
  }
  // Skutečný dig u víc jmen bere server i volby pro každé zvlášť. Lekce to nepotřebují.
  if (names.length !== 1) return { error: `simulátor: ${names.length ? 'dig se tu ptá jen na jedno jméno, napiš každý dotaz zvlášť' : 'napiš digu i jméno, na které se má zeptat'}\n` };
  return { show, short, server, first, typed: names[0], type };
}

/** Zarovná text tabulátory jako dig. Když je předchozí sloupec delší, zbude jediná mezera. */
function columns(...cells) {
  let line = '';
  let at = 0;
  for (const [text, start] of cells) {
    if (start) {
      const to = Math.max(start, at + 1);
      const tabs = Math.floor(to / 8) - Math.floor(at / 8);
      line += '\t'.repeat(tabs) + ' '.repeat(tabs ? to % 8 : to - at);
      at = to;
    }
    line += text;
    at += text.length;
  }
  return line;
}
const rowText = ({ name, ttl, type, data }) => columns([`${name}.`, 0], [String(ttl), 24], ['IN', 32], [type, 40], [data, 48]);

/** Velikost odpovědi v bajtech. Jméno, které už ve zprávě je, se podruhé nepíše, jen se na něj ukáže (RFC 1035, 4.1.4). */
function sizeOf(name, rows, cookie) {
  const known = new Set();
  const size = (text) => {
    let bytes = 0;
    for (let rest = text.replace(/\.$/, ''); rest; rest = rest.split('.').slice(1).join('.')) {
      if (known.has(rest)) return bytes + 2;
      known.add(rest);
      bytes += bytesOf(rest.split('.')[0]) + 1;
    }
    return bytes + 1;
  };
  const data = { A: () => 4, AAAA: () => 16, CNAME: size, NS: size, MX: (text) => 2 + size(text.split(' ')[1]), SOA: (text) => size(text.split(' ')[0]) + size(text.split(' ')[1]) + 20, TXT: (text) => bytesOf(text) - 1 };
  return 12 + size(name) + 4 + rows.reduce((sum, row) => sum + size(row.name) + 10 + data[row.type](row.data), 0) + 11 + (cookie ? 28 : 0);
}

const digest = (text) => [...sha256(new TextEncoder().encode(text))];

/** Celý výpis jednoho dotazu. `noted` je totéž bez řádků, které se mění s každým dotazem a nic neříkají. */
function digText(ctx, reply, { name, type, target }, show) {
  const { S } = ctx;
  const seed = digest(`${S.seed} ${S.clock} ${name} ${type} ${target}`);
  const text = [];
  const noted = [];
  const add = (line, quiet = false) => { text.push(line); if (!quiet) noted.push(line); };
  if (show.comments) {
    add(';; Got answer:', true);
    add(`;; ->>HEADER<<- opcode: QUERY, status: ${reply.status}, id: ${seed[0] * 256 + seed[1]}`, true);
    noted.push(`;; ->>HEADER<<- opcode: QUERY, status: ${reply.status},`);
    add(`;; flags: ${reply.flags}; QUERY: 1, ANSWER: ${reply.answer.length}, AUTHORITY: ${reply.authority.length}, ADDITIONAL: ${reply.extra.length + 1}`);
    if (reply.deaf) add(';; WARNING: recursion requested but not available', true);
    text.push('', ';; OPT PSEUDOSECTION:', `; EDNS: version: 0, flags:; udp: ${reply.stub ? 65494 : 1232}`);
    if (!reply.stub) text.push(`; COOKIE: ${seed.slice(2, 26).map((byte) => byte.toString(16).padStart(2, '0')).join('')} (good)`);
  }
  if (show.question) {
    if (show.comments) text.push(';; QUESTION SECTION:');
    text.push(`;${columns([`${name}.`, 0], ['IN', 32], [type, 40])}`);
    if (show.comments) text.push('');
  }
  for (const [part, title, rows] of [['answer', 'ANSWER', reply.answer], ['authority', 'AUTHORITY', reply.authority], ['additional', 'ADDITIONAL', reply.extra]]) {
    if (!show[part] || !rows.length) continue;
    if (show.comments) add(`;; ${title} SECTION:`, true);
    for (const row of rows) add(rowText(row));
    if (show.comments) text.push('');
  }
  if (show.stats) {
    const day = new Date(S.clock * 1000);
    text.push(`;; Query time: ${reply.ms} msec`);
    add(`;; SERVER: ${reply.stub ? STUB : target.ip}#53(${reply.stub ? STUB : target.word}) (UDP)`);
    text.push(`;; WHEN: ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day.getUTCDay()]} ${stamp(S.clock)} UTC ${day.getUTCFullYear()}`, `;; MSG SIZE  rcvd: ${sizeOf(name, [...reply.answer, ...reply.authority, ...reply.extra], !reply.stub)}`, '');
  }
  return { text: text.map((line) => `${line}\n`).join(''), noted: noted.join('\n') };
}

export function dig(ctx, args) {
  const { S, H } = ctx;
  const { error, show, short, server, first, typed, type } = digArgs(args);
  if (error) {
    ctx.err(error);
    return 1;
  }
  const word = server ?? serverOf(H);
  const ip = /^\d+(\.\d+){3}$/.test(word) ? word : addressOf(ctx, word);
  if (!ip) {
    ctx.err(`dig: couldn't get address for '${word}': not found\n`);
    return 1;
  }
  const name = clean(typed);
  const trouble = typed === '.' ? null : nameTrouble(name);
  if (trouble) {
    ctx.err(`dig: '${typed}' is not a legal name (${trouble})\n`);
    return 10;
  }
  if (!within(name, 'example') && !hostsRows(H, name).length) {
    ctx.err(`simulátor: ${/^[\d.]*\d$/.test(name) ? `${typed} je adresa a dig tu hledá jen jména, opačný směr (dig -x) kurz nepotřebuje` : `v kurzu jsou jen jména, která končí na .example, na ${typed} se není koho zeptat`}\n`);
    return 1;
  }
  const reply = ask(ctx, ip, name, type);
  const title = !short && show.cmd ? `\n; <<>> DiG ${VERSION} <<>> ${args.join(' ')}\n${first ? '; (1 server found)\n' : ''};; global options: +cmd\n` : '';
  if (reply.fail) {
    ctx.out(`${`;; communications error to ${ip}#53: ${reply.fail}\n`.repeat(3)}${title};; no servers could be reached\n`);
    return 9;
  }
  const { text, noted } = short ? { text: reply.answer.map(({ data }) => `${data}\n`).join('') } : digText(ctx, reply, { name, type, target: { ip, word } }, show);
  noteSeen(S, seenKey(S, reply.from, name, type), noted ?? text);
  ctx.out(title + text);
  return 0;
}
/** Pod čím si kurz pamatuje, co hráč viděl: krok lekce, kdo odpověděl, jméno a typ. */
export const seenKey = (S, from, name, type) => `dig:${S.course?.step}:${from}:${name}:${type}`;

// ---------------------------------------------------------------- getent a resolvectl

export function getent(ctx, args) {
  const [database, ...names] = args;
  if (!['hosts', 'ahosts', 'ahostsv4'].includes(database) || !names.length || names.some((name) => name.startsWith('-'))) {
    ctx.err('simulátor: getent umí jen hosts, ahosts a ahostsv4 a za ním jméno\n');
    return 1;
  }
  let code = 0;
  const local = [{ ip: '::1', names: ['localhost'] }]; // getent hosts se ptá nejdřív na IPv6 a localhost ji má vždycky
  for (const name of names) {
    const byAddress = /^[\d.]+$/.test(name) && database === 'hosts' ? hostsTable(ctx.H).find(({ ip }) => ip === name) : null;
    const longer = database !== 'hosts' ? [] : clean(name) === 'localhost' ? local : lookup(ctx, name, 'AAAA');
    const found = byAddress ? [byAddress] : /^[\d.]+$/.test(name) ? [] : longer.length ? longer : lookup(ctx, name, 'A');
    if (!found.length) code = 2;
    else {
      const text = found.map(({ ip, names: all }, at) => (database === 'hosts' ? `${ip.padEnd(15)} ${all.join(' ')}\n` : ['STREAM', 'DGRAM ', 'RAW   '].map((kind, i) => `${ip.padEnd(15)} ${kind} ${at || i ? '' : all[0]}\n`).join(''))).join('');
      noteSeen(ctx.S, `getent:${ctx.S.course?.step}:${ctx.host}:${clean(name)}`, text);
      ctx.out(text);
    }
  }
  return code;
}

export function resolvectl(ctx, args) {
  const [order = 'status', ...rest] = args;
  if (rest.length || !['status', 'dns', 'flush-caches'].includes(order)) {
    ctx.err(`simulátor: resolvectl umí jen dns, status a flush-caches${order === 'query' ? '. Na jméno se zeptej přes dig nebo getent' : ''}\n`);
    return 1;
  }
  if (order === 'flush-caches') return 0; // vyprázdní jen paměť v počítači, resolver operátora odpovídá dál ze své
  const text = order === 'dns' ? `Global:\nLink 2 (eth0): ${RESOLVER}\n` : `Global\n         Protocols: -LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported\n  resolv.conf mode: stub\n\nLink 2 (eth0)\n    Current Scopes: DNS\n         Protocols: +DefaultRoute -LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported\nCurrent DNS Server: ${RESOLVER}\n       DNS Servers: ${RESOLVER}\n`;
  noteSeen(ctx.S, `resolvectl:${ctx.host}`, text);
  ctx.out(text);
  return 0;
}

/** Dá na server zóny tak, jak je potřebuje další úkol, jako kdyby tam ležely odjakživa. Resolvery zapomenou, co znaly. */
export function publish(S, host, zones) {
  for (const [name, text] of Object.entries(zones)) host.fs[host.named.files[name] ?? `/etc/bind/db.${name}`] = vfs.file(text);
  Object.assign(host.named, { zones: {}, copies: {}, past: { zones: [], copies: [] }, left: {}, changes: 0 });
  restart(S, host);
  for (const ip of Object.keys(S.dns.cache)) S.dns.cache[ip] = {};
}
