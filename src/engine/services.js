// Procesy a služby: server hry, systemd, nginx a logrotate.
import * as vfs from './fs.js';
import { userOf } from './accounts.js';
import { makeContext, noEntry, runText, runWords } from './shell.js';
import { sshService } from './sshd.js';
import { topicOf } from './topics.js';
import { APP, GB, LOG_ROTATE, NGINX_MAIN, NIGHT_LOG, PORT, SYSTEM_DISK, appOf, diskFull, hostByAddress, listening, noteSeen, rehearsal, serves, stamp } from './world.js';

const SYSTEMD = '/etc/systemd/system';
const RESTARTS = { always: ['crash', 'term'], 'on-success': ['term'], 'on-failure': ['crash'], 'on-abnormal': ['crash'], 'on-abort': ['crash'] };

// ---------------------------------------------------------------- server hry

/** Zapíše řádek do logu hry. `last` říká, že jím hra končí. */
export function appLog(S, host, proc, text, last = false) {
  const node = host.fs[proc.log];
  if (node?.t !== 'f') return;
  const line = `${stamp(S.clock)} ${text}`;
  node.c = `${node.c}${line}\n`.split('\n').slice(-80).join('\n');
  node.log = last ? line : node.log ?? '';
}

/** Poslední slovo hry, které v souboru opravdu ještě stojí. Co si do něj hráč připsal sám, tím není. */
const lastWord = (host, { log, c }) => (host.role === 'app' && log && c.includes(log) ? log : null);
/** Je na serveru ještě kde najít, proč hra skončila? */
export const keepsDeath = (host) => Object.values(host.fs).some((node) => lastWord(host, node)) || host.journal.some(({ death }) => death);

/** Poslední slova hry, ke kterým se hráč dostal z logu nebo journalu. Díky nim je hra pozná i za rourou nebo v kopii. */
function noteDeath(S, line) {
  if (line && !S.facts.deaths?.includes(line)) S.facts.deaths = [...(S.facts.deaths ?? []), line].slice(-100);
}
export function noteLog(S, host, path) {
  if (host.fs[path]?.t === 'f') noteDeath(S, lastWord(host, host.fs[path]));
}
/** Ukazuje text poslední slova hry? Řádek, který hráč nevzal z logu, ale sám ho vypsal, se nepočítá. */
export const showsDeath = (S, text) => (S.facts.deaths ?? []).some((line) => text.includes(line));

/** Adresa, na které jde naslouchat: všechny, místní, nebo vlastní adresa stroje. */
function bindAddress(host, wanted) {
  if (wanted === 'localhost') return '127.0.0.1';
  const own = ['0.0.0.0', '::', host.ip, host.priv].includes(wanted) || /^127(\.\d{1,3}){3}$/.test(wanted);
  return own ? wanted : null;
}

export function startApp(ctx) {
  const { S, H: host } = ctx;
  const say = (text) => ctx.err(`${text}\n`);
  const folder = ctx.cwd;
  const config = vfs.textAt(ctx.fs, `${folder}/config.ini`) ?? '';
  const setting = (name) => new RegExp(`^\\s*${name}\\s*=\\s*(\\S+)`, 'm').exec(config)?.[1];
  const bind = bindAddress(host, setting('bind') ?? '0.0.0.0');
  const port = Number(setting('port') ?? PORT);
  if (!bind) {
    say(`krypta-server: config.ini: bind ${setting('bind')}: Cannot assign requested address`);
    return 1;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    say(`krypta-server: config.ini: ${setting('port')} není číslo portu`);
    return 1;
  }
  const version = vfs.textAt(ctx.fs, `${folder}/VERSION`)?.trim();
  if (!version) {
    say('krypta-server: v aktuální složce chybí soubor VERSION, spusť mě ze složky hry');
    return 1;
  }
  if (host.procs.some((p) => p.app && p.port === port) || (host.nginx?.active && listening(host).some((at) => at.port === port))) {
    say(`krypta-server: bind ${bind}:${port}: Address already in use`);
    return 1;
  }
  if (diskFull(host)) {
    say(`krypta-server: ${folder}/logs/server.log: No space left on device`);
    return 1;
  }
  const log = `${folder}/logs/server.log`;
  ctx.fs[`${folder}/logs`] ??= vfs.dir(ctx.user);
  if (ctx.fs[`${folder}/logs`].t === 'd') ctx.fs[log] ??= vfs.file('', ctx.user);
  if (ctx.fs[log]?.t !== 'f') {
    say(`krypta-server: ${log}: ${ctx.fs[log] ? 'Is a directory' : 'Not a directory'}`);
    return 1;
  }
  const proc = {
    pid: (host.nextPid += 7), user: ctx.user, cmd: `./krypta-server --port ${port}`, app: 'krypta', ver: version, bind, port, log, cwd: folder,
    via: ctx.nohup ? 'nohup' : ctx.via, sid: ctx.sid, svc: ctx.unit ?? null, started: S.clock,
  };
  host.procs.push(proc);
  const lines = [`krypta-server ${version} startuje`, `posloucham na ${bind}:${port}`];
  for (const line of lines) {
    appLog(S, host, proc, `INFO ${line}`);
    ctx.out(`INFO ${line}\n`);
  }
  if (ctx.via === 'systemd') return 0;
  if (ctx.background) {
    ctx.err(`[1] ${proc.pid}\n`);
    return 0;
  }
  if (!ctx.tty) {
    // Vzdálený příkaz nebo skript by na programu na popředí visel navždy.
    stopProcess(S, host, proc, 'SIGINT');
    say('simulátor: program běží na popředí a příkaz by na něm visel napořád, zastaveno');
    return 130;
  }
  ctx.mode = { type: 'app', host: ctx.host, pid: proc.pid };
  return 0;
}

/** Konec procesu. U služby rozhodne systemd podle Restart=, jestli ji zvedne. */
export function stopProcess(S, host, proc, signal) {
  if (!host.procs.includes(proc)) return false;
  if (signal !== 'SIGKILL') appLog(S, host, proc, signal === 'SIGSEGV' ? 'FATAL neočekávaná chyba, proces končí' : `WARN ${signal} received, koncim`, true);
  host.procs = host.procs.filter((p) => p !== proc);
  if (proc.app) host.leaked = 0; // se zavřeným souborem se uvolní i místo po smazaném logu
  if (!proc.svc) return false;
  const unit = host.units[proc.svc];
  const kind = ['SIGTERM', 'SIGINT', 'SIGHUP'].includes(signal) ? 'term' : 'crash';
  journal(S, host, proc.svc, `Main process exited, code=${kind === 'crash' ? 'killed' : 'exited'}, signal=${signal}`, { death: true });
  unit.active = false;
  unit.failed = kind === 'crash';
  if (!Object.hasOwn(RESTARTS, unit.def.restart) || !RESTARTS[unit.def.restart].includes(kind)) return false;
  journal(S, host, proc.svc, 'Scheduled restart job, restart counter is at 1.');
  return launch(S, host, proc.svc);
}

export function hangup(S, host, matches = () => true) {
  for (const proc of host.procs.filter((p) => p.via === 'ssh' && matches(p))) stopProcess(S, host, proc, 'SIGHUP');
}

export function reboot(S, host) {
  Object.assign(host, { procs: [], leaked: 0, booted: S.clock });
  if (host.nginx) {
    // Po startu platí to, co je na disku. S chybou v konfiguraci nginx nenaběhne.
    const { ok, conf } = nginxTest(S, host);
    Object.assign(host.nginx, { active: host.nginx.enabled && ok, loaded: ok ? conf : host.nginx.loaded });
  }
  for (const [name, unit] of Object.entries(host.units)) {
    Object.assign(unit, { active: false, failed: false, raw: null });
    if (unit.enabled && boots(unit) && unitFile(host, name)) launch(S, host, name);
  }
}

/** Spadne proces hry. Vrací true, když se bez zásahu vrátil. */
export function crash(S, host) {
  const proc = appOf(host);
  if (!proc) return serves(host);
  stopProcess(S, host, proc, 'SIGSEGV');
  return serves(host);
}

/** Místo, které na cestě drží otevřený log hry. */
const heldSize = (host, path) => vfs.subtree(host.fs, path).filter((key) => host.procs.some((proc) => proc.log === key))
  .reduce((sum, key) => sum + (host.fs[key].size ?? 0), 0);

/** Smaže soubor nebo složku. Log, který má hra otevřený, zabírá místo dál, dokud ho proces nezavře. */
export function erase(host, path, user) {
  const size = heldSize(host, path);
  vfs.remove(host.fs, path, user);
  for (const repo of Object.keys(host.git)) if (`${repo}/.git` === path || `${repo}/`.startsWith(`${path}/`)) delete host.git[repo];
  host.leaked = (host.leaked ?? 0) + size;
}

/** Přesune soubor nebo složku. Přepsaný log, který má hra otevřený, zabírá místo dál stejně jako smazaný. */
export function relocate(host, from, to, user) {
  const size = heldSize(host, to);
  vfs.move(host.fs, from, to, user);
  host.leaked = (host.leaked ?? 0) + size;
  carry(host, from, to, true);
}

/** Repozitáře ve složce jdou s ní, kromě těch, jejichž `.git` se nezkopíroval (`skipped`). Při přesunu i otevřené logy a složka, ve které hra běží. */
export function carry(host, from, to, moving, skipped = []) {
  const place = (path) => (path === from || path?.startsWith(`${from}/`) ? to + path.slice(from.length) : null);
  for (const repo of Object.keys(host.git)) {
    if (!place(repo) || skipped.some((path) => `${repo}/.git/`.startsWith(`${path}/`))) continue;
    host.git[place(repo)] = structuredClone(host.git[repo]);
    if (moving) delete host.git[repo];
  }
  // Složka .git přesunutá do jiného projektu vezme historii s sebou. Pod jiným jménem ji Git nenajde, ale po návratu zase ano.
  const [old, next] = [from, to].map((path) => (vfs.base(path) === '.git' ? vfs.parent(path) : null));
  if (next && host.git[old]) host.git[next] = structuredClone(host.git[old]);
  if (moving) for (const proc of host.procs) Object.assign(proc, { log: place(proc.log) ?? proc.log, cwd: place(proc.cwd) ?? proc.cwd });
}

/** Volné jméno, pod které jde věc z téhle cesty odložit. */
export function spare(host, path) {
  let to = `${path}.zaloha`;
  for (let n = 2; host.fs[to]; n += 1) to = `${path}.zaloha${n}`;
  return to;
}

/** Uvolní cestu, kterou potřebuje hra. Soubory hráče nikdy nemaže ani nepřepisuje, jen je odloží vedle. */
export function putAside(host, path) {
  const to = spare(host, path);
  for (const key of vfs.subtree(host.fs, path)) {
    host.fs[to + key.slice(path.length)] = host.fs[key];
    delete host.fs[key];
  }
  carry(host, path, to, true);
  return to;
}

// ---------------------------------------------------------------- systemd

/** Cíle, které server při startu opravdu dosáhne. Služba připojená k jinému se sama nespustí. */
const BOOT_TARGETS = ['multi-user.target', 'default.target', 'graphical.target', 'basic.target', 'sysinit.target'];
/** Postup uložený starší verzí hry si cíle nepamatuje, tam zapnutá služba startovala vždycky. */
export const boots = ({ targets }) => !targets || targets.some((name) => BOOT_TARGETS.includes(name));

/** Znaky před cestou v ExecStart=, třeba `-` pro „chyba nevadí“. K příkazu nepatří. */
const PREFIX = /^[-@:+!]+/;
/** Příkaz z ExecStart= po slovech, první je program. */
export const wordsOf = (exec) => [...exec.replace(PREFIX, '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c);
export function parseUnit(text) {
  const def = { exec: '', user: 'root', cwd: '/', restart: 'no', wanted: [], description: '', problem: null };
  let section = '';
  let starts = 0;
  let type = 'simple';
  text.split('\n').forEach((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) return;
    const head = /^\[(\w+)\]$/.exec(line);
    if (head) {
      section = head[1];
      return;
    }
    const at = line.indexOf('=');
    if (at < 1) return;
    const [key, value] = [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    if (section === 'Unit' && key === 'Description') def.description = value;
    if (section === 'Service') {
      if (key === 'ExecStart') {
        def.exec = value;
        starts = value ? starts + 1 : 0; // prázdný ExecStart= předchozí zahodí
      }
      if (key === 'Type') type = value;
      if (key === 'User') def.user = { '': 'root', 0: 'root', 1000: 'deploy' }[value] ?? value;
      if (key === 'WorkingDirectory') def.cwd = value;
      if (key === 'Restart') def.restart = value;
    }
    if (section === 'Install' && ['WantedBy', 'RequiredBy'].includes(key)) def.wanted = value ? [...def.wanted, ...value.split(/\s+/)] : [];
  });
  const folder = def.cwd.replace(/^-/, '') || '/';
  if (folder === '~') def.cwd = def.user === 'root' ? '/root' : `/home/${def.user}`;
  else if (folder.startsWith('/')) def.cwd = vfs.resolve('/', folder);
  else def.problem = `WorkingDirectory= path is not absolute: ${folder}`;
  if (starts > 1) def.problem = 'Service has more than one ExecStart= setting, which is only allowed for Type=oneshot services. Refusing.';
  if (!['simple', 'exec', 'idle'].includes(type)) def.problem = `simulátor umí jen služby Type=simple, ${type || 'prázdný typ'} ne`;
  const command = def.exec.replace(PREFIX, '');
  if (/^(\s|$|""|'')/.test(command)) def.problem = 'Service has no ExecStart=, ExecStop=, or SuccessAction=. Refusing.';
  else if (/^["']?[^/\s"']+\//.test(command)) { // samotné jméno systemd hledá mezi nainstalovanými programy
    def.problem = `Neither a valid executable name nor an absolute path: ${command.split(/\s+/)[0]}`;
  }
  return def;
}

/** Jméno, které systemd vezme: bez mezer, háčků a dalších zvláštních znaků. */
export const unitName = (name) => /^[\w:.\\@-]+$/.test(name);
/** Soubor služby. Složka stejného jména službou není. */
export const unitFile = (host, name) => (unitName(name) && host.fs[`${SYSTEMD}/${name}`]?.t === 'f' ? host.fs[`${SYSTEMD}/${name}`] : null);

/** Někdo sáhl na server rukou: po pádu službu nikdo nezvedne a s `boot` ani po restartu serveru. */
export function loosenUnit(host, name, { note = '', boot = false } = {}) {
  const source = unitFile(host, name);
  const unit = host.units[name];
  if (!source || !unit) return;
  source.c = source.c.replace(/^[ \t]*Restart[ \t]*=.*\n?/m, note);
  Object.assign(unit, { def: parseUnit(source.c), raw: source.c });
  if (boot) Object.assign(unit, { enabled: false, targets: [] });
}

/** Značka `death` patří řádku, kterým systemd hlásí konec hry. Totéž si služba může vypsat i sama. */
export function journal(S, host, unit, text, mark = {}) {
  host.journal.push({ t: S.clock, unit, text: text.slice(0, 2000), ...mark });
  // Strop má každá služba svůj: ta, která pořád padá, nesmí vytlačit zápisy ostatních.
  if (host.journal.filter((entry) => entry.unit === unit).length > 120) host.journal.splice(host.journal.findIndex((entry) => entry.unit === unit), 1);
}

export function loadUnit(S, host, name, reload = false) {
  const source = unitFile(host, name);
  const unit = host.units[name];
  if (!source) return unit ?? null;
  if (!unit) host.units[name] = { def: parseUnit(source.c), raw: source.c, enabled: false, active: false, failed: false };
  else if (reload || unit.raw === null) Object.assign(unit, { def: parseUnit(source.c), raw: source.c, gone: false });
  return host.units[name];
}

/** Spustí službu. Vrací true, když po startu proces žije. `budget` hlídá službu, která spouští sama sebe. */
function launch(S, host, name, budget) {
  const unit = loadUnit(S, host, name);
  const { def } = unit;
  if (def.problem) {
    journal(S, host, name, def.problem);
    Object.assign(unit, { active: false, failed: false }); // systemd ji ani nezkusí spustit
    return false;
  }
  const lost = (code, reason) => {
    journal(S, host, name, `Main process exited, code=exited, status=${code}/${reason}`);
    journal(S, host, name, "Failed with result 'exit-code'.");
    Object.assign(unit, { active: false, failed: true });
    return false;
  };
  journal(S, host, name, `Started ${name}${def.description ? ` - ${def.description}` : ''}.`);
  if (def.user !== 'root' && def.user !== host.user && !userOf(host.fs, def.user)) return lost(217, 'USER');
  const words = wordsOf(def.exec);
  words[0] = vfs.resolve('/usr/bin', words[0]);
  const ctx = makeContext(S, {
    host: host.name, user: def.user, cwd: def.cwd, via: 'systemd', stdin: '', budget, muted: true,
    emit: (kind, text) => text.split('\n').filter(Boolean).forEach((line) => journal(S, host, name, line)),
  });
  if (noEntry(ctx, def.cwd)) return lost(200, 'CHDIR');
  ctx.unit = name;
  const tool = /^\/(?:usr\/)?bin\/(bash|sh|env)$/.exec(words[0]);
  const target = tool ? null : host.fs[words[0]];
  if (!tool && (!target || target.t !== 'f' || !(target.m & 0o111))) {
    journal(S, host, name, `${words[0]}: ${target ? 'Permission denied' : 'No such file or directory'}`);
    return lost(203, 'EXEC');
  }
  const code = runWords(ctx, tool?.[1] === 'env' ? words.slice(1) : tool ? [tool[1], ...words.slice(1)] : words);
  const alive = host.procs.some((p) => p.svc === name);
  if (code) return lost(code, code === 1 ? 'FAILURE' : 'n/a');
  Object.assign(unit, { active: alive, failed: false, since: S.clock });
  return alive;
}

const NEED_ROOT = 'Interactive authentication required.';

/** Spouští služba opravdu hru? Podobné jméno ani složka nic neznamenají, ukáže to až zkouška na kopii světa. */
export function startsGame(S, host, name) {
  const copy = rehearsal(S);
  const twin = copy.hosts[host.name];
  copy.facts.seenDown = true; // služba, která se ptá sama na sebe, nesmí spustit další zkoušku
  twin.procs = [];
  launch(copy, twin, name);
  return Boolean(appOf(twin));
}
/** Hráč viděl zastavenou službu. O hře to něco říká, jen když ji ta služba spouští. */
function sawUnit({ S, H: host }, name) {
  if (!S.facts.seenDown && host.role === 'app' && !appOf(host) && startsGame(S, host, name)) S.facts.seenDown = true;
}

export function systemctl(ctx, args) {
  const { S, H: host } = ctx;
  const flags = args.filter((a) => a.startsWith('-'));
  const [verb, ...names] = args.filter((a) => !a.startsWith('-'));
  const root = ctx.user === 'root';
  const deny = (what) => {
    ctx.err(`Failed to ${what}: ${NEED_ROOT}\n`);
    return 1;
  };
  const strange = flags.find((f) => !['--now', '--no-pager', '--full', '-l', '--quiet', '-q', '--all', '-a', '--user', '--force', '-f'].includes(f) && !/^--(type|state|lines)=/.test(f));
  if (strange) {
    ctx.err(`simulátor: systemctl neumí volbu ${strange}, nic se nezměnilo\n`);
    return 1;
  }
  if (flags.includes('--user')) {
    ctx.err('simulátor: uživatelské služby (--user) tady nejsou, použij systémovou se sudo\n');
    return 1;
  }
  if (verb === 'daemon-reload') {
    if (!root) return deny('reload daemon');
    for (const [name, unit] of Object.entries(host.units)) {
      // Služba bez souboru zmizí. Když ještě běží, nechá ji systemd být, ale už neví, jak ji spustit znovu.
      if (unitFile(host, name)) loadUnit(S, host, name, true);
      else Object.assign(unit, { def: parseUnit(''), raw: null, gone: true });
    }
    return 0;
  }
  if (!verb || verb === 'list-units' || verb === 'list-unit-files') {
    ctx.out('UNIT                 ACTIVE    ENABLED\n');
    const rows = Object.entries(host.units).filter(([, u]) => !u.gone || u.active).map(([name, u]) => [name, u.active ? 'active' : u.failed ? 'failed' : 'inactive', u.enabled]);
    if (host.nginx) rows.push(['nginx.service', host.nginx.active ? 'active' : 'inactive', host.nginx.enabled]);
    for (const { names, active } of ownServices(S, host)) rows.push([names[0], active ? 'active' : 'inactive', true]);
    rows.push(['ssh.service', host.sshd && !host.sshd.active ? 'failed' : 'active', true], ['logrotate.timer', 'active', true]);
    for (const [name, state, enabled] of rows) ctx.out(`${name.padEnd(20)} ${state.padEnd(9)} ${enabled ? 'enabled' : 'disabled'}\n`);
    if (!ctx.muted) for (const name of Object.keys(host.units)) sawUnit(ctx, name);
    return 0;
  }
  if (verb === 'reenable') return systemctl(ctx, ['disable', ...names]) || systemctl(ctx, ['enable', ...flags, ...names]);
  if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable', 'status', 'is-active', 'is-enabled', 'cat'].includes(verb)) {
    ctx.err(`Unknown command verb '${verb}'.\n`);
    return 1;
  }
  if (!names.length) {
    ctx.err('Too few arguments.\n');
    return 1;
  }
  let code = 0;
  for (const raw of names) {
    const name = /\.\w+$/.test(raw) ? raw : `${raw}.service`;
    code = (name === 'nginx.service' && host.nginx ? nginxService : unitService)(ctx, verb, name, { flags, root, deny }) || code;
  }
  return code;
}

/** Služby, které si na server přineslo téma kurzu: [{ names, active, run }]. První jméno je to hlavní. */
const ownServices = (S, host) => topicOf(S)?.services?.(host) ?? [];

function unitService(ctx, verb, name, { flags, root, deny }) {
  const { S, H: host } = ctx;
  const source = unitFile(host, name);
  if (host.sshd && ['ssh.service', 'sshd.service'].includes(name)) return sshService(ctx, verb, name, deny);
  const own = ownServices(S, host).find(({ names }) => names.includes(name));
  if (own) return own.run(ctx, verb, own.names[0], deny);
  if (['ssh.service', 'logrotate.timer'].includes(name)) {
    if (verb === 'status') ctx.out(`● ${name}\n     Active: active\n`);
    else if (verb.startsWith('is-')) ctx.out(verb === 'is-active' ? 'active\n' : 'enabled\n');
    else ctx.err(`simulátor: ${name} nech být, bez něj se na server nedostaneš\n`);
    return 0;
  }
  const known = host.units[name];
  if (!unitName(name)) ctx.err(`Invalid unit name "${name}": systemd bere jen písmena bez háčků, číslice a : - _ . @\n`);
  if (!source && (!known || (known.gone && !(known.active && ['status', 'stop', 'is-active'].includes(verb))))) {
    if (verb === 'status') ctx.err(`Unit ${name} could not be found.\n`);
    else if (verb.startsWith('is-')) ctx.out(verb === 'is-active' ? 'inactive\n' : 'not-found\n');
    else ctx.err(verb === 'cat' ? `No files found for ${name}.\n` : ['enable', 'disable'].includes(verb) ? `Failed to ${verb} unit: Unit file ${name} does not exist.\n` : `Failed to ${verb} ${name}: Unit ${name} not ${verb === 'stop' ? 'loaded' : 'found'}.\n`);
    return verb === 'status' || verb.startsWith('is-') ? 4 : ['cat', 'enable', 'disable'].includes(verb) ? 1 : 5;
  }
  if (verb === 'cat') {
    if (source && !vfs.readable(host.fs, `${SYSTEMD}/${name}`, ctx.user)) {
      ctx.err(`Failed to cat ${SYSTEMD}/${name}: Permission denied\n`);
      return 1;
    }
    ctx.out(`# ${SYSTEMD}/${name}\n${source?.c ?? ''}`);
    return 0;
  }
  if (verb === 'is-active' || verb === 'is-enabled') {
    const unit = loadUnit(S, host, name);
    const yes = verb === 'is-active' ? unit.active : unit.enabled;
    if (verb === 'is-active') sawUnit(ctx, name);
    ctx.out(`${verb === 'is-active' ? (yes ? 'active' : unit.failed ? 'failed' : 'inactive') : yes ? 'enabled' : 'disabled'}\n`);
    return yes ? 0 : 3;
  }
  if (verb === 'status') return unitStatus(ctx, name, loadUnit(S, host, name), source);
  if (!root) return deny(`${verb} ${name}`);
  if (verb === 'enable' || verb === 'disable') {
    const unit = loadUnit(S, host, name, true); // enable si jednotky načte znovu sám
    if (verb === 'enable' && !unit.def.wanted.length) {
      ctx.err('The unit files have no installation config (WantedBy=, RequiredBy=, UpheldBy=,\nAlso=, or Alias= settings in the [Install] section, and DefaultInstance= for\ntemplate units). This means they are not meant to be enabled or disabled using systemctl.\n');
      return flags.includes('--now') ? unitService(ctx, 'start', name, { flags: [], root, deny }) : 0; // je to jen upozornění
    }
    // Zapnutí přidá odkaz do složky každého cíle z WantedBy. Starý odkaz zmizí až s disable.
    const before = unit.enabled ? unit.targets ?? BOOT_TARGETS.slice(0, 1) : [];
    const targets = verb === 'enable' ? [...new Set([...before, ...unit.def.wanted])] : [];
    for (const target of targets.filter((one) => !before.includes(one))) {
      ctx.err(`Created symlink ${SYSTEMD}/${target}.wants/${name} → ${SYSTEMD}/${name}.\n`);
      if (!BOOT_TARGETS.includes(target)) ctx.err(`Unit ${SYSTEMD}/${name} is added as a dependency to a non-existent unit ${target}.\n`);
    }
    Object.assign(unit, { enabled: verb === 'enable', targets });
    if (!flags.includes('--now')) return 0;
    return unitService(ctx, verb === 'enable' ? 'start' : 'stop', name, { flags: [], root, deny });
  }
  const unit = loadUnit(S, host, name);
  if (source && unit.raw !== null && unit.raw !== source.c) {
    ctx.err(`Warning: The unit file, source configuration file or drop-ins of ${name} changed on disk. Run 'systemctl daemon-reload' to reload units.\n`);
  }
  if (verb === 'reload') {
    ctx.err(`Failed to reload ${name}: Job type reload is not applicable for unit ${name}.\n`);
    return 1;
  }
  if (verb !== 'stop' && unit.def.problem) {
    // S chybou v souboru systemd úlohu odmítne dřív, než na běžící službu sáhne.
    journal(S, host, name, unit.def.problem);
    ctx.err(`Failed to ${verb} ${name}: Unit ${name} has a bad unit file setting.\nSee system logs and 'systemctl status ${name}' for details.\n`);
    return 1;
  }
  if (verb === 'stop' || verb === 'restart') {
    for (const proc of host.procs.filter((p) => p.svc === name)) {
      appLog(S, host, proc, 'INFO SIGTERM received, koncim', true);
      host.procs = host.procs.filter((p) => p !== proc);
      host.leaked = 0;
    }
    if (unit.active) journal(S, host, name, `Stopped ${name}.`);
    Object.assign(unit, { active: false, failed: false });
    if (verb === 'stop') return 0;
  }
  if (unit.active) return 0;
  // Type=simple: systemctl skončí úspěchem, i když proces hned potom spadne. Pravdu řekne až status.
  // https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Type=
  launch(S, host, name, ctx.budget);
  return 0;
}

function unitStatus(ctx, name, unit, source) {
  const { H: host } = ctx;
  sawUnit(ctx, name);
  const proc = host.procs.find((p) => p.svc === name);
  const state = unit.active ? `active (running) since ${stamp(unit.since)}` : unit.failed ? "failed (Result: exit-code)" : 'inactive (dead)';
  ctx.out(`${unit.active ? '●' : unit.failed ? '×' : '○'} ${name}${unit.def.description ? ` - ${unit.def.description}` : ''}\n`);
  if (unit.gone) ctx.out(`     Loaded: not-found (Reason: Unit ${name} not found.)\n     Active: ${state}\n`);
  else ctx.out(`     Loaded: ${unit.def.problem ? 'bad-setting' : 'loaded'} (${SYSTEMD}/${name}; ${unit.enabled ? 'enabled' : 'disabled'})\n     Active: ${state}\n`);
  if (proc) ctx.out(`   Main PID: ${proc.pid} (krypta-server)\n`);
  if (source && unit.raw !== null && source.c !== unit.raw) ctx.out(`Warning: ${name} changed on disk. Run 'systemctl daemon-reload'.\n`);
  ctx.out('\n');
  if (unit.def.problem && !unit.gone) ctx.out(`${ctx.host} systemd[1]: ${name}: ${unit.def.problem}\n`);
  for (const line of host.journal.filter((j) => j.unit === name).slice(-6)) {
    if (line.death) noteDeath(ctx.S, line.text);
    ctx.out(`${stamp(line.t)} ${ctx.host} ${line.text}\n`);
  }
  return unit.active ? 0 : 3;
}

export function journalctl(ctx, given) {
  const args = given.flatMap((one) => (/^-[xe]+u$/.test(one) ? ['-xe', '-u'] : [one])); // takhle to radí hláška systemctl
  let unit = null;
  let count = 200;
  for (let i = 0; i < args.length; i += 1) {
    const joined = /^-(u|n)(.+)$/.exec(args[i]);
    const [flag, value] = joined ? [`-${joined[1]}`, joined[2]] : [args[i], args[i + 1]];
    if (['-n', '--lines'].includes(flag) && !/^\d+$/.test(value ?? '')) count = 10; // počet je nepovinný
    else if (flag === '-u' || flag === '--unit' || flag === '-n' || flag === '--lines') {
      if (!joined) i += 1;
      if (!value) {
        ctx.err(`journalctl: option requires an argument -- '${flag.replace(/^-+/, '')}'\n`);
        return 1;
      }
      if (flag === '-u' || flag === '--unit') unit = /\.\w+$/.test(value) ? value : `${value}.service`;
      else count = Number(value);
    } else if (flag.startsWith('--unit=')) unit = flag.slice(7).replace(/^([^.]+)$/, '$1.service');
    else if (['-p', '--since', '--until', '-b', '-o'].includes(flag) && value && !value.startsWith('-')) i += 1;
  }
  if (ctx.H.sshd && ctx.user !== 'root') ctx.err('Hint: You are currently not seeing messages from other users and the system.\n      Users in groups \'adm\', \'systemd-journal\' can see all messages.\n      Pass -q to turn off this notice.\n');
  const lines = (ctx.H.sshd && ctx.user !== 'root' ? [] : ctx.H.journal).filter((line) => !unit || line.unit === unit).slice(-count);
  if (!lines.length) ctx.out('-- No entries --\n');
  noteSeen(ctx.S, `journal:${ctx.host}`, lines.map(({ text }) => text).join('\n'));
  for (const line of lines) {
    if (line.death) noteDeath(ctx.S, line.text);
    ctx.out(`${stamp(line.t)} ${ctx.host} ${line.from ?? line.unit.replace('.service', '')}: ${line.text}\n`);
  }
  return 0;
}

// ---------------------------------------------------------------- nginx

class NginxError extends Error {
  /** `at` je direktiva, u které chyba je: { file, line }. */
  constructor(message, at) {
    super(message);
    this.place = at ? ` in ${at.file}:${at.line}` : '';
  }
}

/** Rozebere soubor na direktivy: { name, args, file, line, block }. */
function nginxTree(text, file) {
  const tokens = [];
  let line = 1;
  const pattern = /(\n)|([ \t\r]+)|(#[^\n]*)|([{};])|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s{};]+)/gy;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match[1]) line += 1;
    else if (match[4]) tokens.push({ v: match[4], op: true, line });
    else if (!match[2] && !match[3]) tokens.push({ v: match[5] ?? match[6] ?? match[7], line });
  }
  let at = 0;
  const wrong = (message, row) => new NginxError(message, { file, line: row });
  const block = (nested) => {
    const list = [];
    let words = [];
    const directive = (extra) => {
      list.push({ name: words[0].v, args: words.slice(1).map((w) => w.v), file, line: words[0].line, ...extra });
      words = [];
    };
    while (at < tokens.length) {
      const token = tokens[at];
      at += 1;
      if (!token.op) words.push(token);
      else if (token.v === ';') {
        if (!words.length) throw wrong('unexpected ";"', token.line);
        directive({});
      } else if (token.v === '{') {
        if (!words.length) throw wrong('unexpected "{"', token.line);
        directive({ block: block(true) });
      } else {
        if (words.length || !nested) throw wrong('unexpected "}"', token.line);
        return list;
      }
    }
    if (words.length) throw wrong('unexpected end of file, expecting ";" or "}"', line);
    if (nested) throw wrong('unexpected end of file, expecting "}"', line);
    return list;
  };
  return block(false);
}

/** Direktivy, které na provoz hry vliv nemají, takže je simulátor jen přejde. */
const QUIET = /^(access_log|error_log|root|index|add_header|expires|etag|charset|default_type|error_page|autoindex|log_not_found|sendfile|server_tokens|send_timeout|types_hash_\w+|underscores_in_headers|large_client_\w+|tcp_\w+|gzip\w*|client_\w+|proxy_\w+|keepalive_\w+)$/;
const WORDS = {
  main: /^(user|pid|error_log|load_module|worker_\w+)$/, http: /^(log_format|limit_\w+_zone|server_names_hash_\w+|variables_hash_\w+)$/,
  upstream: /^(least_conn|ip_hash|hash|random|keepalive\w*|zone)$/, server: /^(allow)$/, location: /^(try_files|allow)$/,
};
/** Skutečný nginx tohle umí, simulátor ne. Kdyby to přešel, choval by se jinak, než co v souboru stojí. */
const NGINX_LATER = /^(if|rewrite|set|alias|internal|ssl\w*|auth_\w+|limit_\w+|stream|mirror|sub_filter\w*|fastcgi_\w+|uwsgi_\w+|scgi_\w+|grpc_\w+|http2|resolver\w*|geo|map|split_clients|satisfy|stub_status|types)$/;
/** Soubory z balíčku nginx, které simulovaný server nemá, ale běžné konfigurace na ně odkazují. */
const PACKAGED = /\/(mime\.types|proxy_params|fastcgi_params)$/;

const inside = (d) => {
  if (!d.block) throw new NginxError(`directive "${d.name}" has no opening "{"`, d);
  return d.block;
};
const single = (d, count = null) => {
  if (d.block) throw new NginxError(`directive "${d.name}" is not terminated by ";"`, d);
  if (count === null ? !d.args.length : d.args.length !== count) throw new NginxError(`invalid number of arguments in "${d.name}" directive`, d);
  return d.args;
};
/** Direktiva, se kterou simulátor nic nedělá. Neznámou odmítne. */
function pass(d, where) {
  if (where !== 'main' && NGINX_LATER.test(d.name) && !WORDS[where].test(d.name)) throw new NginxError(`simulátor neumí direktivu "${d.name}"`, d);
  if (!WORDS[where].test(d.name) && !(QUIET.test(d.name) && !['main', 'upstream'].includes(where))) throw new NginxError(`unknown directive "${d.name}"`, d);
  if (d.block) throw new NginxError(`directive "${d.name}" is not terminated by ";"`, d);
}

/** Vloží na místo include obsah souborů, na které ukazuje. */
function included(host, list, depth = 0) {
  return list.flatMap((d) => {
    if (d.name !== 'include') return [d];
    const pattern = vfs.resolve('/etc/nginx', single(d, 1)[0], '/', { fs: host.fs, user: 'root' });
    if (depth > 9) throw new NginxError('simulátor: include se zanořuje moc hluboko', d);
    const folder = vfs.parent(pattern);
    const found = vfs.children(host.fs, folder).filter((name) => vfs.matches(vfs.base(pattern), name) && host.fs[`${folder}/${name}`].t === 'f');
    if (!found.length && !/[*?]/.test(pattern) && !PACKAGED.test(pattern)) throw new NginxError(`open() "${pattern}" failed (2: No such file or directory)`, d);
    return found.flatMap((name) => included(host, nginxTree(host.fs[`${folder}/${name}`].c, `${folder}/${name}`), depth + 1));
  });
}

/** `listen`: číslo portu, adresa s portem, nebo jen adresa. Vrací { ip, port, first }. */
function readListen(d) {
  const [place, ...options] = single(d);
  const [, ip = '*', digits] = /^(?:(\[[^\]]*\]|[^:]+):)?(\d+)$/.exec(place) ?? [null, place, '80'];
  const port = Number(digits);
  if (port < 1 || port > 65535) throw new NginxError(`invalid port in "${place}" of the "listen" directive`, d);
  for (const option of options) {
    if (['ssl', 'http2', 'quic', 'proxy_protocol'].includes(option)) throw new NginxError(`simulátor neumí listen s volbou "${option}"`, d);
    if (!/^(default_server|default|reuseport|deferred|(ipv6only|backlog|so_keepalive|rcvbuf|sndbuf)=\S+)$/.test(option)) throw new NginxError(`invalid parameter "${option}"`, d);
  }
  if (!/^(\*|localhost|\[[\da-f:]*\]|\d+(\.\d+){3})$/i.test(ip)) throw new NginxError(`host not found in "${place}" of the "listen" directive`, d);
  const first = options.some((option) => option.startsWith('default'));
  return { ip: ip === '0.0.0.0' ? '*' : ip === 'localhost' ? '127.0.0.1' : ip, port, ...(first ? { first } : {}) };
}

function readUpstream(S, d) {
  const servers = [];
  let main = 0;
  let count = 0;
  for (const inner of inside(d)) {
    if (inner.name !== 'server') {
      pass(inner, 'upstream');
      continue;
    }
    const [target, ...options] = single(inner);
    for (const option of options) {
      if (!/^(max_fails=\d+|fail_timeout=\d+\w*|weight=[1-9]\d*|max_conns=\d+|backup|down|resolve)$/.test(option)) throw new NginxError(`invalid parameter "${option}"`, inner);
    }
    reachable(S, target, inner);
    count += 1;
    const backup = options.includes('backup');
    if (!backup) main += 1;
    if (!options.includes('down')) servers.push({ target, ...(backup ? { backup } : {}) });
  }
  if (!count) throw new NginxError('no servers are inside upstream', d);
  if (!main) throw new NginxError(`no servers in upstream "${d.args[0]}"`, d);
  return { servers };
}

function reachable(S, address, d) {
  const name = address.split(':')[0];
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(name) && !hostByAddress(S, name)) throw new NginxError(`host not found in upstream "${address}"`, d);
}

/** Blok server: kde naslouchá, komu předává a jestli dotaz neutne dřív pevnou odpovědí. `proxies` sbírá cíle ke kontrole. */
function readServer(host, d, proxies) {
  const site = { listen: [], names: [], target: null, secure: false, status: null };
  let own = null;
  const denies = (leaf) => leaf.name === 'deny' && single(leaf, 1)[0] === 'all';
  const status = (leaf) => (leaf.name === 'return' ? Number(single(leaf)[0]) || 302 : denies(leaf) ? 403 : null);
  for (const inner of included(host, inside(d))) {
    if (inner.name === 'listen') site.listen.push(readListen(inner));
    else if (inner.name === 'server_name') site.names.push(...single(inner));
    else if (['return', 'deny'].includes(inner.name)) own ??= status(inner);
    else if (inner.name !== 'location') pass(inner, 'server');
    else {
      if (![1, 2].includes(inner.args.length)) throw new NginxError('invalid number of arguments in "location" directive', inner);
      const everything = inner.args.at(-1) === '/' && [undefined, '^~'].includes(inner.args.at(-2));
      for (const leaf of included(host, inside(inner))) {
        if (['return', 'deny'].includes(leaf.name)) {
          if (everything) site.status ??= status(leaf);
        } else if (leaf.name === 'proxy_pass') {
          const match = /^(https?):\/\/([^/]+)/.exec(single(leaf, 1)[0]);
          if (!match) throw new NginxError('invalid URL prefix', leaf);
          proxies.push([match[2], leaf]);
          if (everything) Object.assign(site, { target: match[2], secure: match[1] === 'https' });
        } else pass(leaf, 'location');
      }
    }
  }
  site.status = own ?? site.status;
  if (!site.listen.length) site.listen.push({ ip: '*', port: 80 });
  const twice = site.listen.find((one, i) => site.listen.findIndex(({ ip, port }) => ip === one.ip && port === one.port) !== i);
  if (twice) throw new NginxError(`a duplicate listen ${twice.ip === '*' ? '0.0.0.0' : twice.ip}:${twice.port}`, d);
  return site;
}

/** Obsah bloku http po souborech: { soubor: { servers, upstreams } }. Skupina serverů platí ve všech. */
function readHttp(S, host, list, proxies = []) {
  const conf = {};
  const known = new Set();
  for (const d of included(host, list)) {
    const own = (conf[vfs.base(d.file)] ??= { servers: [], upstreams: {} });
    if (d.name === 'upstream') {
      if (d.args.length !== 1) throw new NginxError('invalid number of arguments in "upstream" directive', d);
      if (known.has(d.args[0])) throw new NginxError(`duplicate upstream "${d.args[0]}"`, d);
      known.add(d.args[0]);
      own.upstreams[d.args[0]] = readUpstream(S, d);
    } else if (d.name === 'server') own.servers.push(readServer(host, d, proxies));
    else pass(d, 'http');
  }
  return conf;
}

const attempt = (work) => {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof NginxError)) throw error;
    return { error };
  }
};


/** Direktivy z bloku http v hlavním souboru. */
function nginxHttp(host) {
  const text = vfs.textAt(host.fs, NGINX_MAIN);
  if (text === undefined) throw new NginxError(`open() "${NGINX_MAIN}" failed (2: No such file or directory)`);
  const tree = included(host, nginxTree(text, NGINX_MAIN));
  for (const d of tree) if (!['http', 'events'].includes(d.name)) pass(d, 'main');
  if (!tree.some(({ name }) => name === 'events')) throw new NginxError('no "events" section in configuration');
  return tree.filter(({ name }) => name === 'http').flatMap(inside);
}


/** Přečte všechny konfigurace. Vrací { ok, conf, text } jako `nginx -t`. */
export function nginxTest(S, host) {
  const { conf, error } = attempt(() => {
    const proxies = [];
    const read = readHttp(S, host, nginxHttp(host), proxies);
    const groups = Object.values(read).flatMap(({ upstreams }) => Object.keys(upstreams));
    for (const [target, d] of proxies) {
      const [name, port] = target.split(':');
      if (groups.includes(name) && port) throw new NginxError(`upstream "${name}" may not have port ${port}`, d);
      if (!groups.includes(name)) reachable(S, target, d);
    }
    for (const { ip, port } of Object.values(read).flatMap(({ servers }) => servers.flatMap(({ listen }) => listen))) {
      const place = `${ip === '*' ? '0.0.0.0' : ip}:${port}`;
      if (ip !== '*' && !ip.startsWith('[') && !bindAddress(host, ip)) throw new NginxError(`bind() to ${place} failed (99: Cannot assign requested address)`);
      if (port === 22 || host.procs.some((proc) => proc.port === port)) throw new NginxError(`bind() to ${place} failed (98: Address already in use)`);
    }
    return { conf: read };
  });
  if (error) return { ok: false, text: `nginx: [emerg] ${error.message}${error.place}\nnginx: configuration file ${NGINX_MAIN} test failed\n` };
  return { ok: true, conf, text: `nginx: the configuration file ${NGINX_MAIN} syntax is ok\nnginx: configuration file ${NGINX_MAIN} test is successful\n` };
}

export function nginxCommand(ctx, args) {
  const { S, H: host } = ctx;
  if (ctx.user !== 'root') {
    ctx.err('nginx: [alert] could not open error log file: open() "/var/log/nginx/error.log" failed (13: Permission denied)\n');
    return 1;
  }
  if (args[0] === '-t') {
    const test = nginxTest(S, host);
    ctx.err(test.text);
    return test.ok ? 0 : 1;
  }
  if (args[0] === '-s' && args[1] === 'reload') return nginxService(ctx, 'reload', 'nginx.service', { root: true });
  if (args[0] === '-v') {
    ctx.err('nginx version: nginx/1.28.0\n');
    return 0;
  }
  ctx.err('nginx: použij `nginx -t` na kontrolu, nebo `systemctl reload nginx` na načtení změn\n');
  return 1;
}

function nginxService(ctx, verb, name, { root, deny, flags = [] }) {
  const { S, H: host } = ctx;
  const { nginx } = host;
  if (verb === 'status') {
    ctx.out(`${nginx.active ? '●' : '×'} nginx.service - A high performance web server and a reverse proxy server\n     Active: ${nginx.active ? 'active (running)' : 'failed'}\n     Načtené konfigurace: ${Object.keys(nginx.loaded).join(', ') || 'žádná vlastní'}\n`);
    return nginx.active ? 0 : 3;
  }
  if (verb === 'is-active' || verb === 'is-enabled') {
    const yes = verb === 'is-active' ? nginx.active : nginx.enabled;
    ctx.out(`${verb === 'is-active' ? (yes ? 'active' : 'inactive') : yes ? 'enabled' : 'disabled'}\n`);
    return yes ? 0 : 3;
  }
  if (verb === 'cat') {
    ctx.out('# /usr/lib/systemd/system/nginx.service\n');
    return 0;
  }
  if (!root) return deny(`${verb} ${name}`);
  if (verb === 'enable' || verb === 'disable') {
    nginx.enabled = verb === 'enable';
    if (!flags.includes('--now')) return 0;
    verb = verb === 'enable' ? 'start' : 'stop';
  }
  if (verb === 'stop') {
    nginx.active = false;
    return 0;
  }
  if (verb === 'reload' && !nginx.active) {
    ctx.err('nginx.service is not active, cannot reload.\n');
    return 1;
  }
  const test = nginxTest(S, host);
  if (!test.ok) {
    // Reload nechá běžet starou konfiguraci. Restart službu nejdřív zastaví, takže s chybou zůstane ležet.
    if (verb !== 'reload') nginx.active = false;
    ctx.err(`Job for nginx.service failed.\nSee "systemctl status nginx.service" and "journalctl -xeu nginx.service" for details.\n`);
    return 1;
  }
  nginx.loaded = test.conf;
  nginx.active = true;
  return 0;
}

// ---------------------------------------------------------------- logrotate

const WHEN = ['hourly', 'daily', 'weekly', 'monthly', 'yearly', 'size'];
const ROTATE_WORDS = [...WHEN, 'minsize', 'maxsize', 'minage', 'maxage', 'rotate', 'start', 'su', 'olddir', 'extension', 'addextension', 'dateformat', 'dateyesterday', 'datehourago',
  'compresscmd', 'uncompresscmd', 'compressext', 'compressoptions', 'maillast', 'mailfirst', 'mail', 'notifempty', 'ifempty', 'createolddir', 'taboopat', 'tabooext', 'shredcycles'];
/** Volby, které jde vypnout i slovem s předponou no. Poslední zapsaná platí. */
const SWITCHES = ['compress', 'delaycompress', 'missingok', 'copytruncate', 'copy', 'create', 'dateext', 'sharedscripts', 'olddir', 'mail', 'shred', 'createolddir', 'renamecopy', 'allowhardlink', 'ignoreduplicates'];
const SCRIPT_WORDS = ['postrotate', 'prerotate', 'firstaction', 'lastaction'];

/** Přečte pravidla. `when` je poslední zapsaný interval nebo size, protože ten u logrotate platí. Volby před první cestou platí pro všechny. */
export function parseLogrotate(text) {
  const entries = [];
  const common = { when: 'weekly', options: {} };
  let paths = [];
  let entry = null;
  let script = null;
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/^((?:"[^"]*"|'[^']*'|[^#"'])*)#.*$/, '$1').trim(); // křížek v uvozovkách patří k cestě
    if (!line) continue;
    const [name, value = ''] = line.split(/[\s=]+/);
    if (script) {
      if (line === 'endscript') script = null;
      else entry[/^(pre|first)/.test(script) ? 'before' : 'script'] += `${line}\n`;
    } else if (!entry && /^["'/{]/.test(line)) {
      const [, list, open] = /^((?:"[^"]*"|'[^']*'|[^{"'])*)(\{?)$/.exec(line) ?? [];
      paths.push(...[...(list ?? '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c));
      if (!paths.length || list === undefined) return { error: `${index + 1}: pravidlo má tvar cesta { a pod ní volby, každá na svém řádku` };
      if (open) {
        entry = { paths, when: common.when, options: { ...common.options }, before: '', script: '' };
        paths = [];
      }
    } else if (paths.length) return { error: `${index + 1}: za cestou chybí "{"` };
    else if (entry && line === '}') {
      entries.push(entry);
      entry = null;
    } else if (entry && SCRIPT_WORDS.includes(name)) script = name;
    else if (![...ROTATE_WORDS, ...SWITCHES].includes(name) && !(name.startsWith('no') && SWITCHES.includes(name.slice(2)))) return { error: `${index + 1}: unknown option '${name}'` };
    else {
      const target = entry ?? common;
      const size = /^(\d+)([kMG]?)$/.exec(value);
      if (name.endsWith('size') && !size) return { error: `${index + 1}: bad size '${value}'` };
      if (name === 'rotate' && !/^-?\d+$/.test(value)) return { error: `${index + 1}: bad rotation count '${value}'` };
      if (WHEN.includes(name)) target.when = name;
      if (name.startsWith('no') && SWITCHES.includes(name.slice(2))) delete target.options[name.slice(2)];
      else target.options[name] = name.endsWith('size') ? size[1] * 1024 ** ' kMG'.indexOf(size[2] || ' ') : value || true;
    }
  }
  if (entry) return { error: 'chybí uzavírací "}"' };
  return paths.length ? { error: 'za cestou chybí "{"' } : { entries };
}

/** Hvězdička v cestě nikdy nepřeskočí lomítko. */
function matchesPath(pattern, path) {
  const [wanted, real] = [pattern.split('/'), path.split('/')];
  return wanted.length === real.length && wanted.every((part, i) => vfs.matches(part, real[i]));
}

/** Do jaké velikosti nechá pravidlo log při denní kontrole narůst. */
function tolerated({ when, options }) {
  const own = when === 'size' ? options.size : ['daily', 'hourly'].includes(when) ? options.minsize ?? 0 : Infinity;
  return Math.min(own, options.maxsize ?? Infinity);
}
/** Otočí se log dřív, než dojde disk? Do další kontroly ještě naroste a při otáčení je na disku chvíli dvakrát. */
export const inTime = (host, entry) => SYSTEM_DISK + 2 * (tolerated(entry) + NIGHT_LOG) <= host.disk * GB;
/** Kolik starých logů pravidlo nechá. `rotate -1` znamená všechny. */
const keeps = ({ options }) => (Number(options.rotate ?? 0) < 0 ? Infinity : Number(options.rotate ?? 0));
const small = (entry) => Boolean(entry.options.compress) || !keeps(entry);

/** Pravidla logrotate, která systém přijme: patří rootovi a nikdo jiný do nich nesmí psát. */
const rotateRules = (host) => vfs.children(host.fs, LOG_ROTATE).flatMap((name) => {
  const node = host.fs[`${LOG_ROTATE}/${name}`];
  if (node.t !== 'f' || node.o !== 'root' || node.m & 0o022) return [];
  return (parseLogrotate(node.c).entries ?? []).map((entry) => ({ name, entry }));
});

/** Soubor, do kterého hra píše. Po smazání nebo přejmenování pod rukama to není ten, který by našlo pravidlo. */
const gameLog = (host) => appOf(host)?.log ?? `${APP}/logs/server.log`;
/** Pravidlo, které log hry opravdu udrží na uzdě: běží denně, starý log zabalí a uvolní i soubor, který má hra otevřený. */
export function protectingRule(S, host) {
  const log = gameLog(host);
  if (rotationProblem(host)?.missing) return null;
  return rotateRules(host).find(({ entry }) => entry.paths.some((p) => matchesPath(p, log)) && inTime(host, entry) && small(entry)
    && !archives(host, log, keeps(entry)).folder && works(S, host, entry, log))?.name ?? null;
}
export const logProtected = (S, host) => protectingRule(S, host) !== null;

/** Proč log hry neotočí ani dobře napsané pravidlo: { missing } je smazaný log, do kterého hra píše dál, { folder } složka na místě archivu. */
export function rotationProblem(host, keep = 7) {
  const log = gameLog(host);
  if (appOf(host) && host.fs[log]?.t !== 'f') return { missing: log };
  const { folder } = archives(host, log, keep);
  return folder ? { folder } : null;
}

/** Bez copytruncate musí hra log otevřít znovu. Co s hrou a logem udělají příkazy z pravidla, ukáže zkouška na kopii serveru. */
function works(S, host, entry, log) {
  if (!appOf(host) || !(entry.before || entry.script)) return Boolean(entry.options.copytruncate);
  const twin = structuredClone(host);
  for (const node of Object.values(twin.fs)) if (node.size !== undefined) node.size = 0;
  rotate(rehearsal(S, { ...S.hosts, [host.name]: twin }), twin, entry);
  return serves(twin) && appOf(twin).log === log && twin.fs[log]?.t === 'f';
}

/** Starší archivy logu od nejstaršího: { from, to } je posun o jedno dál, bez `to` archiv dosloužil. `folder` je složka, která jim stojí v cestě. */
function archives(host, path, keep) {
  const moves = [];
  let folder = null;
  for (const end of ['', '.gz']) {
    for (let n = 1; n <= Math.max(keep, 1) && host.fs[`${path}.${n}${end}`]; n += 1) {
      const from = `${path}.${n}${end}`;
      if (host.fs[from].t === 'd') folder ??= from;
      moves.unshift({ from, to: n < keep ? `${path}.${n + 1}${end}` : null });
    }
  }
  return { moves, folder };
}

/** Otočí logy podle pravidla. Vrací { done: otočené cesty, held: ty, které má hra pořád otevřené, folders: složky, kvůli kterým se log přeskočil }. */
export function rotate(S, host, entry, budget) {
  const { copytruncate, compress } = entry.options;
  const keep = keeps(entry);
  const run = (script) => runText(makeContext(S, { host: host.name, user: 'root', emit: () => {}, stdin: '', budget, muted: true }), script);
  const found = () => Object.keys(host.fs).filter((path) => host.fs[path].t === 'f' && entry.paths.some((p) => matchesPath(p, path)));
  if (entry.before && found().length) run(entry.before);
  const folders = [];
  const made = new Map(); // otočená cesta a její nový archiv
  for (const [path, node] of found().map((one) => [one, host.fs[one]])) {
    if (host.fs[path] !== node) continue; // mezitím ho jako starší archiv posunul jiný log
    const { moves, folder } = archives(host, path, keep);
    if (folder) {
      folders.push(folder);
      continue;
    }
    for (const { from, to } of moves) if (to) relocate(host, from, to, 'root'); else erase(host, from, 'root');
    if (copytruncate) {
      host.fs[`${path}.1`] = { ...node };
      Object.assign(node, { c: '' }, node.size === undefined ? {} : { size: 0 });
    } else relocate(host, path, `${path}.1`, 'root'); // jen se přejmenoval, kdo ho má otevřený, píše do něj dál
    made.set(path, host.fs[`${path}.1`]);
  }
  const done = [...made.keys()];
  if (done.length && entry.script) run(entry.script);
  const held = done.filter((path) => host.procs.some((proc) => proc.log === `${path}.1`));
  for (const path of done.filter((p) => !held.includes(p))) {
    if (host.fs[`${path}.1`] !== made.get(path)) continue; // skript v postrotate archiv smazal nebo dal na jeho místo něco svého
    if (compress || !keep) delete host.fs[`${path}.1`];
    if (compress && keep) host.fs[`${path}.1.gz`] = vfs.file('(zabalený starý log)\n', made.get(path).o);
  }
  return { done, held, folders };
}

export function logrotate(ctx, args) {
  const long = { '--debug': 'd', '--force': 'f', '--verbose': 'v' };
  const flags = args.filter((a) => a.startsWith('-')).map((a) => long[a] ?? a.slice(1)).join('');
  if (/[^dfv]/.test(flags)) {
    ctx.err('simulátor: logrotate umí jen -d, -f a -v, nic se nezměnilo\n');
    return 1;
  }
  const target = args.find((a) => !a.startsWith('-'));
  if (!target) {
    ctx.err('logrotate: zadej soubor s pravidlem, třeba /etc/logrotate.d/krypta\n');
    return 1;
  }
  const path = ctx.path(target);
  let text;
  try {
    text = ctx.read(target);
  } catch (error) {
    ctx.err(`error: cannot stat ${target}: ${error.message}\n`);
    return 1;
  }
  if (!ctx.fs[path]) {
    ctx.err(`error: Ignoring ${path} because it is not a regular file.\n`);
    return 1;
  }
  const { o: owner, m: mode } = ctx.fs[path];
  if (ctx.user === 'root' && (owner !== 'root' || mode & 0o022)) {
    ctx.err(`error: Ignoring ${path} because ${owner !== 'root' ? 'the file owner is wrong (should be root or user with uid 0)' : 'it is writable by group or others'}.\n`);
    return 1;
  }
  const parsed = parseLogrotate(text);
  if (parsed.error) {
    ctx.err(`error: ${path}:${parsed.error}\n`);
    return 1;
  }
  const debug = flags.includes('d');
  if (!debug && ctx.user !== 'root') {
    ctx.err('error: error creating state file /var/lib/logrotate/status: Permission denied\n');
    return 1;
  }
  for (const entry of parsed.entries) {
    ctx.out(`rotating pattern: ${entry.paths.join(' ')}  ${entry.options.rotate ? `(${entry.options.rotate} rotations)` : '(no old logs will be kept)'}\n`);
    if (debug) ctx.out('  (-d je jen zkouška nanečisto, nic se nezměnilo)\n');
    else if (flags.includes('f')) {
      const { done, held, folders } = rotate(ctx.S, ctx.H, entry, ctx.budget);
      if (done.length) ctx.out(`  rotated: ${done.join(', ')}\n`);
      else if (!folders.length) ctx.out('  žádný log téhle cestě neodpovídá\n');
      for (const folder of folders) ctx.out(`  přeskočeno: ${folder} je složka, takže starý log nemá kam. Přesuň ji jinam\n`);
      if (held.length) ctx.out('  pozor: hra má starý soubor pořád otevřený a píše do něj dál\n');
    } else ctx.out('  log does not need rotating (použij -f, když nechceš čekat na noc)\n');
  }
  return 0;
}
