// Parser podmnožiny Bashe: slova s uvozovkami, roury, &&, ||, ;, &, přesměrování, for a if.
// Co simulátor neumí, to odmítne nahlas, aby se hráč nenaučil něco, co ve hře jen vypadá, že funguje.

export class ParseError extends Error {}

const OPERATORS = ['2>&1', '1>&2', '>&2', '>&1', '&>>', '2>>', '1>>', '&&', '||', '&>', '>>', '<<', '2>', '1>', ';;', ';', '|', '&', '>', '<', '(', ')', '\n'];
/** Přesměrování, za kterými je soubor, a ta, která jen spojí jeden výstup s druhým. */
const TO_FILE = ['>', '>>', '1>', '1>>', '2>', '2>>', '&>', '&>>', '<'];
const TO_OUTPUT = ['2>&1', '1>&2', '>&2', '>&1'];
const UNSUPPORTED = new Set(['while', 'until', 'case', 'select', 'function', '{', '[[', '((']);

/** Slovo tak, jak se musí napsat, aby ho shell přečetl zpátky beze změny. */
export const quoted = (word) => (/^[\p{L}\p{N}_.\/~-]+$/u.test(word) ? word : word.includes("'") ? `"${word.replace(/["$`\\]/g, '\\$&')}"` : `'${word}'`);

function matchingParen(text, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === '\\' && quote === '"') i += 1;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (!depth) return i;
    }
  }
  throw new ParseError("unexpected EOF while looking for matching `)'");
}

function tokenize(text) {
  const tokens = [];
  let parts = null;
  const add = (s, q) => {
    parts ??= [];
    const last = parts.at(-1);
    if (last && last.q === q) last.s += s;
    else parts.push({ s, q });
  };
  const flush = () => {
    if (parts) tokens.push({ t: 'w', parts });
    parts = null;
  };
  let i = 0;
  // Uvnitř i mimo uvozovky: $( … ) bere celé i s mezerami, rozbalí se až při spuštění.
  const substitution = (q) => {
    if (text.startsWith('$((', i)) throw new ParseError('počítání v $(( )) simulátor neumí');
    if (!text.startsWith('$(', i)) return false;
    const end = matchingParen(text, i + 1);
    add(text.slice(i, end + 1), q);
    i = end + 1;
    return true;
  };
  while (i < text.length) {
    const char = text[i];
    if (char === '\\') {
      if (text[i + 1] === '\n') i += 2;
      else if (i + 1 >= text.length) i += 1;
      else {
        add(text[i + 1], "'");
        i += 2;
      }
    } else if (char === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''");
      add(text.slice(i + 1, end), "'");
      i = end + 1;
    } else if (char === '"') {
      i += 1;
      (parts ??= []).push({ s: '', q: '"' }); // vždycky nový díl, jinak by z "$X""a" vznikla proměnná Xa
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && '$"\\`'.includes(text[i + 1])) {
          add(text[i + 1], "'");
          i += 2;
        } else if (!substitution('"')) {
          add(text[i], '"');
          i += 1;
        }
      }
      if (i >= text.length) throw new ParseError("unexpected EOF while looking for matching `\"'");
      i += 1;
    } else if (char === '`') throw new ParseError('místo zpětných apostrofů použij $(příkaz)');
    else if (substitution('')) continue;
    else if (char === '#' && !parts) {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (char === ' ' || char === '\t' || char === '\r') {
      flush();
      i += 1;
    } else {
      const op = OPERATORS.find((o) => text.startsWith(o, i) && !(/^\d/.test(o) && parts));
      if (op) {
        flush();
        if (op === '<<') throw new ParseError('zápis přes << simulátor neumí, soubor napiš v nano');
        tokens.push({ t: 'op', v: op });
        i += op.length;
      } else {
        add(char, '');
        i += 1;
      }
    }
  }
  flush();
  return tokens;
}

const wordText = (token) =>
  token?.t === 'w' && token.parts.length === 1 && token.parts[0].q === '' ? token.parts[0].s : null;

export function parse(text) {
  const tokens = tokenize(text);
  let at = 0;
  const peek = () => tokens[at];
  const isOp = (...ops) => peek()?.t === 'op' && ops.includes(peek().v);
  const fail = () => {
    const token = peek();
    const near = !token ? 'end of file' : token.t === 'op' ? token.v.replace('\n', 'newline') : token.parts.map((p) => p.s).join('');
    throw new ParseError(`syntax error near unexpected token \`${near}'`);
  };
  const skipLines = () => {
    while (isOp('\n', ';')) at += 1;
  };
  const expect = (word) => {
    if (wordText(peek()) !== word) fail();
    at += 1;
  };

  function list(...ends) {
    const items = [];
    skipLines();
    while (at < tokens.length && !ends.includes(wordText(peek()))) {
      const node = pipeline();
      let op = ';';
      if (isOp('&&', '||', '&', ';', '\n')) {
        op = peek().v === '\n' ? ';' : peek().v;
        at += 1;
        if (op === '&&' || op === '||') while (isOp('\n')) at += 1;
        else skipLines();
      } else if (at < tokens.length && !ends.includes(wordText(peek()))) fail();
      items.push({ node, op });
      if ((op === '&&' || op === '||') && at >= tokens.length) fail();
    }
    if (ends.length && at >= tokens.length) fail();
    return items;
  }

  function pipeline() {
    let negate = false;
    if (wordText(peek()) === '!') {
      negate = true;
      at += 1;
    }
    const commands = [command()];
    while (isOp('|')) {
      at += 1;
      while (isOp('\n')) at += 1;
      commands.push(command());
    }
    return { commands, negate };
  }

  function command() {
    const word = wordText(peek());
    if (UNSUPPORTED.has(word)) throw new ParseError(`\`${word}' simulátor neumí; vystačíš si s for a if`);
    if (word === 'for') return redirected(loop());
    if (word === 'if') return redirected(condition());
    if (['do', 'done', 'then', 'else', 'elif', 'fi', 'in'].includes(word) && word !== 'in') fail();
    return simple();
  }

  /** Přesměrování jde napsat i za `done` a `fi`, pak platí pro celý blok. */
  function redirected(node) {
    node.redirects = [];
    while (redirect(node));
    return node;
  }

  function redirect(node) {
    if (isOp(...TO_OUTPUT)) node.redirects.push({ op: tokens[at++].v });
    else if (isOp(...TO_FILE)) {
      const op = tokens[at++].v;
      if (peek()?.t !== 'w') fail();
      node.redirects.push({ op, parts: tokens[at++].parts });
    } else return false;
    return true;
  }

  function loop() {
    at += 1;
    const name = wordText(peek());
    if (!name || !/^[A-Za-z_]\w*$/.test(name)) fail();
    at += 1;
    skipLines();
    expect('in');
    const words = [];
    while (peek()?.t === 'w') words.push(tokens[at++].parts);
    if (!isOp(';', '\n')) fail();
    skipLines();
    expect('do');
    const body = list('done');
    expect('done');
    return { type: 'for', name, words, body };
  }

  function condition() {
    at += 1;
    const test = list('then');
    expect('then');
    const yes = list('else', 'elif', 'fi');
    let no = null;
    // Přesměrování za `fi` patří celému bloku, vnořená podmínka za elif žádné vlastní nemá.
    if (wordText(peek()) === 'elif') return { type: 'if', test, yes, no: [{ node: { commands: [{ ...condition(), redirects: [] }], negate: false }, op: ';' }] };
    if (wordText(peek()) === 'else') {
      at += 1;
      no = list('fi');
    }
    expect('fi');
    return { type: 'if', test, yes, no };
  }

  function simple() {
    const node = { type: 'simple', assigns: [], words: [], redirects: [] };
    while (at < tokens.length) {
      const token = peek();
      if (token.t === 'w') {
        const first = token.parts[0];
        const match = !node.words.length && first.q === '' && /^([A-Za-z_]\w*)=/.exec(first.s);
        if (match) {
          const rest = [{ s: first.s.slice(match[0].length), q: '' }, ...token.parts.slice(1)];
          node.assigns.push({ name: match[1], parts: rest });
        } else node.words.push(token.parts);
        at += 1;
      } else if (!redirect(node)) break;
    }
    if (!node.words.length && !node.assigns.length && !node.redirects.length) fail();
    if (isOp('(')) throw new ParseError('funkce a podshelly simulátor neumí');
    return node;
  }

  const result = list();
  if (at < tokens.length) fail();
  return result;
}
