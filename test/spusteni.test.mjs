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

/** Pustí skript s podstrčeným Godotem a gamescopem. Vrátí návratový kód, výpis a s jakou složkou dat se Godot spustil. */
function pust(skript, { godot, promenne = {}, args = [] }) {
  const kde = join(slozka, `${kolik += 1}`);
  mkdirSync(kde);
  const zaznam = join(kde, 'zaznam');
  for (const jmeno of ['godot', 'gamescope']) {
    writeFileSync(join(kde, jmeno), `#!/usr/bin/env bash\necho "$XDG_DATA_HOME" >>'${zaznam}'\n${godot}\n`);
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

test('všechny zkoušky dostanou vlastní složku na data', () => {
  const { data } = pust('vsechny.sh', { godot: 'exit 1' });
  assert.ok(data.length >= 11, `${data.length} spuštění`);
  assert.ok(data.every((kam) => kam.startsWith('/') && !kam.includes('.local/share')), data.join(' '));
});

test('zkouška projde, jen když proces skončí dobře a hra nehlásí chybu', () => {
  const dobre = 'echo "HRA OK    x"; echo "HRA chyb: 0"';
  for (const [godot, ceka] of [[dobre, 0], [`${dobre}; exit 124`, 1], [`${dobre}; echo "SCRIPT ERROR: x"`, 1], ['echo "HRA chyb: 1"', 1], ['exit 0', 1]]) {
    assert.equal(pust('zkus.sh', { godot, args: ['zkouska_hry'] }).kod, ceka, godot);
  }
});
