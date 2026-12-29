// Git v kurzu, práce se složkou: nastavení, co se liší od posledního commitu, zápis souborů a slučování. Model repozitáře je ve vcs.js, příkazy ve vcs-cli.js a vcs-remote.js.
import * as vfs from './fs.js';
import { findRepo, ignoredBy, writable } from './git.js';
import { ORIGIN, apart, bases, changed, commitAt, compare, contains, encoder, enter, filesAt, get, mergeFiles, namesOf, newRepo, reach, same, saveCommit, short, textOf, tip } from './vcs.js';

/** Chyba, kterou příkaz končí. `code` je návratový kód. */
export class GitError extends Error {
  constructor(text, code = 128) {
    super(text);
    this.code = code;
  }
}
export const fail = (text, code) => { throw new GitError(text, code); };
export const cannot = (what) => fail(`simulátor: ${what} neumí, nic se nezměnilo\n`, 1);
export const EDITOR = (how) => `simulátor: skutečný Git by teď otevřel editor se zprávou. ${how} Nic se nezměnilo.\n`;

// ---------------------------------------------------------------- nastavení
export const GLOBAL = (ctx) => `${ctx.home}/.gitconfig`;
export const LOCAL = (path) => `${path}/.git/config`;
const HEAD = /^\s*\[([A-Za-z\d.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\]\s*/s;
/** Klíč nastavení, jak ho Git porovnává: na velikosti písmen záleží jen uprostřed, třeba u jména větve. */
export const canon = (key) => key.replace(/^[^.]*|[^.]*$/g, (end) => end.toLowerCase());
const sectionOf = ([, name, sub]) => `${name.toLowerCase()}.${sub === undefined ? '' : `${sub.replace(/\\(.)/g, '$1')}.`}`;
/** Opak k sectionOf: hlavička pro `sekce.` nebo `sekce.podsekce.`. */
const headOf = (section) => { const dot = section.indexOf('.'); return dot === section.length - 1 ? `[${section.slice(0, dot)}]` : `[${section.slice(0, dot)} "${section.slice(dot + 1, -1).replace(/["\\]/g, '\\$&')}"]`; };
const linesOf = (fs, file) => { const lines = (vfs.textAt(fs, file) ?? '').split('\n'); return lines.at(-1) ? lines : lines.slice(0, -1); }; // soubor bez konce řádku má na konci taky platný řádek
const save = (ctx, file, lines) => vfs.write(ctx.fs, file, lines.map((line) => `${line}\n`).join(''), ctx.user);
const ESCAPED = { n: '\n', t: '\t', '"': '"', '\\': '\\' };
/** Hodnota za rovnítkem: komentář a mezery na konci nepatří k ní, uvozovky je chrání. Undefined, když jí Git nerozumí. */
function valueIn(text) {
  let [out, end, quote] = ['', 0, false];
  for (let at = 0; at < text.length; at += 1) {
    const one = text[at];
    if (one === '"') quote = !quote;
    else if (one === '\\') {
      if (at === text.length - 1) cannot('číst v nastavení hodnotu rozdělenou na víc řádků');
      const sign = ESCAPED[text[at += 1]];
      if (!sign) return undefined;
      out += sign;
    } else if (!quote && /[#;]/.test(one)) break;
    else out += one;
    if (quote || !/\s/.test(one)) end = out.length;
  }
  return quote ? undefined : out.slice(0, end);
}
/** Řádky nastavení jako [klíč, hodnota, číslo řádku, jestli je na něm i jméno sekce]. Klíč je `sekce.jméno` nebo `sekce.podsekce.jméno`, na velikosti písmen záleží jen u podsekce. */
export function readConfig(fs, file) {
  const out = [];
  let section = null;
  (vfs.textAt(fs, file) ?? '').split('\n').forEach((line, at) => {
    const head = HEAD.exec(line);
    if (head) section = sectionOf(head);
    const rest = line.slice(head?.[0].length ?? 0).trim();
    if (!rest || /^[#;]/.test(rest)) return;
    const [, name, text] = /^([A-Za-z][A-Za-z\d-]*)\s*(?:=\s*(.*))?$/s.exec(rest) ?? [];
    const value = name && (text === undefined ? 'true' : valueIn(text));
    if (value === undefined) fail(`fatal: bad config line ${at + 1} in file ${file}\n`);
    if (section) out.push([section + name.toLowerCase(), value, at, Boolean(head)]);
  });
  return out;
}
/** Zapíše nebo s hodnotou null smaže jeden klíč. Zbytek souboru nechá, jak je. */
export function writeConfig(ctx, file, key, value) {
  const [dot, cut] = [key.indexOf('.') + 1, key.lastIndexOf('.') + 1];
  const [section, name] = [key.slice(0, dot).toLowerCase() + key.slice(dot, cut), key.slice(cut)];
  const lines = linesOf(ctx.fs, file);
  const rows = readConfig(ctx.fs, file);
  const mine = rows.filter(([one]) => one === section + name.toLowerCase());
  if (mine.length > 1) fail(`warning: ${key} has multiple values\n${value === null ? '' : `error: cannot overwrite multiple values with a single value\n       Use a regexp, --add or --replace-all to change ${key}.\n`}`, 5);
  if (value === null && !mine.length) return false;
  const safe = value?.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  const row = `\t${name} = ${/^\s|\s$|[#;]/.test(value) ? `"${safe}"` : safe}`;
  let at = mine[0]?.[2];
  if (at === undefined) {
    const last = lines.findLastIndex((line) => HEAD.test(line) && sectionOf(HEAD.exec(line)) === section);
    const next = lines.findIndex((line, n) => n > last && HEAD.test(line));
    if (last < 0) lines.push(headOf(section), row);
    else lines.splice(Math.max(last, ...rows.map((one) => one[2]).filter((n) => n > last && (next < 0 || n < next))) + 1, 0, row);
  } else {
    const shared = mine[0][3] ? [HEAD.exec(lines[at])[0].trimEnd()] : []; // jméno sekce na stejném řádku zůstane
    lines.splice(at, 1, ...shared, ...(value === null ? [] : [row]));
    at += shared.length;
    // Sekce, ve které po smazání nic nezbylo ani jako komentář, zmizí taky.
    const head = lines.findLastIndex((line, n) => n < at && line.trim());
    const after = lines.findIndex((line, n) => n >= at && line.trim());
    if (value === null && HEAD.test(lines[head]) && !lines[head].replace(HEAD, '') && (after < 0 || HEAD.test(lines[after]))) lines.splice(head, 1);
  }
  save(ctx, file, lines);
  return true;
}
/** Nastavení větve jde s ní: přejmenované větvi se přejmenuje celá sekce, smazané (`to` je null) zmizí. */
export function moveBranchConfig({ ctx, path }, from, to) {
  const rows = readConfig(ctx.fs, LOCAL(path));
  if (to !== null && [from, to].every((name) => rows.some(([key]) => key.slice(0, key.lastIndexOf('.')) === `branch.${name}`))) cannot(`přejmenovat větev na ${to}, když nastavení pro to jméno už v .git/config je,`);
  let mine = false;
  save(ctx, LOCAL(path), linesOf(ctx.fs, LOCAL(path)).flatMap((line) => {
    const head = HEAD.exec(line);
    if (head) mine = sectionOf(head) === `branch.${from}.`;
    if (!mine || to === null) return mine ? [] : [line];
    const rest = line.slice(head?.[0].length ?? 0);
    return [head && headOf(`branch.${to}.`), rest && `${head ? '\t' : ''}${rest}`].filter(Boolean);
  }));
}
export const setting = (ctx, path, key) => [...readConfig(ctx.fs, GLOBAL(ctx)), ...(path ? readConfig(ctx.fs, LOCAL(path)) : [])].findLast(([one]) => one === key)?.[1] ?? null;

/** HEAD jde napsat i jako @. */
export const isHead = (name) => name === 'HEAD' || name === '@';
/** Rozsah commitů (`a..b`) nebo vynechaný commit (`^a`). */
export const isRange = (word) => /^\^|\.\./.test(word);
/** Commit podle toho, co hráč napsal: větev, číslo nebo jeho začátek, HEAD, předek přes ~ a ^, záznam z reflogu. Null, když takový není. */
export function resolve(repo, text) {
  const [, name, back] = /^(.*?)((?:~\d*|\^\d*)*)$/s.exec(text);
  const logged = /^(?:HEAD)?@\{(\d+)\}$/.exec(name);
  if (!logged && /@\{|^-$|:|\.\.\./.test(name)) cannot(`zápis ${name}`);
  if (logged && repo.log.length && Number(logged[1]) >= repo.log.length) fail(`fatal: log for 'HEAD' only has ${repo.log.length} entries\n`);
  let id = logged ? repo.log[Number(logged[1])]?.id : isHead(name) ? tip(repo)
    : ['heads/', 'remotes/', ''].map((head) => tip(repo, `${head}${name.replace(/^refs\//, '')}`)).find(Boolean) ?? (name === 'origin' ? tip(repo, ORIGIN) : null);
  if (!id && /^[\da-f]{4,40}$/i.test(name)) {
    const found = Object.keys(repo.objects).filter((one) => one.startsWith(name.toLowerCase()) && commitAt(repo, one));
    if (found.length === 1) [id] = found;
  }
  for (const [, kind, count] of back.matchAll(/([~^])(\d*)/g)) {
    const steps = count === '' ? 1 : Number(count);
    if (kind === '^') id = steps ? commitAt(repo, id)?.parents[steps - 1] : id;
    else for (let n = 0; n < steps && id; n += 1) id = commitAt(repo, id)?.parents[0];
  }
  return id ?? null;
}
/** Jméno, které větev mít nesmí. */
export const badBranch = (name) => (name === '@' ? cannot('větev se jménem @') : !/^[^\s~^:?*[\\\x00-\x1f\x7f./-]([^\s~^:?*[\\\x00-\x1f\x7f]*[^\s~^:?*[\\\x00-\x1f\x7f./])?$/.test(name) || /\.\.|@\{|\/\/|\/\.|\.lock(\/|$)/.test(name) || name === 'HEAD');
export const noRepo = ({ fs }, path) => (fs[`${path}/.git`].c.startsWith('gitdir: ') ? cannot('jít za odkazem v souboru .git') : fail(`fatal: invalid gitfile format: ${path}/.git\n`));
/** Repozitář, ve kterém hráč stojí, nebo null. Soubor .git po cestě k němu čte Git jako odkaz a dál nehledá. */
export function repoAt(ctx) {
  const path = findRepo(ctx.H, ctx.cwd);
  for (let dir = ctx.cwd; dir !== '/' && dir !== path; dir = vfs.parent(dir)) if (ctx.fs[`${dir}/.git`]?.t === 'f') noRepo(ctx, dir);
  return path;
}
/** Kdo commit podepíše. */
export function identity(ctx, path) {
  const [name, mail] = ['user.name', 'user.email'].map((key) => setting(ctx, path, key));
  if (name && mail) return `${name} <${mail}>`;
  return fail(`Author identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n  git config --global user.email "you@example.com"\n  git config --global user.name "Your Name"\n\nto set your account's default identity.\nOmit --global to set the identity only in this repository.\n\nfatal: ${mail ? `empty ident name (for <${mail}>) not allowed` : `unable to auto-detect email address (got '${ctx.user}@${ctx.host}.(none)')`}\n`);
}

// ---------------------------------------------------------------- pracovní složka
/** Místní pravidla, která se nikam neposílají. Mají přednost až po .gitignore. */
const EXCLUDE = (path) => `${path}/.git/info/exclude`;
const rulesIn = (text) => text.split('\n').map((rule) => rule.trimEnd()).filter((rule) => rule && !rule.startsWith('#'));
/** Pravidla z .git/info/exclude a ze všech .gitignore, přepsaná tak, jako by byla v kořeni repozitáře. */
function ignoreRules(fs, path) {
  const shared = vfs.subtree(fs, path).filter((key) => vfs.base(key) === '.gitignore' && fs[key].t === 'f').sort((a, b) => a.length - b.length).flatMap((key) => {
    const folder = vfs.parent(key).slice(path.length + 1);
    return rulesIn(fs[key].c).map((rule) => {
      const [, not, text] = /^(!?)(.*)$/.exec(rule);
      return !folder ? rule : `${not}/${folder}/${text.replace(/\/$/, '').includes('/') ? '' : '**/'}${text.replace(/^\//, '')}`;
    });
  });
  return [...rulesIn(vfs.textAt(fs, EXCLUDE(path)) ?? ''), ...shared];
}

/** Ze složky, ve které Git nesleduje nic, stačí vypsat ji samotnou. */
function folded(names, { index, unmerged }) {
  const tracked = namesOf(index, unmerged);
  return [...new Set(names.map((name) => {
    const parts = name.split('/').slice(0, -1);
    const at = parts.findIndex((_, n) => !tracked.some((one) => one.startsWith(`${parts.slice(0, n + 1).join('/')}/`)));
    return at < 0 ? name : `${parts.slice(0, at + 1).join('/')}/`;
  }))].sort();
}

/** Co leží ve složce a jak se to liší od připravených změn a od posledního commitu. `loose` jsou nesledované soubory po jednom, `extra` tak, jak je vypisuje git status: celé složky a cizí repozitáře. */
export function survey(repo, fs, path) {
  const files = {};
  const nested = new Set(); // cizí repozitáře uvnitř, do těch Git nevidí
  const keys = vfs.subtree(fs, path);
  const inner = keys.filter((key) => key.endsWith('/.git') && key !== `${path}/.git`).map(vfs.parent);
  for (const key of keys) {
    const name = key.slice(path.length + 1);
    if (fs[key].t !== 'f' || name.startsWith('.git/')) continue;
    const other = inner.find((one) => key.startsWith(`${one}/`));
    if (other) nested.add(`${other.slice(path.length + 1)}/`);
    else files[name] = { c: fs[key].c, x: Boolean(fs[key].m & 0o100) };
  }
  const rules = ignoreRules(fs, path);
  const head = filesAt(repo, tip(repo));
  const known = (name) => Object.hasOwn(repo.index, name) || Object.hasOwn(repo.unmerged, name);
  const loose = namesOf(files).filter((name) => !known(name) && !ignoredBy(rules, name));
  return {
    files, head, known, loose, nested: [...nested], ignored: (name, folder = false) => ignoredBy(rules, name, folder),
    extra: folded([...loose, ...[...nested].filter((name) => !ignoredBy(rules, name.slice(0, -1), true))], repo),
    staged: changed(repo, Object.fromEntries(Object.entries(head).filter(([name]) => !Object.hasOwn(repo.unmerged, name))), repo.index),
    dirty: namesOf(repo.index).filter((name) => !fresh(repo, repo.index[name], get(files, name))),
  };
}
/** Soubory, o kterých git status něco říká. Prázdný seznam znamená, že není co uložit. */
export function pending(repo, fs, path) {
  const { staged, dirty, extra } = survey(repo, fs, path);
  return [...new Set([...staged.map(({ name }) => name), ...dirty, ...namesOf(repo.unmerged), ...extra])];
}
export const fresh = (repo, entry, file) => Boolean(file) && repo.objects[entry.id] === file.c && entry.x === file.x;

/** Zapíše do složky soubory `wanted` { jméno: { id, x }, nebo null }. Napřed najde všechny překážky, ať se nezmění jen půlka. */
export function checkout(ctx, repo, path, wanted) {
  const { fs, user } = ctx;
  const rows = Object.entries(wanted).filter(([name, entry]) => (entry ? !fresh(repo, entry, file(fs[`${path}/${name}`])) : fs[`${path}/${name}`]));
  for (const [name] of rows) {
    const key = `${path}/${name}`;
    if (fs[key]?.t === 'd' || !writable(fs, vfs.parent(key), user)) fail(`error: unable to create file ${name}: ${fs[key]?.t === 'd' ? 'Is a directory' : 'Permission denied'}\n`, 1);
  }
  for (const [name, entry] of rows) {
    const key = `${path}/${name}`;
    delete fs[key];
    if (entry) {
      if (!fs[vfs.parent(key)]) vfs.mkdir(fs, vfs.parent(key), user, true);
      fs[key] = vfs.file(repo.objects[entry.id], user, entry.x ? 0o755 : 0o644);
    }
  }
  // Složka, ve které po smazání souboru nic nezbylo, zmizí s ním.
  for (const [name, entry] of Object.entries(wanted)) if (!entry) for (let up = vfs.parent(`${path}/${name}`); up !== path && fs[up] && !vfs.children(fs, up).length; up = vfs.parent(up)) delete fs[up];
}
export const file = (node) => (node?.t === 'f' ? { c: node.c, x: Boolean(node.m & 0o100) } : null);

/** Přejde ve složce i v indexu na soubory `target`. Rozdělanou práci nikdy nepřepíše: buď zůstane, nebo se nestane nic. `why` je [přepínání nebo slučování, co s tím]. */
export function moveTo(ctx, repo, path, target, [verb, before]) {
  const { files, head, loose } = survey(repo, ctx.fs, path);
  const touched = namesOf(head, target).filter((name) => !same(get(head, name), get(target, name)) && !same(get(repo.index, name), get(target, name)));
  const list = (names) => names.map((name) => `\t${name}\n`).join('');
  const lost = touched.filter((name) => (get(head, name) || get(repo.index, name)) && (!same(get(repo.index, name), get(head, name)) || (files[name] && !fresh(repo, repo.index[name], files[name]))));
  const strange = touched.filter((name) => get(target, name) && !lost.includes(name) && loose.some((other) => other === name || name.startsWith(`${other}/`)));
  const doomed = namesOf(head).filter((name) => !get(repo.index, name) && !get(target, name) && files[name]);
  const said = [
    ...[true, false].map((ready) => lost.filter((name) => same(get(repo.index, name), get(head, name)) !== ready)).map((names) => (names.length ? `error: Your local changes to the following files would be overwritten by ${verb}:\n${list(names)}Please commit your changes or stash them before you ${before}.\n` : '')),
    ...[['overwritten', strange], ['removed', doomed]].map(([what, names]) => (names.length ? `error: The following untracked working tree files would be ${what} by ${verb}:\n${list(names)}Please move or remove them before you ${before}.\n` : '')),
  ].join('');
  if (said) fail(`${said}Aborting\n`, 1);
  checkout(ctx, repo, path, Object.fromEntries(touched.map((name) => [name, get(target, name) ?? null])));
  for (const name of touched) enter(repo, name, get(target, name));
}

/** Posune větev na jiný commit a zapíše to do reflogu. */
export function advance(repo, id, what) {
  repo.refs[`heads/${repo.head}`] = id;
  repo.log.unshift({ id, what });
}

// ---------------------------------------------------------------- výpis
const NAMED = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r', 34: '"', 92: '\\' };
/** Jméno s českými písmeny píše Git v uvozovkách a po bajtech osmičkově. */
export const quoted = (name) => (/[^ -~]|["\\]/.test(name) ? `"${[...encoder.encode(name)].map((byte) => (NAMED[byte] ? `\\${NAMED[byte]}` : byte > 126 || byte < 32 ? `\\${byte.toString(8).padStart(3, '0')}` : String.fromCharCode(byte))).join('')}"` : name);
export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const mode = ({ x }) => (x ? 100755 : 100644);

/** Přejmenování zkráceně: co mají obě cesty společné, je mimo závorky. */
function renamed(from, to) {
  if (from === to) return quoted(to);
  const [a, b] = [from.split('/'), to.split('/')];
  let start = 0;
  while (start < Math.min(a.length, b.length) - 1 && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start - 1 && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  const middle = [a, b].map((parts) => parts.slice(start, parts.length - end).join('/'));
  if ([from, to].some((name) => quoted(name) !== name) || (!start && !end)) return `${quoted(from)} => ${quoted(to)}`;
  return `${a.slice(0, start).map((part) => `${part}/`).join('')}{${middle.join(' => ')}}${end ? `/${a.slice(-end).join('/')}` : ''}`;
}

/** Souhrn změn: řádek na soubor, celkový součet a co vzniklo, zmizelo nebo se přejmenovalo. Na šířku se vejde do 80 znaků, dlouhému jménu ubere začátek. */
export function stat(repo, rows, { table = true, summary = true } = {}) {
  const counted = rows.map((row) => {
    const lines = compare(textOf(repo, row.old), textOf(repo, row.now));
    const [plus, minus] = ['+', '-'].map((sign) => lines.filter(([one]) => one === sign).length);
    return { ...row, label: renamed(row.from, row.name), plus, minus };
  });
  const [plus, minus] = ['plus', 'minus'].map((key) => counted.reduce((sum, row) => sum + row[key], 0));
  const most = Math.max(...counted.map((row) => row.plus + row.minus));
  const digits = String(most).length;
  const room = 74 - digits; // na jméno a čárky dohromady
  let [wide, bar] = [Math.max(...counted.map(({ label }) => label.length)), most];
  if (wide + bar > room) {
    bar = Math.min(bar, Math.max(6, 24 - digits));
    wide = Math.min(wide, room - bar);
    bar = room - wide;
  }
  const scaled = (count) => (most <= bar || !count ? count : 1 + Math.floor((count * (bar - 1)) / most));
  let out = !table ? '' : counted.map((row) => {
    const tail = row.label.slice(3 - wide);
    const name = row.label.length <= wide ? row.label : `...${tail.slice(Math.max(0, tail.indexOf('/')))}`;
    const total = Math.max(scaled(row.plus + row.minus), row.plus && row.minus ? 2 : 0);
    const less = scaled(Math.min(row.plus, row.minus));
    const [more, fewer] = row.plus < row.minus ? [less, total - less] : [total - less, less];
    return ` ${name.padEnd(wide)} | ${String(row.plus + row.minus).padStart(digits)}${total ? ' ' : ''}${'+'.repeat(more)}${'-'.repeat(fewer)}\n`;
  }).join('');
  out += ` ${plural(rows.length, 'file')} changed${plus || !minus ? `, ${plus} insertion${plus === 1 ? '' : 's'}(+)` : ''}${minus || !plus ? `, ${minus} deletion${minus === 1 ? '' : 's'}(-)` : ''}\n`;
  if (summary) {
    for (const { label, name, from, old, now, like } of counted) {
      if (!old) out += ` create mode ${mode(now)} ${label}\n`;
      else if (!now) out += ` delete mode ${mode(old)} ${label}\n`;
      else if (name !== from) out += ` rename ${label} (${like}%)\n`;
      else if (old.x !== now.x) out += ` mode change ${mode(old)} => ${mode(now)} ${label}\n`;
    }
  }
  return out;
}

/** Jak daleko je větev od té na serveru. */
export function tracking(repo, upstream, advice = true) {
  if (!upstream) return '';
  const theirs = tip(repo, `remotes/${upstream}`);
  if (!theirs) return `Your branch is based on '${upstream}', but the upstream is gone.\n  (use "git branch --unset-upstream" to fixup)\n`;
  const [ahead, behind] = apart(repo, tip(repo), theirs);
  if (ahead && behind) return `Your branch and '${upstream}' have diverged,\nand have ${ahead} and ${behind} different commits each, respectively.\n${advice ? '  (use "git pull" if you want to integrate the remote branch with yours)\n' : ''}`;
  if (ahead) return `Your branch is ahead of '${upstream}' by ${plural(ahead, 'commit')}.\n  (use "git push" to publish your local commits)\n`;
  if (behind) return `Your branch is behind '${upstream}' by ${plural(behind, 'commit')}, and can be fast-forwarded.\n  (use "git pull" to update your local branch)\n`;
  return `Your branch is up to date with '${upstream}'.\n`;
}
/** Větev na serveru, se kterou je tahle spojená, třeba `origin/main`. */
export function upstreamOf(ctx, path, branch) {
  const [remote, merge] = ['remote', 'merge'].map((key) => setting(ctx, path, `branch.${branch}.${key}`));
  return remote && merge ? `${remote}/${merge.replace('refs/heads/', '')}` : null;
}

// ---------------------------------------------------------------- větve
/** Která větev na serveru se myslí zápisem origin/x, remotes/origin/x nebo refs/remotes/origin/x. Samotné origin je její hlavní větev. Null, když žádná. */
export function farName(repo, text) {
  const name = text === 'origin' ? 'HEAD' : /^(?:(?:refs\/)?remotes\/)?origin\/(.+)$/.exec(text)?.[1];
  if (!name || tip(repo, `heads/${text}`) || !tip(repo, `remotes/origin/${name}`)) return null;
  return name === 'HEAD' ? 'main' : name;
}
/** Spojí místní větev s větví na serveru, ať git push a git pull vědí kam. */
export function follow({ ctx, path }, branch, remote) {
  writeConfig(ctx, LOCAL(path), `branch.${branch}.remote`, 'origin');
  writeConfig(ctx, LOCAL(path), `branch.${branch}.merge`, `refs/heads/${remote}`);
  return `branch '${branch}' set up to track 'origin/${remote}'.\n`;
}

/** Dokud v souborech zůstal konflikt, `what` (Merging, Committing…) nejde. */
export function solved(repo, what, end = 'Exiting because of an unresolved conflict.') {
  if (namesOf(repo.unmerged).length) fail(`error: ${what} is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use 'git add/rm <file>'\nhint: as appropriate to mark resolution and make a commit.\nfatal: ${end}\n`);
}
/** Dokud je rozdělané jedno sloučení, další začít nejde. */
export function unfinished(repo) {
  solved(repo, 'Merging');
  if (repo.doing?.kind === 'merge') fail('fatal: You have not concluded your merge (MERGE_HEAD exists).\nPlease, commit your changes before you merge.\n');
}

/** Spojí s větví commit `id`. `name` je, jak mu říká hráč, `msg` zpráva pro nový commit. Volá ho merge i pull. */
export function merge(at, id, { name, msg, flags, what = `merge ${name}` }) {
  const { ctx, repo, path } = at;
  const mine = tip(repo);
  if (mine && contains(repo, mine, id)) return void ctx.out('Already up to date.\n');
  const target = filesAt(repo, id);
  if (!mine || (contains(repo, id, mine) && !flags.has('--no-ff'))) {
    if (mine) ctx.out(`Updating ${short(mine)}..${short(id)}\n`);
    const rows = changed(repo, filesAt(repo, mine), target);
    const done = `Fast-forward${msg.asked === undefined ? '' : ' (no commit created; -m option ignored)'}`;
    moveTo(ctx, repo, path, target, ['merge', 'merge']);
    advance(repo, id, mine ? `${what}: ${done}` : 'initial pull');
    if (mine) ctx.out(`${done}\n${rows.length ? stat(repo, rows) : ''}`);
    return 0;
  }
  if (flags.has('--ff-only')) fail('hint: Diverging branches can\'t be fast-forwarded, you need to either:\nhint: \nhint: \tgit merge --no-ff\nhint: \nhint: or:\nhint: \nhint: \tgit rebase\nhint: \nhint: Disable this message with "git config advice.diverging false"\nfatal: Not possible to fast-forward, aborting.\n');
  const stop = (text) => {
    repo.log.unshift({ id: mine, what: `${what}: updating HEAD` });
    fail(`${text}Merge with strategy ort failed.\n`, 2);
  };
  const { staged } = survey(repo, ctx.fs, path);
  if (staged.length) stop(`error: Your local changes to the following files would be overwritten by merge:\n  ${staged.map((row) => row.name).join(' ')}\n`);
  const common = bases(repo, mine, id);
  if (!common.length) fail('fatal: refusing to merge unrelated histories\n');
  if (common.length > 1) cannot('větve, které se už dřív sloučily křížem, znovu slučovat');
  const made = mergeFiles(repo, filesAt(repo, common[0]), filesAt(repo, mine), target, ['HEAD', name]);
  if (made.unable) cannot(`${made.unable} slučovat`);
  const conflicts = namesOf(made.unmerged);
  if (!conflicts.length && !flags.has('--no-edit') && msg.asked === undefined) fail(EDITOR('Navrženou zprávu přijmeš rovnou volbou `--no-edit`.'), 1);
  const who = conflicts.length || identity(ctx, path);
  settle(at, made, stop);
  const text = msg.asked ?? msg.offered;
  if (conflicts.length) return pause(ctx, repo, made, { kind: 'merge', id, msg: text }, 'Automatic merge failed; fix conflicts and then commit the result.\n');
  advance(repo, saveCommit(repo, { files: made.files, parents: [mine, id], who, at: ctx.S.clock, msg: text }), `${what}: Merge made by the 'ort' strategy.`);
  const rows = changed(repo, filesAt(repo, mine), made.files);
  ctx.out(`Merge made by the 'ort' strategy.\n${rows.length ? stat(repo, rows) : ''}`);
  return 0;
}
/** Zapíše výsledek sloučení nebo revertu do složky. Když by přepsal rozepsanou práci, skončí přes `stop` a nic nezmění. */
export function settle({ ctx, repo, path }, made, stop) {
  try {
    moveTo(ctx, repo, path, { ...made.files, ...made.texts }, ['merge', 'merge']);
  } catch (error) {
    if (error instanceof GitError && error.message.endsWith('Aborting\n')) stop(error.message);
    throw error;
  }
  ctx.out(made.said.map((line) => `${line}\n`).join(''));
}
/** Zastaví sloučení nebo revert na konfliktu. */
export function pause(ctx, repo, { files, unmerged }, doing, said) {
  Object.assign(repo, { index: files, unmerged, doing: { ...doing, msg: `${doing.msg}\n\n# Conflicts:\n${namesOf(unmerged).map((name) => `#\t${name}`).join('\n')}` } });
  ctx[doing.kind === 'merge' ? 'out' : 'err'](said);
  return 1;
}
/** Založí prázdný repozitář v hotové složce. Složka .git v něm má jen nastavení, historii drží simulátor vedle. */
export function lay(host, path, user, head = 'main') {
  host.fs[`${path}/.git`] = vfs.dir(user);
  host.fs[LOCAL(path)] = vfs.file('[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n', user);
  host.fs[vfs.parent(EXCLUDE(path))] = vfs.dir(user);
  host.fs[EXCLUDE(path)] = vfs.file("# git ls-files --others --exclude-from=.git/info/exclude\n# Lines that start with '#' are comments.\n", user);
  host.git[path] = newRepo(head);
  return host.git[path];
}
/** Totéž na přání hráče: složku si založí a smí jen tam, kam smí on. */
export function create(ctx, path, head) {
  vfs.mkdir(ctx.fs, path, ctx.user, true);
  if (!writable(ctx.fs, path, ctx.user)) fail(`fatal: cannot mkdir ${path}/.git: Permission denied\n`);
  return lay(ctx.H, path, ctx.user, head);
}
