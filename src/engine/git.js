// Git v rozsahu, který hra učí: clone, status, add, commit, push, pull, log, diff a restore.
// host.git[cesta] = { base, ahead: [místní commity], index: { soubor: obsah, nebo null po smazání } }; historii drží S.remote.
import * as vfs from './fs.js';
import { derive } from './shell.js';
import { REPO_URL, diskFull } from './world.js';

export const remoteHead = (S) => S.remote.commits.at(-1);
export const remoteVersion = (S) => (remoteHead(S).files.VERSION ?? '').trim();

const nextVersion = (text) => {
  const [, major, minor, patch = 0] = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(text) ?? [];
  return major ? `${major}.${minor}.${Number(patch) + 1}` : `${text || '1.0'}.1`;
};

/** Do společného repozitáře přibude další verze hry: bezpečnostní záplata v noci i zkouška nanečisto. */
export function publishNext(S, message) {
  const version = nextVersion(remoteVersion(S));
  S.remote.commits.push({ hash: makeHash(S, version), msg: `${message} ${version}`, files: { ...remoteHead(S).files, VERSION: `${version}\n` } });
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

export function makeHash(S, text) {
  let value = 2166136261;
  for (const char of `${text}|${S.clock}|${S.remote.commits.length}`) value = Math.imul(value ^ char.codePointAt(0), 16777619);
  return (value >>> 0).toString(16).padStart(8, '0').slice(0, 7);
}

/** Git píše pod právy toho, kdo ho pustil. Chybějící podsložky si založí. */
function place(fs, path, content, user) {
  const bin = vfs.base(path) === 'krypta-server' ? { bin: 'krypta' } : {};
  if (!fs[vfs.parent(path)]) vfs.mkdir(fs, vfs.parent(path), user, true);
  if (fs[path]) Object.assign(fs[path], { c: content, o: user });
  else fs[path] = vfs.file(content, user, bin.bin ? 0o755 : 0o644, bin);
}

/** Smí uživatel do složky zapisovat? U zatím neexistující rozhoduje nejbližší, která existuje. */
function writable(fs, folder, user) {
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
  for (const [name, content] of Object.entries(head.files)) place(host.fs, `${path}/${name}`, content, user);
  host.git[path] = { base: head.hash, ahead: [], index: {} };
}

/** Do cizího repozitáře Git nesahá. Root přes sudo smí i do repozitáře toho, kdo sudo pustil. */
export function dubious(host, path, user) {
  const owner = host.fs[`${path}/.git`]?.o;
  if (owner === user || (user === 'root' && owner === host.user)) return null;
  return `fatal: detected dubious ownership in repository at '${path}' (složka patří uživateli ${owner})\n`;
}

/** Rozdíl pracovní složky a připravených změn proti poslednímu commitu. */
export function changes(S, host, path) {
  const repo = host.git[path];
  const committed = headOf(S, repo).files;
  const next = nextFiles(S, repo);
  const rules = (get(committed, '.gitignore') ?? '').split('\n').filter(Boolean);
  const ignored = (name) => rules.some((rule) => (rule.endsWith('/') ? name.startsWith(rule) : name === rule));
  const disk = {};
  for (const key of vfs.subtree(host.fs, path)) {
    const name = key.slice(path.length + 1);
    if (host.fs[key].t === 'f' && !name.startsWith('.git/')) disk[name] = host.fs[key].c;
  }
  return {
    staged: Object.keys({ ...committed, ...next }).filter((name) => get(committed, name) !== get(next, name)),
    modified: Object.keys(next).filter((name) => get(disk, name) !== next[name]),
    untracked: Object.keys(disk).filter((name) => !Object.hasOwn(next, name) && !ignored(name)),
    ignored: Object.keys(disk).filter((name) => !Object.hasOwn(next, name) && ignored(name)),
    committed, next, disk,
  };
}

function diffStat(old = '', now = '') {
  const [a, b] = [old.split('\n'), now.split('\n')];
  const plus = b.filter((line) => !a.includes(line)).length;
  const minus = a.filter((line) => !b.includes(line)).length;
  return `${plus + minus} ${'+'.repeat(plus)}${'-'.repeat(minus)}`;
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
  if (repo.ahead.length) return refuse('fatal: Not possible to fast-forward, aborting.\n');
  if (diskFull(host)) return refuse('fatal: write error: No space left on device\n');
  const local = changes(S, host, path);
  const before = local.committed;
  const touched = Object.keys({ ...before, ...target.files }).filter((name) => get(before, name) !== get(target.files, name));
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
    else place(host.fs, `${path}/${name}`, content, user);
  }
  repo.base = target.hash;
  return { ok: true, changed: true, text: `Updating ${from}..${target.hash}\nFast-forward\n${touched.map((n) => ` ${n.padEnd(14)} | ${diffStat(get(before, n), get(target.files, n))}\n`).join('')} ${touched.length} files changed\n` };
}

/** Repozitář, ve kterém složka leží. U vnořených platí ten nejbližší. */
const findRepo = (host, cwd) => Object.keys(host.git).filter((path) => cwd === path || cwd.startsWith(`${path}/`)).sort((a, b) => b.length - a.length)[0];

/** Volby, které simulátor opravdu umí. Neznámou odmítne: potichu přeskočené --dry-run by změnu provedlo. */
const OPTIONS = {
  clone: { known: ['-q', '--quiet', '--progress', '--single-branch'], valued: ['--depth', '-b', '--branch'] },
  add: { known: ['-A', '--all', '-u', '--update', '-v', '--verbose'] },
  commit: { known: ['-a', '--all', '-q', '--quiet', '-v', '--verbose'], valued: ['-m', '--message'] },
  push: { known: ['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose'] },
  pull: { known: ['-q', '--quiet', '-v', '--verbose', '--ff-only', '--ff', '--no-rebase'] },
  restore: { known: ['-S', '--staged', '-W', '--worktree', '-q', '--quiet'] },
};

function parseArgs(verb, args) {
  const spec = OPTIONS[verb];
  const found = { words: [], flags: new Set(), values: {} };
  if (!spec) return { ...found, words: args.filter((a) => !a.startsWith('-')), flags: new Set(args) };
  const { known, valued = [] } = spec;
  const take = (flag, value) => { found.values[flag] = [...(found.values[flag] ?? []), value]; };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const long = /^(--[\w-]+)=(.*)$/s.exec(arg);
    if (arg === '--') return { ...found, words: [...found.words, ...args.slice(i + 1)] };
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

const VERBS = {
  status(ctx, { repo, state }, { flags }) {
    const { committed, next, disk } = state;
    if (['-s', '--short', '--porcelain'].some((flag) => flags.has(flag))) {
      const letter = (old, now) => (old === undefined ? 'A' : now === undefined ? 'D' : 'M');
      for (const n of [...new Set([...state.staged, ...state.modified])].sort()) {
        const staged = state.staged.includes(n) ? letter(get(committed, n), get(next, n)) : ' ';
        ctx.out(`${staged}${state.modified.includes(n) ? letter(get(next, n), get(disk, n)) : ' '} ${n}\n`);
      }
      for (const n of state.untracked) ctx.out(`?? ${n}\n`);
      return 0;
    }
    const kind = (old, now) => (old === undefined ? 'new file:  ' : now === undefined ? 'deleted:   ' : 'modified:  ');
    ctx.out(`On branch main\nYour branch is ${repo.ahead.length ? `ahead of 'origin/main' by ${repo.ahead.length} commit(s).` : "up to date with 'origin/main'."}\n`);
    if (state.staged.length) ctx.out(`\nChanges to be committed:\n${state.staged.map((n) => `\t${kind(get(committed, n), get(next, n))} ${n}\n`).join('')}`);
    if (state.modified.length) ctx.out(`\nChanges not staged for commit:\n${state.modified.map((n) => `\t${kind(next[n], get(disk, n))} ${n}\n`).join('')}`);
    if (state.untracked.length) ctx.out(`\nUntracked files:\n${state.untracked.map((n) => `\t${n}\n`).join('')}`);
    if (!state.staged.length) ctx.out(state.modified.length || state.untracked.length ? '\nno changes added to commit\n' : 'nothing to commit, working tree clean\n');
    return 0;
  },
  log(ctx, { repo }, { flags }) {
    for (const c of commitsOf(ctx.S, repo).reverse()) ctx.out(flags.has('--oneline') ? `${c.hash} ${c.msg}\n` : `commit ${c.hash}\n\n    ${c.msg}\n\n`);
    return 0;
  },
  'rev-parse': (ctx, { repo }) => void ctx.out(`${headOf(ctx.S, repo).hash}\n`),
  remote: (ctx, _, { flags }) => void ctx.out(flags.has('-v') ? `origin\t${REPO_URL} (fetch)\norigin\t${REPO_URL} (push)\n` : 'origin\n'),
  /** Bez voleb ukáže, co ještě není připravené. S --cached přesně to, co uloží příští commit. */
  diff(ctx, { state }, { flags }) {
    const cached = flags.has('--staged') || flags.has('--cached');
    const [old, now] = cached ? [state.committed, state.next] : [state.next, state.disk];
    for (const name of cached ? state.staged : state.modified) {
      const [a, b] = [(get(old, name) ?? '').split('\n'), (get(now, name) ?? '').split('\n')];
      ctx.out(`diff --git a/${name} b/${name}\n${a.filter((l) => l && !b.includes(l)).map((l) => `-${l}\n`).join('')}${b.filter((l) => l && !a.includes(l)).map((l) => `+${l}\n`).join('')}`);
    }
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
    const wanted = new Set(words.length ? [] : pool);
    for (const word of words) {
      const names = Object.keys({ ...state.next, ...state.disk });
      const inside = select(ctx, path, word, names);
      if (!inside) return 128;
      if (inside.length === 1 && state.ignored.includes(inside[0])) {
        ctx.err(`The following paths are ignored by one of your .gitignore files:\n${inside[0]}\n`);
        return 1;
      }
      if (!inside.length && word !== '.') {
        ctx.err(`fatal: pathspec '${word}' did not match any files\n`);
        return 128;
      }
      for (const name of inside) if (pool.includes(name)) wanted.add(name);
    }
    for (const name of wanted) repo.index[name] = get(state.disk, name) ?? null;
    return 0;
  },
  commit(ctx, { path, repo, state }, { flags, values, words }) {
    const { S, H: host } = ctx;
    const message = [...(values['-m'] ?? []), ...(values['--message'] ?? [])].filter(Boolean).join('\n\n');
    if (words.length) {
      ctx.err('simulátor: commit cesty nebere, vyber soubory přes git add\n');
      return 1;
    }
    if (!message) {
      ctx.err('Aborting commit due to empty commit message. (Zprávu napiš rovnou: git commit -m "co se změnilo")\n');
      return 1;
    }
    if (flags.has('-a') || flags.has('--all')) for (const name of state.modified) repo.index[name] = get(state.disk, name) ?? null;
    const { staged, next } = changes(S, host, path);
    if (!staged.length) {
      ctx.out('On branch main\nno changes added to commit (use "git add" and/or "git commit -a")\n');
      return 1;
    }
    const made = { hash: makeHash(S, message), msg: message, files: next };
    repo.ahead.push(made);
    repo.index = {};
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
    if (!repo.ahead.length) return void ctx.err('Everything up-to-date\n');
    if (repo.base !== remoteHead(S).hash) {
      ctx.err(' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs\nhint: Updates were rejected because the remote contains work that you do not have locally.\n');
      return 1;
    }
    const from = repo.base;
    S.remote.commits.push(...repo.ahead);
    repo.base = repo.ahead.at(-1).hash;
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
  /** --staged jen vyjme soubor z připravených změn, práci na disku nechá být. */
  restore(ctx, { path, repo, state }, { flags, words }) {
    if (!words.length) {
      ctx.err('fatal: you must specify path(s) to restore\n');
      return 128;
    }
    const index = flags.has('-S') || flags.has('--staged');
    const disk = !index || flags.has('-W') || flags.has('--worktree');
    const source = index ? state.committed : state.next;
    for (const word of words) {
      const names = select(ctx, path, word, Object.keys({ ...source, ...repo.index }));
      if (!names) return 128;
      if (!names.length) {
        ctx.err(`error: pathspec '${word}' did not match any file(s) known to git\n`);
        return 1;
      }
      if (index) for (const name of names) delete repo.index[name];
      if (!disk) continue;
      for (const name of names.filter((n) => get(source, n) !== undefined)) {
        if (!writable(ctx.fs, vfs.parent(`${path}/${name}`), ctx.user)) {
          ctx.err(`error: unable to create file ${name}: Permission denied\n`);
          return 1;
        }
        place(ctx.fs, `${path}/${name}`, source[name], ctx.user);
      }
    }
    return 0;
  },
};

/** Soubory repozitáře, které odpovídají zadané cestě: přesně tenhle, nebo všechno ve složce. */
function select(ctx, path, word, names) {
  const full = ctx.path(word);
  if (full === path) return names;
  if (!full.startsWith(`${path}/`)) {
    ctx.err(`fatal: ${word}: '${word}' is outside repository at '${path}'\n`);
    return null;
  }
  const name = full.slice(path.length + 1);
  return names.filter((n) => n === name || n.startsWith(`${name}/`));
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
      const cwd = ctx.path(args[1] ?? '.');
      if (ctx.fs[cwd]?.t !== 'd') {
        ctx.err(`fatal: cannot change to '${args[1] ?? ''}': No such file or directory\n`);
        return 128;
      }
      ctx = derive(ctx, { cwd }); // i cesty k souborům platí odsud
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
  if (verb === 'clone') return clone(ctx, parsed.words);
  if (['init', 'checkout', 'switch', 'branch', 'merge', 'rebase', 'stash', 'reset', 'tag', 'fetch', 'revert', 'cherry-pick', 'rm', 'mv', 'clean'].includes(verb)) {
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
  const foreign = dubious(host, path, ctx.user);
  if (foreign) {
    ctx.err(foreign);
    return 128;
  }
  return VERBS[verb](ctx, { path, repo: host.git[path], state: changes(S, host, path) }, parsed) ?? 0;
}

function clone(ctx, [url, target]) {
  const { S, H: host } = ctx;
  if (!url) {
    ctx.err('fatal: You must specify a repository to clone.\n');
    return 129;
  }
  if (url.replace(/\.git$/, '').replace(/\/$/, '') !== REPO_URL.replace(/\.git$/, '')) {
    ctx.err(`fatal: repository '${url}' not found\n`);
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
