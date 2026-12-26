// Spouští rozebraný příkaz nad falešným serverem. Kontext (ctx) nese stav hry, stroj, uživatele a výstup.
import { parse, ParseError } from './parse.js';
import * as vfs from './fs.js';
import { COMMANDS, INSTEAD, LATER } from './commands.js';
import { noteLog, startApp } from './services.js';
import { syncZone } from './net.js';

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

/** Nový kontext na stroji. `emit(druh, text)` dostává výstup: "out" nebo "err". */
export function makeContext(S, { host, user, cwd, emit, tty = false, env = {}, via = 'ssh', sid = 0, budget }) {
  const home = user === 'root' ? '/root' : `/home/${user}`;
  return {
    S, host, user, login: user, home,
    cwd: cwd ?? home,
    env: { __proto__: null, HOME: home, USER: user, SHELL: '/bin/bash', PATH: '/usr/local/bin:/usr/bin:/bin', ...env },
    emit, tty, scripted: false, background: false, via, sid, last: 0, args: [], name: 'bash', stdin: null, mode: null,
    options: {},
    // Společné pro celý řádek hráče: limity, skripty, které z něj na notebooku běžely, a servery, na které sáhl.
    budget: budget ?? { left: STEP_LIMIT, depth: 0, size: 0, scripts: [], reached: [] },
    get H() { return S.hosts[this.host]; },
    get fs() { return S.hosts[this.host].fs; },
    out(text) {
      if ((this.budget.size += text.length) > OUTPUT_LIMIT) stop(this);
      this.emit('out', text);
    },
    err(text) { this.emit('err', text); },
    path(text) { return vfs.resolve(this.cwd, text, this.home); },
    read(text) {
      const content = vfs.read(this.fs, this.path(text), this.user);
      noteLog(S, this.H, this.path(text));
      return content;
    },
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
    tty: false,
    emit: (kind, value) => (kind === 'out' ? (out += value) : ctx.emit(kind, value)),
    env: { __proto__: null, ...ctx.env },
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

function glob(ctx, pattern) {
  if (!/[*?]/.test(pattern)) return [pattern];
  const slash = pattern.lastIndexOf('/');
  const folder = slash < 0 ? '' : pattern.slice(0, slash + 1);
  if (/[*?]/.test(folder)) return [pattern];
  const last = pattern.slice(slash + 1);
  const test = new RegExp(`^${last.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  const names = vfs.children(ctx.fs, ctx.path(folder || '.'))
    .filter((name) => test.test(name) && (last.startsWith('.') || !name.startsWith('.')));
  return names.length ? names.map((name) => folder + name) : [pattern];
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
    let current = null;
    let magic = false;
    const push = () => {
      if (current !== null) words.push({ s: current, magic });
      current = null;
      magic = false;
    };
    variant.forEach((part, index) => {
      if (part.q === "'") current = (current ?? '') + part.s;
      else if (part.q === '"') current = (current ?? '') + variables(ctx, part.s);
      else {
        let text = part.s;
        if (index === 0 && (text === '~' || text.startsWith('~/'))) text = ctx.home + text.slice(1);
        if (!text.includes('$')) {
          current = (current ?? '') + text;
          magic ||= /[*?]/.test(text);
          return;
        }
        const pieces = variables(ctx, text).split(/[ \t\n]+/);
        pieces.forEach((piece, n) => {
          if (n) push();
          if (piece) current = (current ?? '') + piece;
        });
      }
    });
    push();
  }
  return words.flatMap((word) => (word.magic ? glob(ctx, word.s) : [word.s]));
}

/** Přiřazení a cíl přesměrování: jedno slovo, bez závorek, hvězdiček a dělení podle mezer. */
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
  const inner = derive(ctx, { name, args, scripted: true, mode: null, env: { __proto__: null, ...ctx.env }, options: { ...options } });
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
      // set -e: konec při chybě, kromě příkazů v podmínce a před && a ||.
      if (code && ctx.options.e && !guarded && op !== '&&' && op !== '||' && !node.negate) throw new Exit(code);
    }
    // Přeskočený příkaz kód nemění, takže `a && b || c` spustí c po chybě v a i v b.
    skip = (op === '&&' && code !== 0) || (op === '||' && code === 0);
  }
  return code;
}

function runPipeline(ctx, { commands, negate }, background, guarded) {
  let code = 0;
  let failed = 0;
  let stdin = ctx.stdin;
  commands.forEach((command, index) => {
    const lastOne = index === commands.length - 1;
    let piped = '';
    const inner = commands.length === 1 ? ctx : derive(ctx, {
      stdin, tty: false,
      emit: lastOne ? ctx.emit : (kind, value) => (kind === 'out' ? (piped += value) : ctx.emit(kind, value)),
    });
    code = runCommand(inner, command, background, guarded);
    if (code) failed = code;
    stdin = piped;
  });
  if (ctx.options.pipefail && failed) code = failed;
  if (negate) code = code ? 0 : 1;
  return code;
}

function runCommand(ctx, node, background, guarded) {
  if ((ctx.budget.left -= 1) < 0) stop(ctx);
  if (node.type === 'for') {
    const { scripted } = ctx;
    let code = 0;
    ctx.scripted = true;
    for (const value of node.words.flatMap((parts) => expandWord(ctx, parts))) {
      ctx.env[node.name] = value;
      code = runList(ctx, node.body, guarded);
      if (ctx.mode) break;
    }
    ctx.scripted = scripted;
    return code;
  }
  if (node.type === 'if') {
    if (runList(ctx, node.test, true) === 0) return runList(ctx, node.yes, guarded);
    return node.no ? runList(ctx, node.no, guarded) : 0;
  }
  const code = runSimple(ctx, node, background);
  syncZone(ctx.S, (text) => ctx.err(text));
  return code;
}

function runSimple(ctx, node, background) {
  const words = node.words.flatMap((parts) => expandWord(ctx, parts));
  if (!words.length) {
    for (const { name, parts } of node.assigns) ctx.env[name] = expandSingle(ctx, parts);
    if (!node.redirects.length) return node.assigns.some(({ parts }) => parts.some((p) => p.s.includes('$('))) ? ctx.last : 0;
  }
  let run = ctx;
  const files = { out: null, err: null };
  const collected = { out: '', err: '' };
  if (node.redirects.length || node.assigns.length) {
    run = derive(ctx, {});
    if (node.assigns.length && words.length) {
      run.env = { __proto__: null, ...ctx.env };
      for (const { name, parts } of node.assigns) run.env[name] = expandSingle(ctx, parts);
    }
    try {
      for (const { op, parts } of node.redirects) openRedirect(ctx, run, files, op, parts && ctx.path(expandSingle(ctx, parts)));
    } catch (error) {
      if (!(error instanceof vfs.FsError)) throw error;
      ctx.err(`bash: ${error.target}: ${error.message}\n`);
      return 1;
    }
    run.emit = (kind, value) => {
      const file = files[kind];
      if (!file) ctx.emit(kind, value);
      else if (file === 'terminal') ctx.emit('out', value);
      else if (file.path !== '/dev/null') collected[file.key] += value;
    };
  }
  if (ctx.options.x) ctx.err(`+ ${words.join(' ')}\n`);
  let code = words.length ? execute(run, words, background) : 0;
  for (const key of ['out', 'err']) {
    const file = files[key];
    if (file?.path && file.key === key && file.path !== '/dev/null') {
      try {
        vfs.write(ctx.fs, file.path, collected[key], ctx.user, { append: true });
      } catch (error) {
        if (!(error instanceof vfs.FsError)) throw error;
        ctx.err(`bash: ${file.path}: ${error.message}\n`);
        code = 1;
      }
    }
  }
  if (run !== ctx) {
    if (run.mode) ctx.mode = run.mode;
    ctx.cwd = run.cwd;
  }
  return code;
}

function openRedirect(ctx, run, files, op, path) {
  if (op === '2>&1') {
    files.err = files.out ?? 'terminal';
    return;
  }
  try {
    if (op === '<') {
      run.stdin = ctx.read(path);
      return;
    }
    // Soubor vznikne nebo se vyprázdní hned, ještě než příkaz poběží.
    if (path !== '/dev/null') vfs.write(ctx.fs, path, '', ctx.user, { append: op.includes('>>') });
  } catch (error) {
    if (error instanceof vfs.FsError) error.target = path;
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
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
    if (!command || (command.on && !command.on(ctx.host))) {
      if (Object.hasOwn(LATER, name)) ctx.err(`${name}: tahle technologie přijde až v další kapitole (${LATER[name]})\n`);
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
  const runs = node.m & 0o111 && vfs.can(node, ctx.user === 'root' ? node.o : ctx.user, 1);
  if (!runs || (!node.bin && !vfs.can(node, ctx.user, 4))) return refuse(126, 'Permission denied');
  if (node.bin === 'krypta') return startApp(ctx, args);
  return runFile(ctx, name, args);
}

/** Uzel pro příkazy, které si chybu vypisují samy: { node }, nebo { problem: proč ne }. */
export function look(ctx, text) {
  try {
    const node = vfs.at(ctx.fs, ctx.path(text), ctx.user);
    return node ? { node } : { problem: 'No such file or directory' };
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return { problem: error.message };
  }
}

/** Spustí skript ze souboru. Skripty z notebooku si zapíše i se servery, na které sáhly, aby hra poznala ten nasazovací. */
export function runFile(ctx, name, args, options = {}, flags = []) {
  const path = ctx.path(name);
  const { scripts, reached } = ctx.budget;
  const script = { cwd: ctx.cwd, cmd: ['bash', ...flags, path, ...args], env: { ...ctx.env } };
  const before = reached.length;
  const code = runScript(ctx, vfs.read(ctx.fs, path, ctx.user), name, args, options);
  if (ctx.host === 'notebook') scripts.push({ ...script, hosts: new Set(reached.slice(before)) });
  return code;
}
