// Svět hry: stroje, vzdálený repozitář, DNS a výpočet provozu. Všechno je prostý JSON.
import { base, dir, file } from './fs.js';

export const GB = 1024 ** 3;
export const DOMAIN = 'krypta.example';
export const GAME_NAME = `play.${DOMAIN}`;
export const REPO_URL = 'https://git.example.com/krypta/server.git';
export const APP = '/home/deploy/apps/server';
export const LOG_ROTATE = '/etc/logrotate.d';
export const NGINX_CONF = '/etc/nginx/conf.d';
export const NGINX_MAIN = '/etc/nginx/nginx.conf';
export const NGINX_DEFAULT = `user www-data;
events { worker_connections 4096; }
http {
    include ${NGINX_CONF}/*.conf;
}
`;
export const ZONE = `/home/dev/dns/${DOMAIN}.zone`;
export const PORT = 8080;
/** Co zabírá na serveru systém a o kolik za noc naroste podrobný log verze 1.2. */
export const SYSTEM_DISK = 6.4 * GB;
export const NIGHT_LOG = 12 * GB;
export const START_CLOCK = Date.UTC(2027, 0, 8, 20, 0, 0) / 1000;

const START_SCRIPT = `#!/usr/bin/env bash
# Spustí server hry Krypta Online.
# Pozor: ./krypta-server hledá v aktuální složce, takže skript musí běžet ze složky hry.
exec ./krypta-server --port ${PORT}
`;

const README = `# Krypta Online – server hry

## Spuštění

    ./start.sh

Když to hlásí "Permission denied", chybí skriptu právo ke spuštění.

## Dobré vědět

- Hra poslouchá na TCP portu ${PORT}.
- Log píše do logs/server.log.
- Volitelné nastavení je v config.ini (bind, port). Bez něj poslouchá na 0.0.0.0:${PORT}.
- Verze je v souboru VERSION. Běžící proces drží verzi, se kterou se spustil.
`;

export function appFiles(version, changelog) {
  return {
    'README.md': README,
    'CHANGELOG.md': changelog,
    VERSION: `${version}\n`,
    'start.sh': START_SCRIPT,
    'krypta-server': '(binární soubor serveru hry)\n',
    '.gitignore': 'logs/\nconfig.ini\n',
  };
}

export const CHANGELOG_10 = '# Změny\n\n## 1.0\n- první verze, funguje minimálně u mě\n';
export const NEWS_11 = '\n## 1.1\n- boss v kryptě už nepadá skrz podlahu\n';
export const NEWS_12 = '\n## 1.2\n- oprava duplikace zlata\n- podrobnější log (Kuba: pak to vypnu)\n';

const linuxTree = (host) => ({
  '/': dir(), '/etc': dir(), '/etc/hostname': file(`${host}\n`), '/home': dir(), '/root': dir('root', 0o700),
  '/tmp': dir('root', 0o777), '/usr': dir(), '/usr/bin': dir(), '/var': dir(), '/var/log': dir(),
});

function machine(name, extra) {
  return {
    name, up: true, fs: linuxTree(name), procs: [], units: {}, journal: [], git: {}, nginx: null, leaked: 0,
    known: false, nextPid: 1204, ...extra,
  };
}

const SSH_CONFIG_HEAD = '# Zkratky pro ssh. Díky nim stačí psát `ssh vps-01`.\n';
/** Zkratka serveru pro ~/.ssh/config. */
export const sshEntry = (name, ip) => `\nHost ${name}\n    HostName ${ip}\n    User deploy\n`;

function notebook() {
  const host = machine('notebook', { ip: '192.168.1.20', user: 'dev', known: true });
  Object.assign(host.fs, {
    '/home/dev': dir('dev'),
    '/home/dev/.ssh': dir('dev', 0o700),
    '/home/dev/.ssh/id_ed25519': file('(Tady by byl tvůj soukromý klíč. Simulátor žádný opravdový nemá. Z notebooku nikdy neodchází.)\n', 'dev', 0o600),
    '/home/dev/.ssh/id_ed25519.pub': file('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKryptaOnlineVerejnyKlic dev@notebook\n', 'dev'),
    '/home/dev/.ssh/config': file(SSH_CONFIG_HEAD + sshEntry('vps-01', '203.0.113.11'), 'dev', 0o600),
    '/home/dev/.ssh/known_hosts': file('', 'dev', 0o600),
    '/home/dev/poznamky.txt': file(`Server od poskytovatele:
  jméno:    vps-01
  adresa:   203.0.113.11
  uživatel: deploy (přihlášení SSH klíčem, heslo není)

Kód hry:
  ${REPO_URL}
`, 'dev'),
  });
  return host;
}

export function server(name, number) {
  const host = machine(name, {
    ip: `203.0.113.${number}`, priv: `10.0.0.${number}`, user: 'deploy', capacity: 500, disk: 40, price: 20, role: 'app',
  });
  Object.assign(host.fs, {
    '/home/deploy': dir('deploy'),
    '/etc/systemd': dir(), '/etc/systemd/system': dir(), [LOG_ROTATE]: dir(),
    [`${LOG_ROTATE}/apt`]: file('/var/log/apt/history.log {\n    monthly\n    rotate 12\n    compress\n    missingok\n}\n'),
  });
  return host;
}

export function balancer() {
  const host = server('lb-01', 5);
  Object.assign(host, { role: 'lb', price: 10 });
  Object.assign(host.fs, {
    '/etc/nginx': dir(), [NGINX_CONF]: dir(),
    [NGINX_MAIN]: file(NGINX_DEFAULT),
  });
  host.nginx = { active: true, enabled: true, loaded: {} };
  return host;
}

export function addHost(S, host) {
  S.hosts[host.name] = host;
  const config = S.hosts.notebook.fs['/home/dev/.ssh/config'];
  if (config?.t === 'f' && !new RegExp(`^Host ${host.name}$`, 'm').test(config.c)) config.c += sshEntry(host.name, host.ip);
}

/** Další server jako kopie disku a služeb jiného serveru, tak jak to umí snapshot u poskytovatele. */
export function snapshot(S, from, name, number) {
  const source = S.hosts[from];
  const host = server(name, number);
  host.fs = { ...structuredClone(source.fs), '/etc/hostname': file(`${name}\n`) };
  host.git = structuredClone(source.git);
  host.units = structuredClone(source.units);
  for (const node of Object.values(host.fs)) {
    if (node.size !== undefined) node.size = 40_000;
    delete node.mine; // kopii vyrobil poskytovatel, v inventáři stačí originál
  }
  // Nový server má jinou adresu. Kdyby v nastavení hry zůstala stará, nešlo by na ní naslouchat.
  for (const [path, node] of Object.entries(host.fs)) if (node.t === 'f' && base(path) === 'config.ini') node.c = node.c.replaceAll(source.ip, host.ip).replaceAll(source.priv, host.priv);
  addHost(S, host);
  return host;
}

/** Verze uloženého postupu. Zvedne se, když starý postup nejde načíst do nové podoby světa. */
export const SAVE_VERSION = 3;

export function newWorld(seed = 1) {
  const S = {
    v: SAVE_VERSION, seed, clock: START_CLOCK, day: 1, money: 300, demand: 0,
    hosts: { notebook: notebook() },
    remote: { commits: [{ hash: 'a41c0de', msg: 'První verze serveru', files: appFiles('1.0', CHANGELOG_10) }] },
    dns: { records: { [GAME_NAME]: { ip: '203.0.113.11', ttl: 300 } }, cache: {} },
    shell: [{ host: 'notebook', user: 'dev', cwd: '/home/dev', sid: 1 }], nextSid: 2,
    history: [], term: [], facts: {}, discord: [], work: 0,
    mode: null, mission: 'm1', stage: 'intro', steps: {}, stars: {}, hints: {}, skills: {}, choices: {}, nights: [], achievements: {},
  };
  addHost(S, server('vps-01', 11));
  return S;
}

// ---------------------------------------------------------------- stav strojů

export const gameHosts = (S) => Object.values(S.hosts).filter((h) => h.role === 'app');
export const appOf = (host) => host.procs.find((p) => p.app === 'krypta');

export function diskUsed(host) {
  let bytes = SYSTEM_DISK + (host.leaked ?? 0);
  for (const node of Object.values(host.fs)) if (node.t === 'f') bytes += node.size ?? node.c.length;
  return Math.min(bytes, host.disk * GB);
}
export const diskPercent = (host) => (host.disk ? Math.round((diskUsed(host) / (host.disk * GB)) * 100) : 0);
export const diskFull = (host) => diskPercent(host) >= 100;

/** Slyší hra na téhle adrese? Na 0.0.0.0 slyší všude, jinak jen tam, kam je přivázaná. */
export function hears(host, address) {
  const app = appOf(host);
  return Boolean(app) && (['0.0.0.0', '::'].includes(app.bind) || app.bind === address);
}
export const listensOutside = (host) => hears(host, host.ip) || hears(host, host.priv);
/** Server hru opravdu obsluhuje: běží, naslouchá zvenku a má kam zapisovat. */
export const serves = (host) => host.up && listensOutside(host) && appOf(host).port === PORT && !diskFull(host);

/**
 * Soubory, které hráč napsal. Čtou se rovnou z disků, takže nezastarají. Klíče a logy hry sem nepatří.
 * Co je na víc strojích na stejném místě a stejné, je v seznamu jednou; `hosts` říká, kde všude.
 */
export function inventory(S) {
  const found = new Map();
  for (const host of Object.values(S.hosts)) {
    for (const [path, node] of Object.entries(host.fs)) {
      if (!node.mine || node.t !== 'f' || node.size !== undefined || node.log !== undefined || path.includes('/.ssh/')) continue;
      const key = `${path}\n${node.c}`;
      if (found.has(key)) found.get(key).hosts.push(host.name);
      else found.set(key, { host: host.name, hosts: [host.name], path, name: base(path), content: node.c });
    }
  }
  return [...found.values()];
}

export function hostByAddress(S, address) {
  return Object.values(S.hosts).find((h) => h.name === address.toLowerCase() || h.ip === address || (h.priv && h.priv === address));
}

/** Adresa, na kterou teď hráče posílá DNS: z cache, dokud nevyprší TTL. */
export function resolveName(S, name) {
  const key = name.toLowerCase();
  const cached = Object.hasOwn(S.dns.cache, key) ? S.dns.cache[key] : null;
  if (cached && cached.until > S.clock) return { ip: cached.ip, ttl: cached.until - S.clock, cached: true };
  const record = Object.hasOwn(S.dns.records, key) ? S.dns.records[key] : null;
  return record ? { ip: record.ip, ttl: record.ttl, cached: false } : null;
}

/** Kde server v nginxu naslouchá. Postup uložený starší verzí hry zná jen port. */
const listensOn = (site) => site.listen ?? [{ ip: '*', port: site.port }];
/** Všechny adresy a porty, na kterých nginx opravdu poslouchá. */
export const listening = (host) => Object.values(host.nginx.loaded).flatMap((conf) => conf.servers.flatMap(listensOn));

/** Blok server, který dotaz na danou adresu a port obslouží: podle jména hry, výchozí, jinak první. */
export function siteOn(host, port, address) {
  const fits = (at) => at.port === port && ['*', address].includes(at.ip);
  const all = Object.values(host.nginx.loaded).flatMap((conf) => conf.servers).filter((site) => listensOn(site).some(fits));
  return all.find((site) => site.names?.some((name) => name.toLowerCase() === GAME_NAME)) ?? all.find((site) => listensOn(site).some((at) => fits(at) && at.first)) ?? all[0] ?? null;
}

/** Herní servery, kterým load balancer předává hráče, i s adresou, na kterou se k nim připojuje. */
export function balancerBackends(S, host, port = PORT, at = host?.ip) {
  if (!host?.nginx?.active || !host.up) return null;
  const site = siteOn(host, port, at);
  if (!site?.target || site.status) return null;
  if (site.secure) return []; // hra šifrované spojení nezná
  const upstreams = Object.assign({}, ...Object.values(host.nginx.loaded).map((conf) => conf.upstreams));
  const list = Object.hasOwn(upstreams, site.target) ? upstreams[site.target].servers : [site.target];
  const found = list.map((entry) => {
    const { target, backup = false } = typeof entry === 'string' ? { target: entry } : entry;
    const [address, own] = target.split(':');
    const backend = hostByAddress(S, address);
    if (backend?.role !== 'app' || Number(own ?? 80) !== PORT) return null;
    return { host: backend, address: /^[\d.]+$/.test(address) ? address : backend.priv, backup }; // jména zná datacentrum jako vnitřní adresy
  }).filter(Boolean);
  return found.filter((one, index) => found.findIndex((other) => other.host === one.host) === index);
}

/** Servery, mezi které se dotazy opravdu střídají. Záložní (backup) dostane slovo, až když žádný jiný neodpovídá. */
export function inTurn(backends) {
  const alive = backends.filter(answers);
  return alive.some(({ backup }) => !backup) ? alive.filter(({ backup }) => !backup) : alive;
}

/** Odpovídá server load balanceru? S plným diskem ano, jen chybou, takže hráče dostává dál. */
const answers = ({ host, address }) => host.up && hears(host, address) && appOf(host).port === PORT;

/** Kdo teď hraje, kdo čeká a jak moc jsou servery zatížené. */
export function traffic(S) {
  const demand = S.demand;
  // Hráč jde z internetu, takže dosáhne jen na veřejnou adresu serveru.
  const address = resolveName(S, GAME_NAME)?.ip;
  const entry = Object.values(S.hosts).find((h) => h.role && h.ip === address);
  const empty = { demand, players: 0, queue: demand, latency: 0, entry: entry?.name ?? null, load: {}, backends: [], failing: 0, reachable: false };
  if (!entry || !entry.up) return empty;
  const backends = entry.role === 'lb' ? balancerBackends(S, entry) ?? [] : [{ host: entry, address }];
  const alive = inTurn(backends).map(({ host }) => host);
  const names = backends.map(({ host }) => host.name);
  if (!alive.length) return { ...empty, backends: names };
  const share = Math.min(demand, S.limit ?? demand) / alive.length;
  const load = {};
  let players = 0;
  let failing = 0;
  for (const host of alive) {
    load[host.name] = share / host.capacity;
    if (diskFull(host)) failing += share;
    else players += Math.min(share, host.capacity);
  }
  const worst = Math.max(...alive.filter((h) => !diskFull(h)).map((h) => load[h.name]), 0);
  return {
    demand, players: Math.round(players), queue: Math.max(0, Math.round(demand - players - failing)), failing: Math.round(failing),
    latency: Math.round(worst <= 0.8 ? 24 + worst * 20 : 40 + (worst - 0.8) ** 1.5 * 2000), entry: entry.name, load,
    backends: names, reachable: players > 0,
  };
}

export const satisfaction = (S, t = traffic(S)) => {
  if (!t.demand) return 100;
  return Math.max(3, Math.round((t.players / t.demand) * 100 - Math.min(60, t.latency / 63)));
};

/** Zlehčená kopie světa na zkoušky „co kdyby“: hvězdy i noc se počítají na ní, ne na ostrém stavu. */
export const rehearsal = (S, hosts = structuredClone(S.hosts)) => ({
  ...S, hosts, term: [], history: [], discord: [], facts: { ...S.facts }, shell: structuredClone(S.shell), dns: structuredClone(S.dns), remote: { commits: [...S.remote.commits] },
});

/** Kurz: co příkaz vypisuje. Fakt z toho vznikne, až když to hráč opravdu uvidí, viz `noticed` v course.js. */
export function noteSeen(S, key, text) {
  if (!S.course) return;
  S.course.printed ??= {};
  S.course.printed[key] = `${S.course.printed[key] ?? ''}${text}\n`.slice(-20000);
}

export function stamp(clock) {
  const d = new Date(clock * 1000);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${month} ${String(d.getUTCDate()).padStart(2, '0')} ${clockText(clock, true)}`;
}
export function clockText(clock, seconds = false) {
  return new Date(clock * 1000).toISOString().slice(11, seconds ? 19 : 16);
}
