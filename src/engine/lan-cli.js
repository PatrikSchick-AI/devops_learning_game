// Příkazy kurzů Sítě a TCP/IP nad sítí z lan.js: ip, ping, tracepath, curl, nc, ss, tcpdump, ufw a systemctl pro programy na portech.
// Výpisy odpovídají Ubuntu 24.04 (iproute2 6.1, iputils 20240117, curl 8.5, tcpdump 4.99.4, ufw 0.36.2), porovnává je test/lan.test.mjs.
import * as net from './net.js';
import { clockText, noteSeen, stamp } from './world.js';
import { tunnels, windowsOf } from './openssh.js';
import { GATE, addressIn, callers, cardOf, cardWith, dial, hangUp, inNet, listeners, lookup, networkOf, nextPort, parseNet, passing, routesOf, ruleOf, sessions, signOff, sourceOf, startDaemon, stopDaemon, trip, whole as wholeLan } from './lan.js';
import { fits, nullable } from './course-save.js';

const fail = (ctx, text, code = 1) => { ctx.err(`${text}\n`); return code; };
const unable = (ctx, tool, what) => fail(ctx, `simulátor: ${tool} tu neumí ${what}, nic se nezměnilo`);
/** Vypíše text a zapamatuje si, že ho hráč viděl. */
const show = (ctx, key, text) => { ctx.out(text); noteSeen(ctx.S, `${key}:${ctx.host}`, text); return 0; };
const PORTS = { 22: 'ssh', 53: 'domain', 80: 'http', 443: 'https', 5432: 'postgresql', 8080: 'http-alt', 8081: 'tproxy' };
const portName = (port) => PORTS[port] ?? String(port);
/** Port napsaný číslem nebo jménem služby. Co číslo není, vrátí tak, jak to je. */
const portOf = (word) => Object.keys(PORTS).find((port) => PORTS[port] === word) ?? word;
/** Volby `flags` bez hodnoty a `valued` s hodnotou: { flags, values, words }, nebo { strange }. */
function read(args, flags, valued = '') {
  const got = { flags: new Set(), values: {}, words: [] };
  for (let i = 0; i < args.length; i += 1) {
    if (!/^-./.test(args[i])) { got.words.push(args[i]); continue; }
    for (let j = 1; j < args[i].length; j += 1) {
      const letter = args[i][j];
      if (valued.includes(letter)) { got.values[letter] = args[i].slice(j + 1) || args[(i += 1)] || ''; break; }
      if (!flags.includes(letter)) return { strange: args[i].startsWith('--') ? args[i] : `-${letter}` };
      got.flags.add(letter);
    }
  }
  return got;
}
/** Kdo s kým mluvil, zůstane v tabulce sousedů. */
const meet = (S, host, { next, dev, mac }) => { if (next) host.net.seen[next] = { dev, mac: mac ?? null, t: S.clock }; };

// ---------------------------------------------------------------- ip

const local = (mac) => { const b = mac.split(':'); return `fe80::${[(parseInt(b[0], 16) ^ 2).toString(16).padStart(2, '0') + b[1], `${b[2]}ff`, `fe${b[3]}`, b[4] + b[5]].map((part) => part.replace(/^0+(?=.)/, '')).join(':')}`; };
const LO = { name: 'lo', mac: '00:00:00:00:00:00', addrs: [{ ip: '127.0.0.1', len: 8 }] };
const broadcast = ({ ip, len }) => { const bits = 2 ** (32 - len); return networkOf(ip, len).split('.').map((part, at) => Number(part) + (Math.floor((bits - 1) / 2 ** (24 - 8 * at)) % 256)).join('.'); };
function cardText(one, at, { four, link }) {
  const lo = one === LO;
  const forever = '       valid_lft forever preferred_lft forever\n';
  return `${at + 1}: ${one.name}: <${lo ? 'LOOPBACK' : 'BROADCAST,MULTICAST'},UP,LOWER_UP> mtu ${lo ? 65536 : 1500} qdisc ${lo ? 'noqueue' : 'fq_codel'} state ${lo ? 'UNKNOWN' : 'UP'} ${link ? 'mode DEFAULT ' : ''}group default qlen 1000\n${
    four ? '' : `    link/${lo ? 'loopback' : 'ether'} ${one.mac} brd ${lo ? one.mac : 'ff:ff:ff:ff:ff:ff'}\n`}${link ? '' : one.addrs.map((addr, n) => `    inet ${addr.ip}/${addr.len} ${lo ? 'scope host lo' : `${addr.set || addr.len > 30 ? '' : `brd ${broadcast(addr)} `}scope global ${one.addrs.slice(0, n).some(({ ip, len }) => len === addr.len && len < 32 && inNet(ip, addr.ip, len)) ? 'secondary ' : ''}${one.name}`}\n${forever}`).join('')}${
    link || four ? '' : `    inet6 ${lo ? '::1/128 scope host' : `${local(one.mac)}/64 scope link`} \n${forever}`}`;
}
const routeText = ({ to, via, dev, proto, src }) => `${to.replace(/\/32$/, '')} ${via ? `via ${via} ` : ''}dev ${dev} ${proto ? `proto ${proto} ` : ''}${via ? '' : `scope link ${src ? `src ${src} ` : ''}`}\n`;
const DENIED = 'RTNETLINK answers: Operation not permitted';
/** `ip` bere i zkrácenou adresu: 10.0.50/24 je 10.0.50.0/24. */
const net4 = (word) => { const [ip, ...len] = word.split('/'); return parseNet([/^\d+(\.\d+){0,2}$/.test(ip) ? `${ip}${'.0'.repeat(4 - ip.split('.').length)}` : ip, ...len].join('/')); };
const badPrefix = (word) => `Error: any valid prefix is expected rather than "${word}".`;

function ipAddr(ctx, verb, words, how) {
  const { cards, routes } = ctx.H.net;
  if (!'show'.startsWith(verb) && !['list', 'lst'].includes(verb)) {
    if (!['add', 'del', 'delete'].includes(verb)) return ['replace', 'change', 'flush'].includes(verb) ? unable(ctx, 'ip addr', verb) : fail(ctx, `Command "${verb}" is unknown, try "ip address help".`, 255);
    const [word = '', dev, name, ...more] = words[0] === 'dev' ? [words[2], 'dev', words[1], ...words.slice(3)] : words;
    const given = net4(word);
    if (!given) return fail(ctx, badPrefix(word));
    if (dev !== 'dev' || !name) return fail(ctx, 'Not enough information: "dev" argument is required.');
    if (more.length) return unable(ctx, 'ip addr', `„${more.join(' ')}“`);
    const card = cards.find((one) => one.name === name);
    if (!card) return fail(ctx, name === 'lo' ? 'simulátor: adresy smyčky lo nech být' : `Cannot find device "${name}"`);
    if (ctx.user !== 'root') return fail(ctx, DENIED, 2);
    const at = card.addrs.findIndex(({ ip, len }) => ip === given.ip && (len === given.len || (verb !== 'add' && !word.includes('/'))));
    if (verb === 'add') {
      if (at >= 0) return fail(ctx, 'Error: ipv4: Address already assigned.', 2);
      card.addrs.push({ ...given, set: true });
      delete ctx.S.facts[`addr:${ctx.host}`]; // starý výpis adres už neplatí
      return 0;
    }
    if (at >= 0 && !word.includes('/')) ctx.err(`Warning: Executing wildcard deletion to stay compatible with old scripts.\n         Explicitly specify the prefix length (${word}/32) to avoid this warning.\n         This special behaviour is likely to disappear in further releases,\n         fix your scripts!\n`);
    if (at < 0) return fail(ctx, 'Error: ipv4: Address not found.', 2);
    card.addrs.splice(at, 1);
    delete ctx.S.facts[`addr:${ctx.host}`];
    if (!card.addrs.length) ctx.H.net.routes = routes.filter((one) => one.dev !== name); // bez adresy zmizí i trasy přes tu kartu
    return 0;
  }
  const name = words[0] === 'dev' ? words[1] : words[0];
  const all = [LO, ...cards];
  if (name && !all.some((one) => one.name === name)) return fail(ctx, `Device "${name}" does not exist.`);
  return show(ctx, how.link ? 'link' : 'addr', all.map((one, at) => (name && one.name !== name ? '' : !how.brief ? cardText(one, at, how)
    : `${one.name.padEnd(16)} ${(one === LO ? 'UNKNOWN' : 'UP').padEnd(14)} ${how.link ? `${one.mac} <${one === LO ? 'LOOPBACK' : 'BROADCAST,MULTICAST'},UP,LOWER_UP>` : [...one.addrs.map(({ ip, len }) => `${ip}/${len}`), ...(how.four ? [] : [one === LO ? '::1/128' : `${local(one.mac)}/64`])].join(' ')} \n`)).join(''));
}

function ipRoute(ctx, verb, words) {
  const { S, H: host } = ctx;
  if ('show'.startsWith(verb) || ['list', 'lst'].includes(verb)) {
    if (words.length && words[0] !== 'default') return unable(ctx, 'ip route show', 'výběr, vypiš celou tabulku');
    return show(ctx, 'route', routesOf(host).filter(({ to }) => !words.length || to === 'default').map(routeText).join(''));
  }
  if (verb === 'get') {
    const { ip, len } = net4(words[0] ?? '') ?? {};
    if (len !== 32) return fail(ctx, badPrefix(words[0] ?? ''));
    if (words.length > 1) return unable(ctx, 'ip route get', `„${words.slice(1).join(' ')}“`);
    const uid = ctx.user === 'root' ? 0 : 1000;
    const { local: own } = trip(S, host, ip);
    const route = own ? null : lookup(host, ip);
    if (!own && !route) return fail(ctx, 'RTNETLINK answers: Network is unreachable', 2);
    return show(ctx, `get:${ip}`, own ? `local ${ip} dev lo src ${ip} uid ${uid} \n    cache <local> \n` : `${ip} ${route.via && !trip(S, host, route.via).local ? `via ${route.via} ` : ''}dev ${route.dev} src ${sourceOf(host, route, ip)} uid ${uid} \n    cache \n`);
  }
  if (!['add', 'del', 'delete', 'replace'].includes(verb)) return ['change', 'append', 'flush', 'save', 'restore'].includes(verb) ? unable(ctx, 'ip route', verb) : fail(ctx, `Command "${verb}" is unknown, try "ip route help".`, 255);
  const [word = '', ...rest] = words[0] === 'to' ? words.slice(1) : words;
  const asked = word === 'default' ? { ip: '0.0.0.0', len: 0 } : net4(word);
  if (!asked) return fail(ctx, badPrefix(word));
  const given = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (['metric', 'proto', 'src', 'scope', 'onlink', 'table'].includes(rest[i])) return unable(ctx, 'ip route', rest[i]);
    if (!['via', 'dev'].includes(rest[i])) return fail(ctx, `Error: either "to" is duplicate, or "${rest[i]}" is a garbage.`, 255);
    given[rest[i]] = rest[i + 1] ?? '';
  }
  if (given.via !== undefined && !net.isIPv4(given.via)) return fail(ctx, `Error: inet address is expected rather than "${given.via}".`);
  if (given.dev !== undefined && !cardOf(host, given.dev)) return fail(ctx, `Cannot find device "${given.dev}"`);
  if (ctx.user !== 'root') return fail(ctx, DENIED, 2);
  if (word !== 'default' && networkOf(asked.ip, asked.len) !== asked.ip) return fail(ctx, 'Error: Invalid prefix for given prefix length.', 2);
  const to = asked.len ? `${asked.ip}/${asked.len}` : 'default';
  const { routes } = host.net;
  const near = routesOf(host).find((one) => one.link && one.to === to);
  if (verb.startsWith('del')) {
    const at = routes.findIndex((one) => one.to === to && (!given.via || one.via === given.via) && (!given.dev || one.dev === given.dev));
    if (at < 0) return near ? unable(ctx, 'ip route del', 'smazat síť, která patří přímo ke kartě. Zmizí s adresou') : fail(ctx, 'RTNETLINK answers: No such process', 2);
    routes.splice(at, 1);
    return 0;
  }
  if (!given.via && !given.dev) return fail(ctx, 'RTNETLINK answers: No such device', 2);
  const gate = given.via && routesOf(host).find((one) => one.link && (!given.dev || one.dev === given.dev) && networkOf(given.via, Number(one.to.split('/')[1])) === one.to.split('/')[0]);
  if (given.via && !gate) return fail(ctx, 'Error: Nexthop has invalid gateway.', 2);
  const at = routes.findIndex((one) => one.to === to);
  if (verb === 'add' && (at >= 0 || near)) return fail(ctx, 'RTNETLINK answers: File exists', 2);
  routes.splice(at < 0 ? routes.length : at, at < 0 ? 0 : 1, { to, ...(given.via ? { via: given.via } : {}), dev: given.dev ?? gate.dev });
  return 0;
}

function ipNeigh(ctx, verb, words) {
  if (!'show'.startsWith(verb)) return unable(ctx, 'ip neigh', verb);
  if (words.length) return unable(ctx, 'ip neigh show', 'výběr, vypiš celou tabulku');
  return show(ctx, 'neigh', Object.entries(ctx.H.net.seen).map(([ip, { dev, mac, t }]) => `${ip} dev ${dev} ${mac ? `lladdr ${mac} ${ctx.S.clock - t < 30 ? 'REACHABLE' : 'STALE'}` : 'FAILED'} \n`).join(''));
}

function ip(ctx, args) {
  const words = [...args];
  const how = { brief: false, four: false };
  while (words[0]?.startsWith('-')) {
    const flag = words.shift().replace(/^--/, '-');
    if (['-br', '-brief'].includes(flag)) how.brief = true;
    else if (flag === '-4') how.four = true;
    else if (!['-c', '-color'].includes(flag)) return unable(ctx, 'ip', `volbu ${flag}`);
  }
  const [object, verb = 'show', ...rest] = words;
  if (!object) return fail(ctx, 'Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\nTady jde ip addr, ip link, ip route a ip neigh.', 255);
  const kind = ['address', 'route', 'link', 'neighbour'].find((name) => name.startsWith(object)) ?? (['neighbor', 'neigh'].includes(object) ? 'neighbour' : null);
  if (!kind) return ['rule', 'netns', 'tunnel', 'maddress', 'monitor'].includes(object) ? unable(ctx, 'ip', object) : fail(ctx, `Object "${object}" is unknown, try "ip help".`);
  if (kind === 'address') return ipAddr(ctx, verb, rest, how);
  if (kind === 'link') return 'show'.startsWith(verb) ? ipAddr(ctx, 'show', rest, { ...how, link: true }) : unable(ctx, 'ip link', verb);
  return (kind === 'route' ? ipRoute : ipNeigh)(ctx, verb, rest);
}

// ---------------------------------------------------------------- ping a tracepath

/** Doba tam a zpátky v milisekundách. Blízko zlomek, do serverovny kolem dvanácti. */
const lag = (S, { hops = [] }, at) => (hops.length > 1 && hops[0] === GATE.home ? 12.05 : 0.31 + hops.length * 0.02) + ((S.lan.n * 31 + at * 17) % 40) / 1000;
/** Na co se hráč ptá: adresa, nebo null a chyba, jakou píše `tool`. */
function target(ctx, tool, words, usage) {
  if (words.length !== 1) return fail(ctx, words.length ? `simulátor: ${tool} tu bere jednu adresu, ne ${words.length}` : usage, 2) && null;
  return addressIn(ctx.H, words[0]) ?? (fail(ctx, `${tool}: ${words[0]}: Name or service not known`, 2) && null);
}

function ping(ctx, args) {
  const { S, H: host } = ctx;
  const { values, words, strange } = read(args, 'n4', 'cW');
  if (strange) return unable(ctx, 'ping', `volbu ${strange}`);
  if (values.c !== undefined && !/^[1-9]\d*$/.test(values.c)) return fail(ctx, `ping: invalid argument: '${values.c}'${/^-?\d+$/.test(values.c) ? ': out of range: 1 <= value <= 9223372036854775807' : ''}`);
  if (/^-\d/.test(values.W ?? '')) return fail(ctx, `ping: bad linger time: ${values.W}`, 2);
  if (values.W !== undefined && !/^\d*\.?\d+$/.test(values.W)) ctx.err(`ping: option argument contains garbage: ${values.W}\nping: this will become fatal error in the future\n`);
  const ip = target(ctx, 'ping', words, 'ping: usage error: Destination address required');
  if (!ip) return 2;
  const count = Number(values.c ?? 4);
  if (count > 20) return fail(ctx, 'simulátor: ping tu pošle nejvýš 20 dotazů, takže se neposlal žádný. Dej za -c menší číslo');
  const path = trip(S, host, ip);
  if (path.fail === 'network') return fail(ctx, 'ping: connect: Network is unreachable', 2);
  if (host.net.cards.some(({ addrs }) => addrs.some((own) => own.len < 31 && broadcast(own) === ip))) return fail(ctx, 'ping: Do you want to ping broadcast? Then -b. If not, check your local firewall rules', 2);
  S.lan.n += 1;
  meet(S, host, path);
  const good = !path.fail && (path.local || path.at.net || path.at.ping);
  if (path.at || path.local) record(S, host, path, { ip, icmp: good, count });
  const times = Array.from({ length: count }, (_, at) => (path.local ? 0.03 + at / 1000 : lag(S, path, at)));
  const short = (ms) => (ms < 1 ? ms.toFixed(3) : ms < 10 ? ms.toFixed(2) : ms.toFixed(1));
  const rows = good ? times.map((ms, at) => `64 bytes from ${ip}: icmp_seq=${at + 1} ttl=${65 - path.hops.length} time=${short(ms)} ms\n`)
    : path.fail === 'host' && !path.self ? times.map((_, at) => `From ${path.src} icmp_seq=${at + 1} Destination Host Unreachable\n`) : [];
  const spent = (count - 1) * (good || path.fail === 'host' ? 1001 : 1024) + (count > 1 ? 2 : 0);
  const mean = times.reduce((sum, ms) => sum + ms, 0) / count;
  const spread = Math.sqrt(times.reduce((sum, ms) => sum + (ms - mean) ** 2, 0) / count);
  show(ctx, `ping:${ip}`, `PING ${words[0]} (${ip}) 56(84) bytes of data.\n${rows.join('')}\n--- ${words[0]} ping statistics ---\n${count} packets transmitted, ${good ? count : 0} received, ${path.fail === 'host' && !path.self ? `+${count} errors, ` : ''}${good ? 0 : 100}% packet loss, time ${spent}ms\n${
    good ? `rtt min/avg/max/mdev = ${[Math.min(...times), mean, Math.max(...times), spread].map((ms) => ms.toFixed(3)).join('/')} ms\n` : path.fail === 'host' ? `pipe ${Math.min(count, 4)}\n` : '\n'}`);
  if (values.c === undefined) ctx.err('Poznámka simulátoru: skutečný ping běží, dokud ho nezastaví Ctrl+C. Tady přestal sám po čtyřech, počet se říká volbou -c\n');
  return good ? 0 : 1;
}

function tracepath(ctx, args) {
  const { S, H: host } = ctx;
  const { flags, values, words, strange } = read(args, 'n4', 'm');
  if (strange) return unable(ctx, 'tracepath', `volbu ${strange}`);
  if (!flags.has('n')) return fail(ctx, 'simulátor: tracepath tu běží jen s -n. Bez něj hledá ke každé adrese jméno a stroje v téhle síti žádná nemají');
  const limit = Number(values.m ?? 30);
  if (!/^\d+$/.test(values.m ?? '30') || limit > 255) return fail(ctx, `tracepath: invalid argument: '${values.m}'`);
  const ip = target(ctx, 'tracepath', words, 'Usage\n  tracepath [options] <destination>', 1);
  if (!ip) return 1;
  const path = trip(S, host, ip);
  if (path.fail === 'network') return show(ctx, `trace:${ip}`, ' 1:  send failed\n     Resume: pmtu 65535 \n') || 1;
  meet(S, host, path);
  const line = (n, one, ms, more = '') => `${String(n).padStart(2)}:  ${one.padEnd(51)}${ms.toFixed(3).padStart(8)}ms ${more}\n`;
  if (!limit) return show(ctx, `trace:${ip}`, '     Too many hops: pmtu 65535\n     Resume: pmtu 65535 \n');
  let text = path.local ? '' : ' 1?: [LOCALHOST]                      pmtu 1500\n';
  if (path.fail === 'host') return show(ctx, `trace:${ip}`, `${text}${line(1, path.src, 3059.042, '!H')}     Resume: pmtu 1500 \n`);
  // Cíl odpovídá na zkušební UDP. Firewall ho zahodí, takže poslední skok mlčí, i když stroj běží.
  const deaf = Boolean(path.fail || (!path.local && path.at.fire?.on));
  const heard = path.hops.slice(0, deaf && !path.fail ? -1 : undefined).slice(0, limit);
  const far = heard.length === path.hops.length && !deaf;
  heard.forEach((hop, at) => {
    const last = far && at === path.hops.length - 1;
    const ms = at ? lag(S, path, at) : 0.04;
    if (!at && !path.local) text += line(1, hop, ms + 0.02, last ? 'reached' : '');
    text += line(at + 1, hop, ms, last ? 'reached' : '');
  });
  for (let n = heard.length + 1; !far && n <= limit; n += 1) text += `${String(n).padStart(2)}:  no reply\n`;
  text += far ? `     Resume: pmtu ${path.local ? 65535 : 1500} hops ${heard.length} back ${heard.length} \n` : `     Too many hops: pmtu 1500\n     Resume: pmtu 1500 \n`;
  return show(ctx, `trace:${ip}`, text);
}

// ---------------------------------------------------------------- tcpdump

const DUMP = (mode) => fits({ dev: 'string', count: nullable('number'), got: 'number', all: 'number', names: 'boolean', filter: { proto: nullable('string'), host: [['string']], port: [['string']] } }, mode.capture);
const captures = (S) => windowsOf(S).filter(({ mode }) => mode?.capture).map((one) => ({ one, capture: one.mode.capture, host: S.hosts[one.shell.at(-1).host] }));
const passes = ({ proto, host, port }, { icmp, a, ap, b, bp }) => (!proto || proto === (icmp ? 'icmp' : 'tcp'))
  && host.every(([side, ip]) => (side !== 'dst' && a === ip) || (side !== 'src' && b === ip)) && port.every(([side, n]) => !icmp && ((side !== 'dst' && ap === Number(n)) || (side !== 'src' && bp === Number(n))));
const closing = ({ got, all }) => `${got} packet${got === 1 ? '' : 's'} captured\n${all} packet${all === 1 ? '' : 's'} received by filter\n0 packets dropped by kernel\n`;

/** Pakety jednoho spojení tak, jak jdou drátem: { from: 'C' nebo 'S', text, wait }. `talk` je [otázka, odpověď] a u každé její délka a začátek. */
function packets(S, { icmp, count = 1, state, talk }) {
  const n = S.lan.n;
  if (icmp !== undefined) return Array.from({ length: count }, (_, at) => [{ from: 'C', wait: at, text: `ICMP echo request, id ${1000 + n}, seq ${at + 1}, length 64` }, ...(icmp ? [{ from: 'S', text: `ICMP echo reply, id ${1000 + n}, seq ${at + 1}, length 64` }] : [])]).flat();
  const [x, y, ta, tb] = [1285252860, 3705260347, 131684802, 458750578].map((base) => (base + n * 7654321) % 4294967295);
  const syn = `Flags [S], seq ${x}, win 64240, options [mss 1460,sackOK,TS val ${ta} ecr 0,nop,wscale 10], length 0`;
  if (state === 'timeout') return Array.from({ length: count }, (_, at) => ({ from: 'C', wait: at * 1.024, text: syn.replace(String(ta), String(ta + at * 1024)) }));
  if (state === 'refused') return [{ from: 'C', text: syn }, { from: 'S', text: `Flags [R.], seq 0, ack ${x + 1}, win 0, length 0` }];
  const row = (from, flags, win, length = 0, more = '') => ({ from, text: `Flags [${flags}], ${more}win ${win}, options [nop,nop,TS val ${from === 'C' ? ta + 12 : tb + 12} ecr ${from === 'C' ? tb : ta + 12}], length ${length}` });
  const open = [{ from: 'C', text: syn }, { from: 'S', text: `Flags [S.], seq ${y}, ack ${x + 1}, win 65160, options [mss 1460,sackOK,TS val ${tb} ecr ${ta},nop,wscale 10], length 0` }, row('C', '.', 63, 0, 'ack 1, ')];
  if (!talk) return open;
  let [c, s] = [1, 1];
  for (const [length, text] of talk) {
    const asks = c === 1;
    const [mine, his] = asks ? [c, s] : [s, c];
    open.push(row(asks ? 'C' : 'S', 'P.', asks ? 63 : 64, `${length}: ${text}`, `seq ${mine}:${mine + length}, ack ${his}, `), row(asks ? 'S' : 'C', '.', asks ? 64 : 63, 0, `ack ${mine + length}, `));
    if (asks) c += length; else s += length;
  }
  // Kdo nerozumí otázce, zavře první. Na https přitom curl spojení rovnou utne.
  if (talk[0]?.[1] === 'HTTP') return [...open, row('S', 'F.', 64, 0, `seq ${s}, ack ${c}, `), row('C', 'R.', 63, 0, `seq ${c}, ack ${s + 1}, `)];
  if (talk.length === 1) return [...open, row('S', 'F.', 64, 0, `seq ${s}, ack ${c}, `), row('C', 'F.', 63, 0, `seq ${c}, ack ${s + 1}, `), row('S', '.', 64, 0, `ack ${c + 1}, `)];
  return [...open, row('C', 'F.', 63, 0, `seq ${c}, ack ${s}, `), row('S', 'F.', 64, 0, `seq ${s}, ack ${c + 1}, `), row('C', '.', 63, 0, `ack ${s + 1}, `)];
}

/** Ukáže spojení všem tcpdumpům, kolem kterých jde. `from` volá, `path` je výsledek dial() nebo trip(). */
function record(S, from, path, { ip, port, client = nextPort(S), ...what }) {
  for (const { one, capture, host } of captures(S)) {
    const ends = [...(host === from ? [['C', path.dev, path.src]] : []), ...(host === path.at && host !== from ? [['S', cardWith(host, ip), path.seen]] : [])];
    for (const [side, dev, mine] of ends) {
      if (dev !== capture.dev) continue;
      const rtt = lag(S, path, 0) / 1000;
      let t = S.clock + ((S.lan.n * 0.137) % 0.9);
      let before = side;
      for (const { from: sender, text, wait } of packets(S, { icmp: what.icmp, ...what })) {
        t += wait ? Math.min(wait, 1.03) : sender === before || sender === side ? 0.000021 : rtt;
        before = sender;
        const packet = sender === 'C' ? { a: mine, ap: client, b: ip, bp: port } : { a: ip, ap: port, b: mine, bp: client };
        if (!passes(capture.filter, { ...packet, icmp: what.icmp !== undefined })) continue;
        capture.all += 1;
        if (capture.got === capture.count) continue;
        capture.got += 1;
        const end = (addr, n) => (what.icmp !== undefined ? addr : `${addr}.${capture.names ? portName(n) : n}`);
        const line = `${clockText(t, true)}.${String(Math.floor((t % 1) * 1e6)).padStart(6, '0')} IP ${end(packet.a, packet.ap)} > ${end(packet.b, packet.bp)}: ${text}\n`;
        one.term.push({ k: 'out', s: line });
        S.facts[`dump:${host.name}`] = `${S.facts[`dump:${host.name}`] ?? ''}${line}`.slice(-4000);
      }
    }
    if (capture.got !== capture.count) continue;
    one.term.push({ k: 'out', s: closing(capture) });
    one.mode = null;
  }
}

function tcpdump(ctx, args) {
  const { flags, values, words, strange } = read(args, 'n', 'ic');
  if (strange) return unable(ctx, 'tcpdump', `volbu ${strange}`);
  const dev = values.i ?? 'eth0';
  const count = values.c === undefined ? null : parseInt(values.c, 10); // jako doopravdy: „3x“ je tři
  if (values.c !== undefined && !(count > 0)) return fail(ctx, `tcpdump: invalid packet count ${values.c}`);
  const filter = { proto: null, host: [], port: [] };
  for (let i = 0, side = 'any'; i < words.length; i += 1) {
    const word = words[i];
    const next = words[i + 1];
    if (['tcp', 'icmp'].includes(word) && !filter.proto) filter.proto = word;
    else if (['src', 'dst'].includes(word) && next) { side = word; continue; }
    else if (word === 'port' && next) {
      const known = portOf(next);
      if (/^\d+(\.\d+)+$/.test(next)) return fail(ctx, "tcpdump: 'port' modifier applied to ip host");
      if (!/^\d+$/.test(known)) return fail(ctx, `tcpdump: unknown port '${next}'`);
      if (Number(known) > 65535) return fail(ctx, `tcpdump: illegal port number ${known} > 65535`);
      filter.port.push([side, known]);
      i += 1;
    } else if ((word === 'host' && net.isIPv4(next ?? '')) || (side !== 'any' && net.isIPv4(word))) {
      filter.host.push([side, word === 'host' ? next : word]);
      if (word === 'host') i += 1;
    } else if (['udp', 'arp', 'or', 'not', 'net', 'ip', 'ip6', 'portrange', '||', '!'].includes(word)) return unable(ctx, 'tcpdump', `ve filtru „${word}“`);
    else if (!(['and', '&&'].includes(word) && i && next)) return fail(ctx, "tcpdump: can't parse filter expression: syntax error");
    side = 'any';
  }
  if (ctx.user !== 'root') return fail(ctx, `tcpdump: ${dev}: You don't have permission to perform this capture on that device\n(socket: Operation not permitted)`);
  if (dev === 'any') return unable(ctx, 'tcpdump', '-i any, vyber jednu kartu');
  if (dev !== 'lo' && !cardOf(ctx.H, dev)) return fail(ctx, `tcpdump: ${dev}: No such device exists\n(No such device exists)`);
  if (!ctx.tty || ctx.toFile || ctx.background || ctx.scripted) return fail(ctx, 'simulátor: tcpdump pusť přímo z terminálu, bez roury a bez přesměrování');
  if (dev === 'eth0' && ctx.host !== 'notebook' && !filter.port.length && filter.proto !== 'icmp' && !filter.host.length) return fail(ctx, 'simulátor: bez filtru by se na eth0 valilo tvoje vlastní SSH a nic jiného bys neviděl. Přidej port, třeba port 80');
  ctx.err(`tcpdump: verbose output suppressed, use -v[v]... for full protocol decode\nlistening on ${dev}, link-type EN10MB (Ethernet), snapshot length 262144 bytes\n`);
  delete ctx.S.facts[`dump:${ctx.host}`];
  ctx.mode = { type: 'hold', host: ctx.host, forwards: [], capture: { dev, count, got: 0, all: 0, names: !flags.has('n'), filter } };
  return 0;
}

// ---------------------------------------------------------------- curl a nc

/** Zkusí spojení: co z něj vidí obě strany, a co po něm zůstane. `talk` podle výsledku řekne, co si řekly. */
function call(ctx, ip, port, { count = 6, talk = null } = {}) {
  const { S, H: host } = ctx;
  const got = dial(S, host, ip, port);
  const client = nextPort(S);
  meet(S, host, got);
  if (got.at) record(S, host, got, { ip, port, client, count, state: got.state, talk: talk?.(got) });
  // TIME-WAIT zbyde tomu, kdo zavřel první. Po https na obyčejný web nikomu, tam `curl` spojení utnul.
  const said = got.state === 'open' && talk ? talk(got) : null;
  const ends = [{ host: host.name, local: `${got.src}:${client}`, peer: `${ip}:${port}` }, { host: got.at?.name, local: `${ip}:${port}`, peer: `${got.seen}:${client}` }];
  const first = !said || said[0]?.[1] === 'HTTP' ? null : ends[said.length === 1 ? 1 : 0];
  if (first?.host) S.lan.past = [...S.lan.past.filter(({ until }) => until > S.clock), { ...first, until: S.clock + 60 }].slice(-30);
  return got;
}
const curl = (ctx, args) => {
  const at = args.findIndex((arg, i) => /^(--connect-timeout|--max-time|-[a-zA-Z]*m)$/.test(arg) && !/^\d*\.?\d+$/.test(args[i + 1] ?? ''));
  const ports = args.map((word) => /^(?:\w+:\/\/)?\d+(?:\.\d+){3}:([^/]*)/.exec(word)?.[1]);
  if (ports.some((port) => port && !(/^\d+$/.test(port) && Number(port) < 65536))) return fail(ctx, 'curl: (3) URL rejected: Port number was not a decimal number between 0 and 65535', 3);
  if (args.filter((word) => /^(\w+:\/\/)?\d+(\.\d+){3}/.test(word)).length > 1) return unable(ctx, 'curl', 'víc adres najednou');
  if (at < 0) return net.curl(ctx, args.map((word, i) => (ports[i] === '' ? word.replace(/:(?=\/|$)(?!\/\/)/, '') : word)), web(ctx));
  return fail(ctx, `curl: option ${args[at]}: ${args.length === at + 1 ? 'requires parameter' : `expected a ${/^-\d/.test(args[at + 1]) ? 'positive' : 'proper'} numerical parameter`}\ncurl: try 'curl --help' or 'curl --manual' for more information`, 2);
};
/** Spojení pro curl. `ask` je první řádek otázky, null znamená https, a na to web bez šifrování odpoví chybou 400. */
const web = (ctx) => (name, port, { limit, whole, ask }) => {
  const ip = addressIn(ctx.H, name);
  if (!ip) return { error: [6, `Could not resolve host: ${name}`] };
  const wait = Number(limit) > 0 && Number(limit) < 130 ? Number(limit) : null;
  const { state, body, hops, socket } = call(ctx, ip, port, { count: wait ? Math.max(1, Math.floor(wait)) : 9, talk: ({ body: page }) => [ask ? [61 + ask.length, `HTTP: ${ask}`] : [517, 'HTTP'], ...(!page ? [] : ask ? [[128 + page.length, 'HTTP: HTTP/1.1 200 OK']] : [[327, 'HTTP: HTTP/1.1 400 Bad Request']])] });
  if (state === 'open') {
    // Tunel z kurzu SSH: na portu poslouchá ssh a odpovídá druhý konec.
    const one = socket?.name === 'ssh' && tunnels(ctx.S).find((row) => row.client === ctx.host && row.port === port);
    const page = body || (one ? dial(ctx.S, ctx.S.hosts[one.host], '127.0.0.1', one.toPort).body : null);
    return page ? { body: page } : { error: socket?.name === 'sshd' ? [1, 'Received HTTP/0.9 when not allowed'] : [52, 'Empty reply from server'] };
  }
  const after = `Failed to connect to ${name} port ${port} after`;
  const error = state === 'timeout' ? [28, !wait ? `${after} 132705 ms: Couldn't connect to server` : whole ? `Connection timed out after ${wait * 1000 + 2} milliseconds` : `${after} ${wait * 1000 + 2} ms: Timeout was reached`]
    : [7, `${after} ${state === 'noroute' ? 3087 : state === 'unreachable' || hops.length < 3 ? 0 : 12} ms: Couldn't connect to server`];
  noteSeen(ctx.S, `curl:${ctx.host}:${ip}:${port}`, `curl: (${error[0]}) ${error[1]}`);
  return { error };
};
const REASON = { timeout: 'Connection timed out', refused: 'Connection refused', noroute: 'No route to host', unreachable: 'Network is unreachable' };

function nc(ctx, args) {
  const { flags, values, words, strange } = read(args, 'znv4', 'w');
  if (strange) return unable(ctx, 'nc', `volbu ${strange}`);
  if (values.w !== undefined && !/^\d+$/.test(values.w)) return fail(ctx, `nc: timeout ${/^-\d+$/.test(values.w) ? 'too small' : 'invalid'}: ${values.w}`);
  if (words.length !== 2) return fail(ctx, 'usage: nc [-46CDdFhklNnrStUuvZz] [destination] [port]');
  if (!flags.has('z')) return fail(ctx, 'simulátor: nc tu jen zkouší, jestli je port otevřený: nc -zv adresa port');
  if (/^\d+-\d+$/.test(words[1])) return unable(ctx, 'nc', 'rozsah portů');
  const [name, port] = [words[0], /^\+?\d+$/.test(portOf(words[1])) ? Number(portOf(words[1])) : NaN];
  if (!(port > 0 && port < 65536)) return fail(ctx, `nc: port number ${port === 0 ? 'too small' : port ? 'too large' : 'invalid'}: ${words[1]}`);
  const ip = addressIn(ctx.H, name);
  if (!ip) return fail(ctx, `nc: getaddrinfo for host "${name}" port ${port}: Name or service not known`);
  const { state } = call(ctx, ip, port, { count: Math.min(Math.max(1, Number(values.w ?? 6)), 6), talk: () => [] });
  const text = state === 'open' ? `Connection to ${name} ${port} port [tcp/${PORTS[port] ?? '*'}] succeeded!` : `nc: connect to ${name} port ${port} (tcp) ${state === 'timeout' && values.w ? 'timed out: Operation now in progress' : `failed: ${REASON[state]}`}`;
  if (flags.has('v')) { ctx.err(`${text}\n`); noteSeen(ctx.S, `nc:${ctx.host}:${ip}:${port}`, text); }
  return state === 'open' ? 0 : 1;
}

/** Pro ssh: kam adresa vede a co cestou stojí. `wire` si přihlášení nechá, aby šlo poznat, že o cestu přišlo. */
function reach(ctx, name, port) {
  const ip = addressIn(ctx.H, name);
  if (!ip) return { ip: null, host: null };
  const { state, at, src, seen } = call(ctx, ip, port);
  const wire = { src, seen, to: ip, port: nextPort(ctx.S), name };
  if (state === 'open') ctx.S.lan.open.push({ ...wire, client: ctx.host, server: at.name });
  return { ip, host: at?.net ? at : null, fail: REASON[state] ?? null, wire };
}

// ---------------------------------------------------------------- ss

/** Jména stavů bere `ss` malými i velkými, ale jen celá: `LISTEN` ani `ESTAB` nezná. */
const STATES = { listening: 'LISTEN', established: 'ESTAB', 'syn-sent': 'SYN-SENT', 'time-wait': 'TIME-WAIT', 'close-wait': 'CLOSE-WAIT' };
/** Všechna spojení stroje, jak je vidí jádro. */
export function sockets(S, host) {
  const row = (state, local, peer, more = {}) => ({ state, recv: 0, send: 0, local, peer, ...more });
  const root = { owner: 'root' };
  const all = [
    ...listeners(S, host).map(({ bind, port, name, pid, queue = 4096 }) => row('LISTEN', `${bind}:${port}`, '0.0.0.0:*', { send: queue, name, pid, owner: name === 'ssh' ? 'dev' : 'root' })),
    ...sessions(S).flatMap(({ src, seen, to, port, client, server }) => [...(client === host.name ? [row('ESTAB', `${src}:${port}`, `${to}:22`, { name: 'ssh', pid: 4100 + (port % 700), owner: S.hosts[client].user ?? 'dev' })] : []), ...(server === host.name ? [row('ESTAB', `${to}:22`, `${seen}:${port}`, { name: 'sshd', pid: 2200 + (port % 700), ...root })] : [])]),
    ...callers(S).flatMap(({ host: from, at, state, src, seen, target: { ip, port }, socket, name, pid }) => {
      const mine = 40000 + (pid % 9000);
      const kind = state === 'open' ? 'ESTAB' : state === 'timeout' ? 'SYN-SENT' : null;
      return [...(from === host && kind ? [row(kind, `${src}:${mine}`, `${ip}:${port}`, { send: kind === 'ESTAB' ? 0 : 1, name, pid, ...root })] : []), ...(at === host && state === 'open' ? [row('ESTAB', `${ip}:${port}`, `${seen}:${mine}`, { name: socket.name, pid: socket.pid, ...root })] : [])];
    }),
    // Přihlášení jen kvůli jednomu příkazu: ten na druhém stroji ho ještě vidí, na tomhle už skončilo.
    ...passing(S).flatMap(({ src, seen, to, port, client, server }) => (client === host.name ? [row('TIME-WAIT', `${src}:${port}`, `${to}:22`)] : server === host.name ? [row('ESTAB', `${to}:22`, `${seen}:${port}`, { name: 'sshd', pid: 2200 + (port % 700), ...root })] : [])),
    ...S.lan.past.filter((one) => one.host === host.name && one.until > S.clock).map(({ local: mine, peer }) => row('TIME-WAIT', mine, peer)),
    ...Object.values(host.daemons).flatMap(({ stuck, port, name, pid }) => stuck.map((peer) => row('CLOSE-WAIT', `${host.ip}:${port}`, peer, { recv: 1, name, pid, ...root }))),
    ...(host.sshd?.active ? [row('LISTEN', '[::]:22', '[::]:*', { send: 128, name: 'sshd', pid: 903, ...root })] : []),
  ];
  // Každý soket téhož programu má vlastní číslo souboru, první dostane ten, na kterém program poslouchá.
  const last = {};
  const rank = ({ state }) => ['LISTEN', 'CLOSE-WAIT'].indexOf(state) >>> 0;
  for (const one of [...all].sort((a, b) => rank(a) - rank(b))) if (one.pid) one.fd = last[one.pid] = (last[one.pid] ?? 2) + 1;
  return all;
}

function ss(ctx, args) {
  const { flags, words, strange } = read(args, 'tlnapH4');
  if (strange) return unable(ctx, 'ss', `volbu ${strange}`);
  if (!flags.has('t')) return fail(ctx, 'simulátor: ss tu ukazuje jen spojení TCP, přidej -t');
  if (words.length && words[0] !== 'state') return unable(ctx, 'ss', `filtr „${words.join(' ')}“, jen state a jeho jméno`);
  const only = STATES[words[1]?.toLowerCase()];
  if (words.length === 1) return fail(ctx, 'Command line is not complete. Try option "help"', 255);
  if (/^(all|connected|synchronized|bucket|big|syn-recv|fin-wait-[12]|last-ack|closing|closed)$/i.test(words[1])) return unable(ctx, 'ss', `stav ${words[1]}`);
  if (words.length && !only) return fail(ctx, `ss: wrong state name: ${words[1]}`, 255);
  if (words.length > 2) return unable(ctx, 'ss', `za jménem stavu „${words.slice(2).join(' ')}“`);
  const rows = sockets(ctx.S, ctx.H).filter(({ state, local: at }) => (only ? state === only : flags.has('l') ? state === 'LISTEN' : flags.has('a') || state !== 'LISTEN') && !(flags.has('4') && at.startsWith('[')));
  const cut = (end) => { const at = end.lastIndexOf(':'); const port = end.slice(at + 1); return [end.slice(0, at + 1), flags.has('n') || port === '*' ? port : portName(Number(port))]; };
  const table = rows.map((one) => [only ? '' : one.state, String(one.recv), String(one.send), ...cut(one.local), ...cut(one.peer), flags.has('p') && one.name && (ctx.user === 'root' || ctx.user === one.owner) ? `users:(("${one.name}",pid=${one.pid},fd=${one.fd}))` : '']);
  const head = [only ? '' : 'State', 'Recv-Q', 'Send-Q', 'Local Address:', 'Port', 'Peer Address:', 'Port', 'Process'];
  const wide = head.map((word, at) => Math.max(word.length, ...table.map((line) => line[at].length)));
  const print = (line, gap) => `${only ? '' : `${line[0].padEnd(wide[0])} `}${line[1].padEnd(wide[1])} ${line[2].padEnd(wide[2])} ${line[3].padStart(wide[3])}${line[4].padEnd(wide[4])} ${line[5].padStart(wide[5])}${line[6].padEnd(wide[6])}${gap}${line[7]}`.trimEnd();
  return show(ctx, 'ss', `${[...(flags.has('H') ? [] : [print(head, '')]), ...table.map((line) => print(line, ' '))].join('\n')}\n`);
}

// ---------------------------------------------------------------- ufw

const PROFILE = { OpenSSH: '22' };
const same = (a, b) => ['port', 'proto', 'from', 'to', 'dev', 'v6', 'name'].every((key) => a[key] === b[key]);
/** Pravidlo bez portu ukazuje protokol za adresou: „Anywhere/tcp“. */
const bare = (port, proto) => (proto && !port ? `/${proto}` : '');
const ruleTo = ({ port, proto, name, to, from }) => name ?? ([to && `${to}${bare(port, proto)}`, port && `${port}${proto ? `/${proto}` : ''}`].filter(Boolean).join(' ') || `Anywhere${from ? '' : bare(port, proto)}`);
/** Pravidlo tak, jak se zapisuje za `ufw`, a to i za `ufw delete`. */
export const ruleText = (rule) => {
  const { action, port, proto, from, to, dev } = rule;
  if (!from && !to && !dev && port) return `${action} ${ruleTo(rule)}`;
  return [action, dev && `in on ${dev}`, from && `from ${from}`, (to || port || (!from && (proto || !dev))) && `to ${to ?? 'any'}`, port && `port ${port}`, proto && `proto ${proto}`].filter(Boolean).join(' ');
};
const ordered = ({ rules }) => [...rules.filter(({ v6 }) => !v6), ...rules.filter(({ v6 }) => v6)];

/** Pravidlo z toho, co hráč napsal, nebo { error }. Slovo `in` se vynechává, příchozí je každé. */
function parseRule([...words]) {
  const rule = ruleOf(null);
  const odd = words.find((word) => ['out', 'comment', 'log', 'log-all', 'app'].includes(word));
  if (odd) return { error: `simulátor: ufw tu neumí pravidlo s „${odd}“, nic se nezměnilo` };
  if (words[0] === 'in') {
    words.shift();
    if (words[0] === 'on' && words[1]) rule.dev = words.splice(0, 2)[1];
    if (!words.length) return rule.dev ? rule : { error: 'ERROR: Invalid interface clause' };
  }
  const port = (word) => { const known = portOf(word); return /^\d+$/.test(known) && Number(known) > 0 && Number(known) < 65536 ? String(Number(known)) : null; };
  /** Víc portů najednou, „80,8080“. Chtějí protokol, smí jich být 15 a ufw si je srovná podle velikosti. */
  const many = (word, proto, bad = 'ERROR: Bad port') => {
    const all = word.split(',');
    if (!word.split(/[,:]/).every((one) => /^\d+$/.test(one))) return { error: 'ERROR: Port ranges must be numeric' };
    if (word.includes(':')) return { error: 'simulátor: ufw tu neumí rozsah portů, nic se nezměnilo' };
    if (all.length > 15 || !all.every(port)) return { error: bad };
    return proto ? { ...rule, proto, port: all.sort((a, b) => a - b).join() } : { error: "ERROR: Must specify 'tcp' or 'udp' with multiple ports" };
  };
  if (words.length === 1 && words[0] !== 'from' && !rule.dev) {
    const [word, proto = null, more] = words[0].split('/');
    if (Object.hasOwn(PROFILE, words[0])) return { ...rule, port: PROFILE[words[0]], proto: 'tcp', name: words[0] };
    const odd = more !== undefined || (proto !== null && !['tcp', 'udp'].includes(proto));
    if (/[:,]/.test(word)) return odd ? { error: 'ERROR: Bad port' } : many(word, proto);
    if (port(word) === null) return { error: /^\d+$/.test(word) || proto !== null ? 'ERROR: Bad port' : `ERROR: Could not find a profile matching '${words[0]}'` };
    if (odd) return { error: 'ERROR: Bad port' };
    return { ...rule, port: port(word), proto: proto ?? (/^\d+$/.test(word) ? null : 'tcp') };
  }
  if (words[0] === 'on') return { error: "ERROR: Invalid token 'on'" };
  if (words.at(-1) === 'in') return { error: 'ERROR: Invalid interface clause' };
  if (rule.dev && words.length % 2) return { error: 'ERROR: Wrong number of arguments' };
  if (!words.some((word) => ['from', 'to'].includes(word))) return { error: rule.dev ? "ERROR: Need 'from' or 'to' with 'port'" : "ERROR: Need 'to' or 'from' clause" };
  const rest = [...words];
  let to = false;
  while (rest.length) {
    const [key, value] = rest.splice(0, 2);
    if (words.length % 2) return { error: 'ERROR: Wrong number of arguments' };
    if (!['from', 'to', 'port', 'proto'].includes(key)) return { error: 'ERROR: Invalid syntax' };
    if (key === 'to') to = true;
    if (['from', 'to'].includes(key) && value !== 'any') {
      const given = /(^|\.)0\d/.test(value) ? null : parseNet(value);
      if (!given) return { error: `ERROR: Bad ${key === 'to' ? 'destination' : 'source'} address` };
      if (given.len) rule[key] = `${networkOf(given.ip, given.len)}${given.len < 32 ? `/${given.len}` : ''}`;
      else rule.only4 = true; // 0.0.0.0/0 je každá adresa IPv4, tedy totéž co any
      if (given.len < 32 && given.ip !== networkOf(given.ip, given.len)) rule.changed = true;
    } else if (key === 'port') {
      if (!to) return { error: 'simulátor: port za adresou odesílatele je port, ze kterého volá. Ten skoro nikdy nechceš, napiš „to any port“' };
      if ((rule.port = /[:,]/.test(value ?? '') ? value : port(value)) === null) return { error: `ERROR: Bad port '${value}'` };
    } else if (key === 'proto') {
      if (!['tcp', 'udp'].includes(value)) return { error: 'ERROR: Unsupported protocol \'' + value + '\'' };
      rule.proto = value;
    }
  }
  return /[:,]/.test(rule.port ?? '') ? many(rule.port, rule.proto, `ERROR: Bad port '${rule.port}'`) : rule;
}

function ufwStatus(ctx, how) {
  const { on, rules } = ctx.H.fire;
  if (how && !['verbose', 'numbered'].includes(how)) return fail(ctx, 'ERROR: Invalid syntax');
  if (!on) return show(ctx, 'ufw', 'Status: inactive\n');
  const pad = how === 'numbered' ? '     ' : '';
  const line = (rule, at) => {
    const v6 = rule.v6 ? ' (v6)' : '';
    const to = `${how === 'verbose' && rule.name ? `22/tcp (${rule.name}${v6})` : `${ruleTo(rule)}${v6}`}${rule.dev ? ` on ${rule.dev}` : ''}`;
    return `${how === 'numbered' ? `[${String(at + 1).padStart(2)}] ` : ''}${to.padEnd(26)} ${`${rule.action.toUpperCase()}${how ? ' IN' : ''}`.padEnd(11)} ${(rule.from ? `${rule.from}${bare(rule.port, rule.proto)}` : `Anywhere${rule.to ? '' : bare(rule.port, rule.proto)}${v6}`).padEnd(26)}\n`;
  };
  return show(ctx, 'ufw', `Status: active\n${how === 'verbose' ? 'Logging: on (low)\nDefault: deny (incoming), allow (outgoing), disabled (routed)\nNew profiles: skip\n' : ''}${
    rules.length ? `\n${pad}To                         Action      From\n${pad}--                         ------      ----\n${ordered(ctx.H.fire).map(line).join('')}` : ''}\n`);
}

function ufw(ctx, args) {
  const { H: { fire }, S } = ctx;
  const force = args[0] === '--force';
  const [verb, ...rest] = force ? args.slice(1) : args;
  if (!verb) return fail(ctx, 'ERROR: not enough args');
  if (ctx.user !== 'root') return fail(ctx, 'ERROR: You need to be root to run this script');
  const sure = (question) => {
    const said = force ? 'y' : ctx.ask && !ctx.background ? ctx.ask(question).trim().toLowerCase() : 'n';
    if (['y', 'yes'].includes(said)) return true;
    ctx.out('Aborted\n');
    return false;
  };
  if (verb === 'status') return ufwStatus(ctx, rest[0]);
  if (verb === 'show' && rest[0] === 'added') return show(ctx, 'ufw', `Added user rules (see 'ufw status' for running firewall):\n${ordered(fire).filter((rule) => !rule.v6 || !fire.rules.some((one) => same({ ...one, v6: true }, rule) && !one.v6)).map((rule) => `ufw ${ruleText(rule)}\n`).join('') || '(None)\n'}`);
  delete S.facts[`ufw:${ctx.host}`]; // starý výpis pravidel už neplatí
  if (verb === 'enable') {
    if (S.shell.length > 1 && !sure('Command may disrupt existing ssh connections. Proceed with operation (y|n)? ')) return 0;
    fire.on = true;
    ctx.out('Firewall is active and enabled on system startup\n');
    return 0;
  }
  if (verb === 'disable') { fire.on = false; ctx.out('Firewall stopped and disabled on system startup\n'); return 0; }
  if (verb === 'reload') { ctx.out(fire.on ? 'Firewall reloaded\n' : 'Firewall not enabled (skipping reload)\n'); return 0; }
  if (verb === 'default' && [['deny', 'incoming'], ['allow', 'outgoing'], ['deny'], ['incoming', 'deny'], ['outgoing', 'allow']].some((one) => one.join() === rest.join())) {
    const way = rest.includes('outgoing') ? ['outgoing', 'allow'] : ['incoming', 'deny'];
    ctx.out(`Default ${way[0]} policy changed to '${way[1]}'\n(be sure to update your rules accordingly)\n`);
    return 0;
  }
  if (['default', 'limit', 'insert', 'prepend', 'route', 'reset', 'logging', 'app', 'show', 'version', '--dry-run'].includes(verb)) return unable(ctx, 'ufw', [verb, ...rest].join(' '));
  if (verb === 'delete' && /^\d+$/.test(rest.join(' '))) {
    const rule = ordered(fire)[Number(rest[0]) - 1];
    if (!rule) return fail(ctx, `ERROR: Could not find rule '${rest[0]}'`);
    if (!sure(`Deleting:\n ${ruleText(rule)}\nProceed with operation (y|n)? `)) return 0;
    fire.rules.splice(fire.rules.indexOf(rule), 1);
    ctx.out(fire.on ? `Rule deleted${rule.v6 ? ' (v6)' : ''}\n` : `Rules updated${rule.v6 ? ' (v6)' : ''}\n`);
    return 0;
  }
  const [action, ...words] = verb === 'delete' ? rest : [verb, ...rest];
  if (!['allow', 'deny', 'reject'].includes(action) || !words.length) return fail(ctx, 'ERROR: Invalid syntax');
  const { error, changed, only4, ...rule } = parseRule(words);
  if (error) return fail(ctx, error);
  if (changed) ctx.err('WARN: Rule changed after normalization\n');
  const both = [{ ...rule, action, v6: false }, ...(rule.from || rule.to || only4 ? [] : [{ ...rule, action, v6: true }])];
  const olds = both.map((one) => fire.rules.find((old) => same(old, one)));
  // Pravidlo pro IPv4 a pro IPv6 jsou dvě a každé hlásí svůj výsledek.
  both.forEach((one, at) => {
    const old = olds[at];
    const there = old?.action === action;
    const done = fire.on ? `Rule ${verb === 'delete' ? 'deleted' : old ? 'updated' : 'added'}` : 'Rules updated';
    ctx.out(`${verb === 'delete' && !there ? 'Could not delete non-existent rule' : verb !== 'delete' && there ? 'Skipping adding existing rule' : done}${one.v6 ? ' (v6)' : ''}\n`);
    if (verb === 'delete') fire.rules = fire.rules.filter((rule) => !there || rule !== old);
    else if (old) Object.assign(old, { action });
    else fire.rules.push(one);
  });
  return 0;
}

// ---------------------------------------------------------------- systemctl a společné

function daemonService(ctx, verb, name, deny) {
  const { S, H: host } = ctx;
  const unit = name.replace(/\.service$/, '');
  const { active, failed, about } = host.daemons[unit];
  if (verb === 'is-active' || verb === 'is-enabled') { ctx.out(verb === 'is-enabled' ? 'enabled\n' : active ? 'active\n' : failed ? 'failed\n' : 'inactive\n'); return verb === 'is-enabled' || active ? 0 : 3; }
  if (verb === 'status') {
    show(ctx, 'unit', `${active ? '●' : failed ? '×' : '○'} ${name} - ${about}\n     Loaded: loaded (/etc/systemd/system/${name}; enabled; preset: enabled)\n     Active: ${active ? 'active (running)' : failed ? 'failed (Result: exit-code)' : 'inactive (dead)'}\n\n${host.journal.filter((one) => one.unit === name).slice(-5).map(({ t, from, text }) => `${stamp(t)} ${host.name} ${from}: ${text}\n`).join('')}`);
    return active ? 0 : 3;
  }
  if (!['start', 'stop', 'restart'].includes(verb)) return unable(ctx, 'systemctl', `${verb} ${name}`);
  if (ctx.user !== 'root') return deny(`${verb} ${name}`);
  if (verb === 'stop') { if (active) stopDaemon(S, host, unit); return 0; }
  if ((verb === 'start' && active) || !startDaemon(S, host, unit)) return 0;
  return fail(ctx, `Job for ${name} failed because the control process exited with error code.\nSee "systemctl status ${name}" and "journalctl -xeu ${name}" for details.`);
}
const services = ({ daemons = {} }) => Object.entries(daemons).map(([unit, { active }]) => ({ names: [`${unit}.service`], active, run: daemonService }));

/** Po každém řádku: přihlášení bez cesty spadnou, programy, které někam volají, to zkusí znovu, a `held` je režim, který hráč zrušil přes Ctrl+C. */
function after(S, held) {
  if (held?.capture) S.term.push({ k: 'out', s: `\n${closing(held.capture)}` });
  hangUp(S);
  signOff(S);
  for (const one of callers(S)) if (one.state !== 'open' && one.at) record(S, one.host, one, { ip: one.target.ip, port: one.target.port, state: one.state, count: 2 });
}
const whole = (S, model) => wholeLan(S, model) && windowsOf(S).every(({ mode }) => !mode?.capture || (DUMP(mode) && Object.hasOwn(S.hosts[mode.host] ?? {}, 'net')));

const NOT_HERE = 'lekce si vystačí s tím, co ukazují';
/** Číslo s nulou na začátku čtou skutečné nástroje osmičkově, takže by volaly jinam: 10.0.0.012 je 10.0.0.10. */
const decimal = (name, run) => (ctx, args) => {
  const odd = args.find((word) => (word.match(/\d+(\.\d+){3}/g) ?? []).some((ip) => /(^|\.)0\d/.test(ip)));
  const short = name !== 'ip' && args.find((word) => /^(\w+:\/\/)?\d+(\.\d+){2}(?![.\d])/.test(word)); // 10.0.12 je pro ping 10.0.0.12, pro ip 10.0.12.0
  return odd ? unable(ctx, name, `adresu s nulou na začátku čísla, tedy „${odd}“`) : short ? unable(ctx, name, `zkrácenou adresu „${short}“, napiš všechna čtyři čísla`) : run(ctx, args);
};
/** Co téma o síti přidává do simulátoru. */
export const LAN = {
  services, whole, reach, after,
  commands: {
    ip: { help: 'karty a adresy (ip addr), cesty (ip route), sousedé (ip neigh)', run: decimal('ip', ip) },
    ping: { help: 'zeptá se stroje, jestli odpovídá: ping -c 3 adresa', run: decimal('ping', ping) },
    tracepath: { help: 'ukáže směrovače po cestě: tracepath -n adresa', run: decimal('tracepath', tracepath) },
    curl: { help: 'stáhne stránku: curl --connect-timeout 3 http://adresa:port', run: decimal('curl', curl) },
    nc: { help: 'zkusí, jestli je port otevřený: nc -zv adresa port', run: decimal('nc', nc) },
    ss: { help: 'porty a spojení: ss -tlnp kdo poslouchá, ss -tan všechna spojení', run: ss },
    tcpdump: { help: 'ukáže pakety na kartě: sudo tcpdump -n -i eth0 port 80', run: decimal('tcpdump', tcpdump) },
    hostname: { help: 'na kterém stroji jsi; -I ukáže jeho adresy', run: (ctx, args) => (args.length && args.join() !== '-I' ? unable(ctx, 'hostname', args.join(' ')) : show(ctx, 'hostname', `${args.length ? ctx.H.net.cards.flatMap(({ addrs }) => addrs.map((one) => one.ip)).join(' ') : ctx.host}\n`)) },
    ufw: { help: 'firewall: sudo ufw status, allow, delete, enable', on: (host) => host !== 'notebook', run: ufw },
  },
  missing: Object.fromEntries([...['traceroute', 'mtr'].map((name) => [name, 'lekce používají tracepath']), ...['ifconfig', 'arp', 'route', 'netstat'].map((name) => [name, 'je to starší nástroj, dnes to umí ip a ss']), ...['telnet', 'ncat', 'nmap'].map((name) => [name, 'port tu zkouší nc -zv']),
    ...['iptables', 'nft', 'netplan', 'nmcli', 'networkctl', 'dhclient', 'wget', 'dig', 'host', 'nslookup', 'resolvectl'].map((name) => [name, NOT_HERE])]),
};
