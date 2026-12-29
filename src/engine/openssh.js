// Klientská strana OpenSSH v kurzu: ssh, scp, ssh-keygen, ssh-copy-id, ssh-agent, ssh-add a gh ssh-key.
// Mise si vystačí s jednoduchým přihlášením z net.js, tady rozhodují klíče, práva a nastavení serveru.
// Výpisy jsou opsané z OpenSSH 10.2. Co lekce nepotřebují, to příkazy odmítnou a nic nezmění.
import * as vfs from './fs.js';
import { derive, look, makeContext, runText } from './shell.js';
import { noteSeen, stamp } from './world.js';
import { addressOf } from './dns.js';
import { topicOf } from './topics.js';
import { fingerprint, knownHosts, newBlob, parsePrivate, parsePublic, privateText, publicLine, randomart, saveKey, secret, sshFolder } from './sshkeys.js';
import { acceptsKey, acceptsPassword, homeOf, keysFile, limited, logLogin, methods, skipped, sshd, writeLog, wordOf } from './sshd.js';

/** Kdo dnes sedí u notebooku, ten chodí ven z téhle adresy. */
const HOME_IP = '198.51.100.7';
const DEFAULT_KEYS = ['id_rsa', 'id_ecdsa', 'id_ecdsa_sk', 'id_ed25519', 'id_ed25519_sk'];
/** Všechna klíčová slova z manuálu ssh_config(5). Podle nich se pozná překlep. */
const WORDS = new Set(`AddKeysToAgent AddressFamily BatchMode BindAddress BindInterface CanonicalDomains CanonicalizeFallbackLocal CanonicalizeHostname
CanonicalizeMaxDots CanonicalizePermittedCNAMEs CASignatureAlgorithms CertificateFile ChannelTimeout CheckHostIP Ciphers ClearAllForwardings Compression
ConnectionAttempts ConnectTimeout ControlMaster ControlPath ControlPersist DynamicForward EnableEscapeCommandline EnableSSHKeysign EscapeChar
ExitOnForwardFailure FingerprintHash ForkAfterAuthentication ForwardAgent ForwardX11 ForwardX11Timeout ForwardX11Trusted GatewayPorts GlobalKnownHostsFile
GSSAPIAuthentication GSSAPIDelegateCredentials HashKnownHosts Host HostbasedAcceptedAlgorithms HostbasedAuthentication HostKeyAlgorithms HostKeyAlias Hostname
IdentitiesOnly IdentityAgent IdentityFile IgnoreUnknown Include IPQoS KbdInteractiveAuthentication KbdInteractiveDevices KexAlgorithms KnownHostsCommand
LocalCommand LocalForward LogLevel LogVerbose MACs Match NoHostAuthenticationForLocalhost NumberOfPasswordPrompts ObscureKeystrokeTiming PasswordAuthentication
PermitLocalCommand PermitRemoteOpen PKCS11Provider Port PreferredAuthentications ProxyCommand ProxyJump ProxyUseFdpass PubkeyAcceptedAlgorithms
PubkeyAuthentication RefuseConnection RekeyLimit RemoteCommand RemoteForward RequestTTY RequiredRSASize RevokedHostKeys SecurityKeyProvider SendEnv
ServerAliveCountMax ServerAliveInterval SessionType SetEnv StdinNull StreamLocalBindMask StreamLocalBindUnlink StrictHostKeyChecking SyslogFacility Tag
TCPKeepAlive Tunnel TunnelDevice UpdateHostKeys User UserKnownHostsFile VerifyHostKeyDNS VersionAddendum VisualHostKey WarnWeakCrypto XAuthLocation`.toLowerCase().split(/\s+/));
/** Volby, které simulace bere vážně, a ty, na kterých v ní nezáleží. Ostatní odmítne nahlas. */
const ABLE = new Set(['addkeystoagent', 'batchmode', 'hostname', 'identitiesonly', 'identityfile', 'kbdinteractiveauthentication', 'passwordauthentication', 'port', 'preferredauthentications', 'pubkeyauthentication', 'stricthostkeychecking', 'user',
  'connecttimeout', 'serveraliveinterval', 'serveralivecountmax', 'tcpkeepalive', 'compression', 'loglevel', 'hashknownhosts']);
const OPEN_KEY = (path, mode) => `@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
Permissions 0${(mode & 0o777).toString(8).padStart(3, '0')} for '${path}' are too open.
It is required that your private key files are NOT accessible by others.
This private key will be ignored.
`;

/** Které heslo hráč naposled spletl: { kind: 'key', host, path }, { kind: 'account', host, user }, nebo null, když se nakonec trefil. Z výpisu by se to nepoznalo. */
const missed = (S, what) => { S.course.missed = what; };

const homeFor = (ctx) => (ctx.user === 'root' ? '/root' : ctx.home);
/** Na heslo i otisk se ssh ptá přímo terminálu, takže mu nevadí roura na vstupu ani na výstupu. */
const canAsk = (ctx) => Boolean(ctx.ask) && !ctx.background;
const hasTerminal = (ctx) => canAsk(ctx) && ctx.tty && !ctx.scripted;
const refuse = (ctx, text, code = 1) => {
  ctx.err(`${text}\n`);
  return code;
};
const unable = (ctx, tool, flag, code = 1) => refuse(ctx, `simulátor: ${tool} neumí volbu ${flag}, nic se nezměnilo`, code);

/** Rozdělí parametry na volby a slova. Volbu, kterou nezná `known` ani `valued`, vrátí ve `strange`. */
function flagsOf(args, known, valued = '', stopAtWord = false) {
  const flags = new Set();
  const values = {};
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') {
      words.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      if (stopAtWord && words.length) return { flags, values, words: [...words, ...args.slice(i)] };
      words.push(arg);
      continue;
    }
    for (let j = 1; j < arg.length; j += 1) {
      const letter = arg[j];
      if (valued.includes(letter)) {
        const value = arg.slice(j + 1) || args[(i += 1)];
        if (value === undefined) return { missing: letter };
        (values[letter] ??= []).push(value);
        break;
      }
      if (arg.startsWith('--') || !known.includes(letter)) return { strange: arg.startsWith('--') ? arg : `-${letter}` };
      flags.add(letter);
    }
  }
  return { flags, values, words };
}

// ---------------------------------------------------------------- nastavení klienta

/** Nastavení pro cíl `name`: volby z příkazu, pak ~/.ssh/config. Platí první nalezená hodnota, jen klíče se sčítají. */
export function settings(ctx, name, given) {
  const found = { ...given.options, identityfile: [...given.identities, ...(given.options.identityfile ?? [])] };
  const home = homeFor(ctx);
  const path = `${home}/.ssh/config`;
  const node = ctx.fs[path];
  const lines = [];
  if (node?.t === 'f') {
    if (node.m & 0o022 || ![ctx.user, 'root'].includes(node.o)) return { error: `Bad owner or permissions on ${path}` };
    let active = true; // volby nad prvním Host platí pro všechny
    const bad = [];
    const other = [];
    for (const [index, raw] of node.c.split('\n').entries()) {
      const words = (raw.replace(/^\s*#.*$/, '').match(/"[^"]*"|[^\s="]+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));
      if (!words.length) continue;
      const [key, ...values] = [wordOf(words[0]), ...words.slice(1)];
      if (!WORDS.has(key)) bad.push(`${path}: line ${index + 1}: Bad configuration option: ${key}`);
      else if (!values.length) bad.push(`${path} line ${index + 1}: no argument after keyword "${key}"`);
      else if (key === 'host') {
        active = values.some((pattern) => !pattern.startsWith('!') && vfs.matches(pattern, name)) && !values.some((pattern) => pattern.startsWith('!') && vfs.matches(pattern.slice(1), name));
      } else if (!ABLE.has(key)) other.push(words[0]);
      else if (active && key === 'identityfile') found.identityfile.push(values[0]);
      else if (active) found[key] ??= values[0];
    }
    if (bad.length) return { error: [...bad, `${path}: terminating, ${bad.length} bad configuration options`].join('\n') };
    if (other.length) lines.push(`simulátor: volbu ${other[0]} z ${path} neumí, takže se chová, jako by tam nebyla`);
  }
  const full = (file) => (file === '~' || file.startsWith('~/') ? home + file.slice(1) : file.startsWith('/') ? file : vfs.resolve(ctx.cwd, file, home));
  return { conf: { ...found, identityfile: found.identityfile.map(full) }, notes: lines };
}

/** Volby příkazu ssh, scp a ssh-copy-id zapsané jako -o Klíč=hodnota. Vrací null a hlášku, když některou nejde použít. */
function options(ctx, tool, list = []) {
  const found = {};
  for (const text of list) {
    const plain = text.trim();
    const at = plain.search(/[\s=]/);
    const name = at < 0 ? plain : plain.slice(0, at);
    const value = at < 0 ? '' : plain.slice(at).replace(/^\s*=?\s*/, '');
    const key = wordOf(name);
    if (!WORDS.has(key)) return refuse(ctx, `command-line: line 0: Bad configuration option: ${key}`, null);
    if (!value) return refuse(ctx, `command-line line 0: no argument after keyword "${key}"`, null);
    if (!ABLE.has(key)) return refuse(ctx, `simulátor: ${tool} neumí volbu -o ${name}, nic se nezměnilo`, null);
    if (key === 'identityfile') (found[key] ??= []).push(value);
    else found[key] ??= value;
  }
  return found;
}
const on = (conf, key) => conf[key]?.toLowerCase() === 'yes';
const off = (conf, key) => conf[key]?.toLowerCase() === 'no';

// ---------------------------------------------------------------- agent

/** Agent, na kterého tenhle shell ukazuje proměnnou SSH_AUTH_SOCK, nebo null. */
export function agentOf({ S, env, exported, host }) {
  const socket = env.SSH_AUTH_SOCK;
  const agent = socket && exported.has('SSH_AUTH_SOCK') && Object.hasOwn(S.course.agents, socket) ? S.course.agents[socket] : null;
  if (!agent || agent.host !== host) return null;
  agent.keys = agent.keys.filter(({ until }) => !until || until > S.clock);
  return agent;
}

export function startAgent(S, host, user) {
  S.course.serial += 1;
  const id = newBlob(`agent ${S.course.serial}`).slice(-18);
  const socket = `${homeOf(user)}/.ssh/agent/s.${id.slice(0, 10)}.agent.${id.slice(8)}`;
  const machine = S.hosts[host];
  machine.nextPid += 7;
  S.course.agents[socket] = { host, pid: machine.nextPid, keys: [] };
  return { socket, pid: machine.nextPid };
}

function sshAgent(ctx, args) {
  if (args.length === 1 && args[0] === '-k') {
    const socket = Object.keys(ctx.S.course.agents).find((one) => String(ctx.S.course.agents[one].pid) === ctx.env.SSH_AGENT_PID && ctx.exported.has('SSH_AGENT_PID'));
    if (!socket) return refuse(ctx, 'SSH_AGENT_PID not set, cannot kill agent');
    ctx.out(`unset SSH_AUTH_SOCK;\nunset SSH_AGENT_PID;\necho Agent pid ${ctx.S.course.agents[socket].pid} killed;\n`);
    delete ctx.S.course.agents[socket];
    return 0;
  }
  if (args.length && !(args.length === 1 && args[0] === '-s')) return refuse(ctx, `simulátor: ssh-agent umí jen -s a -k, ne ${args.join(' ')}`);
  const { socket, pid } = startAgent(ctx.S, ctx.host, ctx.user);
  ctx.out(`SSH_AUTH_SOCK=${socket}; export SSH_AUTH_SOCK;\nSSH_AGENT_PID=${pid}; export SSH_AGENT_PID;\necho Agent pid ${pid};\n`);
  return 0;
}

/** Doba platnosti: vteřiny, nebo zápis jako 1h30m. */
function lifetime(text) {
  if (!/^(\d+[smhdw]?)+$/i.test(text)) return null;
  return [...text.toLowerCase().matchAll(/(\d+)([smhdw]?)/g)].reduce((sum, [, count, unit]) => sum + count * { '': 1, s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[unit], 0) || null;
}

/** Soukromý klíč ze souboru: { key }, nebo { problem }, když ho nejde použít. */
function privateKey(ctx, path) {
  let text;
  try {
    text = vfs.read(ctx.fs, path, ctx.user);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return { problem: error.message };
  }
  const node = ctx.fs[path];
  if (!node) return { problem: 'invalid format' }; // /dev/null
  if (node.o === ctx.user && node.m & 0o077) return { warning: OPEN_KEY(path, node.m), problem: 'bad permissions' };
  const key = parsePrivate(text);
  return key ? { key } : { problem: 'invalid format' };
}

function sshAdd(ctx, args) {
  const { S } = ctx;
  const { flags, values, words, strange, missing } = flagsOf(args, 'lLdDq', 't');
  if (strange) return unable(ctx, 'ssh-add', strange);
  if (missing) return refuse(ctx, `ssh-add: option requires an argument -- '${missing}'`);
  const agent = agentOf(ctx);
  if (!agent) return refuse(ctx, 'Could not open a connection to your authentication agent.', 2);
  if (flags.has('l') || flags.has('L')) {
    if (!agent.keys.length) return refuse({ err: (text) => ctx.out(text) }, 'The agent has no identities.');
    const rows = agent.keys.map((key) => (!flags.has('l') ? publicLine(key) : `256 ${fingerprint(key.blob)} ${key.comment} (ED25519)\n`));
    // Otisk z agenta je stejný řádek, jaký vypíše ssh-keygen -lf. Volba -L ukáže celé veřejné klíče a žádný otisk.
    if (flags.has('l')) agent.keys.forEach(({ blob }, index) => { for (const fact of ['agent', `print:${blob}`]) noteSeen(S, fact, rows[index]); });
    ctx.out(rows.join(''));
    return 0;
  }
  if (flags.has('D')) {
    S.facts.agentCleared = true;
    agent.keys = [];
    ctx.err('All identities removed.\n');
    return 0;
  }
  const life = values.t ? lifetime(values.t.at(-1)) : null;
  if (values.t && !life) return refuse(ctx, 'Invalid lifetime');
  const home = homeFor(ctx);
  const files = words.length ? words.map((word) => ctx.path(word)) : DEFAULT_KEYS.map((name) => `${home}/.ssh/${name}`).filter((path) => ctx.fs[path]);
  if (!files.length) return 1;
  let code = 0;
  for (const path of files) {
    if (flags.has('d')) {
      const file = path.endsWith('.pub') ? path : `${path}.pub`;
      const key = parsePublic(vfs.textAt(ctx.fs, file) ?? '') ?? privateKey(ctx, path).key;
      const at = agent.keys.findIndex(({ blob }) => blob === key?.blob);
      if (at < 0) code = refuse(ctx, key ? `Could not remove identity "${path}": agent refused operation` : `Bad key file ${path}: No such file or directory`);
      else {
        const [gone] = agent.keys.splice(at, 1);
        ctx.err(`Identity removed: ${path} ED25519 (${gone.comment})\n`);
      }
      continue;
    }
    const { key, warning, problem } = privateKey(ctx, path);
    if (!key) {
      ctx.err(warning ?? (problem === 'invalid format' ? `Error loading key "${path}": invalid format\n` : `${path}: ${problem}\n`));
      code = 1;
      continue;
    }
    if (key.lock) {
      if (!canAsk(ctx)) {
        code = 1;
        continue;
      }
      let given = ctx.ask(`Enter passphrase for ${path}: `, 'secret');
      while (given && given !== key.lock) {
        missed(S, { kind: 'key', host: ctx.host, path });
        given = ctx.ask(`Bad passphrase, try again for ${path}: `, 'secret');
      }
      if (!given) {
        code = 1;
        continue;
      }
      missed(S, null);
    }
    addToAgent(S, agent, key, life);
    if (!flags.has('q')) ctx.err(`Identity added: ${path} (${key.comment || path})\n${life ? `Lifetime set to ${span(life)}\n` : ''}`);
  }
  return code;
}
const two = (n) => String(n).padStart(2, '0');
const span = (s) => (s >= 86400 ? `${Math.floor(s / 86400)}d${two(Math.floor(s / 3600) % 24)}h${two(Math.floor(s / 60) % 60)}m` : `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`);

export function addToAgent(S, agent, key, life = null) {
  agent.keys = [...agent.keys.filter(({ blob }) => blob !== key.blob), { blob: key.blob, comment: key.comment, ...(life ? { life, until: S.clock + life } : {}) }];
}

// ---------------------------------------------------------------- spojení

/** Cíl podle adresy. Jména serverů zná jen ~/.ssh/config, z internetu je známé jen github.com. */
const machineAt = (S, address) => Object.values(S.hosts).find((host) => host.accounts || host.role === 'git' ? host.ip === address || (host.role === 'git' && host.name === address.toLowerCase()) : false);

/** Klíče v pořadí, v jakém je ssh nabídne: nejdřív ty z agenta (ty z nastavení první), pak ze souborů. */
function identities(ctx, conf, { verbose, quiet = false }) {
  const home = homeFor(ctx);
  const chosen = conf.identityfile.filter((path) => {
    if (ctx.fs[path]) return true;
    if (!quiet) ctx.err(`Warning: Identity file ${path} not accessible: No such file or directory.\n`);
    return false;
  });
  const files = (chosen.length ? chosen : DEFAULT_KEYS.map((name) => `${home}/.ssh/${name}`)).map((path) => {
    const own = parsePrivate(vfs.textAt(ctx.fs, path) ?? '');
    const blob = parsePublic(vfs.textAt(ctx.fs, `${path}.pub`) ?? '')?.blob ?? parsePublic(vfs.textAt(ctx.fs, path) ?? '')?.blob ?? own?.blob ?? null;
    verbose(`identity file ${path} type ${blob ? 2 : -1}`);
    return { path, blob, explicit: chosen.length > 0 };
  });
  const agent = agentOf(ctx);
  const held = (agent?.keys ?? []).map((key) => ({ ...key, agent: true, path: files.find(({ blob }) => blob === key.blob)?.path ?? key.comment, known: files.some(({ blob }) => blob === key.blob) }));
  return [...held.filter(({ known }) => known), ...held.filter(({ known }) => !known && !on(conf, 'identitiesonly')), ...files.filter(({ blob }) => !blob || !held.some((key) => key.blob === blob))];
}

/** Ověří klíč serveru proti known_hosts. Vrací, jestli se dá pokračovat, a když ho notebook do téhle chvíle neznal, tak 'added'. */
function checkHost(ctx, host, user, address, conf, verbose, ip) {
  const { S } = ctx;
  const path = `${homeFor(ctx)}/.ssh/known_hosts`;
  const shown = path.replace(homeFor(ctx), '~');
  const records = knownHosts(vfs.readable(ctx.fs, path, ctx.user) ? vfs.textAt(ctx.fs, path) : ''); // co nejde přečíst, je pro ssh jako prázdné
  const mine = records.filter(({ names }) => names.includes(address));
  const print = fingerprint(host.hostKey);
  verbose(`Server host key: ssh-ed25519 ${print}`);
  const match = mine.find(({ blob }) => blob === host.hostKey);
  if (match) {
    verbose(`Host '${address}' is known and matches the ED25519 host key.`);
    verbose(`Found key in ${path}:${match.line}`);
    return true;
  }
  if (mine.length) {
    noteSeen(S, `changed:${host.name}`, 'REMOTE HOST IDENTIFICATION HAS CHANGED');
    ctx.err(`@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!
Someone could be eavesdropping on you right now (man-in-the-middle attack)!
It is also possible that a host key has just been changed.
The fingerprint for the ED25519 key sent by the remote host is
${print}.
Please contact your system administrator.
Add correct host key in ${path} to get rid of this message.
Offending ED25519 key in ${path}:${mine[0].line}
Host key for ${address} has changed and you have requested strict checking.
Host key verification failed.\n`);
    if (['no', 'off'].includes(conf.stricthostkeychecking?.toLowerCase())) ctx.err('simulátor: změněný klíč neobejde ani StrictHostKeyChecking=no. Nejdřív zjisti, proč se změnil\n');
    return false;
  }
  const strict = conf.stricthostkeychecking?.toLowerCase();
  if (!['accept-new', 'no', 'off'].includes(strict)) {
    if (strict === 'yes' || on(conf, 'batchmode') || !canAsk(ctx)) {
      if (strict === 'yes') ctx.err(`No ED25519 host key is known for ${address} and you have requested strict checking.\n`);
      ctx.err('Host key verification failed.\n');
      return false;
    }
    const others = records.filter(({ blob }) => blob === host.hostKey).map(({ line, names }) => `    ${shown}:${line}: ${names.join(',')}\n`);
    ctx.err(`The authenticity of host '${address} (${ip})' can't be established.\nED25519 key fingerprint is: ${print}\n${others.length ? `This host key is known by the following other names/addresses:\n${others.join('')}` : 'This key is not known by any other names.\n'}`);
    let given = ctx.ask('Are you sure you want to continue connecting (yes/no/[fingerprint])? ', 'host', { host: host.name, user }).trim();
    while (!['', 'no', 'yes'].includes(given.toLowerCase()) && given !== print) given = ctx.ask("Please type 'yes', 'no' or the fingerprint: ", 'host', { host: host.name, user }).trim();
    if (['', 'no'].includes(given.toLowerCase())) {
      ctx.err('Host key verification failed.\n');
      return false;
    }
  }
  try {
    remember(ctx.fs, path, address, host.hostKey, ctx.user);
    ctx.err(`Warning: Permanently added '${address}' (ED25519) to the list of known hosts.\n`);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    ctx.err(`Failed to add the host to the list of known hosts (${path}).\n`);
  }
  return 'added';
}

/** Připíše server do known_hosts. */
export function remember(fs, path, address, blob, user) {
  const folder = vfs.parent(path);
  sshFolder(fs, folder, user);
  const old = vfs.textAt(fs, path) ?? '';
  vfs.write(fs, path, `${old && !old.endsWith('\n') ? '\n' : ''}${address} ${publicLine({ blob })}`, user, { append: true });
}

/** Odemkne soukromý klíč. Heslo ke klíči nikam neodchází, ptá se na něj notebook. */
function unlock(ctx, id, conf) {
  const { key, warning, problem } = privateKey(ctx, id.path);
  if (!key) {
    ctx.err(`${warning ?? ''}Load key "${id.path}": ${problem}\n`);
    return false;
  }
  if (key.blob !== id.blob) return false; // soukromý soubor patří k jinému veřejnému klíči
  if (key.lock) {
    if (on(conf, 'batchmode') || !canAsk(ctx)) return false;
    let given;
    for (let n = 0; n < 3 && given !== key.lock; n += 1) {
      given = ctx.ask(`Enter passphrase for key '${id.path}': `, 'secret', { path: id.path });
      if (!given) return false;
      missed(ctx.S, given === key.lock ? null : { kind: 'key', host: ctx.host, path: id.path });
    }
    if (given !== key.lock) return false;
  }
  const agent = agentOf(ctx);
  const wish = conf.addkeystoagent?.toLowerCase() ?? 'no';
  const life = lifetime(wish);
  if (agent && (wish === 'yes' || life)) addToAgent(ctx.S, agent, key, life);
  else if (!['yes', 'no'].includes(wish) && !life) ctx.err(`simulátor: AddKeysToAgent umí jen yes, no a dobu, třeba 1h. Hodnotu ${wish} nezná, takže klíč agentovi nedal\n`);
  return true;
}

/** Dva způsoby, jak se server ptá na heslo účtu. Klient je zkouší v pořadí z PreferredAuthentications. */
const PASSWORDS = {
  'keyboard-interactive': { option: 'kbdinteractiveauthentication', prompt: (user, address) => `(${user}@${address}) Password: ` },
  password: { option: 'passwordauthentication', prompt: (user, address) => `${user}@${address}'s password: ` },
};

/**
 * Naváže spojení. Vrací { host, user, address, how, blob }, nebo null, když to nevyšlo.
 * `call`: { target, options, identities, user, port, verbose, quiet, only, refuse }. `only` nabídne jediný klíč, `refuse` podle cíle řekne, proč se
 * vůbec nepřipojovat. Když server hráče poznal a odmítl, dostane `call.denied`.
 */
export function connect(ctx, call) {
  const { S } = ctx;
  const verbose = (text) => { if (call.verbose) ctx.err(`debug1: ${text}\n`); };
  const at = call.target.lastIndexOf('@');
  const name = call.target.slice(at + 1);
  const { conf, error, notes } = settings(ctx, name, call);
  if (error) return refuse(ctx, error, null);
  for (const note of call.quiet ? [] : notes) ctx.err(`${note}\n`);
  const user = (at > 0 ? call.target.slice(0, at) : null) ?? call.user ?? conf.user ?? ctx.user;
  const address = conf.hostname ?? name;
  const port = String(call.port ?? conf.port ?? 22);
  const way = topicOf(S)?.reach?.(ctx, address, Number(port)); // téma s vlastní sítí ví, kam adresa vede a co stojí v cestě
  const ip = way ? way.ip : S.dns.foreign ? addressOf(ctx, address) : null; // jména zná jen svět lekcí o DNS
  const host = way ? way.host : machineAt(S, ip ?? address);
  const reason = ip?.startsWith('127.') ? `simulátor: ${address} je stroj, na kterém právě jsi. Přihlásit se na sebe sama neumí, kurz to nepotřebuje` : host && call.refuse?.(host);
  if (reason) return refuse(ctx, reason, null);
  verbose('OpenSSH_10.2p1, OpenSSL 3.5.9');
  if (!host && !ip && !/^\d+\.\d+\.\d+\.\d+$/.test(address)) return refuse(ctx, `ssh: Could not resolve hostname ${address}: Name or service not known`, null);
  verbose(`Connecting to ${address} [${ip ?? host?.ip ?? address}] port ${port}.`);
  if (way?.fail || !host?.up) return refuse(ctx, `ssh: connect to host ${address} port ${port}: ${way?.fail ?? 'Connection timed out'}`, null);
  if (port !== '22' || (host.sshd && !host.sshd.active)) return refuse(ctx, `ssh: connect to host ${address} port ${port}: Connection refused`, null);
  verbose('Connection established.');
  const list = identities(ctx, conf, { verbose, quiet: call.quiet }).filter(({ blob }) => !call.only || blob === call.only);
  verbose(`Authenticating to ${address}:22 as '${user}'`);
  const peer = ip ?? host.ip;
  const trust = checkHost(ctx, host, user, address, conf, verbose, peer);
  if (!trust) return null;

  const offered = methods(host);
  const from = way?.wire.seen ?? (ctx.host === 'notebook' ? HOME_IP : ctx.H.ip);
  const wanted = conf.preferredauthentications?.toLowerCase().split(',') ?? ['publickey', 'keyboard-interactive', 'password'];
  const link = { host, user, address, name, added: trust === 'added', from, ...(way ? { wire: way.wire } : {}) };
  const refused = [];
  let skip = null;
  const turnAway = () => { if (!call.quiet) S.course.refusals = [...S.course.refusals, { n: (S.course.count += 1), host: host.name, user, blobs: refused, from: ctx.host, offered }].slice(-40); };
  verbose(`Authentications that can continue: ${offered.join(',')}`);
  if (wanted.includes('publickey') && offered.includes('publickey') && !off(conf, 'pubkeyauthentication')) {
    verbose('Next authentication method: publickey');
    for (const id of list) {
      if (!id.blob) {
        verbose(`Trying private key: ${id.path}`);
        if (id.explicit && ctx.fs[id.path]) unlock(ctx, id, conf);
        continue;
      }
      const label = `${id.path} ED25519 ${fingerprint(id.blob)}${id.explicit ? ' explicit' : ''}${id.agent ? ' agent' : ''}`;
      verbose(`Offering public key: ${label}`);
      if (!acceptsKey(host, user, id.blob)) {
        refused.push(id.blob);
        if (call.verbose) noteSeen(S, `offered:${host.name}:${user}`, `Offering public key: ${label}`);
        const row = limited(host, user, id.blob);
        if (row && !call.quiet) ctx.err(`simulátor: řádek ${row.line} v authorized_keys na ${host.name} má před klíčem volby (${row.options}). Ty neumí, takže řádek přeskočil\n`);
        verbose(`Authentications that can continue: ${offered.join(',')}`);
        continue;
      }
      verbose(`Server accepts key: ${label}`);
      if (id.agent || unlock(ctx, id, conf)) {
        if (call.verbose) ctx.err(`Authenticated to ${address} ([${peer}]:22) using "publickey".\n`);
        logLogin(S, host, user, from, 'key', { blob: id.blob });
        return { ...link, how: id.agent ? 'agent' : 'key', blob: id.blob, typed: !id.agent && Boolean(privateKey(ctx, id.path).key?.lock) };
      }
    }
    if (refused.length && host.accounts && Object.hasOwn(host.accounts, user)) skip = skipped(host, user);
    if (skip) writeLog(S, host, skip.log);
    if (refused.length) turnAway(); // že server klíč nechce, je jasné už z toho, že se začne ptát na heslo účtu
  }
  for (const way of wanted.filter((one) => Object.hasOwn(PASSWORDS, one) && offered.includes(one))) {
    if (off(conf, PASSWORDS[way].option) || on(conf, 'batchmode') || !canAsk(ctx)) continue;
    verbose(`Next authentication method: ${way}`);
    for (let n = 0; n < 3; n += 1) {
      const given = ctx.ask(PASSWORDS[way].prompt(user, address), 'secret', { host: host.name, user });
      const right = acceptsPassword(host, user, given, way);
      missed(S, right ? null : { kind: 'account', host: host.name, user });
      if (right) {
        if (call.verbose) ctx.err(`Authenticated to ${address} ([${peer}]:22) using "${way}".\n`);
        // Důvod, proč klíč nevzal, server řekne až přihlášenému.
        if (skip?.remote) verbose(`Remote: ${skip.remote}`);
        logLogin(S, host, user, from, 'password', { way });
        return { ...link, how: 'password', blob: null };
      }
      logLogin(S, host, user, from, 'bad-password', { way });
      if (n < 2 && way === 'password') ctx.err('Permission denied, please try again.\n'); // druhou cestou se klient zeptá bez komentáře, viz sshconnect2.c
    }
  }
  verbose('No more authentication methods to try.');
  call.denied = true;
  logLogin(S, host, user, from, 'closed');
  if (!refused.length) turnAway();
  if (!call.quiet) ctx.err(`${user}@${address}: Permission denied (${offered.join(',')}).\n`);
  return null;
}

/**
 * Zkusí nanečisto příkaz `call` tak, jak by ho hráč teď napsal v okně se shellem `frame`, a vrátí totéž co `connect`.
 * Běží na kopii světa skutečným přihlášením, takže se od něj neliší ani v tom, co se povede. Odemkne jen klíč `blob`:
 * u ostatních hráč dá Enter, takže je přeskočí. Hesla účtů nezná.
 */
export function rehearse(S, { cwd, env, exported }, call, blob) {
  const W = { ...S, facts: {}, hosts: structuredClone(S.hosts), course: structuredClone({ ...S.course, backup: null, windows: [], printed: {} }) };
  const lockOf = (path) => { const key = parsePrivate(vfs.textAt(W.hosts.notebook.fs, path) ?? ''); return key?.blob === blob ? key.lock : ''; };
  const ask = (prompt, kind, about) => (kind === 'host' ? 'yes' : about?.path ? lockOf(about.path) : '');
  return connect(makeContext(W, { host: 'notebook', user: 'dev', cwd, env, exported, tty: true, emit() {}, ask }), { options: {}, identities: [], ...call });
}

/**
 * Projdou tyhle příkazy na notebooku jeden po druhém a zůstane přitom každý obsah, který na něm hráč má? Běží na kopii světa,
 * takže rada, která něco přesouvá nebo přejmenovává, neslibuje nic, co by se doopravdy nestalo.
 */
export function harmless(S, commands) {
  const W = { ...S, facts: {}, hosts: structuredClone(S.hosts), course: structuredClone({ ...S.course, backup: null, windows: [], printed: {} }) };
  const { fs } = W.hosts.notebook;
  const kept = () => new Set(Object.values(fs).filter(({ t, c }) => t === 'f' && c).map(({ c }) => c));
  const before = kept();
  const lockOf = (path) => parsePrivate(vfs.textAt(fs, path) ?? '')?.lock ?? '';
  const { cwd, env, exported } = S.shell[0];
  let failed = false;
  const ctx = makeContext(W, { host: 'notebook', user: 'dev', cwd, env, exported, tty: true, emit: (kind) => { failed ||= kind === 'err'; }, ask: (prompt) => lockOf(/ for "(.+)": $/.exec(prompt)?.[1]) });
  if (!commands.every((command) => !command.includes('`') && runText(ctx, command) === 0) || failed) return false;
  const after = kept();
  return [...before].every((content) => after.has(content));
}

/**
 * Zapíše přihlášení a vrátí jeho záznam. V `how` je příkaz, kterým vzniklo: `target` tak, jak ho hráč napsal, `extra`, když si volbou
 * řekl o klíč nebo adresu sám, `call` pro `connect`, kterým jde totéž zkusit znovu, a `command` spuštěný na serveru. Jak příkaz dopadl,
 * doplní `code`, první řádek, který vypsal, `said`, a že se otevřel terminál, `shell`. Přihlášení k serveru, který notebook do té chvíle
 * neznal, má `added`.
 */
const noteLogin = (ctx, link, how) => {
  const { S } = ctx;
  const entry = { n: (S.course.count += 1), host: link.host.name, user: link.user, how: link.how, blob: link.blob, typed: Boolean(link.typed), added: link.added, from: ctx.host, t: S.clock, cwd: ctx.cwd, target: null, extra: false, call: null, command: null, code: null, said: '', shell: false, ...how };
  S.course.logins = [...S.course.logins, entry].slice(-60);
  return entry;
};

/** Tunel z -L: { port, to, toPort }, nebo null, když zápis nedává smysl. */
function forward(text) {
  const match = /^(?:(?:127\.0\.0\.1|localhost):)?(\d+):([^:]+):(\d+)$/.exec(text);
  return match && Number(match[1]) < 65536 && Number(match[3]) < 65536 ? { port: Number(match[1]), to: match[2], toPort: Number(match[3]) } : null;
}

/** Všechna okna terminálu: to na očích má svoje věci přímo ve stavu, ostatní čekají v kurzu. */
export const windowsOf = (S) => S.course.windows.map((one, index) => (index === S.course.window ? S : one));

/** Otevřené tunely: { client, port, host, toPort }. Žijí přesně tak dlouho jako spojení, které je drží. */
export const tunnels = (S) => windowsOf(S).flatMap(({ shell, mode }) => [
  ...shell.flatMap((frame, i) => (frame.forwards ?? []).map((one) => ({ ...one, client: shell[i - 1].host, host: frame.host }))),
  ...(mode?.type === 'hold' ? mode.forwards.map((one) => ({ ...one, client: shell.at(-1).host, host: mode.host })) : []),
]);

function openForwards(ctx, list) {
  return list.filter((one) => {
    const taken = tunnels(ctx.S).some(({ client, port }) => client === ctx.host && port === one.port) || ctx.H.web?.some(({ port }) => port === one.port);
    const problem = one.port < 1024 && ctx.user !== 'root' ? 'Permission denied' : taken ? 'Address already in use' : null;
    if (problem) ctx.err(`bind [127.0.0.1]:${one.port}: ${problem}\nchannel_setup_fwd_listener_tcpip: cannot listen to port: ${one.port}\nCould not request local forwarding.\n`);
    return !problem;
  });
}

function ssh(ctx, args) {
  const { S } = ctx;
  const { flags, values, words, strange, missing } = flagsOf(args, 'vTtNqaxC', 'iolpL', true);
  if (strange) return unable(ctx, 'ssh', strange, 255);
  if (missing) return refuse(ctx, `ssh: option requires an argument -- ${missing}`, 255);
  if (!words.length) return refuse(ctx, 'usage: ssh [-v] [-i klíč] [-L port:adresa:port] [uživatel@]server [příkaz]', 255);
  const given = options(ctx, 'ssh', values.o);
  if (!given) return 255;
  const forwards = [];
  for (const text of values.L ?? []) {
    const one = forward(text);
    if (!one) return refuse(ctx, `Bad local forwarding specification '${text}'`, 255);
    if (!['localhost', '127.0.0.1'].includes(one.to)) return refuse(ctx, `simulátor: tunel umí jen na localhost serveru, ne na ${one.to}. Nic se neotevřelo`, 255);
    forwards.push(one);
  }
  const [target, ...rest] = words;
  const command = rest.join(' ');
  if (command && flags.has('N')) return refuse(ctx, 'Cannot execute command-line and remote command.', 255);
  // Co simulátor neumí, to odmítne dřív, než se připojí. Jinak by se odmítnutý příkaz počítal jako přihlášení.
  const blocked = (host) => (command || host.role === 'git' || hasTerminal(ctx) ? null : flags.has('N') ? 'simulátor: ssh -N pusť přímo z terminálu' : "simulátor: ve skriptu dej ssh rovnou příkaz, třeba ssh vps-01 'uptime'");
  const call = { target, options: given, identities: values.i ?? [], user: values.l?.[0], port: values.p?.[0] };
  const link = connect(ctx, { ...call, verbose: flags.has('v'), refuse: blocked });
  if (!link) return 255;
  const { host, user, address } = link;
  const entry = noteLogin(ctx, link, { target, call, extra: ['i', 'o', 'l', 'p'].some((one) => values[one]), command: command || null });
  if (host.role === 'git') {
    if (command) return refuse(ctx, 'Invalid command: GitHub tu bere jen git, příkazy na něm nespustíš');
    if (!flags.has('T')) ctx.err('PTY allocation request failed on channel 0\n');
    ctx.err(`Hi ${host.account}! You've successfully authenticated, but GitHub does not provide shell access.\n`);
    if (!flags.has('T')) ctx.err(`Connection to ${address} closed.\n`);
    return 1; // GitHub takhle odpovídá i na povedené přihlášení
  }
  const open = openForwards(ctx, forwards);
  if (flags.has('N')) {
    ctx.mode = { type: 'hold', host: host.name, forwards: open };
    return 0;
  }
  const emit = (kind, text) => {
    entry.said ||= text.split('\n').find((line) => line.trim())?.trim().slice(0, 200) ?? '';
    ctx.emit(kind, text);
  };
  if (command) return (entry.code = runText(makeContext(S, { host: host.name, user, emit, stdin: ctx.stdin, muted: ctx.muted, budget: ctx.budget }), command));
  S.nextSid += 1;
  entry.shell = true;
  S.shell.push({ host: host.name, user, cwd: homeOf(user), sid: S.nextSid, how: link.how, blob: link.blob, forwards: open, at: S.clock, ...(link.wire ? { wire: link.wire } : {}) });
  ctx.out(`Welcome to Ubuntu 24.04 LTS (${host.name})\n${host.last ? `Last login: ${host.last}\n` : ''}`);
  host.last = `${stamp(S.clock)} from ${link.from}`;
  ctx.mode = { type: 'session' };
  return 0;
}

function scp(ctx, args) {
  const { flags, values, words, strange, missing } = flagsOf(args, 'vpqC', 'ioP');
  if (strange) return unable(ctx, 'scp', strange);
  if (missing || words.length !== 2) return refuse(ctx, 'usage: scp [-i klíč] odkud kam, vzdálená cesta se píše server:/cesta');
  const given = options(ctx, 'scp', values.o);
  if (!given) return 255;
  const side = (text) => {
    const match = /^([^/:]+):(.*)$/s.exec(text);
    if (!match) return { fs: ctx.fs, user: ctx.user, path: ctx.path(text), text, host: ctx.H };
    const call = { target: match[1], options: given, identities: values.i ?? [], port: values.P?.[0] };
    const link = connect(ctx, { ...call, verbose: flags.has('v') });
    if (!link || link.host.role === 'git') return null;
    noteLogin(ctx, link, { call, command: 'scp' });
    const home = homeOf(link.user);
    return { fs: link.host.fs, user: link.user, path: vfs.resolve(home, match[2] || '.', home, { fs: link.host.fs, user: link.user }), text: match[2] || '.', host: link.host, far: true };
  };
  const from = side(words[0]);
  const to = from && side(words[1]);
  if (!from || !to) return refuse(ctx, 'scp: Connection closed', 255);
  const fail = (error) => {
    if (!(error instanceof vfs.FsError)) throw error;
    return error.message;
  };
  let content;
  try {
    const node = vfs.named(from.fs, from.path, from.text, from.user);
    if (node?.t === 'd') return refuse(ctx, from.far ? `scp: download ${from.path}: not a regular file` : `scp: local "${words[0]}" is not a regular file\nscp: failed to upload file ${words[0]} to ${to.text}`);
    content = vfs.read(from.fs, from.path, from.user);
  } catch (error) {
    return refuse(ctx, from.far ? `scp: ${from.path}: ${fail(error)}` : `scp: stat local "${words[0]}": ${fail(error)}`);
  }
  try {
    const target = to.fs[to.path]?.t === 'd' ? `${to.path === '/' ? '' : to.path}/${vfs.base(from.path)}` : vfs.writable(to.fs, to.path, to.text, to.user);
    vfs.copyFile(from.fs[from.path] ?? vfs.file(content), to.fs, target, to.user, flags.has('p'));
  } catch (error) {
    return refuse(ctx, `scp: ${to.far ? 'dest open' : 'open local'} "${to.path}": ${fail(error)}`);
  }
  const size = new TextEncoder().encode(content).length;
  if (!flags.has('q')) ctx.out(`${vfs.base(from.path).padEnd(45)} 100% ${String(size).padStart(4)}   ${(size / 81).toFixed(1).padStart(5)}KB/s   00:00\n`);
  return 0;
}

// ---------------------------------------------------------------- ssh-keygen

function newPassphrase(ctx, first) {
  for (let n = 0; n < 5; n += 1) {
    const one = ctx.ask(first, 'secret');
    if (ctx.ask('Enter same passphrase again: ', 'secret') === one) return one;
    ctx.out('Passphrases do not match.  Try again.\n');
  }
  return null;
}

function keygen(ctx, args) {
  const { S } = ctx;
  const { flags, values, words, strange, missing } = flagsOf(args, 'lypq', 'tfCNPRFb');
  if (strange) return unable(ctx, 'ssh-keygen', strange);
  if (missing) return refuse(ctx, `ssh-keygen: option requires an argument -- ${missing}`);
  if (words.length) return refuse(ctx, 'Too many arguments.');
  const home = homeFor(ctx);
  const file = values.f ? ctx.path(values.f.at(-1)) : null;
  if (values.R || values.F) return knownHostTool(ctx, file ?? `${home}/.ssh/known_hosts`, { remove: values.R?.at(-1), find: values.F?.at(-1), print: flags.has('l') });
  if (flags.has('l')) return showPrint(ctx, file ?? ctx.path(askFile(ctx, home, 'Enter file in which the key is')));
  if (flags.has('y') || flags.has('p')) {
    const path = file ?? ctx.path(askFile(ctx, home, 'Enter file in which the key is'));
    const { key, warning, problem } = privateKey(ctx, path);
    if (!key) return refuse(ctx, problem === 'No such file or directory' ? `${path}: ${problem}` : `${warning ?? ''}Load key "${path}": ${problem}`, 255);
    const given = key.lock && canAsk(ctx) ? ctx.ask(flags.has('y') ? `Enter passphrase for "${path}": ` : 'Enter old passphrase: ', 'secret') : '';
    if (key.lock) missed(S, given === key.lock ? null : { kind: 'key', host: ctx.host, path });
    if (key.lock && given !== key.lock) return refuse(ctx, `${flags.has('y') ? `Load key "${path}"` : `Failed to load key ${path}`}: incorrect passphrase supplied to decrypt private key`, 255);
    if (flags.has('y')) {
      if (ctx.muted !== true) S.facts[`derived:${key.blob}`] = true;
      ctx.out(publicLine(key));
      return 0;
    }
    ctx.out(`Key has comment '${key.comment}'\n`);
    const fresh = values.N ? secret(values.N.at(-1)) : canAsk(ctx) ? newPassphrase(ctx, 'Enter new passphrase (empty for no passphrase): ') : null;
    if (fresh === null) return 1;
    try {
      vfs.write(ctx.fs, path, privateText({ ...key, lock: fresh }), ctx.user);
    } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      return refuse(ctx, `Saving key "${path}" failed: ${error.message}`);
    }
    ctx.out('Your identification has been saved with the new passphrase.\n');
    return 0;
  }
  const type = values.t?.at(-1) ?? 'ed25519';
  if (type !== 'ed25519') return refuse(ctx, ['rsa', 'ecdsa', 'ed25519-sk', 'ecdsa-sk'].includes(type) ? `simulátor: umí jen klíče ed25519, ne ${type}. Žádný klíč nevznikl` : `unknown key type ${type}`, 255);
  const calm = flags.has('q');
  if (!calm) ctx.out('Generating public/private ed25519 key pair.\n');
  if (!canAsk(ctx) && (!file || !values.N)) return refuse(ctx, 'simulátor: ssh-keygen se potřebuje ptát, pusť ho přímo z terminálu');
  const typed = file ? null : askFile(ctx, home, 'Enter file in which to save the key');
  const path = file ?? ctx.path(typed);
  const shown = file ?? typed;
  const folder = vfs.parent(path);
  if (!ctx.fs[folder] && folder === `${home}/.ssh`) {
    try {
      sshFolder(ctx.fs, folder, ctx.user);
      if (!calm) ctx.out(`Created directory '${folder}'.\n`);
    } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      ctx.err(`Could not create directory '${folder}': ${error.message}\n`);
    }
  }
  if (ctx.fs[path]) {
    ctx.out(`${path} already exists.\n`);
    const over = canAsk(ctx) ? ctx.ask('Overwrite (y/n)? ') : 'n';
    if (!['y', 'yes'].includes(over.trim().toLowerCase())) return 1;
  }
  const lock = values.N ? secret(values.N.at(-1)) : newPassphrase(ctx, `Enter passphrase for "${shown}" (empty for no passphrase): `);
  if (lock === null) return 1;
  try {
    vfs.write(ctx.fs, path, '', ctx.user, { mode: 0o600 });
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return refuse(ctx, `Saving key "${shown}" failed: ${error.message}`);
  }
  S.course.serial += 1;
  const key = { blob: newBlob(`${S.seed} ${S.course.serial}`), comment: values.C?.at(-1) ?? `${ctx.user}@${ctx.host}`, lock };
  if (!calm) ctx.out(`Your identification has been saved in ${path}\n`);
  try {
    saveKey(ctx.fs, path, key, ctx.user);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return refuse(ctx, `Unable to save public key to ${path}.pub: ${error.message}`, 255);
  }
  if (calm) return 0;
  ctx.out(`Your public key has been saved in ${path}.pub\nThe key fingerprint is:\n${fingerprint(key.blob)} ${key.comment}\nThe key's randomart image is:\n${randomart(key.blob)}\n`);
  return 0;
}

function askFile(ctx, home, text) {
  const path = `${home}/.ssh/id_ed25519`;
  return (canAsk(ctx) ? ctx.ask(`${text} (${path}): `).trim() : '') || path;
}

function showPrint(ctx, path) {
  let text;
  try {
    text = vfs.read(ctx.fs, path, ctx.user);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return refuse(ctx, `ssh-keygen: ${path}: ${error.message}`, 255);
  }
  const own = parsePrivate(text);
  const keys = own ? [own] : text.split('\n').flatMap((line) => {
    const key = parsePublic(line);
    return key ? [{ ...key, comment: key.comment || (/^\S+ ssh-ed25519 /.test(line) ? line.split(' ')[0] : 'no comment') }] : [];
  });
  if (!keys.length) return refuse(ctx, `${path} is not a public key file.`, 255);
  const rows = keys.map((key) => `256 ${fingerprint(key.blob)} ${key.comment || 'no comment'} (ED25519)\n`);
  keys.forEach(({ blob }, index) => noteSeen(ctx.S, `print:${blob}`, rows[index]));
  noteSeen(ctx.S, `print:${ctx.host}:${path}`, rows.join(''));
  ctx.out(rows.join(''));
  return 0;
}

function knownHostTool(ctx, path, { remove, find, print }) {
  let text;
  try {
    text = vfs.read(ctx.fs, path, ctx.user);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return refuse(ctx, `Cannot stat ${path}: ${error.message}`, 255);
  }
  const name = remove ?? find;
  // Nový soubor vzniká vedle a starý se jen přejmenuje, takže rozhodují práva složky, ne souboru.
  if (remove && !vfs.can(ctx.fs[vfs.parent(path)], ctx.user, 2)) return refuse(ctx, 'mkstemp: Permission denied', 255);
  const hits = knownHosts(text).filter(({ names }) => names.includes(name));
  if (find) {
    for (const { line, blob } of hits) {
      const row = `${name} ${print ? `ED25519 ${fingerprint(blob)}` : `ssh-ed25519 ${blob}`}\n`;
      noteSeen(ctx.S, `found:${name}`, row);
      ctx.out(`# Host ${name} found: line ${line} \n${row}`);
    }
    return hits.length ? 0 : 1;
  }
  if (!hits.length) {
    ctx.out(`Host ${name} not found in ${path}\n`);
    return 0;
  }
  const gone = new Set(hits.map(({ line }) => line));
  const node = ctx.fs[path];
  if (ctx.fs[`${path}.old`]?.t === 'd') return refuse(ctx, `unlink ${path}.old: Is a directory`, 255);
  ctx.fs[`${path}.old`] = { ...node };
  ctx.fs[path] = { ...vfs.file(text.split('\n').filter((_, index) => !gone.has(index + 1)).join('\n'), ctx.user, node.m & 0o644), mine: true };
  ctx.out(`${hits.map(({ line }) => `# Host ${name} found: line ${line}\n`).join('')}${path} updated.\nOriginal contents retained as ${path}.old\n`);
  return 0;
}

// ---------------------------------------------------------------- ssh-copy-id a GitHub

function copyId(ctx, args) {
  const tool = '/usr/bin/ssh-copy-id';
  // Soubor za -i je nepovinný: `ssh-copy-id -i server` vezme výchozí klíč.
  const at = args.indexOf('-i');
  const bare = at >= 0 && at === args.length - 2;
  const { flags, values, words, strange, missing } = flagsOf(bare ? args.filter((_, i) => i !== at) : args, 'f', 'iop');
  if (strange) return unable(ctx, 'ssh-copy-id', strange);
  if (missing || words.length !== 1) return refuse(ctx, `Usage: ${tool} [-i [soubor s klíčem]] [uživatel@]server`);
  if (flags.has('f')) return unable(ctx, 'ssh-copy-id', '-f');
  const given = options(ctx, 'ssh-copy-id', values.o);
  if (!given) return 1;
  const home = homeFor(ctx);
  const agent = agentOf(ctx);
  let keys;
  let source;
  let path = null;
  if (!values.i && !bare && agent?.keys.length) {
    keys = agent.keys;
    source = 'ssh-add -L';
  } else {
    const found = values.i?.[0] ?? vfs.children(ctx.fs, `${home}/.ssh`).filter((name) => /^id.*\.pub$/.test(name)).map((name) => `${home}/.ssh/${name}`).sort((a, b) => b.endsWith('id_ed25519.pub') - a.endsWith('id_ed25519.pub'))[0];
    if (!found) return refuse(ctx, `${tool}: ERROR: No identities found`);
    const file = ctx.path(found.endsWith('.pub') ? found : `${found}.pub`);
    path = file.slice(0, -4);
    for (const one of [file, path]) {
      const { node, problem } = look(ctx, one);
      if (!node) return refuse(ctx, `\n${tool}: ERROR: failed to open ID file '${one}': ${problem}`);
    }
    const key = parsePublic(vfs.textAt(ctx.fs, file) ?? '');
    if (!key) return refuse(ctx, `${tool}: ERROR: No identities found`);
    keys = [key];
    source = `"${file}"`;
  }
  const [target] = words;
  const call = { target, options: given, identities: [], port: values.p?.[0] };
  ctx.err(`${tool}: INFO: Source of key(s) to be installed: ${source}\n${tool}: INFO: attempting to log in with the new key(s), to filter out any that are already installed\n`);
  const alone = path ? derive(ctx, { env: { __proto__: null, ...ctx.env, SSH_AUTH_SOCK: undefined } }) : ctx;
  const fresh = [];
  for (const key of keys) {
    const only = { ...call, quiet: true, only: key.blob, options: { ...given, identityfile: undefined, identitiesonly: path ? 'yes' : 'no', preferredauthentications: 'publickey' }, identities: path ? [path] : [] };
    if (connect(alone, only)) continue;
    if (!only.denied) return 1;
    fresh.push(key);
  }
  if (!fresh.length) return refuse(ctx, `\n${tool}: WARNING: All keys were skipped because they already exist on the remote system.\n\t\t(if you think this is a mistake, you may want to use -f option)\n`, 0);
  ctx.err(`${tool}: INFO: ${fresh.length} key(s) remain to be installed -- if you are prompted now it is to install the new keys\n`);
  const link = connect(ctx, call);
  if (!link || link.host.role === 'git') return 1;
  const { host, user } = link;
  const file = keysFile(user);
  const old = vfs.textAt(host.fs, file) ?? '';
  const text = `${old}${old && !old.endsWith('\n') ? '\n' : ''}${fresh.map(publicLine).join('')}`;
  try {
    sshFolder(host.fs, vfs.parent(file), user);
    vfs.write(host.fs, file, text, user, { mode: 0o600 });
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return refuse(ctx, `sh: 1: cannot create .ssh/authorized_keys: ${error.message}`);
  }
  const shown = `ssh ${values.i || bare ? `-i ${path} ` : ''}${values.p ? `-p ${values.p[0]} ` : ''}'${target}'`;
  ctx.out(`\nNumber of key(s) added: ${fresh.length}\n\nNow try logging into the machine, with: "${shown}"\nand check to make sure that only the key(s) you wanted were added.\n\n`);
  return 0;
}

const isGitHub = (host) => host.role === 'git';

/** `gh ssh-key`: totéž, co jde na GitHubu naklikat v Settings, SSH and GPG keys. */
function gh(ctx, args) {
  const github = Object.values(ctx.S.hosts).find(isGitHub);
  const [area, verb, ...rest] = args;
  if (!github || area !== 'ssh-key' || !['add', 'list', 'delete'].includes(verb)) return refuse(ctx, 'simulátor: gh tu umí jen ssh-key add, ssh-key list a ssh-key delete');
  if (verb === 'list') {
    if (rest.length) return refuse(ctx, `simulátor: gh ssh-key list neumí ${rest[0]}`);
    if (!github.keys.length) return refuse(ctx, 'no SSH keys present in the GitHub account');
    const wide = Math.max(5, ...github.keys.map(({ title }) => title.length));
    const rows = github.keys.map(({ id, title, blob, added }) => `${title.padEnd(wide)}  ${id}  ssh-ed25519 ${blob.slice(0, 13)}...${blob.slice(-14)}  authentication  ${added}\n`).join('');
    noteSeen(ctx.S, 'gh', rows);
    ctx.out(`${'TITLE'.padEnd(wide)}  ID         KEY                                        TYPE            ADDED\n${rows}`);
    return 0;
  }
  if (verb === 'add') {
    const files = [];
    let title = '';
    for (let i = 0; i < rest.length; i += 1) {
      const [flag, value] = rest[i].startsWith('--title=') ? ['--title', rest[i].slice(8)] : [rest[i], null];
      if (['--title', '-t'].includes(flag)) title = value ?? rest[(i += 1)] ?? '';
      else if (flag.startsWith('-')) return unable(ctx, 'gh ssh-key add', flag);
      else files.push(flag);
    }
    if (files.length !== 1) return refuse(ctx, 'public key file missing');
    let text;
    try {
      text = ctx.read(files[0]);
    } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      return refuse(ctx, `open ${files[0]}: ${error.message.toLowerCase()}`);
    }
    const key = parsePublic(text);
    if (!key) return refuse(ctx, 'HTTP 422: Validation Failed (https://api.github.com/user/keys)\nkey is invalid. You must supply a key in OpenSSH public key format');
    if (github.keys.some(({ blob }) => blob === key.blob)) ctx.err('✓ Public key already exists on your account\n');
    else {
      ctx.S.course.serial += 1;
      github.keys.push({ id: 118203300 + ctx.S.course.serial * 17, title: title || '(bez názvu)', blob: key.blob, added: 'less than a minute ago' });
      ctx.err('✓ Public key added to your account\n');
    }
    return 0;
  }
  const words = rest.filter((word) => !['--yes', '-y'].includes(word));
  if (words.length !== 1 || words[0].startsWith('-')) return refuse(ctx, 'cannot delete: key id required');
  const key = github.keys.find(({ id }) => String(id) === words[0]);
  if (!key) return refuse(ctx, 'HTTP 404: Not Found (https://api.github.com/user/keys/' + words[0] + ')');
  if (words.length === rest.length) {
    if (!canAsk(ctx)) return refuse(ctx, '--yes required when not running interactively');
    if (ctx.ask(`? Type ${key.title} to confirm deletion: `).trim() !== key.title) return refuse(ctx, 'X Sorry, your reply was invalid');
  }
  github.keys = github.keys.filter((one) => one !== key);
  ctx.out(`✓ SSH key "${key.title}" (${key.id}) deleted from your account\n`);
  return 0;
}

const laptop = (host) => host === 'notebook';
/** Příkazy, které v kurzu nahrazují nebo doplňují ty z misí. */
export const COURSE_COMMANDS = {
  ssh: { help: 'přihlásí tě na server; ssh -v vypíše, co se při tom děje', run: ssh },
  scp: { help: 'zkopíruje soubor mezi stroji: scp soubor server:/cesta', run: scp },
  'ssh-keygen': { help: 'vyrobí klíč (-t ed25519 -f soubor), ukáže otisk (-lf), zapomene server (-R)', run: keygen },
  'ssh-copy-id': { help: 'nahraje veřejný klíč na server: ssh-copy-id -i klíč.pub uživatel@server', on: laptop, run: copyId },
  'ssh-agent': { help: 'spustí agenta, který drží odemčené klíče: eval "$(ssh-agent -s)"', on: laptop, run: sshAgent },
  'ssh-add': { help: 'dá klíč agentovi; -l vypíše, -t 3600 na hodinu, -D zapomene všechny', on: laptop, run: sshAdd },
  gh: { help: 'GitHub z terminálu: gh ssh-key add, list, delete', on: laptop, run: gh },
  sshd: { help: 'sshd -t zkontroluje nastavení SSH serveru, sshd -T ho vypíše (se sudo)', on: (host) => !laptop(host), run: sshd },
  eval: { help: 'spustí text jako příkaz', run: (ctx, args) => runText(ctx, args.join(' ')) },
  unset: {
    help: 'zapomene proměnnou',
    run: (ctx, args) => {
      for (const name of args) {
        delete ctx.env[name];
        ctx.exported.delete(name);
      }
      return 0;
    },
  },
  reboot: { help: '', on: (host) => !laptop(host), run: (ctx) => refuse(ctx, 'simulátor: v kurzu servery běží pořád, restart tu není') },
};
