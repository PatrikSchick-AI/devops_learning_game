// Síť: ssh, scp, curl, ping, dig, ip, ss a zónový soubor DNS.
import * as vfs from './fs.js';
import { Exit, makeContext, runText } from './shell.js';
import { PORT, ZONE, DOMAIN, appOf, balancerBackends, diskFull, hears, hostByAddress, inTurn, listening, listensOutside, noteSeen, resolveName, siteOn, stamp } from './world.js';
import { hangup, noteLog, reboot } from './services.js';
import { tunnels } from './openssh.js';
import { duration } from './zone.js';
import { addressOf } from './dns.js';

/** Nastavení z ~/.ssh/config: první nalezená hodnota platí, jako u skutečného ssh. */
export function sshConfig(S, name) {
  const found = {};
  let active = true; // volby nad prvním Host platí pro všechny
  for (const raw of (S.hosts.notebook.fs['/home/dev/.ssh/config']?.c ?? '').split('\n')) {
    const [key, ...rest] = raw.trim().split(/[\s=]+/);
    if (!key || key.startsWith('#')) continue;
    if (key.toLowerCase() === 'host') {
      active = rest.some((pattern) => vfs.matches(pattern, name));
    } else if (active && found[key.toLowerCase()] === undefined) found[key.toLowerCase()] = rest.join(' ');
  }
  return found;
}

/** Najde cíl ssh a ověří, že se na něj dá přihlásit. Vrací { host, user } nebo { error }. */
function sshTarget(ctx, target, explicitUser) {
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
  return { host, user, address, strict: config.stricthostkeychecking?.toLowerCase(), denied: ctx.host !== 'notebook' || user !== 'deploy' ? `${user}@${address}: Permission denied (publickey).` : null };
}

/** Přijme ssh klíč neznámého serveru bez ptaní? Rozhoduje volba -o a po ní ~/.ssh/config. */
export const acceptsNew = (strict) => ['accept-new', 'no', 'off'].includes(strict);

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
    if (acceptsNew(options.stricthostkeychecking ?? found.strict)) {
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
    const remote = makeContext(S, { host: host.name, user, emit: ctx.emit, stdin: ctx.stdin, muted: ctx.muted, budget: ctx.budget });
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
  if (S.course) S.facts[`left:${frame.host}`] = (S.course.count += 1);
  ctx.out(`logout\nConnection to ${frame.wire?.name ?? S.hosts[frame.host].ip} closed.\n`);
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
  const policy = args.map((a, i) => /^(?:-o)?StrictHostKeyChecking[= ](\S+)$/i.exec(a.startsWith('-o') || args[i - 1] === '-o' ? a : '')?.[1]).find(Boolean)?.toLowerCase();
  args = args.filter((a, i) => !/^-o.?/.test(a) && args[i - 1] !== '-o');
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
    if (!match) return { fs: ctx.fs, user: ctx.user, path: ctx.path(text), text };
    const found = sshTarget(ctx, match[1]);
    if (found.error || found.denied) return { error: found.error ?? found.denied };
    if (!found.host.known && acceptsNew(policy ?? found.strict)) trust(ctx.S, found.host);
    if (!found.host.known) return { error: 'Host key verification failed.' };
    return { fs: found.host.fs, user: found.user, path: vfs.resolve(`/home/${found.user}`, match[2] || '.', `/home/${found.user}`, { fs: found.host.fs, user: found.user }), text: match[2], host: found.host };
  };
  const [from, to] = words.map(side);
  if (from.error || to.error) {
    ctx.err(`${from.error ?? to.error}\nscp: Connection closed\n`);
    return 255;
  }
  try {
    if (vfs.named(from.fs, from.path, from.text, from.user)?.t === 'd') throw new vfs.FsError('not a regular file');
    const target = to.fs[to.path]?.t === 'd' ? `${to.path === '/' ? '' : to.path}/${vfs.base(from.path)}` : vfs.writable(to.fs, to.path, to.text, to.user);
    const content = vfs.read(from.fs, from.path, from.user);
    noteLog(ctx.S, from.host ?? ctx.H, from.path);
    vfs.copyFile(from.fs[from.path] ?? vfs.file(content), to.fs, target, to.user, args.some((a) => /^-\w*p/.test(a)));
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
  // V misích jsou zkratky serverů pro pohodlí i jména v síti. Kurz učí, že ~/.ssh/config zná jen SSH, takže tam curl ani ping neuspějí.
  const alias = ctx.host !== 'notebook' ? hostByAddress(S, name)?.priv : S.course ? null : sshConfig(S, name).hostname;
  const ip = numeric ? name : S.dns.foreign ? addressOf(ctx, name) : resolveName(S, name)?.ip ?? alias; // lekce o DNS mají vlastní servery a cache
  if (!ip) return { fail: 'dns' };
  if (S.dns.foreign && ip.startsWith('127.')) return { host: ctx.H, local: true, ip: '127.0.0.1' };
  const host = hostByAddress(S, ip);
  if (!host || !host.up || (ip === host.priv && ctx.host === 'notebook')) return { fail: 'timeout', ip };
  return { host, ip, local: host === ctx.H };
}

/** Odpověď hry na dotaz. Zdraví hlásí jen na /health, jinak mluví vlastním protokolem. */
function gameAnswer(host, path) {
  if (path !== '/health') return path === '/' ? { code: 200, text: 'OK', body: `Krypta Online ${appOf(host).ver}. Jak se server má, řekne /health.` } : { code: 404, text: 'Not Found', body: '404 Not Found' };
  if (diskFull(host)) return { code: 503, text: 'Service Unavailable', body: '{"status":"chyba","duvod":"No space left on device"}' };
  return { code: 200, text: 'OK', body: `{"status":"ok","verze":"${appOf(host).ver}","server":"${host.name}"}` };
}

function answer(S, host, port, address, path) {
  const web = host.web?.find((one) => one.port === port && ['0.0.0.0', address].includes(one.bind));
  if (web) return { code: 200, text: 'OK', body: web.body };
  if (appOf(host)?.port === port && hears(host, address)) return gameAnswer(host, path);
  if (!host.nginx?.active) return null;
  const site = siteOn(host, port, address);
  if (!site) return port === 80 && !listening(host).length ? { code: 200, text: 'OK', body: 'Welcome to nginx!' } : null;
  if (site.status) return { code: site.status, text: site.status < 400 ? 'OK' : 'Error', body: `<h1>${site.status}</h1>` };
  if (!site.target) return { code: 404, text: 'Not Found', body: '<h1>404 Not Found</h1>' };
  const alive = inTurn(balancerBackends(S, host, port, address) ?? []);
  if (!alive.length) return { code: 502, text: 'Bad Gateway', body: '<h1>502 Bad Gateway</h1>' };
  S.turn = ((S.turn ?? -1) + 1) % alive.length;
  return gameAnswer(alive[S.turn].host, path);
}

const CURL_VALUES = { '-o': 'file', '--output': 'file', '-w': 'format', '--write-out': 'format', '-m': 'time', '--max-time': 'time', '--connect-timeout': 'time', '-H': 'header', '--header': 'header', '-X': 'method', '--request': 'method' };
const CURL_WORDS = { '--silent': 's', '--show-error': 'S', '--location': 'L', '--insecure': 'k', '--fail': 'f', '--include': 'i', '--head': 'I', '--verbose': 'v' };

/** `dial` si přináší téma s vlastní sítí: vrací { body }, nebo { error: [kód, text] }. */
export function curl(ctx, args, dial = null) {
  const { S } = ctx;
  let url;
  const flags = new Set();
  const given = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    // Zkrácený zápis jako -so soubor: poslední písmeno může chtít hodnotu.
    const last = /^-[a-zA-Z]{2,}$/.test(arg) ? `-${arg.at(-1)}` : arg;
    const letters = Object.hasOwn(CURL_WORDS, arg) ? CURL_WORDS[arg] : (/^-[a-zA-Z]+$/.test(arg) ? arg.slice(1, Object.hasOwn(CURL_VALUES, last) ? -1 : undefined) : '');
    const strange = [...letters].find((letter) => !'sSLkfiIv'.includes(letter));
    if (strange || (arg.startsWith('-') && !letters && !Object.hasOwn(CURL_VALUES, last))) {
      ctx.err(`simulátor: curl neumí volbu ${strange ? `-${strange}` : arg}\n`);
      return 2;
    }
    for (const letter of letters) flags.add(letter);
    if (Object.hasOwn(CURL_VALUES, last)) given[CURL_VALUES[last]] = args[(i += 1)] ?? '';
    else if (!arg.startsWith('-')) url = arg;
  }
  const match = /^(?:(https?):\/\/)?([^/:?]+)(?::(\d+))?(\/[^?]*)?(?:\?.*)?$/.exec(url ?? '');
  if (!match) {
    ctx.err("curl: try 'curl --help' for more information\n");
    return 2;
  }
  if (given.method && !['GET', 'HEAD'].includes(given.method)) {
    ctx.err(`simulátor: hra umí odpovídat jen na GET, ${given.method} ne\n`);
    return 2;
  }
  const [, scheme = 'http', name, , path = '/'] = match;
  const port = Number(match[3] ?? (scheme === 'https' ? 443 : 80));
  const complain = (code, text) => {
    if (!flags.has('s') || flags.has('S')) ctx.err(`curl: (${code}) ${text}\n`);
    if (given.format) ctx.out(given.format.replaceAll('%{http_code}', '000').replaceAll('\\n', '\n'));
    return code;
  };
  if (/%\{(?!http_code\})/.test(given.format ?? '')) {
    ctx.err('simulátor: curl -w umí jen %{http_code}\n');
    return 2;
  }
  const far = dial?.(name, port, { limit: given.time, whole: args.some((arg) => arg === '--max-time' || /^-[a-zA-Z]*m$/.test(arg)), ask: scheme === 'https' ? null : `${flags.has('I') ? 'HEAD' : 'GET'} ${path} HTTP/1.1` });
  if (far?.error) return complain(...far.error);
  const target = far ? { host: ctx.H } : reach(ctx, name);
  if (target.fail === 'dns') return complain(6, `Could not resolve host: ${name}`);
  if (target.fail) return complain(28, `Failed to connect to ${name} port ${port} after 5000 ms: Timeout was reached`);
  // Tunel z kurzu: na notebooku je to místní port, odpovídá ale server na druhém konci.
  const tunnel = S.course && target.local ? tunnels(S).find((one) => one.client === ctx.host && one.port === port) : null;
  const got = far ? { code: 200, text: 'OK', body: far.body } : tunnel ? answer(S, S.hosts[tunnel.host], tunnel.toPort, '127.0.0.1', path) : answer(S, target.host, port, target.ip, path);
  if (!got && tunnel) return complain(52, 'Empty reply from server');
  if (!got) {
    if (target.host.role === 'app' && port === PORT && !appOf(target.host)) S.facts.seenDown = true;
    noteSeen(S, `refused:${ctx.host}:${target.host.name}:${port}`, `curl: (7) Failed to connect to ${name} port ${port}`);
    return complain(7, `Failed to connect to ${name} port ${port} after 1 ms: Couldn't connect to server (Connection refused)`);
  }
  if (scheme === 'https') return complain(35, 'OpenSSL/3.0.13: error:0A00010B:SSL routines::wrong version number (tady se mluví http, ne https)');
  if (path === '/health' && target.host.role === 'app' && got.code === 200) S.facts[`curl:${ctx.host}:${target.host.name}`] = true;
  // Chybu 503 hráč zjistí z výpisu, nebo s -f z návratového kódu. Zahozená odpověď mu neřekla nic.
  const seen = flags.has('f') || flags.has('v') || (ctx.muted !== true && (given.file !== '/dev/null' || given.format));
  if (path === '/health' && target.host.role === 'app' && got.code === 503 && seen) S.facts[`disk:${target.host.name}`] = true;
  if (flags.has('f') && got.code >= 400) return complain(22, `The requested URL returned error: ${got.code}`);
  const head = `HTTP/1.1 ${got.code} ${got.text}\ncontent-type: ${got.body.startsWith('{') ? 'application/json' : 'text/plain'}\n\n`;
  if (flags.has('v')) ctx.err(head);
  const text = `${flags.has('I') || flags.has('i') ? head : ''}${flags.has('I') ? '' : `${got.body}\n`}`;
  if (given.file === undefined) {
    noteSeen(S, `web:${ctx.host}:${name}`, text);
    ctx.out(text);
  } else {
    try {
      ctx.write(given.file, text);
    } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      return complain(23, `Failure writing output to destination: ${given.file}: ${error.message}`);
    }
  }
  if (given.format) ctx.out(given.format.replaceAll('%{http_code}', String(got.code)).replaceAll('\\n', '\n'));
  // Stránka z tunelu se počítá, až když ji hráč dostal, na obrazovku nebo do souboru. S -o už na zahozeném výstupu nezáleží.
  const kept = given.file === undefined ? ctx.muted !== true : given.file !== '/dev/null';
  if (tunnel && got.code === 200 && kept && !flags.has('I')) S.facts[`tunnel:${tunnel.host}:${tunnel.toPort}`] = (S.course.count += 1);
  return 0;
}

export function ping(ctx, args) {
  const name = args.filter((a, i) => !a.startsWith('-') && !['-c', '-W', '-i'].includes(args[i - 1]))[0];
  if (!name) {
    ctx.err('ping: usage error: Destination address required\n');
    return 2;
  }
  const asked = args.map((a, i) => /^-c(\d+)$/.exec(a)?.[1] ?? (args[i - 1] === '-c' ? a : null)).find(Boolean) ?? '3';
  if (!/^[1-9]\d*$/.test(asked)) {
    ctx.err(`ping: invalid argument: '${asked}'\n`);
    return 1;
  }
  const count = Math.min(Number(asked), 50);
  const target = reach(ctx, name);
  if (target.fail === 'dns') {
    ctx.err(`ping: ${name}: Name or service not known\n`);
    return 2;
  }
  ctx.out(`PING ${name} (${target.ip}) 56(84) bytes of data.\n`);
  if (target.fail) {
    ctx.out(`\n--- ${name} ping statistics ---\n${count} packets transmitted, 0 received, 100% packet loss\n`);
    return 1;
  }
  const time = target.local ? '0.04' : ctx.host === 'notebook' ? '12.4' : '0.41';
  for (let n = 1; n <= count; n += 1) ctx.out(`64 bytes from ${target.ip}: icmp_seq=${n} ttl=57 time=${time} ms\n`);
  ctx.out(`\n--- ${name} ping statistics ---\n${count} packets transmitted, ${count} received, 0% packet loss\n`);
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
  const key = name.toLowerCase();
  const record = !direct ? resolveName(S, name) : Object.hasOwn(S.dns.records, key) ? S.dns.records[key] : null;
  if (!record) {
    if (!short) ctx.out(`;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN\n;; QUESTION SECTION:\n;${name}.\t\tIN\tA\n`);
    return 0;
  }
  const all = [record.ip, ...(record.others ?? [])];
  if (short) ctx.out(all.map((ip_) => `${ip_}\n`).join(''));
  else {
    ctx.out(`;; ->>HEADER<<- opcode: QUERY, status: NOERROR\n;; ANSWER SECTION:\n${all.map((ip_) => `${name}.\t${Math.max(1, Math.round(record.ttl))}\tIN\tA\t${ip_}\n`).join('')}\n`);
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
    const open = listening(host);
    for (const place of new Set(open.length ? open.map(({ ip: at, port }) => `${at === '*' ? '0.0.0.0' : at}:${port}`) : ['0.0.0.0:80'])) rows.push(['LISTEN', place, '0.0.0.0:*', owner('nginx')]);
  }
  if (ctx.S.course) {
    for (const { bind, port, name } of host.web ?? []) rows.push(['LISTEN', `${bind}:${port}`, '0.0.0.0:*', owner(name)]);
    for (const { port } of tunnels(ctx.S).filter(({ client }) => client === ctx.host)) rows.push(['LISTEN', `127.0.0.1:${port}`, '0.0.0.0:*', owner('ssh')]);
    noteSeen(ctx.S, `ss:${ctx.host}`, rows.map(([, local]) => local).join('\n'));
  }
  ctx.out('State   Local Address:Port      Peer Address:Port   Process\n');
  for (const [state, local, peer, process] of rows) ctx.out(`${state.padEnd(7)} ${local.padEnd(23)} ${peer.padEnd(19)} ${process}\n`);
  if (!app && host.role === 'app' && ctx.muted !== true) ctx.S.facts.seenDown = true;
  return 0;
}

// ---------------------------------------------------------------- DNS zóna

export const isIPv4 = (text) => /^\d{1,3}(\.\d{1,3}){3}$/.test(text) && text.split('.').every((part) => Number(part) <= 255);
const RECORDS = ['A', 'AAAA', 'NS', 'MX', 'TXT', 'CNAME', 'SOA', 'SRV', 'CAA'];

export function parseZone(text) {
  const records = {};
  let ttl = 3600;
  let origin = DOMAIN;
  let previous = null;
  let open = ''; // rozepsaný záznam v závorkách, třeba SOA
  const full = (name) => (name === '@' ? origin : name.endsWith('.') ? name.slice(0, -1) : `${name}.${origin}`).toLowerCase(); // DNS velikost písmen nerozlišuje
  for (const [index, raw] of text.split('\n').entries()) {
    const line = open + raw.replace(/;.*$/, '').trimEnd();
    const wrong = (reason) => ({ error: `řádek ${index + 1}: ${reason}` });
    open = '';
    if (!line.trim()) continue;
    if (line.includes('(') && !line.includes(')')) {
      open = `${line} `;
      continue;
    }
    const words = line.trim().split(/\s+/);
    if (words[0] === '$TTL') {
      ttl = duration(words[1]);
      if (ttl === null) return wrong('$TTL není doba platnosti, píše se třeba 300 nebo 5m');
      continue;
    }
    if (words[0] === '$ORIGIN') {
      if (!words[1]?.endsWith('.')) return wrong('$ORIGIN musí končit tečkou');
      origin = words[1].slice(0, -1);
      continue;
    }
    // Řádek, který začíná mezerou, patří ke jménu z předchozího.
    const name = /^\s/.test(line) ? previous : full(words.shift());
    if (!name) return wrong('záznam nemá jméno');
    previous = name;
    // Doba platnosti a IN jsou nepovinné a můžou stát v libovolném pořadí.
    let own = ttl;
    while (words.length && (words[0].toUpperCase() === 'IN' || duration(words[0]) !== null)) {
      const word = words.shift();
      if (word.toUpperCase() !== 'IN') own = duration(word);
    }
    const type = words.shift()?.toUpperCase();
    if (!RECORDS.includes(type) || !words.length) return wrong('tomuhle záznamu nerozumím');
    if (type !== 'A') continue;
    if (!isIPv4(words[0])) return wrong(`„${words[0]}“ není IPv4 adresa`);
    const known = Object.hasOwn(records, name) ? records[name] : null;
    if (!known) records[name] = { ip: words[0], ttl: own };
    else if (![known.ip, ...(known.others ?? [])].includes(words[0])) known.others = [...(known.others ?? []), words[0]];
  }
  return open ? { error: 'chybí uzavírací závorka' } : { records };
}

/** Zónový soubor se zveřejní, jakmile se změní, ať ho přepsal editor, sed nebo přesměrování. */
export function syncZone(S, tell) {
  if (S.dns.foreign) return; // v lekcích o DNS se zóna načítá příkazem na serveru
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
