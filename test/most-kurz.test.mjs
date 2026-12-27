import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Most } from '../most/most.js';
import { COURSES } from '../src/content/courses.js';
import { hrac } from './kurz-3d.mjs';

const slozka = mkdtempSync(join(tmpdir(), 'kurz-'));
after(() => rmSync(slozka, { recursive: true }));
let kolik = 0;
const soubor = () => join(slozka, `${kolik += 1}`, 'postup.json');
const vedle = (kam) => kam.replace('.json', '-kurz.json');
const rekni = (most, co, dalsi = {}) => {
  const o = most.vyrid({ kde: 'kurz', co, ...dalsi });
  assert.equal(o.ok, true, o.chyba);
  return o;
};
const LEKCE = COURSES[0].lessons;

test('všech devět lekcí jde projít přes most jen podle textu a hra vedle se nezmění', async () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  assert.equal(most.vyrid({ co: 'start' }).ok, true);
  const hra = readFileSync(kam, 'utf8');
  let hotovo = [];
  const posli = (co, dalsi) => {
    const o = rekni(most, co, dalsi);
    assert.equal(o.odmitnuto, undefined, `${co} ${JSON.stringify(dalsi)}`);
    assert.equal(o.udalosti, undefined, 'za kurz se v bytě nic nepočítá');
    assert.equal(o.stav, undefined);
    hotovo.push(...(o.splneno ?? []));
    return o;
  };
  const stav = async () => rekni(most, 'stav').kurz;
  const ten = hrac({
    stav, okno: async (n) => posli('okno', { okno: n - 1 }), postup: async () => posli('postup'),
    pis: async (text) => posli((await stav()).terminal.otazka === null ? 'radek' : 'odpoved', { text }),
    async uloz(text) {
      assert.equal(posli('uloz_soubor', { text }).chyba_souboru, null);
      posli('zavri_editor');
    },
  });
  assert.equal((await stav()).otevreno, false, 'napoprvé je vidět přehled lekcí');
  posli('pokracuj');
  for (const [i, lekce] of LEKCE.entries()) {
    assert.equal((await stav()).ted.nazev, lekce.title);
    hotovo = [];
    await ten.lesson();
    assert.deepEqual(hotovo.filter(({ druh }) => druh === 'krok').map(({ nazev }) => nazev), lekce.steps.map(({ title }) => title));
    assert.equal(hotovo.at(-1).druh, 'lekce');
    const { dalsi, hotova, ted } = await stav();
    assert.ok(hotova && ted.shrnuti.length > 0);
    assert.equal(dalsi?.id, LEKCE[i + 1]?.id);
    if (dalsi) posli('lekce', { id: dalsi.id });
  }
  assert.ok((await stav()).lekce.every(({ stav: jaky }) => jaky === 'hotovo'));
  assert.equal(readFileSync(kam, 'utf8'), hra);
  assert.equal(most.vyrid({ co: 'stav' }).stav.mise.faze, 'run');
});

test('kurz se ukládá zvlášť, jen pro vlastníka a jde dál tam, kde skončil', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  rekni(most, 'pokracuj');
  rekni(most, 'radek', { text: 'cat poznamky.txt' });
  rekni(most, 'radek', { text: 'ssh deploy@203.0.113.11' });
  assert.equal(existsSync(kam), false, 'postup hry kurz nezakládá');
  assert.equal(statSync(vedle(kam)).mode & 0o777, 0o600);
  const { kurz } = rekni(new Most(kam, 1), 'stav');
  assert.match(kurz.terminal.otazka, /continue connecting/);
  assert.equal(kurz.kroky.filter(({ stav }) => stav === 'hotovo').length, 2);
  assert.equal(new Most(kam, 1).vyrid({ co: 'nova_hra' }).ok, true);
  assert.equal(rekni(new Most(kam, 1), 'stav').kurz.kroky[1].stav, 'hotovo', 'nová hra kurz nechá');
});

test('heslo se nedostane do dat pro obrazovku ani na disk', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  rekni(most, 'pokracuj');
  rekni(most, 'radek', { text: 'ssh deploy@203.0.113.11' });
  assert.equal(rekni(most, 'odpoved', { text: 'yes' }).kurz.terminal.tajne, true);
  const o = rekni(most, 'odpoved', { text: 'tajne-slovo-99' });
  assert.match(o.kurz.rada, /Heslo účtu nesedělo/);
  assert.ok(!JSON.stringify(o).includes('tajne-slovo') && !readFileSync(vedle(kam), 'utf8').includes('tajne-slovo'));
});

test('poškozený kurz zůstane vedle, začne znovu a hra jede dál', () => {
  const kam = soubor();
  rekni(new Most(kam, 1), 'pokracuj');
  writeFileSync(vedle(kam), '{"půlka');
  const most = new Most(kam, 1);
  const { kurz } = rekni(most, 'pokracuj');
  assert.match(kurz.terminal.radky.at(-1).casti[0].text, /nejde načíst/);
  const stranou = readdirSync(join(kam, '..')).find((jmeno) => jmeno.includes('necitelny'));
  assert.equal(readFileSync(join(kam, '..', stranou), 'utf8'), '{"půlka');
  chmodSync(vedle(kam), 0o000);
  const dalsi = new Most(kam, 1);
  if (process.getuid?.() !== 0) assert.equal(dalsi.vyrid({ kde: 'kurz', co: 'stav' }).ok, false);
  assert.equal(dalsi.vyrid({ co: 'start' }).ok, true, 'nečitelný kurz nesmí zastavit hru');
  chmodSync(vedle(kam), 0o600);
});

test('chybný dotaz kurz nezmění a druhá hra ho nepřepíše', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  rekni(most, 'pokracuj');
  const druha = new Most(kam, 1);
  rekni(druha, 'stav');
  rekni(most, 'radek', { text: 'cat poznamky.txt' });
  const pred = readFileSync(vedle(kam), 'utf8');
  for (const dotaz of [{ co: 'nesmysl' }, { co: 'lekce', id: 'constructor' }, { co: 'radek', text: 5 }, { co: 'okno', okno: 7 }, {}]) most.vyrid({ kde: 'kurz', ...dotaz });
  assert.equal(readFileSync(vedle(kam), 'utf8'), pred);
  assert.match(druha.vyrid({ kde: 'kurz', co: 'lekce', id: LEKCE[2].id }).chyba, /jiná spuštěná hra/);
  assert.equal(readFileSync(vedle(kam), 'utf8'), pred);
});

test('program v okně odmítne běžný příkaz, Ctrl+C zavře jen tunel a okna jdou přepnout', () => {
  const most = new Most(soubor(), 1);
  rekni(most, 'pokracuj');
  rekni(most, 'radek', { text: 'ssh -N -L 8080:127.0.0.1:80 deploy@203.0.113.11' });
  rekni(most, 'odpoved', { text: 'yes' });
  const { kurz } = rekni(most, 'odpoved', { text: 'vlak-mlha-42' });
  assert.equal(kurz.terminal.rezim, 'hold');
  assert.equal(rekni(most, 'radek', { text: 'ls' }).odmitnuto, true);
  assert.deepEqual(rekni(most, 'okno', { okno: 1 }).kurz.okna.map(({ aktivni, tunel }) => [aktivni, tunel]), [[false, true], [true, false]]);
  assert.equal(rekni(most, 'radek', { text: 'okno 1' }).kurz.okna[0].aktivni, true);
  assert.equal(rekni(most, 'preruseni').kurz.terminal.rezim, null);
});
