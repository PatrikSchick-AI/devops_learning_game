// Serverová strana SSH v kurzu: nastavení sshd, komu server otevře a co o tom napíše do logu.
import * as vfs from './fs.js';
import { noteSeen, stamp } from './world.js';
import { fingerprint, parsePublic } from './sshkeys.js';

const MAIN = '/etc/ssh/sshd_config';
/** Všechna klíčová slova z manuálu sshd_config(5) a UsePAM z linuxové verze. Podle nich se pozná překlep. */
const WORDS = new Set(`AcceptEnv AddressFamily AgentSocketPath AllowAgentForwarding AllowGroups AllowStreamLocalForwarding AllowTcpForwarding AllowUsers
AuthenticationMethods AuthorizedKeysCommand AuthorizedKeysCommandUser AuthorizedKeysFile AuthorizedPrincipalsCommand AuthorizedPrincipalsCommandUser
AuthorizedPrincipalsFile Banner CASignatureAlgorithms ChannelTimeout ChrootDirectory Ciphers ClientAliveCountMax ClientAliveInterval Compression DenyGroups DenyUsers
DisableForwarding ExposeAuthInfo FingerprintHash ForceCommand GatewayPorts GSSAPIAuthentication GSSAPICleanupCredentials GSSAPIDelegateCredentials
GSSAPIStrictAcceptorCheck HostbasedAcceptedAlgorithms HostbasedAuthentication HostbasedUsesNameFromPacketOnly HostCertificate HostKey HostKeyAgent HostKeyAlgorithms
IgnoreRhosts IgnoreUserKnownHosts Include IPQoS KbdInteractiveAuthentication KerberosAuthentication KerberosGetAFSToken KerberosOrLocalPasswd KerberosTicketCleanup
KexAlgorithms ListenAddress LoginGraceTime LogLevel LogVerbose MACs Match MaxAuthTries MaxSessions MaxStartups ModuliFile PasswordAuthentication PermitEmptyPasswords
PermitListen PermitOpen PermitRootLogin PermitTTY PermitTunnel PermitUserEnvironment PermitUserRC PerSourceMaxStartups PerSourceNetBlockSize PerSourcePenalties
PerSourcePenaltyExemptList PidFile Port PrintLastLog PrintMotd PubkeyAcceptedAlgorithms PubkeyAuthentication PubkeyAuthOptions RDomain RefuseConnection RekeyLimit
RequiredRSASize RevokedKeys SecurityKeyProvider SetEnv SshdAuthPath SshdSessionPath StreamLocalBindMask StreamLocalBindUnlink StrictModes Subsystem SyslogFacility
TCPKeepAlive TrustedUserCAKeys UnusedConnectionTimeout UseDNS UsePAM VersionAddendum WarnWeakCrypto X11DisplayOffset X11Forwarding X11UseLocalhost XAuthLocation`.toLowerCase().split(/\s+/));
/** Starší jména téže volby. Bere je server i klient, viz servconf.c a readconf.c v OpenSSH 9.6. */
const ALIASES = new Map([['challengeresponseauthentication', 'kbdinteractiveauthentication'], ['skeyauthentication', 'kbdinteractiveauthentication']]);
export const wordOf = (name) => ALIASES.get(name.toLowerCase()) ?? name.toLowerCase();
/** Volby, které v simulaci opravdu něco dělají, a hodnoty, které smí mít. */
const VALUES = {
  passwordauthentication: ['yes', 'no'], pubkeyauthentication: ['yes', 'no'], kbdinteractiveauthentication: ['yes', 'no'],
  permitrootlogin: ['yes', 'no', 'prohibit-password', 'without-password'],
};
/** Tyhle by na skutečném serveru změnily, kdo se přihlásí. Simulátor je neumí, takže s nimi nastavení nenačte. */
const UNABLE = ['allowusers', 'allowgroups', 'denyusers', 'denygroups', 'authenticationmethods', 'authorizedkeysfile', 'authorizedkeyscommand', 'listenaddress', 'match', 'port', 'strictmodes', 'trustedusercakeys', 'forcecommand', 'chrootdirectory', 'disableforwarding', 'allowtcpforwarding', 'maxauthtries'];
const INCLUDE_DEPTH = 16; // stejná mez jako v OpenSSH
const DEFAULTS = { passwordauthentication: 'yes', pubkeyauthentication: 'yes', kbdinteractiveauthentication: 'yes', permitrootlogin: 'prohibit-password' };

/** Přečte nastavení z disku. Platí první nalezená hodnota a Include se čte na místě, kde stojí. */
export function readConfig(host) {
  const conf = {};
  const from = {}; // odkud hodnota je, ať jde vysvětlit, proč pozdější řádek neplatí
  const wrong = [];
  const unable = [];
  let reads = 0;
  const readFile = (path, depth = 0) => {
    const bad = [];
    reads += 1;
    if (depth > INCLUDE_DEPTH || reads > 500) {
      wrong.push('Too many recursive configuration includes');
      return;
    }
    for (const [index, raw] of (vfs.textAt(host.fs, path) ?? '').split('\n').entries()) {
      const words = (raw.replace(/(^|\s)#.*$/, '').match(/"[^"]*"|[^\s="]+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));
      if (!words.length) continue;
      const [name, ...values] = words;
      const key = wordOf(name);
      const place = `${path} line ${index + 1}`;
      if (!WORDS.has(key)) bad.push(`${path}: line ${index + 1}: Bad configuration option: ${name}`);
      else if (!values.length) bad.push(`${place}: no argument after keyword "${name}"`);
      else if (key === 'include') {
        for (const pattern of values) {
          const folder = vfs.parent(pattern);
          for (const file of vfs.children(host.fs, folder).filter((one) => vfs.matches(vfs.base(pattern), one))) {
            readFile(`${folder}/${file}`, depth + 1);
            if (wrong.length) return;
          }
        }
      } else if (Object.hasOwn(VALUES, key) && values.length > 1) bad.push(`${place}: keyword ${name} extra arguments at end of line`);
      else if (Object.hasOwn(VALUES, key) && !VALUES[key].includes(values[0].toLowerCase())) {
        wrong.push(`${place}: unsupported option "${values[0]}".`);
        return;
      } else {
        if (UNABLE.includes(key)) unable.push(name);
        if (conf[key] === undefined) {
          conf[key] = Object.hasOwn(VALUES, key) ? values[0].toLowerCase() : values.join(' ');
          from[key] = path;
        }
      }
    }
    if (bad.length) wrong.push(...bad, `${path}: terminating, ${bad.length} bad configuration options`);
  };
  readFile(MAIN);
  return { conf: { ...DEFAULTS, ...conf }, from, wrong, unable };
}

const running = ({ conf }) => Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, conf[key]]));
export function startSshd(host) {
  host.sshd = { active: true, conf: running(readConfig(host)) };
}

export function writeLog(S, host, text) {
  host.nextPid += 1;
  host.journal = [...host.journal, { unit: 'ssh.service', t: S.clock, from: `sshd[${host.nextPid}]`, text }].slice(-200);
}

/** `sshd -t` zkontroluje soubory, `sshd -T` vypíše, co z nich vychází. */
export function sshd(ctx, args) {
  const flag = args.find((arg) => /^-[tT]$/.test(arg));
  if (!flag || args.length > 1) {
    ctx.err('simulátor: sshd umí jen -t (kontrola nastavení) a -T (výpis nastavení). Běžící službu řídí systemctl\n');
    return 1;
  }
  if (ctx.user !== 'root') {
    ctx.err('Unable to load host key: /etc/ssh/ssh_host_ed25519_key\nsshd: no hostkeys available -- exiting.\n');
    return 1;
  }
  const { conf, wrong } = readConfig(ctx.H);
  if (wrong.length) {
    ctx.err(`${wrong.join('\n')}\n`);
    return 255;
  }
  if (flag === '-t') {
    ctx.S.facts[`sshd-t:${ctx.host}`] = running({ conf });
    return 0;
  }
  const rows = {
    port: '22', addressfamily: 'any', listenaddress: '0.0.0.0:22', usepam: 'yes', logingracetime: '120', maxauthtries: '6', permitrootlogin: conf.permitrootlogin === 'prohibit-password' ? 'without-password' : conf.permitrootlogin, /* OpenSSH 9.6 v Ubuntu 24.04 vypisuje starší jméno */ pubkeyauthentication: conf.pubkeyauthentication,
    passwordauthentication: conf.passwordauthentication, kbdinteractiveauthentication: conf.kbdinteractiveauthentication, x11forwarding: conf.x11forwarding ?? 'no', strictmodes: 'yes', permitemptypasswords: 'no',
    loglevel: 'INFO', authorizedkeysfile: '.ssh/authorized_keys .ssh/authorized_keys2', hostkey: '/etc/ssh/ssh_host_ed25519_key',
  };
  const text = Object.entries(rows).map(([name, value]) => `${name} ${value}\n`).join('');
  noteSeen(ctx.S, `sshd-T:${ctx.host}`, text);
  ctx.out(text);
  return 0;
}

/** Služba ssh pod systemctl. Otevřených spojení se reload ani restart nedotkne. */
export function sshService(ctx, verb, name, deny) {
  const { S, H: host } = ctx;
  const { sshd: service } = host;
  if (name === 'sshd.service') {
    const text = `Unit ${name} could not be found.`;
    ctx.err(verb === 'status' ? `${text}\n` : `Failed to ${verb} ${name}: Unit ${name} not found.\n`);
    return verb === 'status' ? 4 : 5;
  }
  if (verb === 'is-active' || verb === 'is-enabled') {
    ctx.out(verb === 'is-enabled' ? 'enabled\n' : service.active ? 'active\n' : 'failed\n');
    return verb === 'is-enabled' || service.active ? 0 : 3;
  }
  if (verb === 'status') {
    ctx.out(`${service.active ? '●' : '×'} ssh.service - OpenBSD Secure Shell server\n     Loaded: loaded (/usr/lib/systemd/system/ssh.service; enabled; preset: enabled)\n     Active: ${service.active ? 'active (running)' : 'failed (Result: exit-code)'}\n\n`);
    const lines = host.journal.filter((line) => line.unit === name).slice(-6);
    noteSeen(S, `journal:${ctx.host}`, lines.map(({ text }) => text).join('\n'));
    for (const { t, from, text } of lines) ctx.out(`${stamp(t)} ${host.name} ${from}: ${text}\n`);
    return service.active ? 0 : 3;
  }
  if (verb === 'enable') return ctx.user === 'root' ? 0 : deny(`${verb} ${name}`); // start po zapnutí už povolený je
  if (!['reload', 'restart', 'start'].includes(verb)) {
    ctx.err(`simulátor: systemctl ${verb} ssh by ti zavřel dveře na server, nic se nezměnilo\n`);
    return 1;
  }
  if (ctx.user !== 'root') return deny(`${verb} ${name}`);
  if (verb === 'start' && service.active) return 0;
  if (verb === 'reload' && !service.active) {
    ctx.err('ssh.service is not active, cannot reload.\n');
    return 1;
  }
  const found = readConfig(host);
  if (found.unable.length && !found.wrong.length) {
    ctx.err(`simulátor: volbu ${found.unable[0]} v nastavení sshd neumí, takže nastavení nenačetl a dál platí to předchozí\n`);
    return 1;
  }
  if (found.wrong.length) {
    for (const line of found.wrong) writeLog(S, host, line);
    // Reload spustí nejdřív sshd -t, takže s chybou nechá běžet staré nastavení. Restart službu už zastavil a nová nenaběhne.
    if (verb !== 'reload') service.active = false;
    ctx.err(`Job for ${name} failed because the control process exited with error code.\nSee "systemctl status ${name}" and "journalctl -xeu ${name}" for details.\n`);
    return 1;
  }
  Object.assign(service, { active: true, conf: running(found), loadedAt: (S.course.count += 1) }); // stejné počítadlo jako přihlášení
  writeLog(S, host, 'Server listening on 0.0.0.0 port 22.');
  return 0;
}

/** Způsoby přihlášení a volba, která je na serveru povoluje. Na heslo se umí zeptat dva, druhý přes PAM. */
const WAYS = { publickey: 'pubkeyauthentication', password: 'passwordauthentication', 'keyboard-interactive': 'kbdinteractiveauthentication' };
/** Způsoby přihlášení, které server nabízí. */
export const methods = (host) => (host.role === 'git' ? ['publickey'] : Object.keys(WAYS).filter((way) => host.sshd.conf[WAYS[way]] === 'yes'));

export const homeOf = (user) => (user === 'root' ? '/root' : `/home/${user}`);
export const keysFile = (user) => `${homeOf(user)}/.ssh/authorized_keys`;
/** Řádky s klíči, jak je přečte sshd: s právy uživatele, takže co nepřečte on, to nepřečte ani server. */
function keyLines(host, user) {
  if (!vfs.textAt(host.fs, keysFile(user)) || !vfs.readable(host.fs, keysFile(user), user)) return [];
  return host.fs[keysFile(user)].c.split('\n').flatMap((text, index) => {
    const key = parsePublic(text);
    return key ? [{ ...key, line: index + 1 }] : [];
  });
}
export const authorized = (host, user) => keyLines(host, user).filter(({ options }) => !options);
/** Volby před klíčem podle sshd(8). Neznámé slovo řádek vyřadí i doopravdy, tyhle vyřadí jen simulátor a musí to říct. */
const KEY_OPTIONS = /^(agent-forwarding|cert-authority|command|environment|expiry-time|from|no-[a-z0-9-]+|permitlisten|permitopen|port-forwarding|principals|pty|restrict|tunnel|user-rc|verify-required|x11-forwarding)(?![a-z0-9-])/i;
export const limited = (host, user, blob) => (host.role === 'git' ? null : keyLines(host, user).find((key) => key.blob === blob && KEY_OPTIONS.test(key.options)) ?? null);

/** Proč sshd souboru s klíči nevěří: může ho přepsat někdo jiný. Kontroluje soubor i každou složku až k domovské. */
export function looseModes(host, user) {
  const home = homeOf(user);
  const path = [keysFile(user), `${home}/.ssh`, home].find((one) => {
    const node = host.fs[one];
    return node && (![user, 'root'].includes(node.o) || node.m & 0o022);
  });
  return path ? { path, kind: host.fs[path].t === 'd' ? 'directory' : 'file' } : null;
}

/** Proč sshd soubor s klíči přeskočil: { log, remote }, kde `remote` pošle i přihlášenému klientovi. Null, když ho přečetl. */
export function skipped(host, user) {
  const file = keysFile(user);
  if (host.sshd.conf.pubkeyauthentication !== 'yes' || !host.fs[file]) return null;
  if (!vfs.readable(host.fs, file, user)) return { log: `Could not open user '${user}' authorized keys '${file}': Permission denied` };
  const loose = looseModes(host, user);
  const why = loose && `bad ownership or modes for ${loose.kind} ${loose.path}`;
  return why ? { log: `Authentication refused: ${why}`, remote: `Ignored authorized keys: ${why}` } : null;
}

/** Pustí server uživatele s tímhle klíčem? */
export function acceptsKey(host, user, blob) {
  if (host.role === 'git') return user === 'git' && host.keys.some((key) => key.blob === blob);
  if (!Object.hasOwn(host.accounts, user) || (user === 'root' && host.sshd.conf.permitrootlogin === 'no')) return false;
  return host.sshd.conf.pubkeyauthentication === 'yes' && !looseModes(host, user) && authorized(host, user).some((key) => key.blob === blob);
}

export function acceptsPassword(host, user, given, way = 'password') {
  if (!Object.hasOwn(host.accounts ?? {}, user) || !methods(host).includes(way)) return false;
  return given !== '' && host.accounts[user] === given && (user !== 'root' || host.sshd.conf.permitrootlogin === 'yes');
}

const LOGGED = { password: 'password', 'keyboard-interactive': 'keyboard-interactive/pam' };
/** Co o pokusu napíše sshd do svého logu. */
export function logLogin(S, host, user, from, result, { blob, way = 'password' } = {}) {
  if (host.role === 'git') return;
  const place = `${user} from ${from} port ${40000 + (host.nextPid * 37) % 20000}`;
  if (result === 'key') writeLog(S, host, `Accepted publickey for ${place} ssh2: ED25519 ${fingerprint(blob)}`);
  else if (result === 'password') writeLog(S, host, `Accepted ${LOGGED[way]} for ${place} ssh2`);
  else if (result === 'bad-password') {
    // Druhou cestou hlásí špatné heslo PAM a řádek Failed přidá sshd jen u neznámého uživatele: sshpam_query a auth_log v OpenSSH 9.6.
    const known = Object.hasOwn(host.accounts, user);
    if (way === 'keyboard-interactive') writeLog(S, host, `error: PAM: Authentication failure for ${known ? '' : 'illegal user '}${user} from ${from}`);
    if (way === 'password' || !known) writeLog(S, host, `Failed ${LOGGED[way]} for ${known ? '' : 'invalid user '}${place} ssh2`);
  }
  else writeLog(S, host, `Connection closed by authenticating user ${place.replace(' from', '')} [preauth]`);
}
