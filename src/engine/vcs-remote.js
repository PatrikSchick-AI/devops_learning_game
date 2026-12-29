// Git v kurzu, server: clone, fetch, pull a push přes SSH a pull requesty příkazem gh. Holé repozitáře drží stroj serveru v host.git['/krypta/hra.git'],
// pull requesty v jejich `pulls`: { number, title, body, base, head, state, at, said: [{ who, text, at }] }. Výpisy odpovídají Gitu 2.43 a gh 2.45.
import { connect } from './openssh.js';
import * as vfs from './fs.js';
import { findRepo, parseArgs } from './git.js';
import { bases, carryObjects, changed, compare, contains, filesAt, namesOf, reach, short, textOf, tip } from './vcs.js';
import { GitError, LOCAL, badBranch, cannot, checkout, create, fail, follow, merge, pending, plural, resolve, setting, upstreamOf, writeConfig } from './vcs-work.js';
import { noteSeen } from './world.js';

const LOST = 'fatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n';
/** Repozitář na serveru, na který míří adresa `git@server:projekt/jméno.git`. Přihlášení je skutečné, klíčem z ~/.ssh. */
function reachUrl(ctx, url) {
  if (/^\w+:\/\//.test(url)) fail('simulátor: umí jen adresu pro SSH ve tvaru git@server:projekt/jméno.git. Nic se nezměnilo\n');
  const [, user, name, path] = /^(?:([^@/:]+)@)?([^/:]+):(.+)$/.exec(url) ?? [];
  if (!name) fail(`fatal: '${url}' does not appear to be a git repository\n${LOST}`);
  const link = connect(ctx, { target: `${user ?? ctx.user}@${name}`, options: {}, identities: [] });
  if (!link) fail(LOST);
  const server = link.host.git[`/${path.replace(/^\//, '').replace(/(\.git)?\/*$/, '.git')}`];
  if (!server) fail(link.host.role === 'git' ? `ERROR: Repository not found.\n${LOST}` : `fatal: '${path}' does not appear to be a git repository\n${LOST}`);
  return { server, label: url.replace(/^[^@/:]+@/, '') };
}
/** Z čeho a kam se posílá: `větev`, `větev:větev`, nebo jen `:větev`, což na serveru maže. Plné jméno refs/heads/… je totéž co krátké. */
function refspec(repo, text, drop) {
  if (drop && text.includes(':')) fail('fatal: --delete only accepts plain target ref names\n');
  if (text.startsWith('+') && !drop) cannot('přepsat historii na serveru');
  if (/^\^|\*/.test(text)) cannot('vybrat větve vzorem');
  if (text === ':') cannot('poslat všechny stejně pojmenované větve najednou');
  const cut = text.lastIndexOf(':');
  const plain = (name) => name.replace(/^refs\/heads\//, '');
  const named = (name) => (['HEAD', '@'].includes(name) ? repo.head : plain(name));
  const [from, to] = drop ? ['', plain(text)] : cut < 0 ? [named(text), named(text)] : [text.slice(0, cut) && named(text.slice(0, cut)), plain(text.slice(cut + 1))];
  if (/^(refs|heads)\//.test(to) || /^(refs|heads)\//.test(from)) cannot('poslat na server něco jiného než větev, a tak její jméno se začátkem refs/ nebo heads/');
  if (to !== 'HEAD' && badBranch(to)) fail(`fatal: invalid refspec '${text}'\n`);
  const src = cut < 0 ? text : text.slice(0, cut);
  return { from, to, src, shown: ['HEAD', '@'].includes(src) ? 'HEAD' : from };
}
/** Větev, kterou má fetch nebo pull stáhnout. */
function wanted(text, code) {
  if (text === undefined) return null;
  if (/^[+^]|[:*]/.test(text)) cannot('stáhnout větev pod jiným jménem nebo podle vzoru');
  if (/^(HEAD|@|[\da-f]{40})$/.test(text)) cannot('stáhnout něco jiného než větev podle jejího jména');
  const name = text.replace(/^refs\/heads\//, '');
  if (/^(refs|heads)\//.test(name)) cannot('stáhnout něco jiného než větev, a tak její jméno se začátkem refs/ nebo heads/');
  return badBranch(name) ? fail(`fatal: invalid refspec '${text}'\n`, code) : name;
}
/** Server, který si repozitář pamatuje pod jménem `name`. */
function remoteOf({ ctx, path }, name = 'origin') {
  const url = setting(ctx, path, `remote.${name}.url`);
  if (!url && /[./:~]/.test(name)) cannot('stahovat a posílat jinam než na server pojmenovaný origin, a tak rovnou adresu nebo složku');
  if (!url) fail(`fatal: '${name}' does not appear to be a git repository\n${LOST}`);
  if (name !== 'origin') cannot('jiný vzdálený repozitář než origin');
  return { ...reachUrl(ctx, url), url };
}

/** Stáhne ze serveru, co tu ještě není, a posune větve origin/…. S místními větvemi ani se složkou nic neudělá. */
function fetch(at, { server, label }, { only = null, prune = false, code } = {}) {
  const { ctx, repo } = at;
  const rows = [];
  const names = Object.keys(server.refs).map((ref) => ref.slice(6)).sort();
  if (only && !names.includes(only)) fail(`fatal: couldn't find remote ref ${only}\n`, code);
  if (prune) for (const ref of Object.keys(repo.refs).filter((one) => one.startsWith('remotes/origin/') && !names.includes(one.slice(15)))) {
    rows.push([' - ', '[deleted]', '(none)', ref.slice(8), '']);
    delete repo.refs[ref];
  }
  if (only) rows.push([' * ', 'branch', only, 'FETCH_HEAD', '']);
  for (const name of only ? [only] : names) {
    const [ref, id] = [`remotes/origin/${name}`, tip(server, `heads/${name}`)];
    const old = tip(repo, ref);
    if (old === id) continue;
    carryObjects(server, repo, id);
    const forward = old && contains(repo, id, old);
    rows.push([!old ? ' * ' : forward ? '   ' : ' + ', !old ? '[new branch]' : `${short(old)}${forward ? '..' : '...'}${short(id)}`, name, `origin/${name}`, old && !forward ? '  (forced update)' : '']);
    repo.refs[ref] = id;
  }
  const wide = Math.max(10, ...rows.map(([, , name]) => name.length));
  if (rows.length) ctx.err(`From ${label.replace(/\.git$/, '')}\n${rows.map(([mark, what, name, to, more]) => `${mark}${what.padEnd(17)} ${name.padEnd(wide)} -> ${to}${more}\n`).join('')}`);
}

/** Udělá z čerstvě založeného repozitáře klon toho na serveru. Vrací commit, na kterém klon stojí. */
export function adopt(ctx, path, server, url, label = url.replace(/^[^@/:]+@/, '')) {
  const repo = ctx.H.git[path];
  writeConfig(ctx, LOCAL(path), 'remote.origin.url', url);
  writeConfig(ctx, LOCAL(path), 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  for (const [ref, id] of Object.entries(server.refs)) {
    carryObjects(server, repo, id);
    repo.refs[`remotes/origin/${ref.slice(6)}`] = id;
  }
  follow({ ctx, path }, 'main', 'main');
  const id = tip(server);
  if (!id) return null;
  Object.assign(repo, { cloned: true, index: structuredClone(filesAt(repo, id)) });
  repo.refs['heads/main'] = id;
  repo.log.unshift({ id, what: `clone: from ${label}` });
  checkout(ctx, repo, path, filesAt(repo, id));
  return id;
}

export const REMOTE_VERBS = {
  clone({ ctx }, { words }) {
    const [url, folder, ...more] = words;
    if (!url || more.length) fail(url ? 'fatal: Too many arguments.\n' : 'fatal: You must specify a repository to clone.\n', 129);
    if (!/^[^/]+:/.test(url)) return ctx.H.git[ctx.path(url)] ? cannot('klonovat ze složky na stejném počítači') : fail(`fatal: repository '${url}' does not exist\n`);
    const name = folder ?? url.replace(/\/+$/, '').split(/[/:]/).at(-1).replace(/\.git$/, '');
    const path = ctx.path(name);
    if (ctx.fs[path] && (ctx.fs[path].t !== 'd' || vfs.children(ctx.fs, path).length)) fail(`fatal: destination path '${name}' already exists and is not an empty directory.\n`);
    ctx.err(`Cloning into '${name}'...\n`);
    const { server, label } = reachUrl(ctx, url);
    create(ctx, path, 'main');
    if (!adopt(ctx, path, server, url, label)) ctx.err('warning: You appear to have cloned an empty repository.\n');
    return 0;
  },

  remote({ ctx, path }, { flags, words }) {
    if (words.length) cannot('měnit vzdálené repozitáře (origin založí git clone), a tak tenhle git remote');
    const url = setting(ctx, path, 'remote.origin.url');
    if (url) ctx.out(flags.has('-v') || flags.has('--verbose') ? ['fetch', 'push'].map((way) => `origin\t${url} (${way})\n`).join('') : 'origin\n');
  },

  fetch(at, { flags, words }) {
    if (words.length > 2) cannot('stáhnout víc větví najednou');
    if (!words.length && !setting(at.ctx, at.path, 'remote.origin.url')) return 0;
    fetch(at, remoteOf(at, words[0]), { only: wanted(words[1]), prune: flags.has('-p') || flags.has('--prune') });
    return 0;
  },

  pull(at, { flags, words }) {
    const { ctx, repo, path } = at;
    const [remote, , ...more] = words;
    if (more.length) cannot('sloučit víc větví najednou');
    const upstream = upstreamOf(ctx, path, repo.head);
    if (namesOf(repo.unmerged).length) fail('error: Pulling is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use \'git add/rm <file>\'\nhint: as appropriate to mark resolution and make a commit.\nfatal: Exiting because of an unresolved conflict.\n');
    if (repo.doing?.kind === 'merge') fail('error: You have not concluded your merge (MERGE_HEAD exists).\nhint: Please, commit your changes before merging.\nfatal: Exiting because of unfinished merge.\n');
    let link;
    try { link = remoteOf(at, remote); } catch (error) { throw Object.assign(error, { code: 1 }); } // stahuje za něj git fetch, pull pak končí jedničkou
    const asked = wanted(words[1], 1);
    fetch(at, link, { only: asked, code: 1 });
    if (!asked && !upstream) fail(`There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\nSee git-pull(1) for details.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=origin/<branch> ${repo.head}\n\n`, 1);
    const name = asked ?? upstream.slice(7);
    const id = (tip(link.server, `heads/${name}`) && tip(repo, `remotes/origin/${name}`)) ?? fail(`Your configuration specifies to merge with the ref 'refs/heads/${name}'\nfrom the remote, but no such ref was fetched.\n`, 1);
    const mine = tip(repo);
    const [rebase, ff] = ['pull.rebase', 'pull.ff'].map((key) => setting(ctx, path, key));
    if (rebase && rebase !== 'false' && !flags.has('--no-rebase')) cannot('pull s nastavením pull.rebase=true (kurz slučuje, pusť `git config pull.rebase false`)');
    const only = flags.has('--ff-only') || (ff === 'only' && !flags.has('--no-rebase'));
    if (mine && !contains(repo, mine, id) && !contains(repo, id, mine) && !only && rebase === null && !flags.has('--no-rebase') && !flags.has('--no-ff')) {
      fail('hint: You have divergent branches and need to specify how to reconcile them.\nhint: You can do so by running one of the following commands sometime before\nhint: your next pull:\nhint: \nhint:   git config pull.rebase false  # merge\nhint:   git config pull.rebase true   # rebase\nhint:   git config pull.ff only       # fast-forward only\nhint: \nhint: You can replace "git config" with "git config --global" to set a default\nhint: preference for all repositories. You can also pass --rebase, --no-rebase,\nhint: or --ff-only on the command line to override the configured default per\nhint: invocation.\nfatal: Need to specify how to reconcile divergent branches.\n');
    }
    const msg = { offered: `Merge branch '${name}' of ${link.label.replace(/\.git$/, '')}${repo.head === 'main' ? '' : ` into ${repo.head}`}` };
    const what = ['pull', ...flags, ...words].join(' ');
    return merge(at, id, { name: id, flags: new Set([...flags, ...(only ? ['--ff-only'] : [])]), msg, what });
  },

  push(at, { flags, words }) {
    const { ctx, repo, path } = at;
    const [remote, ...specs] = words;
    const drop = flags.has('-d') || flags.has('--delete');
    const track = flags.has('-u') || flags.has('--set-upstream');
    const upstream = upstreamOf(ctx, path, repo.head);
    if (!remote && !setting(ctx, path, 'remote.origin.url')) fail('fatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n\nand then push using the remote name\n\n    git push <name>\n\n');
    if (!specs.length && (!upstream || drop)) fail(drop ? 'fatal: --delete doesn\'t make sense without any refs\n' : `fatal: The current branch ${repo.head} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin ${repo.head}\n\nTo have this happen automatically for branches without a tracking\nupstream, see 'push.autoSetupRemote' in 'git help config'.\n\n`);
    if (!specs.length && upstream !== `origin/${repo.head}`) cannot('poslat větev na server pod jiným jménem');
    if (specs.length > 1) cannot('poslat víc větví najednou');
    const { from, to, src, shown } = refspec(repo, specs[0] ?? repo.head, drop);
    if (from && !tip(repo, `heads/${from}`) && resolve(repo, from)) cannot('poslat na server něco jiného než větev');
    const id = tip(repo, `heads/${from}`);
    if (from && !id) fail(`error: src refspec ${src} does not match any\nerror: failed to push some refs to '${setting(ctx, path, `remote.${remote ?? 'origin'}.url`)?.replace(/^[^@/:]+@/, '') ?? remote}'\n`, 1);
    const { server, label } = remoteOf(at, remote);
    const refuse = (row, why) => fail(`${row}error: failed to push some refs to '${label}'\n${why}`, 1);
    const ref = `heads/${to}`;
    const old = tip(server, ref);
    if (drop || !from) {
      if (!old) refuse(`error: unable to delete '${to}': remote ref does not exist\n`, '');
      if (to === server.head) refuse(`To ${label}\n ! [remote rejected] ${to} (refusing to delete the current branch: refs/heads/${to})\n`, '');
      delete server.refs[ref];
      delete repo.refs[`remotes/origin/${to}`];
      return void ctx.err(`To ${label}\n - [deleted]         ${to}\n`);
    }
    if (old && !reach(repo, [id]).has(old)) {
      const known = Object.hasOwn(repo.objects, old);
      refuse(`To ${label}\n ! [rejected]        ${shown} -> ${to} (${known ? 'non-fast-forward' : 'fetch first'})\n`, known
        ? `hint: Updates were rejected because ${to === repo.head ? 'the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use \'git pull\' before pushing again.' : 'a pushed branch tip is behind its remote\nhint: counterpart. If you want to integrate the remote changes, use \'git pull\'\nhint: before pushing again.'}\nhint: See the 'Note about fast-forwards' in 'git push --help' for details.\n`
        : 'hint: Updates were rejected because the remote contains work that you do not\nhint: have locally. This is usually caused by another repository pushing to\nhint: the same ref. If you want to integrate the remote changes, use\nhint: \'git pull\' before pushing again.\nhint: See the \'Note about fast-forwards\' in \'git push --help\' for details.\n');
    }
    carryObjects(repo, server, id);
    server.refs[ref] = id;
    repo.refs[`remotes/origin/${to}`] = id;
    const linked = track ? follow(at, from, to) : '';
    if (old === id) ctx.out(linked);
    ctx.err(old === id ? 'Everything up-to-date\n' : `To ${label}\n${old ? `   ${short(old)}..${short(id)}  ${shown} -> ${to}` : ` * [new branch]      ${shown} -> ${to}`}\n`);
    if (old !== id) ctx.out(linked);
    return 0;
  },
};

// ---------------------------------------------------------------- pull requesty

const HOUR = 3600;
/** Před jakou dobou se co stalo. U pull requestu to gh píše slovy, u komentáře jednou zkratkou. */
function ago(seconds) {
  if (seconds < 60) return 'less than a minute ago';
  return `about ${seconds < HOUR ? plural(Math.floor(seconds / 60), 'minute') : seconds < 24 * HOUR ? plural(Math.floor(seconds / HOUR), 'hour') : plural(Math.floor(seconds / HOUR / 24), 'day')} ago`;
}
const age = (seconds) => (seconds < HOUR ? `${Math.floor(seconds / 60)}m` : seconds < 24 * HOUR ? `${Math.floor(seconds / HOUR)}h` : `${Math.floor(seconds / HOUR / 24)}d`);
const PULL = { create: { known: [], valued: ['-t', '--title', '-b', '--body', '-B', '--base'] }, view: { known: ['-c', '--comments'] } };
const indent = (text) => text.split('\n').map((line) => (line ? `  ${line}` : '')).join('\n');

/** Pull requesty na serveru z terminálu. Repozitář si gh najde podle adresy origin. */
export function gh(ctx, args) {
  try { return pullRequest(ctx, args); } catch (error) {
    if (!(error instanceof GitError)) throw error;
    ctx.err(`failed to run git: ${error.message}\n`);
    return 1;
  }
}
function pullRequest(ctx, [area, verb, ...rest]) {
  const refuse = (text) => { ctx.err(`${text}\n`); return 1; };
  if (area !== 'pr' || !Object.hasOwn(PULL, verb ?? '')) return refuse('simulátor: gh v tomhle tématu umí jen gh pr create a gh pr view, nic se nezměnilo');
  const { bad, empty, flags, values, words } = parseArgs(verb, rest, PULL);
  if (bad || empty) return refuse(bad ? `simulátor: gh pr ${verb} neumí volbu ${bad}, nic se nezměnilo` : `flag needs an argument: ${empty}`);
  const path = findRepo(ctx.H, ctx.cwd);
  if (!path) return refuse('failed to run git: fatal: not a git repository (or any of the parent directories): .git\n');
  const repo = ctx.H.git[path];
  const url = setting(ctx, path, 'remote.origin.url');
  if (!url) return refuse('no git remotes found');
  const [, name, project] = /^(?:[^@]+@)?([^:]+):(.+?)(?:\.git)?$/.exec(url) ?? [];
  const host = Object.values(ctx.S.hosts).find((one) => one.role === 'git' && one.name === name);
  const server = host?.git[`/${project}.git`];
  if (!server) return refuse(`GraphQL: Could not resolve to a Repository with the name '${project}'. (repository)`);
  const link = (pull) => `https://${name}/${project}/pull/${pull.number}`;
  const value = (...names) => names.map((flag) => values[flag]?.at(-1)).find((text) => text !== undefined);

  if (verb === 'create') {
    const { head } = repo;
    const [title, body, base = 'main'] = [value('-t', '--title'), value('-b', '--body'), value('-B', '--base')];
    if (words.length) return refuse(`unknown argument "${words[0]}"; please quote all values that have spaces`);
    if (!title || body === undefined) return refuse('simulátor: skutečný gh by se teď na název a popis zeptal. Napiš je rovnou do příkazu: --title "…" --body "…". Nic se nezměnilo');
    const open = pending(repo, ctx.fs, path).length;
    if (open) ctx.err(`Warning: ${plural(open, 'uncommitted change')}\n`);
    if (head === base) return refuse(`must be on a branch named differently than "${base}"`);
    const theirs = tip(server, `heads/${head}`);
    if (!theirs || !Object.hasOwn(repo.objects, theirs)) return refuse(`simulátor: větev ${head} na serveru ještě není, skutečný gh by se zeptal, kam ji poslat. Pošli ji sám: git push -u origin ${head}. Nic se nezměnilo`);
    if (!tip(server, `heads/${base}`)) return refuse('pull request create failed: GraphQL: Base ref must be a branch (createPullRequest)');
    const same = server.pulls.find((one) => one.state === 'OPEN' && one.head === head && one.base === base);
    if (same) return refuse(`a pull request for branch "${head}" into branch "${base}" already exists:\n${link(same)}`);
    ctx.err(`\nCreating pull request for ${head} into ${base} in ${project}\n\n`);
    if (contains(server, tip(server, `heads/${base}`), theirs)) return refuse(`pull request create failed: GraphQL: No commits between ${base} and ${head} (createPullRequest)`);
    const pull = { number: server.pulls.length + 1, title, body, base, head, state: 'OPEN', at: ctx.S.clock, said: [], ends: null };
    server.pulls.push(pull);
    ctx.out(`${link(pull)}\n`);
    return 0;
  }
  const wanted = words[0]?.replace(/^#/, '') ?? repo.head;
  const pull = /^\d+$/.test(wanted) ? server.pulls.find(({ number }) => number === Number(wanted)) : server.pulls.findLast((one) => one.head === wanted);
  if (!pull) return refuse(/^\d+$/.test(wanted) ? `GraphQL: Could not resolve to a PullRequest with the number of ${wanted}. (repository.pullRequest)` : `no pull requests found for branch "${wanted}"`);
  const text = view(server, pull, { who: host.account, clock: ctx.S.clock, full: flags.size > 0, url: link(pull) });
  noteSeen(ctx.S, `pull:${ctx.S.course.step}`, text);
  ctx.out(text);
  return 0;
}

/** Kolik toho pull request přináší: commity a řádky proti místu, kde se větev oddělila. Po sloučení platí stav z té chvíle, `ends`. */
function weigh(server, { base, head, ends }) {
  const [from, to] = ends ?? [tip(server, `heads/${base}`), tip(server, `heads/${head}`)];
  if (!to) return { commits: 0, plus: 0, minus: 0 };
  const known = reach(server, [from]);
  const rows = changed(server, filesAt(server, bases(server, from, to)[0]), filesAt(server, to)).flatMap(({ old, now }) => compare(textOf(server, old), textOf(server, now)));
  const [plus, minus] = ['+', '-'].map((sign) => rows.filter(([one]) => one === sign).length);
  return { commits: [...reach(server, [to])].filter((id) => !known.has(id)).length, plus, minus };
}
function view(server, pull, { who, clock, full, url }) {
  const { commits, plus, minus } = weigh(server, pull);
  const shown = full ? pull.said : pull.said.slice(-1);
  const hidden = pull.said.length - shown.length;
  const notes = shown.map((one, n) => `${one.who} (Member) • ${age(clock - one.at)}${n === shown.length - 1 ? ' • Newest comment' : ''}\n\n${indent(one.text)}\n\nView the full review: ${url}#issuecomment-${one.at}\n\n`).join('');
  return `${pull.title} #${pull.number}
${{ OPEN: 'Open', MERGED: 'Merged' }[pull.state]} • ${who} wants to merge ${plural(commits, 'commit')} into ${pull.base} from ${pull.head} • ${ago(clock - pull.at)}
+${plus} -${minus} • No checks


${pull.body ? indent(pull.body) : '  No description provided'}


${hidden ? `———————— Not showing ${plural(hidden, 'comment')} ————————\n\n\n` : ''}${notes && `${notes}\n`}${hidden ? 'Use --comments to view the full conversation\n' : ''}View this pull request on GitHub: ${url}
`;
}
