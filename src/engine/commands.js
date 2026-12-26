// Příkazy terminálu. Každý má krátkou českou nápovědu a funkci, která vrací návratový kód.
import * as vfs from './fs.js';
import { derive, execute, executeFile, remember, runScript, Exit } from './shell.js';
import { GB, ZONE, appOf, diskPercent, diskUsed, stamp, traffic } from './world.js';
import { journalctl, logrotate, nginxCommand, stopProcess, systemctl } from './services.js';
import { curl, dig, ip, leave, ping, publishZone, scp, ss, ssh } from './net.js';
import { git } from './git.js';
import { ansible, ansiblePlaybook } from './ansible.js';

export const LATER = {
  docker: 'Kontejnery', podman: 'Kontejnery', 'docker-compose': 'Kontejnery', kubectl: 'Orchestrace', helm: 'Orchestrace', k9s: 'Orchestrace',
  terraform: 'Cloud', aws: 'Cloud', gcloud: 'Cloud', az: 'Cloud', promtool: 'Pozorovatelnost', gh: 'Vydávání',
};

/** Věci, po kterých hráč rozumně sáhne, ale simulátor je nemá. Řekne proč a co místo nich. */
export const INSTEAD = {
  screen: 'udrží program po odpojení, ale po pádu ani po restartu serveru ho nikdo nespustí. V simulátoru není, trvalé řešení je služba systemd.',
  tmux: 'udrží program po odpojení, ale po pádu ani po restartu serveru ho nikdo nespustí. V simulátoru není, trvalé řešení je služba systemd.',
  crontab: 'umí spustit příkaz v určitý čas nebo po startu, spadlý program ale nehlídá. V simulátoru není, použij službu systemd.',
  jobs: 'programy na pozadí tu ukáže ps aux, ukončí je kill.',
  who: 'na serveru jsi jen ty.', last: 'na serveru jsi jen ty.', w: 'na serveru jsi jen ty.',
};

const servers = (host) => host !== 'notebook';
const laptop = (host) => host === 'notebook';

/** Chyba souborového systému se vypíše tak, jak ji píše skutečný nástroj. */
function guard(ctx, name, target, work) {
  try {
    return work() ?? 0;
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    ctx.err(`${name}: ${target}: ${error.message}\n`);
    return 1;
  }
}

function split(args, valued = '') {
  const flags = new Set();
  const values = {};
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') {
      words.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) flags.add(arg);
    else if (arg.startsWith('-') && arg.length > 1 && !/^-\d+$/.test(arg)) {
      for (let j = 1; j < arg.length; j += 1) {
        flags.add(arg[j]);
        if (valued.includes(arg[j])) {
          values[arg[j]] = arg.slice(j + 1) || args[(i += 1)];
          break;
        }
      }
    } else if (/^-\d+$/.test(arg)) values.n = arg.slice(1);
    else words.push(arg);
  }
  return { flags, values, words };
}

/** Texty ze souborů, nebo ze vstupu roury. */
function inputs(ctx, name, files) {
  if (!files.length) return { list: [{ name: '', text: ctx.stdin ?? '' }], code: 0 };
  let code = 0;
  const list = [];
  for (const file of files) {
    const failed = guard(ctx, name, file, () => {
      list.push({ name: file, text: vfs.read(ctx.fs, ctx.path(file), ctx.user) });
    });
    code ||= failed;
  }
  return { list, code };
}
const linesOf = (text) => text.replace(/\n$/, '').split('\n').filter((line, i, all) => all.length > 1 || line !== '');

function bigLog(ctx, node) {
  if (node?.size > GB) ctx.S.facts.seenLog = true;
}
function sawDown(ctx) {
  if (ctx.H.role === 'app' && !appOf(ctx.H)) ctx.S.facts.seenDown = true;
}
const loadOf = (ctx) => traffic(ctx.S).load[ctx.host] ?? 0;
function sawLoad(ctx) {
  if (loadOf(ctx) > 1) ctx.S.facts.seenLoad = true;
}

function list(ctx, args) {
  const { flags, words } = split(args);
  const targets = words.length ? words : ['.'];
  let code = 0;
  for (const target of targets) {
    const path = ctx.path(target);
    const node = ctx.fs[path];
    if (!node) {
      ctx.err(`ls: cannot access '${target}': No such file or directory\n`);
      code = 2;
      continue;
    }
    if (node.t === 'd' && !vfs.can(node, ctx.user, 4)) {
      ctx.err(`ls: cannot open directory '${target}': Permission denied\n`);
      code = 2;
      continue;
    }
    if (targets.length > 1 && node.t === 'd') ctx.out(`${target}:\n`);
    let names = node.t === 'd' && !flags.has('d') ? vfs.children(ctx.fs, path) : [target];
    if (!flags.has('a') && !flags.has('A') && node.t === 'd') names = names.filter((n) => !n.startsWith('.'));
    const row = (name) => {
      const item = node.t === 'd' && !flags.has('d') ? ctx.fs[path === '/' ? `/${name}` : `${path}/${name}`] : node;
      bigLog(ctx, item);
      const size = vfs.sizeOf(item);
      return `${vfs.modeText(item)} 1 ${item.o.padEnd(6)} ${String(flags.has('h') ? vfs.human(size) : size).padStart(flags.has('h') ? 5 : 11)} ${stamp(ctx.S.clock).slice(0, 12)} ${name}${item.t === 'd' ? '/' : ''}\n`;
    };
    if (flags.has('l')) ctx.out(names.map(row).join(''));
    else if (names.length) {
      const shown = names.map((name) => name + (node.t === 'd' && ctx.fs[path === '/' ? `/${name}` : `${path}/${name}`]?.t === 'd' ? '/' : ''));
      ctx.out(ctx.tty && !flags.has('1') ? `${shown.join('  ')}\n` : names.map((n) => `${n}\n`).join(''));
    }
  }
  return code;
}

function changeFolder(ctx, args) {
  const target = args[0] === '-' ? ctx.env.OLDPWD ?? ctx.cwd : args[0] ?? '~';
  const path = ctx.path(target);
  const node = ctx.fs[path];
  if (!node || node.t !== 'd') {
    ctx.err(`${ctx.name}: cd: ${target}: ${node ? 'Not a directory' : 'No such file or directory'}\n`);
    return 1;
  }
  if (!vfs.can(node, ctx.user, 1)) {
    ctx.err(`${ctx.name}: cd: ${target}: Permission denied\n`);
    return 1;
  }
  ctx.env.OLDPWD = ctx.cwd;
  ctx.cwd = path;
  return 0;
}

function removeFiles(ctx, args) {
  const { flags, words } = split(args);
  let code = 0;
  for (const word of words) {
    const path = ctx.path(word);
    const node = ctx.fs[path];
    if (path === '/' || vfs.parent(path) === '/') {
      ctx.err(`rm: ${word}: simulátor ti tohle dovolit nemůže. Skutečný server by dovolil.\n`);
      code = 1;
      continue;
    }
    if (!node && flags.has('f')) continue;
    if (node?.t === 'd' && !flags.has('r') && !flags.has('R')) {
      ctx.err(`rm: cannot remove '${word}': Is a directory\n`);
      code = 1;
      continue;
    }
    const held = vfs.subtree(ctx.fs, path).filter((p) => ctx.H.procs.some((proc) => proc.log === p));
    const size = held.reduce((sum, p) => sum + (ctx.fs[p].size ?? 0), 0);
    const failed = guard(ctx, 'rm', `cannot remove '${word}'`, () => {
      vfs.remove(ctx.fs, path, ctx.user);
      for (const repo of Object.keys(ctx.H.git)) if (repo === path || repo.startsWith(`${path}/`) || path === `${repo}/.git`) delete ctx.H.git[repo];
    });
    // Smazaný log, který má hra otevřený, zabírá místo dál, dokud ho proces nezavře.
    if (!failed && size) ctx.H.leaked = (ctx.H.leaked ?? 0) + size;
    code ||= failed;
  }
  return code;
}

function copyMove(name) {
  return (ctx, args) => {
    const { flags, words } = split(args);
    if (words.length < 2) {
      ctx.err(`${name}: missing destination file operand\n`);
      return 1;
    }
    const target = words.pop();
    let code = 0;
    for (const word of words) {
      code ||= guard(ctx, name, `'${word}' → '${target}'`, () => {
        const from = ctx.path(word);
        let to = ctx.path(target);
        if (ctx.fs[to]?.t === 'd') to = `${to === '/' ? '' : to}/${vfs.base(from)}`;
        if (!ctx.fs[from]) throw new vfs.FsError('No such file or directory');
        if (name === 'mv') {
          vfs.move(ctx.fs, from, to, ctx.user);
          if (ctx.H.git[from]) {
            ctx.H.git[to] = ctx.H.git[from];
            delete ctx.H.git[from];
          }
        } else {
          if (ctx.fs[from].t === 'd' && !flags.has('r') && !flags.has('R') && !flags.has('a')) throw new vfs.FsError('-r not specified; omitting directory');
          vfs.copy(ctx.fs, from, to, ctx.user);
          if (ctx.H.git[from]) ctx.H.git[to] = structuredClone(ctx.H.git[from]);
        }
        remember(ctx, to);
        changed(ctx, to);
      });
    }
    return code;
  };
}

/** Zónový soubor DNS se po uložení rovnou zveřejní. */
export function changed(ctx, path) {
  if (ctx.host === 'notebook' && path === ZONE) ctx.out(`${publishZone(ctx.S)}\n`);
}

function editor(ctx, args) {
  const file = args.find((a) => !a.startsWith('-') && !a.startsWith('+'));
  if (!file) {
    ctx.err('nano: napiš, který soubor chceš otevřít\n');
    return 1;
  }
  if (!ctx.tty || ctx.scripted) {
    ctx.err('nano: editor jde otevřít jen přímo z terminálu\n');
    return 1;
  }
  const path = ctx.path(file);
  const node = ctx.fs[path];
  if (node?.t === 'd') {
    ctx.err(`nano: ${file} is a directory\n`);
    return 1;
  }
  if (node?.bin) {
    ctx.err(`nano: ${file} je binární soubor\n`);
    return 1;
  }
  if (node && !vfs.can(node, ctx.user, 4)) {
    ctx.err(`nano: ${file}: Permission denied\n`);
    return 1;
  }
  ctx.mode = { type: 'editor', host: ctx.host, path, user: ctx.user, content: node?.c ?? '', isNew: !node, readonly: Boolean(node) && !vfs.can(node, ctx.user, 2) };
  return 0;
}

function sudo(ctx, args) {
  let user = 'root';
  const words = [...args];
  while (words[0]?.startsWith('-')) {
    const flag = words.shift();
    if (flag === '-u') user = words.shift();
    else if (['-i', '-s'].includes(flag)) {
      ctx.err('simulátor: root shell nech být, napiš sudo jen před příkaz, který ho potřebuje\n');
      return 1;
    }
  }
  if (!words.length) {
    ctx.err('usage: sudo příkaz\n');
    return 1;
  }
  if (!['root', ctx.H.user].includes(user)) {
    ctx.err(`sudo: unknown user ${user}\n`);
    return 1;
  }
  if (['cd', 'export', 'exit'].includes(words[0])) {
    ctx.err(`sudo: ${words[0]}: command not found (je to vestavěný příkaz shellu)\n`);
    return 1;
  }
  const inner = derive(ctx, { user, mode: null });
  const code = execute(inner, words, ctx.background);
  if (inner.mode) ctx.mode = inner.mode;
  return code;
}

function killer(ctx, targets, signal) {
  let code = 0;
  for (const proc of targets) {
    if (ctx.user !== 'root' && proc.user !== ctx.user) {
      ctx.err(`bash: kill: (${proc.pid}) - Operation not permitted\n`);
      code = 1;
    } else stopProcess(ctx.S, ctx.H, proc, signal);
  }
  return code;
}
const signalOf = (args) => {
  const flag = args.find((a) => /^-(\d+|[A-Z]+|s)$/.test(a))?.slice(1);
  if (['9', 'KILL', 'SIGKILL'].includes(flag)) return 'SIGKILL';
  return ['1', 'HUP', 'SIGHUP'].includes(flag) ? 'SIGHUP' : 'SIGTERM';
};

function processes(ctx) {
  const { H: host } = ctx;
  const cpu = Math.min(99.9, loadOf(ctx) * 95).toFixed(1);
  const rows = [['root', 1, '0.0', '/sbin/init']];
  if (host.role) rows.push(['root', 811, '0.0', 'sshd: /usr/sbin/sshd -D']);
  if (host.nginx?.active) rows.push(['root', 902, '0.3', 'nginx: master process /usr/sbin/nginx']);
  for (const p of host.procs) rows.push([p.user, p.pid, cpu, p.cmd]);
  rows.push([ctx.user, host.nextPid + 1, '0.0', '-bash']);
  return rows;
}

function test(ctx, args, name) {
  const words = [...args];
  if (name === '[' && words.pop() !== ']') {
    ctx.err("bash: [: missing `]'\n");
    return 2;
  }
  if (words[0] === '!') return test(ctx, words.slice(1), 'test') ? 0 : 1;
  const yes = (value) => (value ? 0 : 1);
  if (words.length <= 1) return yes(words[0]);
  if (words.length === 2) {
    const node = ctx.fs[ctx.path(words[1])];
    const checks = { '-e': node, '-f': node?.t === 'f', '-d': node?.t === 'd', '-x': node && vfs.can(node, ctx.user, 1), '-s': node && vfs.sizeOf(node) > 0, '-z': !words[1], '-n': words[1], '-r': node, '-w': node && vfs.can(node, ctx.user, 2) };
    if (words[0] in checks) return yes(checks[words[0]]);
  }
  if (words.length === 3) {
    const [a, op, b] = words;
    const numbers = { '-eq': (x, y) => x === y, '-ne': (x, y) => x !== y, '-gt': (x, y) => x > y, '-ge': (x, y) => x >= y, '-lt': (x, y) => x < y, '-le': (x, y) => x <= y };
    if (op === '=' || op === '==') return yes(a === b);
    if (op === '!=') return yes(a !== b);
    if (Object.hasOwn(numbers, op)) return yes(numbers[op](Number(a), Number(b)));
  }
  ctx.err('bash: test: tomuhle výrazu simulátor nerozumí\n');
  return 2;
}

function sed(ctx, args) {
  const inPlace = args.some((a) => a.startsWith('-i'));
  const words = args.filter((a) => !/^-(i.*|e|E|r)$/.test(a));
  const match = /^s([/|#,])(.*?)\1(.*?)\1(g?)$/.exec(words[0] ?? '');
  if (!match) {
    ctx.err("sed: simulátor umí jen nahrazení: sed -i 's/staré/nové/' soubor\n");
    return 1;
  }
  let pattern;
  try {
    pattern = new RegExp(match[2], match[4]);
  } catch {
    ctx.err('sed: -e expression #1: Invalid regular expression\n');
    return 1;
  }
  const change = (text) => text.split('\n').map((line) => line.replace(pattern, match[3].replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1'))).join('\n');
  if (!inPlace) {
    const read = inputs(ctx, 'sed', words.slice(1));
    for (const { text } of read.list) ctx.out(change(text));
    return read.code;
  }
  return words.slice(1).reduce((code, file) => guard(ctx, 'sed', file, () => {
    const path = ctx.path(file);
    vfs.write(ctx.fs, path, change(vfs.read(ctx.fs, path, ctx.user)), ctx.user);
    remember(ctx, path);
    changed(ctx, path);
  }) || code, 0);
}

function help(ctx, args) {
  if (args[0] && Object.hasOwn(COMMANDS, args[0])) {
    ctx.out(`${args[0]} – ${COMMANDS[args[0]].help}\n`);
    return 0;
  }
  if (args[0]) {
    ctx.err(`K příkazu ${args[0]} tu nápověda není.\n`);
    return 1;
  }
  const names = Object.keys(COMMANDS).filter((n) => COMMANDS[n].help && (!COMMANDS[n].on || COMMANDS[n].on(ctx.host)));
  ctx.out(`Tady na ${ctx.host} máš tyhle příkazy (podrobnosti: help příkaz):\n${names.sort().map((n) => `  ${n.padEnd(17)}${COMMANDS[n].help}\n`).join('')}`);
  return 0;
}

const slice = (name) => (ctx, args) => {
  const { flags, values, words } = split(args, 'nc');
  const count = Math.abs(Number(values.n ?? 10)) || 0;
  const read = inputs(ctx, name, words);
  for (const { name: file, text } of read.list) {
    if (read.list.length > 1) ctx.out(`==> ${file} <==\n`);
    const lines = linesOf(text);
    const part = name === 'head' ? lines.slice(0, count) : count ? lines.slice(-count) : [];
    if (part.length) ctx.out(`${part.join('\n')}\n`);
  }
  if (flags.has('f') || flags.has('F')) ctx.err('(-f by dál čekalo na nové řádky, simulátor ukáže jen ty, co už tam jsou)\n');
  return read.code;
};

const say = (work) => (ctx, args) => {
  ctx.out(`${work(ctx, args)}\n`);
  return 0;
};

export const COMMANDS = {
  help: { help: 'tahle nápověda', run: help },
  man: { help: 'nápověda k jednomu příkazu', run: help },
  clear: { help: 'smaže obrazovku (taky Ctrl+L)', run: (ctx) => { ctx.mode = { type: 'clear' }; } },
  history: { help: 'co jsi zatím napsal', run: (ctx) => ctx.out(ctx.S.history.map((line, i) => `${String(i + 1).padStart(4)}  ${line}\n`).join('')) },
  pwd: { help: 've které složce jsi', run: say((ctx) => ctx.cwd) },
  cd: { help: 'přejde do složky; cd .. o jednu výš, cd ~ domů', run: changeFolder },
  ls: { help: 'co je ve složce; -l podrobně, -a i skryté, -h lidské velikosti', run: list },
  ll: { help: '', run: (ctx, args) => list(ctx, ['-l', ...args]) },
  cat: {
    help: 'vypíše soubor',
    run: (ctx, args) => {
      const read = inputs(ctx, 'cat', args.filter((a) => !a.startsWith('-')));
      for (const { text } of read.list) ctx.out(text && !text.endsWith('\n') ? `${text}\n` : text);
      return read.code;
    },
  },
  less: { help: 'totéž po stránkách (tady vypíše vše)', run: (ctx, args) => COMMANDS.cat.run(ctx, args) },
  more: { help: '', run: (ctx, args) => COMMANDS.cat.run(ctx, args) },
  head: { help: 'začátek souboru; -n 5 počet řádků', run: slice('head') },
  tail: { help: 'konec souboru, u logů to nejčerstvější; -n 20', run: slice('tail') },
  grep: {
    help: 'vybere řádky s hledaným textem; -i bez ohledu na velikost, -r ve složce, -v opak',
    run: (ctx, args) => {
      const { flags, values, words } = split(args, 'eABC');
      const text = values.e ?? words.shift();
      if (text === undefined) {
        ctx.err('usage: grep text soubor\n');
        return 2;
      }
      let pattern;
      try {
        pattern = new RegExp(flags.has('F') ? text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : text.replace(/\\\|/g, '|'), flags.has('i') ? 'i' : '');
      } catch {
        ctx.err('grep: Invalid regular expression\n');
        return 2;
      }
      const files = flags.has('r') || flags.has('R')
        ? (words.length ? words : ['.']).flatMap((w) => vfs.subtree(ctx.fs, ctx.path(w)).filter((p) => ctx.fs[p].t === 'f' && vfs.can(ctx.fs[p], ctx.user, 4)))
        : words;
      const read = inputs(ctx, 'grep', files);
      let found = 0;
      for (const { name, text: content } of read.list) {
        const lines = linesOf(content).map((line, i) => [i + 1, line]).filter(([, line]) => pattern.test(line) !== flags.has('v'));
        found += lines.length;
        const label = read.list.length > 1 ? `${name}:` : '';
        if (flags.has('c')) ctx.out(`${label}${lines.length}\n`);
        else if (flags.has('l')) ctx.out(lines.length ? `${name}\n` : '');
        else if (!flags.has('q')) ctx.out(lines.map(([n, line]) => `${label}${flags.has('n') ? `${n}:` : ''}${line}\n`).join(''));
      }
      return found ? 0 : 1;
    },
  },
  wc: {
    help: 'spočítá řádky (-l), slova a znaky',
    run: (ctx, args) => {
      const { flags, words } = split(args);
      const read = inputs(ctx, 'wc', words);
      for (const { name, text } of read.list) {
        const lines = (text.match(/\n/g) ?? []).length;
        const count = text.split(/\s+/).filter(Boolean).length;
        ctx.out(`${flags.has('l') ? lines : flags.has('w') ? count : flags.has('c') ? text.length : `${lines} ${count} ${text.length}`}${name ? ` ${name}` : ''}\n`);
      }
      return read.code;
    },
  },
  sort: {
    help: 'seřadí řádky; -r obráceně, -n podle čísel, -h podle velikostí',
    run: (ctx, args) => {
      const { flags, words } = split(args);
      const read = inputs(ctx, 'sort', words);
      const size = (line) => {
        const match = /^\s*([\d.]+)([KMGT]?)/.exec(line);
        return match ? Number(match[1]) * 1024 ** ' KMGT'.indexOf(match[2] || ' ') : 0;
      };
      const lines = read.list.flatMap(({ text }) => linesOf(text));
      lines.sort(flags.has('n') || flags.has('h') ? (a, b) => size(a) - size(b) : (a, b) => a.localeCompare(b, 'en'));
      if (flags.has('r')) lines.reverse();
      if (lines.length) ctx.out(`${(flags.has('u') ? [...new Set(lines)] : lines).join('\n')}\n`);
      return read.code;
    },
  },
  sed: { help: "nahradí text: sed -i 's/staré/nové/' soubor", run: sed },
  echo: {
    help: 'vypíše text; s > soubor ho zapíše',
    run: (ctx, args) => {
      const bare = args[0] === '-n';
      const escapes = args[0] === '-e';
      const text = args.slice(bare || escapes ? 1 : 0).join(' ');
      ctx.out((escapes ? text.replace(/\\n/g, '\n').replace(/\\t/g, '\t') : text) + (bare ? '' : '\n'));
      return 0;
    },
  },
  printf: {
    help: '',
    run: (ctx, args) => {
      let at = 1;
      ctx.out((args[0] ?? '').replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/%[sd]/g, () => args[at++] ?? ''));
      return 0;
    },
  },
  tee: {
    help: 'zapíše vstup roury do souboru; -a přidá na konec',
    run: (ctx, args) => {
      const { flags, words } = split(args);
      ctx.out(ctx.stdin ?? '');
      return words.reduce((code, word) => guard(ctx, 'tee', word, () => {
        const path = ctx.path(word);
        vfs.write(ctx.fs, path, ctx.stdin ?? '', ctx.user, { append: flags.has('a') });
        remember(ctx, path);
        changed(ctx, path);
      }) || code, 0);
    },
  },
  touch: { help: 'založí prázdný soubor', run: (ctx, args) => args.reduce((code, a) => guard(ctx, 'touch', a, () => { if (!ctx.fs[ctx.path(a)]) vfs.write(ctx.fs, ctx.path(a), '', ctx.user); }) || code, 0) },
  mkdir: {
    help: 'založí složku; -p i s nadřazenými',
    run: (ctx, args) => {
      const { flags, words } = split(args, 'm');
      if (!words.length) {
        ctx.err('mkdir: missing operand\n');
        return 1;
      }
      return words.reduce((code, w) => guard(ctx, 'mkdir', `cannot create directory '${w}'`, () => vfs.mkdir(ctx.fs, ctx.path(w), ctx.user, flags.has('p'))) || code, 0);
    },
  },
  rmdir: {
    help: 'smaže prázdnou složku',
    run: (ctx, args) => args.reduce((code, a) => guard(ctx, 'rmdir', a, () => {
      if (vfs.children(ctx.fs, ctx.path(a)).length) throw new vfs.FsError('Directory not empty');
      vfs.remove(ctx.fs, ctx.path(a), ctx.user);
    }) || code, 0),
  },
  rm: { help: 'smaže soubor; -r i složku. Koš tu není', run: removeFiles },
  cp: { help: 'zkopíruje; -r složku', run: copyMove('cp') },
  mv: { help: 'přesune nebo přejmenuje', run: copyMove('mv') },
  chmod: {
    help: 'změní práva; chmod +x soubor dá právo ke spuštění',
    run: (ctx, args) => {
      const words = args.filter((a) => a !== '-R');
      const [mode, ...files] = words;
      if (!files.length) {
        ctx.err('chmod: missing operand\n');
        return 1;
      }
      return files.reduce((code, name) => guard(ctx, 'chmod', name, () => {
        const node = ctx.fs[ctx.path(name)];
        if (!node) throw new vfs.FsError('No such file or directory');
        if (ctx.user !== 'root' && node.o !== ctx.user) throw new vfs.FsError('Operation not permitted');
        const next = vfs.chmodMode(node.m, mode);
        if (next === null) throw new vfs.FsError(`invalid mode: '${mode}'`);
        node.m = next;
      }) || code, 0);
    },
  },
  chown: {
    help: 'změní vlastníka (jen se sudo)',
    run: (ctx, args) => {
      const words = args.filter((a) => !a.startsWith('-'));
      if (ctx.user !== 'root') {
        ctx.err('chown: Operation not permitted\n');
        return 1;
      }
      const owner = (words[0] ?? '').split(':')[0];
      return words.slice(1).reduce((code, name) => guard(ctx, 'chown', name, () => {
        const path = ctx.path(name);
        if (!ctx.fs[path]) throw new vfs.FsError('No such file or directory');
        for (const key of args.some((a) => a === '-R') ? vfs.subtree(ctx.fs, path) : [path]) ctx.fs[key].o = owner;
      }) || code, 0);
    },
  },
  truncate: {
    help: 'nastaví velikost souboru; truncate -s 0 soubor ho vyprázdní',
    run: (ctx, args) => {
      const { values, words } = split(args, 's');
      if (values.s !== '0' || !words.length) {
        ctx.err('truncate: simulátor umí jen truncate -s 0 soubor\n');
        return 1;
      }
      return words.reduce((code, w) => guard(ctx, 'truncate', w, () => {
        if (!ctx.fs[ctx.path(w)]) throw new vfs.FsError('No such file or directory');
        vfs.write(ctx.fs, ctx.path(w), '', ctx.user);
      }) || code, 0);
    },
  },
  nano: { help: 'otevře soubor v editoru', run: editor },
  vi: { help: '', run: editor },
  vim: { help: '', run: editor },
  whoami: { help: 'pod jakým uživatelem pracuješ', run: say((ctx) => ctx.user) },
  id: { help: '', run: say((ctx) => (ctx.user === 'root' ? 'uid=0(root) gid=0(root)' : `uid=1000(${ctx.user}) gid=1000(${ctx.user}) groups=1000(${ctx.user}),27(sudo)`)) },
  hostname: { help: 'na kterém stroji jsi', run: say((ctx) => ctx.host) },
  uname: { help: '', run: say((ctx, args) => (args.includes('-a') ? `Linux ${ctx.host} 6.8.0-60-generic x86_64 GNU/Linux` : 'Linux')) },
  date: { help: 'datum a čas', run: say((ctx) => `${stamp(ctx.S.clock)} UTC 2027`) },
  sleep: {
    help: 'počká zadaný počet sekund (ve hře uteče hned)',
    run: (ctx, args) => {
      const match = /^(\d+)([smh]?)$/.exec(args[0] ?? '');
      if (!match) {
        ctx.err('sleep: missing operand\n');
        return 1;
      }
      ctx.S.clock += Math.min(7200, Number(match[1]) * { '': 1, s: 1, m: 60, h: 3600 }[match[2]]);
      return 0;
    },
  },
  true: { help: '', run: () => 0 },
  false: { help: '', run: () => 1 },
  test: { help: '', run: (ctx, args) => test(ctx, args, 'test') },
  '[': { help: '', run: (ctx, args) => test(ctx, args, '[') },
  seq: {
    help: 'vypíše řadu čísel; seq -w 1 10 doplní nuly',
    run: (ctx, args) => {
      const { flags, words } = split(args);
      const numbers = words.map(Number);
      const [from, step, to] = numbers.length === 3 ? numbers : [numbers.length > 1 ? numbers[0] : 1, 1, numbers.at(-1)];
      if (numbers.some(Number.isNaN) || !numbers.length || !step || (to - from) / step > 1000) {
        ctx.err('seq: invalid argument\n');
        return 1;
      }
      const width = flags.has('w') ? Math.max(String(from).length, String(to).length) : 0;
      for (let n = from; step > 0 ? n <= to : n >= to; n += step) ctx.out(`${String(n).padStart(width, '0')}\n`);
      return 0;
    },
  },
  export: {
    help: 'nastaví proměnnou prostředí',
    run: (ctx, args) => {
      for (const arg of args) if (arg.includes('=')) ctx.env[arg.slice(0, arg.indexOf('='))] = arg.slice(arg.indexOf('=') + 1);
      return 0;
    },
  },
  env: { help: '', run: (ctx, args) => (args.length ? execute(ctx, args) : void ctx.out(Object.entries(ctx.env).map(([k, v]) => `${k}=${v}\n`).join(''))) },
  set: {
    help: 've skriptu: set -euo pipefail zastaví skript při první chybě',
    run: (ctx, args) => {
      args.forEach((arg, i) => {
        const on = arg[0] === '-';
        if (arg[0] !== '-' && arg[0] !== '+') return;
        for (const letter of arg.slice(1)) {
          if (letter === 'o') {
            if (args[i + 1] === 'pipefail') ctx.options.pipefail = on;
          } else if ('eux'.includes(letter)) ctx.options[letter] = on;
        }
      });
      return 0;
    },
  },
  exec: { help: '', run: (ctx, args) => (args.length ? execute(ctx, args) : 0) },
  bash: {
    help: 'spustí skript: bash skript.sh',
    run: (ctx, args) => {
      if (args[0] === '-c') return runScript(ctx, args[1] ?? '', 'bash', args.slice(2));
      const file = args.find((a) => !a.startsWith('-'));
      if (!file) {
        ctx.err('bash: v shellu už jsi; na skript napiš bash skript.sh\n');
        return 1;
      }
      const node = ctx.fs[ctx.path(file)];
      if (!node || node.t === 'd') {
        ctx.err(`bash: ${file}: ${node ? 'Is a directory' : 'No such file or directory'}\n`);
        return 127;
      }
      if (node.bin) {
        ctx.err(`bash: ${file}: cannot execute binary file\n`);
        return 126;
      }
      const options = args.slice(0, args.indexOf(file)).join('');
      if (options.includes('n')) return 0;
      return runScript(ctx, options.includes('x') ? `set -x\n${node.c}` : node.c, file, args.slice(args.indexOf(file) + 1));
    },
  },
  sh: { help: '', run: (ctx, args) => COMMANDS.bash.run(ctx, args) },
  nohup: {
    help: 'spustí program tak, že přežije odhlášení: nohup ./start.sh &',
    run: (ctx, args) => {
      if (!args.length) {
        ctx.err('nohup: missing operand\n');
        return 125;
      }
      const inner = derive(ctx, { nohup: true, mode: null });
      ctx.err("nohup: ignoring input and appending output to 'nohup.out'\n");
      const code = args[0].includes('/') ? executeFile(inner, args[0], args.slice(1)) : execute(inner, args);
      if (inner.mode) ctx.mode = inner.mode;
      return code;
    },
  },
  exit: {
    help: 'odhlásí tě ze serveru (taky Ctrl+D)',
    run: (ctx, args) => {
      if (ctx.scripted || !ctx.tty) throw new Exit(Number(args[0] ?? ctx.last) || 0);
      return leave(ctx);
    },
  },
  logout: { help: '', run: leave },
  sudo: { help: 'spustí příkaz jako správce', run: sudo },
  ps: {
    help: 'běžící procesy; ps aux všechny',
    run: (ctx) => {
      sawDown(ctx);
      ctx.out('USER       PID %CPU COMMAND\n');
      for (const [user, pid, cpu, cmd] of processes(ctx)) ctx.out(`${user.padEnd(8)} ${String(pid).padStart(5)} ${cpu.padStart(4)} ${cmd}\n`);
      return 0;
    },
  },
  pgrep: {
    help: 'najde číslo procesu podle jména; -a ukáže celý příkaz',
    run: (ctx, args) => {
      sawDown(ctx);
      const { flags, words } = split(args);
      const rows = processes(ctx).filter(([, , , cmd]) => words[0] && cmd !== '-bash' && cmd.includes(words[0]));
      for (const [, pid, , cmd] of rows) ctx.out(`${pid}${flags.has('a') ? ` ${cmd}` : ''}\n`);
      return rows.length ? 0 : 1;
    },
  },
  kill: {
    help: 'ukončí proces podle čísla; -9 natvrdo, až když nic jiného nepomůže',
    run: (ctx, args) => {
      let code = 0;
      for (const pid of args.filter((a) => /^\d+$/.test(a))) {
        const proc = ctx.H.procs.find((p) => p.pid === Number(pid));
        if (proc) code ||= killer(ctx, [proc], signalOf(args));
        else {
          ctx.err(`bash: kill: (${pid}) - No such process\n`);
          code = 1;
        }
      }
      return code;
    },
  },
  pkill: {
    help: 'ukončí procesy podle jména',
    run: (ctx, args) => {
      const name = args.filter((a) => !a.startsWith('-'))[0];
      const found = ctx.H.procs.filter((p) => name && p.cmd.includes(name));
      return found.length ? killer(ctx, found, signalOf(args)) : 1;
    },
  },
  killall: { help: '', run: (ctx, args) => COMMANDS.pkill.run(ctx, args) },
  top: {
    help: 'zatížení a nejnáročnější procesy',
    run: (ctx) => {
      sawLoad(ctx);
      const load = loadOf(ctx);
      ctx.out(`top - ${stamp(ctx.S.clock).slice(7)} load average: ${(load * 2).toFixed(2)}, ${(load * 1.9).toFixed(2)}, ${(load * 1.6).toFixed(2)}   (2 jádra)\n%Cpu(s): ${Math.min(100, load * 95).toFixed(1)} us\nMiB Mem: 2048 total, ${Math.max(60, Math.round(2048 * (1 - Math.min(0.97, 0.2 + load * 0.45))))} free\n\n`);
      ctx.out('  PID USER     %CPU COMMAND\n');
      for (const [user, pid, cpu, cmd] of processes(ctx).filter(([, , , c]) => c !== '-bash').sort((a, b) => b[2] - a[2])) ctx.out(`${String(pid).padStart(5)} ${user.padEnd(8)} ${cpu.padStart(4)} ${cmd}\n`);
      return 0;
    },
  },
  htop: { help: '', run: (ctx, args) => COMMANDS.top.run(ctx, args) },
  uptime: {
    help: 'jak dlouho server běží a jak je zatížený',
    run: (ctx) => {
      sawLoad(ctx);
      const load = loadOf(ctx);
      ctx.out(` ${stamp(ctx.S.clock).slice(7)} up ${ctx.S.day} days, load average: ${(load * 2).toFixed(2)}, ${(load * 1.9).toFixed(2)}, ${(load * 1.6).toFixed(2)}\n`);
      return 0;
    },
  },
  nproc: { help: 'počet jader procesoru', run: say(() => '2') },
  free: {
    help: 'kolik zbývá paměti; -h čitelně',
    run: (ctx) => {
      sawLoad(ctx);
      const used = Math.round(2048 * Math.min(0.97, 0.2 + loadOf(ctx) * 0.45));
      ctx.out(`               total        used        free\nMem:            2048${String(used).padStart(12)}${String(2048 - used).padStart(12)}\n`);
      return 0;
    },
  },
  df: {
    help: 'obsazení disků; -h čitelně',
    run: (ctx, args) => {
      if (args.includes('-i')) {
        ctx.err('simulátor: volné inody nepočítá, místo na disku ukáže df -h\n');
        return 1;
      }
      const { H: host } = ctx;
      const total = (host.disk ?? 512) * GB;
      const used = host.disk ? diskUsed(host) : 180 * GB;
      const show = (bytes) => (args.join('').includes('h') ? vfs.human(bytes) : String(Math.round(bytes / 1024)));
      const percent = host.disk ? diskPercent(host) : 35;
      if (percent >= 95) ctx.S.facts.seenDisk = true;
      ctx.out(`Filesystem      Size  Used Avail Use% Mounted on\n/dev/vda1      ${show(total).padStart(5)} ${show(used).padStart(5)} ${show(total - used).padStart(5)} ${String(percent).padStart(3)}% /\n`);
      return 0;
    },
  },
  du: {
    help: 'kolik místa zabírá složka; du -sh * porovná položky',
    run: (ctx, args) => {
      const { flags, words } = split(args, 'd');
      const targets = words.length ? words : ['.'];
      let code = 0;
      for (const word of targets) {
        const path = ctx.path(word);
        if (!ctx.fs[path]) {
          ctx.err(`du: cannot access '${word}': No such file or directory\n`);
          code = 1;
          continue;
        }
        const total = (p) => vfs.subtree(ctx.fs, p).reduce((sum, key) => {
          bigLog(ctx, ctx.fs[key]);
          return sum + vfs.sizeOf(ctx.fs[key]);
        }, 0);
        const show = (bytes) => (flags.has('h') ? vfs.human(bytes) : String(Math.ceil(bytes / 1024)));
        if (!flags.has('s')) {
          const inner = vfs.subtree(ctx.fs, path).filter((p) => p !== path && (ctx.fs[p].t === 'd' || flags.has('a')));
          for (const p of inner) ctx.out(`${show(total(p))}\t${p}\n`);
        }
        ctx.out(`${show(total(path))}\t${word}\n`);
      }
      return code;
    },
  },
  find: {
    help: 'hledá soubory: find / -type f -size +100M, find . -name "*.log"',
    run: (ctx, args) => {
      const first = args.findIndex((arg) => arg.startsWith('-'));
      const roots = first === -1 ? args : args.slice(0, first);
      const tests = [];
      for (let i = first === -1 ? args.length : first; i < args.length; i += 1) {
        const value = args[i + 1];
        const size = /^([+-]?)(\d+)([ckMG]?)$/.exec(value ?? '');
        if (args[i] === '-type' && ['f', 'd'].includes(value)) tests.push((path, node) => node.t === value);
        else if (args[i] === '-name' && value) {
          const like = new RegExp(`^${value.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
          tests.push((path) => like.test(vfs.base(path)));
        } else if (args[i] === '-size' && size) {
          const unit = { c: 1, '': 512, k: 1024, M: 1024 ** 2, G: GB }[size[3]];
          tests.push((path, node) => {
            const blocks = Math.ceil((node.t === 'f' ? vfs.sizeOf(node) : 4096) / unit);
            return size[1] === '+' ? blocks > size[2] : size[1] === '-' ? blocks < size[2] : blocks === Number(size[2]);
          });
        } else if (args[i] === '-xdev' || args[i] === '-print') {
          i -= 1;
        } else {
          ctx.err(`simulátor: find umí -type f|d, -name "*.log" a -size +100M, ${args[i]} ne\n`);
          return 1;
        }
        i += 1;
      }
      let code = 0;
      for (const root of roots.length ? roots : ['.']) {
        const start = ctx.path(root);
        if (!ctx.fs[start]) {
          ctx.err(`find: '${root}': No such file or directory\n`);
          code = 1;
          continue;
        }
        for (const path of vfs.subtree(ctx.fs, start)) {
          const node = ctx.fs[path];
          if (!tests.every((ok) => ok(path, node))) continue;
          bigLog(ctx, node);
          ctx.out(`${path === start ? root : root.replace(/\/$/, '') + path.slice(start === '/' ? 0 : start.length)}\n`);
        }
      }
      return code;
    },
  },
  lsof: {
    help: 'otevřené soubory; lsof +L1 najde smazané, které pořád zabírají místo',
    run: (ctx, args) => {
      const app = appOf(ctx.H);
      const rows = [];
      if (app && args.includes('+L1')) {
        if (ctx.H.leaked) rows.push([app.pid, app.user, ctx.H.leaked, `${app.log} (deleted)`]);
      } else if (app && (!args.length || args.includes('-i') || args.includes(`:${app.port}`) || args.includes(`-i:${app.port}`))) rows.push([app.pid, app.user, 0, `TCP ${app.bind}:${app.port} (LISTEN)`]);
      if (!rows.length) return 1;
      ctx.out('COMMAND        PID USER       SIZE NAME\n');
      for (const [pid, user, size, name] of rows) ctx.out(`krypta-serv ${String(pid).padStart(6)} ${user.padEnd(6)} ${String(size ? vfs.human(size) : '-').padStart(8)} ${name}\n`);
      return 0;
    },
  },
  systemctl: { help: 'řídí služby: status, start, stop, restart, enable, daemon-reload', on: servers, run: (ctx, args) => { sawDown(ctx); return systemctl(ctx, args); } },
  service: { help: '', on: servers, run: (ctx, args) => systemctl(ctx, [args[1], args[0]].filter(Boolean)) },
  journalctl: { help: 'logy služeb; journalctl -u krypta -n 20', on: servers, run: journalctl },
  logrotate: { help: 'otáčí logy podle pravidla; -d nanečisto, -f hned', on: servers, run: logrotate },
  nginx: { help: 'nginx -t zkontroluje konfiguraci', on: (host) => host === 'lb-01', run: nginxCommand },
  git: { help: 'clone, status, add, commit, push, pull, log, diff, restore', run: git },
  ssh: { help: 'přihlásí tě na server; ssh server \'příkaz\' ho jen pustí', run: ssh },
  scp: { help: 'zkopíruje soubor mezi stroji: scp server:/cesta soubor', on: laptop, run: scp },
  curl: { help: 'zeptá se webové adresy; curl http://server:8080/health', run: curl },
  ping: { help: 'zjistí, jestli stroj odpovídá na síti', run: ping },
  dig: { help: 'zeptá se DNS; dig +short jméno, @ns1.krypta.example mine cache', run: dig },
  ip: { help: 'síťové adresy: ip addr, ip route', run: ip },
  ss: { help: 'kdo na jakém portu naslouchá; ss -tlnp', run: ss },
  ansible: { help: 'jednorázově na víc serverů: ansible all -i inventory.ini -m ping', on: laptop, run: ansible },
  'ansible-playbook': { help: 'spustí playbook; --check nanečisto', on: laptop, run: ansiblePlaybook },
};
