// Git v rozsahu, který hra učí: clone, status, add, commit, push, pull, log, diff a restore.
// host.git[cesta] = { head, ahead: [místní commity], index: { soubor: obsah } }; historii drží S.remote.
import * as vfs from './fs.js';
import { REPO_URL, diskFull } from './world.js';

export const remoteHead = (S) => S.remote.commits.at(-1);
export const remoteVersion = (S) => (remoteHead(S).files.VERSION ?? '').trim();

const commitsOf = (S, repo) => {
  const at = S.remote.commits.findIndex((c) => c.hash === repo.base);
  return [...S.remote.commits.slice(0, at + 1), ...repo.ahead];
};
const headOf = (S, repo) => commitsOf(S, repo).at(-1);

export function makeHash(S, text) {
  let value = 2166136261;
  for (const char of `${text}|${S.clock}|${S.remote.commits.length}`) value = Math.imul(value ^ char.codePointAt(0), 16777619);
  return (value >>> 0).toString(16).padStart(8, '0').slice(0, 7);
}

function putFile(fs, path, content, user) {
  const name = vfs.base(path);
  if (fs[path]) fs[path].c = content;
  else fs[path] = vfs.file(content, user, name === 'krypta-server' ? 0o755 : 0o644, name === 'krypta-server' ? { bin: 'krypta' } : {});
}

export function cloneRepo(S, host, path, user) {
  if (!host.fs[path]) vfs.mkdir(host.fs, path, user);
  host.fs[`${path}/.git`] = vfs.dir(user);
  const head = remoteHead(S);
  for (const [name, content] of Object.entries(head.files)) putFile(host.fs, `${path}/${name}`, content, user);
  host.git[path] = { base: head.hash, ahead: [], index: {} };
}

/** Rozdíl pracovní složky proti poslednímu commitu. */
export function changes(S, host, path) {
  const repo = host.git[path];
  const committed = headOf(S, repo).files;
  const ignored = (committed['.gitignore'] ?? '').split('\n').filter(Boolean);
  const names = vfs.subtree(host.fs, path)
    .filter((key) => host.fs[key].t === 'f').map((key) => key.slice(path.length + 1))
    .filter((name) => !name.startsWith('.git/') && !ignored.some((rule) => (rule.endsWith('/') ? name.startsWith(rule) : name === rule)));
  const staged = { ...committed, ...repo.index };
  const result = { staged: [], modified: [], untracked: [] };
  for (const [name, content] of Object.entries(repo.index)) if (committed[name] !== content) result.staged.push(name);
  for (const name of names) {
    if (!Object.hasOwn(staged, name)) result.untracked.push(name);
    else if (host.fs[`${path}/${name}`].c !== staged[name]) result.modified.push(name);
  }
  for (const name of Object.keys(staged)) if (!names.includes(name) && !ignored.includes(name)) result.modified.push(name);
  return result;
}

function diffStat(old = '', now = '') {
  const [a, b] = [old.split('\n'), now.split('\n')];
  const plus = b.filter((line) => !a.includes(line)).length;
  const minus = a.filter((line) => !b.includes(line)).length;
  return `${plus + minus} ${'+'.repeat(plus)}${'-'.repeat(minus)}`;
}

/** Stáhne novou verzi. Vrací { ok, changed, text }. */
export function pullRepo(S, host, path, user) {
  const repo = host.git[path];
  const target = remoteHead(S);
  if (repo.base === target.hash) return { ok: true, changed: false, text: 'Already up to date.\n' };
  if (repo.ahead.length) return { ok: false, text: 'fatal: Not possible to fast-forward, aborting.\n' };
  if (diskFull(host)) return { ok: false, text: 'fatal: write error: No space left on device\n' };
  const before = headOf(S, repo).files;
  const touched = Object.keys({ ...before, ...target.files }).filter((name) => before[name] !== target.files[name]);
  const local = changes(S, host, path);
  const blocked = touched.filter((name) => local.modified.includes(name) || local.staged.includes(name));
  if (blocked.length) {
    return { ok: false, text: `error: Your local changes to the following files would be overwritten by merge:\n${blocked.map((n) => `\t${n}\n`).join('')}Please commit your changes or stash them before you merge.\nAborting\n` };
  }
  const from = repo.base;
  for (const name of touched) {
    if (target.files[name] === undefined) delete host.fs[`${path}/${name}`];
    else putFile(host.fs, `${path}/${name}`, target.files[name], user);
  }
  repo.base = target.hash;
  return { ok: true, changed: true, text: `Updating ${from}..${target.hash}\nFast-forward\n${touched.map((n) => ` ${n.padEnd(14)} | ${diffStat(before[n], target.files[n])}\n`).join('')} ${touched.length} files changed\n` };
}

const findRepo = (host, cwd) => Object.keys(host.git).find((path) => cwd === path || cwd.startsWith(`${path}/`));

export function git(ctx, argv) {
  const { S, H: host } = ctx;
  let args = [...argv];
  let cwd = ctx.cwd;
  while (args[0] === '-C' || args[0] === '-c') {
    if (args[0] === '-C') cwd = ctx.path(args[1] ?? '.');
    args = args.slice(2);
  }
  const [verb, ...rest] = args;
  const words = rest.filter((a) => !a.startsWith('-'));
  if (!verb || verb === 'help' || verb === '--help') {
    ctx.out('git clone URL · status · add · commit -m "zpráva" · push · pull · log --oneline · diff · restore SOUBOR\n');
    return 0;
  }
  if (verb === '--version' || verb === 'version') return void ctx.out('git version 2.52.0\n');
  if (verb === 'config') return 0;
  if (verb === 'clone') return clone(ctx, words, cwd);
  if (['init', 'checkout', 'switch', 'branch', 'merge', 'rebase', 'stash', 'reset', 'tag', 'fetch', 'revert', 'cherry-pick'].includes(verb)) {
    ctx.err(`simulátor: git ${verb} tady není potřeba, vystačíš si s clone, status, add, commit, push, pull, log, diff a restore\n`);
    return 1;
  }
  const path = findRepo(host, cwd);
  if (!path) {
    ctx.err('fatal: not a git repository (or any of the parent directories): .git\n');
    return 128;
  }
  const repo = host.git[path];
  const state = changes(S, host, path);
  if (verb === 'status') {
    ctx.out(`On branch main\nYour branch is ${repo.ahead.length ? `ahead of 'origin/main' by ${repo.ahead.length} commit(s).` : "up to date with 'origin/main'."}\n`);
    if (state.staged.length) ctx.out(`\nChanges to be committed:\n${state.staged.map((n) => `\tmodified:   ${n}\n`).join('')}`);
    if (state.modified.length) ctx.out(`\nChanges not staged for commit:\n${state.modified.map((n) => `\tmodified:   ${n}\n`).join('')}`);
    if (state.untracked.length) ctx.out(`\nUntracked files:\n${state.untracked.map((n) => `\t${n}\n`).join('')}`);
    if (!state.staged.length) ctx.out(state.modified.length || state.untracked.length ? '\nno changes added to commit\n' : 'nothing to commit, working tree clean\n');
    return 0;
  }
  if (verb === 'log') {
    for (const c of commitsOf(S, repo).reverse()) ctx.out(rest.includes('--oneline') ? `${c.hash} ${c.msg}\n` : `commit ${c.hash}\n\n    ${c.msg}\n\n`);
    return 0;
  }
  if (verb === 'rev-parse') return void ctx.out(`${headOf(S, repo).hash}\n`);
  if (verb === 'remote') return void ctx.out(rest.includes('-v') ? `origin\t${REPO_URL} (fetch)\norigin\t${REPO_URL} (push)\n` : 'origin\n');
  if (verb === 'diff') {
    const files = headOf(S, repo).files;
    const names = rest.some((a) => ['--staged', '--cached'].includes(a)) ? state.staged : state.modified;
    for (const name of names) {
      const old = (files[name] ?? '').split('\n');
      const now = (host.fs[`${path}/${name}`]?.c ?? '').split('\n');
      ctx.out(`diff --git a/${name} b/${name}\n${old.filter((l) => l && !now.includes(l)).map((l) => `-${l}\n`).join('')}${now.filter((l) => l && !old.includes(l)).map((l) => `+${l}\n`).join('')}`);
    }
    return 0;
  }
  if (verb === 'add' || (verb === 'commit' && rest.some((a) => /^-\w*a/.test(a) || a === '--all'))) {
    const all = verb === 'commit' || rest.some((a) => ['-A', '--all', '.'].includes(a));
    if (!all && !words.length) {
      ctx.err('Nothing specified, nothing added.\n');
      return 0;
    }
    const pool = verb === 'commit' ? state.modified : [...state.modified, ...state.untracked];
    const wanted = all ? pool : words.map((w) => ctx.path(w).slice(path.length + 1));
    for (const name of wanted) {
      if (!host.fs[`${path}/${name}`]) {
        ctx.err(`fatal: pathspec '${name}' did not match any files\n`);
        return 128;
      }
      repo.index[name] = host.fs[`${path}/${name}`].c;
    }
    if (verb === 'add') return 0;
  }
  if (verb === 'commit') return commit(ctx, rest, repo, path);
  if (verb === 'push') return push(ctx, repo);
  if (verb === 'pull') {
    const result = pullRepo(S, host, path, ctx.user);
    ctx[result.ok ? 'out' : 'err'](result.text);
    return result.ok ? 0 : 1;
  }
  if (verb === 'restore') {
    const files = headOf(S, repo).files;
    for (const word of words) {
      const name = word === '.' ? null : ctx.path(word).slice(path.length + 1);
      for (const [key, content] of Object.entries(files)) if (!name || key === name) putFile(host.fs, `${path}/${key}`, content, ctx.user);
    }
    return 0;
  }
  ctx.err(`git: '${verb}' is not a git command. See 'git --help'.\n`);
  return 1;
}

function clone(ctx, [url, target], cwd) {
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
  const path = vfs.resolve(cwd, name, ctx.home);
  if (ctx.fs[path] && (ctx.fs[path].t !== 'd' || vfs.children(ctx.fs, path).length)) {
    ctx.err(`fatal: destination path '${name}' already exists and is not an empty directory.\n`);
    return 128;
  }
  try {
    if (!ctx.fs[path]) vfs.mkdir(ctx.fs, path, ctx.user, true);
  } catch (error) {
    ctx.err(`fatal: could not create work tree dir '${name}': ${error.message}\n`);
    return 128;
  }
  cloneRepo(S, host, path, ctx.user);
  ctx.err(`Cloning into '${name}'...\nReceiving objects: 100% (7/7), done.\n`);
  return 0;
}

function commit(ctx, rest, repo, path) {
  const { S, H: host } = ctx;
  const at = rest.findIndex((a) => /^-\w*m$/.test(a) || a === '--message');
  const message = at >= 0 ? rest[at + 1] : rest.find((a) => a.startsWith('--message='))?.slice(10);
  if (!message) {
    ctx.err('Aborting commit due to empty commit message. (Zprávu napiš rovnou: git commit -m "co se změnilo")\n');
    return 1;
  }
  const staged = changes(S, host, path).staged;
  if (!staged.length) {
    ctx.out('On branch main\nno changes added to commit (use "git add" and/or "git commit -a")\n');
    return 1;
  }
  const made = { hash: makeHash(S, message), msg: message, files: { ...headOf(S, repo).files, ...repo.index } };
  repo.ahead.push(made);
  repo.index = {};
  ctx.out(`[main ${made.hash}] ${message}\n ${staged.length} file(s) changed\n`);
  return 0;
}

function push(ctx, repo) {
  const { S } = ctx;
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
}
