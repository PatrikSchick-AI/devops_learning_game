// Kurz krok za krokem: vlastní simulovaný svět vedle rozehrané hry, dvě okna terminálu a kroky, které se poznají ze stavu světa.
import * as game from './game.js';
import { secret } from './sshkeys.js';
import * as registry from '../content/courses.js';
import { explain } from '../content/course-errors.js';
import { SKILLS } from '../content/skills.js';
import { isResults, isWhole } from './course-save.js';
import { addTopic, topicOf } from './topics.js';

/** Zvedne se, když se změní lekce tak, že rozdělaná by neseděla. Hotové lekce hráči zůstanou. */
export const COURSE_VERSION = 1;
const WINDOW = ['shell', 'term', 'history', 'mode'];

const place = ({ skill }) => SKILLS.findIndex(({ id }) => id === skill);
export const COURSES = Object.values(registry).sort((a, b) => place(a) - place(b));
COURSES.forEach(addTopic);
const lessons = COURSES.flatMap((course) => course.lessons.map((lesson, index) => ({ ...lesson, course: course.id, number: index + 1 })));
export const lessonOf = (S) => lessons.find(({ id }) => id === S.course.lesson);
export const stepOf = (S) => lessonOf(S).steps[S.course.step] ?? null;

const copy = (S) => structuredClone({ ...S, course: { ...S.course, backup: null } });
/** Vrátí celý svět do podoby `state`. Objekt zůstává stejný, drží si ho rozhraní. */
function rewind(S, state) {
  const { backup } = S.course;
  for (const key of Object.keys(S)) delete S[key];
  Object.assign(S, structuredClone(state));
  S.course.backup = backup;
}

// ---------------------------------------------------------------- lekce

/** Začátek lekce. Výsledky ostatních lekcí si bere z `results`. */
export function startLesson(id, { seed, results = {} }) {
  const lesson = lessons.find((one) => one.id === id) ?? lessons[0];
  const S = lesson.world(seed);
  Object.assign(S.course, { v: COURSE_VERSION, lesson: lesson.id, step: 0, just: [], advice: null, helped: false, finished: false, opened: true, topic: null, backup: null, mark: 0, results });
  S.course.windows[0] = null;
  const { name, pretend } = topicOf(S);
  S.term = [{ k: 'note', s: `Kurz ${name}, lekce ${lesson.number}: ${lesson.title}. ${pretend}\n` }];
  prepare(S);
  return S;
}
export const newCourse = (seed) => {
  const S = startLesson(lessons[0].id, { seed });
  S.course.opened = false; // napoprvé si hráč nejdřív vybere téma
  return S;
};
/** Otevře lekci od začátku. Rozdělaná práce v té předchozí zmizí, její výsledek ne. */
export const openLesson = (S, id) => startLesson(id, { seed: S.seed + 1, results: S.course.results });
/** Přehled lekcí tématu, bez `id` výběr témat. Rozdělaná lekce pod ním čeká, jak byla. */
export function showTopic(S, id = null) {
  if (S.mode?.type !== 'editor') Object.assign(S.course, { opened: false, topic: id }); // rozepsaný soubor se nejdřív zavře
}
export const resume = (S) => { S.course.opened = true; };
/** Další lekce stejného tématu. Po poslední si hráč téma vybírá sám. */
export const nextLesson = (S) => { const { course, number } = lessonOf(S); return lessons.find((one) => one.course === course && one.number === number + 1) ?? null; };

/** Před závěrečným úkolem si kurz schová svět, aby šel úkol zkusit znovu. */
function prepare(S) {
  S.course.mark = S.course.count;
  S.course.tries = 0;
  delete S.course.typed;
  const note = stepOf(S)?.begin?.(S);
  if (note) S.term.push({ k: 'note', s: `${note}\n` });
  if (stepOf(S)?.goals) S.course.backup = copy(S);
}

/** Dokud se terminál na něco ptá, úkol ani krok s přípravou nezačne: odpověď přehraje příkaz na starším světě a příprava by zmizela. */
const waits = (S) => { const next = lessonOf(S).steps[S.course.step + 1]; return S.mode?.type === 'ask' && Boolean(next?.begin ?? next?.goals); };
const met = (S, step) => (step.goals ? step.goals.every(({ check }) => check(S)) : step.check(S));

/** Co z vypsaného řádku zbylo na obrazovce: celý, nebo po filtru jen některá slova. Slova z různých řádků obrazovky zůstanou zvlášť. */
function visible(line, screen, rows) {
  if (screen.includes(line)) return [line];
  const words = line.split(/\s+/);
  return rows.map((row) => words.filter((word) => row.has(word)).join(' ')).filter(Boolean);
}
/** Výpis se počítá, až když ho má hráč před očima, v terminálu nebo v editoru. Co skončilo v souboru, v /dev/null nebo za filtrem, mu nic neřeklo. */
function noticed(S, output) {
  const screen = S.mode?.type === 'editor' ? `${output}\n${S.mode.content}` : output;
  const rows = screen.split('\n').filter((row) => row.trim()).map((row) => new Set(row.trim().split(/\s+/)));
  for (const [key, text] of Object.entries(S.course.printed ?? {})) {
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    const seen = [...new Set(lines.flatMap((line) => visible(line, screen, rows)))];
    // Kdo si totéž přečte na dvakrát, třeba dvěma grepy, viděl oboje.
    const before = String(S.facts[key] ?? '').slice(-4000).split('\n').filter(Boolean);
    if (seen.length || !lines.length) S.facts[key] = [...new Set([...before, ...seen])].join('\n');
  }
  delete S.course.printed;
}

/** Sedí vysvětlení kroku k tomu, co vypsal příkaz, který ho dokončil? */
const described = (S, { shows = [] }, output) => {
  const screen = `${output}\n${S.mode?.prompt ?? ''}`;
  return shows.every((piece) => (typeof piece === 'function' ? piece(S, output) : typeof piece === 'string' ? screen.includes(piece) : piece.test(screen)));
};
/** K cíli vede víc cest a ne každá vypíše totéž. Vysvětlení pak nesmí tvrdit, že to hráč vidí. */
const APART = 'Krok platí, jen jsi na to šel jinak, takže tvůj výpis může vypadat jinak. Kdo jde přesně podle kroků, vidí tohle: ';
const resultOf = (S, { id, result }) => (result && S.course.apart?.includes(id) ? APART + result : result ?? null);

/** Příkaz je dobře, stroj i okno taky, a krok pořád neplatí. Chyba je pak ve světě kolem, který si hráč cestou změnil, a sám ji hledat nemusí. */
const STUCK = 'Příkaz máš správně, ale krok ani podruhé neplatí, takže se cestou změnilo něco, s čím počítá: třeba soubor nebo klíč, který jsi smazal nebo přepsal. Lekci vrátí do pořádku tlačítko „Od začátku“.';
function advise(S, output) {
  const step = stepOf(S);
  if (!step) return null;
  const topic = topicOf(S);
  const said = topic.advice?.(S, step, output) ?? step.advice?.(S, output) ?? explain(output, topic.errors, topic.logs ? lastOutput(S, 'err') : output);
  return !(S.course.tries >= 2) || S.mode || S.course.missed || said?.includes('„Od začátku“') ? said : [said, STUCK].filter(Boolean).join(' ');
}

/** Vyhodnotí svět po každé akci hráče. Vrací, co se povedlo. `output` je, co mu terminál právě vypsal. */
function settle(S, output = '') {
  const { course } = S;
  noticed(S, output);
  const events = [];
  const just = [];
  for (let step = stepOf(S); step && !waits(S) && met(S, step); step = stepOf(S)) {
    if (!described(S, step, output)) course.apart = [...(course.apart ?? []), step.id];
    just.push(step.id);
    events.push({ type: 'step', title: step.title });
    course.step += 1;
    prepare(S);
  }
  // Po hotovém kroku je ticho, ledaže hráč právě stojí někde, kde další krok nepůjde.
  if (just.length) Object.assign(course, { just, advice: (stepOf(S) && topicOf(S).warning?.(S, output)) || null });
  else course.advice = advise(S, output);
  delete course.missed;
  if (!stepOf(S) && !course.finished) {
    course.finished = true;
    course.backup = null;
    const before = course.results[course.lesson];
    course.results = { ...course.results, [course.lesson]: { helped: course.helped && before?.helped !== false } };
    events.push({ type: 'mission', title: `Lekce ${lessonOf(S).number}: ${lessonOf(S).title}` });
  }
  return events;
}

export const isTask = (S) => Boolean(stepOf(S)?.goals);
/** Hráč se zasekl a chce vidět postup. Lekce si to poznamená. */
export function showHelp(S) {
  if (isTask(S)) S.course.helped = true;
}
/** Závěrečný úkol od začátku. Ukázaný postup zůstane ukázaný. */
export function retryTask(S) {
  const { backup, helped } = S.course;
  if (!backup) return [];
  rewind(S, backup);
  Object.assign(S.course, { backup, helped, just: [], advice: null }); // kopie nese ještě radu z předchozího kroku
  S.term.push({ k: 'note', s: 'Úkol začíná znovu, servery i notebook jsou zase jako na jeho začátku. Kdyby nestačilo ani to, otevři v přehledu celou lekci od začátku.\n' });
  return [];
}

// ---------------------------------------------------------------- terminál

/** Příkaz se potřebuje na něco zeptat hráče. */
class Question extends Error {
  constructor(prompt, kind, about) {
    super(prompt);
    Object.assign(this, { prompt, kind, about });
  }
}

/** Napsal hráč přesně to, co krok chce, a tam, kde to chce? */
function asTold(S, text) {
  const { command = '', on, window, stands } = stepOf(S) ?? {};
  const rows = command.split('\n').map((row) => row.trim());
  // Poslední řádek sám nestačí: komu chybí ten před ním nebo mezi ně něco napsal, tomu se nic rozbít nemuselo.
  return rows.pop() === text.trim() && S.history.slice(S.history.length - rows.length).join('\n') === rows.join('\n') && (!on || on === S.shell.at(-1).host) && (!window || window - 1 === S.course.window) && (!stands || stands === S.shell.at(-1).cwd);
}

/** Doběhl příkaz až do konce? Otevřený editor, špatné heslo, nepotvrzený otisk a odpověď „ne“ jsou na hráči, ne na světě kolem. */
const finished = (S) => !S.mode && !S.course.missed && !/Host key verification failed|^Aborted$/m.test(lastOutput(S));

/**
 * Spustí řádek. Když se příkaz na něco zeptá, zastaví se a s odpovědí se celý řádek přehraje od začátku na schovaném světě.
 * Simulace je celá daná stavem, takže skončí na stejném místě, a jde uložit i uprostřed otázky.
 */
function play(S, { text, answers = [], before = copy(S) }) {
  let used = 0;
  const ask = (prompt, kind = '', about = null) => {
    if (used === answers.length) throw new Question(prompt, kind, about);
    const given = answers[used];
    used += 1;
    S.term.push({ k: 'ask', s: `${prompt}${kind === 'secret' ? '' : given}` });
    return given;
  };
  try {
    game.run(S, text, undefined, ask);
    S.course.typed = `${S.course.typed ?? ''}\n${lastOutput(S, 'err') ? '! ' : ''}${text}`.slice(-4000); // co hráč napsal v tomhle kroku, s ! to skončilo hláškou
    topicOf(S).after?.(S);
    if (asTold(before, text) && finished(S)) S.course.tries = (S.course.tries ?? 0) + 1; // lekce uložená starší verzí počítadlo nemá
  } catch (error) {
    if (!(error instanceof Question)) throw error;
    S.mode = { type: 'ask', prompt: error.prompt, kind: error.kind, about: error.about, text, answers, before };
  }
  return settle(S, lastOutput(S));
}
const lastOutput = (S, kind) => S.term.slice(S.term.findLastIndex(({ k }) => k === 'cmd') + 1).filter(({ k }) => !kind || k === kind).map(({ s }) => (s.endsWith('\n') ? s : `${s}\n`)).join('').slice(-20000); // chyba je na konci a delší výpis by se prohledával zbytečně

const WINDOW_COMMAND = /^\s*okno\s+([12])\s*$/;
export const accepts = (S, text) => !S.mode || WINDOW_COMMAND.test(text);

export function run(S, text) {
  const window = WINDOW_COMMAND.exec(text);
  if (window && S.mode?.type !== 'ask') return switchWindow(S, Number(window[1]) - 1);
  if (S.mode) return [];
  // Příkaz kroku vložený i s druhým řádkem: zbytek patří shellu, do kterého se hráč odhlášením vrátil.
  const [, first, rest] = /^\s*(exit|logout)[ \t]*\n([^]*\S[^]*)$/.exec(text) ?? [];
  if (!first) return play(S, { text });
  const events = play(S, { text: first });
  return [...events, ...run(S, rest)];
}

/** Odpověď na dotaz. Z hesla zbude jen krátký otisk, samotný text se nikam neukládá. */
export function answer(S, text) {
  const { mode } = S;
  if (mode?.type !== 'ask') return [];
  // Svět se vrací před příkaz, postup v lekci ne: krok může být hotový už tím, že se příkaz zeptal.
  const { step, just, mark, results, helped, finished, apart } = S.course;
  rewind(S, mode.before);
  Object.assign(S.course, { step, just, mark, results, helped, finished, apart });
  return play(S, { text: mode.text, answers: [...mode.answers, mode.kind === 'secret' ? secret(text) : text], before: mode.before });
}

/** Ctrl+C: zruší dotaz, nebo zavře tunel, který drží terminál. */
export function interrupt(S) {
  const told = S.mode?.type === 'ask' ? S.course.advice : null;
  if (S.mode?.type === 'ask') {
    S.term.push({ k: 'ask', s: `${S.mode.prompt}^C` });
    S.mode = null;
    S.shell.at(-1).last = 130;
  } else if (S.mode) {
    const held = S.mode;
    game.interrupt(S);
    topicOf(S).after?.(S, held);
  }
  const events = settle(S);
  if (!events.length) S.course.advice ??= told; // rada říká, co napsat, až hráč dotaz zruší, takže musí zůstat vidět
  return events;
}

/** Přepne na druhé okno. Uprostřed otázky to nejde: odpověď by se přehrála na světě, který druhé okno mezitím změnilo. */
export function switchWindow(S, index) {
  const { course } = S;
  if (index === course.window || !course.windows[index] || ['ask', 'editor'].includes(S.mode?.type)) return [];
  course.windows[course.window] = Object.fromEntries(WINDOW.map((key) => [key, S[key]]));
  Object.assign(S, course.windows[index]);
  course.windows[index] = null;
  course.window = index;
  return settle(S);
}

export const complete = (S, text) => (S.mode ? { line: text, options: [] } : game.complete(S, text));
export const saveFile = (S, text) => game.saveFile(S, text);
/** Co má podle kroku být v souboru, který je zrovna otevřený. */
export function wantedText(S, path) {
  const [name, text] = stepOf(S)?.file ?? [];
  return name && path.endsWith(name.replace(/^~/, '')) ? text : null;
}
export const { prompt, reopenEditor } = game;
export function closeEditor(S) {
  game.closeEditor(S);
  return settle(S);
}

// ---------------------------------------------------------------- co je vidět v panelu

const link = (step) => ({ title: step.link[0], url: step.link[1] });

/** Přehled lekcí tématu. */
function overview({ course }, topic) {
  const own = lessons.filter((one) => one.course === topic.id).map((one) => {
    const state = one.id === course.lesson && !course.finished ? 'now' : course.results[one.id] ? 'done' : 'new';
    return { id: one.id, number: one.number, title: one.title, about: one.about, state, helped: Boolean(course.results[one.id]?.helped) };
  });
  const ahead = own.some(({ state }) => state === 'now') ? null : own.find(({ state }) => state === 'new')?.id;
  return { course: topic.title, overview: topic.overview, lessons: own.map((one) => ({ ...one, ahead: one.id === ahead })), sources: topic.sources.map(([title, url]) => ({ title, url })) };
}

/** Všechno, co kurz ukazuje vedle terminálu, jako prostá data. Kreslí je web i počítač v 3D hře. */
export function view(S) {
  const { course } = S;
  const lesson = lessonOf(S);
  const topic = course.opened ? topicOf(S) : COURSES.find(({ id }) => id === course.topic);
  const plain = stepOf(S);
  const step = plain && { ...plain, ...plain.instead?.(S) }; // krok smí podle stavu světa ukázat jiný příkaz nebo postup
  const here = S.shell.at(-1).host;
  const next = nextLesson(S);
  return {
    opened: course.opened, topic: topic?.id ?? null,
    topics: COURSES.map((one) => ({
      id: one.id, title: one.title, about: one.about, done: one.lessons.filter(({ id }) => course.results[id]).length, total: one.lessons.length,
      now: one.id === lesson.course && !course.finished && course.step > 0 ? { number: lesson.number, title: lesson.title } : null,
    })),
    ...(topic ? overview(S, topic) : { course: null, overview: null, lessons: [], sources: [] }),
    lesson: { id: lesson.id, topic: lesson.course, number: lesson.number, title: lesson.title, about: lesson.about, setup: lesson.setup, summary: course.finished ? lesson.summary : null },
    steps: lesson.steps.map((one, index) => ({ id: one.id, title: one.title, state: index < course.step ? 'done' : index === course.step ? 'now' : 'later', result: index < course.step ? resultOf(S, one) : null, link: index < course.step ? link(one) : null })),
    just: lesson.steps.filter(({ id }) => course.just.includes(id)).map((one) => ({ title: one.title, result: resultOf(S, one), link: link(one) })),
    step: step && {
      id: step.id, title: step.title, why: step.why, link: link(step), done: step.done ?? null,
      command: step.command ?? null, parts: (step.parts ?? []).map(([code, text]) => ({ code, text })), then: step.then ?? [], file: step.file ? { path: step.file[0], text: step.file[1] } : null,
      goals: (step.goals ?? []).map(({ text, check }) => ({ text, met: Boolean(check(S)) })),
      help: step.goals && course.helped ? step.help.map(([code, text]) => ({ code, text })) : null,
      window: step.window ?? null,
      // Krok počítá s jiným strojem nebo oknem, než kde hráč zrovna je. Z okna, které drží puštěný program, se taky odchází.
      elsewhere: S.mode && S.mode.type !== 'hold' ? null : step.window && step.window - 1 !== course.window ? `Tenhle krok patří do okna ${step.window}. Přepneš se tlačítkem nad terminálem nebo příkazem \`okno ${step.window}\`.`
        : !S.mode && step.on && step.on !== here ? (here === 'notebook' ? `Teď jsi na notebooku, tenhle krok patří na \`${step.on}\`. Nejdřív se tam přihlas.` : `Teď jsi na \`${here}\`, tenhle krok patří na ${step.on === 'notebook' ? 'notebook' : `\`${step.on}\``}. Odhlásíš se příkazem \`exit\`.`) : null,
    },
    advice: course.advice, finished: course.finished, helped: course.helped, next: next && { id: next.id, number: next.number, title: next.title },
    windows: course.windows.map((one, index) => ({ host: (one ?? S).shell.at(-1).host, active: index === course.window, busy: (one ?? S).mode?.type !== 'hold' ? null : (one ?? S).mode.capture ? 'tcpdump' : 'tunel' })),
  };
}

// ---------------------------------------------------------------- ukládání

export const serialize = (S) => JSON.stringify(S);

/** Svět, který hra umí ukázat i hrát: celý a na kroku, který lekce má. */
const sound = (S, model) => S.course.lesson === model.course.lesson && S.course.finished === !stepOf(S);
/** Načte uložený kurz. Rozdělanou lekci, které nerozumí, začne znovu, ale hotové lekce nechá. Vrací vždycky hratelný stav. */
export function restore(text, seed) {
  let results = {};
  let lesson;
  if (!text) return newCourse(seed);
  try {
    const S = JSON.parse(text);
    if (isResults(S.course.results)) ({ results, lesson } = S.course);
    const model = startLesson(S.course.lesson, { seed: S.seed });
    if (S.course.v === COURSE_VERSION && isWhole(S, model) && [S, S.mode?.before, S.course.backup].every((one) => !one || sound(one, model))) {
      if (S.mode?.type === 'editor') S.mode = null; // rozepsaný text se neukládá
      view(S); // co nejde ukázat, to nejde ani hrát
      return S;
    }
  } catch { /* poškozený zápis: začne se znovu, viz níž */ }
  const known = lessons.some(({ id }) => id === lesson);
  const S = known ? startLesson(lesson, { seed, results }) : newCourse(seed);
  S.term.push({ k: 'note', s: known ? 'Rozdělaná lekce nejde načíst, takže začíná od začátku. Hotové lekce zůstaly.\n' : 'Uložený kurz nejde načíst, takže začíná znovu.\n' });
  return S;
}
