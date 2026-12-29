// Git v rozsahu, který hra učí: clone, status, add, commit, push, pull, log, diff, restore a reset --hard.
// host.git[cesta] = { base, ahead: [místní commity], index: { soubor: obsah, nebo null po smazání }, modes: { soubor: jde spustit? }, fetched: kam sahá origin/main po odmítnutém pull }; historii drží S.remote.
// Přidané právo ke spuštění se projeví až po git add, git status ho předem neukáže. Odebrané ukáže hned a git pull ho nepřepíše. Programu hry se nesleduje.
import * as vfs from './fs.js';
import { derive, noEntry } from './shell.js';
import { REPO_URL, appOf, diskFull } from './world.js';

export const remoteHead = (S) => S.remote.commits.at(-1);
export const remoteVersion = (S) => (remoteHead(S).files.VERSION ?? '').trim();

/** Běží na serveru opravdu poslední vydání? Přepsat číslo nestačí, na disku musí být všechno, co se od první verze změnilo. */
export function runsLatest(S, host) {
  const app = appOf(host);
  const [first] = S.remote.commits;
  return app?.ver === remoteVersion(S) && Object.entries(remoteHead(S).files)
    .every(([name, content]) => content === first.files[name] || content === vfs.textAt(host.fs, `${app.cwd}/${name}`));
}

/** Je verze `a` novější než `b`? Porovnávají se čísla, takže 1.10 je víc než 1.9. Text bez čísel verze není. */
export function newer(a, b) {
  const [x, y] = [a, b].map((text) => (text.match(/\d+/g) ?? []).map(Number));
  const at = x.findIndex((number, i) => number !== (y[i] ?? 0));
  return at >= 0 && x[at] > (y[at] ?? 0);
}
/** Je ve společném repozitáři aktualizace? Vrátit ho na první nebo ještě starší verzi aktualizace není. */
export const updated = (S) => newer(remoteVersion(S), S.remote.commits[0].files.VERSION);

const nextVersion = (text) => {
  const [, major, minor, patch = 0] = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(text) ?? [];
  return major ? `${major}.${minor}.${Number(patch) + 1}` : `${text || '1.0'}.1`;
};

/** Do společného repozitáře přibude další verze hry: bezpečnostní záplata v noci i zkouška nanečisto. */
export function publishNext(S, message) {
  const version = nextVersion(remoteVersion(S));
  S.remote.commits.push(commitOn(S, remoteHead(S), `${message} ${version}`, { ...remoteHead(S).files, VERSION: `${version}\n` }));
  return version;
}

const get = (files, name) => (Object.hasOwn(files, name) ? files[name] : undefined);
const commitsOf = (S, repo) => {
  const at = S.remote.commits.findIndex((c) => c.hash === repo.base);
  return [...S.remote.commits.slice(0, at + 1), ...repo.ahead];
};
const headOf = (S, repo) => commitsOf(S, repo).at(-1);

/** Soubory, jak je má uložit příští commit. */
function nextFiles(S, repo) {
  const files = { ...headOf(S, repo).files, ...repo.index };
  for (const [name, content] of Object.entries(files)) if (content === null) delete files[name];
  return files;
}

/** Nový commit. Číslo počítá z předka, zprávy, času a obsahu jako skutečný Git, takže ani dva stejně pojmenované nesplynou. */
function commitOn(S, before, msg, files, x = before.x) {
  let value = 2166136261;
  for (const char of `${before.hash}|${msg}|${S.clock}|${JSON.stringify(files)}`) value = Math.imul(value ^ char.codePointAt(0), 16777619);
  return { hash: (value >>> 0).toString(16).padStart(8, '0').slice(0, 7), msg, files, ...(x?.length ? { x } : {}) };
}

/** Jde soubor podle commitu spustit? Program hry vždycky, u ostatních si to commit pamatuje. */
const isGame = (path) => vfs.base(path) === 'krypta-server';
const executable = ({ x = [] }, name) => isGame(name) || x.includes(name);
/** Totéž pro příští commit: rozhoduje, jaké právo měl soubor při git add. */
const willRun = (S, repo, name) => isGame(name) || (get(repo.modes ?? {}, name) ?? executable(headOf(S, repo), name));

/** Git píše pod právy toho, kdo ho pustil. Chybějící podsložky si založí. */
function place(fs, path, content, user, exec) {
  const bin = isGame(path) ? { bin: 'krypta' } : {};
  if (!fs[vfs.parent(path)]) vfs.mkdir(fs, vfs.parent(path), user, true);
  if (fs[path]) Object.assign(fs[path], { c: content, o: user, m: exec ? 0o755 : 0o644 }, bin);
  else fs[path] = vfs.file(content, user, exec ? 0o755 : 0o644, bin);
}

/** Leží na disku přesně to, co by tam Git zapsal? Takového souboru se nedotkne, ani kdyby ve složce psát nesměl. */
const asWanted = (node, name, content, exec) => node?.t === 'f' && node.c === content && Boolean(node.m & 0o400) && Boolean(node.m & 0o100) === exec && (!isGame(name) || Boolean(node.bin));

/** Smí uživatel do složky zapisovat? U zatím neexistující rozhoduje nejbližší, která existuje. */
export function writable(fs, folder, user) {
  let up = folder;
  while (!fs[up]) up = vfs.parent(up);
  try {
    const node = vfs.at(fs, up, user);
    return node.t === 'd' && vfs.can(node, user, 2) && vfs.can(node, user, 1);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return false;
  }
}

export function cloneRepo(S, host, path, user) {
  const head = remoteHead(S);
  if (!host.fs[path]) vfs.mkdir(host.fs, path, user, true);
  host.fs[`${path}/.git`] = vfs.dir(user);
  for (const [name, content] of Object.entries(head.files)) place(host.fs, `${path}/${name}`, content, user, executable(head, name));
  host.git[path] = { base: head.hash, ahead: [], index: {} };
}

/** Do cizího repozitáře Git nesahá. Root přes sudo smí i do repozitáře toho, kdo sudo pustil. */
export function dubious(host, path, user) {
  const owner = host.fs[`${path}/.git`]?.o;
  if (owner === user || (user === 'root' && owner === host.user)) return null;
  return `fatal: detected dubious ownership in repository at '${path}' (složka patří uživateli ${owner})\n`;
}

/** Proč se uživatel nedostane do složky .git, nebo null. Všechno kromě prohlížení do ní i zapisuje. */
export function sealed(ctx, path, writes) {
  const folder = `${path}/.git`;
  const problem = noEntry(ctx, folder) ?? (writes && !vfs.can(ctx.fs[folder], ctx.user, 2) ? 'Permission denied' : null);
  return problem && `cannot open '${folder}': ${problem}`;
}

/** Sedí cesta na vzor po složkách? `**` je libovolně mnoho složek. */
const fitsPath = ([first, ...rest], path) => (first === undefined ? !path.length
  : first === '**' ? (rest.length ? path.some((_, i) => fitsPath(rest, path.slice(i))) : path.length > 0)
    : path.length > 0 && vfs.matches(first, path[0]) && fitsPath(rest, path.slice(1)));

/** Pravidla z .gitignore. Poslední, které sedí, vyhrává a `!` soubor vrátí, ale ne z ignorované složky. Lomítko jinde než na konci váže pravidlo ke kořeni.
 * Vrací, co z cesty se ignoruje jako první, nebo null. */
export function ignoredBy(rules, name, isFolder = false) {
  const real = name.split('/');
  const at = real.findIndex((part, i) => {
    const folder = isFolder || i < real.length - 1;
    const rule = rules.findLast((line) => {
      const text = line.replace(/^!/, '').replace(/\/$/, '');
      if (line.endsWith('/') && !folder) return false;
      return text.includes('/') ? fitsPath(text.replace(/^\//, '').split('/'), real.slice(0, i + 1)) : vfs.matches(text, part);
    });
    return Boolean(rule) && !rule.startsWith('!');
  });
  return at < 0 ? null : real.slice(0, at + 1).join('/');
}

/** Rozdíl pracovní složky a připravených změn proti poslednímu commitu, jak ho vidí `user`. V `locked` je, co nesmí číst. */
export function changes(S, host, path, user = 'root') {
  const repo = host.git[path];
  const committed = headOf(S, repo).files;
  const next = nextFiles(S, repo);
  const rules = (host.fs[`${path}/.gitignore`]?.c ?? '').split('\n').map((rule) => rule.trimEnd()).filter((rule) => rule && !rule.startsWith('#'));
  const ignored = (name, isFolder) => ignoredBy(rules, name, isFolder);
  const last = headOf(S, repo);
  const disk = {};
  const { found, denied } = vfs.walk(host.fs, path, user);
  const visible = new Set(found);
  const locked = [];
  // Sledované soubory v zavřené složce. Git o nich nezjistí nic, ani jestli tam ještě jsou.
  const hidden = new Set(Object.keys(next).filter((name) => !vfs.reachable(host.fs, `${path}/${name}`, user)));
  for (const key of vfs.subtree(host.fs, path)) {
    const name = key.slice(path.length + 1);
    if (host.fs[key].t !== 'f' || name.startsWith('.git/')) continue;
    if (!visible.has(key) && !Object.hasOwn(next, name)) continue; // o obsahu zavřené složky Git neví
    disk[name] = host.fs[key].c;
    if (!vfs.readable(host.fs, key, user)) locked.push(name);
  }
  const runs = (name, wanted = willRun(S, repo, name)) => wanted && (isGame(name) || hidden.has(name) || Boolean(host.fs[`${path}/${name}`]?.m & 0o100));
  return {
    staged: Object.keys({ ...committed, ...next }).filter((name) => get(committed, name) !== get(next, name) || (Object.hasOwn(next, name) && willRun(S, repo, name) !== executable(last, name))),
    modified: Object.keys(next).filter((name) => !hidden.has(name) && (get(disk, name) !== next[name] || runs(name) !== willRun(S, repo, name))),
    untracked: Object.keys(disk).filter((name) => !Object.hasOwn(next, name) && !ignored(name)),
    ignored: Object.keys(disk).filter((name) => !Object.hasOwn(next, name) && ignored(name)),
    committed, next, disk, runs, locked, hidden, ignoredBy: ignored, closed: denied.map((folder) => folder.slice(path.length + 1)),
  };
}

/** Řádky textu. Poslední bez konce řádku si nese značku, jakou u něj Git vypisuje. */
export const linesOf = (text) => {
  const lines = text.split('\n');
  const rest = lines.pop();
  return rest ? [...lines, `${rest}\n\\ No newline at end of file`] : lines;
};

/** Rozdíl po řádcích i s pořadím: řádky, které ubyly (-) a přibyly (+). Co se nezměnilo, vynechá. */
function lineDiff(old = '', now = '') {
  const [before, after] = [linesOf(old), linesOf(now)];
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  const [a, b] = [before, after].map((lines) => lines.slice(start, lines.length - end));
  // Nejdelší společná část. U obřích změn by se počítala dlouho, tam stačí všechno staré a všechno nové.
  const common = a.length * b.length > 1e6 ? null : Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  if (!common) return [...a.map((line) => `-${line}`), ...b.map((line) => `+${line}`)];
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  }
  const out = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
    else if (j >= b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) out.push(`-${a[i++]}`);
    else out.push(`+${b[j++]}`);
  }
  return out;
}

function diffStat(old, now) {
  const lines = lineDiff(old, now);
  const count = (sign) => lines.filter((line) => line[0] === sign).length;
  return `${lines.length} ${'+'.repeat(Math.min(40, count('+')))}${'-'.repeat(Math.min(40, count('-')))}`;
}

/** Stojí nový soubor v cestě něčemu, co Git nesleduje? Třeba souboru nebo složce stejného jména. */
function inTheWay(host, path, name) {
  if (host.fs[`${path}/${name}`]) return true;
  for (let up = vfs.parent(`${path}/${name}`); up.length > path.length; up = vfs.parent(up)) if (host.fs[up]?.t === 'f') return true;
  return false;
}

/** Stáhne novou verzi. Vrací { ok, changed, text }. Když by přepsal cokoliv místního, nezmění nic. */
export function pullRepo(S, host, path, user) {
  const repo = host.git[path];
  const target = remoteHead(S);
  const refuse = (text) => ({ ok: false, text });
  const names = (list) => list.map((name) => `\t${name}\n`).join('');
  if (repo.base === target.hash) return { ok: true, changed: false, text: 'Already up to date.\n' };
  repo.fetched = target.hash; // stažené už je, i když se to nepovede spojit
  if (repo.ahead.length) return refuse('fatal: Not possible to fast-forward, aborting.\nhint: tvůj commit zůstal jen tady; zahodí ho git reset --hard origin/main\n');
  if (diskFull(host)) return refuse('fatal: write error: No space left on device\n');
  const local = changes(S, host, path);
  const before = local.committed;
  const last = headOf(S, repo);
  const touched = Object.keys({ ...before, ...target.files }).filter((name) => get(before, name) !== get(target.files, name) || executable(last, name) !== executable(target, name));
  const edited = touched.filter((name) => local.modified.includes(name) || local.staged.includes(name));
  if (edited.length) return refuse(`error: Your local changes to the following files would be overwritten by merge:\n${names(edited)}Please commit your changes or stash them before you merge.\nAborting\n`);
  const untracked = touched.filter((name) => get(before, name) === undefined && inTheWay(host, path, name));
  if (untracked.length) return refuse(`error: The following untracked working tree files would be overwritten by merge:\n${names(untracked)}Please move or remove them before you merge.\nAborting\n`);
  const locked = touched.find((name) => !writable(host.fs, vfs.parent(`${path}/${name}`), user));
  if (locked) return refuse(`error: unable to create file ${locked}: Permission denied\n`);
  const from = repo.base;
  for (const name of touched) {
    const content = get(target.files, name);
    if (content === undefined) delete host.fs[`${path}/${name}`];
    else {
      // Právo, které si hráč na serveru sám přidal nebo programu hry sebral, stažení nezmění. To z předchozího commitu platí, jen dokud ho má i nový.
      const node = host.fs[`${path}/${name}`];
      const own = Boolean(node?.m & 0o100);
      place(host.fs, `${path}/${name}`, content, user, isGame(name) && node ? own : executable(target, name) || (!executable(last, name) && own));
    }
  }
  repo.base = target.hash;
  return { ok: true, changed: true, text: `Updating ${from}..${target.hash}\nFast-forward\n${touched.map((n) => ` ${n.padEnd(14)} | ${diffStat(get(before, n), get(target.files, n))}\n`).join('')} ${touched.length} files changed\n` };
}

/** Repozitář, ve kterém složka leží. U vnořených platí ten nejbližší. */
export const findRepo = (host, cwd) => Object.keys(host.git).filter((path) => host.fs[`${path}/.git`]?.t === 'd' && (cwd === path || cwd.startsWith(`${path}/`))).sort((a, b) => b.length - a.length)[0];

/** Volby, které simulátor opravdu umí. Neznámou odmítne: potichu přeskočené --dry-run by změnu provedlo. */
const MISSION_OPTIONS = {
  status: { known: ['-s', '--short', '--porcelain'] },
  log: { known: ['--oneline', '--decorate', '--graph', '--all'], valued: ['-n'] },
  diff: { known: ['--cached', '--staged'] },
  clone: { known: ['-q', '--quiet', '--progress', '--single-branch'], valued: ['--depth', '-b', '--branch'] },
  add: { known: ['-A', '--all', '-u', '--update', '-v', '--verbose'] },
  commit: { known: ['-a', '--all', '-q', '--quiet', '-v', '--verbose'], valued: ['-m', '--message'] },
  push: { known: ['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose'] },
  pull: { known: ['-q', '--quiet', '-v', '--verbose', '--ff-only', '--ff', '--no-rebase'] },
  reset: { known: ['--hard'] },
  restore: { known: ['-S', '--staged', '-W', '--worktree', '-q', '--quiet'] },
};

export function parseArgs(verb, args, OPTIONS = MISSION_OPTIONS) {
  const spec = Object.hasOwn(OPTIONS, verb) ? OPTIONS[verb] : null;
  const found = { words: [], paths: [], flags: new Set(), values: {} };
  if (!spec) return { ...found, words: args.filter((a) => !a.startsWith('-')), flags: new Set(args) };
  const { known, valued = [] } = spec;
  const take = (flag, value) => {
    if (value === undefined) found.empty = flag;
    found.values[flag] = [...(found.values[flag] ?? []), value ?? ''];
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const long = /^(--[\w-]+)=(.*)$/s.exec(arg);
    if (arg === '--') return { ...found, words: [...found.words, ...args.slice(i + 1)], paths: args.slice(i + 1) };
    if (long && valued.includes(long[1])) take(long[1], long[2]);
    else if (valued.includes(arg)) take(arg, args[(i += 1)]);
    else if (arg.startsWith('--')) {
      if (!known.includes(arg)) return { bad: arg };
      found.flags.add(arg);
    } else if (/^-\w/.test(arg)) {
      for (let j = 1; j < arg.length; j += 1) {
        const flag = `-${arg[j]}`;
        if (valued.includes(flag)) {
          take(flag, arg.slice(j + 1) || args[(i += 1)]);
          break;
        }
        if (!known.includes(flag)) return { bad: flag };
        found.flags.add(flag);
      }
    } else found.words.push(arg);
  }
  return found;
}

/** Co se se souborem stalo, písmenem z git status -s. */
const change = (old, now) => (old === undefined ? 'A' : now === undefined ? 'D' : 'M');
const LONG = { A: 'new file:  ', D: 'deleted:   ', M: 'modified:  ' };

const refuse = (ctx, why) => {
  ctx.err(`simulátor: ${why}, nic se nezměnilo\n`);
  return 1;
};

/** Kde stojí větev proti tomu, co Git ze společného repozitáře naposledy stáhl. */
function branchState(S, repo) {
  const at = (hash) => S.remote.commits.findIndex((commit) => commit.hash === hash);
  const behind = at(repo.fetched ?? repo.base) - at(repo.base);
  const ahead = repo.ahead.length;
  if (behind > 0 && ahead) return `Your branch and 'origin/main' have diverged,\nand have ${ahead} and ${behind} different commits each, respectively.`;
  if (behind > 0) return `Your branch is behind 'origin/main' by ${behind} commit(s), and can be fast-forwarded.\n  (use "git pull" to update your local branch)`;
  return `Your branch is ${ahead ? `ahead of 'origin/main' by ${ahead} commit(s).` : "up to date with 'origin/main'."}`;
}

const VERBS = {
  status(ctx, { repo, state }, { flags }) {
    const { committed, next, disk } = state;
    if (['-s', '--short', '--porcelain'].some((flag) => flags.has(flag))) {
      for (const n of [...new Set([...state.staged, ...state.modified])].sort()) {
        const staged = state.staged.includes(n) ? change(get(committed, n), get(next, n)) : ' ';
        ctx.out(`${staged}${state.modified.includes(n) ? change(get(next, n), get(disk, n)) : ' '} ${n}\n`);
      }
      for (const n of state.untracked) ctx.out(`?? ${n}\n`);
      return 0;
    }
    ctx.out(`On branch main\n${branchState(ctx.S, repo)}\n`);
    if (state.staged.length) ctx.out(`\nChanges to be committed:\n${state.staged.map((n) => `\t${LONG[change(get(committed, n), get(next, n))]} ${n}\n`).join('')}`);
    if (state.modified.length) ctx.out(`\nChanges not staged for commit:\n${state.modified.map((n) => `\t${LONG[change(get(next, n), get(disk, n))]} ${n}\n`).join('')}`);
    if (state.untracked.length) ctx.out(`\nUntracked files:\n${state.untracked.map((n) => `\t${n}\n`).join('')}`);
    if (!state.staged.length) ctx.out(state.modified.length || state.untracked.length ? '\nno changes added to commit\n' : 'nothing to commit, working tree clean\n');
    return 0;
  },
  log(ctx, { repo }, { flags, values }) {
    const count = Number(values['-n']?.at(-1) ?? Infinity);
    for (const c of commitsOf(ctx.S, repo).reverse().slice(0, count)) ctx.out(flags.has('--oneline') ? `${c.hash} ${c.msg}\n` : `commit ${c.hash}\n\n    ${c.msg}\n\n`);
    return 0;
  },
  'rev-parse': (ctx, { repo }) => void ctx.out(`${headOf(ctx.S, repo).hash}\n`),
  remote: (ctx, _, { flags, words }) => (words.length ? refuse(ctx, 'git remote adresu jen vypíše: git remote -v') : void ctx.out(flags.has('-v') ? `origin\t${REPO_URL} (fetch)\norigin\t${REPO_URL} (push)\n` : 'origin\n')),
  /** Bez voleb ukáže, co ještě není připravené, s --cached přesně to, co uloží příští commit, a s HEAD obojí. */
  diff(ctx, { path, repo, state }, { flags, words }) {
    const cached = flags.has('--staged') || flags.has('--cached');
    const head = words[0] === 'HEAD';
    const old = cached || head ? state.committed : state.next;
    const now = cached ? state.next : state.disk;
    const known = Object.keys({ ...state.committed, ...state.next, ...state.disk });
    const last = headOf(ctx.S, repo);
    const oldRuns = (name) => (cached || head ? executable(last, name) : willRun(ctx.S, repo, name));
    const nowRuns = (name) => (cached ? willRun(ctx.S, repo, name) : head ? state.runs(name, willRun(ctx.S, repo, name) || executable(last, name)) : state.runs(name));
    const mode = (name) => (get(old, name) === undefined || get(now, name) === undefined || oldRuns(name) === nowRuns(name) ? ''
      : [['old', oldRuns(name)], ['new', nowRuns(name)]].map(([word, runs]) => `${word} mode ${runs ? '100755' : '100644'}\n`).join(''));
    let names = known.filter((name) => (get(old, name) !== get(now, name) || mode(name)) && (Object.hasOwn(state.committed, name) || Object.hasOwn(state.next, name))).sort();
    const wanted = [];
    for (const word of words.slice(head ? 1 : 0)) {
      const inside = select(ctx, path, word, known);
      if (!inside) return 128;
      if (!inside.length) {
        ctx.err(`fatal: ambiguous argument '${word}': unknown revision or path not in the working tree.\n`);
        return 128;
      }
      wanted.push(...inside);
    }
    if (wanted.length) names = names.filter((name) => wanted.includes(name));
    if (!cached) {
      skipHidden(ctx, state, wanted);
      names = names.filter((name) => !state.hidden.has(name));
      if (refuseLocked(ctx, state, names)) return 128;
    }
    for (const name of names) ctx.out(`diff --git a/${name} b/${name}\n${mode(name)}${lineDiff(get(old, name), get(now, name)).map((line) => `${line}\n`).join('')}`);
    return 0;
  },
  add(ctx, { path, repo, state }, { flags, words }) {
    const tracked = flags.has('-u') || flags.has('--update');
    const all = tracked || flags.has('-A') || flags.has('--all');
    const pool = [...state.modified, ...(tracked ? [] : state.untracked)];
    if (!words.length && !all) {
      ctx.err('Nothing specified, nothing added.\n');
      return 0;
    }
    const named = words.length ? [] : Object.keys(state.next);
    const wanted = new Set(words.length ? [] : pool);
    const skipped = [];
    for (const word of words) {
      const inside = select(ctx, path, word, Object.keys({ ...state.next, ...state.disk }));
      if (!inside) return 128;
      const full = ctx.path(word);
      const isFolder = ctx.fs[full]?.t === 'd';
      const ignored = full !== path && state.ignoredBy(full.slice(path.length + 1), isFolder);
      if (ctx.fs[full] && ignored && !inside.some((name) => Object.hasOwn(state.next, name))) {
        skipped.push(ignored);
        continue;
      }
      if (!inside.length && !isFolder) { // prázdná složka není chyba
        ctx.err(`fatal: pathspec '${word}' did not match any files\n`);
        return 128;
      }
      named.push(...inside);
      for (const name of inside) if (pool.includes(name)) wanted.add(name);
    }
    if (refuseLocked(ctx, state, [...wanted, ...named.filter((name) => Object.hasOwn(state.next, name))])) return 128;
    stage(ctx, path, repo, state, [...wanted], named);
    if (skipped.length) ctx.err(`The following paths are ignored by one of your .gitignore files:\n${[...new Set(skipped)].join('\n')}\n`);
    return skipped.length ? 1 : 0;
  },
  commit(ctx, { path, repo, state }, { flags, values, words }) {
    const { S, H: host } = ctx;
    const message = [...(values['-m'] ?? []), ...(values['--message'] ?? [])].map((text) => text.trim()).filter(Boolean).join('\n\n');
    if (words.length) {
      ctx.err('simulátor: commit cesty nebere, vyber soubory přes git add\n');
      return 1;
    }
    if (!message) {
      ctx.err('Aborting commit due to empty commit message. (Zprávu napiš rovnou: git commit -m "co se změnilo")\n');
      return 1;
    }
    if (flags.has('-a') || flags.has('--all')) {
      skipHidden(ctx, state);
      if (refuseLocked(ctx, state, state.modified)) return 128;
      stage(ctx, path, repo, state, state.modified, Object.keys(state.next));
    }
    const { staged, next } = changes(S, host, path);
    if (!staged.length) {
      ctx.out('On branch main\nno changes added to commit (use "git add" and/or "git commit -a")\n');
      return 1;
    }
    const last = headOf(S, repo);
    const made = commitOn(S, last, message, next, Object.keys(next).filter((name) => !isGame(name) && willRun(S, repo, name)));
    repo.ahead.push(made);
    Object.assign(repo, { index: {}, modes: {} });
    ctx.out(`[main ${made.hash}] ${message}\n ${staged.length} file(s) changed\n`);
    return 0;
  },
  push(ctx, { repo }, { words }) {
    const { S } = ctx;
    if (!remoteWords(ctx, words)) return 1;
    if (ctx.host !== 'notebook') {
      ctx.err('ERROR: klíč serveru smí kód jen číst.\nfatal: Could not read from remote repository.\n');
      return 128;
    }
    if (repo.base !== remoteHead(S).hash) {
      ctx.err(' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs\nhint: Updates were rejected because the remote contains work that you do not have locally.\n');
      return 1;
    }
    if (!repo.ahead.length) return void ctx.err('Everything up-to-date\n');
    const from = repo.base;
    S.remote.commits.push(...repo.ahead);
    repo.base = repo.ahead.at(-1).hash;
    repo.fetched = repo.base;
    repo.ahead = [];
    ctx.err(`To ${REPO_URL}\n   ${from}..${repo.base}  main -> main\n`);
    return 0;
  },
  pull(ctx, { path }, { words }) {
    if (!remoteWords(ctx, words)) return 1;
    const result = pullRepo(ctx.S, ctx.H, path, ctx.user);
    ctx[result.ok ? 'out' : 'err'](result.text);
    return result.ok ? 0 : 1;
  },
  /** Jen zahození místních commitů a změn: reset --hard [HEAD | origin/main]. */
  reset(ctx, { path, repo, state }, { flags, paths, words: [to = 'HEAD', ...more] }) {
    if (!flags.has('--hard') || more.length || paths.length || !['HEAD', 'origin/main'].includes(to)) return refuse(ctx, 'git reset umí jen --hard HEAD a --hard origin/main');
    const ahead = to === 'origin/main' ? [] : repo.ahead;
    const base = to === 'origin/main' ? repo.fetched ?? repo.base : repo.base;
    const target = headOf(ctx.S, { base, ahead });
    const { files, hash, msg } = target;
    const extra = Object.keys(state.next).filter((name) => get(files, name) === undefined && ctx.fs[`${path}/${name}`]?.t === 'f');
    const changed = Object.keys(files).filter((name) => !asWanted(ctx.fs[`${path}/${name}`], name, files[name], executable(target, name)));
    // Napřed všechny překážky, ať se nevrátí jen půlka souborů.
    const blocked = [...extra, ...changed].find((name) => ctx.fs[`${path}/${name}`]?.t === 'd' || !writable(ctx.fs, vfs.parent(`${path}/${name}`), ctx.user));
    if (blocked) {
      ctx.err(`error: unable to unlink old '${blocked}': Permission denied\nfatal: Could not reset index file to revision '${to}'.\n`);
      return 1;
    }
    Object.assign(repo, { base, ahead, index: {}, modes: {} });
    for (const name of extra) delete ctx.fs[`${path}/${name}`];
    for (const name of changed) place(ctx.fs, `${path}/${name}`, files[name], ctx.user, executable(target, name));
    ctx.out(`HEAD is now at ${hash} ${msg}\n`);
    return 0;
  },
  /** --staged jen vyjme soubor z připravených změn, práci na disku nechá být. */
  restore(ctx, { path, repo, state }, { flags, words }) {
    if (!words.length) {
      ctx.err('fatal: you must specify path(s) to restore\n');
      return 128;
    }
    const index = flags.has('-S') || flags.has('--staged');
    const disk = !index || flags.has('-W') || flags.has('--worktree');
    const source = index ? state.committed : state.next;
    const last = headOf(ctx.S, repo);
    const runs = Object.fromEntries(Object.keys(source).map((name) => [name, index ? executable(last, name) : willRun(ctx.S, repo, name)]));
    // Napřed všechna jména, teprve pak první změna: kvůli překlepu v druhém jméně se nesmí vrátit soubor z prvního.
    const wanted = [];
    for (const word of words) {
      const names = select(ctx, path, word, Object.keys({ ...source, ...state.next }));
      if (!names) return 128;
      if (!names.length) {
        ctx.err(`error: pathspec '${word}' did not match any file(s) known to git\n`);
        return 1;
      }
      wanted.push(names);
    }
    const all = [...new Set(wanted.flat())];
    // Nově přidaný soubor v commitu není, takže s --staged --worktree zmizí i z disku.
    const placed = disk ? all.filter((name) => (get(source, name) === undefined ? ctx.fs[`${path}/${name}`]?.t === 'f' : !asWanted(ctx.fs[`${path}/${name}`], name, source[name], runs[name]))) : [];
    // I překážky na disku napřed: připravený obsah je jen v indexu, po napůl hotovém návratu by nebyl odkud vzít.
    for (const name of placed) {
      const why = !writable(ctx.fs, vfs.parent(`${path}/${name}`), ctx.user) ? 'Permission denied' : ctx.fs[`${path}/${name}`]?.t === 'd' ? 'Is a directory' : null;
      if (why) {
        ctx.err(`error: unable to create file ${name}: ${why}\n`);
        return 1;
      }
    }
    if (index) for (const name of all) {
      delete repo.index[name];
      delete repo.modes?.[name];
    }
    for (const name of placed) {
      if (get(source, name) === undefined) delete ctx.fs[`${path}/${name}`];
      else place(ctx.fs, `${path}/${name}`, source[name], ctx.user, runs[name]);
    }
    return 0;
  },
};

/** Připraví pro commit obsah souborů `wanted` a u sledovaných z `named` i to, jestli jdou spustit. */
function stage(ctx, path, repo, state, all, more) {
  const [wanted, named] = [all, more].map((names) => names.filter((name) => !state.hidden.has(name)));
  for (const name of wanted) repo.index[name] = get(state.disk, name) ?? null;
  repo.modes ??= {};
  for (const name of new Set([...wanted, ...named])) {
    const node = ctx.fs[`${path}/${name}`];
    if (node?.t === 'f' && (Object.hasOwn(state.next, name) || wanted.includes(name))) repo.modes[name] = Boolean(node.m & 0o100);
    else delete repo.modes[name];
  }
  // Co se od posledního commitu neliší, připravené není. Jinak by to po stažení cizí změny vypadalo jako její vrácení.
  const last = headOf(ctx.S, repo);
  for (const name of Object.keys({ ...repo.index, ...repo.modes })) {
    if (get(repo.index, name) === (get(last.files, name) ?? null)) delete repo.index[name];
    if (!Object.hasOwn(repo.index, name) && (!Object.hasOwn(last.files, name) || repo.modes[name] === executable(last, name))) delete repo.modes[name];
  }
}

/** O sledovaném souboru v zavřené složce Git jen řekne, že se k němu nedostal. `wanted` je výběr, prázdný znamená všechno. */
function skipHidden(ctx, state, wanted = []) {
  for (const name of state.hidden) if (!wanted.length || wanted.includes(name)) ctx.err(`${name}: Permission denied\n`);
}

/** Soubor, který uživatel nesmí číst, Git nepřidá ani neukáže. Zavřenou složku jen přeskočí. */
function refuseLocked(ctx, state, names) {
  const name = names.find((one) => state.locked.includes(one) && !state.hidden.has(one));
  if (name) ctx.err(`error: open("${name}"): Permission denied\nfatal: soubor ${name} nejde přečíst, nic se nezměnilo\n`);
  return Boolean(name);
}

/** Soubory repozitáře, které odpovídají zadané cestě: přesně tenhle, nebo všechno ve složce. */
function select(ctx, path, word, names) {
  if (word === '') {
    ctx.err('fatal: empty string is not a valid pathspec. please use . instead if you meant to match all paths\n');
    return null;
  }
  const full = ctx.path(word);
  if (full === path) return names;
  if (!full.startsWith(`${path}/`)) {
    ctx.err(`fatal: ${word}: '${word}' is outside repository at '${path}'\n`);
    return null;
  }
  const name = full.slice(path.length + 1);
  return names.filter((n) => (n === name && !word.endsWith('/')) || n.startsWith(`${name}/`));
}

/** `git push origin main`: jiné úložiště ani větev tahle hra nemá. */
function remoteWords(ctx, [remote = 'origin', branch = 'main']) {
  if (remote === 'origin' && ['main', 'HEAD'].includes(branch)) return true;
  ctx.err(remote === 'origin' ? `error: src refspec ${branch} does not match any\n` : `fatal: '${remote}' does not appear to be a git repository\n`);
  return false;
}

export function git(outer, argv) {
  let args = [...argv];
  let ctx = outer;
  while (args[0] === '-C' || args[0] === '-c') {
    if (args[0] === '-C') {
      const problem = noEntry(ctx, args[1] ?? '.');
      if (problem) {
        ctx.err(`fatal: cannot change to '${args[1] ?? ''}': ${problem}\n`);
        return 128;
      }
      ctx = derive(ctx, { cwd: ctx.path(args[1] ?? '.') }); // i cesty k souborům platí odsud
    }
    args = args.slice(2);
  }
  const { S, H: host } = ctx;
  const [verb, ...rest] = args;
  if (!verb || verb === 'help' || verb === '--help') {
    ctx.out('git clone URL · status · add · commit -m "zpráva" · push · pull · log --oneline · diff · restore SOUBOR\n');
    return 0;
  }
  if (verb === '--version' || verb === 'version') return void ctx.out('git version 2.52.0\n');
  if (verb === 'config') return 0;
  const parsed = parseArgs(verb, rest);
  if (parsed.bad) {
    ctx.err(`simulátor: git ${verb} neumí volbu ${parsed.bad}, nic se nezměnilo\n`);
    return 129;
  }
  if (parsed.empty) {
    ctx.err(`error: option \`${parsed.empty.replace(/^-+/, '')}' requires a value\n`);
    return 129;
  }
  if (verb === 'clone') return clone(ctx, parsed);
  if (['init', 'checkout', 'switch', 'branch', 'merge', 'rebase', 'stash', 'tag', 'fetch', 'revert', 'cherry-pick', 'rm', 'mv', 'clean'].includes(verb)) {
    ctx.err(`simulátor: git ${verb} tady není potřeba, vystačíš si s clone, status, add, commit, push, pull, log, diff a restore\n`);
    return 1;
  }
  const path = findRepo(host, ctx.cwd);
  if (!path) {
    ctx.err('fatal: not a git repository (or any of the parent directories): .git\n');
    return 128;
  }
  if (!Object.hasOwn(VERBS, verb)) {
    ctx.err(`git: '${verb}' is not a git command. See 'git --help'.\n`);
    return 1;
  }
  // Do složky, ve které hráč stojí, už nemusí smět: někdo ji mezitím mohl zavřít.
  const shut = sealed(ctx, path, !['status', 'log', 'diff'].includes(verb));
  if (shut) {
    ctx.err(`fatal: ${shut}\n`);
    return 128;
  }
  const foreign = dubious(host, path, ctx.user);
  if (foreign) {
    ctx.err(foreign);
    return 128;
  }
  const state = changes(S, host, path, ctx.user);
  if (verb === 'status') skipHidden(ctx, state);
  if (['add', 'status'].includes(verb)) for (const folder of state.closed) ctx.err(`warning: could not open directory '${folder}/': Permission denied\n`);
  return VERBS[verb](ctx, { path, repo: host.git[path], state }, parsed) ?? 0;
}

function clone(ctx, { values, words: [url, target] }) {
  const { S, H: host } = ctx;
  const branch = (values['-b'] ?? values['--branch'])?.at(-1) ?? 'main';
  if (!url) {
    ctx.err('fatal: You must specify a repository to clone.\n');
    return 129;
  }
  if (url.replace(/\.git$/, '').replace(/\/$/, '') !== REPO_URL.replace(/\.git$/, '')) {
    ctx.err(`fatal: repository '${url}' not found\n`);
    return 128;
  }
  if (branch !== 'main') {
    ctx.err(`fatal: Remote branch ${branch} not found in upstream origin\n`);
    return 128;
  }
  if (!ctx.fs[ctx.cwd]) {
    ctx.err('fatal: Unable to read current working directory: No such file or directory\n');
    return 128;
  }
  const name = target ?? 'server';
  const path = ctx.path(name);
  if (ctx.fs[path] && (ctx.fs[path].t !== 'd' || vfs.children(ctx.fs, path).length)) {
    ctx.err(`fatal: destination path '${name}' already exists and is not an empty directory.\n`);
    return 128;
  }
  if (!writable(ctx.fs, ctx.fs[path] ? path : vfs.parent(path), ctx.user)) {
    ctx.err(`fatal: could not create work tree dir '${name}': Permission denied\n`);
    return 128;
  }
  cloneRepo(S, host, path, ctx.user);
  ctx.err(`Cloning into '${name}'...\nReceiving objects: 100% (7/7), done.\n`);
  return 0;
}
