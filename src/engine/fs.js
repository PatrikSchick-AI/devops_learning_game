// Falešný souborový systém: obyčejný objekt { "/cesta": uzel }, aby šel celý uložit jako JSON.
// Uzel: t = "d" složka nebo "f" soubor, o = vlastník, m = práva, c = obsah, size = předstíraná velikost v bajtech.
// log = tenhle soubor píše hra; hodnota je její poslední slovo, tedy řádek, kterým naposledy skončila, nebo "".
// g = skupina, když není stejná jako hlavní skupina vlastníka. Skupiny znají jen stroje, které mají /etc/group.
import { copyMask, shares, umask } from './accounts.js';

export class FsError extends Error {}

/** Nejdelší text souboru i proměnné. Hra se ukládá do prohlížeče a ten má místa málo. */
export const TEXT_LIMIT = 65536;

export const dir = (owner = 'root', mode = 0o755) => ({ t: 'd', o: owner, m: mode });
export const file = (content = '', owner = 'root', mode = 0o644, extra = {}) => ({
  t: 'f', o: owner, m: mode, c: content, ...extra,
});

/**
 * Celá cesta bez `.` a `..`. Když je známý disk a uživatel (`on`), smí `..` vést jen ze složky, do které uživatel
 * smí. Z jiné v cestě zůstane, takže na ní nic neleží: `rm chybi/../plan` nesmí smazat `plan`.
 */
export function resolve(cwd, path, home = '/', on = null) {
  const [from, rest] = path === '~' || path.startsWith('~/') ? [home, path.slice(1)] : [path.startsWith('/') ? '/' : cwd, path];
  const out = from.split('/').filter(Boolean);
  let start = out.length; // složka, ze které se vychází, už být nemusí: `cd ..` z ní musí vést pryč
  const closed = () => {
    const node = on.fs[`/${out.join('/')}`];
    return node?.t !== 'd' || !can(node, on.user, 1, on.fs);
  };
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue;
    if (part !== '..' || (on && out.length > start && closed())) out.push(part);
    else out.pop();
    start = Math.min(start, out.length);
  }
  return `/${out.join('/')}`;
}

/** Pojmenované množiny znaků `[:alpha:]` přesně jako v Linuxu: s českými písmeny a s mezerami Unicode, ale bez pevných mezer (a0, 2007, 202f). */
export const CLASSES = {
  alpha: /[[\p{Alphabetic}\p{Nd}]--[0-9]]/v, digit: /[0-9]/, alnum: /[\p{Alphabetic}\p{Nd}]/u,
  upper: /[\p{Uppercase}\p{Changes_When_Lowercased}]/u, lower: /[[\p{Lowercase}\p{Changes_When_Uppercased}]--[[\u1f80-\u1fff]&&\p{Lt}]]/v,
  space: /[[\t-\r\p{Z}]--[\xa0\u2007\u202f]]/v, blank: /[[\t\p{Zs}]--[\xa0\u2007\u202f]]/v,
  punct: /[[^\p{Cc}\p{Cs}\p{Cn}\p{Z}\p{Alphabetic}\p{Nd}][\xa0\u2007\u202f]]/v, xdigit: /[\da-f]/i, cntrl: /[\p{Cc}\p{Zl}\p{Zp}]/u,
  graph: /[[^\p{Cc}\p{Cs}\p{Cn}\p{Z}][\xa0\u2007\u202f]]/v, print: /[^\p{Cc}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u,
};

/** Množina `[a-z]` ze vzoru od `at`, nebo null, když závorka nikde nekončí. Znak za zpětným lomítkem nic zvláštního neznamená. */
function charSet(pattern, at) { // pattern je pole znaků
  let i = at + 1;
  const not = pattern[i] === '!' || pattern[i] === '^';
  if (not) i += 1;
  const take = () => {
    if (pattern[i] === '\\') i += 1;
    i += 1;
    return pattern[i - 1];
  };
  const tests = [];
  for (let first = true; first || pattern[i] !== ']'; first = false) {
    const [whole, name] = /^\[:(\w+):\]/.exec(pattern.slice(i, i + 12).join('')) ?? [];
    if (whole) {
      i += whole.length;
      tests.push((char) => Object.hasOwn(CLASSES, name) && CLASSES[name].test(char));
      continue;
    }
    const from = take();
    let to = from;
    if (pattern[i] === '-' && pattern[i + 1] !== ']') {
      i += 1;
      to = take();
    }
    if (from === undefined || to === undefined) return null;
    tests.push((char) => char >= from && char <= to);
  }
  return { fits: (char) => tests.some((test) => test(char)) !== not, length: i + 1 - at };
}

/** Vzor rozložený na znaky, kterým musí text odpovídat. Hvězdička je `null`, zpětné lomítko bere další znak doslova. */
function wildcards(text) {
  const pattern = [...text];
  const made = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    const set = char === '[' ? charSet(pattern, i) : null;
    if (char === '*') made.push(null);
    else if (char === '?') made.push(() => true);
    else if (set) {
      made.push(set.fits);
      i += set.length - 1;
    } else {
      if (char === '\\' && i + 1 < pattern.length) i += 1;
      const wanted = pattern[i];
      made.push((real) => real === wanted);
    }
  }
  return made;
}

/**
 * Sedí text na vzor s hvězdičkami, otazníky a [množinami]? Regulární výraz by se u vzoru s mnoha hvězdičkami zasekl,
 * tohle se vrací vždycky jen k poslední z nich.
 */
export function matches(pattern, name) {
  const wanted = wildcards(pattern);
  const text = [...name]; // po celých znacích, i emoji je jeden
  let [p, t, star, mark] = [0, 0, -1, 0];
  while (t < text.length) {
    if (wanted[p] === null) {
      star = p;
      p += 1;
      mark = t;
    } else if (wanted[p]?.(text[t])) {
      p += 1;
      t += 1;
    } else if (star >= 0) {
      p = star + 1;
      mark += 1;
      t = mark;
    } else return false;
  }
  while (wanted[p] === null) p += 1;
  return p === wanted.length;
}

export const base = (path) => path.slice(path.lastIndexOf('/') + 1);
export const parent = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
const prefix = (path) => (path === '/' ? '/' : `${path}/`);

export function children(fs, path) {
  const start = prefix(path);
  return Object.keys(fs)
    .filter((key) => key !== '/' && key.startsWith(start) && !key.slice(start.length).includes('/'))
    .map((key) => key.slice(start.length))
    .sort((a, b) => a.localeCompare(b, 'en'));
}

export const subtree = (fs, path) =>
  Object.keys(fs).filter((key) => key === path || key.startsWith(prefix(path)));

/** Smí uživatel uzel číst (4), měnit (2), spustit nebo do něj vstoupit (1)? Rozhoduje první trojice, která na něj sedí. Skupiny jsou na disku `fs`. */
export function can(node, user, bit, fs = null) {
  if (user === 'root') return true;
  return Boolean((node.m >> (node.o === user ? 6 : shares(fs, user, node) ? 3 : 0)) & bit);
}

export const sizeOf = (node) =>
  node.t === 'd' ? 4096 : node.size ?? new TextEncoder().encode(node.c).length;

/** Zahodí všechno, co se do něj zapíše, a čte se jako prázdný. Na disku nic neleží, takže ho nejde ani přepsat. */
const NOWHERE = '/dev/null';

/** Uzel na cestě. K souboru se uživatel dostane, jen když smí projít každou nadřazenou složkou. */
export function at(fs, path, user) {
  if (path === NOWHERE) return file('', 'root', 0o666);
  for (let up = path; up !== '/';) {
    up = parent(up);
    if (fs[up]?.t === 'd' && !can(fs[up], user, 1, fs)) throw new FsError('Permission denied');
  }
  return fs[path];
}

const SLASH = /\/\.?$/;
/** Uzel na cestě `text` tak, jak ji hráč napsal. Koncové lomítko smí mít jen složka: `rm soubor/` se souboru nesmí dotknout. */
export function named(fs, path, text, user) {
  if (text === '') throw new FsError('No such file or directory');
  const node = at(fs, path, user);
  if (node && node.t !== 'd' && SLASH.test(text)) throw new FsError('Not a directory');
  return node;
}
/** Totéž pro cestu, na kterou se bude zapisovat. `novy/` je složka, i když ještě neexistuje. */
export function writable(fs, path, text, user) {
  if (!named(fs, path, text, user) && SLASH.test(text)) throw new FsError('Is a directory');
  return path;
}

/** Složka i s podsložkami. Kam uživatel nesmí nahlédnout, to v `found` chybí a složka je v `denied`. */
export function walk(fs, path, user) {
  const all = subtree(fs, path);
  const closed = all.filter((key) => fs[key].t === 'd' && !(can(fs[key], user, 4, fs) && can(fs[key], user, 1, fs)));
  const inside = (key) => closed.some((up) => key !== up && key.startsWith(prefix(up)));
  return { found: all.filter((key) => !inside(key)), denied: closed.filter((key) => !inside(key)) };
}

function writableParent(fs, path, user) {
  at(fs, path, user);
  const up = fs[parent(path)];
  if (up?.t !== 'd') throw new FsError(up ? 'Not a directory' : 'No such file or directory');
  if (!can(up, user, 2, fs)) throw new FsError('Permission denied');
}

export function read(fs, path, user) {
  const node = at(fs, path, user);
  if (!node) throw new FsError('No such file or directory');
  if (node.t === 'd') throw new FsError('Is a directory');
  if (!can(node, user, 4, fs)) throw new FsError('Permission denied');
  return node.c;
}

/** Text souboru, nebo undefined, když tam soubor není. Místo souboru může ležet i složka stejného jména. */
export const textAt = (fs, path) => (fs[path]?.t === 'f' ? fs[path].c : undefined);

/** Dostane se uživatel k cestě přes všechny složky nad ní? */
export function reachable(fs, path, user) {
  try {
    at(fs, path, user);
    return true;
  } catch (error) {
    if (!(error instanceof FsError)) throw error;
    return false;
  }
}

/** Smí uživatel soubor přečíst? Rozhodují i práva všech složek nad ním. */
export function readable(fs, path, user) {
  try {
    read(fs, path, user);
    return true;
  } catch (error) {
    if (!(error instanceof FsError)) throw error;
    return false;
  }
}

/** Zápis hráče. Značka `mine` pozná jeho soubory pro inventář. */
export function write(fs, path, content, user, { append = false, mode = 0o666 & ~umask(fs, user) } = {}) {
  const node = at(fs, path, user);
  if (path === NOWHERE) return node;
  if (node?.t === 'd') throw new FsError('Is a directory');
  if (content.length + (append && node ? node.c.length : 0) > TEXT_LIMIT) throw new FsError('File too large');
  if (!node) {
    writableParent(fs, path, user);
    fs[path] = file(content, user, mode, { mine: true });
    return fs[path];
  }
  if (!can(node, user, 2, fs)) throw new FsError('Permission denied');
  if (!append && node.c !== content) delete node.bin; // z přepsaného programu je obyčejný text
  node.mine = true;
  node.c = append ? node.c + content : content;
  changed(node);
  // Soubor s předstíranou velikostí (log): přepsání ho vyprázdní, přidání řádku na ní nic nezmění.
  if (!append && node.size !== undefined) node.size = content.length;
  return node;
}

export function mkdir(fs, path, user, parents = false) {
  if (fs[path]) {
    if (parents && fs[path].t === 'd') return;
    throw new FsError('File exists');
  }
  if (parents && !fs[parent(path)]) mkdir(fs, parent(path), user, true);
  writableParent(fs, path, user);
  fs[path] = dir(user, 0o777 & ~umask(fs, user));
}

/** `mkdir -p` pro cestu, ve které mohlo zůstat `..`: založí i složku, ze které se cesta hned zase vrací. Vrací skutečnou cestu. */
export function mkdirs(fs, path, user) {
  const on = { fs, user };
  for (const { index } of path.matchAll(/\/\.\.(?=\/|$)/g)) mkdir(fs, resolve('/', path.slice(0, index), '/', on), user, true);
  const full = resolve('/', path, '/', on);
  mkdir(fs, full, user, true);
  return full;
}

/** Čas změny zná jen kurz Linux. Kdo soubor nebo složku změní, ten ho smaže a téma doplní nový. */
const changed = (node) => { if (node.at) node.at = null; };

/** Ve složce jako /tmp smí každý zakládat, ale mazat a přesouvat jen svoje. */
function sticky(fs, path, user) {
  const up = fs[parent(path)];
  if (up.m & 0o1000 && fs[path] && ![up.o, fs[path].o, 'root'].includes(user)) throw new FsError('Operation not permitted');
}

export function remove(fs, path, user) {
  if (!fs[path]) throw new FsError('No such file or directory');
  if (path === '/') throw new FsError('Permission denied');
  writableParent(fs, path, user);
  sticky(fs, path, user);
  const keys = subtree(fs, path);
  // Obsah složky smí smazat jen ten, kdo do ní smí psát, i když je složka sama v jeho domovské.
  const locked = keys.some((key) => fs[key].t === 'd' && !(can(fs[key], user, 2, fs) && can(fs[key], user, 1, fs)) && children(fs, key).length);
  if (locked) throw new FsError('Permission denied');
  for (const key of keys) delete fs[key];
  changed(fs[parent(path)]);
}

/** Přenese vlastníka i skupinu. */
function own(made, { o, g }) {
  made.o = o;
  if (g === undefined) delete made.g;
  else made.g = g;
}

/**
 * Kopie jednoho souboru. Nový dostane práva předlohy, přepsanému zůstanou jeho vlastní.
 * `keep` je cp -p a cp -a: práva předlohy platí vždycky a pod rootem i vlastník.
 */
export function copyFile(node, targetFs, target, user, keep = false) {
  const fresh = !targetFs[target];
  const made = write(targetFs, target, node.c, user);
  if (fresh || keep) made.m = keep ? node.m : node.m & ~copyMask(targetFs, user);
  if (keep && user === 'root') own(made, node);
  if (keep && node.at) made.at = node.at;
  if (node.bin) made.bin = node.bin;
}

/** Zkopíruje i složku. Co v ní uživatel nesmí číst, vynechá jako skutečné `cp -r` a vrátí to v seznamu. */
export function copy(fs, from, to, user, keep = false) {
  const [folders, skipped] = [[], []];
  if (from === NOWHERE) write(fs, to, '', user);
  else for (const key of subtree(fs, from)) {
    if (skipped.some((path) => key.startsWith(prefix(path)))) continue;
    const node = fs[key];
    const target = to + key.slice(from.length);
    const closed = !can(node, user, 4, fs) || (node.t === 'd' && !can(node, user, 1, fs));
    if (closed && key !== from) skipped.push(key); // ze zavřené složky vznikne aspoň prázdná
    if (node.t === 'f') {
      if (skipped.includes(key)) continue;
      read(fs, key, user);
      copyFile(node, fs, target, user, keep);
      continue;
    }
    if (closed && key === from) throw new FsError('Permission denied');
    if (!fs[target]) {
      mkdir(fs, target, user);
      folders.push([node, target]);
    } else if (fs[target].t !== 'd') throw new FsError('cannot overwrite non-directory with directory');
  }
  // Práva složek až nakonec, do zavřené by se nedalo nic zkopírovat.
  for (const [node, target] of folders) {
    fs[target].m = keep ? node.m : node.m & ~copyMask(fs, user);
    if (keep && user === 'root') own(fs[target], node);
    if (keep && node.at) fs[target].at = node.at;
  }
  return skipped;
}

/** Volné jméno hned vedle, aby se nic nepřepsalo. `ends` jsou koncovky, které musí být volné zároveň, třeba u páru klíčů. */
export function spare(fs, path, ends = ['']) {
  let aside = `${path}_stary`;
  for (let n = 2; ends.some((end) => fs[aside + end]); n += 1) aside = `${path}_stary${n}`;
  return aside;
}

export function move(fs, from, to, user) {
  if (!fs[from]) throw new FsError('No such file or directory');
  if (to === from || to.startsWith(prefix(from))) throw new FsError('Invalid argument');
  writableParent(fs, from, user);
  writableParent(fs, to, user);
  for (const path of [from, to]) sticky(fs, path, user);
  if (fs[to]?.t === 'd') throw new FsError('Is a directory');
  if (fs[to] && fs[from].t === 'd') throw new FsError('cannot overwrite non-directory with directory');
  for (const key of subtree(fs, from)) {
    fs[to + key.slice(from.length)] = fs[key];
    delete fs[key];
  }
  for (const path of [from, to]) changed(fs[parent(path)]);
}

export function modeText(node) {
  const bits = [6, 3, 0].map((shift) => {
    const value = (node.m >> shift) & 7;
    return (value & 4 ? 'r' : '-') + (value & 2 ? 'w' : '-') + (value & 1 ? 'x' : '-');
  });
  const text = (node.t === 'd' ? 'd' : '-') + bits.join('');
  return node.m & 0o1000 ? text.slice(0, -1) + (node.m & 1 ? 't' : 'T') : text;
}

/** Složky, bez kterých by se simulovaný stroj rozpadl. Mazat ani přesouvat je nejde ani se sudo. */
export const essential = (path) => path === '/' || parent(path) === '/' || parent(path) === '/home';

/** Práva po `chmod výraz`, nebo null, když výraz nedává smysl. Velké X spouštění přidá jen složce a tomu, co už spustit jde. */
export function chmodMode(mode, text, folder = false, mask = 0o022) {
  if (/^[0-7]{3,4}$/.test(text)) return parseInt(text.slice(-3), 8);
  let result = mode;
  for (const clause of text.split(',')) {
    const match = /^([ugoa]*)([+=-])([rwxX]*)$/.exec(clause);
    if (!match) return null;
    const who = !match[1] || match[1].includes('a') ? 'ugo' : match[1];
    let bits = 0;
    if (match[3].includes('r')) bits |= 4;
    if (match[3].includes('w')) bits |= 2;
    if (match[3].includes('x') || (match[3].includes('X') && (folder || mode & 0o111))) bits |= 1;
    for (const [letter, shift] of [['u', 6], ['g', 3], ['o', 0]]) {
      if (!who.includes(letter)) continue;
      const part = (match[1] ? bits : bits & ~(mask >> shift)) << shift; // `+w` bez písmene dá zápis jen tomu, komu ho nebere umask
      if (match[2] === '+') result |= part;
      else if (match[2] === '-') result &= ~part;
      else result = (result & ~(7 << shift)) | part;
    }
  }
  return result;
}

export function human(bytes) {
  const units = ['', 'K', 'M', 'G', 'T'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? String(value) : `${value < 10 ? value.toFixed(1) : Math.round(value)}${units[unit]}`;
}
