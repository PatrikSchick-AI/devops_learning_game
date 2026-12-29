// Kurz s víc tématy: výběr, vlastní přehled, starší uložené kurzy a téma přidané jen svým souborem a jedním řádkem v registru.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import * as course from '../src/engine/course.js';
import { SKILLS } from '../src/content/skills.js';
import { createPlayer } from './kurz-hrac.mjs';
import { screenOf, start, termText } from './kurz-lekce.mjs';

const { COURSES } = course;
const saved = (name) => gunzipSync(readFileSync(new URL(`fixtures/${name}.json.gz`, import.meta.url))).toString();

test('nový kurz začíná výběrem témat a každé téma má svůj přehled', () => {
  const S = course.newCourse(7);
  const picker = course.view(S);
  assert.deepEqual([picker.opened, picker.topic, picker.lessons, picker.sources], [false, null, [], []]);
  assert.deepEqual(picker.topics.map(({ id, done, total, now }) => [id, done, total, now]), COURSES.map(({ id, lessons }) => [id, 0, lessons.length, null]));
  for (const { id, title, lessons, sources, overview } of COURSES) {
    course.showTopic(S, id);
    const view = course.view(S);
    assert.deepEqual([view.topic, view.course, view.overview], [id, title, overview]);
    assert.deepEqual(view.lessons.map((lesson) => [lesson.number, lesson.title]), lessons.map((lesson, index) => [index + 1, lesson.title]));
    assert.deepEqual(view.sources.map(({ url }) => url), sources.map(([, url]) => url));
    assert.equal(view.lessons.filter(({ state, ahead }) => state === 'now' || ahead).length, 1, 'hráč ví, kterou lekcí začít');
  }
  course.showTopic(S, 'nesmysl');
  assert.equal(course.view(S).topic, null, 'neznámé téma vede na výběr');
  course.showTopic(S);
  course.resume(S);
  assert.equal(course.view(S).opened, true);
});

test('téma má všechno, co kurz ukazuje, a lekce se mezi tématy nepletou', () => {
  const ids = COURSES.flatMap(({ lessons }) => lessons.map(({ id }) => id));
  assert.equal(new Set(ids).size, ids.length, 'výsledky se ukládají podle id lekce, takže musí být jedinečné');
  for (const topic of COURSES) {
    for (const key of ['name', 'title', 'about', 'overview', 'pretend']) assert.ok(topic[key], `${topic.id}: chybí ${key}`);
    assert.ok(SKILLS.some(({ id }) => id === topic.skill), `${topic.id}: ve stromu není ${topic.skill}`);
    for (const [title, url] of topic.sources) assert.ok(title && url.startsWith('https://'), url);
  }
});

test('po poslední lekci se nenabízí lekce jiného tématu a rozdělaná lekce je vidět ve výběru', () => {
  for (const { id, lessons } of COURSES) {
    lessons.forEach((lesson, index) => assert.equal(course.nextLesson(start(lesson.id).S)?.id, lessons[index + 1]?.id));
    const { S } = start(lessons.at(-1).id);
    S.course.step = 1;
    course.showTopic(S);
    assert.deepEqual(course.view(S).topics.filter(({ now }) => now).map(({ id: topic, now }) => [topic, now.number]), [[id, lessons.length]]);
  }
});

test('rozepsaný soubor se nezavře tím, že hráč klikne na přehled', () => {
  const { S } = start('prvni-prihlaseni');
  course.run(S, 'nano x');
  course.showTopic(S, 'ssh');
  assert.equal(S.course.opened, true);
  course.closeEditor(S);
  course.showTopic(S, 'ssh');
  assert.equal(S.course.opened, false);
});

test('kurz uložený verzí jen s SSH se načte beze změny a jde dohrát', async () => {
  const text = saved('kurz-v1-rozdelana');
  const box = { S: course.restore(text, 1) };
  assert.equal(course.serialize(box.S), text);
  const view = course.view(box.S);
  assert.deepEqual([view.opened, view.topic, view.lesson.id, box.S.course.step], [true, 'ssh', 'klic-na-server', 4]);
  assert.deepEqual(view.lessons.filter(({ state }) => state === 'done').map(({ number }) => number), [1, 2]);
  await createPlayer(screenOf(box)).lesson();
  assert.ok(box.S.course.finished);

  const all = course.restore(saved('kurz-v1-hotovo'), 1);
  assert.equal(course.serialize(all), saved('kurz-v1-hotovo'));
  assert.equal(course.view(all).next, null);
  course.showTopic(all);
  assert.deepEqual(course.view(all).topics.map(({ id, done }) => [id, done]), COURSES.map(({ id }) => [id, id === 'ssh' ? 9 : 0]));
});

// ---------------------------------------------------------------- téma navíc

const SAMPLE = `// Ukázkové téma: vlastní příkaz, vlastní chyba, příkaz půjčený z misí, vlastní služba a zmínka o nástroji, který v něm není.
import { addServer, allow, emptyWorld, giveKey, know } from '../engine/courseworld.js';
const link = ['RFC 2606', 'https://www.rfc-editor.org/rfc/rfc2606'];
const world = (seed) => { const S = emptyWorld(seed); addServer(S, 'vps-01', 11).zvonek = { active: true }; know(S, 'vps-01'); allow(S, 'vps-01', giveKey(S, 'id_ed25519')); return S; };
const greeted = (S, who) => S.facts.greeted === who;
export const SAMPLE_COURSE = {
  id: 'ukazka', name: 'Ukázka', title: 'Ukázkové téma', skill: 'monitoring-tools', about: 'Zdravení.', overview: 'Nic skutečného.', pretend: 'Jen jako.', sources: [link],
  commands: { pozdrav: { help: 'pozdraví', run(ctx, [who]) { if (!who) { ctx.err('pozdrav: koho?\\n'); return 1; } ctx.S.facts.greeted = who; ctx.out(\`Ahoj, \${who}\\n\`); return 0; } } },
  allow: ['git'], missing: { mavani: 'stačí pozdrav' }, errors: [[/pozdrav: koho\\?/, 'Za příkaz patří jméno.']],
  services: (host) => (host.zvonek ? [{ names: ['zvonek.service'], active: host.zvonek.active, run(ctx, verb) { ctx.out(\`zvonek \${verb}\\n\`); return 0; } }] : []), whole: (S) => typeof S.hosts['vps-01'].zvonek?.active === 'boolean',
  lessons: [{
    id: 'zdraveni', title: 'Zdravení', about: 'První pozdrav.', setup: 'Nic.', world, summary: ['Umíš zdravit.', 'I podruhé.'],
    steps: [
      { id: 'svet', title: 'Pozdrav svět', why: 'Začíná se zdravením.', command: 'pozdrav svet', parts: [['svet', 'koho']], check: (S) => greeted(S, 'svet'), shows: ['Ahoj, svet'], done: 'vypíše pozdrav', result: 'Pozdravil jsi.', link },
      { id: 'sam', title: 'Teď sám', why: 'Bez nápovědy.', goals: [{ text: 'Pozdravíš Janu', check: (S) => greeted(S, 'Jana') }, { text: 'Jsi na notebooku', check: (S) => S.shell.length === 1 }], help: [['pozdrav Jana', 'Pozdraví ji.']], result: 'Hotovo.', link },
    ],
  }],
};
`;

test('další téma přidá vlastní soubor a jeden řádek v registru', { skip: Boolean(process.env.TEMA_NAVIC) && 'tahle zkouška pouští ostatní' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'tema-'));
  after(() => rmSync(root, { recursive: true }));
  for (const part of ['src', 'most', 'test', 'vendor', 'package.json']) cpSync(new URL(`../${part}`, import.meta.url), join(root, part), { recursive: true });
  const registry = join(root, 'src/content/courses.js');
  writeFileSync(join(root, 'src/content/course-ukazka.js'), SAMPLE);
  writeFileSync(registry, `${readFileSync(registry, 'utf8')}export { SAMPLE_COURSE } from './course-ukazka.js';\n`);
  const load = (path) => import(pathToFileURL(join(root, path)).href);
  const theirs = await load('src/engine/course.js');
  const { pohledKurzu, zalozky } = await load('most/pohled.js');

  assert.deepEqual(theirs.COURSES.map(({ id }) => id), [...COURSES.map(({ id }) => id), 'ukazka'], 'pořadí je podle stromu dovedností');
  const S = theirs.startLesson('zdraveni', { seed: 7 });
  const type = (text) => { S.term = []; theirs.run(S, text); return termText(S); };
  assert.match(type('pozdrav'), /koho\?/);
  assert.equal(theirs.view(S).advice, 'Za příkaz patří jméno.');
  assert.match(type('mavani'), /simulátor: mavani v kurzu není, stačí pozdrav/);
  assert.match(type('git --version'), /git version/, 'příkaz půjčený z misí');
  assert.match(type('help'), /pozdrav +pozdraví/);
  assert.match(type("ssh deploy@203.0.113.11 'systemctl status zvonek; systemctl list-units'"), /zvonek status\n[^]*zvonek\.service +active/, 'vlastní služba na serveru');
  const hurt = JSON.parse(theirs.serialize(S));
  delete hurt.hosts['vps-01'].zvonek;
  assert.match(termText(theirs.restore(JSON.stringify(hurt), 1)), /Rozdělaná lekce nejde načíst/, 'svůj svět si téma při načtení zkontroluje');

  const box = { S: theirs.startLesson('zdraveni', { seed: 7 }) };
  const screen = screenOf(box, { reload: false });
  const seen = await createPlayer({ ...screen, view: () => theirs.view(box.S), type: (text) => theirs.run(box.S, text), help: () => theirs.showHelp(box.S) }).lesson();
  assert.deepEqual(seen.map(({ id }) => id), ['svet', 'sam']);
  assert.ok(box.S.course.finished);
  assert.equal(theirs.serialize(theirs.restore(theirs.serialize(box.S), 1)), theirs.serialize(box.S));

  const pohled = pohledKurzu(box.S);
  assert.deepEqual(pohled.temata.at(-1), { id: 'ukazka', nazev: 'Ukázkové téma', popis: 'Zdravení.', hotovo: 1, celkem: 1, rozdelana: null });
  assert.equal(zalozky.strom({ skills: {} }).dovednosti.find(({ id }) => id === 'monitoring-tools').kurz, 'ukazka');

  // Obecné zkoušky všech témat s ním projdou beze změny.
  const files = ['course-topics', 'course', 'most-kurz'].map((name) => join(root, `test/${name}.test.mjs`));
  const all = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=tém|lekce „|každý krok má', ...files], { env: { PATH: process.env.PATH, TEMA_NAVIC: '1' }, encoding: 'utf8' });
  assert.equal(all.status, 0, all.stdout.split('\n').filter((line) => /not ok|error:/.test(line)).join('\n'));
  assert.match(all.stdout, /ok \d+ - lekce „Zdravení“ jde projít/);

  const ssh = theirs.startLesson('prvni-prihlaseni', { seed: 7 });
  theirs.run(ssh, 'pozdrav svet; git --version');
  assert.match(termText(ssh), /pozdrav: command not found\n(.*\n)*simulátor: git v kurzu není, lekce ho nepotřebují/, 'ostatní témata o něm neví');
});
