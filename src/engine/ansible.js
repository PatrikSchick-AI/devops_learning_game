// Ansible: inventář v INI, příkaz `ansible` a playbooky. YAML čte skutečný parser js-yaml.
import yaml from '../../vendor/js-yaml.mjs';
import * as vfs from './fs.js';
import { makeContext, runText } from './shell.js';
import { hostByAddress, rehearsal } from './world.js';
import { sshConfig } from './net.js';
import { changes, cloneRepo, pullRepo } from './git.js';
import { systemctl } from './services.js';

class AnsibleError extends Error {}

const TASK_WORDS = new Set(['name', 'become', 'become_user', 'notify', 'register', 'tags', 'ignore_errors', 'changed_when', 'vars', 'args', 'delegate_to', 'run_once', 'no_log', 'listen']);
const UNSUPPORTED = { when: 'when', loop: 'loop', with_items: 'with_items', block: 'block', import_tasks: 'import_tasks', include_tasks: 'include_tasks', until: 'until' };
const PLAY_WORDS = new Set(['name', 'hosts', 'become', 'vars', 'tasks', 'handlers', 'serial', 'gather_facts', 'remote_user', 'pre_tasks', 'post_tasks', 'any_errors_fatal', 'strategy', 'max_fail_percentage']);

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
      const [name, ...vars] = line.split(/\s+/);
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
    const test = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    const found = inventory.groups.has(name) ? [...inventory.groups.get(name)] : [...inventory.hosts.keys()].filter((h) => test.test(h));
    for (const host of found) if (drop) picked.delete(host); else picked.add(host);
  }
  return [...picked];
}

function connect(S, name, vars) {
  const config = sshConfig(S, name);
  const address = vars.ansible_host ?? config.hostname ?? name;
  const user = vars.ansible_user ?? config.user ?? 'dev';
  const host = /^\d+\.\d+\.\d+\.\d+$/.test(address) ? hostByAddress(S, address) : null;
  const fail = (msg) => ({ error: `Failed to connect to the host via ssh: ${msg}` });
  if (!host) return fail(`ssh: Could not resolve hostname ${address}: Name or service not known`);
  if (!host.up || address === host.priv) return fail(`ssh: connect to host ${address} port 22: Connection timed out`);
  if (!host.known) return fail('Host key verification failed.');
  if (user !== 'deploy') return fail(`${user}@${address}: Permission denied (publickey).`);
  return { host };
}

// ---------------------------------------------------------------- moduly

const yes = (value) => value === true || ['yes', 'true', 'on', '1'].includes(String(value).toLowerCase());
const fileMode = (value) => (value === undefined ? undefined : vfs.chmodMode(0, String(value).padStart(4, '0')) ?? undefined);

function runContext(S, host, user) {
  const made = { out: '', err: '' };
  const ctx = makeContext(S, { host: host.name, user, emit: (kind, text) => { made[kind] += text; } });
  return { ctx, made };
}

function putFile({ host, user }, path, content, args) {
  const node = host.fs[path];
  const mode = fileMode(args.mode);
  const owner = args.owner ?? (node ? node.o : user);
  const same = node && node.t === 'f' && node.c === content && (mode === undefined || node.m === mode) && node.o === owner;
  if (same) return { changed: false };
  const folder = host.fs[vfs.parent(path)];
  if (!folder) return { failed: `Destination directory ${vfs.parent(path)} does not exist` };
  if (!vfs.can(folder, user, 2) && !(node && vfs.can(node, user, 2))) return { failed: `Destination ${vfs.parent(path)} not writable (chybí become: true?)` };
  if (owner !== user && user !== 'root') return { failed: 'chown failed: Operation not permitted' };
  host.fs[path] = { ...vfs.file(content, owner, mode ?? node?.m ?? 0o644) };
  return { changed: true };
}

const copyLike = (folder) => (task, args) => {
  if (!args.dest) return { failed: 'missing required arguments: dest' };
  let content = args.content;
  if (content !== undefined && typeof content !== 'string') content = JSON.stringify(content);
  let name = '';
  if (content === undefined) {
    if (!args.src) return { failed: 'src (or content) is required' };
    const here = task.S.hosts.notebook.fs;
    const source = [`${task.folder}/${folder}/${args.src}`, `${task.folder}/${args.src}`, vfs.resolve(task.folder, args.src, '/home/dev')].find((p) => here[p]?.t === 'f');
    if (!source) return { failed: `Could not find or access '${args.src}' on the Ansible Controller.` };
    content = here[source].c;
    name = vfs.base(source);
    if (folder === 'templates') content = task.render(content);
  }
  let dest = vfs.resolve('/home/deploy', args.dest, '/home/deploy');
  if (args.dest.endsWith('/') || task.host.fs[dest]?.t === 'd') dest = `${dest}/${name}`;
  return putFile(task, dest, content, args);
};

function service(task, args) {
  if (!args.name) return { failed: 'missing required arguments: name' };
  const { ctx, made } = runContext(task.S, task.host, task.user);
  const name = /\.\w+$/.test(args.name) ? args.name : `${args.name}.service`;
  let changed = false;
  const call = (...words) => systemctl(ctx, words) === 0;
  const unit = () => (name === 'nginx.service' ? task.host.nginx : task.host.units[name]);
  if (yes(args.daemon_reload ?? false) && !call('daemon-reload')) return { failed: made.err.trim() };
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

const command = (shell) => (task, args) => {
  const text = String(args.cmd ?? args._raw ?? '');
  if (!text) return { failed: 'no command given' };
  if (!shell && /[|&;<>]/.test(text)) return { failed: `modul command nejde přes shell, takže roury a && nezná. Použij modul shell: ${text}` };
  if (task.check) return { skipped: true };
  if (args.creates && task.host.fs[vfs.resolve('/home/deploy', args.creates, '/home/deploy')]) return { changed: false };
  const { ctx, made } = runContext(task.S, task.host, task.user);
  if (args.chdir) ctx.cwd = ctx.path(args.chdir);
  const code = runText(ctx, text);
  if (code) return { failed: `non-zero return code (${code}): ${(made.err || made.out).trim()}` };
  return { changed: true, out: made.out };
};

const MODULES = {
  ping: () => ({ changed: false, pong: true }),
  setup: () => ({ changed: false }),
  git(task, args) {
    if (!args.repo || !args.dest) return { failed: 'missing required arguments: repo, dest' };
    if (args.version !== undefined && !['main', 'HEAD', 'origin/main'].includes(String(args.version))) return { failed: `Failed to checkout ${args.version}: hra má jen větev main` };
    const { S, host } = task;
    const dest = vfs.resolve('/home/deploy', args.dest, '/home/deploy');
    const { ctx, made } = runContext(S, host, task.user);
    if (host.git[dest] && host.fs[dest]?.o !== task.user) {
      return { failed: `fatal: detected dubious ownership in repository at '${dest}' (složka patří uživateli ${host.fs[dest]?.o}, úloze dej become: ${host.fs[dest]?.o === 'root'})` };
    }
    if (!host.git[dest]) {
      if (host.fs[dest] && vfs.children(host.fs, dest).length) return { failed: `${dest} already exists and is not a git repository` };
      if (runText(ctx, `git clone ${args.repo} ${dest}`)) return { failed: made.err.trim() };
      return { changed: true };
    }
    if (changes(S, host, dest).modified.length && !yes(args.force ?? false)) return { failed: `Local modifications exist in the destination: ${dest} (force=no).` };
    if (yes(args.force ?? false)) for (const name of changes(S, host, dest).modified) runText(Object.assign(ctx, { cwd: dest }), `git restore ${name}`);
    const pulled = pullRepo(S, host, dest, task.user);
    return pulled.ok ? { changed: pulled.changed } : { failed: pulled.text.trim() };
  },
  copy: copyLike('files'),
  template: copyLike('templates'),
  file(task, args) {
    const target = args.path ?? args.dest ?? args.name;
    if (!target) return { failed: 'missing required arguments: path' };
    const { host, user } = task;
    const path = vfs.resolve('/home/deploy', target, '/home/deploy');
    const node = host.fs[path];
    const state = args.state ?? 'file';
    const mode = fileMode(args.mode);
    let changed = false;
    try {
      if (state === 'absent') {
        if (!node) return { changed: false };
        vfs.remove(host.fs, path, user);
        return { changed: true };
      }
      if (state === 'directory' && !node) {
        vfs.mkdir(host.fs, path, user, true);
        changed = true;
      } else if (state === 'touch' && !node) {
        vfs.write(host.fs, path, '', user);
        changed = true;
      } else if (!node) return { failed: `file (${path}) is absent, cannot continue` };
    } catch (error) {
      if (error instanceof vfs.FsError) return { failed: `${error.message}: ${path} (chybí become: true?)` };
      throw error;
    }
    if (mode !== undefined && host.fs[path].m !== mode) {
      if (user !== 'root' && host.fs[path].o !== user) return { failed: `chmod failed: ${path}: Operation not permitted` };
      host.fs[path].m = mode;
      changed = true;
    }
    return { changed };
  },
  systemd: service, systemd_service: service, service,
  command: command(false), shell: command(true),
  apt: (task, args) => (task.user !== 'root' ? { failed: 'Could not get lock /var/lib/dpkg/lock-frontend (chybí become: true?)' } : args.name || args.update_cache ? { changed: false } : { failed: 'missing required arguments: name' }),
  debug: (task, args) => ({ changed: false, out: `${args.msg ?? 'Hello world!'}\n`, show: true }),
};
MODULES.package = MODULES.apt;

const moduleName = (key) => key.replace(/^ansible\.(builtin|legacy)\./, '');

function moduleArgs(name, value) {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  const text = String(value);
  if (['command', 'shell'].includes(name)) return { _raw: text };
  const args = {};
  for (const match of text.matchAll(/(\w+)=("[^"]*"|'[^']*'|\S+)/g)) args[match[1]] = match[2].replace(/^["']|["']$/g, '');
  return args;
}

// ---------------------------------------------------------------- playbook

function checkTask(task, where) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) throw new AnsibleError(`${where}: úloha má být seznam klíčů, třeba "- name: …"`);
  for (const key of Object.keys(task)) if (Object.hasOwn(UNSUPPORTED, key)) throw new AnsibleError(`simulátor neumí "${key}", v téhle misi není potřeba`);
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
    plays = yaml.load(text);
  } catch (error) {
    const at = error.mark ? ` (řádek ${error.mark.line + 1}, sloupec ${error.mark.column + 1})` : '';
    throw new AnsibleError(`YAML nejde přečíst: ${error.reason ?? error.message}${at}`);
  }
  if (!Array.isArray(plays)) throw new AnsibleError('A playbook must be a list of plays, got a ' + (plays === null || plays === undefined ? 'null' : typeof plays) + ' instead (první řádek má začínat "- ")');
  for (const play of plays) {
    if (!play || typeof play !== 'object') throw new AnsibleError('Každý play má mít aspoň hosts a tasks');
    if (!play.hosts) throw new AnsibleError("the field 'hosts' is required but was not set");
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
      return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
        if (!Object.hasOwn(all, key)) throw new AnsibleError(`'${key}' is undefined`);
        return String(all[key]);
      });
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

function playRun(S, plays, inventory, { out, folder, limit, check, become }) {
  const stats = new Map();
  const stat = (name) => {
    if (!stats.has(name)) stats.set(name, { ok: 0, changed: 0, unreachable: 0, failed: 0, skipped: 0 });
    return stats.get(name);
  };
  for (const play of plays) {
    const picked = pick(inventory, play.hosts).filter((h) => !limit || limit.includes(h));
    out(`\n${title(`PLAY [${play.name ?? play.hosts}]`)}`);
    if (!picked.length) {
      out('skipping: no hosts matched\n');
      continue;
    }
    const size = typeof play.serial === 'number' && play.serial > 0 ? play.serial : /^\d+%$/.test(play.serial ?? '') ? Math.max(1, Math.floor((picked.length * parseInt(play.serial, 10)) / 100)) : picked.length;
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
          const vars = inventory.hosts.get(target);
          const link = connect(S, target, vars);
          if (link.error) {
            drop(target, 'unreachable', link.error);
            continue;
          }
          const render = renderer({ ...play.vars, ...vars, ...task.vars }, target);
          let result;
          try {
            const args = render({ ...moduleArgs(name, task[key]), ...(task.args ?? {}) });
            result = MODULES[name]({ S, host: link.host, user: yes(task.become ?? play.become ?? become ?? false) ? 'root' : 'deploy', folder, render, check }, args);
          } catch (error) {
            if (!(error instanceof AnsibleError)) throw error;
            result = { failed: error.message };
          }
          if (result.failed && !yes(task.ignore_errors ?? false)) drop(target, 'failed', result.failed);
          else if (result.skipped) {
            stat(target).skipped += 1;
            out(`skipping: [${target}]\n`);
          } else {
            const changed = result.changed && !(task.changed_when === false);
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
          if (!(play.handlers ?? []).some((h) => h.name === wanted || h.listen === wanted)) throw new AnsibleError(`The requested handler '${wanted}' was not found in either the main handlers list nor in the listening handlers list`);
        }
      }
      for (const handler of play.handlers ?? []) {
        const hosts = new Set([...(notified.get(handler.name) ?? []), ...(notified.get(handler.listen) ?? [])]);
        if (!hosts.size) continue;
        out(`\n${title(`RUNNING HANDLER [${handler.name}]`)}`);
        runTask(handler, hosts);
      }
    }
  }
  out(`\n${title('PLAY RECAP')}`);
  for (const [name, s] of stats) out(`${name.padEnd(12)}: ok=${s.ok}    changed=${s.changed}    unreachable=${s.unreachable}    failed=${s.failed}    skipped=${s.skipped}\n`);
  return stats;
}

// ---------------------------------------------------------------- příkazy

function options(args, valued) {
  const found = { words: [], flags: new Set() };
  for (let i = 0; i < args.length; i += 1) {
    const equal = /^(--[\w-]+)=(.*)$/.exec(args[i]);
    const key = equal ? equal[1] : args[i];
    const name = valued[key];
    if (name) found[name] = equal ? equal[2] : args[(i += 1)];
    else if (key.startsWith('-')) found.flags.add(key);
    else found.words.push(args[i]);
  }
  return found;
}

function openInventory(ctx, path) {
  const config = ctx.fs[ctx.path('ansible.cfg')]?.c ?? '';
  const wanted = path ?? /^\s*inventory\s*=\s*(\S+)/m.exec(config)?.[1];
  if (!wanted) throw new AnsibleError('Nevím, na kterých serverech pracovat. Přidej -i inventory.ini');
  if (wanted.endsWith(',')) return parseInventory(wanted.split(',').filter(Boolean).join('\n'));
  const node = ctx.fs[ctx.path(wanted)];
  if (node?.t !== 'f') throw new AnsibleError(`Unable to parse ${ctx.path(wanted)} as an inventory source`);
  return parseInventory(node.c);
}

function guarded(ctx, work) {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof AnsibleError)) throw error;
    ctx.err(`[ERROR]: ${error.message}\n`);
    return 4;
  }
}

export function ansible(ctx, args) {
  return guarded(ctx, () => {
    const opts = options(args, { '-i': 'inventory', '--inventory': 'inventory', '-m': 'module', '--module-name': 'module', '-a': 'args', '--args': 'args', '-u': 'user' });
    if (!opts.words[0]) {
      ctx.err('usage: ansible SKUPINA -i inventory.ini -m MODUL [-a "parametry"] [-b]\n');
      return 2;
    }
    const inventory = openInventory(ctx, opts.inventory);
    const hosts = pick(inventory, opts.words[0]);
    if (!hosts.length) {
      ctx.err(`[WARNING]: Could not match supplied host pattern, ignoring: ${opts.words[0]}\n`);
      return 0;
    }
    const name = moduleName(opts.module ?? 'command');
    if (!Object.hasOwn(MODULES, name)) throw new AnsibleError(`The module ${name} was not found in configured module paths`);
    let code = 0;
    let good = 0;
    for (const target of hosts) {
      const vars = inventory.hosts.get(target);
      const link = connect(ctx.S, target, vars);
      const result = link.error ? null : MODULES[name]({ S: ctx.S, host: link.host, user: opts.flags.has('-b') || opts.flags.has('--become') ? 'root' : 'deploy', folder: ctx.cwd, render: renderer(vars, target) }, moduleArgs(name, opts.args));
      if (!result) {
        ctx.err(`${target} | UNREACHABLE! => ${link.error}\n`);
        code = 4;
      } else if (result.failed) {
        ctx.err(`${target} | FAILED! => ${result.failed}\n`);
        code ||= 2;
      } else {
        good += 1;
        if (result.pong) ctx.out(`${target} | SUCCESS => {"changed": false, "ping": "pong"}\n`);
        else ctx.out(`${target} | ${result.changed ? 'CHANGED' : 'SUCCESS'}${result.out !== undefined ? ` | rc=0 >>\n${result.out}` : '\n'}`);
      }
    }
    if (name === 'ping') ctx.S.facts.ansiblePing = Math.max(ctx.S.facts.ansiblePing ?? 0, good);
    return code;
  });
}

export function ansiblePlaybook(ctx, args) {
  return guarded(ctx, () => {
    const opts = options(args, { '-i': 'inventory', '--inventory': 'inventory', '-l': 'limit', '--limit': 'limit', '-u': 'user', '-f': 'forks', '--forks': 'forks' });
    const file = opts.words[0];
    if (!file) {
      ctx.err('usage: ansible-playbook -i inventory.ini site.yml [--check] [--syntax-check] [--limit SERVER]\n');
      return 2;
    }
    const path = ctx.path(file);
    if (ctx.fs[path]?.t !== 'f') throw new AnsibleError(`the playbook: ${file} could not be found`);
    const plays = readPlaybook(ctx.fs[path].c);
    if (opts.flags.has('--syntax-check')) {
      ctx.out(`\nplaybook: ${file}\n`);
      return 0;
    }
    const inventory = openInventory(ctx, opts.inventory);
    const check = opts.flags.has('--check') || opts.flags.has('-C');
    // --check proběhne nad kopií světa, takže se na serverech opravdu nic nezmění.
    const S = check ? rehearsal(ctx.S) : ctx.S;
    const stats = playRun(S, plays, inventory, {
      out: (text) => ctx.out(text), folder: vfs.parent(path), check,
      limit: opts.limit ? pick(inventory, opts.limit) : null, become: opts.flags.has('-b') || opts.flags.has('--become'),
    });
    const totals = [...stats.values()];
    const bad = totals.some((s) => s.failed || s.unreachable);
    if (!check) {
      ctx.S.facts.playbook = { file, ok: !bad, cwd: ctx.cwd, cmd: ['ansible-playbook', ...args], hosts: [...stats].filter(([, s]) => s.ok && !s.failed && !s.unreachable).map(([name]) => name), changed: totals.reduce((sum, s) => sum + s.changed, 0) };
    }
    return bad ? (totals.some((s) => s.unreachable) ? 4 : 2) : 0;
  });
}
