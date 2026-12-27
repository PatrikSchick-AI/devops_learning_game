// Skripty kolem 3D hry: nesmějí sáhnout na hráčův postup ani ohlásit úspěch, který nebyl. Godot a gamescope tu zastupují krátké skripty.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('zkouška se skutečným obrazem nehraje do reproduktorů', () => {
  const { vypis } = pust('zkus.sh', { godot: 'echo "HRA $*"; echo "HRA chyb: 0"', args: ['zkouska_hry'] });
  assert.match(vypis, /-- godot --audio-driver Dummy /);
});
