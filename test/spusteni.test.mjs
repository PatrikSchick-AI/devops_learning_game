// Skripty kolem 3D hry: nesmějí sáhnout na hráčův postup ani ohlásit úspěch, který nebyl. Godot a gamescope tu zastupují krátké skripty.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const nastroje = fileURLToPath(new URL('../godot/nastroje/', import.meta.url));
const slozka = mkdtempSync(join(tmpdir(), 'spusteni-'));
after(() => rmSync(slozka, { recursive: true }));
let kolik = 0;

/** Pustí skript s podstrčeným Godotem a gamescopem. Vrátí návratový kód, výpis a s jakou domovskou složkou a složkou dat se Godot spustil. */
function pust(skript, { godot, promenne = {}, args = [] }) {
  const kde = join(slozka, `${kolik += 1}`);
  mkdirSync(kde);
  const zaznam = join(kde, 'zaznam');
  for (const jmeno of ['godot', 'gamescope']) {
    writeFileSync(join(kde, jmeno), `#!/usr/bin/env bash\necho "$HOME|$XDG_DATA_HOME" >>'${zaznam}'\n${godot}\n`);
    chmodSync(join(kde, jmeno), 0o755);
  }
  const { status, stdout, stderr } = spawnSync('bash', [join(nastroje, skript), ...args], { env: { ...process.env, PATH: `${kde}:${process.env.PATH}`, ...promenne }, encoding: 'utf8' });
  return { kod: status, vypis: stdout + stderr, data: existsSync(zaznam) ? readFileSync(zaznam, 'utf8').trim().split('\n') : [] };
}

test('bez vlastní složky na data se žádná zkouška nespustí', () => {
  const { kod, data } = pust('vsechny.sh', { godot: 'exit 0', promenne: { TMPDIR: '/dev/null' } });
  assert.notEqual(kod, 0);
  assert.deepEqual(data, []);
});

test('žádná zkouška se nespustí nad postupem hráče', () => {
  const domov = join(slozka, 'domov');
  mkdirSync(domov);
  const { data } = pust('vsechny.sh', { godot: 'exit 1', promenne: { HOME: domov } });
  assert.ok(data.length > 11, `${data.length} spuštění`);
  for (const radek of data) {
    const [doma, kam] = radek.split('|');
    assert.ok(doma !== domov || (kam && !kam.startsWith(domov)), radek);
  }
});

test('zkouška projde, jen když proces skončí dobře a hra nehlásí chybu', () => {
  const dobre = 'echo "HRA OK    x"; echo "HRA chyb: 0"';
  for (const [godot, ceka] of [[dobre, 0], [`${dobre}; exit 124`, 1], [`${dobre}; echo "SCRIPT ERROR: x"`, 1], ['echo "HRA chyb: 1"', 1], ['exit 0', 1]]) {
    assert.equal(pust('zkus.sh', { godot, args: ['zkouska_hry'] }).kod, ceka, godot);
  }
});

test('po aktualizaci se nové soubory připraví dřív, než hra naběhne', () => {
  const hra = join(slozka, 'hra');
  mkdirSync(join(hra, 'godot/podklady'), { recursive: true });
  mkdirSync(join(hra, 'godot/.godot/imported'), { recursive: true });  // starší verze hry už tu běžela
  writeFileSync(join(hra, 'godot/podklady/byt.glb'), '');
  copyFileSync(fileURLToPath(new URL('../spustit.sh', import.meta.url)), join(hra, 'spustit.sh'));
  const zaznam = join(hra, 'zaznam');
  const spust = (importuje = 0) => {
    writeFileSync(join(hra, 'godot-prikaz'), `#!/usr/bin/env bash\necho "$*" >>'${zaznam}'\n[[ "$*" != *--import* ]] || { echo "rozbitý soubor"; exit ${importuje}; }\n`);
    mkdirSync(join(hra, 'bin'), { recursive: true });
    copyFileSync(join(hra, 'godot-prikaz'), join(hra, 'bin/godot'));
    chmodSync(join(hra, 'bin/godot'), 0o755);
    writeFileSync(zaznam, '');
    const { status, stdout } = spawnSync('bash', [join(hra, 'spustit.sh')], { env: { ...process.env, PATH: `${join(hra, 'bin')}:${process.env.PATH}`, XDG_RUNTIME_DIR: hra }, encoding: 'utf8' });
    assert.equal(status, importuje ? 4 : 0);
    if (importuje) assert.match(stdout, /nepodařilo připravit[^]*rozbitý soubor/);
    return readFileSync(zaznam, 'utf8').trim().split('\n');
  };
  const sImportem = ['--headless --import', '--fullscreen'];
  assert.deepEqual(spust(1), ['--headless --import'], 'bez nových souborů hru nepouští');
  assert.deepEqual(spust(), sImportem, 'nepovedenou přípravu příště zopakuje');
  assert.deepEqual(spust(), ['--fullscreen']);
  writeFileSync(join(hra, 'godot/novy.gd'), '');
  utimesSync(join(hra, 'godot/novy.gd'), 0, 0);  // rozbalený nebo zkopírovaný soubor si nese staré datum
  assert.deepEqual(spust(), sImportem);
  assert.deepEqual(spust(), ['--fullscreen']);
});

test('zkouška se skutečným obrazem nehraje do reproduktorů', () => {
  const { vypis } = pust('zkus.sh', { godot: 'echo "HRA $*"; echo "HRA chyb: 0"', args: ['zkouska_hry'] });
  assert.match(vypis, /-- godot --audio-driver Dummy /);
});
