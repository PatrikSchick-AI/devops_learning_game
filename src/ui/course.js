// Kurz krok za krokem: terminál vlevo, výklad vpravo. Má vlastní uložený stav, rozehrané hry se nedotkne.
import { h, rich, swap } from './dom.js';
import * as course from '../engine/course.js';
import { createTerminal } from './terminal.js';
import { createEditor } from './editor.js';

const SAVE = 'production-kurz';
const HOW = 'Vlevo terminál, vpravo výklad. Každý krok řekne, co a proč, ukáže příkaz a potom vysvětlí, co ti terminál vypsal. Na konci lekce si to zkusíš bez nápovědy.';

const outside = ({ title, url }, label = 'Dokumentace: ') => h('a', { class: 'doc', href: url, target: '_blank', rel: 'noopener noreferrer' }, `${label}${title}`, h('span', { 'aria-hidden': 'true' }, ' ↗'), h('span', { class: 'sr-only' }, ' (otevře se v nové kartě)'));

export function createCourse({ storage, newSeed, onSaved }) {
  let S = course.restore(storage.get(SAVE) ?? '', newSeed());
  let asked = null; // na které tlačítko se kurz ptá podruhé, než zahodí rozdělanou lekci
  let shown = '';
  let advised = null;

  function act(change) {
    const events = change() ?? [];
    asked = null;
    onSaved(storage.set(SAVE, course.serialize(S)));
    paint();
    if (events.length) live.textContent = events.map(({ title }) => `Hotovo: ${title}.`).join(' ');
  }
  const terminal = createTerminal({
    act, rules: course, id: 'kurz', name: 'Terminál kurzu', onEditor: () => editor.open(S),
    extras: () => course.view(S).windows.map(({ host, active, busy }, index) => h('button', {
      type: 'button', class: active ? 'on' : '', 'data-key': `win-${index + 1}`, 'aria-pressed': String(active), disabled: S.mode?.type === 'ask' && !active,
      title: S.mode?.type === 'ask' && !active ? 'Nejdřív odpověz na dotaz, nebo ho zruš Ctrl+C.' : null,
      onclick: () => { act(() => course.switchWindow(S, index)); terminal.focus(); },
    }, `okno ${index + 1}: ${host}${busy ? ` (${busy})` : ''}`)),
  });
  const editor = createEditor({
    act, rules: course, id: 'kurz-editor', onClose: () => terminal.focus(), pasteLabel: 'Vložit obsah z kroku',
    solutionFor: (path) => course.wantedText(S, path),
    guide: () => {
      const { step } = course.view(S);
      return step && !step.goals.length ? { lines: step.then, text: step.file?.text } : null;
    },
  });
  const panel = h('section', { class: 'panel course', 'aria-label': 'Kurz' });
  const desk = h('div', { class: 'course-desk' }, terminal.root, panel);
  const overview = h('div', { class: 'view course-overview' });
  const place = h('div', { class: 'course-place' });
  const live = h('p', { class: 'sr-only', role: 'status' }); // splněný krok ukáže panel, čtečka ho ohlásí tudy
  const root = h('div', { class: 'course-root' }, place, live);

  const button = (label, key, onclick, kind = 'secondary') => h('button', { type: 'button', class: kind, 'data-key': key, onclick }, label);
  /** Tlačítko, které zahodí rozdělanou lekci. Napoprvé jen řekne, co se stane. */
  function risky(label, key, change, kind) {
    const { topics, topic } = course.view(S);
    const busy = topics.find(({ now }) => now);
    const warning = busy?.id === topic ? 'Rozdělaná lekce se zahodí. Opravdu?' : `Zahodí se rozdělaná lekce ${busy?.now.number} z tématu ${busy?.title}. Opravdu?`;
    return button(busy && asked === key ? warning : label, key, () => {
      if (busy && asked !== key) {
        asked = key;
        paint();
      } else enter(change);
    }, kind);
  }
  const open = (id) => () => {
    S = course.openLesson(S, id);
    shown = '';
    return [];
  };
  /** Lekce se otevírá rovnou do terminálu, ať se dá hned psát. */
  function enter(change) {
    act(change);
    terminal.focus();
  }
  /** Přehled tématu, bez `id` výběr témat. */
  function go(id) {
    act(() => course.showTopic(S, id));
    overview.querySelector('button')?.focus({ preventScroll: true });
  }

  function topicsView(view) {
    return [
      h('header', { class: 'view-head' }, h('h1', {}, 'Kurz krok za krokem'), h('p', { class: 'lead' }, HOW),
        h('p', { class: 'comment' }, 'Všechno je simulované a rozehrané mise zůstanou, jak jsou.')),
      h('ol', { class: 'lessons' }, view.topics.map((topic) => h('li', { class: `panel ${topic.now ? 'now' : topic.done === topic.total ? 'done' : ''}` },
        h('span', { class: 'lesson-number' }, topic.done === topic.total ? '✓' : `${topic.done}/${topic.total}`),
        h('div', {}, h('h2', {}, topic.title), h('p', {}, topic.about), h('p', { class: 'comment' }, `Hotové lekce: ${topic.done} z ${topic.total}.${topic.now ? ` Rozdělaná je ${topic.now.number}: ${topic.now.title}.` : ''}`)),
        h('button', { type: 'button', class: topic.now ? 'primary' : 'secondary', 'data-key': `topic-${topic.id}`, 'aria-label': `Otevřít téma ${topic.title}`, onclick: () => go(topic.id) }, 'Otevřít téma'))))];
  }

  function overviewView(view) {
    return [
      h('header', { class: 'view-head' }, button('Výběr témat', 'topics', () => go(null), 'plain'), h('h1', {}, view.course), h('p', { class: 'lead' }, HOW),
        h('p', { class: 'comment' }, `${view.overview} Rozehrané mise zůstanou, jak jsou.`)),
      h('ol', { class: 'lessons' }, view.lessons.map((lesson) => h('li', { class: `panel ${lesson.state}` },
        h('span', { class: 'lesson-number' }, lesson.state === 'done' ? '✓' : lesson.number),
        h('div', {}, h('h2', {}, lesson.title), h('p', {}, lesson.about), lesson.helped ? h('p', { class: 'comment' }, 'Úkol na konci hotový s ukázaným postupem.') : null),
        lesson.state === 'now' ? button(S.course.step ? 'Pokračovat' : 'Začít', `open-${lesson.id}`, () => enter(() => course.resume(S)), 'primary')
          : risky(lesson.state === 'done' ? 'Projít znovu' : lesson.ahead ? 'Začít' : 'Otevřít', `open-${lesson.id}`, open(lesson.id), lesson.ahead ? 'primary' : 'secondary')))),
      h('section', { class: 'panel all-docs' }, h('h2', {}, 'Celá dokumentace'), h('p', { class: 'comment' }, 'Otevře se v nové kartě, kurz tu počká.'), h('ul', { class: 'sources' }, view.sources.map((source) => h('li', {}, outside(source, '')))))];
  }

  const seenView = (view) => (view.just.length ? h('section', { class: 'seen' }, h('h3', {}, 'Co právě vidíš'),
    view.just.map(({ title, result, link }) => h('div', {}, view.just.length > 1 ? h('b', {}, title) : null, h('p', {}, rich(result)), outside(link)))) : null);

  function goalsView({ goals, help }, view) {
    return [h('ul', { class: 'goals' }, goals.map(({ text, met }) => h('li', { class: met ? 'on' : '' }, h('i', { 'aria-hidden': 'true' }, met ? '✓' : '○'), h('span', {}, rich(text), h('span', { class: 'sr-only' }, met ? ' (splněno)' : ' (zatím ne)'))))),
      help ? h('ol', { class: 'howto-steps' }, help.map(({ code, text }) => { const [first, ...rest] = text.split('\n'); return h('li', {}, h('code', {}, code), h('p', {}, rich(first)), rest.length ? h('pre', {}, rest.join('\n')) : null); })) : null,
      h('div', { class: 'actions' },
        help ? null : button('Ukaž mi postup', 'help', () => act(() => course.showHelp(S))),
        button('Začít úkol znovu', 'retry', () => enter(() => course.retryTask(S)))),
      help ? h('p', { class: 'comment' }, 'U lekce zůstane poznámka, že jsi postup viděl.') : view.helped ? null : h('p', { class: 'comment' }, 'Příkazy tu schválně nejsou. Když si je ukážeš, u lekce zůstane poznámka.')];
  }

  const stepView = (view, step) => h('section', { class: 'lesson-step', 'aria-current': 'step' },
    h('h3', {}, step.title), h('p', {}, rich(step.why)),
    step.elsewhere ? h('p', { class: 'nudge' }, rich(step.elsewhere)) : null,
    step.command ? [
      h('p', { class: 'write' }, 'Napiš do terminálu'), h('pre', { class: 'command' }, step.command),
      h('dl', { class: 'parts' }, step.parts.map(({ code, text }) => [h('dt', {}, h('code', {}, code)), h('dd', {}, rich(text))])),
    ] : null,
    step.then.length ? h('ul', { class: 'then' }, step.then.map((text) => h('li', {}, rich(text)))) : null,
    step.file ? h('div', { class: 'file' }, h('p', { class: 'write' }, 'Obsah souboru ', h('code', {}, step.file.path)), h('pre', {}, step.file.text)) : null,
    step.goals.length ? goalsView(step, view) : null,
    h('p', { class: 'trouble', role: 'status' }, view.advice ? [h('b', {}, 'Co se stalo: '), rich(view.advice)] : ''),
    step.done ? h('p', { class: 'comment' }, 'Hotovo, až: ', rich(step.done), '.') : null,
    outside(step.link));

  const doneView = (view) => h('section', { class: 'lesson-step' },
    h('h3', {}, `Lekce ${view.lesson.number} je hotová`), h('ul', { class: 'summary' }, view.lesson.summary.map((text) => h('li', {}, rich(text)))),
    view.helped ? h('p', { class: 'comment' }, 'Závěrečný úkol jsi dodělal s ukázaným postupem. Zkus si ho někdy bez něj.') : null,
    h('div', { class: 'actions' },
      view.next ? button(`Lekce ${view.next.number}: ${view.next.title}`, 'next', () => enter(open(view.next.id)), 'primary') : button('Výběr témat', 'next', () => go(null), 'primary'),
      button('Přehled lekcí', 'overview-end', () => go(view.topic))));

  function panelView(view) {
    const { lesson, steps, step } = view;
    return [
      h('header', { class: 'course-head' }, h('span', { class: 'comment acid' }, `// ${view.course}, lekce ${lesson.number} z ${view.lessons.length}`),
        h('div', {}, button('Přehled lekcí', 'overview', () => go(view.topic), 'plain'), risky('Od začátku', 'again', open(lesson.id), 'plain')),
        h('h2', {}, lesson.title), h('p', { class: 'comment' }, view.finished ? `Všech ${steps.length} kroků hotových` : `Krok ${S.course.step + 1} z ${steps.length}`)),
      S.course.step === 0 ? h('p', { class: 'setup' }, h('b', {}, 'Co máš připravené: '), rich(lesson.setup)) : null,
      seenView(view), step ? stepView(view, step) : doneView(view),
      h('details', { class: 'all-steps' }, h('summary', {}, 'Všechny kroky lekce'),
        S.course.step ? h('p', { class: 'setup' }, h('b', {}, 'Na začátku: '), rich(lesson.setup)) : null,
        h('ol', { class: 'steps' }, steps.map((one) => h('li', { class: `step ${one.state === 'done' ? 'done' : one.state === 'now' ? '' : 'later'}` },
          one.state === 'done' ? h('details', {}, h('summary', {}, one.title), h('p', {}, rich(one.result)), outside(one.link)) : h('span', {}, one.title)))))];
  }

  function paint() {
    const view = course.view(S);
    if (!view.opened) {
      place.replaceChildren(overview);
      swap(overview, view.topic ? overviewView(view) : topicsView(view));
      return;
    }
    if (!desk.isConnected) place.replaceChildren(desk);
    const all = panel.querySelector('.all-steps')?.open;
    swap(panel, panelView(view));
    if (all) panel.querySelector('.all-steps').open = true;
    const now = `${view.lesson.id}.${S.course.step}`;
    if (now !== shown) panel.scrollTop = 0;
    else if (view.advice && view.advice !== advised) panel.querySelector('.trouble').scrollIntoView({ block: 'nearest' });
    shown = now;
    advised = view.advice;
    terminal.paint(S);
  }

  return {
    root, editor, SAVE,
    show() { paint(); if (S.course.opened) terminal.focus(); },
    openTopic: go,
    /** Druhé okno prohlížeče kurz posunulo dál. */
    adopt(text) {
      S = course.restore(text, S.seed);
      editor.adopt(S);
      if (root.isConnected) paint();
    },
  };
}
