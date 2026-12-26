// Síť: ssh, scp, curl, ping, dig, ip, ss a zónový soubor DNS.
import * as vfs from './fs.js';
import { Exit, makeContext, runText } from './shell.js';
import { PORT, ZONE, DOMAIN, answers, appOf, balancerBackends, diskFull, hears, hostByAddress, listensOutside, resolveName, stamp } from './world.js';
import { hangup, noteLog, reboot } from './services.js';

/** Nastavení z ~/.ssh/config: první nalezená hodnota platí, jako u skutečného ssh. */
export function sshConfig(S, name) {
  const found = {};
  let active = false;
  for (const raw of (S.hosts.notebook.fs['/home/dev/.ssh/config']?.c ?? '').split('\n')) {
    const [key, ...rest] = raw.trim().split(/[\s=]+/);
    if (!key || key.startsWith('#')) continue;
    if (key.toLowerCase() === 'host') {
      active = rest.some((p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(name));
    } else if (active && found[key.toLowerCase()] === undefined) found[key.toLowerCase()] = rest.join(' ');
  }
  return found;
}

/** Najde cíl ssh a ověří, že se na něj dá přihlásit. Vrací { host, user } nebo { error }. */
export function sshTarget(ctx, target, explicitUser) {
  const { S } = ctx;
  const at = target.lastIndexOf('@');
  const name = target.slice(at + 1);
  const config = ctx.host === 'notebook' ? sshConfig(S, name) : {};
  const user = at > 0 ? target.slice(0, at) : explicitUser ?? config.user ?? ctx.login;
  const address = config.hostname ?? name;
  // Jména serverů zná notebook jen z ~/.ssh/config nebo z DNS, servery mezi sebou je mají v /etc/hosts.
  const numeric = /^\d+\.\d+\.\d+\.\d+$/.test(address);
  const host = numeric || ctx.host !== 'notebook' ? hostByAddress(S, address) : hostByAddress(S, resolveName(S, address)?.ip ?? '');
  if (!host) return { error: `ssh: Could not resolve hostname ${address}: Name or service not known` };
  if (!host.up || (ctx.host === 'notebook' && address === host.priv)) return { error: `ssh: connect to host ${address} port 22: Connection timed out` };
  if (host.role === undefined) return { error: `ssh: connect to host ${address} port 22: Connection refused` };
  return { host, user, address, denied: ctx.host !== 'notebook' || user !== 'deploy' ? `${user}@${address}: Permission denied (publickey).` : null };
}

export function trust(S, host) {
  host.known = true;
  const file = S.hosts.notebook.fs['/home/dev/.ssh/known_hosts'];
  if (file?.t === 'f' && !file.c.includes(`${host.ip} `)) file.c += `${host.ip} ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${host.name.replace('-', '')}\n`;
}

export function ssh(ctx, args) {
  const { S } = ctx;
  const options = {};
  let user;
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i += 1) {
    const flag = args[i].slice(0, 2);
    if (!'poliJFLREb'.includes(flag[1])) continue;
    const value = args[i].length > 2 ? args[i].slice(2) : args[(i += 1)];
    if (flag === '-o') {
      const [key, ...rest] = (value ?? '').split(/[=\s]/);
      options[key.toLowerCase()] = rest.join('=').toLowerCase();
    } else if (flag === '-l') user = value;
    else if (flag === '-p' && value !== '22') {
      ctx.err(`ssh: connect to host ${args.at(-1)} port ${value}: Connection refused\n`);
      return 255;
    }
  }
  const target = args[i];
  if (!target) {
    ctx.err('usage: ssh [uživatel@]server [příkaz]\n');
    return 255;
  }
  const found = sshTarget(ctx, target, user);
  if (found.error) {
    ctx.err(`${found.error}\n`);
    return 255;
  }
  const command = args.slice(i + 1).join(' ');
  const { host } = found;
  if (!host.known && ctx.host === 'notebook') {
    if (['accept-new', 'no'].includes(options.stricthostkeychecking)) {
      trust(S, host);
      ctx.err(`Warning: Permanently added '${found.address}' (ED25519) to the list of known hosts.\n`);
    } else if (ctx.tty && !ctx.scripted && options.batchmode !== 'yes') {
      ctx.err(`The authenticity of host '${found.address}' can't be established.\nED25519 key fingerprint is SHA256:${fingerprint(host.name)}.\nThis key is not known by any other names.\n`);
      ctx.mode = { type: 'hostkey', host: host.name, user: found.user, command, prompt: 'Are you sure you want to continue connecting (yes/no/[fingerprint])? ' };
      return 0;
    } else {
      ctx.err('Host key verification failed.\n');
      return 255;
    }
  }
  return enter(ctx, host, found, command);
}

/** Vymyšlený, ale pro každý server stálý otisk klíče. */
function fingerprint(name) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let value = 7;
  let text = '';
  for (let i = 0; i < 43; i += 1) {
    value = (Math.imul(value ^ name.charCodeAt(i % name.length), 16777619) + i) >>> 0;
    text += letters[(value >>> 9) % letters.length];
  }
  return text;
}

export function enter(ctx, host, { user, denied, address }, command) {
  const { S } = ctx;
  if (denied ?? (user !== 'deploy' ? `${user}@${address ?? host.ip}: Permission denied (publickey).` : null)) {
    ctx.err(`${denied ?? `${user}@${address ?? host.ip}: Permission denied (publickey).`}\n`);
    S.facts.sshDenied = ctx.host === 'notebook' ? user : S.facts.sshDenied;
    return 255;
  }
  if (command) {
    ctx.budget.reached.push(host.name);
    const remote = makeContext(S, { host: host.name, user, emit: ctx.emit, budget: ctx.budget });
    return runText(remote, command);
  }
  if (!ctx.tty || ctx.scripted) {
    ctx.err('simulátor: ve skriptu dej ssh rovnou příkaz, třeba ssh vps-01 \'uptime\'\n');
    return 255;
  }
  S.nextSid += 1;
  S.shell.push({ host: host.name, user, cwd: `/home/${user}`, sid: S.nextSid });
  ctx.out(`Welcome to Ubuntu 24.04 LTS (${host.name})\nLast login: ${stamp(S.clock)} from 198.51.100.7\n`);
  ctx.mode = { type: 'session' };
  return 0;
}

/** Odhlášení. Program na pozadí po slušném `exit` běží dál, shell mu SIGHUP neposílá. */
export function leave(ctx) {
  const { S } = ctx;
  if (S.shell.length < 2) {
    ctx.err('simulátor: tohle je tvůj notebook, z něj není kam odejít\n');
    return 1;
  }
  const frame = S.shell.pop();
  for (const proc of S.hosts[frame.host].procs) if (proc.sid === frame.sid && proc.via === 'ssh') proc.via = 'nohup';
  ctx.out(`logout\nConnection to ${S.hosts[frame.host].ip} closed.\n`);
  ctx.mode = { type: 'session' };
  return 0;
}

/** Spadlé spojení: jádro pošle SIGHUP a s ním skončí všechno, co na relaci viselo. */
export function dropSessions(S) {
  for (const host of Object.values(S.hosts)) hangup(S, host);
  S.shell = [S.shell[0]];
}

/** `sudo reboot`: server naběhne jen s tím, co má zapnutý start, a všechna spojení na něj spadnou. */
export function restartServer(ctx) {
  const { S, H: host } = ctx;
  if (ctx.user !== 'root') {
    ctx.err('Call to Reboot failed: Interactive authentication required.\n');
    return 1;
  }
  const at = S.shell.findIndex((frame) => frame.host === host.name);
  if (at > 0) for (const gone of S.shell.splice(at)) hangup(S, S.hosts[gone.host], (proc) => proc.sid === gone.sid);
  reboot(S, host);
  S.clock += 30;
  S.shell.at(-1).last = 255;
  ctx.err(`Connection to ${host.ip} closed by remote host.\n`);
  throw new Exit(255);
}

export function scp(ctx, args) {
  const strange = args.find((a) => a.startsWith('-') && !/^-[pqCv]+$/.test(a));
  if (strange) {
    ctx.err(`simulátor: scp neumí volbu ${strange}, nic se nezkopírovalo\n`);
    return 1;
  }
  const words = args.filter((a) => !a.startsWith('-'));
  if (words.length !== 2) {
    ctx.err('usage: scp ODKUD KAM, vzdálená cesta je server:/cesta\n');
    return 1;
  }
  const side = (text) => {
    const match = /^([^/:]+):(.*)$/.exec(text);
    if (!match) return { fs: ctx.fs, user: ctx.user, path: ctx.path(text) };
    const found = sshTarget(ctx, match[1]);
    if (found.error || found.denied) return { error: found.error ?? found.denied };
    if (!found.host.known) return { error: 'Host key verification failed.' };
    return { fs: found.host.fs, user: found.user, path: vfs.resolve(`/home/${found.user}`, match[2] || '.', `/home/${found.user}`), host: found.host };
  };
  const [from, to] = words.map(side);
  if (from.error || to.error) {
    ctx.err(`${from.error ?? to.error}\nscp: Connection closed\n`);
    return 255;
  }
  try {
    if (from.fs[from.path]?.t === 'd') throw new vfs.FsError('not a regular file');
    const target = to.fs[to.path]?.t === 'd' ? `${to.path === '/' ? '' : to.path}/${vfs.base(from.path)}` : to.path;
    const content = vfs.read(from.fs, from.path, from.user);
    noteLog(ctx.S, from.host ?? ctx.H, from.path);
    vfs.write(to.fs, target, content, to.user);
    ctx.out(`${vfs.base(from.path).padEnd(40)} 100% ${String(content.length).padStart(5)}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    ctx.err(`scp: ${words.join(' → ')}: ${error.message}\n`);
    return 1;
  }
}

// ---------------------------------------------------------------- dotazy po síti

/** Kam a jak se jde spojit z daného stroje: { host } nebo { fail: "dns" | "timeout" }. */
function reach(ctx, name) {
  const { S } = ctx;
  if (['localhost', '127.0.0.1'].includes(name)) return { host: ctx.H, local: true, ip: '127.0.0.1' };
  const numeric = /^\d+\.\d+\.\d+\.\d+$/.test(name);
  const ip = numeric ? name : resolveName(S, name)?.ip ?? (ctx.host === 'notebook' ? sshConfig(S, name).hostname : hostByAddress(S, name)?.priv);
  if (!ip) return { fail: 'dns' };
  const host = hostByAddress(S, ip);
  if (!host || !host.up || (ip === host.priv && ctx.host === 'notebook')) return { fail: 'timeout', ip };
  return { host, ip, local: host === ctx.H };
}

function answer(S, host, port, address) {
  const app = appOf(host);
  if (app?.port === port && hears(host, address)) {
    if (diskFull(host)) return { code: 503, text: 'Service Unavailable', body: '{"status":"chyba","duvod":"No space left on device"}' };
    return { code: 200, text: 'OK', body: `{"status":"ok","verze":"${app.ver}","server":"${host.name}"}` };
  }
  if (host.nginx?.active) {
    const ports = Object.values(host.nginx.loaded).flatMap((c) => c.servers.map((s) => s.port));
    if (ports.includes(port)) {
      if (port !== PORT) return { code: 200, text: 'OK', body: 'nginx' };
      const alive = (balancerBackends(S, host) ?? []).filter(answers);
      if (!alive.length) return { code: 502, text: 'Bad Gateway', body: '<h1>502 Bad Gateway</h1>' };
      S.turn = ((S.turn ?? -1) + 1) % alive.length;
      return answer(S, alive[S.turn].host, PORT, alive[S.turn].address);
    }
    if (port === 80) return { code: 200, text: 'OK', body: 'Welcome to nginx!' };
  }
  return null;
}

export function curl(ctx, args) {
  const { S } = ctx;
  let url;
  const flags = new Set();
  for (let i = 0; i < args.length; i += 1) {
    if (['-o', '-w', '-m', '--max-time', '--connect-timeout', '-H', '-X', '--output'].includes(args[i])) i += 1;
    else if (args[i].startsWith('--')) flags.add(args[i]);
    else if (args[i].startsWith('-')) for (const c of args[i].slice(1)) flags.add(c);
    else url = args[i];
  }
  const match = /^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url ?? '');
  if (!match) {
    ctx.err("curl: try 'curl --help' for more information\n");
    return 2;
  }
  const port = Number(match[3] ?? (match[1] === 'https' ? 443 : 80));
  const target = reach(ctx, match[2]);
  if (target.fail === 'dns') {
    ctx.err(`curl: (6) Could not resolve host: ${match[2]}\n`);
    return 6;
  }
  if (target.fail) {
    ctx.err(`curl: (28) Failed to connect to ${match[2]} port ${port} after 5000 ms: Timeout was reached\n`);
    return 28;
  }
  const got = answer(S, target.host, port, target.ip);
  if (!got) {
    if (target.host.role === 'app' && port === PORT && !appOf(target.host)) S.facts.seenDown = true;
    ctx.err(`curl: (7) Failed to connect to ${match[2]} port ${port} after 1 ms: Couldn't connect to server (Connection refused)\n`);
    return 7;
  }
  if (target.host.role === 'app' && got.code === 200) S.facts[`curl:${ctx.host}:${target.host.name}`] = true;
  if (target.host.role === 'app' && got.code === 503) S.facts[`disk:${target.host.name}`] = true;
  if (flags.has('I') || flags.has('i') || flags.has('v') || flags.has('--head')) ctx.out(`HTTP/1.1 ${got.code} ${got.text}\ncontent-type: application/json\n\n`);
  if (!flags.has('I') && !flags.has('--head')) ctx.out(`${got.body}\n`);
  return flags.has('f') && got.code >= 400 ? 22 : 0;
}

export function ping(ctx, args) {
  const name = args.filter((a, i) => !a.startsWith('-') && !['-c', '-W', '-i'].includes(args[i - 1]))[0];
  if (!name) {
    ctx.err('ping: usage error: Destination address required\n');
    return 2;
  }
  const target = reach(ctx, name);
  if (target.fail === 'dns') {
    ctx.err(`ping: ${name}: Name or service not known\n`);
    return 2;
  }
  ctx.out(`PING ${name} (${target.ip}) 56(84) bytes of data.\n`);
  if (target.fail) {
    ctx.out(`\n--- ${name} ping statistics ---\n3 packets transmitted, 0 received, 100% packet loss\n`);
    return 1;
  }
  const time = target.local ? '0.04' : ctx.host === 'notebook' ? '12.4' : '0.41';
  for (let n = 1; n < 4; n += 1) ctx.out(`64 bytes from ${target.ip}: icmp_seq=${n} ttl=57 time=${time} ms\n`);
  ctx.out(`\n--- ${name} ping statistics ---\n3 packets transmitted, 3 received, 0% packet loss\n`);
  return 0;
}

export function dig(ctx, args) {
  const { S } = ctx;
  const short = args.includes('+short');
  const at = args.find((a) => a.startsWith('@'));
  const name = args.find((a) => !/^[@+-]/.test(a) && !/^(A|AAAA|MX|TXT|NS|CNAME|ANY)$/i.test(a))?.replace(/\.$/, '');
  if (!name) {
    ctx.out('dig: zadej jméno, třeba dig play.krypta.example\n');
    return 0;
  }
  const direct = at === `@ns1.${DOMAIN}`;
  if (at && !direct && !/^@(1\.1\.1\.1|8\.8\.8\.8|9\.9\.9\.9)$/.test(at)) {
    ctx.out(`;; no servers could be reached (${at})\n`);
    return 9;
  }
  const record = !direct ? resolveName(S, name) : Object.hasOwn(S.dns.records, name) ? S.dns.records[name] : null;
  if (!record) {
    if (!short) ctx.out(`;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN\n;; QUESTION SECTION:\n;${name}.\t\tIN\tA\n`);
    return 0;
  }
  if (short) ctx.out(`${record.ip}\n`);
  else {
    ctx.out(`;; ->>HEADER<<- opcode: QUERY, status: NOERROR\n;; ANSWER SECTION:\n${name}.\t${Math.max(1, Math.round(record.ttl))}\tIN\tA\t${record.ip}\n\n`);
    ctx.out(direct ? `;; SERVER: ns1.${DOMAIN} (autoritativní server, odpověď rovnou ze zóny)\n` : ';; SERVER: 127.0.0.53 (resolver, odpověď může být z cache)\n');
  }
  return 0;
}

export function ip(ctx, args) {
  const { H: host } = ctx;
  const what = args.find((a) => !a.startsWith('-')) ?? '';
  if (/^a(ddr(ess)?)?$/.test(what)) {
    ctx.out('1: lo: <LOOPBACK,UP>\n    inet 127.0.0.1/8 scope host lo\n');
    ctx.out(`2: eth0: <BROADCAST,MULTICAST,UP>\n    inet ${host.ip}/24 scope global eth0\n`);
    if (host.priv) ctx.out(`3: eth1: <BROADCAST,MULTICAST,UP>\n    inet ${host.priv}/24 scope global eth1\n`);
    return 0;
  }
  if (/^r(oute)?$/.test(what)) {
    ctx.out(`default via ${host.ip.replace(/\d+$/, '1')} dev eth0\n`);
    if (host.priv) ctx.out(`10.0.0.0/24 dev eth1 proto kernel scope link src ${host.priv}\n`);
    return 0;
  }
  ctx.err('ip: umí tady jen `ip addr` a `ip route`\n');
  return 1;
}

export function ss(ctx, args) {
  const { H: host } = ctx;
  const flags = args.join('');
  const owner = (text) => (flags.includes('p') ? `users:(("${text}"))` : '');
  const rows = [['LISTEN', '0.0.0.0:22', '0.0.0.0:*', owner('sshd')]];
  const app = appOf(host);
  if (host.role === undefined) rows.length = 0;
  if (app) {
    rows.push(['LISTEN', `${app.bind}:${app.port}`, '0.0.0.0:*', owner(`krypta-server",pid=${app.pid}`)]);
    if (!flags.includes('l') && listensOutside(host)) for (let n = 4; n < 7; n += 1) rows.push(['ESTAB', `${host.ip}:${app.port}`, `198.51.100.${n * 9}:5${n}210`, '']);
  }
  if (host.nginx?.active) {
    const ports = new Set([80, ...Object.values(host.nginx.loaded).flatMap((c) => c.servers.map((s) => s.port))]);
    for (const port of ports) rows.push(['LISTEN', `0.0.0.0:${port}`, '0.0.0.0:*', owner('nginx')]);
  }
  ctx.out('State   Local Address:Port      Peer Address:Port   Process\n');
  for (const [state, local, peer, process] of rows) ctx.out(`${state.padEnd(7)} ${local.padEnd(23)} ${peer.padEnd(19)} ${process}\n`);
  if (!app && host.role === 'app') ctx.S.facts.seenDown = true;
  return 0;
}

// ---------------------------------------------------------------- DNS zóna

export function parseZone(text) {
  const records = {};
  let ttl = 3600;
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/;.*$/, '').trimEnd();
    if (!line.trim()) continue;
    const words = line.trim().split(/\s+/);
    if (words[0] === '$TTL') {
      ttl = Number(words[1]);
      if (!Number.isInteger(ttl)) return { error: `řádek ${index + 1}: $TTL není číslo` };
      continue;
    }
    if (words[0] === '$ORIGIN') continue;
    const name = words.shift();
    const own = /^\d+$/.test(words[0]) ? Number(words.shift()) : ttl;
    if (words[0]?.toUpperCase() === 'IN') words.shift();
    const type = words.shift()?.toUpperCase();
    if (!['A', 'NS', 'MX', 'TXT', 'CNAME'].includes(type) || !words.length) return { error: `řádek ${index + 1}: tomuhle záznamu nerozumím` };
    if (type !== 'A') continue;
    const parts = words[0].split('.');
    if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return { error: `řádek ${index + 1}: „${words[0]}“ není IPv4 adresa` };
    const full = name === '@' ? DOMAIN : name.endsWith('.') ? name.slice(0, -1) : `${name}.${DOMAIN}`;
    records[full] = { ip: words[0], ttl: own };
  }
  return { records };
}

/** Zónový soubor se zveřejní, jakmile se změní, ať ho přepsal editor, sed nebo přesměrování. */
export function syncZone(S, tell) {
  const text = vfs.textAt(S.hosts.notebook.fs, ZONE);
  if (text === undefined || text === S.dns.source) return;
  S.dns.source = text;
  tell(`${publishZone(S)}\n`);
}

/** Déle než den si odpověď nenechávají ani skutečné resolvery (výchozí strop programu unbound). */
const CACHE_LIMIT = 86400;

/** Uložený zónový soubor se zveřejní hned. Staré odpovědi ale žijí v cache, dokud nevyprší jejich TTL. */
function publishZone(S) {
  const parsed = parseZone(S.dns.source);
  if (parsed.error) return `DNS: zóna se nezveřejnila, ${parsed.error}. Platí dál stará.`;
  for (const [name, old] of Object.entries(S.dns.records)) {
    const cached = S.dns.cache[name];
    if (parsed.records[name]?.ip !== old.ip && !(cached && cached.until > S.clock)) S.dns.cache[name] = { ip: old.ip, until: S.clock + Math.min(old.ttl, CACHE_LIMIT) };
  }
  S.dns.records = parsed.records;
  return `DNS: zóna ${DOMAIN} je zveřejněná. Kdo má starou odpověď v cache, uvidí změnu až po vypršení TTL.`;
}
