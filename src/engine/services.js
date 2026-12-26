// Procesy a služby: server hry, systemd, nginx a logrotate.
import * as vfs from './fs.js';
import { makeContext, runText, runWords } from './shell.js';
import { APP, GB, LOG_ROTATE, NGINX_CONF, NIGHT_LOG, PORT, SYSTEM_DISK, appOf, diskFull, hostByAddress, rehearsal, serves, stamp } from './world.js';

const SYSTEMD = '/etc/systemd/system';
const RESTARTS = { always: ['crash', 'term'], 'on-failure': ['crash'], 'on-abnormal': ['crash'], 'on-abort': ['crash'] };

// ---------------------------------------------------------------- server hry

export function appLog(S, host, proc, text) {
  const node = host.fs[proc.log];
  if (node?.t !== 'f') return;
  const lines = `${node.c}${stamp(S.clock)} ${text}\n`.split('\n');
  node.c = lines.slice(-80).join('\n');
}

/** Poslední slova hry, jak je zapíše ona do logu nebo systemd do journalu. */
const DEATH = /SIG(HUP|INT|TERM) received, koncim|FATAL neočekávaná chyba|signal=SIG/;

const isLog = (host, path) => host.role === 'app' && host.fs[path]?.t === 'f' && /\/logs\/[^/]+$/.test(path);
/** Je na serveru ještě kde najít, proč hra skončila? */
export const keepsDeath = (host) => Object.keys(host.fs).some((path) => isLog(host, path) && DEATH.test(host.fs[path].c)) || host.journal.some(({ text }) => DEATH.test(text));

/** Poslední slova hry, ke kterým se hráč dostal z logu nebo journalu. Díky nim je hra pozná i za rourou nebo v kopii. */
function noteDeath(S, text) {
  const found = text.split('\n').filter((line) => DEATH.test(line));
  if (found.length) S.facts.deaths = [...new Set([...(S.facts.deaths ?? []), ...found])].slice(-100);
}
export function noteLog(S, host, path) {
  if (isLog(host, path)) noteDeath(S, host.fs[path].c);
}
/** Ukazuje text poslední slova hry? Řádek, který hráč nevzal z logu, ale sám ho vypsal, se nepočítá. */
export const showsDeath = (S, text) => DEATH.test(text) && (S.facts.deaths ?? []).some((line) => text.includes(line));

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
  if (host.procs.some((p) => p.app && p.port === port)) {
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
    if (ctx.via === 'systemd') ctx.out(`INFO ${line}\n`);
    else if (!ctx.nohup) ctx.out(`INFO ${line}\n`);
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
  if (signal !== 'SIGKILL') appLog(S, host, proc, signal === 'SIGSEGV' ? 'FATAL neočekávaná chyba, proces končí' : `WARN ${signal} received, koncim`);
  host.procs = host.procs.filter((p) => p !== proc);
  if (proc.app) host.leaked = 0; // se zavřeným souborem se uvolní i místo po smazaném logu
  if (!proc.svc) return false;
  const unit = host.units[proc.svc];
  const kind = ['SIGTERM', 'SIGINT', 'SIGHUP'].includes(signal) ? 'term' : 'crash';
  journal(S, host, proc.svc, `Main process exited, code=${kind === 'crash' ? 'killed' : 'exited'}, signal=${signal}`);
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
  host.procs = [];
  host.leaked = 0;
  if (host.nginx) {
    // Po startu platí to, co je na disku. S chybou v konfiguraci nginx nenaběhne.
    const { ok, conf } = nginxTest(S, host);
    Object.assign(host.nginx, { active: host.nginx.enabled && ok, loaded: ok ? conf : host.nginx.loaded });
  }
  for (const [name, unit] of Object.entries(host.units)) {
    Object.assign(unit, { active: false, failed: false, raw: null });
    if (unit.enabled && unitFile(host, name)) launch(S, host, name);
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
  for (const repo of Object.keys(host.git)) if (!host.fs[`${repo}/.git`]) delete host.git[repo];
  host.leaked = (host.leaked ?? 0) + size;
}

/** Přesune soubor nebo složku. Přepsaný log, který má hra otevřený, zabírá místo dál stejně jako smazaný. */
export function relocate(host, from, to, user) {
  const size = heldSize(host, to);
  vfs.move(host.fs, from, to, user);
  host.leaked = (host.leaked ?? 0) + size;
  carry(host, from, to, true);
}

/** Repozitáře ve složce jdou s ní. Při přesunu i otevřené logy a složka, ve které hra běží. */
export function carry(host, from, to, moving) {
  const place = (path) => (path === from || path?.startsWith(`${from}/`) ? to + path.slice(from.length) : null);
  for (const repo of Object.keys(host.git)) {
    if (!place(repo)) continue;
    host.git[place(repo)] = structuredClone(host.git[repo]);
    if (moving) delete host.git[repo];
  }
  if (moving) for (const proc of host.procs) Object.assign(proc, { log: place(proc.log) ?? proc.log, cwd: place(proc.cwd) ?? proc.cwd });
}

/** Uvolní cestu, kterou potřebuje hra. Soubory hráče nikdy nemaže ani nepřepisuje, jen je odloží vedle. */
export function putAside(host, path) {
  let to = `${path}.zaloha`;
  for (let n = 2; host.fs[to]; n += 1) to = `${path}.zaloha${n}`;
  for (const key of vfs.subtree(host.fs, path)) {
    host.fs[to + key.slice(path.length)] = host.fs[key];
    delete host.fs[key];
  }
  carry(host, path, to, true);
  return to;
}

// ---------------------------------------------------------------- systemd

export function parseUnit(text) {
  const def = { exec: '', user: 'root', cwd: '/', restart: 'no', wanted: false, description: '', problem: null };
  let section = '';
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
      if (key === 'ExecStart') def.exec = value;
      if (key === 'User') def.user = value || 'root';
      if (key === 'WorkingDirectory') def.cwd = value;
      if (key === 'Restart') def.restart = value;
    }
    if (section === 'Install' && key === 'WantedBy' && value) def.wanted = true;
  });
  if (!def.exec) def.problem = 'Service has no ExecStart=, ExecStop=, or SuccessAction=. Refusing.';
  else if (!def.exec.replace(/^[-@:+!]+/, '').startsWith('/')) {
    def.problem = `Neither a valid executable name nor an absolute path: ${def.exec.split(/\s+/)[0]}`;
  }
  return def;
}

/** Soubor služby. Složka stejného jména službou není. */
const unitFile = (host, name) => (host.fs[`${SYSTEMD}/${name}`]?.t === 'f' ? host.fs[`${SYSTEMD}/${name}`] : null);

/** Někdo sáhl na server rukou: po pádu službu nikdo nezvedne a s `boot` ani po restartu serveru. */
export function loosenUnit(host, name, { note = '', boot = false } = {}) {
  const source = unitFile(host, name);
  const unit = host.units[name];
  if (!source || !unit) return;
  source.c = source.c.replace(/^[ \t]*Restart[ \t]*=.*\n?/m, note);
  Object.assign(unit, { def: parseUnit(source.c), raw: source.c });
  if (boot) unit.enabled = false;
}

export function journal(S, host, unit, text) {
  host.journal.push({ t: S.clock, unit, text: text.slice(0, 2000) });
  if (host.journal.length > 120) host.journal.splice(0, host.journal.length - 120);
}

function load(S, host, name, reload = false) {
  const source = unitFile(host, name);
  const unit = host.units[name];
  if (!source) return unit ?? null;
  if (!unit) host.units[name] = { def: parseUnit(source.c), raw: source.c, enabled: false, active: false, failed: false };
  else if (reload || unit.raw === null) Object.assign(unit, { def: parseUnit(source.c), raw: source.c });
  return host.units[name];
}

/** Spustí službu. Vrací true, když po startu proces žije. `budget` hlídá službu, která spouští sama sebe. */
function launch(S, host, name, budget) {
  const unit = load(S, host, name);
  const { def } = unit;
  const lost = (code, reason) => {
    journal(S, host, name, `Main process exited, code=exited, status=${code}/${reason}`);
    journal(S, host, name, "Failed with result 'exit-code'.");
    Object.assign(unit, { active: false, failed: true });
    return false;
  };
  journal(S, host, name, `Started ${name}${def.description ? ` - ${def.description}` : ''}.`);
  if (def.user !== 'root' && def.user !== host.user) return lost(217, 'USER');
  if (host.fs[def.cwd]?.t !== 'd') return lost(200, 'CHDIR');
  const words = [...def.exec.replace(/^[-@:+!]+/, '').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c);
  const ctx = makeContext(S, {
    host: host.name, user: def.user, cwd: def.cwd, via: 'systemd', budget,
    emit: (kind, text) => text.split('\n').filter(Boolean).forEach((line) => journal(S, host, name, line)),
  });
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

/** Hráč viděl zastavenou službu hry. Stav služby, která s kódem hry nemá nic společného, o hře nic neříká. */
function sawUnit({ S, H: host }, { def }) {
  const runsGame = Object.keys(host.git).some((folder) => def.exec.includes(folder) || `${def.cwd}/`.startsWith(`${folder}/`));
  if (host.role === 'app' && !appOf(host) && runsGame) S.facts.seenDown = true;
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
    for (const name of Object.keys(host.units)) load(S, host, name, true);
    return 0;
  }
  if (!verb || verb === 'list-units' || verb === 'list-unit-files') {
    ctx.out('UNIT                 ACTIVE    ENABLED\n');
    const rows = Object.entries(host.units).map(([name, u]) => [name, u.active ? 'active' : u.failed ? 'failed' : 'inactive', u.enabled]);
    if (host.nginx) rows.push(['nginx.service', host.nginx.active ? 'active' : 'inactive', host.nginx.enabled]);
    rows.push(['ssh.service', 'active', true], ['logrotate.timer', 'active', true]);
    for (const [name, state, enabled] of rows) ctx.out(`${name.padEnd(20)} ${state.padEnd(9)} ${enabled ? 'enabled' : 'disabled'}\n`);
    for (const unit of Object.values(host.units)) sawUnit(ctx, unit);
    return 0;
  }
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

function unitService(ctx, verb, name, { flags, root, deny }) {
  const { S, H: host } = ctx;
  const source = unitFile(host, name);
  if (['ssh.service', 'logrotate.timer'].includes(name)) {
    if (verb === 'status') ctx.out(`● ${name}\n     Active: active\n`);
    else if (verb.startsWith('is-')) ctx.out(verb === 'is-active' ? 'active\n' : 'enabled\n');
    else ctx.err(`simulátor: ${name} nech být, bez něj se na server nedostaneš\n`);
    return 0;
  }
  if (!source && !host.units[name]) {
    if (verb === 'status') ctx.err(`Unit ${name} could not be found.\n`);
    else if (verb.startsWith('is-')) ctx.out(verb === 'is-active' ? 'inactive\n' : 'not-found\n');
    else ctx.err(`Failed to ${verb} ${name}: Unit ${name} not found.\n`);
    return verb === 'status' ? 4 : 5;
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
    const unit = load(S, host, name);
    const yes = verb === 'is-active' ? unit.active : unit.enabled;
    if (verb === 'is-active') sawUnit(ctx, unit);
    ctx.out(`${verb === 'is-active' ? (yes ? 'active' : unit.failed ? 'failed' : 'inactive') : yes ? 'enabled' : 'disabled'}\n`);
    return yes ? 0 : 3;
  }
  if (verb === 'status') return unitStatus(ctx, name, load(S, host, name), source);
  if (!root) return deny(`${verb} ${name}`);
  if (verb === 'enable' || verb === 'disable') {
    const unit = load(S, host, name, true); // enable si jednotky načte znovu sám
    if (verb === 'enable' && !unit.def.wanted) {
      ctx.err('The unit files have no installation config (WantedBy=, RequiredBy=, UpheldBy=,\nAlso=, or Alias= settings in the [Install] section, and DefaultInstance= for\ntemplate units). This means they are not meant to be enabled or disabled using systemctl.\n');
      return 1;
    }
    if (verb === 'enable' && !unit.enabled) {
      ctx.err(`Created symlink ${SYSTEMD}/multi-user.target.wants/${name} → ${SYSTEMD}/${name}.\n`);
    }
    unit.enabled = verb === 'enable';
    if (!flags.includes('--now')) return 0;
    return unitService(ctx, verb === 'enable' ? 'start' : 'stop', name, { flags: [], root, deny });
  }
  const unit = load(S, host, name);
  if (source && unit.raw !== null && unit.raw !== source.c) {
    ctx.err(`Warning: The unit file, source configuration file or drop-ins of ${name} changed on disk. Run 'systemctl daemon-reload' to reload units.\n`);
  }
  if (verb === 'reload') {
    ctx.err(`Failed to reload ${name}: Job type reload is not applicable for unit ${name}.\n`);
    return 1;
  }
  if (verb === 'stop' || verb === 'restart') {
    for (const proc of host.procs.filter((p) => p.svc === name)) {
      appLog(S, host, proc, 'INFO SIGTERM received, koncim');
      host.procs = host.procs.filter((p) => p !== proc);
      host.leaked = 0;
    }
    if (unit.active) journal(S, host, name, `Stopped ${name}.`);
    Object.assign(unit, { active: false, failed: false });
    if (verb === 'stop') return 0;
  }
  if (unit.active) return 0;
  if (unit.def.problem) {
    journal(S, host, name, unit.def.problem);
    ctx.err(`Failed to ${verb} ${name}: Unit ${name} has a bad unit file setting.\nSee system logs and 'systemctl status ${name}' for details.\n`);
    return 1;
  }
  // Type=simple: systemctl skončí úspěchem, i když proces hned potom spadne. Pravdu řekne až status.
  // https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Type=
  launch(S, host, name, ctx.budget);
  return 0;
}

function unitStatus(ctx, name, unit, source) {
  const { H: host } = ctx;
  sawUnit(ctx, unit);
  const proc = host.procs.find((p) => p.svc === name);
  const state = unit.active ? `active (running) since ${stamp(unit.since)}` : unit.failed ? "failed (Result: exit-code)" : 'inactive (dead)';
  ctx.out(`${unit.active ? '●' : unit.failed ? '×' : '○'} ${name}${unit.def.description ? ` - ${unit.def.description}` : ''}\n`);
  ctx.out(`     Loaded: ${unit.def.problem ? 'bad-setting' : 'loaded'} (${SYSTEMD}/${name}; ${unit.enabled ? 'enabled' : 'disabled'})\n     Active: ${state}\n`);
  if (proc) ctx.out(`   Main PID: ${proc.pid} (krypta-server)\n`);
  if (source && unit.raw !== null && source.c !== unit.raw) ctx.out(`Warning: ${name} changed on disk. Run 'systemctl daemon-reload'.\n`);
  ctx.out('\n');
  if (unit.def.problem) ctx.out(`${ctx.host} systemd[1]: ${name}: ${unit.def.problem}\n`);
  for (const line of host.journal.filter((j) => j.unit === name).slice(-6)) {
    noteDeath(ctx.S, line.text);
    ctx.out(`${stamp(line.t)} ${ctx.host} ${line.text}\n`);
  }
  return unit.active ? 0 : 3;
}

export function journalctl(ctx, args) {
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
  const lines = ctx.H.journal.filter((line) => !unit || line.unit === unit).slice(-count);
  if (!lines.length) ctx.out('-- No entries --\n');
  for (const line of lines) {
    noteDeath(ctx.S, line.text);
    ctx.out(`${stamp(line.t)} ${ctx.host} ${line.unit.replace('.service', '')}: ${line.text}\n`);
  }
  return 0;
}

// ---------------------------------------------------------------- nginx

class NginxError extends Error {
  constructor(message, line) {
    super(message);
    this.line = line;
  }
}

function nginxTree(text) {
  const tokens = [];
  let line = 1;
  const pattern = /(\n)|([ \t\r]+)|(#[^\n]*)|([{};])|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s{};]+)/gy;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match[1]) line += 1;
    else if (match[4]) tokens.push({ v: match[4], op: true, line });
    else if (!match[2] && !match[3]) tokens.push({ v: match[5] ?? match[6] ?? match[7], line });
  }
  let at = 0;
  const block = (nested) => {
    const list = [];
    let words = [];
    while (at < tokens.length) {
      const token = tokens[at];
      at += 1;
      if (!token.op) words.push(token);
      else if (token.v === ';') {
        if (!words.length) throw new NginxError('unexpected ";"', token.line);
        list.push({ name: words[0].v, args: words.slice(1).map((w) => w.v), line: words[0].line });
        words = [];
      } else if (token.v === '{') {
        if (!words.length) throw new NginxError('unexpected "{"', token.line);
        list.push({ name: words[0].v, args: words.slice(1).map((w) => w.v), line: words[0].line, block: block(true) });
        words = [];
      } else {
        if (words.length || !nested) throw new NginxError('unexpected "}"', token.line);
        return list;
      }
    }
    if (words.length) throw new NginxError('unexpected end of file, expecting ";" or "}"', line);
    if (nested) throw new NginxError('unexpected end of file, expecting "}"', line);
    return list;
  };
  return block(false);
}

const UPSTREAM_WORDS = ['server', 'least_conn', 'ip_hash', 'hash', 'random', 'keepalive', 'zone'];
const SERVER_WORDS = /^(listen|server_name|location|access_log|error_log|root|index|return|add_header|client_\w+|proxy_\w+|keepalive_\w+)$/;

export function parseNginx(S, text) {
  const conf = { servers: [], upstreams: {} };
  const tree = nginxTree(text);
  const unknown = (d) => { throw new NginxError(`unknown directive "${d.name}"`, d.line); };
  const known = (address, line) => {
    const name = address.split(':')[0];
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(name) && !hostByAddress(S, name)) throw new NginxError(`host not found in upstream "${address}"`, line);
  };
  for (const d of tree) {
    if (d.name === 'upstream') {
      if (!d.block || !d.args[0]) throw new NginxError('directive "upstream" has no opening "{"', d.line);
      const servers = [];
      for (const inner of d.block) {
        if (!UPSTREAM_WORDS.includes(inner.name)) unknown(inner);
        if (inner.name !== 'server') continue;
        if (!inner.args[0]) throw new NginxError('invalid number of arguments in "server" directive', inner.line);
        for (const option of inner.args.slice(1)) {
          if (!/^(max_fails=\d+|fail_timeout=\d+\w*|weight=\d+|max_conns=\d+|backup|down|resolve)$/.test(option)) throw new NginxError(`invalid parameter "${option}"`, inner.line);
        }
        known(inner.args[0], inner.line);
        if (!inner.args.includes('down')) servers.push(inner.args[0]);
      }
      if (!servers.length) throw new NginxError('no servers are inside upstream', d.line);
      conf.upstreams[d.args[0]] = { servers };
    } else if (d.name === 'server') {
      if (!d.block) throw new NginxError('directive "server" has no opening "{"', d.line);
      const site = { port: 80, target: null };
      for (const inner of d.block) {
        if (!SERVER_WORDS.test(inner.name)) unknown(inner);
        if (inner.name === 'listen') site.port = Number(/(\d+)$/.exec(inner.args[0] ?? '')?.[1] ?? 80);
        if (inner.name !== 'location') continue;
        if (!inner.block) throw new NginxError('directive "location" has no opening "{"', inner.line);
        for (const leaf of inner.block) {
          if (!/^(proxy_\w+|root|index|try_files|return|add_header|deny|allow|access_log|client_\w+)$/.test(leaf.name)) unknown(leaf);
          if (leaf.name !== 'proxy_pass') continue;
          const match = /^https?:\/\/([^/]+)/.exec(leaf.args[0] ?? '');
          if (!match) throw new NginxError('invalid URL prefix', leaf.line);
          if (inner.args.at(-1) === '/') Object.assign(site, { target: match[1], line: leaf.line });
        }
      }
      conf.servers.push(site);
    } else if (!/^(map|log_format|include|proxy_\w+|gzip\w*|client_\w+|limit_\w+)$/.test(d.name)) unknown(d);
  }
  for (const site of conf.servers) if (site.target && !Object.hasOwn(conf.upstreams, site.target)) known(site.target, site.line);
  return conf;
}

/** Konfigurace po souborech: { name, conf }, nebo { name, error }, když v souboru je chyba. */
export function nginxFiles(S, host) {
  return vfs.children(host.fs, NGINX_CONF).filter((name) => name.endsWith('.conf') && host.fs[`${NGINX_CONF}/${name}`].t === 'f').map((name) => {
    try {
      return { name, conf: parseNginx(S, host.fs[`${NGINX_CONF}/${name}`].c) };
    } catch (error) {
      if (!(error instanceof NginxError)) throw error;
      return { name, error };
    }
  });
}

/** Přečte všechny konfigurace. Vrací { ok, conf, text } jako `nginx -t`. */
export function nginxTest(S, host) {
  const files = nginxFiles(S, host);
  const bad = files.find(({ error }) => error);
  if (bad) {
    return {
      ok: false,
      text: `nginx: [emerg] ${bad.error.message} in ${NGINX_CONF}/${bad.name}:${bad.error.line}\nnginx: configuration file /etc/nginx/nginx.conf test failed\n`,
    };
  }
  const conf = Object.fromEntries(files.map((file) => [file.name, file.conf]));
  return {
    ok: true, conf,
    text: 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n',
  };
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
const ROTATE_WORDS = [...WHEN, 'minsize', 'maxsize', 'maxage', 'rotate', 'compress', 'nocompress', 'delaycompress', 'nodelaycompress', 'missingok', 'nomissingok', 'notifempty', 'ifempty', 'copytruncate', 'copy', 'create', 'nocreate', 'dateext', 'sharedscripts', 'su', 'olddir', 'extension'];
const SCRIPT_WORDS = ['postrotate', 'prerotate', 'firstaction', 'lastaction'];

/** Přečte pravidla. `when` je poslední zapsaný interval nebo size, protože ten u logrotate platí. Volby před první cestou platí pro všechny. */
export function parseLogrotate(text) {
  const entries = [];
  const common = { when: 'weekly', options: {} };
  let paths = [];
  let entry = null;
  let script = null;
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [name, value = ''] = line.split(/[\s=]+/);
    if (script) {
      if (line === 'endscript') script = null;
      else if (script === 'postrotate') entry.script += `${line}\n`;
    } else if (!entry && /^["'/{]/.test(line)) {
      const [, list, open] = /^([^{]*)(\{?)$/.exec(line) ?? [];
      paths.push(...(list ?? '').split(/\s+/).filter(Boolean).map((p) => p.replace(/^["']|["']$/g, '')));
      if (!paths.length || list === undefined) return { error: `${index + 1}: pravidlo má tvar cesta { a pod ní volby, každá na svém řádku` };
      if (open) {
        entry = { paths, when: common.when, options: { ...common.options }, script: '' };
        paths = [];
      }
    } else if (paths.length) return { error: `${index + 1}: za cestou chybí "{"` };
    else if (entry && line === '}') {
      entries.push(entry);
      entry = null;
    } else if (entry && SCRIPT_WORDS.includes(name)) script = name;
    else if (!ROTATE_WORDS.includes(name)) return { error: `${index + 1}: unknown option '${name}'` };
    else {
      const target = entry ?? common;
      const size = /^(\d+)([kMG]?)$/.exec(value);
      if (name.endsWith('size') && !size) return { error: `${index + 1}: bad size '${value}'` };
      if (name === 'rotate' && !/^-?\d+$/.test(value)) return { error: `${index + 1}: bad rotation count '${value}'` };
      if (WHEN.includes(name)) target.when = name;
      if (name === 'nocompress') delete target.options.compress;
      else target.options[name] = name.endsWith('size') ? size[1] * 1024 ** ' kMG'.indexOf(size[2] || ' ') : value || true;
    }
  }
  if (entry) return { error: 'chybí uzavírací "}"' };
  return paths.length ? { error: 'za cestou chybí "{"' } : { entries };
}

const matchesPath = (pattern, path) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`).test(path);

/** Do jaké velikosti nechá pravidlo log při denní kontrole narůst. */
function tolerated({ when, options }) {
  const own = when === 'size' ? options.size : ['daily', 'hourly'].includes(when) ? options.minsize ?? 0 : Infinity;
  return Math.min(own, options.maxsize ?? Infinity);
}
/** Otočí se log dřív, než dojde disk? Do další kontroly ještě naroste a při otáčení je na disku chvíli dvakrát. */
export const inTime = (host, entry) => SYSTEM_DISK + 2 * (tolerated(entry) + NIGHT_LOG) <= host.disk * GB;
const small = ({ options }) => Boolean(options.compress) || !(Number(options.rotate) > 0);

/** Pravidla logrotate, která systém přijme: patří rootovi a nikdo jiný do nich nesmí psát. */
export const rotateRules = (host) => vfs.children(host.fs, LOG_ROTATE).flatMap((name) => {
  const node = host.fs[`${LOG_ROTATE}/${name}`];
  if (node.t !== 'f' || node.o !== 'root' || node.m & 0o022) return [];
  return (parseLogrotate(node.c).entries ?? []).map((entry) => ({ name, entry }));
});

/** Pravidlo, které log hry opravdu udrží na uzdě: běží denně, starý log zabalí a uvolní i soubor, který má hra otevřený. */
export function protectingRule(S, host) {
  const log = `${appOf(host)?.cwd ?? APP}/logs/server.log`;
  return rotateRules(host).find(({ entry }) => entry.paths.some((p) => matchesPath(p, log)) && inTime(host, entry) && small(entry)
    && (entry.options.copytruncate || reopens(S, host, entry, log)))?.name ?? null;
}
export const logProtected = (S, host) => protectingRule(S, host) !== null;

/** Bez copytruncate musí hra log otevřít znovu. Jestli to příkazy v postrotate zařídí, ukáže zkouška na kopii serveru. */
function reopens(S, host, entry, log) {
  if (!entry.script) return false;
  const twin = structuredClone(host);
  for (const node of Object.values(twin.fs)) if (node.size !== undefined) node.size = 0;
  rotate(rehearsal(S, { ...S.hosts, [host.name]: twin }), twin, entry);
  return serves(twin) && appOf(twin).log === log;
}

/** Otočí logy podle pravidla. Vrací { done: otočené cesty, held: ty, které má hra pořád otevřené }. */
export function rotate(S, host, entry, budget) {
  const { copytruncate, compress, rotate: keep } = entry.options;
  const done = Object.keys(host.fs).filter((path) => host.fs[path].t === 'f' && host.fs[`${path}.1`]?.t !== 'd' && entry.paths.some((p) => matchesPath(p, path)));
  for (const path of done) {
    const node = host.fs[path];
    host.fs[`${path}.1`] = copytruncate ? { ...node } : node;
    if (copytruncate) Object.assign(node, { c: '' }, node.size === undefined ? {} : { size: 0 });
    else {
      // Soubor se jen přejmenoval. Kdo ho má otevřený, píše do něj dál.
      delete host.fs[path];
      for (const proc of host.procs) if (proc.log === path) proc.log = `${path}.1`;
    }
  }
  if (done.length && entry.script) runText(makeContext(S, { host: host.name, user: 'root', emit: () => {}, budget }), entry.script);
  const held = done.filter((path) => host.procs.some((proc) => proc.log === `${path}.1`));
  for (const path of done.filter((p) => !held.includes(p))) {
    const old = host.fs[`${path}.1`];
    if (!old) continue; // smazal ho skript v postrotate
    if (compress || !(Number(keep) > 0)) delete host.fs[`${path}.1`];
    if (compress && Number(keep) > 0) host.fs[`${path}.1.gz`] = vfs.file('(zabalený starý log)\n', old.o);
  }
  return { done, held };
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
    text = vfs.read(ctx.fs, path, ctx.user);
  } catch (error) {
    ctx.err(`error: cannot stat ${target}: ${error.message}\n`);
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
      const { done, held } = rotate(ctx.S, ctx.H, entry, ctx.budget);
      ctx.out(done.length ? `  rotated: ${done.join(', ')}\n` : '  žádný log téhle cestě neodpovídá\n');
      if (held.length) ctx.out('  pozor: hra má starý soubor pořád otevřený a píše do něj dál\n');
    } else ctx.out('  log does not need rotating (použij -f, když nechceš čekat na noc)\n');
  }
  return 0;
}
