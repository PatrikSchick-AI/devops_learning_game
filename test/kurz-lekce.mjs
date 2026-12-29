// Pomůcky pro testy lekcí: kurz spuštěný přímo nad pravidly, bez webu a bez 3D hry.
import assert from 'node:assert/strict';
import * as course from '../src/engine/course.js';
import { createPlayer } from './kurz-hrac.mjs';

export const termText = (S) => S.term.map((row) => `${row.p ? `${row.p.user}@${row.p.host}:${row.p.place}$ ` : ''}${row.s}${row.s.endsWith('\n') ? '' : '\n'}`).join('');
export const start = (id, seed = 7) => ({ S: course.startLesson(id, { seed }) });

/** Obrazovka přímo nad pravidly. Stav se po každé akci uloží a načte, jako kdyby hráč pokaždé zavřel hru. */
export function screenOf(box, { reload = true } = {}) {
  const done = () => { if (reload && box.S.mode?.type !== 'editor') box.S = course.restore(course.serialize(box.S), 1); };
  return {
    view: () => course.view(box.S), term: () => termText(box.S),
    asking: () => (box.S.mode?.type === 'ask' ? { prompt: box.S.mode.prompt, secret: box.S.mode.kind === 'secret' } : null),
    editing: () => (box.S.mode?.type === 'editor' ? box.S.mode : null),
    type: (text) => { if (box.S.mode?.type === 'ask') course.answer(box.S, text); else course.run(box.S, text); done(); },
    save: (text) => { assert.equal(course.saveFile(box.S, text), null); course.closeEditor(box.S); done(); },
    window: (n) => { course.switchWindow(box.S, n - 1); done(); },
    help: () => { course.showHelp(box.S); done(); },
  };
}

/** Lekce otevřená rovnou na závěrečném úkolu. */
export async function atTask(id) {
  const box = start(id);
  const screen = screenOf(box);
  const player = createPlayer(screen);
  await player.lesson(() => { throw new Error('dost'); }).catch((error) => { if (error.message !== 'dost') throw error; });
  assert.ok(course.isTask(box.S));
  return { box, screen, player, met: () => course.view(box.S).step.goals.map(({ met }) => met) };
}

/** Napíše řádky za sebou rovnou do terminálu. Pole je obsah souboru otevřeného v editoru. */
export function type(S, ...lines) {
  for (const line of lines) {
    if (Array.isArray(line)) { assert.equal(course.saveFile(S, line[0]), null); course.closeEditor(S); } else if (S.mode?.type === 'ask') course.answer(S, line); else course.run(S, line);
    assert.doesNotMatch(S.course.advice ?? '', /undefined|null|NaN|\[object/, 'rada nesmí ukázat díru v programu');
  }
  return S;
}
/** Co terminál na jeden řádek vypsal. */
export const output = (S, line) => { const before = termText(S).length; type(S, line); return termText(S).slice(before).replace(/^.*\$ .*\n/m, ''); };

/** Lekce dovedená podle kroků až ke kroku `id`. */
export async function atStep(lesson, id) {
  const box = start(lesson);
  const screen = screenOf(box);
  const halted = new Error('dost');
  const guard = (act) => (...given) => { if (course.view(box.S).step?.id === id && !box.S.mode) throw halted; return act(...given); };
  await createPlayer({ ...screen, type: guard(screen.type) }).lesson().catch((error) => { if (error !== halted) throw error; });
  assert.equal(course.view(box.S).step.id, id);
  return box.S;
}
