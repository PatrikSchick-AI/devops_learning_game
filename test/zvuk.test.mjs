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

/** Z výrobního skriptu zjistí, které nahrávky vstupují do kterého souboru: projde přiřazení shora a u každého jména si pamatuje, z čeho vzniklo. */
function nahravkyPodleSkriptu() {
  const ven = new Map();
  for (const [slozka, funkce] of [['deje', 'deje'], ['prostredi', 'prostredi']]) {
    const telo = vyroba.split(`def ${funkce}():`)[1].split('\n# -----')[0].replaceAll(/,\n\s+/g, ', ');
    const promenne = new Map();
    for (const radek of telo.split('\n')) {
      const cast = radek.match(/^\s*(?:for [^:]+: )?(?:ven\[f?"(?<soubor>[^"]+)"\]|(?<promenna>\w+)(?:\[.*?\])?) (?<k>\+?)= (?<vyraz>.+)$/)?.groups;
      if (!cast) continue;
      const cisla = [...cast.vyraz.matchAll(/(?:bsb|vrznuti)\("(\d{4})"/g)].map((s) => s[1]);
      if (cast.vyraz.includes('latka(')) cisla.push(vyroba.split('def latka(')[1].match(/bsb\("(\d{4})"/)[1]);
      for (const [jmeno] of cast.vyraz.matchAll(/[a-z]\w*/g)) cisla.push(...(promenne.get(jmeno) ?? []));
      if (cast.soubor) ven.set(`${slozka}/${cast.soubor.replace(/\{.*\}/, 'N')}.ogg`, [...new Set(cisla)].toSorted());
      else promenne.set(cast.promenna, [...cisla, ...(cast.k ? promenne.get(cast.promenna) : [])]);
    }
  }
  return ven;
}

test('u každého zvuku jsou zapsané přesně ty nahrávky, ze kterých ho skript skládá', () => {
  const skript = nahravkyPodleSkriptu();
  const popsane = radky.filter((r) => r[0].includes('.ogg') && !r[0].includes('hudba/'))
    .flatMap((r) => [...r[0].matchAll(/`([^`]+)`/g)].map((s) => ({ soubor: s[1], vzor: s[1].replace(/_\d+\.ogg$/, '_N.ogg'), nahravky: r[2].match(/\d{4}/g) ?? [] })));
  for (const { soubor, vzor, nahravky } of popsane) assert.deepEqual(nahravky, skript.get(vzor), soubor);
  assert.deepEqual([...new Set(popsane.map((p) => p.vzor))].toSorted(), [...skript.keys()].toSorted());
  assert.deepEqual(skript.get('deje/dvere_otevrit.ogg'), ['1702']);
  assert.deepEqual(skript.get('deje/lednice.ogg'), ['0446', '1158', '1193']);
});

test('u každé použité nahrávky je odkaz na její stránku', () => {
  const stranky = radky.filter((r) => /^\d{4}$/.test(r[0]));
  assert.deepEqual(stranky.map((r) => r[0]), [...new Set([...nahravkyPodleSkriptu().values()].flat())].toSorted());
  for (const [cislo, stranka] of stranky) assert.match(stranka, new RegExp(`https://bigsoundbank\\.com/[a-z0-9-]+-s${cislo}\\.html`));
});

test('zvuk o sobě ostatním částem hry nic neříká, události chodí jen signály', () => {
  const skripty = readdirSync(new URL('godot/', koren), { recursive: true }).filter((s) => /^(?!\.godot|podklady|nastroje|zvuk\/).*\.gd$/.test(s) && !/zkouska_/.test(s));
  assert.ok(skripty.length > 30, `${skripty.length} skriptů`);
  // Hlavní scéna uzel vytvoří a předá mu ostatní části, tím to končí.
  const volani = skripty.flatMap((s) => [...readFileSync(new URL(`godot/${s}`, koren), 'utf8').matchAll(/\bzvuk\.\w+|\bZvuk\.\w+/g)].map((n) => n[0]));
  assert.deepEqual([...new Set(volani)].toSorted(), ['Zvuk.new', 'zvuk.set']);
  // Co si zvuk z režie čte sám: hodinu kdykoli a režim jen při startu. Zbytek jsou signály.
  const cteni = readFileSync(new URL('godot/zvuk/zvuk.gd', koren), 'utf8').split(/^func /m)
    .flatMap((f) => [...f.matchAll(/\brezie\.(\w+)(?!\w|\.connect)/g)].map((c) => ({ funkce: f.split('(')[0], co: c[1] })));
  assert.deepEqual([...new Set(cteni.map((c) => c.co))].toSorted(), ['cas', 'rezim']);
  assert.deepEqual(cteni.filter((c) => c.co === 'rezim').map((c) => c.funkce), ['_ready']);
});

test('hudba na disku je ta, kterou zná hra i výrobní skript', () => {
  const hra = readFileSync(new URL('godot/zvuk/hudba.gd', koren), 'utf8');
  const jmena = zapsane.filter((s) => s.startsWith('hudba/')).map((s) => s.slice(6, -4)).toSorted();
  assert.deepEqual([...hra.matchAll(/&"((?:den|noc)_\w+)"/g)].map((s) => s[1]).toSorted(), jmena);
  for (const j of jmena) assert.ok(vyroba.includes(`"${j.slice(4)}": "`), j);
});
