// Terminál: výstup, vstupní řádek, historie, doplňování a klávesové zkratky.
import { h, swap } from './dom.js';
import * as game from '../engine/game.js';

/** Barva řádku podle toho, co znamená. Skutečné nástroje ji mívají taky. */
export function tone(line) {
  if (/^(fatal|error|ERROR)|\[ERROR\]|\[emerg\]|Permission denied|command not found|No such file|No space left|UNREACHABLE|FAILED|refused|timed out/.test(line)) return 'bad';
  if (/^changed: /.test(line)) return 'changed';
  if (/^(ok: |PLAY RECAP)|\| SUCCESS|test is successful|^\{"status":"ok"/.test(line)) return 'good';
  if (/^(TASK|PLAY|RUNNING HANDLER) /.test(line)) return 'head';
  return '';
}

const promptParts = ({ user, host, place }) => [
  h('span', { class: `who ${host === 'notebook' ? '' : 'remote'}` }, `${user}@${host}`), ':', h('span', { class: 'place' }, place), '$ ',
];

/** Příkazy hry, které se zrovna hodí. */
const STAGE_HINT = {
  intro: 'Misi spustíš příkazem start.',
  done: 'Další misi otevře příkaz dalsi, noc pustí spat.',
  free: 'Noc pustí příkaz spat.',
};

/** Na co terminál čeká místo příkazu: otisk serveru v misi, nebo dotaz programu v kurzu. */
export const asks = (S) => ['hostkey', 'ask'].includes(S.mode?.type);

/** Rada pod řádkem: co se v téhle fázi hodí, nebo proč terminál zrovna nebere příkazy. */
export function hintOf(S) {
  const stage = S.course ? '' : STAGE_HINT[S.stage] ?? '';
  if (!S.mode) return stage;
  if (S.mode.kind === 'secret') return 'Heslo se při psaní neukazuje. Napiš ho a potvrď Enterem.';
  if (S.mode.capture) return 'tcpdump poslouchá a drží tohle okno. Ukončíš ho Ctrl+C, pracovat můžeš v druhém okně.';
  if (S.mode.type === 'hold') return 'Tunel je otevřený a drží tohle okno. Zavře ho Ctrl+C, pracovat můžeš v druhém okně.';
  return S.mode.type === 'app' ? `Hra běží na popředí a drží ti terminál, ukončí ji Ctrl+C. ${stage}` : '';
}

/** `rules` jsou pravidla, podle kterých terminál jede: mise (game.js), nebo kurz (course.js). `extras` přidá tlačítka do hlavičky. */
export function createTerminal({ act, onEditor, rules = game, id = 'term', name = 'Terminál', extras = () => null }) {
  let S;
  let back = 0;
  let draft = '';
  let offers = [];
  let refused = false;
  let hidden = false;
  const log = h('div', { class: 'term-log', role: 'log', 'aria-label': 'Výstup terminálu', tabindex: 0 });
  const label = h('label', { class: 'term-prompt', for: `${id}-input` });
  const input = h('textarea', {
    id: `${id}-input`, rows: 1, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', enterkeyhint: 'send', 'aria-describedby': `${id}-help`,
  });
  const hint = h('div', { class: 'term-hint', 'aria-live': 'polite' });
  const line = h('div', { class: 'term-line' }, label, input);
  const screen = h('div', { class: 'term-screen', onclick: () => { if (!window.getSelection()?.toString()) input.focus(); } }, log, line, hint);

  const grow = () => {
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  };
  const set = (text) => {
    input.value = text;
    grow();
    input.setSelectionRange(text.length, text.length);
  };
  const reset = () => {
    back = 0;
    draft = '';
    offers = [];
    refused = false;
    set('');
  };
  const bottom = () => { screen.scrollTop = screen.scrollHeight; };

  function submit() {
    const text = input.value;
    const asked = asks(S);
    if (!asked && !rules.accepts(S, text)) {
      refused = true;
      paintHint();
      return;
    }
    reset();
    act(() => (asked ? rules.answer(S, text) : rules.run(S, text)));
    if (S.mode?.type === 'editor') onEditor();
    bottom();
  }
  const interrupt = () => {
    if (asks(S) || ['app', 'hold'].includes(S.mode?.type)) act(() => rules.interrupt(S));
    reset();
    paint();
    input.focus();
  };
  const browse = (step) => {
    const list = S.history;
    if (!list.length) return;
    if (!back) draft = input.value;
    back = Math.max(0, Math.min(list.length, back + step));
    set(back ? list[list.length - back] : draft);
  };
  const tab = () => {
    const done = rules.complete(S, input.value);
    set(done.line);
    offers = done.options;
    paintHint();
  };

  input.addEventListener('input', () => { offers = []; refused = false; grow(); paintHint(); });
  input.addEventListener('keydown', (event) => {
    const single = !input.value.includes('\n');
    const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    } else if (event.key === 'ArrowUp' && single && !S.mode) {
      event.preventDefault();
      browse(1);
    } else if (event.key === 'ArrowDown' && single && !S.mode) {
      event.preventDefault();
      browse(-1);
    } else if (event.key === 'Tab' && !event.shiftKey && input.value && !S.mode) {
      event.preventDefault(); // v prázdném řádku Tab dál přechází na další prvek stránky
      tab();
    } else if (ctrl && event.key.toLowerCase() === 'c' && input.selectionStart === input.selectionEnd) {
      event.preventDefault();
      interrupt();
    } else if (ctrl && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      act(() => { S.term = []; });
    } else if (ctrl && event.key.toLowerCase() === 'd' && !input.value && !S.mode) {
      event.preventDefault();
      act(() => rules.run(S, 'exit'));
    } else if (event.key === 'Escape') {
      offers = [];
      paintHint();
    }
  });

  const quick = h('div', { class: 'term-keys' },
    h('button', { type: 'button', 'data-key': 'k-tab', onclick: () => { if (!S.mode) tab(); input.focus(); } }, 'Tab'),
    h('button', { type: 'button', 'data-key': 'k-up', 'aria-label': 'Předchozí příkaz', onclick: () => { if (!S.mode) browse(1); input.focus(); } }, '↑'),
    h('button', { type: 'button', 'data-key': 'k-down', 'aria-label': 'Následující příkaz', onclick: () => { if (!S.mode) browse(-1); input.focus(); } }, '↓'),
    h('button', { type: 'button', 'data-key': 'k-c', onclick: interrupt }, 'Ctrl+C'));
  const title = h('span', { class: 'panel-title' });
  const more = h('span', { class: 'term-extras' });
  const help = h('p', { id: `${id}-help`, class: 'sr-only' }, 'Enter spustí příkaz, šipky procházejí historii, tabulátor doplňuje, Ctrl+C ukončí běžící program. Seznam příkazů vypíše help.');
  const root = h('section', { class: 'panel terminal', 'aria-label': name }, h('header', { class: 'panel-head' }, title, more, quick), help, screen);

  function paintHint() {
    hint.textContent = offers.length ? offers.slice(0, 24).join('   ') + (offers.length > 24 ? '   …' : '') : `${refused ? 'Tenhle příkaz by teď nikdo nepřečetl. ' : ''}${hintOf(S)}`;
  }

  function paint() {
    const mode = S.mode?.type;
    title.textContent = mode === 'app' ? `${S.mode.host}: hra běží na popředí` : `terminál: ${S.shell.at(-1).host}`;
    swap(log, S.term.map((row) => h('div', { class: `row ${row.k}` },
      row.p ? promptParts(row.p) : null,
      row.k === 'cmd' ? h('span', { class: 'typed' }, row.s)
        : row.s.replace(/\n$/, '').split('\n').map((text) => h('span', { class: `text ${tone(text)}` }, `${text}\n`)))));
    if (asks(S)) label.replaceChildren(S.mode.prompt);
    else label.replaceChildren(...(mode ? [''] : promptParts(game.prompt(S))));
    line.classList.toggle('busy', ['app', 'hold'].includes(mode));
    // Rozepsané heslo se nesmí odkrýt, když dotaz zmizí jinak než odpovědí, třeba začátkem lekce znovu.
    if (hidden && S.mode?.kind !== 'secret') reset();
    hidden = S.mode?.kind === 'secret';
    line.classList.toggle('hidden-text', hidden);
    more.replaceChildren(...[extras(S)].flat().filter(Boolean));
    paintHint();
    bottom();
  }

  return {
    root,
    paint(state) { S = state; paint(); },
    /** Vloží příkaz do řádku. Spustí ho až hráč. */
    insert(text) {
      set(text);
      offers = [];
      paintHint();
      input.focus();
      root.scrollIntoView({ block: 'nearest' });
    },
    focus: () => input.focus({ preventScroll: true }),
    focused: () => document.activeElement === input,
  };
}
