// Falešný souborový systém: obyčejný objekt { "/cesta": uzel }, aby šel celý uložit jako JSON.
// Uzel: t = "d" složka nebo "f" soubor, o = vlastník, m = práva, c = obsah, size = předstíraná velikost v bajtech.

export class FsError extends Error {}

/** Nejdelší text souboru i proměnné. Hra se ukládá do prohlížeče a ten má místa málo. */
export const TEXT_LIMIT = 65536;

export const dir = (owner = 'root', mode = 0o755) => ({ t: 'd', o: owner, m: mode });
export const file = (content = '', owner = 'root', mode = 0o644, extra = {}) => ({
  t: 'f', o: owner, m: mode, c: content, ...extra,
});

export function resolve(cwd, path, home = '/') {
  let full = path;
  if (path === '~' || path.startsWith('~/')) full = home + path.slice(1);
  else if (!path.startsWith('/')) full = `${cwd}/${path}`;
  const out = [];
  for (const part of full.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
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

export function can(node, user, bit) {
  if (user === 'root') return true;
  return Boolean((node.o === user ? node.m >> 6 : node.m) & bit);
}

export const sizeOf = (node) =>
  node.t === 'd' ? 4096 : node.size ?? new TextEncoder().encode(node.c).length;

function writableParent(fs, path, user) {
  const up = fs[parent(path)];
  if (!up || up.t !== 'd') throw new FsError('No such file or directory');
  if (!can(up, user, 2)) throw new FsError('Permission denied');
}

export function read(fs, path, user) {
  const node = fs[path];
  if (!node) throw new FsError('No such file or directory');
  if (node.t === 'd') throw new FsError('Is a directory');
  if (!can(node, user, 4)) throw new FsError('Permission denied');
  return node.c;
}

export function write(fs, path, content, user, { append = false, mode = 0o644 } = {}) {
  const node = fs[path];
  if (node?.t === 'd') throw new FsError('Is a directory');
  if (content.length + (append && node ? node.c.length : 0) > TEXT_LIMIT) throw new FsError('File too large');
  if (!node) {
    writableParent(fs, path, user);
    fs[path] = file(content, user, mode);
    return fs[path];
  }
  if (!can(node, user, 2)) throw new FsError('Permission denied');
  node.c = append ? node.c + content : content;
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
  fs[path] = dir(user);
}

export function remove(fs, path, user) {
  if (!fs[path]) throw new FsError('No such file or directory');
  if (path === '/') throw new FsError('Permission denied');
  writableParent(fs, path, user);
  for (const key of subtree(fs, path)) delete fs[key];
}

export function copy(fs, from, to, user, targetFs = fs) {
  for (const key of subtree(fs, from)) {
    const node = fs[key];
    const target = to + key.slice(from.length);
    if (node.t === 'd') {
      if (!targetFs[target]) mkdir(targetFs, target, user);
    } else {
      const made = write(targetFs, target, read(fs, key, user), user);
      made.m = node.m;
      if (node.bin) made.bin = node.bin;
    }
  }
}

export function move(fs, from, to, user) {
  if (!fs[from]) throw new FsError('No such file or directory');
  if (to === from || to.startsWith(prefix(from))) throw new FsError('Invalid argument');
  writableParent(fs, from, user);
  writableParent(fs, to, user);
  if (fs[to]?.t === 'd') throw new FsError('Is a directory');
  for (const key of subtree(fs, from)) {
    fs[to + key.slice(from.length)] = fs[key];
    delete fs[key];
  }
}

export function modeText(node) {
  const bits = [6, 3, 0].map((shift) => {
    const value = (node.m >> shift) & 7;
    return (value & 4 ? 'r' : '-') + (value & 2 ? 'w' : '-') + (value & 1 ? 'x' : '-');
  });
  return (node.t === 'd' ? 'd' : '-') + bits.join('');
}

/** Práva po `chmod výraz`, nebo null, když výraz nedává smysl. */
export function chmodMode(mode, text) {
  if (/^[0-7]{3,4}$/.test(text)) return parseInt(text.slice(-3), 8);
  let result = mode;
  for (const clause of text.split(',')) {
    const match = /^([ugoa]*)([+=-])([rwxX]*)$/.exec(clause);
    if (!match) return null;
    const who = !match[1] || match[1].includes('a') ? 'ugo' : match[1];
    let bits = 0;
    if (match[3].includes('r')) bits |= 4;
    if (match[3].includes('w')) bits |= 2;
    if (/x/i.test(match[3])) bits |= 1;
    for (const [letter, shift] of [['u', 6], ['g', 3], ['o', 0]]) {
      if (!who.includes(letter)) continue;
      if (match[2] === '+') result |= bits << shift;
      else if (match[2] === '-') result &= ~(bits << shift);
      else result = (result & ~(7 << shift)) | (bits << shift);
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
