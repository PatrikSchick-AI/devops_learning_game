// Síť kurzů Sítě a TCP/IP: karty s adresami, trasy, NAT, firewall a programy na portech. Příkazy nad ní jsou v lan-cli.js.
// Mise mají v net.js vlastní jednodušší síť, téhle části se netýkají. Svět s touhle sítí se pozná podle `S.lan`.
import * as vfs from './fs.js';
import { each, fits, nullable, optional } from './course-save.js';
import { hostsRows } from './dns.js';
import { isIPv4 as isIp } from './net.js';
import { tunnels, windowsOf } from './openssh.js';

export const PUBLIC_HOME = '198.51.100.7'; // adresa domácího routeru do internetu
export const GATE = { home: '192.168.1.1', pub: '203.0.113.1', priv: '10.0.0.1' };
export const BACKUP = '10.0.50.10'; // stroj se zálohami, vede k němu jen vnitřní směrovač
const ISP = ['198.51.100.1', '192.0.2.9', '192.0.2.10']; // poskytovatel: ze strany domova, ze strany serverovny, vstup do serverovny
const NEAR = { home: '52:54:00:a8:01', pub: '52:54:00:cb:71', priv: '52:54:00:0a:00' };
/** Stroje, na které se nejde přihlásit, jen odpovídají. */
const DEVICES = [
  { ip: GATE.home, lan: 'home', mac: '9c:3d:cf:10:20:01', ping: true },
  { ip: '192.168.1.30', lan: 'home', mac: '00:1b:a9:5e:11:30', ping: true, web: { 80: 'Tiskárna, toner 40 %.' } },
  { ip: GATE.pub, lan: 'pub', mac: '00:16:3e:00:71:01', ping: true },
  { ip: '203.0.113.80', lan: 'pub', mac: '52:54:00:cb:71:50', ping: false, web: { 80: 'Obchod má otevřeno.' } },
  { ip: GATE.priv, lan: 'priv', mac: '00:16:3e:0a:00:01', ping: true },
  { ip: BACKUP, lan: null, ping: true, web: { 80: 'Zálohy, poslední včera ve 3:00.' } },
  { ip: PUBLIC_HOME, lan: null, ping: true },
];
const device = (ip) => DEVICES.find((one) => one.ip === ip);

// ---------------------------------------------------------------- adresy

const num = (ip) => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
const text = (n) => [24, 16, 8, 0].map((bits) => Math.floor(n / 2 ** bits) % 256).join('.');
const size = (len) => 2 ** (32 - len);
/** Adresa sítě, do které `ip` s předponou `len` patří. */
export const networkOf = (ip, len) => text(Math.floor(num(ip) / size(len)) * size(len));
export const inNet = (ip, net, len) => networkOf(ip, len) === networkOf(net, len);
export const parseNet = (word) => { const [ip, len = '32', more] = word.split('/'); return isIp(ip) && /^\d+$/.test(len) && Number(len) <= 32 && more === undefined ? { ip, len: Number(len) } : null; };
const isPrivate = (ip) => inNet(ip, '10.0.0.0', 8) || inNet(ip, '172.16.0.0', 12) || inNet(ip, '192.168.0.0', 16);

// ---------------------------------------------------------------- svět

const card = (name, lan, ip) => ({ name, lan, mac: `${NEAR[lan]}:${Number(ip.split('.')[3]).toString(16).padStart(2, '0')}`, addrs: [{ ip, len: 24 }] });

/** Správně zapojená síť stroje: notebook za domácím routerem, servery jednou kartou do internetu a druhou do vnitřní sítě. */
export const wired = ({ ip, priv }) => ({
  cards: priv ? [card('eth0', 'pub', ip), card('eth1', 'priv', priv)] : [card('eth0', 'home', ip)], seen: {},
  routes: [{ to: 'default', via: priv ? GATE.pub : GATE.home, dev: 'eth0', proto: 'static' }],
});
export function startLan(S) {
  S.lan = { n: 0, past: [], open: [], typed: { step: '', rows: [] } };
  for (const host of Object.values(S.hosts)) {
    Object.assign(host, { net: wired(host), fire: { on: false, rules: [] }, daemons: {} });
    host.fs['/etc/hosts'] = vfs.file(`127.0.0.1 localhost\n127.0.1.1 ${host.name}\n`);
  }
}

// ---------------------------------------------------------------- cesta

export const cardOf = (host, name) => host.net.cards.find((one) => one.name === name);
/** Jméno karty, na které má stroj adresu `ip`. */
export const cardWith = (host, ip) => host.net.cards.find(({ addrs }) => addrs.some((one) => one.ip === ip))?.name;
const owns = (host, ip) => ip.startsWith('127.') || host.net.cards.some(({ addrs }) => addrs.some((one) => one.ip === ip));
/** Tabulka cest: sítě přímo na kartách a k nim zapsané trasy. */
export function routesOf({ net }) {
  const near = net.cards.flatMap(({ name, addrs }) => addrs.filter(({ len }) => len < 32).map(({ ip, len }) => ({ to: `${networkOf(ip, len)}/${len}`, dev: name, proto: 'kernel', link: true, src: ip })));
  const order = ({ to }) => (to === 'default' ? -1 : num(to.split('/')[0]));
  return [...near.filter((one, at) => near.findIndex(({ to, dev }) => to === one.to && dev === one.dev) === at), ...net.routes].sort((a, b) => order(a) - order(b));
}
/** Vyhrává nejpřesnější cesta, tedy ta s nejdelší předponou. */
export function lookup(host, ip) {
  const length = ({ to }) => (to === 'default' ? 0 : Number(to.split('/')[1]));
  return routesOf(host).filter((one) => one.to === 'default' || inNet(ip, one.to.split('/')[0], length(one))).sort((a, b) => length(b) - length(a))[0] ?? null;
}
/** Adresa, pod kterou stroj po téhle cestě vystupuje. */
export function sourceOf(host, route, ip) {
  const { addrs } = cardOf(host, route.dev);
  return route.src ?? (addrs.find((one) => inNet(route.via ?? ip, one.ip, one.len)) ?? addrs[0])?.ip ?? host.net.cards.find((one) => one.addrs.length)?.addrs[0].ip ?? null;
}
/** Kdo na síti `lan` drží adresu: { at, mac }. `at` je stroj, nebo jen zařízení, které odpovídá. */
function holder(S, lan, ip) {
  for (const host of Object.values(S.hosts)) {
    const plug = host.net.cards.find((one) => one.lan === lan);
    if (plug && !ip.startsWith('127.') && owns(host, ip)) return { at: host, mac: plug.mac };
  }
  const at = DEVICES.find((one) => one.lan === lan && one.ip === ip);
  return at ? { at, mac: at.mac } : null;
}

/** Co s paketem udělá směrovač `gate`. Domácí router přitom přepíše adresu odesílatele na svoji. */
function relay(S, gate, ip, src) {
  const lost = (...hops) => ({ fail: 'silence', hops });
  const found = (got, seen, ...hops) => (got ? { at: got, seen, hops: [...hops, ip] } : lost(...hops));
  if (gate === GATE.priv) return !inNet(src, GATE.priv, 24) ? lost() : ip === BACKUP ? found(device(ip), src, gate) : inNet(ip, gate, 24) ? found(holder(S, 'priv', ip)?.at, src, gate) : lost(gate);
  const near = inNet(ip, GATE.pub, 24);
  if (gate === GATE.home) return ip === PUBLIC_HOME ? { at: device(ip), seen: src, hops: [ip] } : isPrivate(ip) || !near ? lost(gate, ISP[0]) : found(holder(S, 'pub', ip)?.at, PUBLIC_HOME, gate, ISP[0], ISP[2]);
  if (gate !== GATE.pub || isPrivate(src)) return lost();
  return near ? found(holder(S, 'pub', ip)?.at, src, gate) : ip === PUBLIC_HOME ? { at: device(ip), seen: src, hops: [gate, ISP[1], ip] } : lost(gate, ISP[1]);
}

/** Paket od `from` na adresu `ip`: { at, seen, hops, src, dev }, nebo { fail }: `network` žádná cesta, `host` soused neodpovídá, `silence` cestou se ztratil. */
function send(S, from, ip, own = null) {
  if (owns(from, ip)) return { at: from, local: true, src: ip, seen: ip, dev: 'lo', hops: [ip] };
  const route = lookup(from, ip);
  if (!route) return { fail: 'network', hops: [] };
  const src = own ?? sourceOf(from, route, ip);
  const self = Boolean(route.via) && owns(from, route.via); // směrovač zapsaný jako vlastní adresa: stroj hledá cíl přímo na drátě
  const next = self ? ip : route.via ?? ip;
  const path = { src, seen: src, dev: route.dev, next, self };
  const got = holder(S, cardOf(from, route.dev).lan, next);
  if (!got || !src) return { ...path, fail: 'host', hops: [] };
  return { ...path, mac: got.mac, ...(next === ip ? { at: got.at, hops: [ip] } : relay(S, next, ip, src)) };
}
/** Cesta tam i zpátky. Když se vrátit nejde, je to pro volajícího stejné ticho, jako kdyby paket nedošel, a pozná se podle `oneway`. */
export function trip(S, from, ip) {
  const there = send(S, from, ip);
  if (there.fail || there.local || !there.at.net) return there;
  const back = send(S, there.at, there.seen, ip);
  return !back.fail && (back.at === from || back.at.ip === PUBLIC_HOME) ? there : { ...there, fail: 'silence', oneway: true };
}

// ---------------------------------------------------------------- porty

/** Kdo na stroji poslouchá: [{ bind, port, name, pid }]. */
export const listeners = (S, host) => [
  ...['127.0.0.53%lo', '127.0.0.54'].map((bind) => ({ bind, port: 53, name: 'systemd-resolve', pid: 612 })),
  ...(host.sshd?.active ? [{ bind: '0.0.0.0', port: 22, name: 'sshd', pid: 903, queue: 128 }] : []),
  ...Object.values(host.daemons).filter(({ active, port }) => active && port).map(({ bind, port, name, pid, body }) => ({ bind, port, name, pid, body, queue: 511 })),
  ...tunnels(S).filter(({ client }) => client === host.name).map(({ port }) => ({ bind: '127.0.0.1', port, name: 'ssh', pid: 4100, queue: 128 })),
];
/** Pravidlo firewallu: `port` je text, třeba „80“ nebo „80,8080“, `from` odkud, `to` na kterou adresu stroje a `dev` kterou kartou. Null znamená, že na tom nezáleží. */
export const ruleOf = (port, more = {}) => ({ action: 'allow', port: port && String(port), proto: null, from: null, to: null, dev: null, name: null, v6: false, ...more });
const within = (ip, net) => !net || inNet(ip, parseNet(net).ip, parseNet(net).len);
/** Pravidla, která sedí na nové spojení TCP z adresy `src` na adresu `ip`. Platí první z nich, a když nesedí žádné, spojení se zahodí. */
export const rulesFor = (host, src, ip, port) => host.fire.rules.filter((one) => !one.v6 && one.proto !== 'udp' && (!one.port || one.port.split(',').includes(String(port))) && within(src, one.from) && within(ip, one.to) && [null, cardWith(host, ip)].includes(one.dev));
/** Sítě, ze kterých na veřejnou adresu nikdo z internetu nevolá. */
const CLOSED = ['0.0.0.0/8', '10.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/3'];
/** Po jedné veřejné adrese z každého úseku, který pravidla můžou posoudit jinak. Co platí pro ně, platí pro celý internet. */
export function strangers({ fire: { rules } }) {
  const edges = [...CLOSED, ...rules.flatMap(({ from }) => from ?? [])].map(parseNet).flatMap(({ ip, len }) => [num(ip), num(ip) + size(len)]);
  return [...new Set(edges)].map(text).filter((ip) => !CLOSED.some((net) => within(ip, net)));
}
const judge = (host, ...call) => (host.fire.on ? rulesFor(host, ...call)[0]?.action ?? 'deny' : 'allow');

/** Jak dopadne spojení TCP: cesta a k ní `state`: open, refused, timeout, noroute nebo unreachable. Svět se přitom nemění. S `as` se firewall ptá, jako by volal někdo jiný ze stejného místa. */
export function dial(S, from, ip, port, as = null) {
  const path = trip(S, from, ip);
  if (path.fail) return { ...path, state: { network: 'unreachable', host: 'noroute', silence: 'timeout' }[path.fail] };
  const { at, local, seen } = path;
  if (!at.net) return { ...path, state: at.web?.[port] ? 'open' : 'refused', body: at.web?.[port] };
  const verdict = local ? 'allow' : judge(at, as ?? seen, ip, port);
  const socket = listeners(S, at).find((one) => one.port === port && ['0.0.0.0', ip].includes(one.bind));
  const state = verdict === 'deny' ? 'timeout' : verdict === 'reject' || !socket ? 'refused' : 'open';
  return { ...path, state, socket, ...(state === 'open' ? { body: socket.body?.replace('{ip}', seen) } : {}) };
}
export const opens = (S, from, ip, port, as) => dial(S, S.hosts[from], ip, port, as).state === 'open';
/** Adresa jména nebo čísla: čísla rovnou, jména jen z /etc/hosts. DNS tyhle lekce nemají. */
export const addressIn = (host, name) => (isIp(name) ? name : name === 'localhost' ? '127.0.0.1' : hostsRows(host, name.toLowerCase()).find(({ ip }) => isIp(ip))?.ip ?? null);

export const nextPort = (S) => 32768 + ((S.lan.n += 1) * 7919) % 28000;
/** Všechna spojení ssh, která drží některé z oken. */
export const sessions = (S) => windowsOf(S).flatMap(({ shell }) => shell.slice(1).map((frame, at) => ({ ...frame.wire, client: shell[at].host, server: frame.host })));
const alive = (S, client, { wire }) => !wire || (owns(S.hosts[client], wire.src) && !trip(S, S.hosts[client], wire.to).fail);
/** Přihlášení z tohohle řádku, která nedrží žádné okno: `ssh stroj příkaz` nebo právě ukončená. */
export const passing = (S) => { const live = new Set(sessions(S).map(({ src, port }) => `${src}:${port}`)); return S.lan.open.filter(({ src, port }) => !live.has(`${src}:${port}`)); };
/** Po řádku je uklidí. Zavírá je ten, kdo se přihlásil, a tomu po nich ještě minutu zbyde TIME-WAIT. */
export function signOff(S) {
  const over = passing(S);
  S.lan.open = S.lan.open.filter((one) => !over.includes(one));
  S.lan.past = [...S.lan.past, ...over.filter(({ client, to }) => !trip(S, S.hosts[client], to).fail).map(({ client, src, port, to }) => ({ host: client, local: `${src}:${port}`, peer: `${to}:22`, until: S.clock + 60 }))].slice(-30);
}
/** Zavře přihlášení, kterým změna sítě vzala cestu. */
export function hangUp(S) {
  for (const one of windowsOf(S)) {
    const at = one.shell.findIndex((frame, i) => i > 0 && !alive(S, one.shell[i - 1].host, frame));
    if (at < 0) continue;
    one.shell.splice(at);
    if (one.mode?.type === 'hold') one.mode = null;
    one.term.push({ k: 'err', s: 'client_loop: send disconnect: Broken pipe\nsimulátor: změna sítě vzala cestu i tomuhle přihlášení. Doopravdy by okno jen zamrzlo a tahle chyba by přišla třeba až za čtvrt hodiny\n' });
  }
}

// ---------------------------------------------------------------- programy

const note = (S, host, unit, line) => { const { name, pid } = host.daemons[unit]; host.journal = [...host.journal, { unit: `${unit}.service`, t: S.clock, from: `${name}[${pid}]`, text: line }].slice(-200); };
/** Tunel z ssh se ptá na `host.web`, takže tam musí být totéž co v běžících programech. */
const publish = (host) => { host.web = Object.values(host.daemons).filter(({ active, port }) => active && port).map(({ bind, port, name, body }) => ({ bind, port, name, body: body.replace('{ip}', '127.0.0.1') })); };

/** Soubor s nastavením programu. */
export const confText = (unit, about, set) => `# ${about}. Změna platí až po restartu: sudo systemctl restart ${unit}\n${Object.entries(set).map(([key, value]) => `${key} = ${value}\n`).join('')}`;
/** Program jako služba. `conf` je soubor s nastavením, `calls` říká, že se sám připojuje jinam místo toho, aby poslouchal. */
export function addDaemon(S, host, unit, { name = unit, about, body = '', conf = null, set = {}, calls = false, stuck = [], run = true }) {
  if (conf) host.fs['/etc/krypta'] ??= vfs.dir();
  if (conf) host.fs[conf] = vfs.file(confText(unit, about, set));
  host.daemons[unit] = { name, about, body, conf, calls, active: false, failed: false, pid: 1100 + 37 * Object.keys(host.daemons).length, bind: '0.0.0.0', port: null, target: null, stuck: [], ...(conf ? {} : set) };
  if (run) startDaemon(S, host, unit);
  host.daemons[unit].stuck = stuck;
}
/** Přečte nastavení: { bind, port } nebo { target }, nebo { error }. */
function settings(host, { conf, calls }) {
  const given = {};
  if (!vfs.readable(host.fs, conf, 'nobody') || vfs.textAt(host.fs, conf) === undefined) return { error: `${conf} nejde přečíst` };
  for (const [at, raw] of vfs.textAt(host.fs, conf).split('\n').entries()) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [, key, value] = /^(\w+)\s*=\s*(\S+)$/.exec(line) ?? [];
    if (!(calls ? ['cil'] : ['bind', 'port']).includes(key)) return { error: `${conf}:${at + 1}: tomuhle řádku nerozumím: ${line}` };
    given[key] = value;
  }
  const [ip, port, more] = calls ? (given.cil ?? '').split(':') : [given.bind, given.port];
  if (more !== undefined || !isIp(ip ?? '') || !/^[1-9]\d{0,4}$/.test(port ?? '') || Number(port) > 65535) return { error: `${conf}: ${calls ? 'cil musí být adresa:port' : 'bind musí být adresa a port číslo od 1 do 65535'}` };
  return calls ? { target: { ip, port: Number(port) } } : { bind: ip, port: Number(port) };
}
/** Jak by program dopadl, kdyby se spustil teď: nastavení, se kterým poběží, nebo { error }. Rady se ptají sem, zápis v logu může být starý. */
export function plan(S, host, unit) {
  const one = host.daemons[unit];
  const wish = one.conf ? settings(host, one) : { bind: one.bind, port: one.port };
  if (wish.error || !wish.port) return wish;
  const taken = listeners(S, host).some(({ bind, port, pid }) => pid !== one.pid && port === wish.port && (bind === wish.bind || [bind, wish.bind].includes('0.0.0.0')));
  if (taken) return { error: `bind ${wish.bind}:${wish.port}: Address already in use` };
  return wish.bind !== '0.0.0.0' && !owns(host, wish.bind) ? { error: `bind ${wish.bind}:${wish.port}: Cannot assign requested address` } : wish;
}
/** Spustí program podle toho, co má v nastavení. Vrací důvod, proč to nejde, nebo null. */
export function startDaemon(S, host, unit) {
  const one = host.daemons[unit];
  Object.assign(one, { active: false, stuck: [], pid: one.pid + 211 }); // nový proces o starých spojeních neví
  const { error = null, ...wish } = plan(S, host, unit);
  one.failed = Boolean(error);
  if (!error) Object.assign(one, wish, { active: true });
  delete S.facts[`ss:${host.name}`]; // starý výpis portů už neplatí, hráč se musí podívat znovu
  publish(host);
  note(S, host, unit, error ?? (one.calls ? `hlídám ${one.target.ip}:${one.target.port}` : `poslouchám na ${one.bind}:${one.port}`));
  return error;
}
export function stopDaemon(S, host, unit) {
  Object.assign(host.daemons[unit], { active: false, failed: false, stuck: [] });
  publish(host);
  note(S, host, unit, 'končím');
}
/** Programy, které se samy někam připojují, i s tím, jak to dopadne. */
export const callers = (S) => Object.values(S.hosts).flatMap((host) => Object.values(host.daemons).filter(({ active, calls }) => active && calls).map((one) => ({ ...one, host, ...dial(S, host, one.target.ip, one.target.port) })));

// ---------------------------------------------------------------- uložený kurz

const ip = (value) => typeof value === 'string' && isIp(value);
const net = (value) => typeof value === 'string' && Boolean(parseNet(value));
const WIRE = { src: ip, seen: ip, to: ip, port: 'number', name: optional('string') }; // bez jména se bere adresa stroje, starší uložení ho nemá
const HOST = {
  net: {
    cards: [{ name: 'string', lan: (value) => Object.hasOwn(NEAR, value), mac: 'string', addrs: [{ ip, len: 'number' }] }], seen: each({ dev: 'string', mac: nullable('string'), t: 'number' }),
    routes: [{ to: (value) => value === 'default' || net(value), via: optional(ip), dev: 'string' }],
  },
  fire: { on: 'boolean', rules: [{ action: 'string', port: nullable('string'), proto: nullable('string'), v6: 'boolean', from: nullable(net), to: nullable(net), dev: nullable('string') }] },
  daemons: each({ name: 'string', about: 'string', body: 'string', conf: nullable('string'), calls: 'boolean', active: 'boolean', failed: 'boolean', pid: 'number', bind: ip, port: nullable('number'), target: nullable({ ip, port: 'number' }), stuck: ['string'] }),
};
/** Je v uloženém světě celá síť? */
export const whole = (S, model) => fits({ n: 'number', past: [{ host: 'string', local: 'string', peer: 'string', until: 'number' }], open: [{ ...WIRE, client: 'string', server: 'string' }], typed: { step: 'string', rows: ['string'] } }, S.lan)
  && Object.entries(model.hosts).every(([name, { net, daemons }]) => fits(HOST, S.hosts[name]) && Object.keys(daemons).every((unit) => S.hosts[name].daemons[unit]) && Object.values(S.hosts[name].daemons).every((one) => !one.active || (one.calls ? one.target : one.port)) && net.cards.map((one) => one.name).join() === S.hosts[name].net.cards.map((one) => one.name).join() && S.hosts[name].net.routes.every(({ dev }) => cardOf(S.hosts[name], dev)))
  && windowsOf(S).every(({ shell }) => shell.slice(1).every(({ wire }) => fits(WIRE, wire)));
