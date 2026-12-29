// Balancer v kurzu: nginx, weby za ním a curl, který se jich ptá. Výpisy, logy i pořadí serverů odpovídají nginx 1.24 a curl 8.5 z Ubuntu 24.04.
// Mise mají vlastní jednodušší nginx v services.js. Téhle části se netýká: stroj s balancerem se pozná podle `host.lb`, web za ním podle `host.site`.
import { commandOf } from './commands.js';
import * as vfs from './fs.js';
import { each, fits } from './course-save.js';
import { restartServer, ss as sockets } from './net.js';
import { CONF, LOGS, MAIN, fill, isAddress, named, numeric, parse, sources } from './nginx-conf.js';
import { tunnels } from './openssh.js';
import { noteSeen, resolveName, stamp } from './world.js';

export { CONF, LOGS, MAIN };
const VERSION = 'nginx/1.24.0 (Ubuntu)';
const APP_PORT = 8080;
const SLOW = 40; // tak dlouho web počítá žebříček
const LONG = 134; // tak dlouho čeká curl na stroj, který vůbec neodpovídá
const SILENCE = { 110: 60, 113: 3 }; // a tak dlouho nginx: na stroj, který mlčí, a na adresu, kterou v síti nikdo nemá
const REASONS = { 200: 'OK', 204: 'No Content', 301: 'Moved Permanently', 302: 'Moved Temporarily', 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Temporarily Unavailable', 504: 'Gateway Time-out' };
export const MAIN_TEXT = `user www-data;
worker_processes 1;
pid /run/nginx.pid;
error_log ${LOGS.error};

events {
    worker_connections 768;
}

http {
    sendfile on;
    tcp_nopush on;
    default_type text/plain;

    access_log ${LOGS.access};

    include ${CONF}/*.conf;
}
`;
const WELCOME = '/usr/share/nginx/html/index.html';
const WELCOME_TEXT = `<!DOCTYPE html>
<html>
<head>
<title>Welcome to nginx!</title>
<style>
html { color-scheme: light dark; }
body { width: 35em; margin: 0 auto;
font-family: Tahoma, Verdana, Arial, sans-serif; }
</style>
</head>
<body>
<h1>Welcome to nginx!</h1>
<p>If you see this page, the nginx web server is successfully installed and
working. Further configuration is required.</p>

<p>For online documentation and support please refer to
<a href="http://nginx.org/">nginx.org</a>.<br/>
Commercial support is available at
<a href="http://nginx.com/">nginx.com</a>.</p>

<p><em>Thank you for using nginx.</em></p>
</body>
</html>
`;
const UNIT = '/etc/systemd/system/krypta-web.service';

// ---------------------------------------------------------------- svět

/** Udělá ze serveru balancer s nginxem. `text` je obsah conf.d/krypta.conf. `names` jsou stroje, které zná z /etc/hosts. */
export function addBalancer(S, host, text, names = []) {
  Object.assign(host.fs, {
    '/etc/nginx': vfs.dir(), [CONF]: vfs.dir(), [MAIN]: vfs.file(MAIN_TEXT), [`${CONF}/krypta.conf`]: vfs.file(text), '/var/log/nginx': vfs.dir(), [WELCOME]: vfs.file(WELCOME_TEXT),
    '/etc/hosts': vfs.file(`127.0.0.1 localhost\n127.0.1.1 ${host.name}\n${names.map((name) => `${S.hosts[name].priv} ${name}\n`).join('')}`),
  });
  host.lb = { files: {}, pid: 0, serial: 0, failed: false, peers: {}, given: [], late: [] };
  launch(S, host);
}
/** Udělá ze serveru web hry. Poslouchá jen na vnitřní adrese, zvenku se na něj nikdo nedostane. */
export function addSite(S, host) {
  host.site = { port: APP_PORT };
  host.fs[UNIT] = vfs.file(`[Unit]\nDescription=Web hry Krypta\nAfter=network-online.target\n\n[Service]\nExecStart=/usr/local/bin/krypta-web --listen ${host.priv}:${APP_PORT}\nUser=www-data\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n`);
  startSite(S, host);
}
const spawn = (host, part, user, cmd) => { host.nextPid = (host.nextPid ?? 900) + 1; host.procs.push({ pid: host.nextPid, user, cmd, part }); return host.nextPid; };
export const startSite = (S, host) => { if (!running(host, 'web')) { changed(S); spawn(host, 'web', 'www-data', `/usr/local/bin/krypta-web --listen ${host.priv}:${APP_PORT}`); record(S, host, 'krypta-web.service', 'krypta-web', `naslouchám na ${host.priv}:${APP_PORT}`); } };
const kill = (host, part) => { host.procs = host.procs.filter((one) => one.part !== part && one.part !== `${part}:worker`); };
/** Na síti se něco změnilo: odpovědi, které balancer dal předtím, o ní už nic neříkají. */
const changed = (S) => { for (const { lb } of Object.values(S.hosts)) if (lb) lb.given = []; };
/** Co balancer od poslední změny odpověděl stroji `from`: [{ by: web, dodged: vyhnul se výběr zaměstnanému serveru? }]. */
export const given = (S, from) => Object.values(S.hosts).flatMap(({ lb }) => lb?.given ?? []).filter((one) => one.from === from);
/** Běží na stroji `nginx` nebo `web`? */
export const running = (host, part) => host.procs.some((one) => one.part === part);
export const stopSite = (S, host) => { changed(S); kill(host, 'web'); record(S, host, 'krypta-web.service', 'systemd', 'Stopped krypta-web.service - Web hry Krypta.'); };
const record = (S, host, unit, from, text) => { host.journal = [...host.journal, { unit, t: S.clock, from: from === 'systemd' ? 'systemd[1]' : `${from}[${host.nextPid}]`, text }].slice(-120); };

const own = (host) => [host.ip, host.priv];
/** Nastavení na disku: co by nginx načetl, kdyby se ho teď někdo zeptal. */
export const draft = (host) => parse(sources(host), own(host));
/** Nastavení, se kterým nginx opravdu běží, nebo null, když neběží. */
export const loaded = (host) => (running(host, 'nginx') ? parse(host.lb.files, own(host)) : null);

/** Načte nastavení z disku do běžícího nginxu. Počítadla skupin začínají znovu, protože je mají na starosti noví workeři. */
function adopt(host, conf) {
  const files = sources(host);
  Object.assign(host.lb, { files: Object.fromEntries([...conf.used, '/etc/hosts'].filter((path) => Object.hasOwn(files, path)).map((path) => [path, files[path]])), peers: {}, given: [], failed: false });
  host.procs = host.procs.filter(({ part }) => part !== 'nginx:worker');
  spawn(host, 'nginx:worker', 'www-data', 'nginx: worker process');
  for (const path of Object.values(LOGS)) if (host.fs[path]?.t !== 'f') host.fs[path] = vfs.file('', 'www-data', 0o640);
}
export function launch(S, host) {
  const conf = draft(host);
  if (running(host, 'nginx')) halt(S, host);
  host.lb.failed = Boolean(conf.error);
  if (conf.error) return conf;
  host.lb.pid = spawn(host, 'nginx', 'root', 'nginx: master process /usr/sbin/nginx -g daemon on; master_process on;');
  host.lb.serial = 0;
  adopt(host, conf);
  return conf;
}

const day = (clock) => new Date(clock * 1000).toISOString().slice(0, 19);
const errorTime = (clock) => day(clock).replaceAll('-', '/').replace('T', ' ');
const accessTime = (clock) => day(clock).replace(/^(\d+)-\d+-(\d+)T(.*)$/, (whole, year, date, time) => `${date}/${stamp(clock).slice(0, 3)}/${year}:${time} +0000`);
function append(host, path, line) {
  const node = host.fs[path];
  if (node?.t !== 'f') return; // smazaný log drží nginx otevřený, dokud se nenačte znovu
  node.c = `${node.c}${line}\n`.split('\n').slice(-600).join('\n');
}
/** Zapíše do logů, co se do téhle chvíle stalo. Požadavek na pozadí končí později, takže do té doby v logu není. */
function flush(S) {
  for (const host of Object.values(S.hosts)) {
    if (!host.lb) continue;
    const due = host.lb.late.filter(({ at }) => at <= S.clock).sort((a, b) => a.at - b.at);
    host.lb.late = host.lb.late.filter(({ at }) => at > S.clock);
    for (const { path, line } of due) append(host, path, line);
  }
}
/** Zastaví nginx hned. Co zrovna vyřizoval, to nedoběhne, a tak to ani nezapíše. Při reloadu a `-s quit` se rozdělané požadavky dokončí. */
function halt(S, host) {
  flush(S);
  host.lb.late = [];
  kill(host, 'nginx');
}
/** Logy smí číst jen root, takže stačí dopsat je před každým `sudo`. */
export const sudo = (ctx, args) => { flush(ctx.S); return commandOf({}, 'sudo').run(ctx, args); };

// ---------------------------------------------------------------- vybírání serveru

const fresh = ({ weight }) => ({ fails: 0, accessed: 0, checked: 0, current: 0, effective: weight, open: [] });
/** Server ze skupiny a k němu to, co si o něm nginx pamatuje. */
function members(lb, { name, servers }) {
  if (lb.peers[name]?.length !== servers.length) lb.peers[name] = servers.map(fresh);
  return servers.map((server, i) => ({ server, state: lb.peers[name][i] }));
}
/** Smí se server zkusit? Po `max_fails` neúspěších má `fail_timeout` sekund pauzu. */
const ready = (now) => ({ server, state }) => !server.down && !(server.max_fails && state.fails >= server.max_fails && now - state.checked <= server.fail_timeout);
/** Střídání podle vah, ngx_http_upstream_get_peer: každý dostane svoji váhu, vyhraje nejvyšší součet a ten se o celek sníží. */
function inTurn(peers) {
  let best = null;
  let total = 0;
  for (const peer of peers) {
    const { state, server } = peer;
    state.current += state.effective;
    total += state.effective;
    if (state.effective < server.weight) state.effective += 1;
    if (!best || state.current > best.state.current) best = peer;
  }
  if (best) best.state.current -= total;
  return best;
}
/** Nejméně otevřených spojení vzhledem k váze. Když je jich víc stejných, rozhodne mezi nimi střídání. */
function leastBusy(peers, now) {
  const load = ({ server, state }) => state.open.filter((until) => until > now).length / server.weight;
  const least = Math.min(...peers.map(load));
  const equal = peers.filter((peer) => load(peer) === least);
  return equal.length > 1 ? inTurn(equal) : equal[0] ?? null;
}

/** Vybírá servery pro jeden požadavek. Každé volání vrátí další server, který se ještě nezkusil, nebo null. */
function chooser(group, all, client, now) {
  const tried = new Set();
  const [main, spare] = [false, true].map((backup) => all.filter(({ server }) => server.backup === backup));
  const single = all.length === 1;
  const total = main.reduce((sum, { server }) => sum + server.weight, 0);
  let hash = 89;
  let attempts = 0;
  const free = (peers) => peers.filter((peer) => !tried.has(peer) && ready(now)(peer));
  const usual = () => {
    if (single) return all[0].server.down ? null : all[0];
    const pick = group.method === 'least_conn' ? leastBusy : inTurn;
    return pick(free(main), now) ?? pick(free(spare), now);
  };
  const byAddress = () => {
    while (!single && attempts <= 20) {
      for (const part of client.split('.').slice(0, 3)) hash = (hash * 113 + Number(part)) % 6271;
      let weight = hash % total;
      const peer = main.find(({ server }) => (weight -= server.weight) < 0);
      if (!tried.has(peer) && ready(now)(peer)) return peer;
      attempts += 1;
    }
    return usual();
  };
  return { single, left: single ? 1 : all.filter(({ server }) => !server.down).length, next() {
    const peer = group.method === 'ip_hash' ? byAddress() : usual();
    if (!peer) return null;
    tried.add(peer);
    if (now - peer.state.checked > peer.server.fail_timeout) peer.state.checked = now;
    return peer;
  } };
}

// ---------------------------------------------------------------- požadavek

const bytes = (text) => new TextEncoder().encode(text).length;
/** Stránka, kterou si nginx vyrobí sám. Řádky končí CRLF, proto je delší, než kolik je v ní znaků. */
function page(code, extra = {}) {
  const title = `${code} ${{ 302: 'Found' }[code] ?? REASONS[code]}`;
  const body = `<html>\n<head><title>${title}</title></head>\n<body>\n<center><h1>${title}</h1></center>\n<hr><center>${VERSION}</center>\n</body>\n</html>\n`;
  return { code, type: 'text/html', body, size: bytes(body) + 7, ...extra };
}

/** Co odpoví web hry. */
function siteAnswer(host, { path, headers, from }) {
  const type = 'text/plain; charset=utf-8';
  const say = (body, code = 200) => ({ code, type, body, size: bytes(body), by: host.name });
  if (path === '/') return say(`Tady ${host.name}.\n`);
  if (path === '/kdo') return say(`Tady ${host.name}.\nSpojení otevřel: ${from}\n${['Host', 'X-Real-IP', 'X-Forwarded-For'].map((name) => `${name}: ${headers[name.toLowerCase()] || '-'}\n`).join('')}`);
  if (path === '/zebricek') return { ...say(`Žebříček spočítal ${host.name}.\n`), took: SLOW };
  return say('Tady nic není.\n', 404);
}

const wild = (pattern, name) => (pattern.startsWith('.') ? name === pattern.slice(1) || name.endsWith(pattern) : pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) : pattern.endsWith('.*') && name.startsWith(pattern.slice(0, -1)));
/** Patří jméno webu se jmény `names`, ať už celé, nebo přes hvězdičku? */
export const answersTo = (names, name) => names.includes(name) || names.some((pattern) => wild(pattern, name));
/** Web, kterému požadavek patří: nejdřív adresa a port, potom jméno. Bez shody první v pořadí, nebo `default_server`. */
function siteFor(conf, ip, port, name) {
  const exact = conf.sites.filter(({ listen }) => listen.some((one) => one.ip === ip && one.port === port));
  const sites = exact.length ? exact : conf.sites.filter(({ listen }) => listen.some((one) => one.ip === '0.0.0.0' && one.port === port));
  return sites.find(({ names }) => names.includes(name)) ?? sites.find(({ names }) => answersTo(names, name)) ?? sites.find(({ listen }) => listen.some((one) => one.first && one.port === port)) ?? sites[0] ?? null;
}

/** Místo v nastavení webu, kam cesta patří: přesná shoda, jinak nejdelší začátek. */
function placeFor(site, path) {
  const places = site.places.filter((one) => (one.kind === '=' ? path === one.path : path.startsWith(one.path)));
  return places.find(({ kind }) => kind === '=') ?? places.sort((a, b) => b.path.length - a.path.length)[0] ?? site;
}
/** Skupina serverů, kam nastavení `conf` posílá jméno, když se na něj někdo zeptá na adrese `address`, nebo null. */
export function poolOf(conf, name, address) {
  const site = conf && !conf.error ? siteFor(conf, address, 80, name) : null;
  return site && !site.returns ? placeFor(site, '/').pass?.group ?? null : null;
}

/** nginx přijme požadavek a sám odpoví, nebo ho předá. */
function nginxAnswer(S, host, request, depth) {
  const { lb } = host;
  const { path, query, from, port, method, headers } = request;
  const conf = loaded(host);
  const worker = host.procs.find(({ part }) => part === 'nginx:worker').pid;
  lb.serial += 1;
  const client = lb.serial;
  const name = (headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  const site = siteFor(conf, request.address, port, name);
  const place = placeFor(site, path);
  const log = (text, upstream) => lb.late.push({ at: S.clock, path: LOGS.error, line: `${errorTime(S.clock)} [error] ${worker}#${worker}: *${client} ${text}, client: ${from}, server: ${site.names[0] ?? ''}, request: "${method} ${path}${query} HTTP/1.1", upstream: "${upstream}", host: "${headers.host}"` });
  const values = (proxied) => (key) => ({
    host: name || site.names[0], http_host: headers.host, remote_addr: from, scheme: 'http', server_name: site.names[0], server_port: String(port), request_uri: path + query, uri: path, request_method: method, hostname: host.name,
    proxy_host: proxied, proxy_add_x_forwarded_for: [headers['x-forwarded-for'], from].filter(Boolean).join(', '),
  }[key] ?? (key.startsWith('http_') ? headers[key.slice(5).replaceAll('_', '-')] : ''));
  const type = place.type ?? site.type ?? conf.type ?? 'text/plain';
  const returns = site.returns ?? place.returns;
  let answer;
  if (returns) {
    const text = returns.text === null ? null : fill(returns.text, values(''));
    answer = [301, 302, 303, 307, 308].includes(returns.code) ? page(returns.code, { location: text ?? '' }) : text === null && Object.hasOwn(REASONS, returns.code) && returns.code >= 300 ? page(returns.code) : { code: returns.code, type, body: text ?? '', size: bytes(text ?? '') };
  } else if (place.kind !== '=' && site.places.some((one) => one.kind !== '=' && one.pass && one.path === `${path}/`)) answer = page(301, { location: `http://${headers.host}${path}/${query}` });
  else if (place.pass) answer = forward(S, host, { ...request, place, values, log }, depth);
  else {
    const text = path === '/' ? vfs.textAt(host.fs, WELCOME) : undefined;
    answer = text === undefined ? page(path === '/' ? 403 : 404) : { code: 200, type: 'text/html', body: text, size: bytes(text) };
  }
  if (answer.by) lb.given = [...lb.given, { from: request.asker, by: answer.by, dodged: Boolean(answer.dodged) }].slice(-60);
  const at = S.clock + (answer.took ?? 0);
  lb.late.push({ at, path: LOGS.access, line: `${from} - - [${accessTime(at)}] "${method} ${path}${query} HTTP/1.1" ${answer.code} ${method === 'HEAD' ? 0 : answer.size} "-" "${headers['user-agent']}"` });
  return { ...answer, server: VERSION };
}

/** Hráč se odpovědi nedočkal a zavěsil. nginx to zapíše jako 499. */
const GONE = { code: 499, type: '', body: '', size: 0, gone: true };
/** Předá požadavek serveru ze skupiny. Když se s ním nespojí, zkusí další, dokud nějaký zbývá. */
function forward(S, host, { place, values, log, path, query, method, headers, from, until = Infinity }, depth) {
  const { group, uri, shown, scheme } = place.pass;
  const target = (uri === null ? path : uri + path.slice(place.path.length)) + query;
  const level = [place, place.parent, place.parent.parent].find((one) => one?.headers);
  const set = Object.fromEntries([['host', shown], ...(level?.headers ?? []).map(({ name, value }) => [name.toLowerCase(), fill(value, values(shown))])]);
  const sent = { ...headers, ...set };
  const peers = members(host.lb, group);
  const pick = chooser(group, peers, from, S.clock);
  for (let { left } = pick; left > 0; left -= 1) {
    const peer = pick.next();
    if (!peer) break;
    const { server, state } = peer;
    host.lb.serial += 1;
    const got = depth > 3 ? { broken: 104 } : dial(S, host, server.ip, server.port, { path: target.split('?')[0], query, method, headers: sent }, depth + 1);
    const wait = got.took ?? SILENCE[got.broken] ?? 0;
    const patience = until - S.clock;
    if (!got.broken) {
      if (!pick.single && state.accessed < state.checked) state.fails = 0;
      const open = (one) => one.open.filter((end) => end > S.clock);
      const dodged = peers.some((other) => other.state !== state && open(other.state).length > open(state).length);
      state.open = [...open(state), ...(wait ? [S.clock + Math.min(wait, patience)] : [])];
      return wait > patience ? { ...GONE, took: patience } : { ...got, dodged };
    }
    if (wait > patience) { S.clock = until; return GONE; }
    S.clock += wait;
    log({ 104: 'recv() failed (104: Connection reset by peer) while reading response header from upstream', 110: 'upstream timed out (110: Connection timed out) while connecting to upstream', 111: 'connect() failed (111: Connection refused) while connecting to upstream', 113: 'connect() failed (113: No route to host) while connecting to upstream' }[got.broken], `${scheme}${server.ip}:${server.port}${target}`);
    const failed = page(got.broken === 110 ? 504 : 502);
    if (pick.single) return failed;
    Object.assign(state, { fails: state.fails + 1, accessed: S.clock, checked: S.clock });
    if (server.max_fails) state.effective = Math.max(0, state.effective - Math.trunc(server.weight / server.max_fails));
    if (left === 1) return failed;
  }
  log('no live upstreams while connecting to upstream', `${scheme}${group.name}${target}`);
  return page(502);
}

/** Adresa, pod kterou stroj `from` vidí ten druhý. Notebook je doma za routerem. */
const HOME_IP = '198.51.100.7';
const sourceOf = (from, target, address) => (address.startsWith('127.') ? '127.0.0.1' : target === from ? address : address === target.priv ? from.priv : from.name === 'notebook' ? HOME_IP : from.ip);
/** Otevře spojení a položí dotaz. Vrací odpověď, nebo { broken: číslo chyby }: 111 odmítnuto, 113 stroj v síti není, 110 nikdo neodpověděl. */
function dial(S, from, address, port, request, depth = 0) {
  const target = address.startsWith('127.') ? from : Object.values(S.hosts).find(({ ip, priv }) => [ip, priv].includes(address));
  const inside = address.startsWith('10.');
  if (inside && !from.priv) return { broken: 110 };
  if (!target?.up) return { broken: inside ? 113 : 110 };
  const asked = { ...request, address, port, from: sourceOf(from, target, address), asker: from.name };
  if (target.lb && loaded(target)?.sites.some(({ listen }) => listen.some((one) => one.port === port && ['0.0.0.0', address].includes(one.ip)))) {
    return nginxAnswer(S, target, asked, depth);
  }
  if (target.site?.port === port && address === target.priv && running(target, 'web')) return siteAnswer(target, asked);
  return { broken: 111 };
}

/** Zeptá se `count`krát z daného stroje, aniž se svět hry změní. Vrací odpovědi. Kontrola úkolu tak vidí, co by viděl hráč, a počítadla mu nehnou. */
export function probe(S, from, name, { path = '/', count = 1, headers = {} } = {}) {
  const W = structuredClone({ hosts: S.hosts, dns: S.dns, clock: S.clock });
  for (const host of Object.values(W.hosts)) if (host.lb) host.lb.peers = {}; // jako po chvíli klidu: nikdo nemá pauzu po dřívější chybě
  const address = addressOf(W, W.hosts[from], name);
  return Array.from({ length: count }, () => (address ? dial(W, W.hosts[from], address, 80, { path, query: '', method: 'GET', headers: { host: name, 'user-agent': 'curl/8.5.0', accept: '*/*', ...headers } }) : { broken: 6 }));
}

// ---------------------------------------------------------------- curl

const CURL_VALUES = { o: 'file', output: 'file', w: 'format', 'write-out': 'format', m: 'limit', 'max-time': 'limit', 'connect-timeout': 'connect', H: 'header', header: 'header', X: 'method', request: 'method', A: 'agent', 'user-agent': 'agent' };
const CURL_FLAGS = { silent: 's', 'show-error': 'S', location: 'L', insecure: 'k', fail: 'f', include: 'i', head: 'I', verbose: 'v', 'no-progress-meter': 's' };
const addressOf = (S, host, name) => numeric(name) ?? named(vfs.textAt(host.fs, '/etc/hosts'), name) ?? resolveName(S, name)?.ip ?? null;

/** Volby curl. Vrací { flags, given, headers, urls }, nebo { trouble }. */
function curlArgs(args) {
  const found = { flags: new Set(), given: {}, headers: {}, urls: [] };
  const rest = [...args];
  const take = (key, value) => {
    if (value === undefined) return false;
    if (CURL_VALUES[key] !== 'header') found.given[CURL_VALUES[key]] = value;
    else { const [, name, text] = /^([^:]+):\s*(.*)$/.exec(value) ?? []; if (name) found.headers[name.trim().toLowerCase()] = text.trim(); }
    return true;
  };
  while (rest.length) {
    const arg = rest.shift();
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (Object.hasOwn(CURL_FLAGS, key)) found.flags.add(CURL_FLAGS[key]);
      else if (!Object.hasOwn(CURL_VALUES, key)) return { trouble: `simulátor: curl neumí volbu ${arg}` };
      else if (!take(key, rest.shift())) return { trouble: `curl: option ${arg}: requires parameter` };
    } else if (arg === '-') return { trouble: "curl: option -: is unknown\ncurl: try 'curl --help' or 'curl --manual' for more information" };
    else if (arg.startsWith('-')) {
      for (let i = 1; i < arg.length; i += 1) {
        if ('sSLkfiIv'.includes(arg[i])) { found.flags.add(arg[i]); continue; }
        if (!Object.hasOwn(CURL_VALUES, arg[i])) return { trouble: `simulátor: curl neumí volbu -${arg[i]}` };
        if (!take(arg[i], arg.slice(i + 1) || rest.shift())) return { trouble: `curl: option -${arg[i]}: requires parameter` };
        break;
      }
    } else found.urls.push(arg);
  }
  return found;
}
const headText = ({ code, server, type, size, location }, clock) => `HTTP/1.1 ${code} ${REASONS[code] ?? ''}\n${server ? `Server: ${server}\n` : ''}Date: ${new Date(clock * 1000).toUTCString()}\nContent-Type: ${type}\nContent-Length: ${size}\n${location ? `Location: ${location}\n` : ''}${server ? 'Connection: keep-alive\n' : ''}\n`;
/** Co měl hráč v tomhle kroku na obrazovce z odpovědí na dotazy ze stroje `from`. */
export const webKey = (S, from) => `http:${S.course.step}:${from}`;

/** Rozebere adresu jako curl 8.5. Vrací její části, nebo { refused: [číslo chyby, text] }. */
function readUrl(url) {
  const bad = (why, number = 3) => ({ refused: [number, why] });
  if (!url || /[\s\p{Cc}]/u.test(url)) return bad('URL rejected: Malformed input to a URL function');
  const [, given, rest] = /^(?:([a-z][a-z\d+.-]*):\/{1,3})?(.*)$/i.exec(url);
  const scheme = given?.toLowerCase() ?? 'http';
  if (['ftp', 'ftps', 'file', 'ws', 'wss', 'scp', 'sftp'].includes(scheme) || /[[\]{}@]/.test(url)) return { strange: true };
  if (!['http', 'https'].includes(scheme)) return bad(`Protocol "${given}" not supported or disabled in libcurl`, 1);
  const [, place, path, query = ''] = /^([^/?#]*)([^?#]*)(\?[^#]*)?/.exec(rest);
  const [, host, port] = /^([^:]*)(?::(.*))?$/.exec(place);
  if (port === '' ? !given : port && (!/^\d+$/.test(port) || Number(port) > 65535)) return bad('URL rejected: Port number was not a decimal number between 0 and 65535');
  if (!host) return bad('URL rejected: No host part in the URL');
  if (/[%!\\$'"^`*<>=;,+&()]/.test(host)) return bad('URL rejected: Bad hostname');
  return { scheme, name: numeric(host) ?? host, port: port ? Number(port) : scheme === 'https' ? 443 : 80, path: path || '/', query };
}
function fetchOne(ctx, url, { flags, given, headers }, hops = 0) {
  const { S, H: host } = ctx;
  const { scheme, name, port, path, query, refused, strange } = readUrl(url);
  if (strange) { ctx.err(`simulátor: curl umí jen adresy http bez jména a závorek, ${url} ne\n`); return 1; }
  const talk = (text) => { if (flags.has('v')) ctx.err(text); };
  const format = (code) => { if (given.format !== undefined) { const text = given.format.replaceAll('%{http_code}', String(code).padStart(3, '0')).replaceAll('\\n', '\n'); noteSeen(S, webKey(S, ctx.host), text); ctx.out(text); } };
  const complain = (number, text) => {
    if (!flags.has('s') || flags.has('S')) ctx.err(`curl: (${number}) ${text}\n`);
    noteSeen(S, webKey(S, ctx.host), `curl: (${number}) ${text}`);
    return number;
  };
  if (refused) { format(0); return complain(...refused); }
  const address = addressOf(S, host, name);
  if (!address) { format(0); return complain(6, `Could not resolve host: ${name}`); }
  if (!isAddress(name)) talk(`* Host ${name}:${port} was resolved.\n* IPv6: (none)\n* IPv4: ${address}\n`);
  talk(`*   Trying ${address}:${port}...\n`);
  const method = given.method?.toUpperCase() ?? (flags.has('I') ? 'HEAD' : 'GET');
  const sent = { host: name + (port !== (scheme === 'https' ? 443 : 80) ? `:${port}` : ''), 'user-agent': given.agent ?? 'curl/8.5.0', accept: '*/*', ...headers };
  const tunnel = address.startsWith('127.') ? tunnels(S).find((one) => one.client === ctx.host && one.port === port) : null;
  const clock = S.clock;
  const patience = Number(given.limit) || Infinity;
  const got = dial(S, tunnel ? S.hosts[tunnel.host] : host, address, tunnel?.toPort ?? port, { path, query, method, headers: sent, until: clock + patience });
  if (ctx.background) S.clock = clock;
  if (got.gone || got.took > patience) {
    if (!ctx.background) S.clock = clock + patience;
    format(0);
    return complain(28, `Operation timed out after ${patience * 1000} milliseconds with 0 bytes received`);
  }
  if (got.broken) {
    const limit = Math.min(patience, Number(given.connect) || Infinity);
    const wait = Math.min({ 110: LONG, 113: 3 }[got.broken] ?? 0, limit);
    if (!ctx.background) S.clock += wait;
    format(0);
    if (tunnel) return complain(52, 'Empty reply from server');
    return complain(got.broken === 110 || (wait && wait === limit) ? 28 : 7, `Failed to connect to ${name} port ${port} after ${wait * 1000} ms: ${wait && wait === limit ? 'Timeout was reached' : "Couldn't connect to server"}`);
  }
  if (scheme === 'https') { format(0); return complain(35, 'OpenSSL/3.0.13: error:0A00010B:SSL routines::wrong version number'); }
  if (got.took && !ctx.background) S.clock += got.took;
  const head = headText(got, S.clock);
  talk(`* Connected to ${name} (${address}) port ${port}\n> ${method} ${path}${query} HTTP/1.1\n${Object.entries(sent).map(([key, value]) => `> ${key.replace(/(^|-)(\w)/g, (letter) => letter.toUpperCase())}: ${value}\n`).join('')}> \n${head.replace(/^/gm, '< ').replace(/< $/, '')}`);
  if (flags.has('L') && got.location && hops < 10) return fetchOne(ctx, got.location, { flags, given, headers }, hops + 1);
  talk(`* Connection #0 to host ${name} left intact\n`);
  if (flags.has('f') && got.code >= 400) { format(got.code); return complain(22, `The requested URL returned error: ${got.code}`); }
  const text = `${flags.has('I') || flags.has('i') ? head : ''}${method === 'HEAD' ? '' : got.body}`;
  if (given.file !== undefined) {
    try { ctx.write(given.file, text); } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      return complain(23, 'Failure writing output to destination');
    }
  } else if (got.took && ctx.background && !ctx.toFile) ctx.err('simulátor: odpověď z pozadí se do terminálu nevypíše\n');
  else { noteSeen(S, webKey(S, ctx.host), text); ctx.out(text); }
  format(got.code);
  return 0;
}
export function curl(ctx, args) {
  const asked = curlArgs(args);
  const strange = /%\{(?!http_code\})\w*\}?/.exec(asked.given?.format ?? '')?.[0];
  const trouble = asked.trouble ?? (strange ? `simulátor: curl -w umí jen %{http_code}, ${strange} ne` : asked.given.method && !/^(get|head)$/i.test(asked.given.method) ? `simulátor: web hry odpovídá jen na GET a HEAD, ${asked.given.method} ne` : null);
  if (trouble) { ctx.err(`${trouble}\n`); return 2; }
  if (!asked.urls.length) { ctx.err("curl: try 'curl --help' or 'curl --manual' for more information\n"); return 2; }
  const last = asked.urls.reduce((code, url) => fetchOne(ctx, url, asked), 0);
  flush(ctx.S);
  return last;
}

// ---------------------------------------------------------------- příkaz nginx

/** Co nginx řekne k nastavení, než s ním cokoliv udělá. Vrací, jestli prošlo. */
function review(ctx, conf, pid) {
  const say = (level, text) => ctx.err(`${errorTime(ctx.S.clock)} [${level}] ${pid}#${pid}: ${text}\n`);
  if (ctx.user !== 'root' && conf.user) say('warn', `the "user" directive makes sense only if the master process runs with super-user privileges, ignored in ${conf.user}`);
  for (const one of conf.warns) say('warn', one);
  if (conf.error?.startsWith('simulátor')) ctx.err(`${conf.error}\n`);
  else if (conf.error) say('emerg', conf.error);
  return !conf.error;
}
/** Kontroly nastavení, které měl hráč na obrazovce v tomhle kroku. */
export const testKey = (S) => `nginx-t:${S.course.step}`;

export function nginx(ctx, args) {
  const { S, H: host } = ctx;
  const flags = new Set();
  let signal = null;
  const rest = [...args];
  while (rest.length) {
    const arg = rest.shift();
    if (!/^-./.test(arg)) { ctx.err(`nginx: invalid option: "${arg}"\n`); return 1; }
    for (let i = 1; i < arg.length; i += 1) {
      if ('cgpe'.includes(arg[i])) { ctx.err(`simulátor: nginx neumí volbu -${arg[i]}, nic se nestalo\n`); return 1; }
      if (arg[i] === 's') {
        signal = arg.slice(i + 1) || rest.shift();
        if (signal === undefined) { ctx.err('nginx: option "-s" requires parameter\n'); return 1; }
        if (!['stop', 'quit', 'reopen', 'reload'].includes(signal)) { ctx.err(`nginx: invalid option: "-s ${signal}"\n`); return 1; }
        break;
      }
      if (!'tTqvVh?'.includes(arg[i])) { ctx.err(`nginx: invalid option: "${arg[i]}"\n`); return 1; }
      flags.add(arg[i]);
    }
  }
  if (['v', 'V', 'h', '?'].some((one) => flags.has(one))) { ctx.err(`nginx version: ${VERSION}\n`); return 0; }
  const pid = (host.nextPid += 1);
  const say = (level, text) => { ctx.err(`${errorTime(S.clock)} [${level}] ${pid}#${pid}: ${text}\n`); return 1; };
  const conf = draft(host);
  const fine = review(ctx, conf, pid);
  if (flags.has('t') || flags.has('T')) {
    const loud = !flags.has('q');
    const allowed = ctx.user === 'root';
    if (fine && loud) ctx.err(`nginx: the configuration file ${MAIN} syntax is ok\n`);
    if (fine && !allowed) say('emerg', 'open() "/run/nginx.pid" failed (13: Permission denied)');
    if (loud || !fine || !allowed) ctx.err(`nginx: configuration file ${MAIN} test ${fine && allowed ? 'is successful' : 'failed'}\n`);
    noteSeen(S, testKey(S), `nginx: configuration file ${MAIN} test ${fine && allowed ? 'is successful' : 'failed'}\n${conf.error ?? ''}`);
    if (!fine || !allowed) return 1;
    if (flags.has('T')) for (const path of conf.used) { noteSeen(S, `read:${ctx.host}:${path}`, host.fs[path].c); ctx.out(`# configuration file ${path}:\n${host.fs[path].c}\n`); }
    return 0;
  }
  if (!fine) return 1;
  if (!signal) {
    if (ctx.user !== 'root') return say('emerg', 'bind() to 0.0.0.0:80 failed (13: Permission denied)');
    if (running(host, 'nginx')) { ctx.err(`${'nginx: [emerg] bind() to 0.0.0.0:80 failed (98: Address already in use)\n'.repeat(5)}nginx: [emerg] still could not bind()\n`); return 1; }
    ctx.err('simulátor: nginx tu pouští systemd, napiš `sudo systemctl start nginx`\n');
    return 1;
  }
  say('notice', 'signal process started');
  if (!running(host, 'nginx')) return say('error', 'open() "/run/nginx.pid" failed (2: No such file or directory)');
  if (ctx.user !== 'root') return say('alert', `kill(${host.lb.pid}, 1) failed (1: Operation not permitted)`);
  if (signal === 'reload') adopt(host, conf);
  if (signal === 'stop') halt(S, host);
  if (signal === 'quit') kill(host, 'nginx');
  return 0;
}

// ---------------------------------------------------------------- služby

const SERVICES = {
  nginx: { about: 'A high performance web server and a reverse proxy server', source: '/usr/lib/systemd/system/nginx.service', docs: '       Docs: man:nginx(8)\n' },
  web: { about: 'Web hry Krypta', source: UNIT, docs: '' },
};
function service(part, ctx, verb, name, deny) {
  const { S, H: host } = ctx;
  const { about, source, docs } = SERVICES[part];
  const on = running(host, part);
  const failed = part === 'nginx' && !on && host.lb.failed;
  if (verb === 'is-active' || verb === 'is-enabled') {
    ctx.out(verb === 'is-enabled' ? 'enabled\n' : on ? 'active\n' : failed ? 'failed\n' : 'inactive\n');
    return verb === 'is-enabled' || on ? 0 : 3;
  }
  if (verb === 'status') {
    const main = host.procs.find((one) => one.part === part);
    ctx.out(`${on ? '●' : failed ? '×' : '○'} ${name} - ${about}\n     Loaded: loaded (${source}; enabled; preset: enabled)\n     Active: ${on ? 'active (running)' : failed ? 'failed (Result: exit-code)' : 'inactive (dead)'}\n${docs}${on ? `   Main PID: ${main.pid} (${part === 'web' ? 'krypta-web' : 'nginx'})\n` : ''}\n`);
    const lines = host.journal.filter(({ unit }) => unit === name).slice(-10);
    noteSeen(S, `status:${host.name}:${part}`, on ? 'active (running)' : failed ? 'failed' : 'inactive (dead)');
    noteSeen(S, `journal:${host.name}`, lines.map(({ text }) => text).join('\n'));
    for (const { t, from, text } of lines) ctx.out(`${stamp(t)} ${host.name} ${from}: ${text}\n`);
    return on ? 0 : 3;
  }
  if (verb === 'cat' && host.fs[source]) { ctx.out(`# ${source}\n${host.fs[source].c}`); return 0; }
  if (!['start', 'stop', 'restart', 'reload'].includes(verb)) { ctx.err(`simulátor: systemctl ${verb} ${name} tady neumí, nic se nezměnilo\n`); return 1; }
  if (ctx.user !== 'root') return deny(`${verb} ${name}`);
  const say = (text) => record(S, host, name, 'systemd', text);
  if (part === 'web') {
    if (verb === 'reload') { ctx.err(`Failed to reload ${name}: Job type reload is not applicable for unit ${name}.\n`); return 3; }
    if (on && verb !== 'start') stopSite(S, host);
    if (verb !== 'stop') startSite(S, host);
    return 0;
  }
  if (verb === 'start' && on) return 0;
  if (verb === 'stop') {
    if (on) say(`Stopped ${name} - ${about}.`);
    halt(S, host);
    host.lb.failed = false;
    return 0;
  }
  if (verb === 'reload' && !on) { ctx.err(`${name} is not active, cannot reload.\n`); return 1; }
  const conf = verb === 'reload' ? draft(host) : launch(S, host);
  if (!conf.error) {
    if (verb === 'reload') adopt(host, conf);
    say(`${verb === 'reload' ? 'Reloaded' : 'Started'} ${name} - ${about}.`);
    return 0;
  }
  changed(S);
  const pid = (host.nextPid += 1);
  noteSeen(S, `job:${S.course.step}`, `Job for ${name} failed`);
  record(S, host, name, 'nginx', conf.error.startsWith('simulátor') ? conf.error : `${errorTime(S.clock)} [emerg] ${pid}#${pid}: ${conf.error}`);
  if (verb !== 'reload') record(S, host, name, 'nginx', `nginx: configuration file ${MAIN} test failed`);
  ctx.err(`Job for ${name} failed${verb === 'reload' ? '' : ' because the control process exited with error code'}.\nSee "systemctl status ${name}" and "journalctl -xeu ${name}" for details.\n`);
  return 1;
}
export const services = (host) => [
  ...(host.lb ? [{ names: ['nginx.service'], active: running(host, 'nginx'), run: (...given) => service('nginx', ...given) }] : []),
  ...(host.site ? [{ names: ['krypta-web.service'], active: running(host, 'web'), run: (...given) => service('web', ...given) }] : []),
];

/** Po restartu stroje systemd obě služby zase pustí, nginx s tím, co je zrovna na disku. */
export function reboot(ctx, args) {
  const { S, H: host } = ctx;
  if (ctx.user === 'root' && host.lb) halt(S, host);
  try { return restartServer(ctx, args); } finally {
    if (ctx.user === 'root') {
      if (host.lb) launch(S, host);
      if (host.site) startSite(S, host);
    }
  }
}
/** `ss` vypisuje porty z `host.web`, tak mu je před výpisem srovná podle toho, co opravdu běží. */
export function ss(ctx, args) {
  const { H: host } = ctx;
  const open = [...(host.lb ? loaded(host)?.sites ?? [] : []).flatMap(({ listen }) => listen).map(({ ip, port }) => ({ port, bind: ip, name: 'nginx', body: '' })), ...(host.site && running(host, 'web') ? [{ port: host.site.port, bind: host.priv, name: 'krypta-web', body: '' }] : [])];
  if (host.lb ?? host.site) host.web = open.filter((one, i) => open.findIndex(({ port, bind }) => port === one.port && bind === one.bind) === i);
  return sockets(ctx, args);
}

const PEER = { fails: 'number', accessed: 'number', checked: 'number', current: 'number', effective: 'number', open: ['number'] };
/** Je v uloženém světě celý balancer i weby za ním? */
export const whole = ({ hosts }, model) => Object.entries(model.hosts).every(([name, { lb, site }]) => {
  const { [name]: host } = hosts;
  if (site && host?.site?.port !== site.port) return false;
  if (!lb) return true;
  return fits({ files: each('string'), pid: 'number', serial: 'number', failed: 'boolean', peers: each([PEER]), given: [{ from: 'string', by: 'string', dodged: 'boolean' }], late: [{ at: 'number', path: 'string', line: 'string' }] }, host?.lb) && typeof host.nextPid === 'number'
    && (!running(host, 'nginx') || (!parse(host.lb.files, own(host)).error && host.procs.some(({ part, pid }) => part === 'nginx:worker' && typeof pid === 'number')));
});
