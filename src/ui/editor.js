// Editor souborů. Otevírá ho příkaz nano, ukládá do falešného souborového systému.
import { h, rich } from './dom.js';
import * as game from '../engine/game.js';

const GONE = 'Druhé okno zrovna používá terminál samo, nebo tenhle server zmizel. Uložit nejde, text si zkopíruj.';

/** `rules` jsou pravidla mise, nebo kurzu. `guide` vrátí { text, lines }: co má v souboru být, ukáže se to nad ním. */
export function createEditor({ act, solutionFor, onClose, rules = game, id = 'editor', pasteLabel = 'Vložit řešení z nápovědy', guide = () => null }) {
  let S;
  let lastMode;
  let lost = false; // druhé okno vzalo souboru místo, kam uložit
  const title = h('h2', { class: 'panel-title', id: `${id}-title` });
  const hintBox = h('div', { class: 'editor-guide', hidden: true });
  const area = h('textarea', { class: 'editor-area', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-labelledby': `${id}-title`, 'aria-describedby': `${id}-help` });
  const status = h('p', { class: 'editor-status', role: 'status' });
  const paste = h('button', { type: 'button', class: 'secondary', onclick: () => { area.value = solutionFor(S.mode.path); area.focus(); say('Vloženo. Přečti si to a pak ulož.'); } }, pasteLabel);
  const ask = h('div', { class: 'editor-ask', hidden: true },
    h('span', {}, 'Máš neuložené změny.'),
    h('button', { type: 'button', class: 'primary', onclick: () => { if (save()) close(); } }, 'Uložit a zavřít'),
    h('button', { type: 'button', class: 'secondary', onclick: () => close() }, 'Zahodit'));
  const dialog = h('dialog', { class: 'editor', 'aria-labelledby': `${id}-title` },
    h('header', { class: 'panel-head' }, title), hintBox,
    area, ask,
    h('footer', { class: 'editor-foot' },
      h('p', { id: `${id}-help`, class: 'comment' }, 'Ctrl+S uloží, Ctrl+X nebo Esc zavře, tabulátor vloží dvě mezery.'), status,
      h('div', { class: 'actions' },
        paste,
        h('button', { type: 'button', class: 'secondary', onclick: () => leave() }, 'Zavřít'),
        h('button', { type: 'button', class: 'primary', onclick: () => save() }, 'Uložit'))));

  const say = (text, bad = false) => {
    status.textContent = text;
    status.classList.toggle('bad', bad);
  };
  const dirty = () => lost || (!S.mode.readonly && area.value.replace(/\n$/, '') !== S.mode.content.replace(/\n$/, ''));

  function save() {
    if (lost) {
      say(GONE, true);
      return false;
    }
    const error = rules.saveFile(S, area.value);
    if (error) say(error, true);
    else {
      say('Uloženo.');
      act(() => []);
    }
    return !error;
  }
  function close() {
    dialog.close();
    lost = false;
    act(() => rules.closeEditor(S));
    onClose();
  }
  function leave() {
    if (dirty()) {
      ask.hidden = false;
      ask.querySelector('button').focus();
    } else close();
  }

  dialog.addEventListener('cancel', (event) => { event.preventDefault(); leave(); });
  dialog.addEventListener('keydown', (event) => {
    if (!event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 's' || key === 'o') { event.preventDefault(); save(); }
    if (key === 'x' && area.selectionStart === area.selectionEnd) { event.preventDefault(); leave(); }
  });
  area.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey) return;
    event.preventDefault();
    area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end');
  });
  area.addEventListener('input', () => { ask.hidden = true; });

  return {
    root: dialog,
    unsaved: () => dialog.open && dirty(),
    /** Druhé okno uložilo nový stav. Co je rozepsané, zůstává. Co hráč ještě nezměnil, se načte znovu. */
    adopt(state) {
      if (!dialog.open) return;
      const touched = dirty();
      const mode = lost ? lastMode : S.mode;
      const { gone, changed } = game.reopenEditor(state, mode);
      S = state;
      lost = Boolean(gone);
      lastMode = lost ? mode : S.mode;
      if (lost) say(GONE, true);
      else if (changed && !touched) {
        area.value = S.mode.content;
        say('Soubor mezitím změnilo druhé okno, tady je jeho nová podoba.');
      } else if (changed) say('Soubor mezitím změnilo druhé okno. Uložením jeho změnu přepíšeš.', true);
    },
    open(state) {
      S = state;
      lost = false;
      const { host, path, content, isNew, readonly } = S.mode;
      title.textContent = `${host}:${path}`;
      area.value = content;
      area.readOnly = Boolean(readonly);
      ask.hidden = true;
      paste.hidden = !solutionFor(path) || Boolean(readonly);
      const help = guide(path);
      hintBox.hidden = !help;
      hintBox.replaceChildren(...(help ? [...help.lines.map((line) => h('p', {}, rich(line))), help.text ? h('pre', {}, help.text) : ''] : []));
      say(readonly ? 'Jen pro čtení. Na úpravu potřebuješ sudo nano.' : isNew ? 'Nový soubor.' : '', Boolean(readonly));
      dialog.showModal();
      area.focus();
      area.setSelectionRange(0, 0);
      area.scrollTop = 0;
    },
  };
}
