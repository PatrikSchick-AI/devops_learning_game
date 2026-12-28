// Hráč kurzu pro 3D hru: čte data, která počítač ve hře kreslí, a píše přes `ruce`.
//   stav()  co je v kurzu na obrazovce    pis(t)  napíše řádek      uloz(t)  uloží a zavře editor
//   okno(n) přepne okno terminálu         postup()  ukáže postup
// Spuštěný sám (node test/kurz-3d.mjs) mluví po řádcích JSON se zkouškou v Godotu, která za něj opravdu tiskne klávesy a kliká.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createPlayer } from './kurz-hrac.mjs';

const vystup = ({ terminal }) => terminal.radky.map(({ vyzva, casti }) => `${vyzva ? `${vyzva.user}@${vyzva.host}:${vyzva.place}$ ` : ''}${casti.map(({ text }) => text).join('\n')}`).join('\n');

export function hrac(ruce) {
  return createPlayer({
    async view() {
      const { hotova, rada, ted, krok } = await ruce.stav();
      return {
        finished: hotova, advice: rada, lesson: { id: ted.id, setup: ted.pripraveno },
        step: krok && {
          id: krok.id, title: krok.nazev, why: krok.proc, command: krok.prikaz, parts: krok.casti.map(({ kod, text }) => ({ code: kod, text })), then: krok.potom,
          file: krok.soubor && { path: krok.soubor.cesta, text: krok.soubor.text }, goals: krok.ukoly.map(({ text, ma }) => ({ text, met: ma })),
          help: krok.postup && krok.postup.map(({ kod, text }) => ({ code: kod, text })), window: krok.jinde ? krok.okno : null,
        },
      };
    },
    term: async () => vystup(await ruce.stav()),
    async asking() {
      const { terminal } = await ruce.stav();
      return terminal.otazka === null ? null : { prompt: terminal.otazka, secret: terminal.tajne };
    },
    async editing() {
      const { editor } = await ruce.stav();
      return editor && { path: editor.cesta, content: editor.obsah };
    },
    type: ruce.pis, save: ruce.uloz, window: ruce.okno, help: ruce.postup,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const radky = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const rekni = async (co, text = '') => {
    process.stdout.write(`${JSON.stringify({ co, text: String(text) })}\n`);
    return JSON.parse((await radky.next()).value);
  };
  const ten = hrac({ stav: () => rekni('stav'), pis: (t) => rekni('pis', t), uloz: (t) => rekni('uloz', t), okno: (n) => rekni('okno', n), postup: () => rekni('postup') });
  try {
    do {
      const videl = await ten.lesson();
      assert.ok(videl.length > 1);
    } while (await rekni('dalsi'));
    await rekni('konec');
  } catch (error) {
    await rekni('chyba', error.message);
  }
  process.exit(0);
}
