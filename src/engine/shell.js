// Spouští rozebraný příkaz nad falešným serverem. Kontext (ctx) nese stav hry, stroj, uživatele a výstup.
import { parse, ParseError } from './parse.js';
import * as vfs from './fs.js';
import { INSTEAD, LATER, commandOf, notInCourse } from './commands.js';
import { noteLog, startApp } from './services.js';
import { noteSeen } from './world.js';
import { syncZone } from './net.js';
import { topicOf } from './topics.js';

const STEP_LIMIT = 4000;
const DEPTH_LIMIT = 50;
const OUTPUT_LIMIT = 8 * vfs.TEXT_LIMIT;
const WORD_LIMIT = 1000;

export class Exit extends Error {
  constructor(code) {
    super(`exit ${code}`);
    this.code = code;
  }
}

/** `break` a `continue`: přeskočí zbytek smyčky, `levels` říká, kolika najednou. */
export class Jump extends Error {
  constructor(kind, levels) {
    super(kind);
    Object.assign(this, { kind, levels });
  }
}

/** Proměnné, které vidí i spuštěné programy a skripty. Ostatní jsou jen pro tenhle shell, dokud je hráč neexportuje. */
export const EXPORTED = ['HOME', 'USER', 'SHELL', 'PATH'];

/** Nový kontext na stroji. `emit(druh, text)` dostává výstup: "out" nebo "err". `ask(dotaz, druh)` se v kurzu zeptá hráče. */
export function makeContext(S, { host, user, cwd, emit, tty = false, env = {}, exported = [], via = 'ssh', sid = 0, stdin = null, muted = false, ask = null, budget }) {
  const home = user === 'root' ? '/root' : `/home/${user}`;
  return {
    S, host, user, login: user, home,
    cwd: cwd ?? home,
    env: { __proto__: null, HOME: home, USER: user, SHELL: '/bin/bash', PATH: '/usr/local/bin:/usr/bin:/bin', ...env },
    exported: new Set([...EXPORTED, ...exported]),
    emit, tty, ask, scripted: false, background: false, via, sid, last: 0, args: [], name: 'bash', stdin, mode: null,
    // Smyčky, ve kterých příkaz běží. `toFile`: výstup jde do souboru nebo do roury.
    // `muted`: výstup nikdo neuvidí. Hodnota "grep" říká, že ho aspoň prohledal grep a odpověděl návratovým kódem.
    loops: 0, toFile: false, muted, options: {},
    // Společné pro celý řádek hráče: limity, skripty, které z něj na notebooku běžely, a servery, na které sáhl.
    budget: budget ?? { left: STEP_LIMIT, depth: 0, size: 0, scripts: [], reached: [] },
    get H() { return S.hosts[this.host]; },
    get fs() { return S.hosts[this.host].fs; },
    out(text) {
      if ((this.budget.size += text.length) > OUTPUT_LIMIT) stop(this);
      this.emit('out', text);
    },
    err(text) { this.emit('err', text); },
    /** Vlnovku rozbalí už shell. Co s ní zbylo, bylo v uvozovkách a je to obyčejné jméno: `rm -r "~/zaloha"` se domovské složky nedotkne. */
    path(text) { return vfs.resolve(this.cwd, text.startsWith('~') ? `./${text}` : text, this.home, this); },
    read(text) {
      vfs.named(this.fs, this.path(text), text, this.user);
      const content = vfs.read(this.fs, this.path(text), this.user);
      noteLog(S, this.H, this.path(text));
      noteSeen(S, `read:${this.host}:${this.path(text)}`, content);
      return content;
    },
    write(text, content, options) { return vfs.write(this.fs, vfs.writable(this.fs, this.path(text), text, this.user), content, this.user, options); },
  };
}

/** Příkaz, který by běžel nebo vypisoval donekonečna, skončí s jednou hláškou. */
function stop(ctx) {
  ctx.budget.left = 0;
  if (!ctx.budget.told) ctx.err('simulátor: příkaz běží moc dlouho, zastaveno\n');
  ctx.budget.told = true;
  throw new Exit(130);
}

/** Skript nebo služba, která volá sama sebe: hloubka se utne dřív, než dojde zásobník prohlížeči. */
function nested(ctx, work) {
  if (ctx.budget.depth >= DEPTH_LIMIT) stop(ctx);
  ctx.budget.depth += 1;
  try {
    return work();
  } finally {
    ctx.budget.depth -= 1;
  }
}

/** Proměnné, které dostane spuštěný skript. */
export const environment = (ctx) => Object.fromEntries(Object.entries(ctx.env).filter(([name]) => ctx.exported.has(name)));

/** Odvozený kontext: sdílí stroj i stav, ale přepsané vlastnosti se nevrací zpátky. */
export function derive(ctx, changes) {
  const made = Object.create(Object.getPrototypeOf(ctx), Object.getOwnPropertyDescriptors(ctx));
  return Object.defineProperties(made, Object.getOwnPropertyDescriptors(changes));
}

// ---------------------------------------------------------------- rozbalování slov

function braces(text) {
  const match = /^(.*?)\{([^{}]*)\}(.*)$/s.exec(text);
  if (!match || match[1].endsWith('$')) return [text];
  const range = /^(-?\d+)\.\.(-?\d+)$/.exec(match[2]);
  let values;
  if (range) {
    const [from, to] = [Number(range[1]), Number(range[2])];
    // Za hranicí přesných celých čísel by přičtení jedničky nic nezměnilo a smyčka by neskončila.
    if (![from, to].every(Number.isSafeInteger) || Math.abs(to - from) > 500) return [text];
    const padded = /^-?0\d/.test(range[1]) || /^-?0\d/.test(range[2]);
    const width = padded ? Math.max(range[1].length, range[2].length) : 0;
    values = [];
    for (let n = from; from <= to ? n <= to : n >= to; n += from <= to ? 1 : -1) values.push(String(n).padStart(width, '0'));
  } else if (match[2].includes(',')) values = match[2].split(',');
  else return [text];
  const words = [];
  for (const value of values) {
    words.push(...braces(match[1] + value + match[3]));
    if (words.length > WORD_LIMIT) throw new ParseError(`složené závorky dávají víc než ${WORD_LIMIT} slov`);
  }
  return words;
}

function capture(ctx, text) {
  let out = '';
  const inner = derive(ctx, {
    tty: false, toFile: true, loops: 0,
    emit: (kind, value) => (kind === 'out' ? (out += value) : ctx.emit(kind, value)),
    env: { __proto__: null, ...ctx.env }, exported: new Set(ctx.exported), options: { ...ctx.options },
  });
  ctx.last = runText(inner, text);
  return out.replace(/\n+$/, '');
}

function variables(ctx, text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    if (text[i] !== '$') {
      out += text[i];
      i += 1;
      continue;
    }
    if (text[i + 1] === '(') {
      let depth = 0;
      let end = i + 1;
      for (; end < text.length; end += 1) {
        if (text[end] === '(') depth += 1;
        else if (text[end] === ')' && !(depth -= 1)) break;
      }
      out += capture(ctx, text.slice(i + 2, end));
      i = end + 1;
      continue;
    }
    const match = /^\$(?:\{([A-Za-z_]\w*|[0-9?#@*])\}|([A-Za-z_]\w*|[0-9?#@*]))/.exec(text.slice(i));
    if (!match) {
      if (text[i + 1] === '{') throw new ParseError('tenhle tvar ${…} simulátor neumí');
      out += '$';
      i += 1;
      continue;
    }
    const name = match[1] ?? match[2];
    let value;
    if (name === '?') value = String(ctx.last);
    else if (name === '#') value = String(ctx.args.length);
    else if (name === '@' || name === '*') value = ctx.args.join(' ');
    else if (/^\d$/.test(name)) value = name === '0' ? ctx.name : ctx.args[Number(name) - 1];
    else if (name === 'PWD') value = ctx.cwd;
    else if (name === 'HOSTNAME') value = ctx.H.name;
    else value = ctx.env[name];
    if (value === undefined && ctx.options.u) {
      ctx.err(`${ctx.name}: ${name}: unbound variable\n`);
      throw new Exit(1);
    }
    out += value ?? '';
    i += match[0].length;
  }
  if (out.length > vfs.TEXT_LIMIT) throw new ParseError('text je moc dlouhý');
  return out;
}

/** Cesty, které sedí na vzor. Hvězdička smí být v kterékoli složce cesty, zpětné lomítko je před znakem v uvozovkách. */
function glob(ctx, pattern) {
  const parts = pattern.split('/');
  let found = [''];
  let wild = false;
  parts.forEach((part, index) => {
    const tail = index < parts.length - 1 ? '/' : '';
    wild = /[*?[]/.test(part.replace(/\\./gs, ''));
    found = found.flatMap((folder) => {
      if (!wild) return [folder + part.replace(/\\(.)/gs, '$1') + tail];
      const { node } = look(ctx, folder || '.');
      if (node?.t !== 'd' || !vfs.can(node, ctx.user, 4, ctx.fs)) return []; // jména v zavřené složce shell nezná
      return vfs.children(ctx.fs, ctx.path(folder || '.'))
        .filter((name) => vfs.matches(part, name) && (part.startsWith('.') || !name.startsWith('.')))
        .map((name) => folder + name + tail);
    });
  });
  return wild ? found : found.filter((path) => look(ctx, path).node);
}

function expandWord(ctx, parts) {
  // Závorky {01..10} se rozbalují jen mimo uvozovky, proto se nejdřív rozdělí celé slovo.
  let variants = [[]];
  for (const part of parts) {
    const options = part.q === '' && part.s.includes('{') ? braces(part.s) : [part.s];
    variants = variants.flatMap((made) => options.map((s) => [...made, { s, q: part.q }]));
  }
  const words = [];
  for (const variant of variants) {
    let current = null; // { s: text slova, pattern: totéž pro hledání souborů, znaky z uvozovek mají před sebou zpětné lomítko }
    const add = (text, quoted) => {
      current ??= { s: '', pattern: '', magic: false };
      current.s += text;
      current.pattern += quoted ? text.replace(/[*?[\]\\!^-]/g, '\\$&') : text;
      current.magic ||= !quoted && /[*?[]/.test(text);
    };
    const push = () => {
      if (current !== null) words.push(current);
      current = null;
    };
    variant.forEach((part, index) => {
      if (part.q === "'") add(part.s, true);
      else if (part.q === '"') {
        // "$@" je každý argument zvlášť, i s mezerami. Bez argumentů nezbude ani prázdné slovo.
        const around = part.s.includes('$(') ? [part.s] : part.s.split(/\$(?:@|\{@\})/);
        around.forEach((text, n) => {
          if (n) {
            ctx.args.forEach((arg, order) => {
              if (order) push();
              add(arg, true);
            });
          }
          if (text || around.length === 1) add(variables(ctx, text), true);
        });
      }
      else {
        let text = part.s;
        // Bash rozbalí vlnovku i ve slově, které vypadá jako přiřazení: export SLOZKA=~/apps
        if (index === 0) text = text.replace(/^([A-Za-z_]\w*=)?~(?=\/|$)/, (all, name = '') => name + ctx.home);
        if (!text.includes('$')) {
          add(text, false);
          return;
        }
        variables(ctx, text).split(/[ \t\n]+/).forEach((piece, n) => {
          if (n) push();
          if (piece) add(piece, false);
        });
      }
    });
    push();
  }
  return words.flatMap(({ s, pattern, magic }) => {
    const found = magic ? glob(ctx, pattern) : [];
    return found.length ? found : [s];
  });
}

/** Přiřazení: jedno slovo, bez závorek, hvězdiček a dělení podle mezer. */
const expandSingle = (ctx, parts) => parts.map(({ s, q }, index) => {
  if (q === "'") return s;
  const text = q === '' && index === 0 && (s === '~' || s.startsWith('~/')) ? ctx.home + s.slice(1) : s;
  return variables(ctx, text);
}).join('');

// ---------------------------------------------------------------- spouštění

export function runText(ctx, text) {
  let tree;
  try {
    tree = parse(text);
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    ctx.err(`${ctx.name}: ${error.message}\n`);
    return (ctx.last = 2);
  }
  if (!tree.length) return ctx.last; // prázdný řádek a komentář návratový kód nemění
  try {
    return nested(ctx, () => runList(ctx, tree));
  } catch (error) {
    if (error instanceof ParseError) {
      ctx.err(`${ctx.name}: ${error.message}\n`);
      return (ctx.last = 2);
    }
    if (error instanceof Exit) return (ctx.last = error.code);
    throw error;
  }
}

export function runScript(ctx, text, name, args = [], options = {}) {
  const inner = derive(ctx, { name, args, scripted: true, mode: null, loops: 0, env: { __proto__: null, ...environment(ctx) }, exported: new Set(ctx.exported), options: { ...options } });
  const code = runText(inner, text);
  if (inner.mode) ctx.mode = inner.mode;
  return code;
}

function runList(ctx, items, guarded = false) {
  let code = 0;
  let skip = false;
  for (const { node, op } of items) {
    if (ctx.options.n) break; // set -n: skript se jen přečte
    if (!skip) {
      code = runPipeline(ctx, node, op === '&', guarded || op === '&&' || op === '||');
      ctx.last = code;
      if (ctx.mode) return code; // otevřený editor, dotaz nebo program na popředí: zbytek řádku se už nespustí
      // set -e: konec při chybě, kromě příkazů v podmínce a před && a ||. Smyčka a podmínka vrací jen chybu, kterou už uvnitř nic neřešilo.
      const block = node.commands.length === 1 && node.commands[0].type !== 'simple';
      if (code && ctx.options.e && !guarded && op !== '&&' && op !== '||' && !node.negate && !block) throw new Exit(code);
    }
    // Přeskočený příkaz kód nemění, takže `a && b || c` spustí c po chybě v a i v b.
    skip = (op === '&&' && code !== 0) || (op === '||' && code === 0);
  }
  return code;
}

/** Příkazy, které čtou vstup z roury. Ostatním na něm nezáleží. */
const READERS = new Set(['cat', 'less', 'more', 'head', 'tail', 'grep', 'wc', 'sort', 'sed', 'tee', 'bash', 'sh', 'ssh', 'sudo', 'env', 'nohup', 'exec']);
const literal = (parts = []) => parts.map(({ s }) => s).join('');
const discards = ({ redirects }) => redirects.some(({ op, parts }) => parts && op !== '<' && !op.startsWith('2') && literal(parts) === '/dev/null');
const named = ({ words }, name) => literal(words?.[0]) === name;
const quiet = (command) => named(command, 'grep') && command.words.some((word) => /^(-[a-zA-Z]*q[a-zA-Z]*|--quiet)$/.test(literal(word)));

/** Komu dojde výstup, který jde do dalších částí roury. Vrací hodnotu pro `muted`. */
function lost(rest) {
  const deaf = ({ type, words }) => type === 'simple' && !/[/$]/.test(literal(words[0])) && !READERS.has(literal(words[0]));
  const at = rest.findIndex((command) => deaf(command) || quiet(command) || (discards(command) && !named(command, 'tee')));
  if (at < 0) return false;
  return at === rest.length - 1 && named(rest[at], 'grep') ? 'grep' : true;
}

function runPipeline(ctx, { commands, negate }, background, guarded) {
  let code = 0;
  let failed = 0;
  let stdin = ctx.stdin;
  commands.forEach((command, index) => {
    const lastOne = index === commands.length - 1;
    let piped = '';
    const inner = commands.length === 1 ? ctx : derive(ctx, {
      env: { __proto__: null, ...ctx.env }, exported: new Set(ctx.exported), options: { ...ctx.options },
      stdin, tty: false, toFile: !lastOne || ctx.toFile, muted: ctx.muted || lost(commands.slice(index + 1)),
      emit: lastOne ? ctx.emit : (kind, value) => (kind === 'out' ? (piped += value) : ctx.emit(kind, value)),
    });
    try {
      code = runCommand(inner, command, background, guarded);
    } catch (error) {
      // Každá část roury běží ve vlastním shellu, takže exit ukončí jen ji.
      if (!(error instanceof Exit) || commands.length === 1) throw error;
      code = error.code;
    }
    if (code) failed = code;
    stdin = piped;
  });
  if (ctx.options.pipefail && failed) code = failed;
  if (negate) code = code ? 0 : 1;
  return code;
}

function runCommand(ctx, node, background, guarded) {
  if ((ctx.budget.left -= 1) < 0) stop(ctx);
  if (node.type === 'for') return redirected(ctx, node.redirects, (run) => loop(run, node, guarded));
  if (node.type === 'if') {
    return redirected(ctx, node.redirects, (run) => {
      if (runList(run, node.test, true) === 0) return runList(run, node.yes, guarded);
      return node.no ? runList(run, node.no, guarded) : 0;
    });
  }
  const code = runSimple(ctx, node, background);
  syncZone(ctx.S, (text) => ctx.err(text));
  return code;
}

function loop(ctx, node, guarded) {
  const { scripted } = ctx;
  let code = 0;
  ctx.scripted = true;
  ctx.loops += 1;
  try {
    for (const value of node.words.flatMap((parts) => expandWord(ctx, parts))) {
      ctx.env[node.name] = value;
      try {
        code = runList(ctx, node.body, guarded);
      } catch (error) {
        if (!(error instanceof Jump)) throw error;
        code = 0;
        if (error.levels > 1 && ctx.loops > 1) throw new Jump(error.kind, error.levels - 1);
        if (error.kind === 'break') break;
      }
      if (ctx.mode) break;
    }
  } finally {
    Object.assign(ctx, { scripted, loops: ctx.loops - 1 });
  }
  return code;
}

function runSimple(ctx, node, background) {
  const { muted } = ctx;
  let words;
  try {
    ctx.muted ||= discards(node); // co vypíše $(…), skončí tam, kde výstup celého příkazu
    words = node.words.flatMap((parts) => expandWord(ctx, parts));
  } finally {
    ctx.muted = muted;
  }
  if (!words.length) {
    for (const { name, parts } of node.assigns) ctx.env[name] = expandSingle(ctx, parts);
    if (!node.redirects.length) return node.assigns.some(({ parts }) => parts.some((p) => p.s.includes('$('))) ? ctx.last : 0;
  }
  return redirected(ctx, node.redirects, (outer) => {
    if (ctx.options.x) ctx.err(`+ ${words.join(' ')}\n`);
    if (!words.length) return 0;
    if (!node.assigns.length) return execute(outer, words, background);
    // Přiřazení před příkazem platí jen pro něj a on ho dostane do prostředí.
    const own = Object.fromEntries(node.assigns.map(({ name, parts }) => [name, expandSingle(ctx, parts)]));
    const run = derive(outer, { env: { __proto__: null, ...ctx.env, ...own }, exported: new Set([...ctx.exported, ...Object.keys(own)]) });
    const code = execute(run, words, background);
    if (run.mode) outer.mode = run.mode;
    outer.cwd = run.cwd;
    return code;
  });
}

/** Cíl přesměrování. Víc slov, třeba z proměnné s mezerou, bash odmítne a nic nepřepíše. */
function oneWord(ctx, parts) {
  const words = expandWord(ctx, parts);
  if (words.length === 1) return words[0];
  throw Object.assign(new vfs.FsError('ambiguous redirect'), { target: literal(parts) });
}

/** Provede `work` s přesměrovaným vstupem a výstupem. Co se nasbíralo, zapíše, i když práce skončí předčasně. */
function redirected(ctx, redirects, work) {
  if (!redirects.length) return work(ctx);
  const run = derive(ctx, {});
  const files = { out: null, err: null };
  const collected = { out: '', err: '' };
  try {
    for (const { op, parts } of redirects) openRedirect(ctx, run, files, op, parts && oneWord(ctx, parts));
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    ctx.err(`bash: ${error.target}: ${error.message}\n`);
    return 1;
  }
  run.emit = (kind, value) => {
    const file = files[kind];
    if (!file) ctx.emit(kind, value);
    else if (file.stream) ctx.emit(file.stream, value);
    else collected[file.key] += value;
  };
  if (files.out?.path) Object.assign(run, { toFile: true, muted: files.out.path === '/dev/null' });
  let code;
  let refused = false;
  try {
    code = work(run);
  } finally {
    if (run.mode) ctx.mode = run.mode;
    ctx.cwd = run.cwd;
    for (const key of ['out', 'err']) {
      const file = files[key];
      if (!file?.path || file.key !== key) continue;
      try {
        vfs.write(ctx.fs, file.path, collected[key], ctx.user, { append: true });
      } catch (error) {
        if (!(error instanceof vfs.FsError)) throw error;
        ctx.err(`bash: ${file.path}: ${error.message}\n`);
        refused = true;
      }
    }
  }
  return refused ? 1 : code;
}

function openRedirect(ctx, run, files, op, target) {
  if (op === '2>&1') files.err = files.out ?? { stream: 'out' };
  if (op.endsWith('>&2')) files.out = files.err ?? { stream: 'err' };
  if (target === undefined) return;
  const path = ctx.path(target);
  try {
    if (op === '<') {
      run.stdin = ctx.read(target);
      return;
    }
    // Soubor vznikne nebo se vyprázdní hned, ještě než příkaz poběží.
    ctx.write(target, '', { append: op.includes('>>') });
  } catch (error) {
    if (error instanceof vfs.FsError) error.target = target;
    throw error;
  }
  if (op.startsWith('&')) {
    files.out = { path, key: 'out' };
    files.err = files.out;
  } else if (op.startsWith('2')) files.err = { path, key: 'err' };
  else files.out = { path, key: 'out' };
}

export const execute = (ctx, words, background = false) => (words.length ? nested(ctx, () => launch(ctx, words, background)) : 0);

function launch(ctx, words, background) {
  const [name, ...args] = words;
  const run = background ? derive(ctx, { background: true, tty: false }) : ctx;
  let code;
  if (name.includes('/')) code = executeFile(run, name, args);
  else {
    const command = commandOf(ctx.S, name);
    if (!command || (command.on && !command.on(ctx.host))) {
      if (ctx.S.course && command) ctx.err(`simulátor: ${name} je v kurzu jen na ${command.on('notebook') ? 'notebooku, vrátíš se tam příkazem exit' : 'serveru, nejdřív se tam přihlas'}\n`);
      else if (notInCourse(ctx.S, name)) ctx.err(`simulátor: ${name} v kurzu není, ${notInCourse(ctx.S, name)}\n`);
      else if (Object.hasOwn(LATER, name)) ctx.err(`${name}: tahle technologie přijde až v další kapitole (${LATER[name]})\n`);
      else if (Object.hasOwn(INSTEAD, name)) ctx.err(`${name}: ${INSTEAD[name]}\n`);
      else ctx.err(`${ctx.name}: ${name}: command not found\n`);
      return 127;
    }
    code = command.run(run, args) ?? 0;
  }
  if (run !== ctx && run.mode) ctx.mode = run.mode;
  return background ? 0 : code;
}

/** Příkaz mimo řádek hráče, třeba noční playbook. Vyčerpaný limit znamená jen nenulový návratový kód. */
export function runWords(ctx, words) {
  try {
    return execute(ctx, words);
  } catch (error) {
    if (error instanceof Exit) return error.code;
    throw error;
  }
}

export function executeFile(ctx, name, args) {
  const refuse = (code, reason) => {
    ctx.err(`${ctx.name}: ${name}: ${reason}\n`);
    return code;
  };
  const { node, problem } = look(ctx, name);
  if (!node) return refuse(problem === 'Permission denied' ? 126 : 127, problem);
  if (node.t === 'd') return refuse(126, 'Is a directory');
  // Rootovi stačí, když smí soubor spustit aspoň někdo. Skript musí jít i přečíst, protože ho čte bash.
  const runs = node.m & 0o111 && vfs.can(node, ctx.user === 'root' ? node.o : ctx.user, 1, ctx.fs);
  if (!runs || (!node.bin && !vfs.can(node, ctx.user, 4, ctx.fs))) return refuse(126, 'Permission denied');
  if (node.bin === 'krypta') return startApp(ctx, args);
  const { program } = topicOf(ctx.S) ?? {}; // programy, které si přineslo téma kurzu
  if (node.bin && program) return program(ctx, node, ctx.path(name));
  return runFile(ctx, name, args);
}

/** Uzel pro příkazy, které si chybu vypisují samy: { node }, nebo { problem: proč ne }. */
export function look(ctx, text) {
  try {
    const node = vfs.named(ctx.fs, ctx.path(text), text, ctx.user);
    return node ? { node } : { problem: 'No such file or directory' };
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return { problem: error.message };
  }
}

/** Proč uživatel nemůže vstoupit do složky, nebo null, když může. */
export function noEntry(ctx, text) {
  const { node, problem } = look(ctx, text);
  if (!node) return problem;
  if (node.t !== 'd') return 'Not a directory';
  return vfs.can(node, ctx.user, 1, ctx.fs) ? null : 'Permission denied';
}

/** Spustí skript a z notebooku si ho zapíše i se servery, na které sáhl, aby hra poznala ten nasazovací. `cmd` ho umí pustit znovu. */
export function recorded(ctx, cmd, work) {
  const { scripts, reached } = ctx.budget;
  const script = { cwd: ctx.cwd, cmd, env: environment(ctx) };
  const before = reached.length;
  const code = work();
  if (ctx.host === 'notebook') scripts.push({ ...script, hosts: new Set(reached.slice(before)) });
  return code;
}

/** Spustí skript ze souboru. */
export function runFile(ctx, name, args, options = {}, flags = []) {
  const path = ctx.path(name);
  return recorded(ctx, ['bash', ...flags, path, ...args], () => runScript(ctx, vfs.read(ctx.fs, path, ctx.user), name, args, options));
}
