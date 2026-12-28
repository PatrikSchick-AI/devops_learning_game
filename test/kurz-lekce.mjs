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
