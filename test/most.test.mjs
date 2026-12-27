import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Most } from '../most/most.js';
import { MISSIONS } from '../src/content/missions.js';

const slozka = mkdtempSync(join(tmpdir(), 'most-'));
after(() => rmSync(slozka, { recursive: true }));
let kolik = 0;
const soubor = () => join(slozka, `${kolik += 1}`, 'postup.json');
const rekni = (most, co, dalsi = {}) => {
  const o = most.vyrid({ co, ...dalsi });
  assert.equal(o.ok, true, o.chyba);
  return o;
};

/** Dohraje aktuální misi jen přes most a jen podle toho, co je vidět na obrazovce, tedy podle pátého stupně nápovědy. */
function dohraj(most) {
  let { stav } = rekni(most, 'stav');
  if (stav.mise.faze === 'intro') ({ stav } = rekni(most, 'start'));
  for (let i = 0; i < 40 && stav.mise.faze === 'run'; i += 1) {
    const { id } = stav.mise.ted;
    while (stav.mise.ted.stupen < 5) ({ stav } = rekni(most, 'napoveda', { id }));
    for (const akce of stav.mise.ted.reseni) {
      if (akce.klavesy) ({ stav } = rekni(most, 'preruseni'));
      else if (stav.terminal.otazka) ({ stav } = rekni(most, 'odpoved', { text: akce.prikaz }));
      else ({ stav } = rekni(most, 'radek', { text: akce.prikaz }));
      if (akce.soubor) {
        assert.equal(stav.editor.reseni, akce.obsah, 'editor nabízí tentýž text jako nápověda');
        assert.equal(rekni(most, 'uloz_soubor', { text: akce.obsah }).chyba_souboru, null);
        ({ stav } = rekni(most, 'zavri_editor'));
      }
      if (stav.mise.ted?.id !== id) break;
    }
    assert.notEqual(stav.mise.ted?.id, id, `krok ${id} řešení z obrazovky nesplnilo`);
  }
  assert.equal(stav.mise.faze, 'done');
  return stav;
}

test('celá kapitola jde dohrát jen přes most a noc vrátí report', () => {
  const most = new Most(soubor(), 1);
  for (const mission of MISSIONS) {
    assert.equal(dohraj(most).mise.id, mission.id);
    const noc = rekni(most, 'spat');
    const { report } = noc.udalosti.find(({ type }) => type === 'night');
    assert.ok(report.events.length > 0);
    assert.equal(noc.stav.den, report.day + 1);
    rekni(most, 'dalsi');
  }
  assert.equal(rekni(most, 'stav').stav.mise.faze, 'free');
  assert.equal(rekni(most, 'pohled', { jaky: 'reporty' }).zalozka.noci.length, MISSIONS.length);
});

test('postup je po každé změně na disku a jen pro vlastníka', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  rekni(most, 'start');
  rekni(most, 'radek', { text: 'echo ahoj' });
  assert.equal(statSync(kam).mode & 0o777, 0o600);
  const { stav } = rekni(new Most(kam), 'stav');
  assert.equal(stav.mise.faze, 'run');
  assert.deepEqual(stav.terminal.historie, ['echo ahoj']);
});

test('nečitelný postup se nepřepíše, zůstane stranou', () => {
  const kam = soubor();
  rekni(new Most(kam, 1), 'start');
  writeFileSync(kam, '{"hra": "půlka');
  const { stav } = rekni(new Most(kam, 1), 'start');
  const stranou = readdirSync(join(kam, '..')).find((jmeno) => jmeno.includes('necitelny'));
  assert.equal(readFileSync(join(kam, '..', stranou), 'utf8'), '{"hra": "půlka');
  assert.match(stav.terminal.radky[0].casti[0].text, /nejde načíst/);
});

test('hodiny serverů jdou s bytem a nikdy zpátky', () => {
  const most = new Most(soubor(), 1);
  assert.equal(rekni(most, 'stav', { cas: { den: 1, minuty: 21 * 60 + 5 } }).stav.hodiny, '21:05');
  assert.equal(rekni(most, 'stav', { cas: { den: 1, minuty: 20 * 60 } }).stav.hodiny, '21:05');
  assert.equal(rekni(most, 'stav', { cas: { den: 2, minuty: 60 } }).stav.hodiny, '01:00');
});

test('den na serverech jde s bytem, i po noci bez serverů, po půlnoci a po návratu na začátek mise', () => {
  const most = new Most(soubor(), 1);
  const vecer = (den) => ({ cas: { den, minuty: 20 * 60 } });
  assert.equal(rekni(most, 'stav', vecer(2)).stav.den, 2);
  dohraj(most);
  const prvni = rekni(most, 'spat', vecer(2));
  assert.equal(prvni.udalosti[0].report.day, 2);
  assert.equal(prvni.stav.den, 3);
  rekni(most, 'dalsi', vecer(3));
  rekni(most, 'start', vecer(3));
  // Půl jedné v noci na čtvrtek je pořád noc po středě, tedy po třetím dni, a ráno je čtvrtý.
  const druha = rekni(most, 'spat', { cas: { den: 4, minuty: 30 } });
  assert.equal(druha.udalosti[0].report.day, 3);
  assert.equal(druha.stav.den, 4);
  const zpet = rekni(most, 'od_zacatku_mise', vecer(4));
  assert.equal(zpet.vraceno, true);
  assert.equal(zpet.stav.den, 4);
  assert.equal(zpet.stav.hodiny, '20:00');
  assert.equal(rekni(most, 'nova_hra', vecer(5)).stav.den, 5);
  assert.equal(rekni(most, 'nova_hra').stav.den, 1);
});

test('chyba uprostřed dotazu nic nezmění ani neuloží', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  rekni(most, 'start');
  const pred = readFileSync(kam, 'utf8');
  for (const dotaz of [{ co: 'nesmysl' }, { co: 'pohled', jaky: 'constructor' }, { co: 'radek', text: 5 }, {}]) {
    assert.equal(most.vyrid(dotaz).ok, false, JSON.stringify(dotaz));
  }
  assert.equal(readFileSync(kam, 'utf8'), pred);
  assert.equal(rekni(most, 'stav').stav.mise.faze, 'run');
});

test('misi jde vrátit na začátek a předchozí mise zůstane hotová', () => {
  const most = new Most(soubor(), 1);
  dohraj(most);
  rekni(most, 'dalsi');
  assert.equal(rekni(most, 'od_zacatku_mise').vraceno, false, 'na úvodu není co vracet');
  rekni(most, 'start');
  rekni(most, 'radek', { text: 'echo pokazil jsem to' });
  const { vraceno, stav } = rekni(most, 'od_zacatku_mise');
  assert.ok(vraceno);
  assert.equal(stav.mise.id, MISSIONS[1].id);
  assert.equal(stav.mise.faze, 'intro');
  assert.ok(!stav.terminal.historie.includes('echo pokazil jsem to'));
  assert.equal(rekni(most, 'pohled', { jaky: 'reporty' }).zalozka.mise[0].hvezdy[0].ma, true);
});

test('volba a nápověda, která nesedí, se ohlásí a nic nestojí', () => {
  const most = new Most(soubor(), 1);
  rekni(most, 'start');
  assert.equal(rekni(most, 'napoveda', { id: 'jiny-krok' }).odmitnuto, true);
  assert.equal(rekni(most, 'vyber', { id: 'second' }).odmitnuto, true);
  const { odmitnuto, stav } = rekni(most, 'napoveda', { id: 'login' });
  assert.equal(odmitnuto, undefined);
  assert.equal(stav.mise.ted.stupen, 1);
  assert.equal(stav.penize, 300);
});

test('program na popředí odmítne běžný příkaz a pustí Ctrl+C', () => {
  const most = new Most(soubor(), 1);
  dohraj(most); // první mise končí hrou na popředí
  assert.equal(rekni(most, 'stav').stav.terminal.rezim, 'app');
  assert.equal(rekni(most, 'radek', { text: 'ls' }).odmitnuto, true);
  assert.equal(rekni(most, 'preruseni').stav.terminal.rezim, null);
});

test('spat v terminálu si o noc jen řekne, ať ho hráč napíše jakkoli', () => {
  const most = new Most(soubor(), 1);
  assert.deepEqual(rekni(most, 'radek', { text: 'spat' }).udalosti, [], 'před první misí se nespí');
  dohraj(most);
  assert.deepEqual(rekni(most, 'radek', { text: 'spat' }).udalosti, [{ type: 'chce_spat' }], 'i když terminál drží hra');
  rekni(most, 'preruseni');
  for (const text of ['spat', '"spat"', "'spat'", 'sp""at', '\\spat', 'ls; spat', 'kam=spat; $kam', 'true && spat']) {
    const { udalosti, stav } = rekni(most, 'radek', { text });
    assert.deepEqual(udalosti, [{ type: 'chce_spat' }], text);
    assert.equal(stav.den, 1, text);
  }
  for (const text of ['echo spat', 'false && spat', 'grep spat poznamky.txt', '# spat']) assert.deepEqual(rekni(most, 'radek', { text }).udalosti, [], text);
  assert.equal(rekni(most, 'spat').stav.den, 2, 'noc spustí až postel');
});

test('postup, který nejde ukázat, zůstane vedle a hra začne znovu', () => {
  const kam = soubor();
  rekni(new Most(kam, 1), 'start');
  const ulozeno = JSON.parse(readFileSync(kam, 'utf8'));
  const S = JSON.parse(ulozeno.hra);
  S.hosts['vps-01'].procs = [null];
  writeFileSync(kam, JSON.stringify({ ...ulozeno, hra: JSON.stringify(S) }));
  const { stav } = rekni(new Most(kam, 1), 'stav');
  assert.equal(stav.mise.faze, 'intro');
  assert.equal(readdirSync(join(kam, '..')).filter((jmeno) => jmeno.includes('.necitelny-')).length, 1);
});

test('pád mezi uložením serverů a bytu noc neprožije podruhé', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  dohraj(most);
  const vecer = { cas: { den: 1, minuty: 22 * 60 } };
  const prvni = rekni(most, 'spat', vecer);
  // Byt se neuložil, takže po spuštění zase stojí večer u postele.
  const znovu = rekni(new Most(kam, 1), 'spat', vecer);
  assert.deepEqual(znovu.udalosti[0].report, prvni.udalosti[0].report);
  assert.deepEqual(znovu.rada, prvni.rada);
  assert.equal(znovu.stav.den, 2);
  assert.equal(rekni(most, 'spat', { cas: { den: 2, minuty: 23 * 60 } }).udalosti[0].report.day, 2);
});

test('dvě hry nad jedním postupem: druhá ho nepřepíše', () => {
  const kam = soubor();
  const prvni = new Most(kam, 1);
  const druha = new Most(kam, 1);
  dohraj(prvni);
  const naDisku = readFileSync(kam, 'utf8');
  const odmitnuto = druha.vyrid({ co: 'start' });
  assert.equal(odmitnuto.ok, false);
  assert.match(odmitnuto.chyba, /jiná spuštěná hra/);
  assert.equal(readFileSync(kam, 'utf8'), naDisku);
  rekni(prvni, 'dalsi');
});

test('nová hra nechá předchozí postup vedle', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  assert.deepEqual(dohraj(most).hotove, [MISSIONS[0].title]);
  const predtim = readFileSync(kam, 'utf8');
  assert.deepEqual(rekni(most, 'nova_hra').stav.hotove, []);
  assert.equal(readFileSync(`${kam}.predchozi`, 'utf8'), predtim);
});

test('postup, se kterým neprojde ani prázdný příkaz, zůstane vedle', () => {
  const kam = soubor();
  const most = new Most(kam, 1);
  dohraj(most);
  rekni(most, 'dalsi');
  rekni(most, 'start');
  const ulozeno = JSON.parse(readFileSync(kam, 'utf8'));
  const S = JSON.parse(ulozeno.hra);
  S.stars.m1 = { done: true };
  writeFileSync(kam, JSON.stringify({ ...ulozeno, hra: JSON.stringify(S) }));
  assert.equal(rekni(new Most(kam, 1), 'stav').stav.mise.faze, 'intro');
  assert.equal(readdirSync(join(kam, '..')).filter((jmeno) => jmeno.includes('.necitelny-')).length, 1);
});

test('proces mluví po řádcích, přežije nesmysl a skončí, když se vstup zavře', async (t) => {
  const proces = spawn(process.execPath, [fileURLToPath(new URL('../most/spust.js', import.meta.url)), soubor()]);
  t.after(() => proces.kill()); // když zkouška selže dřív, nesmí na proces čekat navěky
  const konec = new Promise((hotovo) => { proces.once('exit', hotovo); });
  const radky = createInterface({ input: proces.stdout })[Symbol.asyncIterator]();
  const dalsi = async () => JSON.parse((await radky.next()).value);
  assert.equal((await dalsi()).pripraveno, true);
  proces.stdin.write('tohle není JSON\n[1]\n{"cislo":7,"co":"radek","text":"echo kůň"}\n');
  assert.equal((await dalsi()).ok, false);
  assert.equal((await dalsi()).ok, false);
  const { cislo, stav } = await dalsi();
  assert.equal(cislo, 7);
  assert.equal(stav.terminal.radky.at(-1).casti[0].text, 'kůň');
  proces.stdin.end();
  assert.equal(await konec, 0);
});

test('text se znaky, které Godot píše jinak než JSON, se vrátí celý a spojení nezastaví', async (t) => {
  const proces = spawn(process.execPath, [fileURLToPath(new URL('../most/spust.js', import.meta.url)), soubor()]);
  t.after(() => proces.kill());
  let text = '';
  proces.stdout.setEncoding('utf8').on('data', (kus) => { text += kus; });
  // Takhle řádek pošle Godot: svislý tabulátor jako \v, ostatní řídicí znaky a U+2028 tak, jak jsou.
  proces.stdin.write('{"cislo":1,"co":"radek","text":"echo \'a\\vb\u0001c\u2028d\\\\v\'"}\n');
  proces.stdin.end();
  await new Promise((hotovo) => { proces.stdout.once('end', hotovo); });
  const { cislo, ok, stav } = JSON.parse(text.split('\n')[1]); // jako Godot: řádky dělí jen \n
  assert.deepEqual([cislo, ok], [1, true]);
  assert.ok(stav.terminal.radky.some(({ casti }) => casti.map(({ text }) => text).join('') === 'a\u000bb\u0001c\u2028d\\v'));
});

test('dotaz ukončený CRLF nebo odsazený tabulátorem je platný a odpověď nese jeho číslo', async (t) => {
  const proces = spawn(process.execPath, [fileURLToPath(new URL('../most/spust.js', import.meta.url)), soubor()]);
  t.after(() => proces.kill());
  let text = '';
  proces.stdout.setEncoding('utf8').on('data', (kus) => { text += kus; });
  proces.stdin.write('{"cislo":1,"co":"stav"}\r\n{\t"cislo":2,"co":"stav"}\n');
  proces.stdin.end();
  await new Promise((hotovo) => { proces.stdout.once('end', hotovo); });
  assert.deepEqual(text.split('\n').slice(1, 3).map((radek) => JSON.parse(radek)).map(({ cislo, ok }) => [cislo, ok]), [[1, true], [2, true]]);
});
