// Ansible: inventář v INI, příkaz `ansible` a playbooky. YAML čte skutečný parser js-yaml.
import yaml from '../../vendor/js-yaml.mjs';
import * as vfs from './fs.js';
import { derive, look, makeContext, noEntry, runText } from './shell.js';
import { hostByAddress, rehearsal } from './world.js';
import { acceptsNew, sshConfig, trust } from './net.js';
import { changes, dubious, git, pullRepo, sealed } from './git.js';
import { erase, systemctl } from './services.js';

class AnsibleError extends Error {}

/** Ansible čte YAML 1.1, ve kterém je číslo s nulou na začátku osmičkové: `mode: 0644` jsou práva 644, `mode: 644` něco úplně jiného. */
const YAML_11 = yaml.DEFAULT_SCHEMA.extend({
  implicit: [new yaml.Type('tag:yaml.org,2002:int', {
    kind: 'scalar', resolve: (text) => text !== null && /^[-+]?(0b[01_]+|0x[\da-f_]+|0o?[0-7]+|0|[1-9][\d_]*)$/i.test(text),
    construct(text) {
      const [, sign, digits] = /^([-+]?)(.*)$/.exec(text.replaceAll('_', '').toLowerCase());
      const value = /^0[0-7]/.test(digits) ? parseInt(digits, 8) : Number(digits);
      return sign === '-' ? -value : value;
    },
    predicate: Number.isInteger, represent: String,
  })],
});

const TASK_WORDS = new Set(['name', 'become', 'become_user', 'notify', 'register', 'tags', 'ignore_errors', 'changed_when', 'vars', 'args', 'no_log', 'listen']);
const PLAY_WORDS = new Set(['name', 'hosts', 'become', 'become_user', 'vars', 'tasks', 'handlers', 'serial', 'gather_facts', 'remote_user', 'pre_tasks', 'post_tasks', 'tags']);
/** Skutečný Ansible tohle umí, simulátor ne. Kdyby to přeskočil, úloha by udělala něco jiného, než co v ní stojí. */
const UNSUPPORTED = new Set(['when', 'loop', 'loop_control', 'with_items', 'block', 'rescue', 'always', 'import_tasks', 'include_tasks', 'import_role', 'include_role', 'until', 'retries', 'delay', 'failed_when', 'check_mode', 'delegate_to', 'run_once', 'environment', 'async', 'poll', 'throttle',
  'roles', 'vars_files', 'vars_prompt', 'any_errors_fatal', 'max_fail_percentage', 'strategy', 'force_handlers']);

function hostRange(text) {
  const match = /^(.*)\[(\d+):(\d+)\](.*)$/.exec(text);
  if (!match) return [text];
  const [from, to] = [Number(match[2]), Number(match[3])];
  if (to < from || to - from > 200) throw new AnsibleError(`Rozsah ${text} nedává smysl`);
  return Array.from({ length: to - from + 1 }, (_, i) => match[1] + String(from + i).padStart(match[2].length, '0') + match[4]);
}

export function parseInventory(text) {
  const hosts = new Map();
  const groups = new Map([['all', new Set()], ['ungrouped', new Set()]]);
  const groupVars = new Map();
  const nested = [];
  const pairs = (words) => Object.fromEntries(words.map((w) => [w.slice(0, w.indexOf('=')), w.slice(w.indexOf('=') + 1).replace(/^["']|["']$/g, '')]));
  let group = 'ungrouped';
  let kind = '';
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/(^|\s)[#;].*$/, '').trim();
    if (!line) continue;
    const head = /^\[([\w.-]+)(?::(vars|children))?\]$/.exec(line);
    if (head) {
      [, group, kind = ''] = head;
      if (!groups.has(group)) groups.set(group, new Set());
      continue;
    }
    if (line.startsWith('[') || line === '---' || /^[\w-]+:$/.test(line)) throw new AnsibleError(`Inventář, řádek ${index + 1}: tohle není zápis INI. Skupina se píše [krypta] a pod ni jména serverů.`);
    if (kind === 'vars') groupVars.set(group, { ...groupVars.get(group), ...pairs([line.replace(/\s*=\s*/, '=')]) });
    else if (kind === 'children') nested.push([group, line]);
    else {
      const [name, ...vars] = line.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [line];
      if (vars.some((v) => !v.includes('='))) throw new AnsibleError(`Inventář, řádek ${index + 1}: za jménem serveru smí být jen proměnné klíč=hodnota`);
      for (const host of hostRange(name)) {
        hosts.set(host, { ...hosts.get(host), ...pairs(vars) });
        groups.get(group).add(host);
        groups.get('all').add(host);
      }
    }
  }
  for (const [name, child] of nested) {
    if (!groups.has(child)) throw new AnsibleError(`Inventář: skupina ${child} neexistuje`);
    for (const host of groups.get(child)) groups.get(name).add(host);
  }
  for (const [name, vars] of hosts) {
    let merged = {};
    for (const [group_, extra] of groupVars) if (groups.get(group_)?.has(name)) merged = { ...merged, ...extra };
    hosts.set(name, { ...merged, ...vars });
  }
  return { hosts, groups };
}

function pick(inventory, pattern) {
  const picked = new Set();
  for (const part of String(pattern).split(/[,:]/).map((p) => p.trim()).filter(Boolean)) {
    const drop = part.startsWith('!');
    const name = drop ? part.slice(1) : part;
    const found = inventory.groups.has(name) ? [...inventory.groups.get(name)] : [...inventory.hosts.keys()].filter((h) => vfs.matches(name, h));
    for (const host of found) if (drop) picked.delete(host); else picked.add(host);
  }
  return [...picked];
}

/** Přihlášení na server. `relaxed` říká, že nastavení Ansiblu otisky klíčů nekontroluje. */
function connect(S, name, vars, login, relaxed) {
  const config = sshConfig(S, name);
  const address = vars.ansible_host ?? config.hostname ?? name;
  const user = vars.ansible_user ?? login ?? config.user ?? 'dev';
  const host = /^\d+\.\d+\.\d+\.\d+$/.test(address) ? hostByAddress(S, address) : null;
  const fail = (msg) => ({ error: `Failed to connect to the host via ssh: ${msg}` });
  if (!host) return fail(`ssh: Could not resolve hostname ${address}: Name or service not known`);
  if (!host.up || address === host.priv) return fail(`ssh: connect to host ${address} port 22: Connection timed out`);
  if (vars.ansible_port !== undefined && String(vars.ansible_port) !== '22') return fail(`ssh: connect to host ${address} port ${vars.ansible_port}: Connection refused`);
  const strict = /StrictHostKeyChecking[= ]([\w-]+)/i.exec(`${vars.ansible_ssh_common_args ?? ''} ${vars.ansible_ssh_extra_args ?? ''}`)?.[1]?.toLowerCase();
  if (!host.known && (relaxed || acceptsNew(strict ?? config.stricthostkeychecking?.toLowerCase()))) trust(S, host);
  if (!host.known) return fail('Host key verification failed.');
  if (user !== 'deploy') return fail(`${user}@${address}: Permission denied (publickey).`);
  return { host };
}

// ---------------------------------------------------------------- moduly

const yes = (value) => ['yes', 'true', 'on', '1'].includes(String(value).toLowerCase());

/** Práva z parametru mode. Zápis jako u+x mění ta, která soubor už má. */
function fileMode(value, now) {
  const mode = value === undefined ? now : vfs.chmodMode(now, value.padStart(4, '0'));
  if (mode === null) throw new AnsibleError(`mode must be in octal or symbolic form: ${value}`);
  return mode;
}
function fileOwner(value, now, { host, user }) {
  const owner = value ?? now;
  if (!['root', host.user].includes(owner)) throw new AnsibleError(`chown failed: failed to look up user ${owner}`);
  if (owner !== now && user !== 'root') throw new AnsibleError('chown failed: Operation not permitted (chybí become: true?)');
  return owner;
}

function runContext(task) {
  const made = { out: '', err: '' };
  const ctx = makeContext(task.S, { host: task.host.name, user: task.user, budget: task.budget, stdin: '', muted: task.muted, emit: (kind, text) => { made[kind] += text; } });
  return { ctx, made };
}
const onServer = ({ host, user }, path) => vfs.resolve('/home/deploy', path, '/home/deploy', { fs: host.fs, user });

function putFile(task, path, content, args) {
  const { host, user } = task;
  const node = vfs.at(host.fs, path, user);
  if (node?.t === 'd') return { failed: `can not use content with a dir as dest: ${path}` };
  if (content.length > vfs.TEXT_LIMIT) return { failed: `${path}: File too large` };
  if (node && args.force !== undefined && !yes(args.force)) return { changed: false };
  const mode = fileMode(args.mode, node?.m ?? 0o644);
  const owner = fileOwner(args.owner, node?.o ?? user, task);
  if (node && node.c === content && node.m === mode && node.o === owner) return { changed: false };
  const folder = host.fs[vfs.parent(path)];
  if (folder?.t !== 'd') return { failed: `Destination directory ${vfs.parent(path)} does not exist` };
  if (!vfs.can(folder, user, 2) && !(node && vfs.can(node, user, 2))) return { failed: `Destination ${vfs.parent(path)} not writable (chybí become: true?)` };
  // Nový nebo přepsaný soubor je hráčův, i když ho za něj zapsal Ansible.
  host.fs[path] = vfs.file(content, owner, mode, node?.mine || node?.c !== content ? { mine: true } : {});
  return { changed: true };
}

const copyLike = (folder) => (task, args) => {
  if (!args.dest) return { failed: 'missing required arguments: dest' };
  let { content } = args;
  let name = '';
  if (content === undefined) {
    if (!args.src) return { failed: 'src (or content) is required' };
    const here = task.S.hosts.notebook.fs;
    const source = [`${task.folder}/${folder}/${args.src}`, vfs.resolve(task.folder, args.src, '/home/dev', { fs: here, user: 'dev' })].map((p) => vfs.resolve('/', p)).find((p) => here[p]?.t === 'f');
    if (!source) return { failed: `Could not find or access '${args.src}' on the Ansible Controller.` };
    content = vfs.read(here, source, 'dev');
    name = vfs.base(source);
    if (folder === 'templates') content = task.render(content);
  }
  let dest = onServer(task, args.dest);
  if (args.dest.endsWith('/') || task.host.fs[dest]?.t === 'd') {
    if (!name) return { failed: 'can not use content with a dir as dest' };
    dest = vfs.resolve(dest, name);
  }
  return putFile(task, dest, content, args);
};

function service(task, args) {
  const { ctx, made } = runContext(task);
  // Samotné načtení souborů služeb se žádné konkrétní netýká.
  if (!args.name && yes(args.daemon_reload) && args.state === undefined && args.enabled === undefined) {
    return systemctl(ctx, ['daemon-reload']) ? { failed: made.err.trim() } : { changed: false };
  }
  if (!args.name) return { failed: 'missing required arguments: name' };
  const name = /\.\w+$/.test(args.name) ? args.name : `${args.name}.service`;
  let changed = false;
  const call = (...words) => systemctl(ctx, words) === 0;
  const unit = () => (name === 'nginx.service' ? task.host.nginx : task.host.units[name]);
  if (yes(args.daemon_reload) && !call('daemon-reload')) return { failed: made.err.trim() };
  if (args.enabled !== undefined && yes(args.enabled) !== Boolean(unit()?.enabled)) {
    if (!call(yes(args.enabled) ? 'enable' : 'disable', name)) return { failed: made.err.trim() };
    changed = true;
  }
  const verbs = { started: 'start', stopped: 'stop', restarted: 'restart', reloaded: 'reload' };
  if (args.state !== undefined) {
    if (!Object.hasOwn(verbs, args.state)) return { failed: `value of state must be one of: reloaded, restarted, started, stopped, got: ${args.state}` };
    const active = Boolean(unit()?.active);
    if (!((args.state === 'started' && active) || (args.state === 'stopped' && !active && unit()))) {
      if (!call(verbs[args.state], name)) return { failed: made.err.trim() || `Could not find the requested service ${name}` };
      changed = true;
    }
  }
  return { changed };
}

/** Vlnovku v parametrech a v ansible.cfg si Ansible rozbalí sám, shell se k nim nedostane. */
const homed = (ctx, path) => vfs.resolve(ctx.cwd, path, ctx.home, ctx);

const command = (shell) => (task, args) => {
  const text = args.cmd ?? args._raw ?? '';
  if (!text) return { failed: 'no command given' };
  if (!shell && /[|&;<>]/.test(text)) return { failed: `modul command nejde přes shell, takže roury a && nezná. Použij modul shell: ${text}` };
  if (task.check) return { skipped: true };
  const { ctx, made } = runContext(task);
  const shut = args.chdir && noEntry(ctx, homed(ctx, args.chdir));
  if (shut) return { failed: `Unable to change directory before execution: ${args.chdir}: ${shut}` };
  if (args.chdir) ctx.cwd = homed(ctx, args.chdir);
  if (args.creates && look(ctx, homed(ctx, args.creates)).node) return { changed: false };
  if (args.removes && !look(ctx, homed(ctx, args.removes)).node) return { changed: false };
  const code = runText(ctx, text);
  if (code) return { failed: `non-zero return code (${code}): ${(made.err || made.out).trim()}` };
  return { changed: true, out: made.out };
};

function fileState(task, args) {
  const target = args.path ?? args.dest ?? args.name;
  if (!target) return { failed: 'missing required arguments: path' };
  const { host, user } = task;
  let path = onServer(task, target);
  const node = vfs.named(host.fs, path, target, user);
  const state = args.state ?? 'file';
  if (!['absent', 'directory', 'file', 'touch'].includes(state)) return { failed: `value of state must be one of: absent, directory, file, touch, got: ${state} (víc simulátor neumí)` };
  if (state === 'absent') {
    if (!node) return { changed: false };
    if (vfs.essential(path)) return { failed: 'tohle ti simulátor dovolit nemůže. Skutečný server by dovolil.' };
    erase(host, path, user);
    return { changed: true };
  }
  if (!node && state === 'file') return { failed: `file (${path}) is absent, cannot continue` };
  if (node && (state === 'directory') !== (node.t === 'd') && state !== 'touch') return { failed: `${path} already exists as a ${node.t === 'd' ? 'directory' : 'file'}` };
  if (!node && state === 'directory') path = vfs.mkdirs(host.fs, path, user);
  if (!node && state === 'touch') vfs.write(host.fs, vfs.writable(host.fs, path, target, user), '', user);
  let changed = !node || state === 'touch';
  for (const key of yes(args.recurse) ? vfs.subtree(host.fs, path) : [path]) {
    const item = host.fs[key];
    const next = { m: fileMode(args.mode, item.m), o: fileOwner(args.owner, item.o, task) };
    if (next.m === item.m && next.o === item.o) continue;
    if (user !== 'root' && item.o !== user) return { failed: `chmod failed: ${key}: Operation not permitted (chybí become: true?)` };
    Object.assign(item, next);
    changed = true;
  }
  return { changed };
}

function checkout(task, args) {
  if (!args.repo || !args.dest) return { failed: 'missing required arguments: repo, dest' };
  if (args.version !== undefined && !['main', 'HEAD', 'origin/main'].includes(args.version)) return { failed: `Failed to checkout ${args.version}: hra má jen větev main` };
  const { S, host, user } = task;
  const dest = onServer(task, args.dest);
  const { ctx, made } = runContext(task);
  if (!host.git[dest] || !host.fs[`${dest}/.git`]) {
    if (git(ctx, ['clone', args.repo, dest])) return { failed: made.err.trim() };
    return { changed: true };
  }
  const foreign = dubious(host, dest, user);
  if (foreign) return { failed: `${foreign.trim()}, úloze dej become: ${host.fs[`${dest}/.git`]?.o === 'root'}` };
  const shut = sealed(ctx, dest, true);
  if (shut) return { failed: shut };
  const local = changes(S, host, dest);
  const edited = [...new Set([...local.modified, ...local.staged])];
  if (edited.length && !yes(args.force)) return { failed: `Local modifications exist in the destination: ${dest} (force=no).` };
  if (edited.length && git(derive(ctx, { cwd: dest }), ['restore', '--staged', '--worktree', '.'])) return { failed: made.err.trim() };
  const ahead = host.git[dest].ahead.length > 0; // commit, který na serveru zůstal, zahodí i skutečný modul
  if (ahead && git(derive(ctx, { cwd: dest }), ['reset', '--hard', 'origin/main'])) return { failed: made.err.trim() };
  const pulled = pullRepo(S, host, dest, user);
  return pulled.ok ? { changed: pulled.changed || edited.length > 0 || ahead } : { failed: pulled.text.trim() };
}

function packages(task, args) {
  if (!args.name && !args.pkg && !args.update_cache) return { failed: 'missing required arguments: name' };
  if (task.user !== 'root') return { failed: 'Could not get lock /var/lib/dpkg/lock-frontend (chybí become: true?)' };
  return ['present', 'latest', undefined].includes(args.state) ? { changed: false } : { failed: `simulátor balíčky jen „instaluje“, state: ${args.state} neumí` };
}

/** Moduly a parametry, které u nich simulátor opravdu umí. */
const MODULES = {
  ping: { run: () => ({ changed: false, pong: true }), params: ['data'] },
  setup: { run: () => ({ changed: false }), params: ['filter', 'gather_subset'] },
  git: { run: checkout, params: ['repo', 'dest', 'version', 'force', 'depth', 'single_branch', 'accept_hostkey', 'accept_newhostkey'] },
  copy: { run: copyLike('files'), params: ['src', 'content', 'dest', 'mode', 'owner', 'group', 'force'] },
  template: { run: copyLike('templates'), params: ['src', 'dest', 'mode', 'owner', 'group', 'force'] },
  file: { run: fileState, params: ['path', 'dest', 'name', 'state', 'mode', 'owner', 'group', 'recurse'] },
  systemd: { run: service, params: ['name', 'state', 'enabled', 'daemon_reload'] },
  command: { run: command(false), params: ['cmd', 'chdir', 'creates', 'removes'] },
  shell: { run: command(true), params: ['cmd', 'chdir', 'creates', 'removes'] },
  apt: { run: packages, params: ['name', 'pkg', 'state', 'update_cache', 'cache_valid_time'] },
  debug: { run: (task, args) => ({ changed: false, out: `${args.msg ?? 'Hello world!'}\n`, show: true }), params: ['msg'] },
};
Object.assign(MODULES, { systemd_service: MODULES.systemd, service: MODULES.systemd, package: MODULES.apt });

/** Práva zapsaná v YAML jako číslo. 420 a 0644 je totéž, 644 bez nuly jsou ale práva 1204. */
function octal(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0o7777) throw new AnsibleError(`mode must be in octal or symbolic form: ${value}`);
  return value.toString(8).padStart(4, '0');
}

const plain = (value) => value === null || value === undefined || typeof value !== 'object' || value instanceof Date;
const textOf = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : plain(value) ? String(value) : JSON.stringify(value));

/** Spustí modul. Parametry převede na text jako Ansible, takže `dest: 123` je cesta „123“ a ne pád hry. */
function callModule(name, task, given) {
  const { run, params } = MODULES[name];
  try {
    const args = {};
    for (const [key, value] of Object.entries(given)) {
      if (key !== '_raw' && !params.includes(key)) throw new AnsibleError(`Unsupported parameters for (${name}) module: ${key}. Simulátor u něj umí: ${params.join(', ')}`);
      if (value === null || value === undefined) continue;
      if (!plain(value) && !['content', 'msg'].includes(key) && !(key === 'name' && Array.isArray(value))) throw new AnsibleError(`argument '${key}' is of type ${Array.isArray(value) ? 'list' : 'dict'} and we were unable to convert to str`);
      args[key] = key === 'mode' && typeof value === 'number' ? octal(value) : textOf(value);
    }
    return run(task, args);
  } catch (error) {
    if (error instanceof vfs.FsError) return { failed: `${error.message}${error.message === 'Permission denied' ? ' (chybí become: true?)' : ''}` };
    if (error instanceof AnsibleError) return { failed: error.message };
    throw error;
  }
}

const moduleName = (key) => key.replace(/^ansible\.(builtin|legacy)\./, '');

/** Parametry úlohy: slovník z YAML, zápis klíč=hodnota, nebo u command a shell rovnou příkaz. */
function moduleArgs(name, value) {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object' && !(value instanceof Date)) {
    if (Array.isArray(value)) throw new AnsibleError(`parametry modulu ${name} mají být klíče s hodnotami, ne seznam`);
    return value;
  }
  let text = textOf(value).trim();
  const args = {};
  if (['command', 'shell'].includes(name)) {
    for (let match = /^(chdir|creates|removes)=(\S+)\s*/.exec(text); match; match = /^(chdir|creates|removes)=(\S+)\s*/.exec(text)) {
      args[match[1]] = match[2];
      text = text.slice(match[0].length);
    }
    return { ...args, _raw: text };
  }
  const rest = text.replace(/(\w+)=("[^"]*"|'[^']*'|\S+)/g, (_, key, found) => {
    args[key] = found.replace(/^(["'])(.*)\1$/s, '$2');
    return '';
  }).trim();
  if (rest) throw new AnsibleError(`parametrům modulu ${name} nerozumím: „${rest}“. Píšou se klíč=hodnota bez mezer kolem rovnítka.`);
  return args;
}

// ---------------------------------------------------------------- playbook

const mapping = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

/** Hlídá tvar hodnot, ať se s čímkoliv z YAML dá dál zacházet jako s textem. */
function checkShape(item, where, { maps = [], lists = [] }) {
  for (const [key, value] of Object.entries(item)) {
    if (UNSUPPORTED.has(key) || key.startsWith('with_')) throw new AnsibleError(`simulátor neumí "${key}", v téhle misi není potřeba`);
    if (maps.includes(key) && value !== null && !mapping(value)) throw new AnsibleError(`${where}: ${key} mají být klíče s hodnotami`);
    if (lists.includes(key) && ![value].flat().every(plain)) throw new AnsibleError(`${where}: ${key} má být jméno nebo seznam jmen`);
  }
}

function checkTask(task, where) {
  if (!mapping(task)) throw new AnsibleError(`${where}: úloha má být seznam klíčů, třeba "- name: …"`);
  checkShape(task, where, { maps: ['vars', 'args'], lists: ['name', 'notify', 'listen', 'become', 'become_user', 'ignore_errors'] });
  if (![undefined, null, true, false].includes(task.changed_when)) throw new AnsibleError('simulátor u changed_when umí jen true a false');
  const modules = Object.keys(task).filter((key) => !TASK_WORDS.has(key));
  if (!modules.length) throw new AnsibleError(`${where} "${task.name ?? ''}": no module/action detected in task.`);
  if (modules.length > 1) throw new AnsibleError(`${where} "${task.name ?? ''}": conflicting action statements: ${modules.join(', ')} (nesedí odsazení?)`);
  if (!Object.hasOwn(MODULES, moduleName(modules[0]))) {
    throw new AnsibleError(`couldn't resolve module/action '${modules[0]}'. This often indicates a misspelling, missing collection, or incorrect module path.\nSimulátor umí: ${Object.keys(MODULES).filter((m) => m !== 'setup').join(', ')}`);
  }
  return modules[0];
}

function readPlaybook(text) {
  let plays;
  try {
    plays = yaml.load(text, { schema: YAML_11 });
  } catch (error) {
    const at = error.mark ? ` (řádek ${error.mark.line + 1}, sloupec ${error.mark.column + 1})` : '';
    throw new AnsibleError(`YAML nejde přečíst: ${error.reason ?? error.message}${at}`);
  }
  // Odkazy v YAML umí z pár řádků udělat miliony položek nebo smyčku.
  let left = 5000;
  const measure = (value, depth) => {
    if ((left -= 1) < 0 || depth > 40) throw new AnsibleError('playbook je moc velký, nebo v něm odkaz ukazuje sám na sebe');
    if (!plain(value)) for (const inner of Object.values(value)) measure(inner, depth + 1);
  };
  measure(plays, 0);
  if (!Array.isArray(plays)) throw new AnsibleError('A playbook must be a list of plays, got a ' + (plays === null || plays === undefined ? 'null' : typeof plays) + ' instead (první řádek má začínat "- ")');
  for (const play of plays) {
    if (!mapping(play)) throw new AnsibleError('Každý play má mít aspoň hosts a tasks');
    checkShape(play, 'play', { maps: ['vars'], lists: ['name', 'hosts', 'become', 'become_user', 'remote_user', 'gather_facts'] });
    if (!play.hosts) throw new AnsibleError("the field 'hosts' is required but was not set");
    if (![undefined, null].includes(play.serial) && !/^[1-9]\d*%?$/.test(textOf(play.serial))) throw new AnsibleError('serial má být počet serverů nebo procenta, třeba 2 nebo 20%');
    for (const key of Object.keys(play)) if (!PLAY_WORDS.has(key)) throw new AnsibleError(`'${key}' is not a valid attribute for a Play`);
    for (const list of ['pre_tasks', 'tasks', 'post_tasks', 'handlers']) {
      if (play[list] !== undefined && play[list] !== null && !Array.isArray(play[list])) throw new AnsibleError(`${list} má být seznam úloh`);
      for (const task of play[list] ?? []) checkTask(task, list);
    }
  }
  return plays;
}

function renderer(vars, name) {
  const all = { inventory_hostname: name, ...vars };
  const render = (value) => {
    if (typeof value === 'string') {
      let size = value.length;
      const text = value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
        if (!Object.hasOwn(all, key)) throw new AnsibleError(`'${key}' is undefined`);
        const found = textOf(all[key]);
        if ((size += found.length) > vfs.TEXT_LIMIT) throw new AnsibleError('po dosazení proměnných je text moc dlouhý');
        return found;
      });
      if (/\{[{%]/.test(text)) throw new AnsibleError(`simulátor umí v šablonách jen {{ promenna }}: ${text.slice(0, 80)}`);
      return text;
    }
    if (Array.isArray(value)) return value.map(render);
    if (value && typeof value === 'object') {
      if ('[object Object]' in value) throw new AnsibleError('hodnotu, která začíná {{, dej do uvozovek: "{{ promenna }}"');
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, render(v)]));
    }
    return value;
  };
  return render;
}

const title = (text) => `${text} ${'*'.repeat(Math.max(3, 70 - text.length))}\n`;

function playRun(S, plays, inventory, { out, folder, limit, check, become, login, relaxed, budget }) {
  const stats = new Map();
  const stat = (name) => {
    if (!stats.has(name)) stats.set(name, { host: null, ok: 0, changed: 0, unreachable: 0, failed: 0, skipped: 0 });
    return stats.get(name);
  };
  for (const play of plays) {
    const picked = pick(inventory, [play.hosts].flat().join(',')).filter((h) => !limit || limit.includes(h));
    out(`\n${title(`PLAY [${play.name ?? play.hosts}]`)}`);
    if (!picked.length) {
      out('skipping: no hosts matched\n');
      continue;
    }
    const share = parseInt(play.serial ?? picked.length, 10);
    const size = String(play.serial).endsWith('%') ? Math.max(1, Math.floor((picked.length * share) / 100)) : share;
    for (let from = 0; from < picked.length; from += size) {
      let active = picked.slice(from, from + size);
      const notified = new Map();
      const drop = (name, key, message) => {
        stat(name)[key] += 1;
        active = active.filter((h) => h !== name);
        out(`${key === 'unreachable' ? `fatal: [${name}]: UNREACHABLE!` : `fatal: [${name}]: FAILED!`} => ${message}\n`);
      };
      const runTask = (task, only) => {
        const key = checkTask(task, 'tasks');
        const name = moduleName(key);
        const hosts = active.filter((h) => !only || only.has(h));
        if (!hosts.length) return;
        for (const target of hosts) {
          // Proměnné playbooku přebíjejí inventář a ansible_become i to, co stojí u úlohy.
          const vars = { ...inventory.hosts.get(target), ...play.vars, ...task.vars };
          const link = connect(S, target, vars, play.remote_user ?? login, relaxed);
          if (link.error) {
            drop(target, 'unreachable', link.error);
            continue;
          }
          stat(target).host = link.host.name;
          budget.reached.push(link.host.name);
          const render = renderer(vars, target);
          const user = yes(vars.ansible_become ?? task.become ?? play.become ?? become) ? textOf(vars.ansible_become_user ?? task.become_user ?? play.become_user ?? 'root') : link.host.user;
          let result;
          try {
            const args = render({ ...moduleArgs(name, task[key]), ...task.args });
            if (!['root', link.host.user].includes(user)) throw new AnsibleError(`become_user: uživatel ${user} na serveru není`);
            result = callModule(name, { S, host: link.host, user, folder, render, check, budget, muted: true }, args); // výstup příkazů playbook neukazuje
          } catch (error) {
            if (!(error instanceof AnsibleError)) throw error;
            result = { failed: error.message };
          }
          if (result.failed && yes(task.ignore_errors)) {
            stat(target).ok += 1;
            out(`fatal: [${target}]: FAILED! => ${result.failed}\n...ignoring\n`);
          } else if (result.failed) drop(target, 'failed', result.failed);
          else if (result.skipped) {
            stat(target).skipped += 1;
            out(`skipping: [${target}]\n`);
          } else {
            const changed = task.changed_when ?? result.changed;
            stat(target).ok += 1;
            if (changed) {
              stat(target).changed += 1;
              for (const handler of [task.notify ?? []].flat()) notified.set(handler, (notified.get(handler) ?? new Set()).add(target));
            }
            out(`${changed ? 'changed' : 'ok'}: [${target}]${result.show ? ` => ${result.out.trim()}` : ''}\n`);
          }
        }
      };
      if (play.gather_facts !== false) {
        out(`\n${title('TASK [Gathering Facts]')}`);
        runTask({ name: 'Gathering Facts', setup: null });
      }
      for (const task of [...(play.pre_tasks ?? []), ...(play.tasks ?? []), ...(play.post_tasks ?? [])]) {
        if (!active.length) break;
        out(`\n${title(`TASK [${task.name ?? moduleName(checkTask(task, 'tasks'))}]`)}`);
        runTask(task);
        for (const wanted of notified.keys()) {
          if (!(play.handlers ?? []).some((h) => h.name === wanted || [h.listen].flat().includes(wanted))) throw new AnsibleError(`The requested handler '${wanted}' was not found in either the main handlers list nor in the listening handlers list`);
        }
      }
      for (const handler of play.handlers ?? []) {
        const hosts = new Set([handler.name, handler.listen].flat().flatMap((name) => [...(notified.get(name) ?? [])]));
        if (!hosts.size) continue;
        out(`\n${title(`RUNNING HANDLER [${handler.name}]`)}`);
        runTask(handler, hosts);
      }
      if (!active.length && from + size < picked.length) {
        out('\nNO MORE HOSTS LEFT (celá dávka selhala, na další už se nesahá)\n');
        break;
      }
    }
  }
  out(`\n${title('PLAY RECAP')}`);
  for (const [name, s] of stats) out(`${name.padEnd(12)}: ok=${s.ok}    changed=${s.changed}    unreachable=${s.unreachable}    failed=${s.failed}    skipped=${s.skipped}\n`);
  return stats;
}

// ---------------------------------------------------------------- příkazy

/** Volby příkazu. Neznámou odmítne: kdyby --check nebo --limit potichu přeskočil, změní servery, které neměl. */
function options(args, valued, known) {
  const found = { words: [], flags: new Set() };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const [, key = arg, joined] = /^(--[\w-]+)=(.*)$/s.exec(arg) ?? [];
    const short = /^-\w./.test(arg) ? arg.slice(0, 2) : '';
    if (Object.hasOwn(valued, key)) {
      found[valued[key]] = joined ?? args[(i += 1)];
      // Další volba není hodnota: `-f --check` by jinak --check spolklo a změna by se provedla doopravdy.
      if (found[valued[key]] === undefined || (joined === undefined && /^-\S+$/.test(found[valued[key]]))) throw new AnsibleError(`volbě ${key} chybí hodnota, nic se nespustilo`);
    } else if (Object.hasOwn(valued, short)) found[valued[short]] = arg.slice(2);
    else if (known.includes(arg)) found.flags.add(arg);
    else if (short && [...arg.slice(1)].every((letter) => known.includes(`-${letter}`))) for (const letter of arg.slice(1)) found.flags.add(`-${letter}`);
    else if (arg.startsWith('-')) throw new AnsibleError(`simulátor neumí volbu ${arg}, nic se nespustilo`);
    else found.words.push(arg);
  }
  if (found.forks !== undefined && !/^[1-9]\d*$/.test(found.forks)) throw new AnsibleError(`volba -f chce kladné číslo, ne „${found.forks}“, nic se nespustilo`);
  found.check = found.flags.has('--check') || found.flags.has('-C');
  found.become = found.flags.has('-b') || found.flags.has('--become');
  return found;
}
const VALUED = { '-i': 'inventory', '--inventory': 'inventory', '-l': 'limit', '--limit': 'limit', '-u': 'login', '--user': 'login', '-f': 'forks', '--forks': 'forks' };
const KNOWN = ['-b', '--become', '-C', '--check', '-D', '--diff', '-v'];

/** Hodnota z ansible.cfg v aktuální složce. */
const configured = (ctx, name) => new RegExp(`^\\s*${name}\\s*=\\s*(\\S+)`, 'm').exec(ctx.fs[ctx.path('ansible.cfg')]?.t === 'f' ? ctx.read('ansible.cfg') : '')?.[1];
/** Vypnutá kontrola otisků klíčů: proměnnou prostředí, nebo v ansible.cfg. */
const isRelaxed = (ctx) => /^(false|no|off|0)$/i.test((ctx.exported.has('ANSIBLE_HOST_KEY_CHECKING') ? ctx.env.ANSIBLE_HOST_KEY_CHECKING : undefined) ?? configured(ctx, 'host_key_checking') ?? '');

function openInventory(ctx, path) {
  const wanted = path ?? configured(ctx, 'inventory');
  if (!wanted) throw new AnsibleError('Nevím, na kterých serverech pracovat. Přidej -i inventory.ini');
  if (wanted.endsWith(',')) return parseInventory(wanted.split(',').filter(Boolean).join('\n'));
  const file = homed(ctx, wanted);
  if (ctx.fs[file]?.t !== 'f') throw new AnsibleError(`Unable to parse ${file} as an inventory source`);
  return parseInventory(ctx.read(file));
}

function guarded(ctx, work) {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof AnsibleError || error instanceof vfs.FsError)) throw error;
    ctx.err(`[ERROR]: ${error.message}\n`);
    return 4;
  }
}

/** Podoba serverů. Když je před během a po něm stejná, playbook opravdu nic nezměnil, ať o sobě hlásí cokoliv. Hra sama během příkazu do logu nepíše. */
const shapeOf = (S) => JSON.stringify(Object.values(S.hosts).filter(({ role }) => role).map(({ fs, git: repos, procs, units, nginx }) => [
  fs, repos, procs.map(({ pid }) => pid), Object.entries(units).map(([name, { active, enabled }]) => [name, active, enabled]), nginx,
]));

/** S --check běží všechno nad kopií světa, takže se na serverech opravdu nic nezmění. */
const target = (ctx, { check }) => (check ? rehearsal(ctx.S) : ctx.S);

export function ansible(ctx, args) {
  return guarded(ctx, () => {
    const opts = options(args, { ...VALUED, '-m': 'module', '--module-name': 'module', '-a': 'args', '--args': 'args' }, [...KNOWN, '-o', '--one-line']);
    if (opts.words.length !== 1) {
      ctx.err('usage: ansible SKUPINA -i inventory.ini -m MODUL [-a "parametry"] [-b] [--check]\n');
      return 2;
    }
    const inventory = openInventory(ctx, opts.inventory);
    const allowed = opts.limit === undefined ? null : pick(inventory, opts.limit);
    const names = pick(inventory, opts.words[0]).filter((name) => !allowed || allowed.includes(name));
    if (!names.length) {
      ctx.err(`[WARNING]: Could not match supplied host pattern, ignoring: ${opts.words[0]}\n`);
      return 0;
    }
    const name = moduleName(opts.module ?? 'command');
    if (!Object.hasOwn(MODULES, name)) throw new AnsibleError(`The module ${name} was not found in configured module paths`);
    const given = moduleArgs(name, opts.args);
    const S = target(ctx, opts);
    const reached = [];
    let code = 0;
    for (const alias of names) {
      const vars = inventory.hosts.get(alias);
      const { host, error } = connect(S, alias, vars, opts.login, isRelaxed(ctx));
      if (host) ctx.budget.reached.push(host.name);
      const task = host && { S, host, user: opts.become || yes(vars.ansible_become) ? vars.ansible_become_user ?? 'root' : host.user, folder: ctx.cwd, render: renderer(vars, alias), check: opts.check, budget: ctx.budget, muted: ctx.muted };
      const result = host ? callModule(name, task, given) : null;
      if (!result) {
        ctx.err(`${alias} | UNREACHABLE! => ${error}\n`);
        code = 4;
      } else if (result.failed) {
        ctx.err(`${alias} | FAILED! => ${result.failed}\n`);
        code ||= 2;
      } else {
        reached.push(host.name);
        if (result.pong) ctx.out(`${alias} | SUCCESS => {"changed": false, "ping": "pong"}\n`);
        else if (result.skipped) ctx.out(`${alias} | SKIPPED\n`);
        else ctx.out(`${alias} | ${result.changed ? 'CHANGED' : 'SUCCESS'}${result.out !== undefined ? ` | rc=0 >>\n${result.out}` : '\n'}`);
      }
    }
    if (name === 'ping') ctx.S.facts.ansiblePing = reached;
    return code;
  });
}

export function ansiblePlaybook(ctx, args) {
  return guarded(ctx, () => {
    const opts = options(args, VALUED, [...KNOWN, '--syntax-check']);
    if (opts.words.length !== 1) {
      ctx.err('usage: ansible-playbook -i inventory.ini site.yml [--check] [--syntax-check] [--limit SERVER] (vždycky jeden playbook)\n');
      return 2;
    }
    const [file] = opts.words;
    const path = ctx.path(file);
    if (ctx.fs[path]?.t !== 'f') throw new AnsibleError(`the playbook: ${file} could not be found`);
    const plays = readPlaybook(ctx.read(file));
    if (opts.flags.has('--syntax-check')) {
      ctx.out(`\nplaybook: ${file}\n`);
      return 0;
    }
    const inventory = openInventory(ctx, opts.inventory);
    const before = opts.check ? '' : shapeOf(ctx.S);
    const stats = [...playRun(target(ctx, opts), plays, inventory, {
      out: (text) => ctx.out(text), folder: vfs.parent(path), limit: opts.limit === undefined ? null : pick(inventory, opts.limit),
      check: opts.check, become: opts.become, login: opts.login, relaxed: isRelaxed(ctx), budget: ctx.budget,
    }).values()];
    const bad = stats.some((s) => s.failed || s.unreachable);
    if (!opts.check) {
      const { facts } = ctx.S;
      facts.playbook = {
        path, cwd: ctx.cwd, cmd: ['ansible-playbook', ...args], ok: !bad, repeated: Boolean(facts.ran?.includes(path)),
        hosts: stats.filter((s) => s.host && !s.failed && !s.unreachable).map((s) => s.host), changed: stats.reduce((sum, s) => sum + s.changed, 0), touched: before !== shapeOf(ctx.S),
      };
      if (!bad) facts.ran = [...new Set([...(facts.ran ?? []), path])];
    }
    return bad ? (stats.some((s) => s.unreachable) ? 4 : 2) : 0;
  });
}
