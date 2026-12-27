// Regulární výrazy tak, jak je čte grep a sed. RegExp z JavaScriptu bere první možnost, ne nejdelší, a jinak čte závorky i písmena s háčky.
// Vzor se rozloží na strom a walk() v něm sleduje všechna místa, kam se dá dojít, najednou. Co simulátor neumí, odmítne PatternError.
import { CLASSES } from './fs.js';

export class PatternError extends Error {}

const word = (char) => char !== undefined && (char === '_' || CLASSES.alnum.test(char));
const ANCHORS = {
  '^': (line, i) => i === 0,
  $: (line, i) => i === line.length,
  '<': (line, i) => !word(line[i - 1]) && word(line[i]),
  '>': (line, i) => word(line[i - 1]) && !word(line[i]),
  b: (line, i) => word(line[i - 1]) !== word(line[i]),
  B: (line, i) => word(line[i - 1]) === word(line[i]),
};
const SETS = { w: word, W: (char) => !word(char), s: (char) => CLASSES.space.test(char), S: (char) => !CLASSES.space.test(char) };
const MOST = 255; // víc opakování v { } by se jen dlouho počítalo
const PATIENCE = 1e8; // kolik kroků smí stát jeden příkaz, je to pár vteřin
let work = 0;

/** Rozloží vzor. Bez `extended` jsou + ? | ( ) { } obyčejné znaky a zvláštní až s lomítkem. `tabs` zapne \n a \t, které umí jen sed. */
function parse(text, { extended, fold, tabs }) {
  const chars = [...text];
  let i = 0;
  let groups = 0;
  let closed = []; // skupiny, na které se odsud dá odkázat: jen hotové a ze stejné možnosti
  let refers = false;
  const bad = (why) => { throw new PatternError(why); };
  const special = (char) => (extended ? chars[i] === char : chars[i] === '\\' && chars[i + 1] === char);
  const eat = (char) => {
    if (!special(char)) return false;
    i += extended ? 1 : 2;
    return true;
  };
  const cases = (char) => (fold ? [char, char.toLowerCase(), char.toUpperCase()] : [char]);
  const one = (test) => ({ one: (char) => cases(char).some(test) });
  const literal = (wanted) => one((char) => char === wanted);

  const bracket = () => {
    i += 1;
    const not = chars[i] === '^';
    if (not) i += 1;
    const tests = [];
    const start = i;
    const take = () => {
      const [char, next = ''] = chars.slice(i, i + 2);
      if (char === undefined) bad('chybí ]');
      if (char === '[' && '.=:'.includes(next) && next) bad(`[${next} v hranatých závorkách nezná`);
      if (char === '\\' && next === '\\') i += 1; // dvě lomítka jsou v množině totéž co jedno
      const escape = char === '\\' && /[a-z]/i.test(next);
      if (escape && !(tabs && 'nt'.includes(next))) bad(`\\${next} v hranatých závorkách nezná, piš třeba [0-9] nebo [[:digit:]]`);
      i += escape ? 2 : 1;
      return escape ? { n: '\n', t: '\t' }[next] : char;
    };
    const range = () => chars[i] === '-' && chars[i + 1] !== ']';
    while (chars[i] !== ']' || i === start) {
      const [named, name] = /^\[:(\w+):\]/.exec(chars.slice(i, i + 12).join('')) ?? [];
      if (named) {
        if (!Object.hasOwn(CLASSES, name)) bad(`množinu ${named} nezná`);
        tests.push((char) => CLASSES[name].test(char));
        i += named.length;
        if (range()) bad('rozsah nemůže začínat množinou');
        continue;
      }
      if (i > start && range()) bad('pomlčka patří na začátek nebo na konec hranatých závorek');
      const low = take();
      let high = low;
      if (range()) {
        i += 1;
        high = take();
      }
      const [from, to] = [low, high].map((char) => char.codePointAt(0));
      if (from !== to && to > 127) bad(`rozsah ${low}-${high} jde jen bez háčků a čárek, na písmena je [[:alpha:]]`);
      if (from > to) bad(`rozsah ${low}-${high} je pozpátku`);
      tests.push((char) => char.codePointAt(0) >= from && char.codePointAt(0) <= to);
    }
    if (/^([:.=]).*\1$/.test(chars.slice(start, i).join(''))) bad('množina se píše dvojitě, třeba [[:space:]]');
    i += 1;
    const inside = (char) => cases(char).some((same) => tests.some((test) => test(same)));
    return { one: (char) => inside(char) !== not };
  };

  /** Opakování za znakem, nebo null. */
  const repeat = () => {
    if (chars[i] === '*') {
      i += 1;
      return { min: 0, max: Infinity };
    }
    if (eat('+')) return { min: 1, max: Infinity };
    if (eat('?')) return { min: 0, max: 1 };
    if (!eat('{')) return null;
    let body = '';
    while (i < chars.length && !special('}')) body += chars[(i += 1) - 1];
    const [, min, comma, max] = /^(\d*)(,?)(\d*)$/.exec(body) ?? bad(`opakování {${body}} nezná`);
    if (!eat('}') || !(min || max)) bad(`opakování {${body}} nezná`);
    const size = { min: Number(min), max: comma ? Number(max || Infinity) : Number(min) };
    if (size.min > size.max || size.min > MOST || (size.max > MOST && size.max < Infinity)) bad(`opakování {${body}} nezná, umí nejvýš ${MOST}`);
    return size;
  };

  const escaped = () => {
    const char = chars[i + 1] ?? bad('zpětné lomítko na konci');
    i += 2;
    if (/\d/.test(char)) {
      if (!closed.includes(Number(char))) bad(`skupina \\${char} tady ještě není`);
      refers = true;
      return { back: Number(char), same: (a, b) => cases(a).some((one) => cases(b).includes(one)) };
    }
    if (Object.hasOwn(SETS, char)) return one(SETS[char]);
    if ('<>bB'.includes(char)) return { at: ANCHORS[char] };
    if (tabs && 'nt'.includes(char)) return literal({ n: '\n', t: '\t' }[char]);
    if (/[\p{L}`']/u.test(char) || (!extended && '+?|(){}'.includes(char))) bad(`\\${char} na tomhle místě nezná`);
    return literal(char);
  };

  const branch = () => {
    const all = [];
    let before = 'start'; // co je těsně před: začátek větve, '^' v ní, kotva, znak, který jde opakovat, nebo hotové opakování
    while (i < chars.length && !special('|') && !special(')')) {
      const char = chars[i];
      const star = char === '*' && !extended && ['start', 'caret'].includes(before); // bez -E je to tady obyčejná hvězdička
      const times = star ? null : repeat();
      if (times) {
        if (before !== 'item') bad(`před ${chars[i - 1]} není znak, který by šlo opakovat`);
        all.push({ times: all.pop(), ...times });
        before = 'times';
        continue;
      }
      const last = i + 1 === chars.length || /^\\[|)]/.test(chars.slice(i + 1, i + 3).join(''));
      if (eat('(')) {
        const group = (groups += 1);
        if (group > MOST) bad(`umí nejvýš ${MOST} závorek`);
        const inside = branches();
        if (!eat(')')) bad('chybí konec závorky');
        closed.push(group);
        all.push({ group, inside });
      } else if (char === '\\') all.push(escaped());
      else if (char === '[') all.push(bracket());
      else {
        i += 1;
        if (char === '.') all.push({ one: () => true });
        else if ((char === '^' && (extended || before === 'start')) || (char === '$' && (extended || last))) all.push({ at: ANCHORS[char] });
        else all.push(literal(char));
      }
      before = !all.at(-1).at ? 'item' : char === '^' ? 'caret' : 'anchor';
    }
    return { all };
  };
  const branches = () => {
    const outside = closed;
    const any = [];
    const made = [];
    do {
      closed = [...outside];
      any.push(branch());
      made.push(...closed);
    } while (eat('|'));
    closed = [...new Set(made)];
    return { any };
  };

  const tree = branches();
  if (i < chars.length) bad('závorka navíc');
  return { tree, groups, refers };
}

/** Připraví vzor k hledání. Každý řádek vzoru je samostatná možnost, `plain` bere všechno doslova. */
export function compile(text, { extended = false, fold = false, tabs = false, plain = false } = {}) {
  const exactly = (line) => (plain ? line.replace(/[.*[\]\\^$]/g, '\\$&') : line);
  work = 0;
  const made = text.split('\n').map((line) => parse(exactly(line), { extended: extended && !plain, fold, tabs }));
  return { tree: { any: made.map(({ tree }) => tree) }, groups: made[0].groups, refers: made.some(({ refers }) => refers) };
}

// Stav hledání je pořadí znaku na řádku. Jen vzory s \1 si k němu pamatují i skupiny: { i, groups: { číslo: [od, do] } }.
const at = (state) => (typeof state === 'number' ? state : state.i);
const moved = (state, i) => (typeof state === 'number' ? i : { ...state, i });
const key = (state) => (typeof state === 'number' ? state : `${state.i} ${Object.entries(state.groups)}`);
const unique = (states) => [...new Map(states.map((state) => [key(state), state])).values()];

/** Kam se ze stavů `from` dá dojít přes část vzoru. Každý stav je ve výsledku jednou, takže se nic nezkouší dvakrát. */
function walk(node, line, from) {
  work += from.length * (typeof from[0] === 'number' ? 1 : 100); // stav se skupinami je mnohem dražší
  if (work > PATIENCE) throw new PatternError('na tak dlouhém textu by počítal moc dlouho, zjednoduš ho');
  if (node.one) return from.filter((state) => at(state) < line.length && node.one(line[at(state)])).map((state) => moved(state, at(state) + 1));
  if (node.at) return from.filter((state) => node.at(line, at(state)));
  if (node.all) return node.all.reduce((now, part) => (now.length ? walk(part, line, now) : now), from);
  if (node.any) return node.any.length === 1 ? walk(node.any[0], line, from) : unique(node.any.flatMap((part) => walk(part, line, from)));
  if (node.back) {
    return from.flatMap((state) => {
      if (!state.groups[node.back]) return [];
      const wanted = line.slice(...state.groups[node.back]);
      const end = state.i + wanted.length;
      return end <= line.length && wanted.every((char, k) => node.same(char, line[state.i + k])) ? [moved(state, end)] : [];
    });
  }
  if (node.close) return from.map((state) => (typeof state === 'number' ? state : { i: state.i, groups: { ...state.groups, [node.close]: [node.start, state.i] } }));
  if (node.group) {
    if (typeof from[0] === 'number') return walk(node.inside, line, from);
    return from.flatMap((state) => walk(node.inside, line, [state]).map((end) => ({ i: end.i, groups: { ...end.groups, [node.group]: [state.i, end.i] } })));
  }
  let now = from;
  for (let n = 0; n < node.min && now.length; n += 1) now = walk(node.times, line, now);
  const seen = new Map(now.map((state) => [key(state), state]));
  for (let n = node.min; n < node.max && now.length; n += 1) {
    now = walk(node.times, line, now).filter((state) => !seen.has(key(state)));
    for (const state of now) seen.set(key(state), state);
  }
  return [...seen.values()];
}

/**
 * Kde v nalezeném kusu leží skupiny: { číslo: [od, do] }. Jde vzorem zleva a v každém místě bere první možnost, se kterou se dá dojít
 * až na konec, a opakuje, dokud to jde. Skupina z opakování si nechá poslední místo.
 */
function spans(tree, line, from, to, refers) {
  const found = {};
  let now = from;
  let todo = [tree];
  const reaches = (list) => walk({ all: list }, line, [refers ? { i: now, groups: { ...found } } : now]).some((state) => at(state) === to);
  while (todo.length) {
    const [node, ...rest] = todo;
    todo = rest;
    if (node.close) found[node.close] = [node.start, now];
    else if (node.group) todo = [node.inside, { close: node.group, start: now }, ...rest];
    else if (node.all) todo = [...node.all, ...rest];
    else if (node.any) todo = [node.any.length === 1 ? node.any[0] : node.any.find((part) => reaches([part, ...rest])), ...rest];
    else if (node.times) {
      const again = [node.times, { ...node, min: Math.max(0, node.min - 1), max: node.max - 1 }, ...rest];
      const start = now;
      const further = [node.times, { at: (_, i) => i > start }, ...again.slice(1)]; // prázdné kolo by se opakovalo donekonečna
      if (node.max > 0 && reaches(further)) todo = again;
      else if (node.min > 0) todo = again;
    } else [now] = walk(node, line, [refers ? { i: now, groups: { ...found } } : now]).map(at);
  }
  return found;
}

/** Je vzor někde na řádku? */
export const matches = (pattern, text) => {
  if (pattern.refers) return !shots(pattern, text).next().done;
  const line = [...text];
  return walk(pattern.tree, line, Array.from({ length: line.length + 1 }, (_, i) => i)).length > 0;
};

/**
 * Všechny shody na řádku zleva, na každém místě ta nejdelší a hned za shodou žádná prázdná:
 * { before: text od minulé shody, text, after(): zbytek řádku, group(číslo) }.
 * `whole` bere jen celá slova ('w') nebo celý řádek ('x').
 */
export function* shots(pattern, text, whole = '') {
  const line = [...text];
  if (!pattern.refers && !matches(pattern, text)) return;
  const fits = { w: (from, to) => !word(line[from - 1]) && !word(line[to]), x: (from, to) => from === 0 && to === line.length }[whole] ?? (() => true);
  const piece = (from, to) => line.slice(from, to).join('');
  let end = -1;
  for (let from = 0; from <= line.length; from += 1) {
    const ends = walk(pattern.tree, line, [pattern.refers ? { i: from, groups: {} } : from]).filter((state) => fits(from, at(state)));
    const to = ends.reduce((most, state) => Math.max(most, at(state)), -1);
    if (to < 0 || (to === from && from === end)) continue;
    let found = null;
    const group = (number) => {
      found ??= { 0: [from, to], ...spans(pattern.tree, line, from, to, pattern.refers) };
      return piece(...(found[number] ?? [0, 0]));
    };
    yield { before: piece(Math.max(end, 0), from), text: piece(from, to), after: () => piece(to), group };
    end = to;
    if (to > from) from = to - 1;
  }
}
