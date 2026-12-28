// Kurz Git: výpisy proti skutečnému Gitu 2.43, jiné správné cesty, zkratky, které se nesmí počítat, a rady při chybě.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as course from '../src/engine/course.js';
import { emptyWorld, allow, giveKey, know } from '../src/engine/courseworld.js';
import { newBlob } from '../src/engine/sshkeys.js';
import { isRepo, newRepo } from '../src/engine/vcs.js';
import { atTask, screenOf, start, termText } from './kurz-lekce.mjs';
import { createPlayer } from './kurz-hrac.mjs';

const GIT = course.COURSES.find(({ id }) => id === 'git');
const GITHUB = 'github.krypta.example';
/** Napíše řádky za sebou. Pole je obsah souboru otevřeného v editoru. */
const type = (S, ...lines) => {
  for (const line of lines) {
    if (Array.isArray(line)) { assert.equal(course.saveFile(S, line[0]), null); course.closeEditor(S); } else course.run(S, line);
    assert.doesNotMatch(S.course.advice ?? '', /undefined|null|NaN|\[object/, 'rada nesmí ukázat díru v programu');
  }
  return S;
};
const output = (S, line) => { const before = termText(S).length; type(S, line); return termText(S).slice(before).replace(/^.*\$ .*\n/m, ''); };
const goals = (S) => course.view(S).step?.goals.map(({ met }) => met) ?? 'hotovo';
/** Lekce dovedená podle kroků až ke kroku `id`. */
async function atStep(lesson, id) {
  const box = start(lesson);
  const screen = screenOf(box);
  const halted = new Error('dost');
  await createPlayer({ ...screen, type: (text) => { if (course.view(box.S).step?.id === id) throw halted; return screen.type(text); } }).lesson().catch((error) => { if (error !== halted) throw error; });
  assert.equal(course.view(box.S).step.id, id);
  return box.S;
}
/** Závěrečný úkol vyřešený po svém. Vrací, které cíle platí po každém řádku. */
async function solve(lesson, ...lines) {
  const { box } = await atTask(lesson);
  type(box.S, ...lines);
  return box.S;
}

// ---------------------------------------------------------------- proti skutečnému Gitu

// Přepis je z ubuntu:24.04 s balíkem git 2.43.0: příkazy lekcí nad stejným světem, scénáře a1 až a3 a tři náhodné sekvence b1 až b3.
// Čas šel po osmi vteřinách jako ve hře, takže sedí i čísla commitů. Průběh přenosu (Counting objects…) hra nevypisuje a v přepisu není.
const PARTS = Object.fromEntries(gunzipSync(fs.readFileSync(new URL('fixtures/git-2.43.txt.gz', import.meta.url))).toString().split(/^%%% /m).slice(1).map((part) => {
  const [name, ...rest] = part.split('\n');
  return [name, rest.join('\n').split(/^(?=\$ )/m).filter((one) => one.startsWith('$ ')).map((one) => { const cut = one.indexOf('\n'); return [one.slice(2, cut), one.slice(cut + 1)]; })];
}));

test('příkazy z lekcí vypíšou totéž co skutečný Git 2.43, i s čísly commitů', async () => {
  let compared = 0;
  for (const { id } of GIT.lessons) {
    const box = start(id);
    const screen = screenOf(box);
    const said = [];
    await createPlayer({ ...screen, type(text) {
      const from = box.S.term.length;
      screen.type(text);
      const rows = box.S.term.slice(from);
      if (text.startsWith('git ')) said.push([text, rows.slice(rows.findIndex(({ k }) => k === 'cmd') + 1).filter(({ k }) => !['cmd', 'note'].includes(k)).map(({ s }) => (s.endsWith('\n') ? s : `${s}\n`)).join('')]);
    } }).lesson();
    assert.deepEqual(said, PARTS[`lekce ${id}`].filter(([line]) => line.startsWith('git ')), id);
    compared += said.length;
  }
  assert.ok(compared > 100, String(compared));
});

test('větve, konflikty, reverty, resety a dva klony jednoho serveru dopadnou jako ve skutečném Gitu', () => {
  for (const name of ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']) {
    const { S } = start('prvni-repozitar'); // téma s příkazem git, svět je vlastní
    const world = emptyWorld(1);
    world.hosts[GITHUB] = { name: GITHUB, role: 'git', up: true, ip: '203.0.113.22', fs: {}, procs: [], units: {}, journal: [], git: { '/krypta/hra.git': { ...newRepo(), pulls: [] } }, hostKey: newBlob('server'), account: 'alex', keys: [] };
    allow(world, GITHUB, giveKey(world, 'id_ed25519'));
    know(world, GITHUB);
    Object.assign(S, { hosts: world.hosts, clock: world.clock });
    for (const [line, wanted] of PARTS[name]) {
      S.clock = world.clock;
      world.clock += 8;
      S.term = [];
      course.run(S, line);
      const code = S.shell.at(-1).last;
      const said = S.term.filter(({ k }) => !['cmd', 'note'].includes(k)).map(({ s }) => (s.endsWith('\n') ? s : `${s}\n`)).join('');
      if (line.startsWith('git ')) assert.equal(`${said}${code ? `[${code}]\n` : ''}`, wanted, `${name}: ${line}`);
    }
  }
});
