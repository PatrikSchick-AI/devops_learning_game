// Git v kurzu, příkazy: výpisy a chyby mluví jako Git 2.43 z Ubuntu 24.04. Model repozitáře je ve vcs.js, server a pull requesty ve vcs-remote.js.
// Kde by skutečný Git otevřel editor se zprávou, simulátor to řekne a zprávu chce rovnou v příkazu.
import * as vfs from './fs.js';
import { findRepo, parseArgs } from './git.js';
import { derive, noEntry } from './shell.js';
import { noteSeen, stamp } from './world.js';
import { ORIGIN, changed, commitAt, contains, filesAt, get, hunks, mergeFiles, namesOf, ordered, reach, refNames, same, saveCommit, saveText, short, subject, textOf, tip } from './vcs.js';
import { EDITOR, GLOBAL, GitError, LOCAL, STUCK, advance, badBranch, cannot, checkout, create, fail, farName, file, follow, fresh, identity, merge, mode, moveBranchConfig, moveTo, pause, quoted, readConfig, resolve, setting, stat, survey, tracking, unfinished, upstreamOf, writeConfig } from './vcs-work.js';
import { REMOTE_VERBS } from './vcs-remote.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Datum, jak ho píše git log. */
const when = (at) => `${DAYS[new Date(at * 1000).getUTCDay()]} ${stamp(at).replace(/ 0(\d) /, ' $1 ')} ${new Date(at * 1000).getUTCFullYear()} +0000`;

// ---------------------------------------------------------------- výpis

/** Cesta k souboru repozitáře ze složky, ve které hráč stojí. */
function shown({ ctx, path }, name) {
  const from = ctx.cwd.slice(path.length + 1).split('/').filter(Boolean);
  const to = name.split('/');
  while (from.length && from[0] === to[0] && to.length > 1) [from, to].forEach((parts) => parts.shift());
  return quoted(`${from.map(() => '../').join('')}${to.join('/')}`) || './';
}
/** Rozdíl jednoho souboru i s hlavičkou. */
function patch(repo, { name, from, old, now, like }) {
  const [a, b] = [quoted(`a/${from}`), quoted(`b/${name}`)];
  const moved = name !== from ? `similarity index ${like}%\nrename from ${quoted(from)}\nrename to ${quoted(name)}\n` : '';
  const modes = !old ? `new file mode ${mode(now)}\n` : !now ? `deleted file mode ${mode(old)}\n` : old.x !== now.x ? `old mode ${mode(old)}\nnew mode ${mode(now)}\n` : '';
  const text = hunks(textOf(repo, old), textOf(repo, now));
  const index = old?.id === now?.id ? '' : `index ${short(old?.id ?? '0000000')}..${short(now?.id ?? '0000000')}${old && now && old.x === now.x ? ` ${mode(now)}` : ''}\n`;
  const end = (path) => (path.includes(' ') ? `${path}\t` : path); // jméno s mezerou má za sebou tabulátor, ať je poznat jeho konec
  return `diff --git ${a} ${b}\n${modes}${moved}${index}${text && `--- ${old ? end(a) : '/dev/null'}\n+++ ${now ? end(b) : '/dev/null'}\n${text}`}`;
}

/** Větve, které na commit ukazují, jak je git log píše v terminálu do závorky. */
function decoration(repo, id) {
  const names = refNames(repo).filter((ref) => tip(repo, ref) === id).reverse().map((ref) => ref.replace(/^(heads|remotes)\//, ''));
  const here = tip(repo) === id ? [`HEAD -> ${repo.head}`] : [];
  const all = [...here, ...names.filter((name) => !here.length || name !== repo.head)];
  return all.length ? ` (${all.join(', ')})` : '';
}

const UNMERGED = ([, ours, theirs]) => (!ours ? 'deleted by us:   ' : !theirs ? 'deleted by them: ' : null);
function statusText(at, committing = false) {
  const { ctx, repo, path } = at;
  const { staged, dirty, files, extra } = survey(repo, ctx.fs, path);
  const conflicts = namesOf(repo.unmerged);
  const merging = repo.doing?.kind === 'merge';
  const first = !tip(repo);
  const unstage = first ? '  (use "git rm --cached <file>..." to unstage)\n' : '  (use "git restore --staged <file>..." to unstage)\n';
  const track = first ? '' : tracking(repo, upstreamOf(ctx, path, repo.head), !committing);
  let out = `On branch ${repo.head}\n${track && `${track}\n`}`;
  if (merging) out += conflicts.length ? 'You have unmerged paths.\n  (fix conflicts and run "git commit")\n  (use "git merge --abort" to abort the merge)\n\n' : 'All conflicts fixed but you are still merging.\n  (use "git commit" to conclude merge)\n\n';
  else if (repo.doing) out += `You are currently reverting commit ${short(repo.doing.id)}.\n  ${conflicts.length ? '(fix conflicts and run "git revert --continue")' : '(all conflicts fixed: run "git revert --continue")'}\n  (use "git revert --skip" to skip this patch)\n  (use "git revert --abort" to cancel the revert operation)\n\n`;
  if (first) out += `\n${committing ? 'Initial commit' : 'No commits yet'}\n\n`;
  if (staged.length) out += `Changes to be committed:\n${merging ? '' : unstage}${staged.map(({ name, from, old, now }) => `\t${!old ? 'new file:   ' : !now ? 'deleted:    ' : name !== from ? `renamed:    ${shown(at, from)} -> ` : 'modified:   '}${shown(at, name)}\n`).join('')}\n`;
  if (conflicts.length) {
    const rows = conflicts.map((name) => [name, UNMERGED(repo.unmerged[name]) ?? (repo.unmerged[name][0] ? 'both modified:   ' : 'both added:      ')]);
    out += `Unmerged paths:\n${merging ? '' : unstage}  ${rows.some(([, label]) => label.startsWith('deleted')) ? '(use "git add/rm <file>..." as appropriate to mark resolution)' : '(use "git add <file>..." to mark resolution)'}\n${rows.map(([name, label]) => `\t${label}${shown(at, name)}\n`).join('')}\n`;
  }
  if (dirty.length) out += `Changes not staged for commit:\n  (use "git add${dirty.some((name) => !files[name]) ? '/rm' : ''} <file>..." to update what will be committed)\n  (use "git restore <file>..." to discard changes in working directory)\n${dirty.map((name) => `\t${files[name] ? 'modified:   ' : 'deleted:    '}${shown(at, name)}\n`).join('')}\n`;
  if (extra.length) out += `Untracked files:\n  (use "git add <file>..." to include in what will be committed)\n${extra.map((name) => `\t${shown(at, name)}\n`).join('')}\n`;
  if (staged.length || (merging && !conflicts.length)) return out;
  return `${out}${dirty.length || conflicts.length ? 'no changes added to commit (use "git add" and/or "git commit -a")' : extra.length ? 'nothing added to commit but untracked files present (use "git add" to track)' : first ? 'nothing to commit (create/copy files and use "git add" to track)' : 'nothing to commit, working tree clean'}\n`;
}

function shortStatus(at) {
  const { ctx, repo, path } = at;
  const { staged, dirty, files, extra } = survey(repo, ctx.fs, path);
  const rows = {};
  const given = (name) => { const text = shown(at, name); return /^[^"].* /s.test(text) ? `"${text}"` : text; }; // tady dává Git do uvozovek i mezeru
  for (const { name, from, old, now } of staged) rows[name] = [!old ? 'A' : !now ? 'D' : name !== from ? 'R' : 'M', ' ', name === from ? '' : `${given(from)} -> `];
  for (const name of dirty) rows[name] = [rows[name]?.[0] ?? ' ', files[name] ? 'M' : 'D', rows[name]?.[2] ?? ''];
  for (const name of namesOf(repo.unmerged)) { const [b, o, t] = repo.unmerged[name]; rows[name] = [!o ? 'DU' : !t ? 'UD' : b ? 'UU' : 'AA', '', '']; }
  return [...namesOf(rows).map((name) => `${rows[name][0]}${rows[name][1]} ${rows[name][2]}${given(name)}\n`),
    ...extra.map((name) => `?? ${given(name)}\n`)].join('');
}

// ---------------------------------------------------------------- jména commitů a cest

const unknown = (text) => fail(`fatal: ambiguous argument '${text}': unknown revision or path not in the working tree.\nUse '--' to separate paths from revisions, like this:\n'git <command> [<revision>...] -- [<file>...]'\n`);
const revision = (repo, text, whole = text) => resolve(repo, text) ?? unknown(whole);

/** Soubory z `names`, které odpovídají zadané cestě: přesně tenhle, všechno ve složce, nebo vzor s hvězdičkou. */
function select({ ctx, path }, word, names) {
  if (word.startsWith(':')) cannot(`cestu ${word} (začíná dvojtečkou)`);
  const full = ctx.path(word);
  if (full === path) return names;
  if (!full.startsWith(`${path}/`)) fail(`fatal: ${word}: '${word}' is outside repository at '${path}'\n`);
  const name = full.slice(path.length + 1);
  return names.filter((one) => (one === name && !word.endsWith('/')) || one.startsWith(`${name}/`) || (/[*?[]/.test(name) && vfs.matches(name, one)));
}

/** Cesta bez `--` před sebou musí na disku být, jinak by ji Git nerozeznal od překlepu ve jméně větve. */
const onDisk = ({ ctx, path }, word) => (!`${ctx.path(word)}/`.startsWith(`${path}/`) && select({ ctx, path }, word, [])) || (ctx.fs[ctx.path(word)] && !(word.endsWith('/') && ctx.fs[ctx.path(word)].t === 'f')) || /[*?[]/.test(word) || unknown(word);
/** Slova příkazu rozdělená na commity a cesty. Co není ani jedno, je chyba. */
function split(at, words, paths) {
  const { repo, ctx, path } = at;
  const before = paths.length ? words.slice(0, -paths.length) : words;
  const cut = before.findIndex((word) => /(^|\/)\.\.(\/|$)/.test(word) || (!/^\^|\.\./.test(word) && !resolve(repo, word)));
  const revs = cut < 0 ? before : before.slice(0, cut);
  const rest = [...(cut < 0 ? [] : before.slice(cut)), ...paths];
  const names = namesOf(repo.index, filesAt(repo, tip(repo)), survey(repo, ctx.fs, path).files);
  if (cut >= 0) before.slice(cut).forEach((word, n) => {
    try { onDisk(at, word); } catch (error) { throw n && error.message.includes('ambiguous') ? new GitError(`fatal: ${word}: no such path in the working tree.\nUse 'git <command> -- <path>...' to specify paths that do not exist locally.\n`) : error; }
  });
  return { revs, only: rest.length ? rest.flatMap((word) => select(at, word, names)) : null };
}

// ---------------------------------------------------------------- historie

/** Čáry vedle git log --graph. Vrací pro každý commit jeho řádek a řádky pod ním, nebo null, když jsou větve propletené víc, než kolik simulátor umí nakreslit. */
export function graph(repo, ids, count) {
  const inside = new Set(ids);
  let columns = [];
  let slid = []; // sloupce, do kterých na předchozím řádku přišla čára zprava
  const out = [];
  for (const id of ids.slice(0, count)) {
    if (!columns.includes(id)) columns = [...columns, id];
    const at = columns.indexOf(id);
    const parents = repo.objects[id].parents.filter((parent) => inside.has(parent));
    const [first, second] = parents;
    const beside = second && columns[at + 1] === second;
    if (second && ((columns.includes(second) && !beside) || columns.includes(first))) return null;
    const grown = second && !beside ? 1 : 0;
    // Kam pokračuje každá čára po tomhle commitu a po řádku se sloučením.
    const next = columns.flatMap((one, n) => (n !== at ? [one] : grown ? [first, second] : first ? [first] : [null]));
    const after = next.filter((one, n) => one !== null && next.indexOf(one) === n);
    const targets = next.map((one) => (one === null ? null : after.indexOf(one)));
    if (targets.some((to, from) => to !== null && from - to > 2)) return null;
    const width = 2 * Math.max(columns.length, next.length);
    const lines = [];
    const now = columns.map((_, n) => (n === at ? '*' : n > at && !second && slid.includes(n) && targets[n] < n ? '/' : '|'));
    lines.push(now.join(' '));
    slid = [];
    if (second) lines.push(columns.map((_, n) => (n === at ? `|\\${beside ? '' : ' '}` : n > at && grown ? '\\ ' : '| ')).join(''));
    let edges = targets.map((to, from) => ({ x: 2 * from, to: 2 * to, gone: to === null }));
    if (now.includes('/')) edges.forEach((edge, n) => { if (now[n] === '/') edge.x -= 1; });
    while (edges.some(({ x, to, gone }) => gone || x > to)) {
      const row = Array(width).fill(' ');
      slid = [];
      for (const edge of edges.filter(({ gone }) => !gone)) {
        if (edge.x === edge.to) row[edge.x] = '|';
        else {
          const x = edge.x % 2 ? edge.x - (edge.x === edge.to + 1 ? 0 : 2) : edge.x - 1;
          if (row[x] === '|') return null;
          row[x] = '/';
          edge.x = x === edge.to + 1 ? edge.to : x;
          slid.push(edge.to / 2);
        }
      }
      edges = edges.filter(({ gone }) => !gone);
      if (row.join('').trim()) lines.push(row.join(''));
      if (lines.length > 8) return null;
    }
    out.push(lines.map((line) => line.padEnd(width)));
    columns = after;
  }
  return out;
}

const tabs = (line) => line.replace(/\t/g, (_, at) => ' '.repeat(8 - (at % 8))); // git log tabulátory ve zprávě rozepíše na mezery
function commitText(at, id, { oneline, decorate, withStat, single }) {
  const { repo } = at;
  const { parents, who, at: time, msg, files } = repo.objects[id];
  const names = decorate ? decoration(repo, id) : '';
  const joined = parents.length > 1 && single;
  const rows = (joined ? withStat : parents.length < 2 && (withStat || single)) ? changed(repo, filesAt(repo, parents[0]), files) : [];
  const more = rows.length ? (withStat ? stat(repo, rows, { summary: false }) : rows.map((row) => patch(repo, row)).join('')) : '';
  if (oneline) return `${short(id)}${names} ${subject(msg)}\n${more || (joined ? '\n' : '')}`;
  return `commit ${id}${names}\n${parents.length > 1 ? `Merge: ${parents.map(short).join(' ')}\n` : ''}Author: ${who}\nDate:   ${when(time)}\n\n${msg.split('\n').map((line) => `    ${tabs(line)}\n`).join('')}${more ? `\n${more}` : joined ? '\n' : ''}`;
}
/** Závorky s větvemi píše Git jen do terminálu, do roury a do souboru ne. */
const decorated = ({ ctx }, flags) => flags.has('--decorate') || (ctx.tty && !ctx.toFile);

// ---------------------------------------------------------------- příkazy

/** Připraví soubory pro commit tak, jak teď leží na disku. Smazaný soubor připraví jako smazaný a vyřešený konflikt tím uzavře. */
function stage({ repo, ctx, path }, names) {
  for (const name of names) {
    const node = ctx.fs[`${path}/${name}`];
    if (node?.t === 'f' && !vfs.readable(ctx.fs, `${path}/${name}`, ctx.user)) fail(`error: open("${name}"): Permission denied\nerror: unable to index file '${name}'\nfatal: adding files failed\n`);
  }
  for (const name of names) {
    const now = file(ctx.fs[`${path}/${name}`]);
    if (now) repo.index[name] = { id: saveText(repo, now.c), x: now.x };
    else delete repo.index[name];
    delete repo.unmerged[name];
  }
}

/** Uloží připravené změny jako nový commit. */
function record({ ctx, repo, path }, msg, what) {
  const { doing } = repo;
  const before = tip(repo);
  const parents = [before, doing?.kind === 'merge' ? doing.id : null].filter(Boolean);
  const id = saveCommit(repo, { files: structuredClone(repo.index), parents, who: identity(ctx, path), at: ctx.S.clock, msg });
  repo.doing = null;
  advance(repo, id, what ?? `commit${!before ? ' (initial)' : parents.length > 1 ? ' (merge)' : ''}: ${subject(msg)}`);
  return `[${repo.head}${before ? '' : ' (root-commit)'} ${short(id)}] ${subject(msg)}\n`;
}
const summary = (repo) => stat(repo, changed(repo, filesAt(repo, commitAt(repo, tip(repo)).parents[0]), repo.index), { table: false });

/** Vrátí složku i index na daný commit. Soubor, který Git nesleduje a v tom commitu není, nechá být. */
function clean({ ctx, repo, path }, target) {
  const wanted = namesOf(repo.index, repo.unmerged, target).map((name) => [name, get(target, name) ?? null]);
  checkout(ctx, repo, path, Object.fromEntries(wanted));
  Object.assign(repo, { index: structuredClone(target), unmerged: {}, doing: null });
}
/** Zruší rozdělané sloučení nebo revert. Vrátí jen soubory, kterých se týkalo: co má hráč rozepsané jinde, zůstane. Když by přišel o úpravu, neudělá nic. */
function giveUp({ ctx, repo, path }) {
  const id = tip(repo);
  const to = repo.doing.kind === 'merge' ? 'HEAD' : id;
  const { head, files } = survey(repo, ctx.fs, path);
  const touched = namesOf(repo.index, repo.unmerged, head).filter((name) => Object.hasOwn(repo.unmerged, name) || !same(get(repo.index, name), get(head, name)));
  for (const name of touched) {
    const now = get(repo.index, name);
    if (Object.hasOwn(repo.unmerged, name) || !files[name] || (now && fresh(repo, now, files[name]))) continue;
    fail(`error: ${now ? `Entry '${name}' not uptodate. Cannot merge.` : `Untracked working tree file '${name}' would be overwritten by merge.`}\nfatal: Could not reset index file to revision '${to}'.\n`);
  }
  checkout(ctx, repo, path, Object.fromEntries(touched.map((name) => [name, get(head, name) ?? null])));
  Object.assign(repo, { index: structuredClone(head), unmerged: {}, doing: null });
  advance(repo, id, `reset: moving to ${to}`);
}
const into = ({ head }) => (['main', 'master'].includes(head) ? '' : ` into ${head}`);
/** Založí větev. */
function makeBranch(repo, name, id) {
  if (badBranch(name)) fail(`fatal: '${name}' is not a valid branch name\n`);
  if (tip(repo, `heads/${name}`)) fail(`fatal: a branch named '${name}' already exists\n`);
  if (id) repo.refs[`heads/${name}`] = id;
}
/** Přepne na větev, která už existuje. */
function switchTo(at, name, quiet = false) {
  const { ctx, repo, path } = at;
  moveTo(ctx, repo, path, filesAt(repo, tip(repo, `heads/${name}`)), ['checkout', 'switch branches']);
  repo.log.unshift({ id: tip(repo, `heads/${name}`), what: `checkout: moving from ${repo.head} to ${name}` });
  repo.head = name;
  if (quiet) return;
  const { head, dirty, files } = survey(repo, ctx.fs, path);
  const rows = {};
  for (const one of namesOf(head, repo.index)) {
    const [old, now] = [get(head, one), get(repo.index, one) && files[one]];
    if (old ? !now || dirty.includes(one) || !same(old, repo.index[one]) : now) rows[one] = !old ? 'A' : !now ? 'D' : 'M';
  }
  ctx.out(namesOf(rows).map((one) => `${rows[one]}\t${quoted(one)}\n`).join(''));
}

function commit(at, { flags, values, words }) {
  const { ctx, repo, path } = at;
  if (words.length) fail('simulátor: commit cesty nebere, vyber soubory přes git add. Nic se nezměnilo\n', 1);
  const given = [...(values['-m'] ?? []), ...(values['--message'] ?? [])];
  if (flags.has('-a') || flags.has('--all')) stage(at, [...survey(repo, ctx.fs, path).dirty, ...namesOf(repo.unmerged)]);
  const conflicts = namesOf(repo.unmerged);
  if (conflicts.length) {
    ctx.out(conflicts.map((name) => `U\t${name}\n`).join(''));
    fail(`error: Committing is not possible because you have unmerged files.\n${STUCK}`);
  }
  identity(ctx, path);
  if (repo.doing?.kind !== 'merge' && !survey(repo, ctx.fs, path).staged.length) {
    ctx.out(statusText(at, true));
    return 1;
  }
  if (!given.length && !(repo.doing && flags.has('--no-edit'))) fail(EDITOR(repo.doing ? 'Navrženou zprávu přijmeš rovnou: `git commit --no-edit`.' : 'Napiš ji rovnou: `git commit -m "co se změnilo"`.'), 1);
  const msg = given.length ? given.map((text) => text.trim()).filter(Boolean).join('\n\n') : repo.doing.msg;
  if (!msg) fail('Aborting commit due to empty commit message.\n', 1);
  const merged = repo.doing?.kind === 'merge';
  ctx.out(record(at, msg));
  if (!merged) ctx.out(summary(repo));
  return 0;
}

/** Kolik commitů vypsat. */
const LAST = (values) => { const count = values['-n']?.at(-1); return /^\d*$/.test(count ?? '') ? count : cannot(`počet commitů ${count}`); };
const VERBS = {
  status(at, { flags }) { at.ctx.out(flags.has('-s') || flags.has('--short') ? shortStatus(at) : statusText(at)); },

  add(at, { flags, words }) {
    const { ctx, repo, path } = at;
    const { loose, dirty, files, known, nested, ignored } = survey(repo, ctx.fs, path);
    const tracked = flags.has('-u') || flags.has('--update');
    const all = tracked || flags.has('-A') || flags.has('--all');
    if (!words.filter(Boolean).length && !all) return void ctx.err('Nothing specified, nothing added.\nhint: Maybe you wanted to say \'git add .\'?\nhint: Turn this message off by running\nhint: "git config advice.addEmptyPathspec false"\n');
    const pool = [...dirty, ...namesOf(repo.unmerged), ...(tracked ? [] : loose)];
    const wanted = new Set(words.length ? [] : pool);
    const skipped = [];
    for (const word of words) {
      const inside = select(at, word, namesOf(repo.index, repo.unmerged, files));
      const name = ctx.path(word).slice(path.length + 1);
      const folder = ctx.fs[ctx.path(word)]?.t === 'd';
      if (nested.some((one) => `${name}/`.startsWith(one)) && name) cannot('přidat repozitář do repozitáře');
      const hidden = name && !inside.some(known) && ctx.fs[ctx.path(word)] && ignored(name, folder);
      if (hidden) skipped.push(...(tracked ? [] : [hidden]));
      else if (!inside.length && !folder) fail(`fatal: pathspec '${word}' did not match any files\n`);
      for (const one of inside) if (pool.includes(one)) wanted.add(one);
    }
    stage(at, [...wanted]);
    if (skipped.length) fail(`The following paths are ignored by one of your .gitignore files:\n${[...new Set(skipped)].sort().map((name) => `${name}\n`).join('')}hint: Use -f if you really want to add them.\nhint: Turn this message off by running\nhint: "git config advice.addIgnoredFile false"\n`, 1);
    return 0;
  },

  rm(at, { flags, words }) {
    const { ctx, repo, path } = at;
    if (!words.length) fail('fatal: No pathspec was given. Which files should I remove?\n');
    const { files, head } = survey(repo, ctx.fs, path);
    const names = [...new Set(words.flatMap((word) => {
      const inside = select(at, word, namesOf(repo.index, repo.unmerged));
      if (!inside.length) fail(`fatal: pathspec '${word}' did not match any files\n`);
      if (!flags.has('-r') && !inside.includes(ctx.path(word).slice(path.length + 1)) && !/[*?[]/.test(word)) fail(`fatal: not removing '${word}' recursively without -r\n`);
      return inside;
    }))].sort();
    const cached = flags.has('--cached');
    const there = names.filter((name) => repo.index[name] && files[name]);
    const [staged, edited] = [(name) => !same(repo.index[name], get(head, name)), (name) => !fresh(repo, repo.index[name], files[name])];
    const said = [
      [there.filter((name) => staged(name) && edited(name)), 'staged content different from both the\nfile and the HEAD', '(use -f to force removal)'],
      [there.filter((name) => staged(name) && !edited(name)), 'changes staged in the index', '(use --cached to keep the file, or -f to force removal)'],
      [there.filter((name) => !staged(name) && edited(name)), 'local modifications', '(use --cached to keep the file, or -f to force removal)'],
    ].filter(([list]) => list.length).map(([list, what, how]) => `error: the following file${list.length > 1 ? 's have' : ' has'} ${what}:\n${list.map((name) => `    ${name}\n`).join('')}${how}\n`).slice(0, cached ? 1 : 3).join('');
    if (said && (!cached || said.includes('both'))) fail(said, 1);
    if (!cached) checkout(ctx, repo, path, Object.fromEntries(names.map((name) => [name, null])));
    for (const name of names) {
      delete repo.index[name];
      delete repo.unmerged[name];
      ctx.out(`rm '${name}'\n`);
    }
    return 0;
  },

  /** Když z commitu nic nebude, zůstane index, jaký byl, i s volbou -a. */
  commit(at, parsed) {
    const { index, unmerged } = at.repo;
    Object.assign(at.repo, { index: { ...index }, unmerged: { ...unmerged } });
    let code = 1;
    try {
      code = commit(at, parsed);
    } finally {
      if (code) Object.assign(at.repo, { index, unmerged });
    }
    return code;
  },

  diff(at, { flags, words, paths }) {
    const { ctx, repo, path } = at;
    if (namesOf(repo.unmerged).length) cannot('ukázat rozdíl uprostřed konfliktu (otevři si soubor, třeba přes cat), a tak git diff');
    const { revs, only } = split(at, words, paths);
    const { files, dirty } = survey(repo, ctx.fs, path);
    // Soubory na disku jako položky indexu, ať jdou porovnat stejně jako commity. Do historie se tím nic neuloží.
    const box = { objects: { ...repo.objects } };
    const disk = () => Object.fromEntries(namesOf(repo.index).flatMap((name) => (!files[name] ? [] : [[name, dirty.includes(name) ? { id: saveText(box, files[name].c), x: files[name].x } : repo.index[name]]])));
    const cached = flags.has('--cached') || flags.has('--staged');
    const ends = revs.flatMap((word) => (/^\^|\.\.\./.test(word) ? cannot(`rozdíl ${word}`) : word.split('..').map((one) => revision(repo, one || 'HEAD', word))));
    if (ends.length > 2 || (cached && ends.length > 1)) cannot('porovnat víc než dva commity');
    const now = ends[1] ? filesAt(repo, ends[1]) : cached ? repo.index : disk();
    const old = ends.length ? filesAt(repo, ends[0]) : cached ? filesAt(repo, tip(repo)) : repo.index;
    const rows = changed(box, old, now).filter(({ name, from }) => !only || only.includes(name) || only.includes(from));
    ctx.out(!rows.length ? '' : flags.has('--stat') ? stat(box, rows, { summary: false }) : rows.map((row) => patch(box, row)).join(''));
    return 0;
  },

  log(at, { flags, values, words, paths }) {
    const { ctx, repo } = at;
    if (!tip(repo) && !words.length) return flags.has('--all') ? 0 : fail(`fatal: your current branch '${repo.head}' does not have any commits yet\n`);
    const { revs, only } = split(at, words, paths);
    if (only) cannot('vybrat historii jen jednoho souboru, a tak git log s cestou');
    const [show, hide] = [[], []];
    for (const word of revs) {
      if (word.includes('...')) cannot('rozsah se třemi tečkami');
      const [from, to] = word.split('..');
      if (word.startsWith('^')) hide.push(revision(repo, word.slice(1)));
      else if (to === undefined) show.push(revision(repo, word));
      else [hide, show].forEach((list, n) => list.push(revision(repo, [from, to][n] || 'HEAD', word)));
    }
    const all = flags.has('--all') ? [tip(repo), ...Object.values(repo.refs)] : [];
    const drawn = flags.has('--graph');
    const count = LAST(values) ?? '9999';
    const ids = ordered(repo, show.length || all.length || hide.length ? [...show, ...all] : [tip(repo)], reach(repo, hide), drawn);
    const lines = drawn ? graph(repo, ids, Number(count)) : null;
    if (drawn && !lines) cannot('takhle propletené větve nakreslit (zkus to bez --graph), a tak graf');
    const oneline = flags.has('--oneline');
    ids.slice(0, Number(count)).forEach((id, n) => {
      const text = commitText(at, id, { oneline, decorate: decorated(at, flags), withStat: flags.has('--stat') });
      if (!lines) return ctx.out(`${n && !oneline ? '\n' : ''}${text}`);
      // Text commitu jde vedle čar. Když je delší než ony, pokračuje poslední podoba sloupců.
      const [first, ...below] = lines[n];
      const [head, ...rest] = text.slice(0, -1).split('\n');
      if (rest.length) cannot('graf s celými zprávami (přidej --oneline), a tak --graph');
      return ctx.out([`${first}${head}`, ...below].map((line) => `${line}\n`).join(''));
    });
    return 0;
  },

  show(at, { flags, words, paths }) {
    const { ctx, repo } = at;
    if (!tip(repo) && !words.length) fail(`fatal: your current branch '${repo.head}' does not have any commits yet\n`);
    const odd = words.find((word) => /^[:^]|\.\./.test(word));
    if (odd) cannot(`ukázat ${odd}`);
    if (paths.length || words.some((word) => !word.includes(':') && !resolve(repo, word) && onDisk(at, word))) cannot('z commitu ukázat jen vybraný soubor (celý ukáže git show COMMIT:soubor), a tak git show s cestou');
    const asked = (words.length ? words : ['HEAD']).map((word) => {
      const [rev, name] = word.includes(':') ? word.split(/:(.*)/s) : [word];
      return [revision(repo, rev), name, rev];
    });
    asked.forEach(([id, name, rev], n) => {
      if (name === undefined) {
        if (asked.findIndex((one) => one[0] === id && one[1] === undefined) < n) return null; // tentýž commit vypíše Git jednou
        ctx.out(`${n && !flags.has('--oneline') ? '\n' : ''}${commitText(at, id, { decorate: decorated(at, flags), withStat: flags.has('--stat'), single: true, oneline: flags.has('--oneline') })}`);
        const { files, parents: [a, b] } = repo.objects[id];
        const both = b && !flags.has('--stat') && changed(repo, filesAt(repo, a), files).find((row) => row.now && !same(row.now, get(filesAt(repo, b), row.name)));
        return both && ctx.err(`simulátor: rozdíl proti oběma stranám sloučení neumí, soubor ${both.name} ti proti jedné ukáže git diff ${short(a)} ${short(id)}\n`);
      }
      const entry = get(filesAt(repo, id), name.replace(/^\.\//, ''));
      if (!entry && (!name || Object.keys(filesAt(repo, id)).some((one) => one.startsWith(`${name.replace(/^\.\//, '').replace(/\/$/, '')}/`)))) cannot('vypsat složku z commitu');
      return entry ? ctx.out(textOf(repo, entry)) : fail(`fatal: path '${name}' does not exist in '${rev}'\n`);
    });
  },

  restore(at, { flags, values, words }) {
    const { ctx, repo, path } = at;
    if (!words.length) fail('fatal: you must specify path(s) to restore\n');
    const index = flags.has('-S') || flags.has('--staged');
    const work = !index || flags.has('-W') || flags.has('--worktree');
    const asked = (values['-s'] ?? values['--source'])?.at(-1);
    const id = asked === undefined ? tip(repo) : resolve(repo, asked) ?? fail(`fatal: could not resolve ${asked}\n`);
    if (index && !id) fail('fatal: could not resolve HEAD\n');
    const source = asked === undefined && !index ? repo.index : filesAt(repo, id);
    // Napřed všechna jména, teprve pak první změna: kvůli překlepu v druhém jméně se nesmí vrátit soubor z prvního.
    const found = words.map((word) => select(at, word, namesOf(source, repo.index, repo.unmerged)));
    const unknowns = words.filter((word, n) => !found[n].length);
    if (unknowns.length) fail(unknowns.map((word) => `error: pathspec '${word}' did not match any file(s) known to git\n`).join(''), 1);
    const names = [...new Set(found.flat())];
    const stuck = work && names.find((name) => Object.hasOwn(repo.unmerged, name) && (source === repo.index || (index && !get(source, name))));
    if (stuck) fail(`error: path '${stuck}' is unmerged\n`, 1);
    if (work) checkout(ctx, repo, path, Object.fromEntries(names.map((name) => [name, get(source, name) ?? null])));
    if (index) for (const name of names) {
      delete repo.unmerged[name];
      if (get(source, name)) repo.index[name] = source[name];
      else delete repo.index[name];
    }
    return 0;
  },

  /** S cestou jen vyjme z připravených změn, bez ní posune větev. Rozdělané změny zahodí jen s --hard. */
  reset(at, { flags, words, paths }) {
    const { ctx, repo, path } = at;
    const before = paths.length ? words.slice(0, -paths.length) : words;
    if (paths.length && before.length > 1) unknown(before[1]);
    const named = before.length > 0 && (['HEAD', '@'].includes(before[0]) || Boolean(resolve(repo, before[0]))); // HEAD je větev, i když na ní ještě nic není
    if (named && !paths.length && !tip(repo)) unknown(before[0]);
    if (paths.length && before.length && !named) fail(`fatal: Failed to resolve '${before[0]}' as a valid tree.\n`);
    const [rev, ...rest] = named ? words : ['HEAD', ...words];
    const kinds = ['--hard', '--soft', '--mixed'].filter((kind) => flags.has(kind));
    if (kinds.length > 1) cannot('víc druhů resetu najednou');
    if (rest.length && kinds.length) (named || paths.length || onDisk(at, words[0])) && cannot('reset s cestou a volbou zároveň');
    const id = tip(repo) ? revision(repo, rev) : null;
    const target = filesAt(repo, id);
    if (rest.length) {
      if (!paths.length && rest[0] === words[0]) onDisk(at, words[0]);
      const names = rest.flatMap((word) => select(at, word, namesOf(target, repo.index, repo.unmerged)));
      for (const name of names) {
        delete repo.unmerged[name];
        if (get(target, name)) repo.index[name] = target[name];
        else delete repo.index[name];
      }
    } else if (kinds[0] === '--hard') {
      clean(at, target);
      if (id) ctx.out(`HEAD is now at ${short(id)} ${subject(repo.objects[id].msg)}\n`);
    } else if (kinds[0] === '--soft') {
      if (repo.doing?.kind === 'merge' || namesOf(repo.unmerged).length) fail('fatal: Cannot do a soft reset in the middle of a merge.\n');
      repo.doing = null; // rozdělaný revert končí každým posunutím větve
    } else Object.assign(repo, { index: structuredClone(target), unmerged: {}, doing: null });
    if (!rest.length && id) advance(repo, id, `reset: moving to ${rev}`);
    if (kinds[0] === '--hard' || kinds[0] === '--soft') return 0;
    const { dirty, files } = survey(repo, ctx.fs, path);
    if (dirty.length || namesOf(repo.unmerged).length) ctx.out(`Unstaged changes after reset:\n${namesOf(Object.fromEntries(dirty.map((name) => [name])), repo.unmerged).map((name) => `${repo.unmerged[name] ? 'U' : files[name] ? 'M' : 'D'}\t${name}\n`).join('')}`);
    return 0;
  },

  revert(at, { flags, words }) {
    const { ctx, repo, path } = at;
    const busy = repo.doing?.kind === 'revert';
    if (flags.has('--abort') || flags.has('--continue')) {
      if (!busy) fail('error: no cherry-pick or revert in progress\nfatal: revert failed\n');
      if (flags.has('--abort')) return giveUp(at);
      repo.doing.msg = repo.doing.msg.split('\n\n#')[0]; // seznam konfliktů patří jen do editoru
      return VERBS.commit(at, { flags: new Set(flags.has('--no-edit') ? ['--no-edit'] : []), values: {}, words: [] });
    }
    if (words.length !== 1) return words.length ? cannot('vrátit víc commitů jedním příkazem') : fail('usage: git revert [--[no-]edit] [-n] [-m <parent-number>] [-s] [-S[<keyid>]] <commit>...\n   or: git revert (--continue | --skip | --abort | --quit)\n', 129);
    if (/^\^|\.\./.test(words[0])) cannot(`vrátit rozsah ${words[0]}`);
    const id = resolve(repo, words[0]) ?? fail(`fatal: bad revision '${words[0]}'\n`);
    const { msg, files, parents } = repo.objects[id];
    if (namesOf(repo.unmerged).length) fail(`error: Reverting is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use 'git add/rm <file>'\nhint: as appropriate to mark resolution and make a commit.\nfatal: revert failed\n`);
    if (survey(repo, ctx.fs, path).staged.length) fail('error: your local changes would be overwritten by revert.\nhint: commit your changes or stash them to proceed.\nfatal: revert failed\n');
    if (parents.length > 1) fail(`error: commit ${id} is a merge but no -m option was given.\nfatal: revert failed\n`);
    const made = mergeFiles(repo, files, filesAt(repo, tip(repo)), filesAt(repo, parents[0]), ['HEAD', parents.length ? `parent of ${short(id)} (${subject(msg)})` : '(empty tree)']);
    if (made.unable) cannot(`${made.unable} vrátit`);
    const conflicts = namesOf(made.unmerged);
    const title = /^Revert "(?!Reapply ")/.test(msg) ? `Reapply "${subject(msg).slice(8)}` : `Revert "${subject(msg)}"`;
    const text = `${title}\n\nThis reverts commit ${id}.`;
    const empty = !conflicts.length && !changed(repo, filesAt(repo, tip(repo)), made.files).length;
    if (!conflicts.length && !empty && !flags.has('--no-edit')) fail(EDITOR('Navrženou zprávu přijmeš rovnou volbou `--no-edit`.'), 1);
    if (!conflicts.length) identity(ctx, path);
    try {
      moveTo(ctx, repo, path, { ...made.files, ...made.texts }, ['merge', 'merge']);
    } catch (error) {
      if (error instanceof GitError && error.message.endsWith('Aborting\n')) fail(`${error.message}fatal: revert failed\n`);
      throw error;
    }
    ctx.out(made.said.map((line) => `${line}\n`).join(''));
    if (conflicts.length) return pause(ctx, repo, made, { kind: 'revert', id, msg: text }, `error: could not revert ${short(id)}... ${subject(msg)}\nhint: After resolving the conflicts, mark them with\nhint: "git add/rm <pathspec>", then run\nhint: "git revert --continue".\nhint: You can instead skip this commit with "git revert --skip".\nhint: To abort and get back to the state before "git revert",\nhint: run "git revert --abort".\n`);
    if (empty) {
      ctx.out(statusText(at, true));
      return 1;
    }
    ctx.out(`${record(at, text, `revert: ${title}`)} Date: ${when(ctx.S.clock)}\n${summary(repo)}`);
    return 0;
  },

  branch(at, { flags, words }) {
    const { ctx, repo, path } = at;
    const far = flags.has('-r');
    const everywhere = flags.has('-a') || flags.has('--all');
    if (['-d', '-D', '--delete'].some((flag) => flags.has(flag))) {
      if (!words.length) fail('fatal: branch name required\n');
      if (far && words.includes('origin/HEAD')) cannot('smazat ukazatel origin/HEAD');
      const gone = [];
      const code = words.reduce((worst, name) => {
        const ref = `${far ? 'remotes' : 'heads'}/${name}`;
        const id = ref === ORIGIN ? null : tip(repo, ref);
        const upstream = far ? null : upstreamOf(ctx, path, name);
        const base = (upstream && tip(repo, `remotes/${upstream}`)) || tip(repo);
        const force = far || flags.has('-D'); // záznam o větvi na serveru se dá stáhnout znovu, na sloučení se Git neptá
        const why = !far && name === repo.head ? `error: cannot delete branch '${name}' used by worktree at '${path}'\n` : !id ? `error: ${far ? 'remote-tracking ' : ''}branch '${name}' not found${!far && tip(repo, `remotes/${name}`) ? '.\nDid you forget --remote?' : ''}\n`
          : !force && !contains(repo, base, id) ? `error: the branch '${name}' is not fully merged.\nIf you are sure you want to delete it, run 'git branch -D ${name}'\n` : null;
        if (why) {
          if (why.includes('not fully') && base !== tip(repo) && contains(repo, tip(repo), id)) ctx.err(`warning: not deleting branch '${name}' that is not yet merged to\n         'refs/remotes/${upstream}', even though it is merged to HEAD\n`);
          ctx.err(why);
          return 1;
        }
        if (!force && base !== tip(repo) && !contains(repo, tip(repo), id)) ctx.err(`warning: deleting branch '${name}' that has been merged to\n         'refs/remotes/${upstream}', but not yet merged to HEAD\n`);
        if (!far) moveBranchConfig(at, name, null);
        delete repo.refs[ref];
        gone.push(`Deleted ${far ? 'remote-tracking ' : ''}branch ${name} (was ${short(id)}).\n`);
        return worst;
      }, 0);
      ctx.out(gone.join(''));
      return code;
    }
    if (flags.has('-m') || flags.has('--move')) {
      if (words.length > 2) fail('fatal: too many arguments for a rename operation\n');
      const [from, to] = words.length > 1 ? words : [repo.head, words[0]];
      if (!to) fail('fatal: branch name required\n');
      if (from !== repo.head && !tip(repo, `heads/${from}`)) fail(`fatal: no branch named '${from}'\n`);
      if (from === to) return 0;
      makeBranch(repo, to, tip(repo, `heads/${from}`));
      moveBranchConfig(at, from, to);
      delete repo.refs[`heads/${from}`];
      if (repo.head === from) repo.head = to;
      return 0;
    }
    if (words.length) {
      if (flags.has('--list')) cannot('vybrat ze seznamu větví podle jména, a tak git branch --list se jménem');
      if (far || everywhere) fail("fatal: the -a, and -r, options to 'git branch' do not take a branch name.\nDid you mean to use: -a|-r --list <pattern>?\n");
      const [name, from = 'HEAD', ...more] = words;
      if (more.length) fail('usage: git branch [<options>] [-r | -a] [--merged] [--no-merged]\n', 129);
      makeBranch(repo, name, null); // napřed jméno, teprve pak odkud
      makeBranch(repo, name, resolve(repo, from) ?? fail(`fatal: not a valid object name: '${tip(repo) ? from : repo.head}'\n`));
      if (farName(repo, from)) ctx.out(follow(at, name, farName(repo, from)));
      return 0;
    }
    const detailed = ['-v', '-vv', '--verbose'].some((flag) => flags.has(flag));
    const rows = [];
    for (const ref of refNames(repo)) {
      const local = ref.startsWith('heads/');
      const name = local ? ref.slice(6) : far ? ref.slice(8) : ref;
      if (local ? !far : far || everywhere) rows.push(ref === ORIGIN ? [null, `${name} -> origin/main`, null] : [name, name, tip(repo, ref)]);
    }
    const wide = Math.max(0, ...rows.filter(([name]) => name).map(([, label]) => label.length));
    for (const [name, label, id] of rows) {
      const upstream = detailed && id ? upstreamOf(ctx, path, name) : null;
      const away = upstream ? distance(repo, id, upstream) : '';
      const note = !upstream ? '' : flags.has('-vv') ? `[${upstream}${away && `: ${away}`}] ` : away && `[${away}] `;
      ctx.out(`${name === repo.head && !far ? '*' : ' '} ${detailed && id ? `${label.padEnd(wide)} ${short(id)} ${note}${subject(repo.objects[id].msg)}` : label}\n`);
    }
    return 0;
  },

  switch(at, { flags, values, words }) {
    const { ctx, repo, path } = at;
    const made = (values['-c'] ?? values['--create'])?.at(-1);
    const busy = () => repo.doing && fail(`fatal: cannot switch branch while ${repo.doing.kind === 'merge' ? 'merging\nConsider "git merge --quit" or "git worktree add".' : 'reverting\nConsider "git revert --quit" or "git worktree add".'}\n`);
    if (words.length > 1) fail('fatal: only one reference expected\n');
    if (made !== undefined) {
      const id = words.length ? resolve(repo, words[0]) ?? fail(`fatal: invalid reference: ${words[0]}\n`) : tip(repo);
      if (!badBranch(made) && !tip(repo, `heads/${made}`)) busy();
      makeBranch(repo, made, id);
      if (!id) repo.head = made;
      else {
        try {
          switchTo(at, made, !words.length);
        } catch (error) {
          delete repo.refs[`heads/${made}`];
          throw error;
        }
      }
      if (words.length && farName(repo, words[0])) ctx.out(follow(at, made, farName(repo, words[0])));
      ctx.err(`Switched to a new branch '${made}'\n`);
      return 0;
    }
    if (!words.length) fail('fatal: missing branch or commit argument\n');
    const name = words[0] === '-' ? /moving from (\S+) to/.exec(repo.log.find(({ what }) => what.startsWith('checkout: '))?.what)?.[1] : words[0];
    if (words[0] === '-' && !tip(repo, `heads/${name}`)) fail('fatal: invalid reference: @{-1}\n');
    const theirs = ['HEAD', '@'].includes(name) || badBranch(name) ? null : tip(repo, `remotes/origin/${name}`);
    if (!theirs && !tip(repo, `heads/${name}`)) fail(resolve(repo, name) ? `fatal: a branch is expected, got ${farName(repo, name) ? `remote branch 'origin/${farName(repo, name)}'` : ['HEAD', '@'].includes(name) ? `'refs/heads/${repo.head}'` : `commit '${name}'`}\nhint: If you want to detach HEAD at the commit, try again with the --detach option.\n` : `fatal: invalid reference: ${name}\n`);
    busy();
    if (name === repo.head) {
      switchTo(at, name);
      ctx.err(`Already on '${name}'\n`);
      ctx.out(tracking(repo, upstreamOf(ctx, path, name)));
      return 0;
    }
    if (!tip(repo, `heads/${name}`) && theirs) {
      repo.refs[`heads/${name}`] = theirs;
      try {
        switchTo(at, name);
      } catch (error) {
        delete repo.refs[`heads/${name}`];
        throw error;
      }
      ctx.out(follow(at, name, name));
      ctx.err(`Switched to a new branch '${name}'\n`);
      return 0;
    }
    switchTo(at, name);
    ctx.err(`Switched to branch '${name}'\n`);
    ctx.out(tracking(repo, upstreamOf(ctx, path, name)));
    return 0;
  },

  merge(at, { flags, values, words }) {
    const { repo } = at;
    if (flags.has('--abort')) return repo.doing?.kind === 'merge' ? giveUp(at) : fail('fatal: There is no merge to abort (MERGE_HEAD missing).\n');
    if (flags.has('--continue')) return repo.doing?.kind === 'merge' ? VERBS.commit(at, { flags: new Set(), values: {}, words: [] }) : fail('fatal: There is no merge in progress (MERGE_HEAD missing).\n');
    if (words.length > 1) cannot('sloučit víc větví najednou');
    unfinished(repo);
    const upstream = upstreamOf(at.ctx, at.path, repo.head);
    const name = words[0] ?? upstream ?? fail('fatal: No remote for the current branch.\n');
    if (!tip(repo) && flags.has('--no-ff')) fail('fatal: Non-fast-forward commit does not make sense into an empty head\n');
    const id = resolve(repo, name) ?? fail(`merge: ${name} - not something we can merge\n${tip(repo, `remotes/origin/${name}`) ? `\nDid you mean this?\n\torigin/${name}\n` : ''}`, 1);
    const kind = tip(repo, `heads/${name.replace(/^(refs\/)?heads\//, '')}`) ? 'branch' : farName(repo, name) ? 'remote-tracking branch' : 'commit';
    return merge(at, id, { name, flags, msg: { offered: `Merge ${kind} '${name}'${into(repo)}`, asked: values['-m']?.join('\n\n') } });
  },

  reflog({ ctx, repo }, { values, words }) {
    if (words.length) cannot('u reflogu nic než samotný výpis, a tak tuhle jeho podobu');
    if (!tip(repo)) fail(`fatal: your current branch '${repo.head}' does not have any commits yet\n`);
    repo.log.slice(0, Number(LAST(values) ?? Infinity)).forEach(({ id, what }, n) => ctx.out(`${short(id)}${ctx.tty && !ctx.toFile ? decoration(repo, id) : ''} HEAD@{${n}}: ${what}\n`));
  },

  'rev-parse'({ ctx, repo }, { flags, words, paths }) {
    if (paths.length || words.some((word) => /^\^|\.\./.test(word) || (!resolve(repo, word) && ctx.fs[ctx.path(word)]))) cannot('v rev-parse nic než jednotlivé commity, a tak tenhle');
    if (flags.has('--short')) {
      const id = words.length === 1 ? resolve(repo, words[0]) : null;
      return id ? ctx.out(`${short(id)}\n`) : fail('fatal: Needed a single revision\n');
    }
    for (const word of words) {
      ctx.out(`${resolve(repo, word) ?? word}\n`);
      if (!resolve(repo, word)) unknown(word);
    }
  },
  ...REMOTE_VERBS,
};
const distance = (repo, id, upstream) => {
  const theirs = tip(repo, `remotes/${upstream}`);
  if (!theirs) return 'gone';
  const [mine, other] = [reach(repo, [id]), reach(repo, [theirs])];
  const parts = [['ahead', mine, other], ['behind', other, mine]].map(([word, a, b]) => [word, [...a].filter((one) => !b.has(one)).length]).filter(([, count]) => count);
  return parts.map(([word, count]) => `${word} ${count}`).join(', ');
};
// ---------------------------------------------------------------- příkazy bez repozitáře

function init(ctx, { values, words, flags }) {
  if (words.length > 1) fail('usage: git init [-q | --quiet] [--bare] [<directory>]\n', 129);
  const path = ctx.path(words[0] ?? '.');
  if (ctx.fs[path] && ctx.fs[path].t !== 'd') fail(`fatal: cannot mkdir ${words[0]}: File exists\n`);
  const given = (values['-b'] ?? values['--initial-branch'])?.at(-1);
  if (ctx.H.git[path] && ctx.fs[`${path}/.git`]) {
    if (given) ctx.err(`warning: re-init: ignored --initial-branch=${given}\n`);
    return void ctx.out(`Reinitialized existing Git repository in ${path}/.git/\n`);
  }
  const asked = given ?? setting(ctx, null, 'init.defaultbranch');
  if (asked && badBranch(asked)) fail(`fatal: invalid initial branch name: '${asked}'\n`);
  const around = findRepo(ctx.H, path);
  if (around && Object.keys(ctx.H.git[around].index).some((name) => `${around}/${name}`.startsWith(`${path}/`))) cannot('repozitář ve složce, jejíž soubory už sleduje jiný repozitář,');
  create(ctx, path, asked ?? 'master');
  if (!asked) ctx.err('hint: Using \'master\' as the name for the initial branch. This default branch name\nhint: is subject to change. To configure the initial branch name to use in all\nhint: of your new repositories, which will suppress this warning, call:\nhint: \nhint: \tgit config --global init.defaultBranch <name>\nhint: \nhint: Names commonly chosen instead of \'master\' are \'main\', \'trunk\' and\nhint: \'development\'. The just-created branch can be renamed via this command:\nhint: \nhint: \tgit branch -m <name>\n');
  if (!flags.has('-q') && !flags.has('--quiet')) ctx.out(`Initialized empty Git repository in ${path}/.git/\n`);
  return 0;
}

/** Nastavení, na kterých v simulátoru záleží nebo mění jen vzhled a editor. Jiné by potichu nic nedělalo. */
const HEEDED = /^(user\.(name|email)|init\.defaultbranch|pull\.(rebase|ff)|core\.(editor|pager)|(color|remote|branch)\..+)$/;
function config(ctx, { flags, words }) {
  const path = findRepo(ctx.H, ctx.cwd);
  const [everywhere, here] = [flags.has('--global'), flags.has('--local')];
  if (here && !path) fail('fatal: --local can only be used inside a git repository\n');
  const files = everywhere ? [GLOBAL(ctx)] : here ? [LOCAL(path)] : [GLOBAL(ctx), ...(path ? [LOCAL(path)] : [])];
  if (flags.has('-l') || flags.has('--list')) return words.length ? cannot('vypsat jen část nastavení (jedno ukáže git config a jeho jméno), a tak git config --list se jménem') : void ctx.out(files.flatMap((name) => readConfig(ctx.fs, name)).map(([key, value]) => `${key}=${value}\n`).join(''));
  const [key, value, ...more] = words;
  if (value !== undefined && ['--get', '--unset'].some((flag) => flags.has(flag))) cannot('vybrat nastavení podle hodnoty, a tak git config --get a --unset s hodnotou');
  if (!key || more.length) fail(more.length ? `simulátor: hodnota má víc slov, dej ji do uvozovek: git config ${everywhere ? '--global ' : ''}${key} "${[value, ...more].join(' ')}"\n` : 'usage: git config [<options>]\n', 129);
  const code = value === undefined ? 1 : 2;
  if (key.indexOf('.') < 1) fail(`error: key does not contain a section: ${key}\n`, code);
  if (key.endsWith('.')) fail(`error: key does not contain variable name: ${key}\n`, code);
  if (!/^[A-Za-z\d-]+(\..*)?\.[A-Za-z][A-Za-z\d-]*$/.test(key)) fail(`error: invalid key${key.includes('\n') ? ' (newline)' : ''}: ${key}\n`, 1);
  const cut = [key.indexOf('.'), key.lastIndexOf('.')];
  const plain = `${key.slice(0, cut[0]).toLowerCase()}${key.slice(cut[0], cut[1])}${key.slice(cut[1]).toLowerCase()}`;
  if (value === undefined && !flags.has('--unset')) {
    const found = files.flatMap((name) => readConfig(ctx.fs, name)).findLast(([one]) => one === plain);
    if (found) ctx.out(`${found[1]}\n`);
    return found ? 0 : 1;
  }
  if (!everywhere && !path) fail('fatal: not in a git directory\n');
  if (!HEEDED.test(plain)) cannot(`nastavení ${key}`);
  return writeConfig(ctx, everywhere ? GLOBAL(ctx) : LOCAL(path), key, flags.has('--unset') ? null : value) ? 0 : 5;
}

/** Volby, které simulátor umí. Ostatní odmítne: potichu přeskočené --dry-run by změnu provedlo. Ze stejného důvodu odmítne volby, mezi kterými je v `apart` svislá čára, slova za volbou z `alone` a slova u příkazu, který je nečte (`bare`). */
const OPTIONS = {
  init: { known: ['-q', '--quiet'], valued: ['-b', '--initial-branch'] },
  config: { known: ['--global', '--local', '-l', '--list', '--unset', '--get'], apart: ['--global | --local', '-l --list | --unset | --get'] },
  clone: { known: ['-q', '--quiet'] },
  status: { known: ['-s', '--short', '--long'], apart: ['-s --short | --long'], bare: true },
  add: { known: ['-A', '--all', '-u', '--update'], apart: ['-A --all | -u --update'] },
  rm: { known: ['--cached', '-r'] },
  commit: { known: ['-a', '--all', '--no-edit'], valued: ['-m', '--message'] },
  diff: { known: ['--cached', '--staged', '--stat'] },
  log: { known: ['--oneline', '--graph', '--all', '--decorate', '--stat'], valued: ['-n'] },
  show: { known: ['--stat', '--oneline', '--decorate'] },
  restore: { known: ['-S', '--staged', '-W', '--worktree'], valued: ['-s', '--source'] },
  reset: { known: ['--hard', '--soft', '--mixed'] },
  revert: { known: ['--no-edit', '--abort', '--continue'], apart: ['--abort | --continue --no-edit'], alone: ['--abort', '--continue'] },
  branch: { known: ['-a', '--all', '-r', '-v', '-vv', '--verbose', '-d', '-D', '--delete', '-m', '--move', '--list'], apart: ['-d -D --delete | -m --move | --list -v -vv --verbose -a --all', '-r | -m --move', '-r | -a --all'] },
  switch: { known: [], valued: ['-c', '--create'] },
  merge: { known: ['--no-edit', '--no-ff', '--ff-only', '--ff', '--abort', '--continue'], valued: ['-m'], apart: ['--no-ff | --ff-only | --ff', '--abort | --continue | --no-edit -m'], alone: ['--abort', '--continue'] },
  reflog: { known: [], valued: ['-n'] },
  'rev-parse': { known: ['--short'] },
  remote: { known: ['-v', '--verbose'] },
  fetch: { known: ['-p', '--prune'] },
  pull: { known: ['--ff-only', '--no-rebase', '--no-edit', '--ff', '--no-ff'], apart: ['--ff-only | --ff | --no-ff'] },
  push: { known: ['-u', '--set-upstream', '-d', '--delete'], apart: ['-u --set-upstream | -d --delete'] },
};
const INSTEAD = {
  checkout: 'checkout dělá dvě různé věci. Kurz učí novější příkazy: na jinou větev vede git switch, soubor vrací git restore',
  stash: 'stash kurz neučí a žádný krok ani úkol ho nepotřebuje', rebase: 'rebase kurz neučí, větve spojuje git merge', 'cherry-pick': 'cherry-pick kurz nepotřebuje',
  tag: 'značky kurz nepotřebuje', blame: 'blame kurz nepotřebuje, kdo co změnil, ukáže git log a git show', mv: 'soubor přesuň obyčejným mv a pak dej git add na staré i nové jméno',
  clean: 'clean maže soubory, které nikde jinde nejsou. Kurz ho nepotřebuje', bisect: 'bisect kurz nepotřebuje', worktree: 'worktree kurz nepotřebuje', submodule: 'submoduly kurz neučí', grep: 'text v souborech najde obyčejný grep', gc: 'úklid kurz nepotřebuje', 'cat-file': 'obsah commitu ukáže git show', 'ls-files': 'co Git sleduje, ukáže git status a git show --stat', describe: 'značky kurz nepotřebuje', shortlog: 'historii ukáže git log', 'check-ignore': 'co Git ignoruje, poznáš podle toho, že to git status nevypíše',
};
const HELP = `Příkazy Gitu, které kurz umí:
  init, clone, config                      založit repozitář, stáhnout ho, nastavit
  status, diff, log, show, reflog          co se změnilo a co se stalo
  add, commit, rm                          uložit práci
  restore, revert, reset                   vrátit se zpátky
  branch, switch, merge                    větve
  remote, fetch, pull, push                server
Co přesně který dělá, je v dokumentaci na https://git-scm.com/docs
`;

/** Spustí příkaz git. Co vypíše, si kurz zapíše pod `git:<krok>:<příkaz>`, u rozdílu připravených změn `git:<krok>:diff --staged`. */
export function git(outer, argv) {
  let args = [...argv];
  let ctx = outer;
  const verb = () => args[0];
  const heard = [];
  ctx = derive(ctx, { emit: (kind, text) => { heard.push(text); outer.emit(kind, text); } });
  try {
    if (ctx.user === 'root') fail('simulátor: git pouštěj bez sudo. Soubory v .git by pak patřily rootovi a sám bys je neuložil. Nic se nezměnilo\n', 1);
    while (args[0] === '-C') {
      const problem = noEntry(ctx, args[1] ?? '.');
      if (problem) fail(`fatal: cannot change to '${args[1] ?? ''}': ${problem}\n`);
      ctx = derive(ctx, { cwd: ctx.path(args[1] ?? '.') });
      args = args.slice(2);
    }
    return run(ctx, args) ?? 0;
  } catch (error) {
    if (!(error instanceof GitError) && !(error instanceof vfs.FsError)) throw error;
    ctx.err(error instanceof GitError ? error.message : `fatal: ${error.message}\n`);
    return error.code ?? 128;
  } finally {
    const staged = verb() === 'diff' && args.some((word) => ['--staged', '--cached'].includes(word)); // rozdíl připravených změn je jiná odpověď než rozdíl těch ostatních
    noteSeen(ctx.S, `git:${ctx.S.course.step}:${verb()}${staged ? ' --staged' : ''}`, heard.join(''));
  }
}

function run(ctx, [verb, ...rest]) {
  if (!verb || ['help', '--help', '-h'].includes(verb)) return void ctx.out(HELP);
  if (['--version', '-v', 'version'].includes(verb)) return void ctx.out('git version 2.43.0\n');
  if (Object.hasOwn(INSTEAD, verb)) fail(`simulátor: ${INSTEAD[verb]}. Nic se nezměnilo\n`, 1);
  if (!Object.hasOwn(OPTIONS, verb)) fail(`git: '${verb}' is not a git command. See 'git --help'.\n${nearest(verb)}`, 1);
  // git log -3 je totéž co -n 3, git branch -vv je jedna volba.
  const words = rest.map((word) => (['log', 'reflog', 'show'].includes(verb) && /^-\d+$/.test(word) ? `-n${word.slice(1)}` : word));
  const parsed = verb === 'branch' && words.includes('-vv') ? withDouble(words) : parseArgs(verb, words, OPTIONS);
  if (parsed.bad) fail(`simulátor: git ${verb} neumí volbu ${parsed.bad}, nic se nezměnilo\n`, 129);
  if (parsed.empty) fail(`error: ${parsed.empty.startsWith('--') ? `option \`${parsed.empty.slice(2)}'` : `switch \`${parsed.empty.slice(1)}'`} requires a value\n`, 129);
  const { apart = [], alone = [], bare } = OPTIONS[verb];
  const used = [...parsed.flags, ...Object.keys(parsed.values)];
  const pair = apart.map((group) => group.split(' | ').map((side) => side.split(' ').find((flag) => used.includes(flag))).filter(Boolean)).find((sides) => sides.length > 1);
  if (pair) cannot(`volby ${pair.join(' a ')} dohromady`);
  if (parsed.words.length && (bare || alone.some((flag) => used.includes(flag)))) cannot(`git ${[verb, ...used, ...parsed.words].join(' ')} (zkus ho bez posledního slova)`);
  const names = [...parsed.words.slice(0, verb === 'config' ? 1 : Infinity), ...Object.entries(parsed.values).flatMap(([flag, given]) => (/^-m$|message/.test(flag) ? [] : given))];
  if (names.includes('')) cannot(`git ${verb} s prázdným slovem ""`);
  if (verb === 'init') return init(ctx, parsed);
  if (verb === 'config') return config(ctx, parsed);
  if (verb === 'clone') return REMOTE_VERBS.clone({ ctx }, parsed);
  const path = findRepo(ctx.H, ctx.cwd);
  if (!path) fail('fatal: not a git repository (or any of the parent directories): .git\n');
  if (`${ctx.cwd}/`.startsWith(`${path}/.git/`)) cannot('pracovat ze složky .git (vrať se z ní ven), a tak tady Git');
  const twice = readConfig(ctx.fs, LOCAL(path)).map(([key]) => key).find((key, n, all) => /^(branch\..*\.(remote|merge)|remote\..*\.url)$/.test(key) && all.indexOf(key) < n);
  if (twice) cannot(`pracovat s repozitářem, který má v .git/config nastavení ${twice} dvakrát,`);
  return VERBS[verb]({ ctx, path, repo: ctx.H.git[path] }, parsed);
}
const withDouble = (words) => { const parsed = parseArgs('branch', words.filter((word) => word !== '-vv'), OPTIONS); parsed.flags?.add('-vv'); return parsed; };
/** Příkaz, který hráč nejspíš myslel, když se liší jedním nebo dvěma písmeny. */
function nearest(verb) {
  const far = (a, b) => { // kolik písmen je potřeba změnit, přidat nebo ubrat
    const row = Array.from({ length: b.length + 1 }, (_, n) => n);
    for (let i = 1; i <= a.length; i += 1) {
      let last = row[0]++;
      for (let j = 1; j <= b.length; j += 1) [last, row[j]] = [row[j], Math.min(row[j] + 1, row[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1))];
    }
    return row[b.length];
  };
  const best = Object.keys(OPTIONS).map((name) => [far(verb, name), name]).sort(([a], [b]) => a - b).filter(([count], _, [[least]]) => count === least && count <= 2);
  return best.length ? `\nThe most similar command${best.length > 1 ? 's are' : ' is'}\n${best.map(([, name]) => `\t${name}\n`).join('')}` : '';
}
