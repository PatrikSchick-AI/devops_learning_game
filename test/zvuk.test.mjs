// Repozitář je veřejný, takže každý zvuk musí mít zapsaný původ a licenci, která jeho šíření dovoluje.
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const koren = new URL('../', import.meta.url);
const zdroje = readFileSync(new URL('godot/zvuk/ZDROJE.md', koren), 'utf8');
const vyroba = readFileSync(new URL('smer/zvuk/vyrob.py', koren), 'utf8');
const radky = zdroje.split('\n').filter((r) => r.startsWith('| ')).map((r) => r.split('|').slice(1, -1).map((b) => b.trim()));
const zapsane = radky.flatMap((r) => [...r[0].matchAll(/`([^`]+\.ogg)`/g)].map((s) => s[1]));

test('každý zvuk ve hře má v ZDROJE.md právě jeden řádek a žádný řádek nepřebývá', () => {
  const soubory = readdirSync(new URL('godot/zvuk/', koren), { recursive: true }).filter((s) => !/\.(gd|uid|import|md)$/.test(s) && s.includes('.'));
  assert.ok(soubory.length > 50, `${soubory.length} souborů`);
  assert.deepEqual(zapsane.toSorted(), soubory.toSorted());
});

test('licence je u každého řádku CC0 nebo vlastní', () => {
  const licence = radky.filter((r) => r[0].includes('.ogg') || /^\d{4}$/.test(r[0])).map((r) => r.at(-1));
  assert.ok(licence.length > 30);
  for (const l of licence) assert.match(l, /^(CC0|vlastní|CC0 a vlastní)$/);
});

test('u každého zvuku jsou zapsané přesně ty nahrávky, ze kterých ho skript skládá', () => {
  const pouzite = [...new Set([...vyroba.matchAll(/(?:bsb|vrznuti)\("(\d{4})"/g)].map((s) => s[1]).concat('1104'))].toSorted();
  const popsane = radky.filter((r) => /^\d{4}$/.test(r[0]));
  assert.deepEqual(popsane.map((r) => r[0]), pouzite);
  for (const [cislo, stranka] of popsane) assert.match(stranka, new RegExp(`https://bigsoundbank\\.com/[a-z0-9-]+-s${cislo}\\.html`));
  assert.deepEqual([...new Set(radky.filter((r) => r[0].includes('.ogg') && !r[0].includes('hudba/')).flatMap((r) => r[2].match(/\d{4}/g) ?? []))].toSorted(), pouzite);
});

test('hudba na disku je ta, kterou zná hra i výrobní skript', () => {
  const hra = readFileSync(new URL('godot/zvuk/hudba.gd', koren), 'utf8');
  const jmena = zapsane.filter((s) => s.startsWith('hudba/')).map((s) => s.slice(6, -4)).toSorted();
  assert.deepEqual([...hra.matchAll(/&"((?:den|noc)_\w+)"/g)].map((s) => s[1]).toSorted(), jmena);
  for (const j of jmena) assert.ok(vyroba.includes(`"${j.slice(4)}": "`), j);
});
