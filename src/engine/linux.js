// Server očima kurzu Linux: účty a skupiny, práva, procesy a služby. Výpisy odpovídají Ubuntu 24.04 (coreutils 9.4, procps 4.0.4, shadow 4.13, systemd 255).
// Co lekce nepotřebují, to příkazy odmítnou a nic nezmění.
import * as vfs from './fs.js';
import { GROUP, PASSWD, groupOf, groups, groupsOf, umask, userOf, users } from './accounts.js';
import { COMMANDS, each, landing, patterned, reading, signalOf, strict } from './commands.js';
import { each as every, fits, nullable, optional } from './course-save.js';
import { compile, matches } from './regex.js';
import { journal, loadUnit, parseUnit, stopProcess, systemctl as control, unitFile, wordsOf } from './services.js';
import { derive, execute, look, noEntry } from './shell.js';
import { noteSeen, stamp } from './world.js';

const SHADOW = '/etc/shadow';
const UNITS = '/etc/systemd/system';
const refuse = (ctx, text, code = 1) => {
  ctx.err(`${text}\n`);
  return code;
};
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Klíč, pod kterým kurz najde, co hráč viděl jen v tomhle kroku. */
export const inStep = (S, key) => `${S.course.step}|${key}`;
function remember(S, key, text) {
  noteSeen(S, key, text);
  if (S.course) noteSeen(S, inStep(S, key), text);
}
/** Příkaz, jehož výpis si kurz zapamatuje pod `jméno:stroj`. Počítají se i chyby. */
const noted = (name, run) => (ctx, args) => {
  let text = '';
  const inner = derive(ctx, { emit(kind, value) { text += value; ctx.emit(kind, value); } });
  const code = run(inner, args);
  if (inner.mode) ctx.mode = inner.mode;
  remember(ctx.S, `${name}:${ctx.host}`, text);
  return code;
};

// ---------------------------------------------------------------- soubory

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const twoDigits = (n) => String(n).padStart(2, '0');
/** Čas změny jako v `ls -l`: poslední půlrok s hodinou, starší s rokem. */
function changed(node, clock) {
  const at = node.at ?? clock;
  const d = new Date(at * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${clock - at < 15778476 ? `${twoDigits(d.getUTCHours())}:${twoDigits(d.getUTCMinutes())}` : ` ${d.getUTCFullYear()}`}`;
}
/** Doplní čas všemu, co se od minula změnilo. Volá se vždycky dřív, než se hodiny pohnou. Nový soubor změní i čas své složky. */
export function tick({ hosts, clock }) {
  for (const { fs } of Object.values(hosts)) for (const [path, node] of Object.entries(fs)) {
    if (node.at === undefined && fs[vfs.parent(path)]) fs[vfs.parent(path)].at = clock;
    node.at ??= clock;
  }
}
const inside = (folder, name) => `${folder === '/' ? '' : folder}/${name}`;
const blocks = (node) => (node.t === 'd' ? 4 : Math.ceil(vfs.sizeOf(node) / 4096) * 4);

/** Zarovnané řádky `ls -l`. Šířky sloupců se řídí nejdelší hodnotou. */
function details(ctx, items, human) {
  const cells = items.map(({ name, node, path }) => {
    if (!node) return [`${ctx.fs[path]?.t === 'd' ? 'd' : '-'}?????????`, '?', '?', '?', '?', '           ?', name];
    const links = node.t === 'd' ? 2 + vfs.children(ctx.fs, path).filter((one) => ctx.fs[inside(path, one)].t === 'd').length : 1;
    const size = vfs.sizeOf(node);
    return [vfs.modeText(node), String(links), node.o, groupOf(ctx.fs, node), human ? vfs.human(size) : String(size), changed(node, ctx.S.clock), name];
  });
  const width = (at) => Math.max(...cells.map((row) => row[at].length));
  const [links, owner, group, size] = [1, 2, 3, 4].map(width);
  return cells.map((row) => `${row[0]} ${row[1].padStart(links)} ${row[2].padEnd(owner)} ${row[3].padEnd(group)} ${row[4].padStart(size)} ${row[5]} ${row[6]}\n`);
}

function list(ctx, args) {
  const found = reading(ctx, 'ls', args, 'laAdh1F', '', { '--all': 'a', '--almost-all': 'A', '--human-readable': 'h', '--directory': 'd' });
  if (!found) return 2;
  const { flags } = found;
  tick(ctx.S);
  const words = found.words.length ? [...found.words].sort(byCode) : ['.'];
  const [files, folders] = [[], []];
  let code = 0;
  const fail = (text) => { code = refuse(ctx, `ls: ${text}`, 2); };
  for (const word of words) {
    const { node, problem } = look(ctx, word);
    if (!node) fail(`cannot access '${word}': ${problem}`);
    else (node.t === 'd' && !flags.has('d') ? folders : files).push({ name: word, node, path: ctx.path(word) });
  }
  const show = (items) => {
    const odd = ({ name }) => ctx.tty && /[\s'"$*?]/.test(name);
    const spaced = items.some(odd); // jméno s mezerou je v apostrofech a ostatní se o ně odsadí
    const named = items.map((item) => {
      const name = odd(item) ? `'${item.name}'` : (spaced ? ' ' : '') + item.name;
      return { ...item, name: name + (flags.has('F') && item.node ? (item.node.t === 'd' ? '/' : item.node.m & 0o111 ? '*' : '') : '') };
    });
    const rows = flags.has('l') ? details(ctx, named, flags.has('h')) : named.map(({ name }) => `${name}\n`);
    ctx.out(flags.has('l') || flags.has('1') || !ctx.tty || !named.length ? rows.join('') : `${named.map(({ name }) => name).join('  ')}\n`);
    return rows.join('');
  };
  if (files.length) remember(ctx.S, `ls:${ctx.host}`, show(files)); // vypsané jednotlivě, i složky s volbou -d
  folders.forEach(({ name: word, node, path }, index) => {
    if (!vfs.can(node, ctx.user, 4, ctx.fs)) return fail(`cannot open directory '${word}': Permission denied`);
    if (words.length > 1) ctx.out(`${files.length || index ? '\n' : ''}${word}:\n`);
    const hidden = flags.has('a') || flags.has('A');
    const names = [...(flags.has('a') ? ['.', '..'] : []), ...vfs.children(ctx.fs, path).filter((name) => hidden || !name.startsWith('.')).sort(byCode)];
    const open = vfs.can(node, ctx.user, 1, ctx.fs); // jméno ve složce je vidět i bez práva x, práva a velikost ne
    const items = names.map((name) => {
      const target = name === '.' ? path : name === '..' ? vfs.parent(path) : inside(path, name);
      if (!open && flags.has('l')) fail(`cannot access '${inside(word, name)}': Permission denied`);
      return { name, path: target, node: open || !flags.has('l') ? ctx.fs[target] : null };
    });
    const total = items.reduce((sum, item) => sum + (item.node ? blocks(item.node) : 0), 0);
    if (flags.has('l')) ctx.out(`total ${flags.has('h') && total ? `${total}K` : total}\n`);
    remember(ctx.S, `ls:${ctx.host}:${path}`, show(items));
    return code;
  });
  return code;
}

const FORMATS = {
  a: (node) => (node.m & 0o1777).toString(8), A: vfs.modeText, U: (node) => node.o, G: (node, fs) => groupOf(fs, node), s: vfs.sizeOf, n: (node, fs, name) => name, '%': () => '%',
};
function stat(ctx, args) {
  const [option, ...rest] = args;
  const joined = /^--format=([^]*)$/.exec(option ?? '')?.[1];
  const [format, ...words] = joined === undefined ? rest : [joined, ...rest];
  const strange = /%(?![aAUGsn%])/.test(format ?? '');
  if ((option !== '-c' && joined === undefined) || format === undefined || strange) return refuse(ctx, "simulátor: stat umí jen -c '…' se značkami %a %A %U %G %s %n, nic jiného nevypíše");
  if (!words.length) return refuse(ctx, 'stat: missing operand');
  let code = 0;
  for (const word of words) {
    const { node, problem } = look(ctx, word);
    if (node) ctx.out(`${format.replace(/%([aAUGsn%])/g, (_, letter) => FORMATS[letter](node, ctx.fs, word))}\n`);
    else code = refuse(ctx, `stat: cannot statx '${word}': ${problem}`);
  }
  return code;
}

function touch(ctx, args) {
  const found = strict(ctx, 'touch', args, '');
  return found ? each(ctx, 'touch', found.words, (word) => {
    const { node, problem } = look(ctx, word);
    if (problem && problem !== 'No such file or directory') throw new vfs.FsError(problem);
    if (!node) ctx.write(word, '');
    else if (node.o !== ctx.user && !vfs.can(node, ctx.user, 2, ctx.fs)) throw new vfs.FsError('Permission denied');
    else node.at = ctx.S.clock;
  }, (word) => `cannot touch '${word}'`) : 1;
}

/** Projde cíle chmod a chown, s `deep` i obsah složek. `able` říká, jestli na uzel uživatel smí sáhnout. */
function change(ctx, { name, what, words, deep, given, able, work }) {
  if (!words.length) return refuse(ctx, `${name}: missing operand${given === undefined ? '' : ` after ‘${given}’`}\nTry '${name} --help' for more information.`);
  let code = 0;
  const fail = (text) => { code = refuse(ctx, `${name}: ${text}`); };
  const visit = (word, path) => {
    const node = ctx.fs[path];
    if (ctx.user === 'root' || able(node)) work(node);
    else fail(`changing ${what} of '${word}': Operation not permitted`);
    if (!deep || node.t !== 'd') return;
    if (!vfs.can(node, ctx.user, 4, ctx.fs)) fail(`cannot read directory '${word}': Permission denied`);
    else for (const child of vfs.children(ctx.fs, path)) {
      if (vfs.can(node, ctx.user, 1, ctx.fs)) visit(inside(word, child), inside(path, child));
      else fail(`cannot access '${inside(word, child)}': Permission denied`);
    }
  };
  for (const word of words) {
    const { node, problem } = look(ctx, word);
    if (node && !ctx.fs[ctx.path(word)]) code = refuse(ctx, `simulátor: ${word} patří systému, nech ho být. Nic se nezměnilo`);
    else if (node) visit(word, ctx.path(word));
    else fail(`cannot access '${word}': ${problem}`);
  }
  return code;
}

function chmod(ctx, args) {
  const isMode = (arg) => /^-[rwxXst]+$/.test(arg); // `chmod -x soubor` není volba, ale zápis práv
  const found = strict(ctx, 'chmod', args.filter((arg) => !isMode(arg)), 'R');
  if (!found) return 1;
  const [given, ...words] = [...args.filter(isMode), ...found.words];
  if (given === undefined) return refuse(ctx, "chmod: missing operand\nTry 'chmod --help' for more information.");
  const digits = /^[0-7]{1,4}$/.test(given) ? given.padStart(4, '0') : null;
  if (digits ? digits[0] !== '0' : /^[ugoa]*[-+=][rwxX]*[stugo]/.test(given)) return refuse(ctx, `simulátor: chmod umí jen práva r, w a x, ${given} ne. Nic se nezměnilo`);
  const mode = digits?.slice(1) ?? given;
  if (vfs.chmodMode(0, mode) === null) return refuse(ctx, `chmod: invalid mode: ‘${given}’\nTry 'chmod --help' for more information.`);
  return change(ctx, {
    name: 'chmod', what: 'permissions', words, given, deep: found.flags.has('R'), able: (node) => node.o === ctx.user,
    work: (node) => { node.m = vfs.chmodMode(node.m, mode, node.t === 'd', umask(ctx.fs, ctx.user)); },
  });
}

const owning = (name) => (ctx, args) => {
  const found = strict(ctx, name, args, 'R');
  if (!found) return 1;
  const [given, ...words] = found.words;
  if (given === undefined) return refuse(ctx, `${name}: missing operand\nTry '${name} --help' for more information.`);
  const [, owner, colon, group] = name === 'chgrp' ? [null, '', ':', given] : /^([^:]*)(:?)([^]*)$/.exec(given);
  if (owner && !userOf(ctx.fs, owner)) return refuse(ctx, `${name}: invalid user: ‘${given}’`);
  if (group && !groups(ctx.fs).some((one) => one.name === group)) return refuse(ctx, `${name}: invalid group: ‘${given}’`);
  const wanted = group || (owner && colon ? groupsOf(ctx.fs, owner)[0]?.name : '');
  return change(ctx, {
    name, words, given, deep: found.flags.has('R'), what: owner ? 'ownership' : 'group',
    // Vlastníka mění jen root. Skupinu smí změnit i vlastník, ale jen na některou ze svých.
    able: (node) => node.o === ctx.user && (!owner || owner === ctx.user) && (!wanted || groupsOf(ctx.fs, ctx.user).some((one) => one.name === wanted)),
    work: (node) => Object.assign(node, { g: wanted || groupOf(ctx.fs, node), o: owner || node.o }),
  });
};

// ---------------------------------------------------------------- účty

function identity(ctx, args) {
  if (args.length > 1 || args[0]?.startsWith('-')) return refuse(ctx, 'simulátor: id tu umí jen jméno uživatele, žádné volby');
  const name = args[0] ?? ctx.user;
  const user = userOf(ctx.fs, name);
  if (!user) return refuse(ctx, `id: ‘${name}’: no such user`);
  const all = groupsOf(ctx.fs, name);
  ctx.out(`uid=${user.uid}(${name}) gid=${user.gid}(${all[0]?.name ?? user.gid}) groups=${all.map((one) => `${one.gid}(${one.name})`).join(',')}\n`);
  return 0;
}

function memberships(ctx, args) {
  if (args.some((arg) => arg.startsWith('-'))) return refuse(ctx, 'simulátor: groups tu umí jen jména uživatelů, žádné volby');
  const all = (user) => groupsOf(ctx.fs, user).map(({ name }) => name).join(' ');
  if (!args.length) ctx.out(`${all(ctx.user)}\n`);
  let code = 0;
  for (const user of args) {
    if (userOf(ctx.fs, user)) ctx.out(`${user} : ${all(user)}\n`);
    else code = refuse(ctx, `groups: ‘${user}’: no such user`);
  }
  return code;
}

/** Nástroje na účty mění soubory v /etc, takže je smí pustit jen root. */
const locked = (ctx, name, file) => (ctx.user === 'root' ? [PASSWD, GROUP].some((path) => ctx.fs[path]?.t !== 'f') && refuse(ctx, `${name}: cannot open ${file}`) : refuse(ctx, `${name}: Permission denied.\n${name}: cannot lock ${file}; try again later.`));
/** Zápis nástroje na účty. Čas změny doplní tick, jako u každého jiného zápisu. */
const rewrite = (fs, path, text) => { if (fs[path]?.t === 'f' && fs[path].c !== text) Object.assign(fs[path], { c: text, mine: true, at: null }); };
const append = (fs, path, line) => rewrite(fs, path, `${fs[path]?.c?.replace(/(?<=[^\n])$/, '\n')}${line}\n`);
/** Volné číslo: lidé dostávají další po nejvyšším, systémové účty od 999 dolů. */
function freeId(rows, key, system) {
  const taken = rows.map((row) => row[key]);
  if (!system) return Math.max(999, ...taken.filter((id) => id < 60000)) + 1;
  let id = 999;
  while (taken.includes(id)) id -= 1;
  return id;
}
const NAME = /^(?!\d+$)[\w][\w.-]{0,31}$/;
/** Zapíše členství do /etc/group. `wanted(jméno skupiny, je členem)` řekne, jestli v ní uživatel má být. */
function setMembers(fs, user, wanted) {
  rewrite(fs, GROUP, fs[GROUP].c.split('\n').map((line) => {
    const row = line.split(':');
    if (row.length !== 4) return line;
    const members = row[3].split(',').filter(Boolean);
    const has = members.includes(user);
    if (wanted(row[0], has) === has) return line;
    return [...row.slice(0, 3), (has ? members.filter((one) => one !== user) : [...members, user]).join(',')].join(':');
  }).join('\n'));
}
/** První skupina, která na stroji není, i s uvozovkami do hlášky. Prázdné jméno taky není skupina. */
function missingGroup(fs, names) {
  const name = names.find((wanted) => !groups(fs).some((one) => one.name === wanted));
  return name === undefined ? null : `'${name}'`;
}

function addGroup(fs, name, system) {
  append(fs, GROUP, `${name}:x:${freeId(groups(fs), 'gid', system)}:`);
}
/** Založí účet i s hlavní skupinou stejného jména. */
export function addUser(fs, name, { shell = '/bin/sh', system = false, home = false, group = name } = {}) {
  if (group === name && missingGroup(fs, [name])) addGroup(fs, name, system);
  append(fs, PASSWD, `${name}:x:${freeId(users(fs), 'uid', system)}:${groups(fs).find((one) => one.name === group).gid}::/home/${name}:${shell}`);
  append(fs, SHADOW, `${name}:!:20461:${system ? ':::::' : '0:99999:7:::'}`);
  if (home && !fs[`/home/${name}`]) Object.assign(fs, homeOf(name));
}
export const homeOf = (user) => ({
  [`/home/${user}`]: vfs.dir(user, 0o750),
  [`/home/${user}/.bash_logout`]: vfs.file('# ~/.bash_logout: executed by bash(1) when login shell exits.\n', user),
  [`/home/${user}/.bashrc`]: vfs.file('# ~/.bashrc: executed by bash(1) for non-login shells.\n', user),
  [`/home/${user}/.profile`]: vfs.file('# ~/.profile: executed by the command interpreter for login shells.\n', user),
});

function useradd(ctx, args) {
  const found = strict(ctx, 'useradd', args, 'mr', 'sGg');
  if (!found) return 1;
  const { flags, values, words: [name, ...more] } = found;
  const { fs } = ctx;
  const extra = [...values.G ? values.G.split(',') : [], ...(values.g === undefined ? [] : [values.g])];
  if (badShell(values.s)) return refuse(ctx, `useradd: invalid shell '${values.s}'`, 3);
  if (!name || more.length) return refuse(ctx, 'Usage: useradd [options] LOGIN', 2);
  if (!NAME.test(name)) return refuse(ctx, `useradd: invalid user name '${name}': use --badname to ignore`, 3);
  if (userOf(fs, name)) return refuse(ctx, `useradd: user '${name}' already exists`, 9);
  if (missingGroup(fs, extra)) return refuse(ctx, `useradd: group ${missingGroup(fs, extra)} does not exist`, 6);
  if (locked(ctx, 'useradd', PASSWD)) return 1;
  if (values.g === undefined && !missingGroup(fs, [name])) return refuse(ctx, `useradd: group ${name} exists - if you want to add this user to that group, use -g.`, 9);
  if (flags.has('m') && fs[`/home/${name}`]) ctx.err(`useradd: warning: the home directory /home/${name} already exists.\nuseradd: Not copying any file from skel directory into it.\n`);
  checkShell(ctx, 'useradd', values.s);
  addUser(fs, name, { shell: values.s, system: flags.has('r'), home: flags.has('m'), group: values.g });
  setMembers(fs, name, (group, has) => has || Boolean(values.G?.split(',').includes(group)));
  return 0;
}
const SHELLS = ['/bin/sh', '/usr/bin/sh', '/bin/bash', '/usr/bin/bash', '/usr/sbin/nologin', '/sbin/nologin', '/bin/false', '/usr/bin/false'];
/** Shell je úplná cesta nebo nic. Dvojtečka a konec řádku by v /etc/passwd rozbily celý účet. */
const badShell = (shell) => shell !== undefined && !/^(\/[^:\n]*)?$/.test(shell);
function checkShell(ctx, name, shell) {
  if (shell && !SHELLS.includes(shell)) ctx.err(`${name}: Warning: missing or non-executable shell '${shell}'\n`);
}

function groupadd(ctx, args) {
  const found = strict(ctx, 'groupadd', args, 'r');
  if (!found) return 1;
  const [name, ...more] = found.words;
  if (!name || more.length) return refuse(ctx, 'Usage: groupadd [options] GROUP', 2);
  if (!NAME.test(name)) return refuse(ctx, `groupadd: '${name}' is not a valid group name`, 3);
  if (!missingGroup(ctx.fs, [name])) return refuse(ctx, `groupadd: group '${name}' already exists`, 9);
  if (locked(ctx, 'groupadd', GROUP)) return 10;
  addGroup(ctx.fs, name, found.flags.has('r'));
  return 0;
}

/** Kdo je zrovna přihlášený, má skupiny, se kterými se přihlásil. Simulátor je bere rovnou ze souboru, takže by lhal. */
const busy = (ctx, name) => [ctx.S.shell, ...ctx.S.course.windows.filter(Boolean).map(({ shell }) => shell)].flat().some(({ host, user }) => host === ctx.host && user === name)
  && refuse(ctx, `simulátor: ${name} je přihlášený a novou skupinu by dostal až po dalším přihlášení. To simulátor neumí, nic se nezměnilo`);

function usermod(ctx, args) {
  const found = strict(ctx, 'usermod', args, 'a', 'Gs');
  if (!found) return 1;
  const { flags, values, words: [name, ...more] } = found;
  const { fs } = ctx;
  if (badShell(values.s)) return refuse(ctx, `usermod: invalid shell '${values.s}'`, 3);
  if (flags.has('a') && !values.G) return refuse(ctx, 'usermod: -a flag is only allowed with the -G flag', 2);
  if (!name || more.length || (values.G === undefined && values.s === undefined)) return refuse(ctx, 'Usage: usermod [options] LOGIN', 2);
  const wanted = values.G?.split(',').filter(Boolean) ?? [];
  if (!userOf(fs, name)) return refuse(ctx, `usermod: user '${name}' does not exist`, 6);
  if (missingGroup(fs, wanted)) return refuse(ctx, `usermod: group ${missingGroup(fs, wanted)} does not exist`, 6);
  if (locked(ctx, 'usermod', PASSWD) || (values.G !== undefined && busy(ctx, name))) return 1;
  if (values.G !== undefined) setMembers(fs, name, (group, has) => wanted.includes(group) || (has && flags.has('a')));
  checkShell(ctx, 'usermod', values.s);
  if (values.s !== undefined) rewrite(fs, PASSWD, fs[PASSWD].c.split('\n').map((line) => {
    const row = line.split(':');
    return row.length === 7 && row[0] === name ? [...row.slice(0, 6), values.s].join(':') : line;
  }).join('\n'));
  return 0;
}

function gpasswd(ctx, [flag, name, group, ...more]) {
  if (!['-a', '-d'].includes(flag) || !group || more.length) return refuse(ctx, 'simulátor: gpasswd umí jen -a uživatel skupina a -d uživatel skupina, nic se nezměnilo');
  if (missingGroup(ctx.fs, [group])) return refuse(ctx, `gpasswd: group '${group}' does not exist in ${GROUP}`);
  if (!userOf(ctx.fs, name)) return refuse(ctx, `gpasswd: user '${name}' does not exist`);
  if (ctx.user !== 'root') return refuse(ctx, 'gpasswd: Permission denied.');
  if (busy(ctx, name)) return 1;
  if (flag === '-d' && !groups(ctx.fs).find((one) => one.name === group).members.includes(name)) return refuse(ctx, `gpasswd: user '${name}' is not a member of '${group}'`, 3);
  ctx.out(flag === '-a' ? `Adding user ${name} to group ${group}\n` : `Removing user ${name} from group ${group}\n`);
  setMembers(ctx.fs, name, (one, has) => (one === group ? flag === '-a' : has));
  return 0;
}

const BUILTINS = ['cd', 'export', 'exit', 'set', 'break', 'continue', 'history', 'source', '.', 'alias'];
/** `sudo` i pro ostatní účty: `sudo -u jana příkaz`. Co příkaz vypsal, si kurz zapamatuje podle účtu. */
function sudo(ctx, args) {
  if (ctx.fs[GROUP] && !userOf(ctx.fs, ctx.user)) return refuse(ctx, 'sudo: you do not exist in the passwd database');
  if (ctx.user !== 'root' && userOf(ctx.fs, ctx.user) && !groupsOf(ctx.fs, ctx.user).some(({ name }) => name === 'sudo')) {
    return refuse(ctx, `simulátor: ${ctx.user} nemá právo na sudo. Skutečný server by se zeptal na heslo a potom odmítl`);
  }
  const words = [...args];
  let user = 'root';
  while (words[0]?.startsWith('-')) {
    const flag = words.shift();
    if (/^-[nHE]*u$/.test(flag)) user = words.shift();
    else if (/^(-u|--user=)./.test(flag)) user = flag.replace(/^(-u|--user=)/, '');
    else if (!/^-[nHE]+$/.test(flag)) return COMMANDS.sudo.run(ctx, [flag]); // řekne, že ji neumí
  }
  if (!words.length || !user) return COMMANDS.sudo.run(ctx, []);
  if (!userOf(ctx.fs, user)) return ctx.host === 'notebook' ? COMMANDS.sudo.run(ctx, args) : refuse(ctx, `sudo: unknown user ${user}\nsudo: error initializing audit plugin sudoers_audit`);
  if (BUILTINS.includes(words[0])) return refuse(ctx, `sudo: ${words[0]}: command not found\nsudo: "${words[0]}" is a shell built-in command, it cannot be run directly.`);
  if (words[0].includes('/')) {
    const file = look(derive(ctx, { user: 'root' }), words[0]).node;
    if (file?.t !== 'f' || !(file.m & 0o111)) return refuse(ctx, `sudo: ${words[0]}: command not found`);
    const { node } = look(derive(ctx, { user }), words[0]);
    if (!node || (user !== 'root' && !vfs.can(node, user, 1, ctx.fs))) return refuse(ctx, `sudo: unable to execute ${words[0]}: Permission denied`);
  }
  if (user === 'root') return COMMANDS.sudo.run(ctx, words);
  const home = userOf(ctx.fs, user).home;
  return noted(`as:${user}`, (inner) => {
    let said = '';
    const theirs = derive(inner, { user, mode: null, home, env: { __proto__: null, ...ctx.env, HOME: home, USER: user }, emit(kind, value) { said += value; inner.emit(kind, value); } });
    const code = execute(theirs, words, ctx.background);
    // Kam přesně účet nesměl. Cesta platí ze složky, ze které příkaz běžel.
    for (const [line, word] of said.matchAll(/^\w+: .*?([^\s'‘’]+)['’]?(?: for reading)?: Permission denied$/gm)) remember(ctx.S, `as:${user}:${ctx.host}:${theirs.path(word)}`, line);
    if (theirs.mode) inner.mode = theirs.mode;
    return code;
  })(ctx, args);
}

// ---------------------------------------------------------------- procesy

/** Co na serveru běží od startu. Vlákna jádra a pár dalších služeb výpis vynechává. */
const SYSTEM = [
  { user: 'root', pid: 1, rss: 13712, vsz: 22520, stat: 'Ss', cmd: '/sbin/init' },
  { user: 'root', pid: 295, rss: 11288, vsz: 42436, stat: 'S<s', cmd: '/usr/lib/systemd/systemd-journald', unit: 'systemd-journald', about: 'Journal Service' },
  { user: 'systemd-resolve', pid: 526, rss: 13020, vsz: 21336, stat: 'Ss', cmd: '/usr/lib/systemd/systemd-resolved', unit: 'systemd-resolved', about: 'Network Name Resolution' },
  { user: 'root', pid: 772, rss: 2876, vsz: 7224, stat: 'Ss', cmd: '/usr/sbin/cron -f -P', unit: 'cron', about: 'Regular background program processing daemon' },
  { user: 'messagebus', pid: 773, rss: 5652, vsz: 9804, stat: 'Ss', cmd: '@dbus-daemon --system --address=systemd: --nofork --nopidfile --systemd-activation --syslog-only', unit: 'dbus', about: 'D-Bus System Message Bus' },
  { user: 'syslog', pid: 807, rss: 6244, vsz: 222512, stat: 'Ssl', cmd: '/usr/sbin/rsyslogd -n -iNONE', unit: 'rsyslog', about: 'System Logging Service' },
  { user: 'root', pid: 1032, rss: 8332, vsz: 12024, stat: 'Ss', cmd: 'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups', unit: 'ssh', kept: 'disabled' /* spouští ji ssh.socket */, about: 'OpenBSD Secure Shell server' },
];
const MEMORY = 2 * 1024 * 1024;
const nameOf = (cmd) => (cmd === '/sbin/init' ? 'systemd' : cmd.startsWith('sshd:') ? 'sshd' : vfs.base(cmd.split(' ')[0]).replace(/^[-@]/, '')).slice(0, 15);

/** Všechny procesy stroje. `proc` má jen to, co patří do lekce, zbytek patří systému. */
function table(ctx) {
  const { S, H: host } = ctx;
  const rows = ctx.host === 'notebook' ? [SYSTEM[0]] : [...SYSTEM];
  const booted = host.booted ?? S.clock;
  const made = rows.map((row) => ({ ppid: row.pid === 1 ? 0 : 1, cpu: 0, tty: '?', started: booted, ...row }));
  for (const proc of host.procs) {
    made.push({ user: proc.user, pid: proc.pid, ppid: 1, cpu: proc.cpu ?? 0, rss: 3840, vsz: 8940, tty: '?', stat: proc.cpu > 50 ? 'R' : proc.svc ? 'Ss' : 'S', started: proc.started, cmd: proc.cmd, proc });
  }
  const frames = [S.shell, ...S.course.windows.filter(Boolean).map(({ shell }) => shell)].flat().filter((frame) => frame.host === ctx.host);
  frames.sort((a, b) => a.sid - b.sid).forEach(({ user, sid, at }, index) => {
    const [pid, tty, started] = [1400 + sid * 40, `pts/${index}`, at ?? booted];
    if (ctx.host !== 'notebook') {
      made.push({ user: 'root', pid, ppid: 1032, cpu: 0, rss: 10588, vsz: 14744, tty: '?', stat: 'Ss', started, cmd: `sshd: ${user} [priv]` });
      made.push({ user, pid: pid + 11, ppid: pid, cpu: 0, rss: 7232, vsz: 15000, tty: '?', stat: 'S', started, cmd: `sshd: ${user}@${tty}` });
    }
    made.push({ user, pid: pid + 12, ppid: pid + 11, cpu: 0, rss: 4968, vsz: 8940, tty, stat: 'Ss', started, cmd: '-bash', own: sid === ctx.sid });
  });
  return made.sort((a, b) => a.pid - b.pid);
}
const seconds = ({ cpu, started }, clock) => Math.floor((cpu / 100) * Math.max(0, clock - started));
function began(started, clock) {
  const d = new Date(started * 1000);
  return clock - started < 86400 ? `${twoDigits(d.getUTCHours())}:${twoDigits(d.getUTCMinutes())}` : `${MONTHS[d.getUTCMonth()]}${twoDigits(d.getUTCDate())}`;
}
const long = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(twoDigits).join(':');
const short = (user) => (user.length > 8 ? `${user.slice(0, 7)}+` : user);

const LAYOUTS = {
  plain: ['    PID TTY          TIME CMD', (row, clock) => `${String(row.pid).padStart(7)} ${row.tty.padEnd(8)} ${long(seconds(row, clock))} ${nameOf(row.cmd)}`],
  full: ['UID          PID    PPID  C STIME TTY          TIME CMD', (row, clock) => `${short(row.user).padEnd(8)}${String(row.pid).padStart(8)}${String(row.ppid).padStart(8)}${String(Math.floor(row.cpu)).padStart(3)} ${began(row.started, clock)} ${row.tty.padEnd(8)} ${long(seconds(row, clock))} ${row.cmd}`],
  aux: ['USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND', (row, clock) => {
    const s = seconds(row, clock);
    return `${short(row.user).padEnd(8)}${String(row.pid).padStart(8)}${row.cpu.toFixed(1).padStart(5)}${((row.rss / MEMORY) * 100).toFixed(1).padStart(5)}${String(row.vsz).padStart(7)}${String(row.rss).padStart(6)} ${row.tty.padEnd(8)} ${row.stat.padEnd(4)} ${began(row.started, clock)} ${`${Math.floor(s / 60)}:${twoDigits(s % 60)}`.padStart(6)} ${row.cmd}`;
  }],
};

function ps(ctx, args) {
  const all = table(ctx);
  const own = all.find((row) => row.own);
  // Výpis vidí i sám sebe.
  all.push({ user: ctx.user, pid: ctx.H.nextPid + 1, ppid: own?.pid ?? 1, cpu: 0, rss: 4584, vsz: 11324, tty: own?.tty ?? '?', stat: 'R+', started: ctx.S.clock, cmd: ['ps', ...args].join(' ') });
  const [, sign, key] = args.map((arg) => /^--sort=([-+]?)(%?cpu|%?mem|pcpu|pmem|pid)$/.exec(arg)).find(Boolean) ?? [];
  const asked = args.filter((arg) => !(key && arg.startsWith('--sort='))).join(' ');
  const [, full, pids] = /^-(f?)p ?(\d+(?:[ ,]\d+)*)$/.exec(asked) ?? [];
  const [, who] = /^-u ?([\w-]+)$/.exec(asked) ?? [];
  let [layout, rows] = [LAYOUTS.plain, null];
  if (!asked) rows = all.filter(({ tty }) => tty !== '?' && tty === own?.tty);
  else if (/^-?aux$/.test(asked)) [layout, rows] = [LAYOUTS.aux, all];
  else if (asked === '-ef') [layout, rows] = [LAYOUTS.full, all];
  else if (pids) [layout, rows] = [full ? LAYOUTS.full : LAYOUTS.plain, all.filter(({ pid }) => pids.split(/[ ,]/).includes(String(pid)))];
  else if (who) rows = all.filter(({ user }) => user === who);
  else return refuse(ctx, `simulátor: ps umí ps, ps aux, ps -ef, ps -p číslo, ps -u uživatel a --sort=-%cpu, tohle ne: ${asked}`);
  const value = key?.includes('cpu') ? 'cpu' : key?.includes('mem') ? 'rss' : 'pid';
  rows.sort((a, b) => (sign === '-' ? b[value] - a[value] : a[value] - b[value]) || a.pid - b.pid);
  ctx.out(`${[layout[0], ...rows.map((row) => layout[1](row, ctx.S.clock))].join('\n')}\n`);
  return rows.length ? 0 : 1;
}

function pgrep(ctx, args) {
  const found = reading(ctx, 'pgrep', args, 'alfx');
  if (!found) return 2;
  const { flags, words: [pattern, ...more] } = found;
  if (!pattern || more.length) return refuse(ctx, `pgrep: ${pattern ? 'only one pattern can be provided' : 'no matching criteria specified'}\nTry \`pgrep --help' for more information.`, 2);
  const rows = hits(ctx, pattern, flags);
  for (const { pid, cmd } of rows) ctx.out(`${pid}${flags.has('a') ? ` ${cmd}` : flags.has('l') ? ` ${nameOf(cmd)}` : ''}\n`);
  return rows.length ? 0 : 1;
}
/** Procesy, na které sedí rozšířený regulární výraz. S -x musí sedět na celé jméno. */
function hits(ctx, pattern, flags) {
  const wanted = compile(flags.has('x') ? `^(${pattern})$` : pattern, { extended: true });
  return table(ctx).filter(({ cmd }) => matches(wanted, flags.has('f') ? cmd : nameOf(cmd)));
}

/** Program si před koncem uklidí nebo něco uloží. Kam jeho účet nesmí nebo kde stojí složka, tam to nevyjde. */
function attempt(work) {
  try {
    work();
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
  }
}
/** Leží na cestě pořád ten prázdný soubor, který tam založil program? Co na jeho místo dal nebo co do něj napsal hráč, zámek není. */
export const isLock = (fs, path) => fs[path]?.c === '' && `${fs[path].by}.lock` === path;
/** Co program stihne, když ho někdo slušně požádá o konec: smaže svůj zámek a uloží, co má v paměti. Cizí věc z místa, kam ukládá, nejdřív odloží vedle. */
function tidy({ fs }, { lock, saves: [path, text] = [], user }) {
  if (isLock(fs, lock)) attempt(() => vfs.remove(fs, lock, user));
  if (!path) return;
  attempt(() => {
    if (fs[path]) vfs.move(fs, path, vfs.spare(fs, path), user);
    vfs.write(fs, path, text, user);
  });
}
const REFUSED = 'odmítnuto';
/**
 * Pošle procesu signál. Vrací text chyby, REFUSED, když to simulátor odmítl a už to řekl, nebo null. TERM je prosba: program po sobě stihne uklidit, nebo ji ignoruje.
 * KILL se k programu nedostane, ukončí ho jádro a co měl rozdělané, zůstane ležet.
 */
function send(ctx, { user, cmd, proc }, signal) {
  const { S, H: host } = ctx;
  if (ctx.user !== 'root' && user !== ctx.user) return 'Operation not permitted';
  if (!proc) return refuse(ctx, `simulátor: ${nameOf(cmd)} patří systému nebo tvému přihlášení, bez něj by server spadl nebo tě odpojil. Nic se nestalo`) && REFUSED;
  if (signal !== 'SIGKILL') {
    if (proc.deaf) {
      proc.asked = true;
      return null;
    }
    tidy(host, proc);
  }
  const unit = host.units[proc.svc];
  if (unit) Object.assign(unit.main ?? {}, { ended: S.clock, how: `code=killed, signal=${signal.slice(3)}` });
  stopProcess(S, host, proc, signal);
  settle(host);
  return null;
}
/** Program, který na stroji běží už od začátku lekce. */
export function addProcess(S, host, proc) {
  host.procs.push({ svc: null, via: 'shell', sid: 0, ...proc });
  settle(host);
}
/** Porty, na kterých něco poslouchá, podle programů, které opravdu běží. */
function settle(host) {
  host.web = host.procs.filter(({ port }) => port).map(({ port, cmd }) => ({ port, bind: '0.0.0.0', name: nameOf(cmd), body: `Tady ${nameOf(cmd)} na portu ${port}.` }));
}

function kill(ctx, args) {
  const wanted = signalOf(ctx, 'kill', args, '');
  if (!wanted) return 1;
  if (!wanted.words.length) return refuse(ctx, 'kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]', 2);
  let code = 0;
  for (const word of wanted.words) {
    const row = /^\d+$/.test(word) && table(ctx).find(({ pid }) => String(pid) === word);
    const problem = row ? send(ctx, row, wanted.signal) : /^\d+$/.test(word) ? 'No such process' : '';
    // Pod sudo běží samostatný program kill, ten hlásí chyby jinak než příkaz vestavěný v bashi.
    if (problem === REFUSED) code = 1;
    else if (problem) code = refuse(ctx, ctx.user === 'root' ? `kill: (${word}): ${problem}` : `bash: kill: (${word}) - ${problem}`);
    else if (problem === '') code = refuse(ctx, ctx.user === 'root' ? `kill: failed to parse argument: '${word}'` : `bash: kill: ${word}: arguments must be process or job IDs`);
  }
  return code;
}

const killByName = (name, exact) => (ctx, args) => {
  const wanted = signalOf(ctx, name, args, exact ? '' : 'fx');
  if (!wanted) return 2;
  const [pattern, ...more] = wanted.words;
  if (!pattern || more.length) return refuse(ctx, `simulátor: ${name} tu chce právě jedno jméno programu, nic se nestalo`, 2);
  const rows = exact ? table(ctx).filter(({ cmd }) => nameOf(cmd) === pattern) : hits(ctx, pattern, wanted.flags);
  if (!rows.length && exact) return refuse(ctx, `${pattern}: no process found`);
  let hit = 0;
  for (const row of rows) {
    const problem = send(ctx, row, wanted.signal);
    if (problem === REFUSED) continue;
    if (problem) ctx.err(exact ? `${pattern}(${row.pid}): ${problem}\n` : `pkill: killing pid ${row.pid} failed: ${problem}\n`);
    else hit += 1;
  }
  return hit ? 0 : 1;
};

// ---------------------------------------------------------------- služby

/** Program z lekce. Spouští ho systemd; na popředí by držel terminál a to lekce nepotřebuje. */
export function program(ctx, node, path) {
  const { S, H: host } = ctx;
  const name = vfs.base(path);
  if (ctx.via !== 'systemd') return refuse(ctx, `simulátor: ${name} by běžel napořád a držel terminál. V kurzu ho spouští systemd, nic se nespustilo`);
  const pid = (host.nextPid += 7);
  const say = (text) => journal(S, host, ctx.unit, text, { from: `${name.slice(0, 15)}[${pid}]` });
  host.units[ctx.unit].main = { pid, started: S.clock };
  let port;
  if (node.bin === 'server') {
    const config = `${ctx.cwd}/config.ini`;
    const { node: file, problem } = look(ctx, config);
    if (!file || !vfs.can(file, ctx.user, 4, ctx.fs)) {
      say(`${name}: ${config}: ${problem ?? 'Permission denied'}`);
      return 1;
    }
    port = Number(/^\s*port\s*=\s*(\d{1,5})\s*$/m.exec(file.c ?? '')?.[1]);
    const trouble = !port || port > 65535 ? `${config}: chybí platný řádek port = číslo` : host.procs.some((proc) => proc.port === port) ? `port ${port}: Address already in use` : port < 1024 && ctx.user !== 'root' ? `port ${port}: Permission denied` : null;
    if (trouble) {
      say(`${name}: ${trouble}`);
      return 1;
    }
    say(`poslouchám na 0.0.0.0:${port}`);
  }
  host.procs.push({ pid, user: ctx.user, cmd: path, cwd: ctx.cwd, svc: ctx.unit, via: 'systemd', cpu: 0.2, started: S.clock, sid: 0, port });
  return 0;
}

const NUMBERS = { KILL: 9, TERM: 15, INT: 2, HUP: 1 };
/** Řádky journalu tak, jak je píše systemd 255. Společný zápis služeb v simulátoru je kratší. */
function records(host, entries) {
  return entries.flatMap(({ t, unit, text, from }) => {
    const about = host.units[unit]?.def.description;
    const title = `${unit}${about ? ` - ${about}` : ''}`;
    const row = (line, who = 'systemd[1]') => `${stamp(t)} ${host.name} ${who}: ${line}`;
    if (from) return [row(text, from)];
    const [, sent] = /^Main process exited, code=\w+, signal=SIG(\w+)$/.exec(text) ?? [];
    if (sent === 'KILL') return [row(`${unit}: Main process exited, code=killed, status=${NUMBERS.KILL}/KILL`), row(`${unit}: Failed with result 'signal'.`)];
    if (sent) return [row(`${unit}: Deactivated successfully.`)];
    if (text === `Stopped ${unit}.`) return [row(`Stopping ${title}...`), row(`${unit}: Deactivated successfully.`), row(`Stopped ${title}.`)];
    if (/^\/\S+: (No such file or directory|Permission denied)$/.test(text)) return []; // co přesně nešlo spustit, systemd 255 do zápisu služby nedá
    return [row(/^(Started|Failed to start) /.test(text) ? text : `${unit}: ${text}`)];
  });
}
/** Zápisy od posledního spuštění. Ty starší už `systemctl status` neukazuje. */
function latest(host, name) {
  const all = host.journal.filter(({ unit }) => unit === name);
  const from = all.findLastIndex(({ text, from: who }) => !who && /^(Started |Scheduled restart job)/.test(text));
  return all.slice(Math.max(0, all[from - 1]?.text.startsWith('Scheduled restart job') ? from - 1 : from));
}
/** `Active: … ago`: čím je to dýl, tím hruběji. */
function past(s) {
  const [day, hour, minute] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (s >= 2 * 86400) return `${day} days`;
  if (s >= 25 * 3600) return `1 day ${hour}h`;
  if (s >= 6 * 3600) return `${day * 24 + hour}h`;
  return s >= 3600 ? `${hour}h ${minute}min` : s >= 300 ? `${minute}min` : ago(s);
}
function ago(s) {
  const parts = [[Math.floor(s / 86400), 'day'], [Math.floor(s / 3600) % 24, 'h'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 's']].filter(([n]) => n);
  return parts.length ? parts.slice(0, 2).map(([n, unit]) => `${n}${unit}`).join(' ') : '0s';
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const since = (t, clock) => { const d = new Date(t * 1000); return `since ${DAYS[d.getUTCDay()]} ${d.toISOString().slice(0, 19).replace('T', ' ')} UTC; ${past(clock - t)} ago`; };
const running = ({ pid, cmd }, name) => `   Main PID: ${pid} (${nameOf(cmd)})\n      Tasks: 1 (limit: 2315)\n     Memory: 3.8M (peak: 3.8M)\n        CPU: 8ms\n     CGroup: /system.slice/${name}\n             └─${pid} ${cmd}\n`;
const CHANGED = (name) => `Warning: The unit file, source configuration file or drop-ins of ${name} changed on disk. Run 'systemctl daemon-reload' to reload units.\n`;

/** Jediný časovač, který server má. Obsluhuje ho sdílený `systemctl`. */
const TIMER = 'logrotate.timer';
/** Služba, kterou si přinesl systém. */
const systemUnit = (name) => SYSTEM.find(({ unit }) => unit && `${unit}.service` === name);
/** Naběhne služba po startu serveru? Řekne to její soubor na disku: bez [Install] ji zapnout nejde, je `static`. */
function keptOf({ S, H: host }, name) {
  const system = systemUnit(name);
  if (system) return system.kept ?? 'enabled';
  if (!unitFile(host, name)) return name === TIMER ? 'enabled' : null;
  return loadUnit(S, host, name).enabled ? 'enabled' : parseUnit(unitFile(host, name).c).wanted.length ? 'disabled' : 'static';
}

function status(ctx, name) {
  const { S, H: host } = ctx;
  const system = systemUnit(name);
  if (system) {
    ctx.out(`● ${name} - ${system.about}\n     Loaded: loaded (/usr/lib/systemd/system/${name}; ${keptOf(ctx, name)}; preset: enabled)\n     Active: active (running) ${since(host.booted, S.clock)}\n${system.unit === 'ssh' ? 'TriggeredBy: ● ssh.socket\n' : ''}${running(system, name)}`);
    return 0;
  }
  const source = unitFile(host, name);
  if (name === TIMER && !source) return control(ctx, ['status', name]);
  if (!source && !host.units[name]) return refuse(ctx, `Unit ${name} could not be found.`, 4);
  const unit = loadUnit(S, host, name);
  const { def, main, active, failed } = unit;
  if (source && unit.raw !== null && unit.raw !== source.c) ctx.err(CHANGED(name));
  const proc = host.procs.find(({ svc }) => svc === name);
  const path = `${UNITS}/${name}`;
  const kept = keptOf(ctx, name);
  const loaded = !source ? `not-found (Reason: Unit ${name} not found.)` : def.problem ? `bad-setting (Reason: Unit ${name} has a bad unit file setting.)` : `loaded (${path}; ${kept}${kept === 'static' ? '' : '; preset: enabled'})`;
  const state = active ? `active (running) ${since(unit.since, S.clock)}` : `${failed ? `failed (Result: ${main?.how?.startsWith('code=killed') ? 'signal' : 'exit-code'})` : 'inactive (dead)'}${main?.ended ? ` ${since(main.ended, S.clock)}` : ''}`;
  ctx.out(`${active ? '●' : failed ? '×' : '○'} ${name}${def.description ? ` - ${def.description}` : ''}\n     Loaded: ${loaded}\n     Active: ${state}\n`);
  if (proc) ctx.out(running(proc, name));
  else if (main?.ended) ctx.out(`   Duration: ${main.ended > main.started ? ago(main.ended - main.started) : '11ms'}\n    Process: ${main.pid} ExecStart=${def.exec} (${main.how})\n   Main PID: ${main.pid} (${main.how})\n        CPU: 9ms\n`);
  const lines = records(host, latest(host, name)).slice(-10);
  if (lines.length) ctx.out(`\n${lines.join('\n')}\n`);
  return active ? 0 : 3;
}

const RESTART = /^(no|always|on-(success|failure|abnormal|watchdog|abort))?$/;
/** Klíče, kterým simulátor v souboru služby rozumí, nebo na kterých v lekci nezáleží. */
const KEYS = { Unit: ['Description', 'Documentation', 'After', 'Wants'], Service: ['Type', 'User', 'WorkingDirectory', 'ExecStart', 'Restart'], Install: ['WantedBy'] };
function strangeKeys(text) {
  let section = '';
  return text.split('\n').map((line) => line.trim()).filter((line) => {
    section = /^\[(.+)\]$/.exec(line)?.[1] ?? section;
    const [key, value = ''] = line.split('=').map((part) => part.trim());
    return /^[^#;[]/.test(line) && (!KEYS[section]?.includes(key) || (key === 'Restart' && !RESTART.test(value)));
  });
}

/** Co se stalo po spuštění: důvod konce pro `status` a pokusy podle Restart=, které systemd po pěti vzdá. */
function afterStart(ctx, name, last) {
  const { S, H: host } = ctx;
  const unit = host.units[name];
  const rows = host.journal.slice(host.journal.indexOf(last) + 1).filter((one) => one.unit === name);
  const fresh = rows.slice(Math.max(0, rows.findIndex(({ text }) => text.startsWith('Started ')))); // zastavení té předchozí se neopakuje
  const [, how] = fresh.map(({ text }) => /^Main process exited, (code=exited, status=\S+)$/.exec(text)).find(Boolean) ?? [];
  if (!how) return;
  unit.main = { started: S.clock, pid: unit.main?.pid ?? (host.nextPid += 7), ended: S.clock, how };
  const { user, cwd, exec } = unit.def;
  const why = how.endsWith('/USER') ? 'Failed to determine user credentials: No such process' : how.endsWith('/CHDIR') ? `Changing to the requested working directory failed: ${noEntry(derive(ctx, { user, cwd: '/' }), cwd)}` : null;
  if (why) {
    const row = { ...fresh[0], text: `${name}: ${why}`, from: `(${vfs.base(exec.split(' ')[0]).slice(-8)})[${unit.main.pid}]` };
    host.journal.splice(host.journal.indexOf(fresh[0]) + 1, 0, row);
    fresh.splice(1, 0, row);
  }
  if (!['always', 'on-failure'].includes(unit.def.restart)) return;
  const say = (text) => journal(S, host, name, text);
  for (let n = 1; n < 5; n += 1) {
    say(`Scheduled restart job, restart counter is at ${n}.`);
    if (fresh.some(({ from }) => from)) unit.main.pid = host.nextPid += 7; // každý pokus je nový proces
    for (const { text, from } of fresh) journal(S, host, name, text, from ? { from: from.replace(/\d+(?=\]$)/, unit.main.pid) } : {});
  }
  for (const text of ['Scheduled restart job, restart counter is at 5.', 'Start request repeated too quickly.', "Failed with result 'exit-code'.", `Failed to start ${name}${unit.def.description ? ` - ${unit.def.description}` : ''}.`]) say(text);
}

const UNUSED = ['edit', 'show', 'mask', 'unmask', 'kill', 'reset-failed', 'is-failed', 'try-restart', 'reload-or-restart', 'list-timers', 'list-sockets', 'list-dependencies', 'list-jobs', 'preset', 'revert', 'link', 'set-property', 'get-default', 'set-default', 'isolate', 'daemon-reexec', 'reboot', 'poweroff', 'halt', 'suspend'];
function systemctl(ctx, args) {
  const { H: host } = ctx;
  const strange = args.find((arg) => arg.startsWith('-') && !['--now', '--no-pager', '--full', '-l'].includes(arg));
  if (strange) return refuse(ctx, `simulátor: systemctl tu neumí volbu ${strange}, nic se nezměnilo`);
  const [verb, ...names] = args.filter((arg) => !arg.startsWith('-')).map((word, at) => (at && !/\.\w+$/.test(word) ? `${word}.service` : word));
  if (verb === 'status' && names.length) return names.reduce((code, name) => status(ctx, name) || code, 0);
  if ([undefined, 'status', 'list-units', 'list-unit-files'].includes(verb)) return refuse(ctx, 'simulátor: seznam služeb tu není, stav jedné ukáže systemctl status jméno');
  if (UNUSED.includes(verb)) return refuse(ctx, `simulátor: systemctl ${verb} tu není, nic se nezměnilo`);
  if (['is-enabled', 'is-active'].includes(verb) && names.length) {
    const codes = names.map((name) => {
      if (verb === 'is-active') return control(ctx, [verb, name]);
      const kept = keptOf(ctx, name);
      ctx.out(`${kept ?? 'not-found'}\n`);
      return kept ? Number(kept === 'disabled') : 4;
    });
    return verb === 'is-active' || codes.includes(0) ? Math.min(...codes) : Math.max(...codes); // stačí jedna zapnutá nebo běžící
  }
  const starts = ['start', 'restart'].includes(verb) || (verb === 'enable' && args.includes('--now'));
  const root = ctx.user === 'root';
  for (const name of verb === 'daemon-reload' ? Object.keys(host.units) : names) {
    for (const line of root ? strangeKeys(unitFile(host, name)?.c ?? '') : []) ctx.err(`simulátor: řádku „${line}“ v ${name} nerozumí, takže se chová, jako by tam nebyl\n`);
  }
  if (starts && root) for (const name of names) if (host.units[name] && !host.units[name].active) delete host.units[name].main;
  const last = host.journal.at(-1);
  const before = names.map((name) => ({ name, ...host.units[name] }));
  let code = control(ctx, args);
  for (const { name, enabled, active, main } of root ? before : []) {
    const unit = host.units[name];
    if (!unit) continue;
    if (['stop', 'restart', 'disable'].includes(verb) && active && main && unit.main?.pid === main.pid) Object.assign(unit.main, { ended: ctx.S.clock, how: 'code=killed, signal=TERM' });
    if (verb === 'disable' && enabled) ctx.err(`Removed "${UNITS}/multi-user.target.wants/${name}".\n`);
    if (starts && unit.failed) afterStart(ctx, name, last);
  }
  settle(host);
  return code;
}

/** Služby systému. Běží pořád a lekce na ně nesahají. */
export const services = () => SYSTEM.filter(({ unit }) => unit && unit !== 'ssh').map(({ unit }) => ({
  names: [`${unit}.service`], active: true,
  run(ctx, verb) {
    if (!verb.startsWith('is-')) return refuse(ctx, `simulátor: ${unit} patří systému, nech ho být. Nic se nezměnilo`);
    ctx.out(verb === 'is-active' ? 'active\n' : 'enabled\n');
    return 0;
  },
}));

function journalctl(ctx, args) {
  const text = args.filter((arg) => !['--no-pager', '-q'].includes(arg)).join(' ');
  const [, first, name, second] = /^(?:-n ?(\d+) )?-u ?([\w:.@-]+)(?: -n ?(\d+))?$/.exec(text) ?? [];
  if (!name) return refuse(ctx, 'simulátor: journalctl tu umí jen -u služba a k tomu -n počet');
  const unit = /\.\w+$/.test(name) ? name : `${name}.service`;
  // Zápisy ostatních smí číst root a členové skupiny adm. Kdo v ní není, vidí jen svoje.
  if (ctx.user !== 'root' && !groupsOf(ctx.fs, ctx.user).some((one) => one.name === 'adm')) return refuse(ctx, 'No journal files were opened due to insufficient permissions.');
  const all = records(ctx.H, ctx.H.journal.filter((entry) => entry.unit === unit));
  const lines = all.slice(Math.max(0, all.length - Number(first ?? second ?? 1000)));
  ctx.out(`${lines.join('\n') || '-- No entries --'}\n`);
  return 0;
}

// ---------------------------------------------------------------- manuál

/** Jméno a zápis jsou opsané z Ubuntu 24.04, volby jsou česky a jen ty, které simulátor umí. */
const MAN = {
  ls: [1, 'list directory contents', ['ls [OPTION]... [FILE]...'], { '-l': 'podrobně: práva, vlastník, skupina, velikost, čas', '-a': 'i jména začínající tečkou', '-d': 'složku samotnou, ne její obsah', '-h': 'velikosti s jednotkou, třeba 12K' }],
  cat: [1, 'concatenate files and print on the standard output', ['cat [OPTION]... [FILE]...'], { '-n': 'očísluje řádky' }],
  head: [1, 'output the first part of files', ['head [OPTION]... [FILE]...'], { '-n 5': 'kolik řádků, jinak deset' }],
  tail: [1, 'output the last part of files', ['tail [OPTION]... [FILE]...'], { '-n 5': 'kolik řádků, jinak deset' }],
  grep: [1, 'print lines that match patterns', ['grep [OPTION...] PATTERNS [FILE...]'], { '-i': 'nerozlišuje velká a malá písmena', '-n': 'přidá číslo řádku', '-r': 'projde i všechno ve složce', '-l': 'vypíše jen jména souborů, ve kterých něco našel', '-c': 'jen spočítá řádky', '-v': 'řádky, které vzoru neodpovídají' }],
  find: [1, 'search for files in a directory hierarchy', ['find [starting-point...] [expression]'], { "-name '*.log'": 'podle jména', '-type f': 'jen soubory, s d jen složky', '-size +10M': 'podle velikosti' }],
  mkdir: [1, 'make directories', ['mkdir [OPTION]... DIRECTORY...'], { '-p': 'založí i chybějící složky po cestě' }],
  cp: [1, 'copy files and directories', ['cp [OPTION]... SOURCE DEST', 'cp [OPTION]... SOURCE... DIRECTORY'], { '-r': 'i se vším, co je ve složce', '-p': 'zachová práva a čas' }],
  mv: [1, 'move (rename) files', ['mv [OPTION]... SOURCE DEST', 'mv [OPTION]... SOURCE... DIRECTORY'], {}],
  rm: [1, 'remove files or directories', ['rm [OPTION]... [FILE]...'], { '-r': 'složku i s obsahem', '-f': 'na nic se neptá a chybějící soubor přejde' }],
  chmod: [1, 'change file mode bits', ['chmod [OPTION]... MODE[,MODE]... FILE...', 'chmod [OPTION]... OCTAL-MODE FILE...'], { '-R': 'i na všechno ve složce' }],
  chown: [1, 'change file owner and group', ['chown [OPTION]... [OWNER][:[GROUP]] FILE...'], { '-R': 'i na všechno ve složce' }],
  ps: [1, 'report a snapshot of the current processes.', ['ps [options]'], { aux: 'všechny procesy s vlastníkem a zátěží', '-p 123': 'jen proces s tímhle číslem', '--sort=-%cpu': 'od nejnáročnějšího na procesor' }],
  kill: [1, 'send a signal to a process', ['kill [options] <pid> [...]'], { '-TERM': 'požádá o ukončení, výchozí', '-KILL': 'ukončí hned, bez úklidu' }],
  useradd: [8, 'create a new user or update default new user information', ['useradd [options] LOGIN'], { '-m': 'založí domovskou složku', '-s /bin/bash': 'přihlašovací shell', '-r': 'systémový účet pro službu', '-G skupina': 'další skupiny' }],
  usermod: [8, 'modify a user account', ['usermod [options] LOGIN'], { '-aG skupina': 'přidá do skupiny, ostatní nechá', '-G skupina': 'nastaví přesně tyhle doplňkové skupiny, z ostatních vyhodí; hlavní zůstane', '-s /bin/bash': 'změní shell' }],
  systemctl: [1, 'Control the systemd system and service manager', ['systemctl [OPTIONS...] COMMAND [UNIT...]'], { status: 'co služba dělá a poslední řádky logu', 'start, stop, restart': 'hned', 'enable, disable': 'po startu serveru', 'daemon-reload': 'znovu načte soubory služeb' }],
};
function man(ctx, args) {
  const name = args.at(-1);
  if (!name || args.length > (/^[1-8]$/.test(args[0]) ? 2 : 1) || name.startsWith('-')) return refuse(ctx, name ? 'simulátor: man umí jen jméno příkazu' : "What manual page do you want?\nFor example, try 'man man'.");
  if (!Object.hasOwn(MAN, name)) return refuse(ctx, `simulátor: výtah z manuálu pro ${name} tu není. Krátkou nápovědu ukáže help ${name}`, 16);
  const [section, about, synopsis, options] = MAN[name];
  const head = `${name.toUpperCase()}(${section})`;
  const title = section === 8 ? 'System Management Commands' : 'User Commands';
  const gap = ' '.repeat(Math.max(1, Math.floor((78 - 2 * head.length - title.length) / 2)));
  const rows = Object.entries(options).map(([flag, text]) => `       ${flag.padEnd(22)} ${text}`);
  ctx.out(`${head}${gap}${title}${gap}${head}\n\nNAME\n       ${name} - ${about}\n\nSYNOPSIS\n${synopsis.map((line) => `       ${line}`).join('\n')}\n${rows.length ? `\nOPTIONS\n${rows.join('\n')}\n` : ''}\n(Výtah ze skutečné stránky. Volby jsou česky a jen ty, které simulátor umí.)\n`);
  return 0;
}

// ---------------------------------------------------------------- co si téma nese

/** Skutečné rm a mv se u souboru, do kterého nesmíš psát, zeptají. Dotaz simulátor neumí, tak to aspoň neudělá potichu. */
const asking = (name, { flags, words }) => (ctx, args) => {
  const paths = name === 'mv' ? words.slice(0, -1).map((word) => ctx.path(landing(ctx, word, words.at(-1)))) : words.filter((word) => look(ctx, word).node).flatMap((word) => (/[rR]/.test([...flags].join('')) ? vfs.subtree(ctx.fs, ctx.path(word)) : [ctx.path(word)]));
  const guarded = paths.find((path) => ctx.fs[path]?.t === 'f' && !vfs.can(ctx.fs[path], ctx.user, 2, ctx.fs));
  if (!guarded || flags.has('f')) return COMMANDS[name].run(ctx, args);
  return refuse(ctx, `simulátor: do ${guarded} nesmíš psát, takže by se tu skutečné ${name} zeptalo, jestli to myslíš vážně. Dotaz simulátor neumí a nic se nestalo. Bez ptaní to udělá ${name} -f`);
};

/** Porty, na kterých něco poslouchá. Čí je cizí program, vidí jen root. */
function ss(ctx, args) {
  const letters = args.join('');
  if (args.some((arg) => !/^-[tlnp]+$/.test(arg)) || !['t', 'l', 'n'].every((letter) => letters.includes(letter))) return refuse(ctx, 'simulátor: ss tu umí jen ss -tln a s -p i programy: sudo ss -tlnp');
  const rows = [['127.0.0.53%lo', 53, 'systemd-resolve', 526, 'systemd-resolve', 15], ['0.0.0.0', 22, 'sshd', 1032, 'root', 3], ...ctx.H.procs.filter(({ port }) => port).map(({ port, cmd, pid, user }) => ['0.0.0.0', port, nameOf(cmd), pid, user, 3])];
  ctx.out('State  Recv-Q Send-Q Local Address:Port Peer Address:PortProcess\n');
  for (const [address, port, name, pid, user, fd] of ctx.host === 'notebook' ? [] : rows) {
    const who = letters.includes('p') && ['root', user].includes(ctx.user) ? `users:(("${name}",pid=${pid},fd=${fd}))` : '';
    ctx.out(`LISTEN 0      4096   ${address.padStart(13)}:${String(port).padEnd(4)}      0.0.0.0:*    ${who}\n`);
  }
  return 0;
}

/** Volby, které sdílené příkazy opravdu umí. Ostatní by přešly potichu, takže je tady odmítnou. */
const OPTIONS = { whoami: '', pwd: '', less: '', more: '', nano: '', uname: 'a', uptime: '', nproc: '', free: '', df: 'h', du: 'hsa', cp: 'rRafp', mv: 'f', rm: 'rRf', mkdir: 'p', rmdir: '', clear: '' };
const picky = (name, known) => (ctx, args) => {
  const start = ['less', 'more', 'nano'].includes(name) ? args.map((arg) => arg.replace(/^\+/, '-')) : args; // `less +F` je taky volba
  const found = strict(ctx, name, start, known, { mkdir: 'm', du: 'd' }[name]);
  if (!found) return 1;
  const run = ['rm', 'mv'].includes(name) ? asking(name, found) : COMMANDS[name].run;
  return (['whoami', 'pwd'].includes(name) ? noted(name, run) : run)(ctx, args);
};
const shared = (name) => ({ help: COMMANDS[name].help, run: noted(name, COMMANDS[name].run) });
const servers = (host) => host !== 'notebook';
const noTop = (ctx) => refuse(ctx, 'simulátor: top by obrazovku pořád překresloval. Jeden snímek téhož ukáže ps aux --sort=-%cpu');
export const commands = {
  ...Object.fromEntries(Object.entries(OPTIONS).map(([name, known]) => [name, { ...COMMANDS[name], run: picky(name, known) }])),
  ...Object.fromEntries(['hostname', 'cat', 'grep', 'find'].map((name) => [name, shared(name)])),
  ls: { help: 'co je ve složce; -l podrobně, -a i skryté, -d složku samotnou', run: list },
  ll: { help: '', run: (ctx, args) => list(ctx, ['-alF', ...args]) },
  ss: { help: 'kdo na jakém portu poslouchá: sudo ss -tlnp', run: noted('ss', ss) },
  lsof: { help: '', run: (ctx) => refuse(ctx, 'simulátor: lsof tu není. Kdo drží který port, ukáže sudo ss -tlnp') },
  stat: { help: "práva a vlastník ve zvoleném tvaru: stat -c '%a %A %n' soubor", run: noted('stat', stat) },
  touch: { help: 'založí prázdný soubor', run: touch },
  sleep: { ...COMMANDS.sleep, run(ctx, args) { tick(ctx.S); return COMMANDS.sleep.run(ctx, args); } },
  chmod: { help: 'změní práva: chmod u+x soubor, chmod 640 soubor', run: chmod },
  chown: { help: 'změní vlastníka a skupinu: sudo chown jana:web soubor', run: owning('chown') },
  chgrp: { help: 'změní skupinu souboru: sudo chgrp web soubor', run: owning('chgrp') },
  id: { help: 'číslo účtu a skupiny; id jana ukáže jiný účet', run: noted('id', identity) },
  groups: { help: 've kterých skupinách účet je', run: noted('id', memberships) },
  useradd: { help: 'založí účet: sudo useradd -m -s /bin/bash jana', on: servers, run: useradd },
  usermod: { help: 'změní účet: sudo usermod -aG skupina jana', on: servers, run: usermod },
  groupadd: { help: 'založí skupinu: sudo groupadd web', on: servers, run: groupadd },
  gpasswd: { help: 'přidá do skupiny -a, odebere -d: sudo gpasswd -a jana web', on: servers, run: gpasswd },
  sudo: { help: 'spustí příkaz jako správce; -u jana jako jiný účet', run: sudo },
  ps: { help: 'procesy tvého terminálu; ps aux všechny', run: noted('ps', ps) },
  pgrep: { help: 'najde číslo procesu podle jména; -a ukáže celý příkaz', run: noted('pgrep', patterned('pgrep', 2, pgrep)) },
  kill: { help: 'pošle procesu signál: kill číslo, kill -KILL číslo', run: noted('kill', kill) },
  pkill: { help: 'pošle signál procesům podle jména', run: noted('kill', patterned('pkill', 2, killByName('pkill', false))) },
  killall: { help: '', run: noted('kill', killByName('killall', true)) },
  top: { help: '', run: noTop }, htop: { help: '', run: noTop },
  systemctl: { help: 'řídí služby: status, start, stop, restart, enable, daemon-reload', on: servers, run: noted('systemctl', systemctl) },
  service: { help: '', on: servers, run: (ctx, args) => systemctl(ctx, [args[1], args[0]].filter(Boolean)) },
  journalctl: { help: 'log služby: journalctl -u krypta -n 20', on: servers, run: noted('journalctl', journalctl) },
  man: { help: 'manuál k příkazu: man grep', run: noted('man', man) },
};

/** Sedí v uloženém světě, co téma přidalo: procesy, služby, skupiny a časy? Žádný čas nesmí být v budoucnu, výpis by na něm spadl. */
export function whole({ clock, hosts, shell, course }) {
  const moment = (value) => Number.isInteger(value) && value >= 0 && value <= clock;
  const process = { pid: 'number', user: 'string', cmd: 'string', cwd: optional('string'), started: moment, svc: nullable('string'), cpu: optional('number'), port: optional('number'), lock: optional('string'), saves: optional((pair) => fits(['string'], pair) && pair.length === 2 && pair[0].startsWith('/')), deaf: optional('boolean'), asked: optional('boolean') };
  const service = {
    def: { exec: 'string', user: 'string', cwd: 'string', restart: 'string', wanted: ['string'], description: 'string', problem: nullable('string') },
    raw: nullable('string'), enabled: 'boolean', active: 'boolean', failed: 'boolean', since: optional(moment), targets: optional(['string']),
    main: optional({ pid: 'number', started: moment, ended: optional(moment), how: optional('string') }),
  };
  const frames = [shell, ...course.windows.filter(Boolean).map((window) => window.shell)].flat();
  return clock < 1e11 && fits([{ at: optional(moment) }], frames) && Object.values(hosts).every(({ fs, procs, units, booted, journal: entries }) => fits(optional(moment), booted) && fits([{ t: moment }], entries)
    && fits([process], procs) && fits(every(service), units) && fits(every({ g: optional('string'), by: optional('string'), at: optional(nullable(moment)) }), fs)
    && procs.every(({ svc }) => svc === null || Object.hasOwn(units, svc)) && Object.values(units).every(({ def, active, since: from }) => (!active || from !== undefined) && (def.problem !== null || wordsOf(def.exec).length > 0)));
}
