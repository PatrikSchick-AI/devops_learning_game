// Git v kurzu, jeho paměť: soubory, commity, větve, rozdíly a slučování. Příkazy a jejich výpisy jsou ve vcs-cli.js, mise mají vlastní jednodušší git.js.
// Repozitář je host.git[cesta] = { head: větev, refs: { 'heads/main': číslo commitu, 'remotes/origin/main': … }, index: { soubor: { id, x } }, unmerged: { soubor: [předek, moje, jejich] },
//   cloned: true po git clone, takový repozitář zná i hlavní větev serveru, origin/HEAD,
//   objects: { číslo: text souboru, nebo commit { files, parents, who, at, msg } }, log: [{ id, what }] od nejnovějšího, doing: rozdělané sloučení nebo revert, nebo null }.
// Čísla se počítají z obsahu stejně jako ve skutečném Gitu (gitformat-tree a git-commit-tree), takže vycházejí stejně.
import { each, fits, nullable } from './course-save.js';
import { linesOf } from './git.js';
import { sha1 } from './sha1.js';

/** Hodnota pod klíčem, který si mohl vymyslet hráč. Soubor se smí jmenovat i `constructor`. */
export const get = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
export const same = (a, b) => a === b || Boolean(a && b && a.id === b.id && a.x === b.x);
export const namesOf = (...tables) => [...new Set(tables.flatMap((table) => Object.keys(table)))].sort();

// ---------------------------------------------------------------- objekty
export const encoder = new TextEncoder();
const joined = (parts) => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? [...encoder.encode(part)] : part)));
const hashed = (kind, parts) => { const body = joined(parts); return sha1(joined([`${kind} ${body.length}\0`, [...body]])); };

/** Číslo složky: její soubory a podsložky podle jména, podsložka se řadí, jako by měla na konci lomítko. */
function treeId(files) {
  const folders = {};
  const rows = [];
  for (const [name, { id, x }] of Object.entries(files)) {
    const cut = name.indexOf('/');
    if (cut < 0) rows.push([name, `${x ? 100755 : 100644} ${name}\0`, id]);
    else folders[`${name.slice(0, cut)}/`] = { ...folders[`${name.slice(0, cut)}/`], [name.slice(cut + 1)]: { id, x } };
  }
  for (const [name, inside] of Object.entries(folders)) rows.push([name, `40000 ${name.slice(0, -1)}\0`, treeId(inside)]);
  rows.sort(([a], [b]) => (a < b ? -1 : 1));
  return hashed('tree', rows.flatMap(([, head, id]) => [head, id.match(/../g).map((byte) => parseInt(byte, 16))]));
}

export function saveText(repo, text) {
  const id = hashed('blob', [text]);
  repo.objects[id] = text;
  return id;
}
export function saveCommit(repo, commit) {
  const signed = `${commit.who} ${commit.at} +0000\n`;
  const id = hashed('commit', [`tree ${treeId(commit.files)}\n${commit.parents.map((parent) => `parent ${parent}\n`).join('')}author ${signed}committer ${signed}\n${commit.msg}\n`]);
  repo.objects[id] = commit;
  return id;
}

export const newRepo = (head = 'main') => ({ head, cloned: false, refs: {}, index: {}, unmerged: {}, objects: {}, log: [], doing: null });
export const commitAt = (repo, id) => (typeof get(repo.objects, id) === 'object' ? repo.objects[id] : null);
export const tip = (repo, ref = `heads/${repo.head}`) => get(repo.refs, ref === ORIGIN && repo.cloned ? 'remotes/origin/main' : ref) ?? null;
/** Všechny větve podle jména, i se zkratkou pro hlavní větev serveru. */
export const refNames = (repo) => [...Object.keys(repo.refs), ...(tip(repo, ORIGIN) ? [ORIGIN] : [])].sort();
export const ORIGIN = 'remotes/origin/HEAD';
export const filesAt = (repo, id) => commitAt(repo, id)?.files ?? {};
export const textOf = (repo, entry) => (entry ? repo.objects[entry.id] : undefined);
export const short = (id) => id.slice(0, 7);
export const subject = (msg) => msg.split('\n\n')[0].replaceAll('\n', ' ');

/** Zapíše soubor do připravených změn, bez `entry` ho z nich vyndá. Konflikt v něm tím končí. */
export function enter(repo, name, entry) {
  delete repo.unmerged[name];
  if (entry) repo.index[name] = entry;
  else delete repo.index[name];
}
/** Přenese commity i s obsahem do jiného repozitáře. */
export function carryObjects(from, to, id) {
  for (const one of reach(from, [id])) {
    if (commitAt(to, one)) continue;
    to.objects[one] = structuredClone(from.objects[one]);
    for (const entry of Object.values(from.objects[one].files)) to.objects[entry.id] = from.objects[entry.id];
  }
}

// ---------------------------------------------------------------- historie
/** Commity i se vším, co jim předchází. */
export function reach(repo, ids) {
  const found = new Set();
  const queue = ids.filter(Boolean);
  while (queue.length) {
    const id = queue.pop();
    if (found.has(id)) continue;
    found.add(id);
    queue.push(...repo.objects[id].parents);
  }
  return found;
}
export const contains = (repo, id, older) => Boolean(id && older) && reach(repo, [id]).has(older);

/** Kolik commitů má navíc první strana a kolik druhá. */
export const apart = (repo, ...ids) => ids.map((id) => reach(repo, [id])).map((mine, n, both) => [...mine].filter((id) => !both[1 - n].has(id)).length);

/** Společní předci dvou commitů, ze kterých se slučuje. Víc než jeden je tam, kde se větve už sloučily křížem. */
export function bases(repo, a, b) {
  const theirs = reach(repo, [b]);
  const common = [...reach(repo, [a])].filter((id) => theirs.has(id));
  return common.filter((id) => !common.some((other) => other !== id && contains(repo, other, id)));
}

/** Pořadí jako v git log: od nejnovějšího podle času. S grafem jde každá větev pohromadě a předek je vždycky až za všemi potomky. */
export function ordered(repo, ids, hidden = new Set(), graph = false) {
  const out = [];
  const queue = [];
  const seen = new Set(hidden);
  const put = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    const at = queue.findIndex((other) => repo.objects[other].at < repo.objects[id].at);
    queue.splice(at < 0 ? queue.length : at, 0, id);
  };
  ids.forEach(put);
  while (queue.length) {
    out.push(queue.shift());
    repo.objects[out.at(-1)].parents.forEach(put);
  }
  if (!graph) return out;
  const inside = new Set(out);
  const children = {};
  for (const id of out) for (const parent of repo.objects[id].parents) children[parent] = (children[parent] ?? 0) + 1;
  const stack = out.filter((id) => !children[id]).reverse();
  const sorted = [];
  while (stack.length) {
    sorted.push(stack.pop());
    for (const parent of repo.objects[sorted.at(-1)].parents) if (inside.has(parent) && !(children[parent] -= 1)) stack.push(parent);
  }
  return sorted;
}

// ---------------------------------------------------------------- rozdíly
/** Stejné řádky vedle sebe jdou označit za změněné na víc místech. Skupina se posune co nejníž, ledaže výš leží vedle změny na druhé straně. */
function align(lines, marks, others) {
  const beside = (from) => {
    let kept = marks.slice(0, from).filter((mark) => !mark).length;
    let at = 0;
    for (; kept; at += 1) if (!others[at]) kept -= 1;
    return Boolean(others[at]);
  };
  for (let from = 0; from < lines.length; from += 1) {
    if (!marks[from]) continue;
    let to = from;
    let [size, met] = [0, false];
    while (marks[to]) to += 1;
    const up = () => {
      [marks[from -= 1], marks[to -= 1]] = [true, false];
      while (marks[from - 1]) from -= 1;
    };
    while (size !== to - from) {
      size = to - from;
      while (from > 0 && lines[from - 1] === lines[to - 1]) up();
      met = beside(from);
      while (to < lines.length && lines[from] === lines[to]) {
        [marks[from], marks[to]] = [false, true];
        from += 1;
        while (marks[to]) to += 1;
        met ||= beside(from);
      }
    }
    while (met && !beside(from)) up();
    from = to;
  }
}

/** Rozdíl dvou textů po řádcích: [' ' | '-' | '+', řádek]. Smazané jsou před přidanými. */
export function compare(old = '', now = '') {
  const [a, b] = [linesOf(old), linesOf(now)];
  // Společný začátek a konec stranou, mezi nimi nejdelší společná část. U obřích změn by se počítala dlouho, tam stačí všechno staré a všechno nové.
  let start = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  const [gone, added] = [a, b].map((lines) => lines.map((_, at) => at >= start && at < lines.length - end));
  const [height, width] = [a.length - start - end, b.length - start - end];
  if (height * width <= 1e6) {
    const common = Array.from({ length: height + 1 }, () => new Uint32Array(width + 1));
    for (let i = height - 1; i >= 0; i -= 1) {
      for (let j = width - 1; j >= 0; j -= 1) common[i][j] = a[start + i] === b[start + j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
    for (let [i, j] = [0, 0]; i < height && j < width;) {
      if (a[start + i] === b[start + j]) [gone[start + i++], added[start + j++]] = [false, false];
      else if (common[i + 1][j] >= common[i][j + 1]) i += 1;
      else j += 1;
    }
  }
  align(a, gone, added);
  align(b, added, gone);
  const out = [];
  for (let [i, j] = [0, 0]; i < a.length || j < b.length;) {
    if (gone[i]) out.push(['-', a[i++]]);
    else if (added[j]) out.push(['+', b[j++]]);
    else [out[out.length], j] = [[' ', a[i++]], j + 1];
  }
  return out;
}

const CONTEXT = 3;
const range = (from, count) => `${count ? from : from - 1}${count === 1 ? '' : `,${count}`}`;
/** Kusy rozdílu s okolím a hlavičkou `@@`. Za ní je poslední řádek před kusem, který začíná písmenem. */
export function hunks(old = '', now = '') {
  const rows = compare(old, now);
  const near = rows.map((_, at) => rows.slice(Math.max(0, at - CONTEXT), at + CONTEXT + 1).some(([sign]) => sign !== ' '));
  const before = linesOf(old);
  let out = '';
  let [i, j] = [1, 1];
  for (let at = 0; at < rows.length;) {
    let to = at;
    while (to < rows.length && near[to] === near[at]) to += 1;
    const piece = rows.slice(at, to);
    const [left, right] = ['+', '-'].map((other) => piece.filter(([sign]) => sign !== other).length);
    if (near[at]) {
      const title = before.slice(0, i - 1).findLast((line) => /^[A-Za-z_$]/.test(line));
      out += `@@ -${range(i, left)} +${range(j, right)} @@${title ? ` ${title.slice(0, 80).trimEnd()}` : ''}\n${piece.map(([sign, line]) => `${sign}${line}\n`).join('')}`;
    }
    [i, j, at] = [i + left, j + right, to];
  }
  return out;
}

/** Kolik procent obsahu mají dva texty společného. Počítá se po řádcích a dlouhý řádek po 64 bajtech, jako v Gitu. */
function likeness(one, other) {
  const [a, b] = [one, other].map((text) => {
    const parts = {};
    for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      const bytes = [...encoder.encode(line)];
      for (let at = 0; at < bytes.length; at += 64) parts[bytes.slice(at, at + 64)] = (parts[bytes.slice(at, at + 64)] ?? 0) + bytes.slice(at, at + 64).length;
    }
    return parts;
  });
  const sum = (parts) => Object.values(parts).reduce((all, size) => all + size, 0);
  const copied = Object.keys(a).reduce((all, key) => all + Math.min(a[key], b[key] ?? 0), 0);
  return Math.floor((copied * 100) / Math.max(sum(a), sum(b), 1));
}

/** Co se mezi dvěma sadami souborů změnilo. Soubor, který zmizel a jinde se objevil aspoň z poloviny stejný, se jen přejmenoval, `like` říká, na kolik procent sedí. */
export function changed(repo, before, after) {
  const rows = namesOf(before, after).filter((name) => !same(get(before, name), get(after, name))).map((name) => ({ name, from: name, old: get(before, name), now: get(after, name) }));
  const base = (name) => name.split('/').at(-1);
  const [gone, born] = [rows.filter(({ now }) => !now), rows.filter(({ old }) => !old)];
  const pairs = born.flatMap((to) => gone.map((from) => ({ to, from, like: textOf(repo, to.now) && likeness(textOf(repo, from.old), textOf(repo, to.now)), near: base(to.name) === base(from.name) })));
  for (const { to, from, like } of pairs.sort((a, b) => b.like - a.like || b.near - a.near)) {
    if (like >= 50 && !to.old && !from.moved) {
      Object.assign(to, { from: from.name, old: from.old, like });
      from.moved = true;
    }
  }
  return rows.filter(({ moved }) => !moved);
}

// ---------------------------------------------------------------- slučování
const ENDLESS = '\n\\ No newline at end of file'; // tak si linesOf značí poslední řádek bez konce
const glue = (lines) => lines.map((line, at) => (line.endsWith(ENDLESS) ? line.slice(0, -ENDLESS.length) + (at < lines.length - 1 ? '\n' : '') : `${line}\n`)).join('');

/** Změny proti předkovi jako úseky: řádky předka od `from` po `to` nahradily `lines`. */
function edits(base, side) {
  const out = [];
  let at = 0;
  let open = null;
  for (const [sign, line] of compare(base, side)) {
    if (sign === ' ') open = null;
    else if (!open) out.push(open = { from: at, to: at, lines: [] });
    if (sign !== '+') at += 1;
    if (sign === '-') open.to = at;
    if (sign === '+') open.lines.push(line);
  }
  return out;
}

/** Sloučí tři podoby jednoho textu. Co změnila jen jedna strana, platí. Kde sahaly obě na stejné nebo sousední řádky, zůstane konflikt. */
function mergeText(base, ours, theirs, [mine, other]) {
  const rows = linesOf(base);
  const sides = [ours, theirs].map((side) => edits(base, side));
  const chunks = []; // { plain, lines } beze změny nebo jen od jedné strany, { ours, theirs } konflikt
  let at = 0;
  while (sides[0].length || sides[1].length) {
    const from = Math.min(...sides.map(([first]) => first?.from ?? Infinity));
    let to = from;
    const taken = [[], []];
    for (let more = true; more;) {
      more = false;
      sides.forEach((side, n) => {
        while (side.length && (side[0].from <= to)) {
          to = Math.max(to, side[0].to);
          taken[n].push(side.shift());
          more = true;
        }
      });
    }
    const [left, right] = taken.map((list) => {
      const lines = [];
      let up = from;
      for (const one of list) {
        lines.push(...rows.slice(up, one.from), ...one.lines);
        up = one.to;
      }
      return [...lines, ...rows.slice(up, to)];
    });
    chunks.push({ plain: true, lines: rows.slice(at, from) });
    at = to;
    if (!taken[0].length || !taken[1].length) chunks.push({ lines: taken[0].length ? left : right });
    // Co mají obě strany uvnitř konfliktu stejné, do něj nepatří.
    else for (const [sign, line] of compare(glue(left), glue(right))) {
      if (sign === ' ') chunks.push({ plain: true, lines: [line] });
      else (chunks.at(-1).ours ? chunks.at(-1) : chunks[chunks.push({ ours: [], theirs: [] }) - 1])[sign === '-' ? 'ours' : 'theirs'].push(line);
    }
  }
  const tidy = [];
  for (const one of [...chunks, { plain: true, lines: rows.slice(at) }]) {
    if (one.plain && tidy.at(-1)?.plain) tidy.at(-1).lines.push(...one.lines);
    else if (!one.plain || one.lines.length) tidy.push(one);
  }
  // Konflikty, mezi kterými jsou nejvýš tři společné řádky, se spojí do jednoho.
  for (let n = 0; n < tidy.length - 2;) {
    const [first, gap, next] = tidy.slice(n);
    if (first.ours && gap.plain && gap.lines.length <= 3 && next.ours) tidy.splice(n, 3, { ours: [...first.ours, ...gap.lines, ...next.ours], theirs: [...first.theirs, ...gap.lines, ...next.theirs] });
    else n += 1;
  }
  const conflict = tidy.some(({ ours: left }) => left);
  return { conflict, text: glue(tidy.flatMap(({ lines, ours: left, theirs: right }) => lines ?? [`<<<<<<< ${mine}`, ...whole(left), '=======', ...whole(right), `>>>>>>> ${other}`])) };
}
/** Uvnitř konfliktu má i poslední řádek svůj konec, jinak by na něm visela značka. */
const whole = (lines) => lines.map((line) => line.replace(ENDLESS, ''));

/** Sloučí dvě sady souborů proti společnému předkovi. Vrací nové soubory, konflikty, co o tom Git řekne, nebo `unable`, když to simulátor neumí. */
export function mergeFiles(repo, base, ours, theirs, labels) {
  const files = {};
  const unmerged = {};
  const texts = {}; // co bude na disku u souborů v konfliktu
  const said = [];
  for (const name of namesOf(base, ours, theirs)) {
    const [b, o, t] = [base, ours, theirs].map((side) => get(side, name));
    // Přejmenovaný soubor, který druhá strana změnila nebo smazala, Git slučuje pod novým jménem. To simulátor neumí.
    const lost = (side, mine, other) => b && !mine && !same(b, other) && namesOf(side).some((one) => !Object.hasOwn(base, one) && !same(get(ours, one), get(theirs, one)) && likeness(textOf(repo, b), textOf(repo, side[one])) >= 50);
    if (lost(ours, o, t) || lost(theirs, t, o)) return { unable: `soubor ${name} jedna strana přejmenovala a druhá změnila nebo smazala, a to` };
    const settled = same(o, t) || same(b, t) ? [o] : same(b, o) ? [t] : null;
    if (settled) {
      if (settled[0]) files[name] = settled[0];
      continue;
    }
    if (!o || !t) {
      const [kept, gone] = o ? [0, 1] : [1, 0];
      said.push(`CONFLICT (modify/delete): ${name} deleted in ${labels[gone]} and modified in ${labels[kept]}.  Version ${labels[kept]} of ${name} left in tree.`);
      texts[name] = o ?? t;
    } else {
      const x = b && o.x === b.x ? t.x : o.x;
      const { text, conflict } = mergeText(textOf(repo, b) ?? '', textOf(repo, o), textOf(repo, t), labels);
      said.push(`Auto-merging ${name}`);
      const entry = { id: saveText(repo, text), x };
      if (!conflict) {
        files[name] = entry;
        continue;
      }
      said.push(`CONFLICT (${b ? 'content' : 'add/add'}): Merge conflict in ${name}`);
      texts[name] = entry;
    }
    unmerged[name] = [b, o, t].map((entry) => entry ?? null);
  }
  const all = namesOf(files, texts);
  if (all.some((name) => all.some((other) => other.startsWith(`${name}/`)))) return { unable: 'na jedné straně je soubor a na druhé složka stejného jména, a to' };
  return { files, unmerged, texts, said };
}

// ---------------------------------------------------------------- uložená hra
const COMMIT = { files: each({ id: 'string', x: 'boolean' }), parents: ['string'], who: 'string', at: 'number', msg: 'string' };
const REPO = { head: 'string', cloned: 'boolean', refs: each('string'), index: each({ id: 'string', x: 'boolean' }), unmerged: each([nullable({ id: 'string', x: 'boolean' })]), objects: each((one) => typeof one === 'string' || fits(COMMIT, one)), log: [{ id: 'string', what: 'string' }], doing: nullable({ kind: 'string', id: 'string', msg: 'string' }) };
/** Je repozitář z uložené hry celý? Každé číslo, na které se odkazuje, v něm musí být a znamenat to, co má. */
export function isRepo(repo) {
  if (!fits(REPO, repo)) return false;
  const text = (entry) => typeof get(repo.objects, entry.id) === 'string';
  const commit = (id) => Boolean(commitAt(repo, id));
  return Object.values(repo.objects).every((one) => typeof one === 'string' || (Object.values(one.files).every(text) && one.parents.every(commit)))
    && Object.values(repo.refs).every(commit) && Object.values(repo.index).every(text) && Object.values(repo.unmerged).every((three) => three.length === 3 && three.every((entry) => !entry || text(entry)))
    && repo.log.every(({ id }) => commit(id)) && (!repo.doing || commit(repo.doing.id));
}
