// Příkazy terminálu. Každý má krátkou českou nápovědu a funkci, která vrací návratový kód.
import * as vfs from './fs.js';
import { derive, environment, execute, executeFile, look, noEntry, recorded, runFile, runScript, Exit, Jump } from './shell.js';
import { GB, PORT, START_CLOCK, appOf, diskPercent, diskUsed, noteSeen, stamp, traffic } from './world.js';
import { carry, erase, journalctl, logrotate, nginxCommand, noteLog, relocate, stopProcess, systemctl } from './services.js';
import { curl, dig, ip, leave, ping, restartServer, scp, ss, ssh } from './net.js';
import { git } from './git.js';
import { ansible, ansiblePlaybook } from './ansible.js';
import { COURSE_COMMANDS } from './openssh.js';
import { PatternError, compile, matches, shots } from './regex.js';
import { topicOf } from './topics.js';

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
  awk: 'v simulátoru není. Řádky vybere grep, text nahradí sed.', cut: 'v simulátoru není. Řádky vybere grep, část řádku grep -o.',
  uniq: 'v simulátoru není, stejné řádky vynechá sort -u.', tr: 'v simulátoru není, text nahradí sed.', xargs: 'v simulátoru není, stejnou práci udělá smyčka for.',
  'ssh-keygen': 'v misích klíč už máš. Jak vzniká a co všechno umí, projdeš krok za krokem v kurzu SSH na záložce Kurz.',
  'ssh-copy-id': 'v misích server tvůj klíč už zná. Jak se na něj dostal, ukáže kurz SSH na záložce Kurz.',
  'ssh-agent': 'v misích klíč heslo nemá, takže agent není potřeba. Projdeš ho v kurzu SSH na záložce Kurz.',
  'ssh-add': 'v misích klíč heslo nemá, takže agent není potřeba. Projdeš ho v kurzu SSH na záložce Kurz.',
  sshd: 'nastavení SSH serveru se učíš v kurzu SSH na záložce Kurz.',
  who: 'na serveru jsi jen ty.', last: 'na serveru jsi jen ty.', w: 'na serveru jsi jen ty.',
};

/** Skutečné nástroje, po kterých se dá v kurzu rozumně sáhnout. Bez téhle zmínky by je rada vydávala za překlep. Téma přidá svoje v `missing`. */
const NOT_IN_COURSE = new Set(['git', 'rsync', 'sftp', 'ssh-keyscan', 'ssh-import-id', 'source', '.', 'passwd', 'ufw', 'nc', 'ncat', 'telnet', 'nmap', 'openssl', 'gpg']);

const MISSING = 'No such file or directory';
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

function split(args, valued = '', long = {}) {
  const flags = new Set();
  const values = {};
  const twice = new Set(); // volby s hodnotou, které přišly víckrát; platí poslední
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') {
      words.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) flags.add(Object.hasOwn(long, arg) ? long[arg] : arg);
    else if (arg.startsWith('-') && arg.length > 1 && !/^-\d+$/.test(arg)) {
      for (let j = 1; j < arg.length; j += 1) {
        flags.delete(arg[j]); // pořadí drží poslední výskyt, u protikladů (-h a -H) platí ten
        flags.add(arg[j]);
        if (valued.includes(arg[j])) {
          if (Object.hasOwn(values, arg[j])) twice.add(arg[j]);
          values[arg[j]] = arg.slice(j + 1) || args[(i += 1)];
          break;
        }
      }
    } else if (/^-\d+$/.test(arg)) values.n = arg.slice(1);
    else words.push(arg);
  }
  return { flags, values, words, twice };
}

/** Dlouhé volby podle příkazu. Stejné slovo jinde znamená něco jiného nebo nic: `cp --parents` není `cp -p`. */
const [DEEP, FORCE, LOUD] = [{ '--recursive': 'r' }, { '--force': 'f' }, { '--verbose': 'v' }];
const LONG = {
  rm: { ...DEEP, ...FORCE, ...LOUD }, cp: { ...DEEP, ...FORCE, ...LOUD }, mv: { ...FORCE, ...LOUD }, mkdir: { '--parents': 'p', ...LOUD }, rmdir: LOUD, tee: { '--append': 'a' }, usermod: { '--append': 'a' },
  ...Object.fromEntries(['chmod', 'chown', 'chgrp'].map((name) => [name, { '--recursive': 'R', ...LOUD }])),
};

/**
 * Totéž pro příkazy, které něco mění. Volbu, kterou simulátor neumí, musí odmítnout:
 * potichu přeskočené `cp -n` nebo `rm -i` by udělalo přesně to, čemu měla volba zabránit.
 */
export function strict(ctx, name, args, known, valued = '') {
  return understood(ctx, name, args, known, valued, LONG[name], ', nic se nezměnilo');
}

/** Totéž pro příkazy, které jen čtou. Bez volby, kterou simulátor neumí, by ukázaly něco jiného, než o co si hráč řekl. */
export const reading = (ctx, name, args, known, valued = '', long = {}) => understood(ctx, name, args, known, valued, { '--color': '', '--color=auto': '', ...long }, '');

/** Rozdělené parametry, nebo null a hláška, když je mezi nimi neznámá volba. `ending` ji uzavře. */
function understood(ctx, name, args, known, valued, long, ending) {
  const found = split(args, valued, long);
  const strange = [...found.flags].find((flag) => !(known + valued).includes(flag)) ?? (found.values.n && !valued.includes('n') ? found.values.n : null);
  const empty = [...found.flags].find((flag) => flag && valued.includes(flag) && found.values[flag] === undefined);
  if (!strange && !empty) return found;
  ctx.err(strange ? `simulátor: ${name} neumí volbu ${strange.startsWith('--') ? strange : `-${strange}`}${ending}\n` : `${name}: option requires an argument -- '${empty}'\n`);
  return null;
}

/** Každý cíl zvlášť: chyba u jednoho ostatní nezastaví, ale příkaz skončí s jedničkou. */
export const each = (ctx, name, words, work, label = (word) => word) => {
  if (!words.length) ctx.err(`${name}: missing operand\n`);
  return words.reduce((code, word) => guard(ctx, name, label(word), () => work(word)) || code, words.length ? 0 : 1);
};

/** Uzel, který musí existovat a na který uživatel dosáhne. */
export function existing(ctx, word) {
  const { node, problem } = look(ctx, word);
  if (!node) throw new vfs.FsError(problem);
  return node;
}

/** Texty ze souborů, nebo ze vstupu roury. */
function inputs(ctx, name, files, label = (file) => file) {
  if (!files.length) {
    if (ctx.stdin === null) ctx.err(`simulátor: ${name} by teď čekal, co napíšeš na klávesnici. To tady nejde, dej mu soubor nebo rouru; nový soubor napiš v nano\n`);
    return { list: [{ name: '', text: ctx.stdin ?? '' }], code: 0 };
  }
  let code = 0;
  let stdin = ctx.stdin ?? ''; // vstup jde přečíst jen jednou
  const list = [];
  for (const file of files) {
    const failed = guard(ctx, name, label(file, look(ctx, file).node?.t === 'd'), () => {
      list.push({ name: file, text: file === '-' ? stdin : ctx.read(file) });
      if (file === '-') stdin = '';
    });
    code ||= failed;
  }
  return { list, code };
}
/** Co změní chmod a chown, nadřazená složka vždycky první. Práva /dev/null se nemění, ve hře ten soubor není. */
const owned = (ctx, word, deep) => (deep ? vfs.subtree(ctx.fs, ctx.path(word)).sort() : [ctx.path(word)]).filter((key) => ctx.fs[key]);

const linesOf = (text) => (text ? text.replace(/\n$/, '').split('\n') : []);

/** Hráč viděl velikost souboru, který žere disk. Platí jen pro server, na kterém se díval. Co šlo do /dev/null, neviděl nikdo. */
function bigLog(ctx, node) {
  if (node?.size > GB && !ctx.muted) ctx.S.facts[`log:${ctx.host}`] = true;
}
/** Hráč viděl, že na herním serveru hra neběží. Stačí i návratový kód grepu nad seznamem procesů. */
function sawDown(ctx) {
  if (ctx.muted !== true && ctx.H.role === 'app' && !appOf(ctx.H)) ctx.S.facts.seenDown = true;
}
const loadOf = (ctx) => traffic(ctx.S).load[ctx.host] ?? 0;
function sawLoad(ctx) {
  if (loadOf(ctx) > 1 && !ctx.muted) ctx.S.facts.seenLoad = true;
}

function list(ctx, args) {
  const { flags, words } = split(args, '', { '--all': 'a', '--human-readable': 'h', '--directory': 'd', '--color': '1', '--color=auto': '1' });
  const strange = [...flags].find((flag) => !'laAhd1F'.includes(flag));
  if (strange) ctx.err(`simulátor: ls neumí volbu ${strange.startsWith('--') ? strange : `-${strange}`}, řadí vždycky podle jména\n`);
  const targets = words.length ? words : ['.'];
  let code = 0;
  for (const target of targets) {
    const path = ctx.path(target);
    const { node, problem } = look(ctx, target);
    if (!node) {
      ctx.err(`ls: cannot access '${target}': ${problem}\n`);
      code = 2;
      continue;
    }
    if (node.t === 'd' && !vfs.can(node, ctx.user, 4, ctx.fs)) {
      ctx.err(`ls: cannot open directory '${target}': Permission denied\n`);
      code = 2;
      continue;
    }
    if (targets.length > 1 && node.t === 'd') ctx.out(`${target}:\n`);
    let names = node.t === 'd' && !flags.has('d') ? vfs.children(ctx.fs, path) : [target];
    if (!flags.has('a') && !flags.has('A') && node.t === 'd') names = names.filter((n) => !n.startsWith('.'));
    if (ctx.S.course && flags.has('a') && !flags.has('d') && node.t === 'd') names = ['.', '..', ...names]; // práva samotné složky jsou v kurzu to hlavní
    const row = (name) => {
      const item = name === '.' && node.t === 'd' ? node : name === '..' ? ctx.fs[vfs.parent(path)] : node.t === 'd' && !flags.has('d') ? ctx.fs[path === '/' ? `/${name}` : `${path}/${name}`] : node;
      if (item !== node && !vfs.can(node, ctx.user, 1, ctx.fs)) return `?????????? ? ?      ?                        ${name}\n`;
      bigLog(ctx, item);
      const size = vfs.sizeOf(item);
      return `${vfs.modeText(item)} 1 ${item.o.padEnd(6)} ${String(flags.has('h') ? vfs.human(size) : size).padStart(flags.has('h') ? 5 : 11)} ${stamp(ctx.S.clock).slice(0, 12)} ${name}${item.t === 'd' && !/^\.\.?$/.test(name) ? '/' : ''}\n`;
    };
    const rows = flags.has('l') ? names.map(row) : names;
    const inside = node.t === 'd' && !flags.has('d');
    if (inside) noteSeen(ctx.S, `ls:${ctx.host}:${path}`, rows.join('\n'));
    if (flags.has('l')) names.forEach((name, index) => noteSeen(ctx.S, `mode:${ctx.host}:${inside ? vfs.resolve(path, name) : path}`, rows[index]));
    if (flags.has('l')) ctx.out(rows.join(''));
    else if (names.length) {
      const shown = names.map((name) => name + (node.t === 'd' && ctx.fs[path === '/' ? `/${name}` : `${path}/${name}`]?.t === 'd' ? '/' : ''));
      ctx.out(ctx.tty && !flags.has('1') ? `${shown.join('  ')}\n` : names.map((n) => `${n}\n`).join(''));
    }
  }
  return code;
}

function changeFolder(ctx, args) {
  const [to = ctx.home, ...more] = args[0] === '--' ? args.slice(1) : args;
  if (more.length) {
    ctx.err('bash: cd: too many arguments\n');
    return 1;
  }
  if (to === '-' && !ctx.env.OLDPWD) {
    ctx.err('bash: cd: OLDPWD not set\n');
    return 1;
  }
  const target = to === '-' ? ctx.env.OLDPWD : to;
  const problem = noEntry(ctx, target);
  if (problem) {
    ctx.err(`${ctx.name}: cd: ${target}: ${problem}\n`);
    return 1;
  }
  const path = ctx.path(target);
  ctx.env.OLDPWD = ctx.cwd;
  ctx.cwd = path;
  if (to === '-') ctx.out(`${path}\n`);
  return 0;
}

/** `mkdir -p` si stěžuje na první složku cesty, která chybí nebo složkou není. */
const firstMissing = (ctx, word) => [...word.matchAll(/[^/](?=\/|$)/g)].map(({ index }) => word.slice(0, index + 1)).find((part) => look(ctx, part).node?.t !== 'd') ?? word;

const FORBIDDEN = 'simulátor ti tohle dovolit nemůže. Skutečný server by dovolil.';

function removeFiles(ctx, args) {
  const found = strict(ctx, 'rm', args, 'rRfv');
  if (!found) return 1;
  const { flags, words } = found;
  if (!words.length && flags.has('f')) return 0;
  if (/[rR]/.test([...flags].join('')) && words.some((word) => ctx.path(word) === '/')) {
    ctx.err("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n");
    return 1;
  }
  return each(ctx, 'rm', words, (word) => {
    const path = ctx.path(word);
    if (/(?:^|\/)\.\.?\/*$/.test(word)) throw new vfs.FsError("refusing to remove '.' or '..' directory");
    if (vfs.essential(path) && ctx.fs[path]?.t === 'd') throw new vfs.FsError(FORBIDDEN);
    if (flags.has('f') && look(ctx, word).problem === MISSING) return;
    if (existing(ctx, word).t === 'd' && !flags.has('r') && !flags.has('R')) throw new vfs.FsError('Is a directory');
    erase(ctx.H, path, ctx.user);
  }, (word) => `cannot remove '${word}'`);
}

/** `složka/.` je její obsah, ne ona sama. */
const CONTENTS = /(?:^|\/)\.\.?\/*$/;
/** Kam cp nebo mv položku dá: do existující složky pod jejím jménem, jinak rovnou na cíl. */
export const landing = (ctx, word, target) => (look(ctx, target).node?.t === 'd' && !CONTENTS.test(word) ? `${target.replace(/\/+$/, '')}/${vfs.base(ctx.path(word))}` : target);

/** Proč cp nebo mv položku nepřenesly, slovy coreutils. */
function transferError(ctx, name, word, to, message) {
  const { node, problem } = look(ctx, word);
  if (problem) return `cannot stat '${word}': ${problem}`;
  if (message === 'are the same file') return `'${word}' and '${to}' ${message}`;
  if (message.startsWith('-r not specified')) return `${message} '${word}'`;
  if (message.startsWith('will not overwrite')) return `${message} with '${word}'`;
  if (message.startsWith('cannot overwrite')) return `cannot overwrite non-directory '${to}' with directory '${word}'`;
  if (message.endsWith('into itself')) return name === 'mv' ? `cannot move '${word}' to a subdirectory of itself, '${to}'` : `cannot copy a directory, '${word}', into itself, '${to}'`;
  if (name === 'mv') return `cannot move '${word}' to '${to}': ${message}`;
  if (node.t === 'f' && !vfs.can(node, ctx.user, 4, ctx.fs)) return `cannot open '${word}' for reading: ${message}`;
  if (node.t === 'd' && ![4, 1].every((bit) => vfs.can(node, ctx.user, bit, ctx.fs))) return `cannot access '${word}': ${message}`;
  return `cannot create ${node.t === 'd' ? 'directory' : 'regular file'} '${to}': ${message}`;
}

const copyMove = (name) => (ctx, args) => {
  const found = strict(ctx, name, args, name === 'mv' ? 'fv' : 'rRafpv');
  if (!found) return 1;
  const { flags, words } = found;
  if (words.length < 2) {
    ctx.err(`${name}: missing destination file operand\n`);
    return 1;
  }
  const target = words.pop();
  if (target === '') { ctx.err(`${name}: '': No such file or directory\n`); return 1; }
  if (words.length > 1 && look(ctx, target).node?.t !== 'd') {
    ctx.err(`${name}: target '${target}': ${look(ctx, target).problem ?? 'Not a directory'}\n`);
    return 1;
  }
  const made = new Set();
  const transfer = (word, landed) => {
    const [from, to] = [ctx.path(word), ctx.path(landed)];
    const node = existing(ctx, word);
    if (CONTENTS.test(word) && name === 'mv') throw new vfs.FsError('Device or resource busy');
    if (/\/\.?$/.test(target) && node.t !== 'd' && look(ctx, target).node?.t !== 'd') throw new vfs.FsError('Not a directory');
    if (to === from) throw new vfs.FsError('are the same file');
    if (made.has(to) && (name === 'mv' || node.t !== 'd')) throw new vfs.FsError(`will not overwrite just-created '${to}'`);
    made.add(to);
    if (node.t === 'd' && to.startsWith(`${from}/`)) throw new vfs.FsError('cannot copy or move a directory into itself');
    if (name === 'mv' && vfs.essential(from) && node.t !== 'f') throw new vfs.FsError(FORBIDDEN);
    if (name === 'cp' && node.t === 'd' && !['r', 'R', 'a'].some((flag) => flags.has(flag))) throw new vfs.FsError('-r not specified; omitting directory');
    vfs.subtree(ctx.fs, from).forEach((path) => noteLog(ctx.S, ctx.H, path));
    if (name === 'mv') return relocate(ctx.H, from, to, ctx.user);
    const skipped = vfs.copy(ctx.fs, from, to, ctx.user, flags.has('a') || flags.has('p'));
    if (node.t === 'd') carry(ctx.H, from, to, false, skipped);
    for (const path of skipped) ctx.err(`cp: cannot ${ctx.fs[path].t === 'd' ? 'access' : 'open'} '${word.replace(/\/+$/, '')}${path.slice(from.length)}'${ctx.fs[path].t === 'd' ? '' : ' for reading'}: Permission denied\n`);
    return skipped.length;
  };
  return words.reduce((code, word) => {
    const to = landing(ctx, word, target);
    try {
      return transfer(word, to) ? 1 : code;
    } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      ctx.err(`${name}: ${transferError(ctx, name, word, to, error.message)}\n`);
      return 1;
    }
  }, 0);
};

const SHELL_OPTIONS = { e: 'e', errexit: 'e', u: 'u', nounset: 'u', x: 'x', xtrace: 'x', n: 'n', noexec: 'n', pipefail: 'pipefail' };

/**
 * Přečte volby `set` a `bash` do `found`. Vrací, kolik slov zabraly, nebo -1 u volby, kterou simulátor neumí:
 * potichu přeskočené -n by skript místo kontroly spustilo.
 */
function shellOptions(ctx, name, args, found, extra = '') {
  let at = 0;
  while (/^[-+]./.test(args[at] ?? '')) {
    const word = args[at];
    at += 1;
    if (word === '--') break;
    for (const letter of word.slice(1)) {
      const option = letter === 'o' ? args[at] : letter;
      if (letter === 'o') at += 1;
      if (Object.hasOwn(SHELL_OPTIONS, option)) found[SHELL_OPTIONS[option]] = word[0] === '-';
      else if (extra.includes(letter)) found[letter] = true;
      else {
        ctx.err(`simulátor: ${name} neumí volbu ${letter === 'o' ? `-o ${option ?? ''}`.trim() : word}, nic se nespustilo\n`);
        return -1;
      }
    }
  }
  return at;
}

/** Proč nástroj v kurzu není, nebo null, když o něm kurz neví. */
export function notInCourse(S, name) {
  const { missing = {} } = topicOf(S) ?? {};
  return Object.hasOwn(missing, name) ? missing[name] : S.course && NOT_IN_COURSE.has(name) ? 'lekce ho nepotřebují' : null;
}

/** Příkaz podle jména. V kurzu mají přednost příkazy tématu a sada kurzu, příkazy mise jen když si je téma vezme v `allow`. */
export function commandOf(S, name) {
  const { commands = {}, allow = [] } = topicOf(S) ?? {};
  if (Object.hasOwn(commands, name)) return commands[name];
  if (S.course && Object.hasOwn(COURSE_COMMANDS, name)) return COURSE_COMMANDS[name];
  return Object.hasOwn(COMMANDS, name) && (allow.includes(name) || !(S.course ? MISSION_ONLY : COURSE_ONLY).includes(name)) ? COMMANDS[name] : null;
}
const MISSION_ONLY = ['start', 'dalsi', 'vyber', 'spat', 'ansible', 'ansible-playbook', 'git', 'nginx', 'logrotate'];
const COURSE_ONLY = ['okno'];
export const commandNames = (S, host) => [...new Set([...Object.keys(COMMANDS), ...(S.course ? Object.keys(COURSE_COMMANDS) : []), ...Object.keys(topicOf(S)?.commands ?? {})])].filter((name) => commandOf(S, name) && (!commandOf(S, name).on || commandOf(S, name).on(host)));

/** Příkazy hry, ne Linuxu. Provede je až game.js, sem jen patří do nápovědy a doplňování. */
const gameVerb = (verb) => (ctx, args) => {
  if (!ctx.tty || ctx.scripted) {
    ctx.err(`${verb}: tohle je příkaz hry, napiš ho rovnou do terminálu\n`);
    return 1;
  }
  ctx.mode = { type: 'game', verb, arg: args[0] ?? '' };
  return 0;
};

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
  const { node, problem } = look(ctx, file);
  if (problem && problem !== MISSING) {
    ctx.err(`nano: ${file}: ${problem}\n`);
    return 1;
  }
  if (node?.t === 'd' || (!node && file.endsWith('/'))) {
    ctx.err(`nano: ${file} is a directory\n`);
    return 1;
  }
  if (node?.bin) {
    ctx.err(`nano: ${file} je binární soubor\n`);
    return 1;
  }
  if (node && !vfs.can(node, ctx.user, 4, ctx.fs)) {
    ctx.err(`nano: ${file}: Permission denied\n`);
    return 1;
  }
  ctx.mode = { type: 'editor', host: ctx.host, path, user: ctx.user, content: node?.c ?? '', isNew: !node, readonly: Boolean(node) && !vfs.can(node, ctx.user, 2, ctx.fs) };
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
    } else if (!['-n', '-E', '-H'].includes(flag)) {
      ctx.err(`simulátor: sudo neumí volbu ${flag}\n`);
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
  if (['cd', 'export', 'exit', 'set', 'break', 'continue'].includes(words[0])) {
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
const SIGNALS = { 1: 'SIGHUP', HUP: 'SIGHUP', 2: 'SIGINT', INT: 'SIGINT', 9: 'SIGKILL', KILL: 'SIGKILL', 15: 'SIGTERM', TERM: 'SIGTERM' };

/** Signál z `kill -9`, `-HUP` nebo `-s TERM`. Vrací { signal, words, flags }, nebo null a chybu. */
export function signalOf(ctx, name, args, known) {
  const flags = new Set();
  const words = [];
  let wanted = 'TERM';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-s') wanted = args[(i += 1)] ?? '';
    else if (args[i].length === 2 && args[i][0] === '-' && known.includes(args[i][1])) flags.add(args[i][1]);
    else if (args[i].startsWith('-')) wanted = args[i].slice(1);
    else words.push(args[i]);
  }
  const key = wanted.replace(/^SIG/, '');
  if (Object.hasOwn(SIGNALS, key)) return { signal: SIGNALS[key], words, flags };
  ctx.err(`simulátor: ${name} umí signály ${['HUP', 'INT', 'KILL', 'TERM'].join(', ')}, ${wanted || 'prázdný'} ne\n`);
  return null;
}

/** Hledání podle jména: bez -f se porovnává jen jméno programu, s -f celý příkaz, s -x musí sedět přesně. */
const matching = (cmd, pattern, flags) => {
  const text = flags.has('f') ? cmd : vfs.base(cmd.split(' ')[0]);
  return flags.has('x') ? text === pattern : text.includes(pattern);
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
    const { node } = look(ctx, words[1]);
    const checks = { '-e': node, '-f': node?.t === 'f', '-d': node?.t === 'd', '-x': node && vfs.can(node, ctx.user, 1, ctx.fs), '-s': node && vfs.sizeOf(node) > 0, '-z': !words[1], '-n': words[1], '-r': node && vfs.can(node, ctx.user, 4, ctx.fs), '-w': node && vfs.can(node, ctx.user, 2, ctx.fs) };
    if (Object.hasOwn(checks, words[0])) return yes(checks[words[0]]);
  }
  if (words.length === 3) {
    const [a, op, b] = words;
    const numbers = { '-eq': (x, y) => x === y, '-ne': (x, y) => x !== y, '-gt': (x, y) => x > y, '-ge': (x, y) => x >= y, '-lt': (x, y) => x < y, '-le': (x, y) => x <= y };
    if (op === '=' || op === '==') return yes(a === b);
    if (op === '!=') return yes(a !== b);
    if (Object.hasOwn(numbers, op)) {
      const strange = [a, b].find((value) => !/^\s*[-+]?\d+\s*$/.test(value));
      if (strange === undefined) return yes(numbers[op](Number(a), Number(b)));
      ctx.err(`bash: ${name}: ${strange}: integer expected\n`);
      return 2;
    }
  }
  ctx.err('bash: test: tomuhle výrazu simulátor nerozumí\n');
  return 2;
}

/** Jedno nahrazení `s/staré/nové/g` jako funkce na řádek, nebo null, když mu simulátor nerozumí. Oddělovač se do vzoru píše se zpětným lomítkem. */
function substitution(text, extended) {
  const match = /^s([/|#,])((?:\\[^\n]|(?!\1)[^\\\n])*)\1((?:\\.|(?!\1)[^\\\n])*)\1(g?I?|Ig)$/s.exec(text ?? '');
  if (!match) return null;
  const [, mark, from, to, flags] = match;
  if (/\\[a-mo-su-zA-Z]/.test(to.replace(/\\\\/g, ''))) return null; // \U, \L a další převody
  const pattern = compile(from.replace(/\\(.)/gs, (all, char) => (char === mark ? char : all)), { extended, fold: flags.includes('I'), tabs: true });
  const missing = [...to.matchAll(/\\(.)/gs)].find(([, digit]) => Number(digit) > pattern.groups);
  if (missing) throw new PatternError(`skupina ${missing[0]} ve vzoru není`);
  // & a \1 v náhradě znamenají nalezený text, dolar nic zvláštního.
  const replaced = (shot) => to.replace(/\\(.)|&/gs, (all, char) => (char === undefined ? shot.text : /\d/.test(char) ? shot.group(char) : { n: '\n', t: '\t' }[char] ?? char));
  return (line) => {
    let made = '';
    let last = null;
    for (const shot of shots(pattern, line)) {
      made += shot.before + replaced(shot);
      last = shot;
      if (!flags.includes('g')) break;
    }
    return last ? made + last.after() : line;
  };
}

/** `2d` a `/vzor/d`: řádek zmizí. */
function deletion(text, extended) {
  const [, number, from] = /^(?:([1-9]\d*)|\/((?:\\[^\n]|[^\\/\n])+)\/)d$/.exec(text ?? '') ?? [];
  if (number) return (line, n) => (n === Number(number) ? null : line);
  if (!from) return null;
  const pattern = compile(from.replaceAll('\\/', '/'), { extended, tabs: true });
  return (line) => (matches(pattern, line) ? null : line);
}

/** Příkaz, který hledá podle vzoru. Vzor, který simulátor neumí, ohlásí a nic nezmění. */
export const patterned = (name, code, run) => (ctx, args) => {
  try {
    return run(ctx, args);
  } catch (error) {
    if (!(error instanceof PatternError)) throw error;
    ctx.err(`${name}: tenhle vzor simulátor nevezme: ${error.message}\n`);
    return code;
  }
};

/** Práce se soubory, která se povede celá, nebo je nechá přesně tak, jak byly. Vzor se totiž může odmítnout až na druhém z nich. `touched` jsou cesty, kterých se týká. */
function wholly(fs, work, touched = null) {
  const before = new Map((touched ?? Object.keys(fs)).filter((path) => fs[path]).map((path) => [path, [fs[path], { ...fs[path] }]]));
  try {
    return work();
  } catch (error) {
    for (const path of touched ?? Object.keys(fs)) if (!before.has(path)) delete fs[path];
    for (const [node, was] of before.values()) {
      for (const key of Object.keys(node)) if (!Object.hasOwn(was, key)) delete node[key];
      Object.assign(node, was);
    }
    throw error;
  }
}

function sed(ctx, args) {
  const expressions = [];
  const files = [];
  let extended = false;
  let inPlace = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-e') expressions.push(args[(i += 1)]);
    else if (args[i] === '-E' || args[i] === '-r') extended = true;
    else if (/^-i/.test(args[i])) inPlace = args[i].slice(2);
    else if (/^-./.test(args[i])) {
      ctx.err(`simulátor: sed neumí volbu ${args[i]}, nic se nezměnilo\n`);
      return 1;
    } else files.push(args[i]);
  }
  if (!expressions.length) expressions.push(files.shift());
  const work = expressions.map((text) => substitution(text, extended) ?? deletion(text, extended));
  if (expressions.some((text) => /^s([/|#,])\1/.test(text))) {
    ctx.err('sed: -e expression #1, char 0: no previous regular expression\n');
    return 1;
  }
  if (work.includes(null)) {
    ctx.err("sed: simulátor umí jen nahrazení a mazání řádků: sed -i 's/staré/nové/' soubor nebo sed -i '/slovo/d' soubor\n");
    return 1;
  }
  const change = (text, seen = 0) => text.split('\n').flatMap((line, i, all) => {
    const last = i === all.length - 1;
    if (last && !line) return [line];
    const made = work.reduce((now, step) => (now === null ? null : step(now, seen + i + 1)), line);
    return made !== null ? [made] : last ? [''] : [];
  }).join('\n');
  if (inPlace === null) {
    const read = inputs(ctx, 'sed', files);
    // Soubor bez konce řádku se s dalším neslepí.
    let seen = 0; // bez -i jsou všechny soubory jeden dlouhý text
    read.list.forEach(({ text }, i) => {
      ctx.out(change(text, seen) + (text && !text.endsWith('\n') && read.list.slice(i + 1).some((next) => next.text) ? '\n' : ''));
      seen += text.replace(/\n$/, '').split('\n').length;
    });
    return read.code && 2;
  }
  return wholly(ctx.fs, () => (files.length ? 2 : 1) * each(ctx, 'sed', files, (file) => {
    const before = ctx.read(file);
    const after = change(before);
    // Když nejde zapsat soubor, vrátí se i záloha, kterou by nová přepsala.
    wholly(ctx.fs, () => {
      if (inPlace) ctx.write(file + inPlace, before);
      ctx.write(file, after);
    }, [file, file + inPlace].map((name) => ctx.path(name)));
  }));
}

function help(ctx, args) {
  const known = args[0] && commandOf(ctx.S, args[0]);
  if (known) {
    ctx.out(`${args[0]} – ${known.help}\n`);
    return 0;
  }
  if (args[0]) {
    ctx.err(`K příkazu ${args[0]} tu nápověda není.\n`);
    return 1;
  }
  const names = commandNames(ctx.S, ctx.host).filter((n) => commandOf(ctx.S, n).help).sort();
  const rows = (game) => names.filter((n) => Boolean(commandOf(ctx.S, n).game) === game).map((n) => `  ${n.padEnd(17)}${commandOf(ctx.S, n).help}\n`).join('');
  ctx.out(`Tady na ${ctx.host} máš tyhle příkazy (podrobnosti: help příkaz):\n${rows(false)}\nA tyhle ovládají hru, ve skutečném Linuxu nejsou:\n${rows(true)}`);
  return 0;
}

/** Kolik řádků nebo znaků chce head a tail: obyčejné číslo, `-7` všechno kromě posledních sedmi, `+8` od osmého dál. */
function portion(name, items, wanted) {
  const [, sign, digits] = /^([+-]?)(\d+)$/.exec(wanted);
  const count = Number(digits);
  if (name === 'head') return sign === '-' ? items.slice(0, Math.max(0, items.length - count)) : items.slice(0, count);
  return sign === '+' ? items.slice(Math.max(0, count - 1)) : items.slice(Math.max(0, items.length - count));
}

const slice = (name) => (ctx, args) => {
  const found = reading(ctx, name, args, 'fFqv', 'nc', { '--follow': 'f' });
  if (!found) return 1;
  const { flags, values, words } = found;
  const wanted = values.c ?? values.n ?? '10';
  if (!/^[+-]?\d+$/.test(wanted)) {
    ctx.err(`${name}: invalid number of ${values.c === undefined ? 'lines' : 'bytes'}: '${wanted}'\n`);
    return 1;
  }
  const read = inputs(ctx, name, words, (file, folder) => (folder ? `error reading '${file}'` : `cannot open '${file}' for reading`));
  for (const { name: file, text } of read.list) {
    if ((read.list.length > 1 && !flags.has('q')) || flags.has('v')) ctx.out(`==> ${file} <==\n`);
    if (values.c !== undefined) ctx.out(portion(name, [...text], wanted).join(''));
    else {
      const part = portion(name, linesOf(text), wanted);
      if (part.length) ctx.out(`${part.join('\n')}\n`);
    }
  }
  if (flags.has('f') || flags.has('F')) ctx.err('(-f by dál čekalo na nové řádky, simulátor ukáže jen ty, co už tam jsou)\n');
  return read.code;
};

/** Rozdělí předlohu printf na text a místa pro hodnoty. Vrací null u tvaru, který simulátor neumí. */
function printfParts(template) {
  const text = template.replace(/\\([nt\\"])/g, (_, letter) => ({ n: '\n', t: '\t' })[letter] ?? letter);
  const parts = text.split(/(%%|%-?0?\d*[sd])/);
  return parts.some((part, i) => i % 2 === 0 && part.includes('%')) ? null : parts;
}

/** `printf` opakuje předlohu, dokud mu zbývají hodnoty. */
function printf(ctx, given) {
  const [template = '', ...values] = given[0] === '--' ? given.slice(1) : given;
  const parts = printfParts(template);
  if (!parts) {
    ctx.err('simulátor: printf umí jen %s, %d a %%\n');
    return 1;
  }
  let code = 0;
  const fill = (part) => {
    if (part === '%%') return '%';
    const [, left, zero, width, type] = /^%(-?)(0?)(\d*)([sd])$/.exec(part);
    let value = values.shift() ?? (type === 'd' ? '0' : '');
    if (type === 'd' && !/^[+-]?\d+$/.test(value)) {
      ctx.err(`bash: printf: ${value}: invalid number\n`);
      value = '0';
      code = 1;
    } else if (type === 'd') value = String(Number(value));
    const size = Math.min(Number(width), 200);
    return left ? value.padEnd(size) : value.padStart(size, zero && type === 'd' ? '0' : ' ');
  };
  const takes = parts.some((part, i) => i % 2 && part !== '%%');
  do ctx.out(parts.map((part, i) => (i % 2 ? fill(part) : part)).join('')); while (takes && values.length);
  return code;
}

/** `break` a `continue`, nepovinné číslo říká, kolika smyček se týká. */
const jump = (kind) => (ctx, args) => {
  if (!ctx.loops) {
    ctx.err(`bash: ${kind}: only meaningful in a \`for', \`while', or \`until' loop\n`);
    return 0;
  }
  throw new Jump(kind, Math.max(1, Number(args[0]) || 1));
};

const DATE_PARTS = {
  Y: (d) => String(d.getUTCFullYear()), m: (d) => String(d.getUTCMonth() + 1).padStart(2, '0'), d: (d) => String(d.getUTCDate()).padStart(2, '0'),
  H: (d) => String(d.getUTCHours()).padStart(2, '0'), M: (d) => String(d.getUTCMinutes()).padStart(2, '0'), S: (d) => String(d.getUTCSeconds()).padStart(2, '0'),
  F: (d) => d.toISOString().slice(0, 10), T: (d) => d.toISOString().slice(11, 19), s: (d) => String(Math.floor(d / 1000)), '%': () => '%',
};
function date(ctx, args) {
  const now = new Date(ctx.S.clock * 1000);
  const [format, ...rest] = args.filter((arg) => !['-u', '--utc'].includes(arg));
  const text = format?.startsWith('+') ? format.slice(1) : null;
  if ((format !== undefined && text === null) || rest.length || [...(text ?? '').matchAll(/%(.?)/g)].some(([, letter]) => !Object.hasOwn(DATE_PARTS, letter))) {
    ctx.err('simulátor: date umí jen tvar s %Y %m %d %H %M %S %F %T %s, třeba date +%F\n');
    return 1;
  }
  ctx.out(`${text === null ? `${stamp(ctx.S.clock)} UTC ${now.getUTCFullYear()}` : text.replace(/%(.)/g, (_, letter) => DATE_PARTS[letter](now))}\n`);
  return 0;
}

const say = (work) => (ctx, args) => {
  ctx.out(`${work(ctx, args)}\n`);
  return 0;
};

export const COMMANDS = {
  start: { game: true, help: 'zahájí misi', run: gameVerb('start') },
  dalsi: { game: true, help: 'po dokončené misi otevře další', run: gameVerb('dalsi') },
  vyber: { game: true, help: 'ukáže možnosti, když je z čeho vybírat; vyber 2 vezme druhou', run: gameVerb('vyber') },
  spat: { game: true, help: 'půjdeš spát a hra poběží osm hodin bez tebe', run: gameVerb('spat') },
  okno: { game: true, help: 'přepne na druhé okno terminálu: okno 2', run: (ctx) => { ctx.err('okno: napiš okno 1, nebo okno 2\n'); return 1; } },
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
      const found = reading(ctx, 'cat', args, 'n');
      if (!found) return 1;
      const read = inputs(ctx, 'cat', found.words);
      const text = read.list.map((file) => file.text).join('');
      const shown = found.flags.has('n') ? linesOf(text).map((line, row) => `${String(row + 1).padStart(6)}  ${line}\n`).join('') : text;
      ctx.out(shown && !shown.endsWith('\n') && !ctx.toFile ? `${shown}\n` : shown); // v terminálu, ať výzva začne na novém řádku
      return read.code;
    },
  },
  less: { help: 'totéž po stránkách (tady vypíše vše)', run: (ctx, args) => COMMANDS.cat.run(derive(ctx, { err: (text) => ctx.err(text.replace(/^cat: /, '')) }), args.filter((arg) => !/^[-+]/.test(arg))) },
  more: { help: '', run: (ctx, args) => COMMANDS.less.run(ctx, args) },
  head: { help: 'začátek souboru; -n 5 počet řádků', run: slice('head') },
  tail: { help: 'konec souboru, u logů to nejčerstvější; -n 20', run: slice('tail') },
  grep: {
    help: 'vybere řádky s hledaným textem; -i bez ohledu na velikost, -r ve složce, -v opak',
    run: patterned('grep', 2, (ctx, args) => {
      const asked = reading(ctx, 'grep', args, 'EFGivnclqrRowxhHs', 'eABCm', { '--ignore-case': 'i', '--invert-match': 'v', '--recursive': 'r', '--count': 'c', '--line-number': 'n', '--quiet': 'q', '--extended-regexp': 'E', '--fixed-strings': 'F', '--only-matching': 'o', '--word-regexp': 'w' });
      if (!asked) return 2;
      const { flags, values, words, twice } = asked;
      const sizes = ['A', 'B', 'C', 'm'].filter((flag) => flags.has(flag) && !/^\d+$/.test(values[flag] ?? ''));
      if (sizes.length) {
        ctx.err(`grep: ${values[sizes[0]] ?? ''}: invalid ${sizes[0] === 'm' ? 'max count' : 'context length argument'}\n`);
        return 2;
      }
      if (['E', 'F', 'G'].filter((flag) => flags.has(flag)).length > 1) {
        ctx.err('grep: conflicting matchers specified\n');
        return 2;
      }
      if (twice.has('e')) {
        ctx.err("simulátor: grep bere jen jedno -e, víc možností napiš grep -E 'jedna|druhá'\n");
        return 2;
      }
      const text = values.e ?? words.shift();
      if (text === undefined) {
        ctx.err('usage: grep text soubor\n');
        return 2;
      }
      const pattern = compile(text, { extended: flags.has('E'), fold: flags.has('i'), plain: flags.has('F') });
      const whole = flags.has('x') ? 'x' : flags.has('w') ? 'w' : '';
      const fits = (line) => (whole ? !shots(pattern, line, whole).next().done : matches(pattern, line));
      const deep = flags.has('r') || flags.has('R');
      const calm = flags.has('s') ? derive(ctx, { err: () => {} }) : ctx; // -s mlčí o souborech, které nejdou přečíst
      let shut = false;
      let folders = 0;
      const files = deep
        ? (words.length ? words : ['.']).flatMap((w) => {
          if (look(ctx, w).node?.t !== 'd') return [w]; // chybu vypíše čtení
          folders += 1;
          const root = ctx.path(w);
          // Cesta se vypisuje tak, jak ji hráč zadal.
          const shown = (path) => (path === root ? w : `${words.length ? `${w.replace(/\/+$/, '')}/` : ''}${path.slice(root === '/' ? 1 : root.length + 1)}`);
          const inside = vfs.walk(ctx.fs, root, ctx.user);
          for (const path of inside.denied) calm.err(`grep: ${shown(path)}: Permission denied\n`);
          shut ||= inside.denied.length > 0;
          return inside.found.filter((path) => ctx.fs[path].t === 'f').map((path) => shown(path).replace(/^-$/, './-')); // samotná pomlčka by znamenala rouru
        })
        : words;
      const read = folders && !files.length ? { list: [], code: 0 } : inputs(calm, 'grep', files); // prázdná složka není vstup z roury
      const many = files.length > 1 || folders > 0;
      const naming = [...flags].filter((flag) => flag === 'h' || flag === 'H').at(-1);
      const around = { before: Number(values.B ?? values.C ?? 0), after: Number(values.A ?? values.C ?? 0) };
      const parted = ['A', 'B', 'C'].some((flag) => flags.has(flag)); // skupiny řádků odděluje --
      let found = 0;
      let printed = false;
      for (const { name: file, text: content } of read.list) {
        const name = file === '' || file === '-' ? '(standard input)' : file === './-' && !words.length ? '-' : file;
        const all = linesOf(content);
        const hits = [];
        for (let i = 0; i < all.length && hits.length < (values.m ?? Infinity); i += 1) if (fits(all[i]) !== flags.has('v')) hits.push(i);
        found += hits.length;
        const label = (naming ? naming === 'H' : many) ? name : null;
        const row = (i, text_, mark = ':') => `${label === null ? '' : label + mark}${flags.has('n') ? `${i + 1}${mark}` : ''}${text_}\n`;
        if (flags.has('q')) continue;
        if (flags.has('l')) ctx.out(hits.length ? `${name}\n` : '');
        else if (flags.has('c')) ctx.out(`${label === null ? '' : `${label}:`}${hits.length}\n`);
        else {
          let shown = -1;
          for (const i of hits) {
            const from = Math.max(shown + 1, i - around.before);
            if (parted && printed && (shown < 0 || from > shown + 1)) ctx.out('--\n');
            printed = true;
            if (flags.has('o')) {
              if (!flags.has('v')) for (const shot of shots(pattern, all[i], whole)) if (shot.text) ctx.out(row(i, shot.text));
              shown = Math.min(all.length - 1, i + around.after);
            } else for (let n = from; n <= Math.min(all.length - 1, Math.max(i + around.after, shown)); n += 1) {
              ctx.out(row(n, all[n], hits.includes(n) ? ':' : '-'));
              shown = n;
            }
          }
        }
      }
      if ((read.code || shut) && !(found && flags.has('q'))) return 2;
      return found ? 0 : 1;
    }),
  },
  wc: {
    help: 'spočítá řádky (-l), slova a znaky',
    run: (ctx, args) => {
      const asked = reading(ctx, 'wc', args, 'lwcm');
      if (!asked) return 1;
      const { flags, words } = asked;
      const read = inputs(ctx, 'wc', words);
      const rows = [];
      let size = 0;
      for (const { name, text } of read.list) {
        const lines = (text.match(/\n/g) ?? []).length;
        const count = text.split(/\s+/).filter(Boolean).length;
        const bytes = name && name !== '-' ? vfs.sizeOf(look(ctx, name).node) : new TextEncoder().encode(text).length;
        const parts = [['l', lines], ['w', count], ['m', [...text].length], ['c', bytes]].filter(([flag]) => (flags.size ? flags.has(flag) : flag !== 'm'));
        rows.push([...parts.map(([, value]) => value), name]);
        size += bytes;
      }
      if (words.length > 1) rows.push([...rows[0]?.slice(0, -1).map((_, at) => rows.reduce((sum, row) => sum + row[at], 0)) ?? [0], 'total']);
      const width = words.length > 1 ? String(size).length : 1;
      for (const row of rows) ctx.out(`${row.slice(0, -1).map((value) => String(value).padStart(width)).join(' ')}${row.at(-1) ? ` ${row.at(-1)}` : ''}\n`);
      return read.code;
    },
  },
  sort: {
    help: 'seřadí řádky; -r obráceně, -n podle čísel, -h podle velikostí',
    run: (ctx, args) => {
      const asked = reading(ctx, 'sort', args, 'rnhu', '', { '--reverse': 'r', '--numeric-sort': 'n', '--human-numeric-sort': 'h', '--unique': 'u' });
      if (!asked) return 2;
      const { flags, words } = asked;
      const read = inputs(ctx, 'sort', words, (file) => `cannot read: ${file}`);
      // Předponě K, M a G rozumí jen -h. Pro -n je 10K obyčejná desítka.
      const size = (line) => {
        const match = /^\s*(-?[\d.]+)([KMGT]?)/.exec(line);
        return match ? Number(match[1]) * (flags.has('h') ? 1024 ** ' KMGT'.indexOf(match[2] || ' ') : 1) : 0;
      };
      const lines = read.list.flatMap(({ text }) => linesOf(text));
      lines.sort(flags.has('n') || flags.has('h') ? (a, b) => size(a) - size(b) : (a, b) => a.localeCompare(b, 'en'));
      if (flags.has('r')) lines.reverse();
      if (lines.length) ctx.out(`${(flags.has('u') ? [...new Set(lines)] : lines).join('\n')}\n`);
      return read.code;
    },
  },
  sed: { help: "nahradí text: sed -i 's/staré/nové/' soubor", run: patterned('sed', 1, sed) },
  echo: {
    help: 'vypíše text; s > soubor ho zapíše',
    run: (ctx, args) => {
      const first = args.findIndex((arg) => !/^-[neE]+$/.test(arg));
      const letters = args.slice(0, first < 0 ? args.length : first).join('');
      const escapes = letters.lastIndexOf('e') > letters.lastIndexOf('E');
      const text = first < 0 ? '' : args.slice(first).join(' ');
      ctx.out((escapes ? text.replace(/\\([\\nt])/g, (all, letter) => ({ n: '\n', t: '\t' })[letter] ?? letter) : text) + (letters.includes('n') ? '' : '\n'));
      return 0;
    },
  },
  printf: {
    help: '',
    run: printf,
  },
  tee: {
    help: 'zapíše vstup roury do souboru; -a přidá na konec',
    run: (ctx, args) => {
      const found = strict(ctx, 'tee', args, 'a');
      if (!found) return 1;
      if (ctx.stdin === null) {
        ctx.err('simulátor: tee by teď čekal, co napíšeš na klávesnici. To tady nejde, pošli mu text rourou; nic se nezměnilo\n');
        return 1;
      }
      ctx.out(ctx.stdin ?? '');
      return found.words.length ? each(ctx, 'tee', found.words, (word) => {
        ctx.write(word, ctx.stdin ?? '', { append: found.flags.has('a') });
      }) : 0;
    },
  },
  touch: {
    help: 'založí prázdný soubor',
    run: (ctx, args) => {
      const found = strict(ctx, 'touch', args, '');
      return found ? each(ctx, 'touch', found.words, (word) => {
        const { node, problem } = look(ctx, word);
        if (problem && problem !== MISSING) throw new vfs.FsError(problem);
        if (!node) ctx.write(word, '');
      }) : 1;
    },
  },
  mkdir: {
    help: 'založí složku; -p i s nadřazenými',
    run: (ctx, args) => {
      const found = strict(ctx, 'mkdir', args, 'pv', 'm');
      if (!found) return 1;
      const mode = found.values.m === undefined ? null : vfs.chmodMode(0o755, found.values.m, true);
      if (found.values.m !== undefined && mode === null) {
        ctx.err(`mkdir: invalid mode '${found.values.m}'\n`);
        return 1;
      }
      return each(ctx, 'mkdir', found.words, (word) => {
        if (!word || (!word.startsWith('/') && !ctx.fs[ctx.cwd])) throw new vfs.FsError(MISSING); // i když složku, ve které stojíš, někdo smazal
        let path = ctx.path(word);
        const before = { ...ctx.fs };
        if (found.flags.has('p')) path = vfs.mkdirs(ctx.fs, path, ctx.user);
        else vfs.mkdir(ctx.fs, path, ctx.user);
        if (mode !== null && !before[path]) ctx.fs[path].m = mode;
      }, (word) => `cannot create directory ‘${found.flags.has('p') ? firstMissing(ctx, word) : word}’`);
    },
  },
  rmdir: {
    help: 'smaže prázdnou složku',
    run: (ctx, args) => {
      const found = strict(ctx, 'rmdir', args, 'v');
      return found ? each(ctx, 'rmdir', found.words, (word) => {
        const path = ctx.path(word);
        if (/(?:^|\/)\.\/*$/.test(word)) throw new vfs.FsError('Invalid argument');
        if (existing(ctx, word).t !== 'd') throw new vfs.FsError('Not a directory');
        if (vfs.children(ctx.fs, path).length) throw new vfs.FsError('Directory not empty');
        vfs.remove(ctx.fs, path, ctx.user);
      }, (word) => `failed to remove '${word}'`) : 1;
    },
  },
  rm: { help: 'smaže soubor; -r i složku. Koš tu není', run: removeFiles },
  cp: { help: 'zkopíruje; -r složku', run: copyMove('cp') },
  mv: { help: 'přesune nebo přejmenuje', run: copyMove('mv') },
  chmod: {
    help: 'změní práva; chmod +x soubor dá právo ke spuštění',
    run: (ctx, args) => {
      // `chmod -x soubor` není volba, ale zápis práv. Za -- už je i `-x` jméno souboru.
      const end = args.indexOf('--');
      const isMode = (arg, i) => /^-[rwxX]+$/.test(arg) && (end < 0 || i < end);
      const found = strict(ctx, 'chmod', args.filter((arg, i) => !isMode(arg, i)), 'Rv');
      if (!found) return 1;
      const words = [...args.filter(isMode), ...found.words];
      const mode = words.shift();
      if (mode === undefined || vfs.chmodMode(0, mode) === null) {
        ctx.err(mode === undefined ? 'chmod: missing operand\n' : `chmod: invalid mode: '${mode}'\n`);
        return 1;
      }
      return each(ctx, 'chmod', words, (word) => {
        existing(ctx, word);
        const closed = []; // složky, do kterých se po změně práv už nedostane ani ten, kdo je zavřel
        let shut = false;
        for (const key of owned(ctx, word, found.flags.has('R'))) {
          if (closed.some((folder) => key.startsWith(`${folder}/`))) shut = true;
          else if (ctx.user !== 'root' && ctx.fs[key].o !== ctx.user) throw new vfs.FsError('Operation not permitted');
          else {
            const node = ctx.fs[key];
            node.m = vfs.chmodMode(node.m, mode, node.t === 'd');
            if (found.flags.has('R') && node.t === 'd' && !(vfs.can(node, ctx.user, 1, ctx.fs) && vfs.can(node, ctx.user, 4, ctx.fs))) closed.push(key);
          }
        }
        if (shut) throw new vfs.FsError('Permission denied');
      });
    },
  },
  chown: {
    help: 'změní vlastníka (jen se sudo)',
    run: (ctx, args) => {
      const found = strict(ctx, 'chown', args, 'Rv');
      if (!found) return 1;
      const [who = '', ...words] = found.words;
      const owner = who.split(':')[0];
      if (ctx.user !== 'root') {
        ctx.err('chown: Operation not permitted\n');
        return 1;
      }
      if (owner && !['root', ctx.H.user].includes(owner)) {
        ctx.err(`chown: invalid user: '${who}'\n`);
        return 1;
      }
      return each(ctx, 'chown', words, (word) => {
        existing(ctx, word);
        for (const key of owned(ctx, word, found.flags.has('R'))) ctx.fs[key].o = owner || ctx.fs[key].o;
      });
    },
  },
  truncate: {
    help: 'nastaví velikost souboru; truncate -s 0 soubor ho vyprázdní',
    run: (ctx, args) => {
      const found = strict(ctx, 'truncate', args, '', 's');
      if (!found) return 1;
      if (found.values.s !== '0') {
        ctx.err('truncate: simulátor umí jen truncate -s 0 soubor\n');
        return 1;
      }
      return each(ctx, 'truncate', found.words, (word) => void ctx.write(word, ''));
    },
  },
  nano: { help: 'otevře soubor v editoru', run: editor },
  vi: { help: '', run: editor },
  vim: { help: '', run: editor },
  whoami: { help: 'pod jakým uživatelem pracuješ', run: say((ctx) => ctx.user) },
  id: { help: '', run: say((ctx) => (ctx.user === 'root' ? 'uid=0(root) gid=0(root)' : `uid=1000(${ctx.user}) gid=1000(${ctx.user}) groups=1000(${ctx.user}),27(sudo)`)) },
  hostname: {
    help: 'na kterém stroji jsi; -I ukáže jeho adresy',
    run: (ctx, args) => {
      const [flag] = args;
      if (args.length > 1 || (flag && !['-I', '-f', '-s'].includes(flag))) {
        ctx.err('simulátor: hostname umí jen -I, -f a -s, nic se nezměnilo\n');
        return 1;
      }
      ctx.out(`${flag === '-I' ? [ctx.H.ip, ctx.H.priv].filter(Boolean).join(' ') : ctx.host}\n`);
      return 0;
    },
  },
  uname: { help: '', run: say((ctx, args) => (args.includes('-a') ? `Linux ${ctx.host} 6.8.0-60-generic x86_64 GNU/Linux` : 'Linux')) },
  date: { help: 'datum a čas; date +%F jen datum', run: date },
  sleep: {
    help: 'počká zadaný počet sekund (ve hře uteče hned)',
    run: (ctx, args) => {
      const match = /^(\d+)([smh]?)$/.exec(args[0] ?? '');
      if (!match) {
        ctx.err('sleep: missing operand\n');
        return 1;
      }
      const seconds = Number(match[1]) * { '': 1, s: 1, m: 60, h: 3600 }[match[2]];
      if (seconds > 86400) {
        ctx.err('simulátor: sleep čeká nejvýš jeden den, tedy 86400 sekund\n');
        return 1;
      }
      ctx.S.clock += seconds;
      return 0;
    },
  },
  break: { help: '', run: jump('break') },
  continue: { help: '', run: jump('continue') },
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
      // Počet se spočítá předem: přičítání by se u obrovských čísel nehnulo z místa.
      const count = Math.floor((to - from) / step) + 1;
      if (!numbers.length || numbers.length > 3 || !numbers.every(Number.isSafeInteger) || !step || count > 1000) {
        ctx.err('seq: simulátor umí celá čísla a nejvýš tisíc řádků\n');
        return 1;
      }
      const width = flags.has('w') ? Math.max(String(from).length, String(to).length) : 0;
      for (let i = 0; i < count; i += 1) ctx.out(`${String(from + i * step).padStart(width, '0')}\n`);
      return 0;
    },
  },
  export: {
    help: 'předá proměnnou i skriptům, které spustíš',
    run: (ctx, args) => {
      let code = 0;
      for (const arg of args) {
        const [, name, value] = /^([A-Za-z_]\w*)(?:=(.*))?$/s.exec(arg) ?? [];
        if (name) {
          if (value !== undefined) ctx.env[name] = value;
          ctx.exported.add(name);
        } else {
          ctx.err(`bash: export: \`${arg}': not a valid identifier\n`);
          code = 1;
        }
      }
      if (!args.length) ctx.out(Object.entries(environment(ctx)).map(([name, value]) => `declare -x ${name}="${value}"\n`).join(''));
      return code;
    },
  },
  env: {
    help: '',
    run: (ctx, args) => {
      const at = args.findIndex((arg) => !/^\w+=/.test(arg));
      const own = Object.fromEntries((at < 0 ? args : args.slice(0, at)).map((arg) => [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]));
      const inner = derive(ctx, { env: { __proto__: null, ...environment(ctx), ...own }, exported: new Set([...ctx.exported, ...Object.keys(own)]), mode: null });
      if (at < 0) return void ctx.out(Object.entries(inner.env).map(([k, v]) => `${k}=${v}\n`).join(''));
      const code = execute(inner, args.slice(at));
      if (inner.mode) ctx.mode = inner.mode;
      return code;
    },
  },
  set: {
    help: 've skriptu: set -euo pipefail zastaví skript při první chybě',
    run: (ctx, args) => {
      const found = {};
      if (shellOptions(ctx, 'set', args, found) < 0) return 2;
      if (!ctx.scripted) delete found.n; // v otevřeném terminálu ji bash nebere, jinak by už nic nespustil
      Object.assign(ctx.options, found);
      return 0;
    },
  },
  exec: {
    help: '',
    run: (ctx, args) => {
      if (!args.length) return 0;
      const code = execute(ctx, args);
      if (ctx.scripted && !ctx.mode) throw new Exit(code); // program nahradil skript, zbytek se nepustí
      return code;
    },
  },
  bash: {
    help: 'spustí skript: bash skript.sh',
    run: (ctx, args) => {
      const options = {};
      const at = shellOptions(ctx, 'bash', args, options, 'cls');
      if (at < 0) return 2;
      const [file, ...rest] = args.slice(at);
      /** Text z roury nebo z -c. Když je opsaný ze souboru, je to pořád spuštěný skript; smyčka napsaná rovnou do řádku ne. */
      const inline = (run, text, name, own) => {
        const work = () => runScript(run, text, name, own, options);
        const saved = Object.values(ctx.fs).some((node) => node.t === 'f' && node.c.trim() === text.trim());
        const flags = Object.keys(SHELL_OPTIONS).filter((flag) => flag.length === 1 && options[flag]).map((flag) => `-${flag}`);
        return saved ? recorded(ctx, ['bash', ...flags, ...(options.pipefail ? ['-o', 'pipefail'] : []), '-c', text, name, ...own], work) : work();
      };
      if ((!file || options.s) && ctx.stdin !== null) return inline(derive(ctx, { stdin: '' }), ctx.stdin, 'bash', args.slice(at));
      if (!file) {
        ctx.err('bash: v shellu už jsi; na skript napiš bash skript.sh\n');
        return 1;
      }
      if (options.c) return inline(ctx, file, rest[0] ?? 'bash', rest.slice(1));
      const { node, problem } = look(ctx, file);
      const wrong = problem ?? (node.t === 'd' ? 'Is a directory' : vfs.can(node, ctx.user, 4, ctx.fs) ? node.bin && 'cannot execute binary file' : 'Permission denied');
      if (wrong) {
        ctx.err(`bash: ${file}: ${wrong}\n`);
        return wrong === MISSING ? 127 : 126;
      }
      return runFile(ctx, file, rest, options, args.slice(0, at));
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
      if (ctx.toFile) ctx.err('nohup: ignoring input\n');
      else {
        // Výstup, který by šel do terminálu, končí v nohup.out: v téhle složce, a když do ní nejde psát, tak v domovské.
        const file = [ctx.path('nohup.out'), `${ctx.home}/nohup.out`].find((path) => {
          try {
            const known = ctx.fs[path];
            const node = vfs.write(ctx.fs, path, '', ctx.user, { append: true });
            if (!known) delete node.mine;
            return true;
          } catch (error) {
            if (!(error instanceof vfs.FsError)) throw error;
            return false;
          }
        });
        if (!file) {
          ctx.err("nohup: failed to open 'nohup.out': Permission denied\n");
          return 125;
        }
        ctx.err("nohup: ignoring input and appending output to 'nohup.out'\n");
        inner.toFile = true;
        const opened = ctx.fs[file]; // smazaný soubor má program pořád otevřený
        inner.emit = (kind, text) => {
          if (kind === 'err') ctx.emit(kind, text);
          else opened.c = (opened.c + text).slice(-vfs.TEXT_LIMIT);
        };
      }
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
    run: (ctx, args) => {
      const all = /[aAxe]/.test(args.join(''));
      if (all) sawDown(ctx);
      ctx.out('USER       PID %CPU COMMAND\n');
      for (const [user, pid, cpu, cmd] of processes(ctx).filter(([, , , cmd]) => all || cmd === '-bash')) ctx.out(`${user.padEnd(8)} ${String(pid).padStart(5)} ${cpu.padStart(4)} ${cmd}\n`);
      if (!all) ctx.err('(jen procesy tvého terminálu, všechny ukáže ps aux)\n');
      return 0;
    },
  },
  pgrep: {
    help: 'najde číslo procesu podle jména; -a ukáže celý příkaz',
    run: (ctx, args) => {
      const { flags, words } = split(args);
      if (!words[0]) {
        ctx.err('pgrep: no matching criteria specified\n');
        return 2;
      }
      const rows = processes(ctx).filter(([, , , cmd]) => cmd !== '-bash' && matching(cmd, words[0], flags));
      // Tady odpovídá i návratový kód, takže hledání platí, i když výpis nikdo neviděl.
      if (matching('./krypta-server --port 8080', words[0], flags)) sawDown(derive(ctx, { muted: false }));
      for (const [, pid, , cmd] of rows) ctx.out(`${pid}${flags.has('a') || flags.has('l') ? ` ${cmd}` : ''}\n`);
      return rows.length ? 0 : 1;
    },
  },
  kill: {
    help: 'ukončí proces podle čísla; -9 natvrdo, až když nic jiného nepomůže',
    run: (ctx, args) => {
      const wanted = signalOf(ctx, 'kill', args, '');
      if (!wanted) return 1;
      if (!wanted.words.length) ctx.err('kill: usage: kill [-9] číslo procesu\n');
      return wanted.words.reduce((code, pid) => {
        const proc = ctx.H.procs.find((p) => String(p.pid) === pid);
        if (proc) return killer(ctx, [proc], wanted.signal) || code;
        ctx.err(/^\d+$/.test(pid) ? `bash: kill: (${pid}) - No such process\n` : `bash: kill: ${pid}: arguments must be process or job IDs\n`);
        return 1;
      }, wanted.words.length ? 0 : 2);
    },
  },
  pkill: {
    help: 'ukončí procesy podle jména',
    run: (ctx, args) => {
      const wanted = signalOf(ctx, 'pkill', args, 'fx');
      if (!wanted) return 2;
      const found = ctx.H.procs.filter((p) => wanted.words[0] && matching(p.cmd, wanted.words[0], wanted.flags));
      return found.length ? killer(ctx, found, wanted.signal) : 1;
    },
  },
  killall: { help: '', run: (ctx, args) => COMMANDS.pkill.run(ctx, ['-x', ...args]) },
  top: {
    help: 'zatížení a nejnáročnější procesy',
    run: (ctx) => {
      sawLoad(ctx);
      sawDown(ctx);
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
      const minutes = Math.floor((ctx.S.clock - (ctx.H.booted ?? START_CLOCK - 86400)) / 60);
      const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
      const time = hours ? `${hours}:${String(rest).padStart(2, '0')}` : `${rest} min`;
      ctx.out(` ${stamp(ctx.S.clock).slice(7)} up ${days ? `${days} day${days > 1 ? 's' : ''}, ` : ''}${time}, load average: ${(load * 2).toFixed(2)}, ${(load * 1.9).toFixed(2)}, ${(load * 1.6).toFixed(2)}\n`);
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
      if (percent >= 95 && ctx.muted !== true) ctx.S.facts[`disk:${ctx.host}`] = true;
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
        const { node, problem } = look(ctx, word);
        if (!node) {
          ctx.err(`du: cannot access '${word}': ${problem}\n`);
          code = 1;
          continue;
        }
        const { found, denied } = vfs.walk(ctx.fs, path, ctx.user);
        for (const closed of denied) {
          ctx.err(`du: cannot read directory '${closed}': Permission denied\n`);
          code = 1;
        }
        const total = (p) => found.filter((key) => key === p || key.startsWith(p === '/' ? '/' : `${p}/`)).reduce((sum, key) => sum + vfs.sizeOf(ctx.fs[key]), 0);
        const show = (p, label) => {
          bigLog(ctx, ctx.fs[p]);
          ctx.out(`${flags.has('h') ? vfs.human(total(p)) : Math.ceil(total(p) / 1024)}\t${label}\n`);
        };
        if (!flags.has('s')) for (const p of found) if (p !== path && (ctx.fs[p].t === 'd' || flags.has('a'))) show(p, p);
        show(path, word);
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
      let sized = false;
      for (let i = first === -1 ? args.length : first; i < args.length; i += 1) {
        const value = args[i + 1];
        const size = /^([+-]?)(\d+)([ckMG]?)$/.exec(value ?? '');
        if (args[i] === '-type' && ['f', 'd'].includes(value)) tests.push((path, node) => node.t === value);
        else if (args[i] === '-name' && value) {
          tests.push((path) => vfs.matches(value, vfs.base(path)));
        } else if (args[i] === '-size' && size) {
          sized = true;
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
        const { node: top, problem } = look(ctx, root);
        if (!top) {
          ctx.err(`find: ‘${root}’: ${problem}\n`);
          code = 1;
          continue;
        }
        const { found, denied } = vfs.walk(ctx.fs, start, ctx.user);
        for (const closed of denied) {
          ctx.err(`find: ‘${closed}’: Permission denied\n`);
          code = 1;
        }
        for (const path of found) {
          const node = ctx.fs[path];
          if (!tests.every((ok) => ok(path, node))) continue;
          if (sized) bigLog(ctx, node);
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
      // Volba -i smí mít filtr připojený i jako další slovo: -i :8080, -iTCP:8080. Za -i bez filtru nic není.
      const asked = args.filter((arg) => !/^-(n|P|nP|Pn|sTCP:LISTEN)$/.test(arg)).join('');
      const [, net, port] = /^(-i)(?:tcp)?(?::(\d+))?$/i.exec(asked) ?? [];
      if (asked && asked !== '+L1' && !net) {
        ctx.err('simulátor: lsof umí samotné lsof, lsof +L1, lsof -i a lsof -i :8080\n');
        return 1;
      }
      const rows = [];
      if (asked === '+L1') {
        if (app && ctx.H.leaked) rows.push([app.pid, app.user, ctx.H.leaked, `${app.log} (deleted)`]);
      } else if (!port || Number(port) === (app?.port ?? PORT)) {
        sawDown(ctx);
        if (app && !net) rows.push([app.pid, app.user, ctx.H.leaked || ctx.fs[app.log]?.size, `${app.log}${ctx.H.leaked ? ' (deleted)' : ''}`]);
        if (app) rows.push([app.pid, app.user, 0, `TCP ${app.bind}:${app.port} (LISTEN)`]);
      }
      if (!rows.length) return 1;
      ctx.out('COMMAND        PID USER       SIZE NAME\n');
      for (const [pid, user, size, name] of rows) ctx.out(`krypta-serv ${String(pid).padStart(6)} ${user.padEnd(6)} ${String(size ? vfs.human(size) : '-').padStart(8)} ${name}\n`);
      return 0;
    },
  },
  reboot: { help: 'restartuje celý server: sudo reboot', on: servers, run: restartServer },
  systemctl: { help: 'řídí služby: status, start, stop, restart, enable, daemon-reload', on: servers, run: systemctl },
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
