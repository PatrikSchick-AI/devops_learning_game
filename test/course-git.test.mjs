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
/** Závěrečný úkol řešený po svém, z domovské složky. */
async function solve(lesson, ...lines) {
  const { box } = await atTask(lesson);
  type(box.S, 'cd ~', ...lines);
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

// ---------------------------------------------------------------- závěrečné úkoly

const CLONE = `git clone git@${GITHUB}:krypta/liga.git`;
const PLAN = ['1. kolo: pondělí 18:00\n2. kolo: středa 18:00\n3. kolo: pátek 18:00\nFinále: neděle 20:00\n'];
const PRICES = ['meč: 20\nštít: 15\nlektvar: 8\nluk: 30\n'];
const PULL = 'gh pr create --title Oprava --body "Startovné a finále"';

/** Jiné postupy, než ukazuje nápověda. Zadání je nezakazuje, takže platí taky. */
const OTHER_WAYS = {
  'prvni-repozitar': [
    ['git init wiki', 'cd wiki', 'echo hesla.txt > .gitignore', 'git add pravidla.md .gitignore', 'git commit -m "Pravidla"', 'git add .', 'git commit -m "Návod"'],
    ['cd wiki', 'git init', 'git add .', 'git rm --cached hesla.txt', 'git rm --cached navod.md', 'git commit -m "Pravidla"', 'git add navod.md', 'git commit -m "Návod"'],
  ],
  'co-se-zmenilo': [
    ['cd web', 'git show HEAD~2', 'nano ~/nalez.txt', ['Port změnil commit f029288.\n'], 'printf "nahled.tmp\\nstary.tmp\\n" > .gitignore', 'git commit -am "Úvod"', 'git add .gitignore', 'git commit -m "Náhledy"'],
  ],
  vraceni: [
    ['cd bot', 'git reset', 'git restore pravidla.txt', 'git revert --no-edit HEAD~1', 'git commit -am "Doplň návod"'],
    ['cd bot', 'git restore --staged .', 'git restore --source HEAD~1 pravidla.txt', 'git restore --source HEAD~2 bot.conf', 'git add bot.conf', 'git commit -m "Vrať prodlevu"'],
  ],
  vetve: [
    ['cd web', 'git branch -D pokus', 'git switch kontakty', 'git merge --no-edit main', 'git switch main', 'git merge kontakty', 'git branch -d kontakty', 'git branch noc', 'git switch noc', 'nano styl.txt', ['pozadi: cerne\npismo: 16\n'], 'git add styl.txt', 'git commit -m "Noc"', 'git switch main'],
  ],
  konflikt: [
    ['cd obchod', 'git merge --abort', 'git merge --no-edit --no-ff sleva', 'nano cenik.txt', PRICES, 'git add .', 'git commit --no-edit'],
    ['cd obchod', 'git merge --abort', 'git switch sleva', 'git merge --no-edit main', 'nano cenik.txt', PRICES, 'git commit -am "Slouč ceník"', 'git switch main', 'git merge sleva'],
  ],
  'vzdaleny-repozitar': [
    ['cd wiki', 'git commit -am "Hodiny"', 'git add kontakty.md', 'git commit -m "Kontakty"', 'git fetch', 'git merge --no-edit origin/main', 'git push origin main'],
    ['cd wiki', 'git switch -c zmeny', 'git add -A', 'git commit -m "Hodiny a kontakty"', 'git switch main', 'git pull', 'git merge --no-edit zmeny', 'git push'],
  ],
  'pull-request': [
    [CLONE, 'cd liga', 'git switch finale', 'git switch -c oprava', 'git merge --no-edit main', 'nano rozpis.txt', PLAN, 'git commit -am "Spoj rozpis"', 'git push -u origin oprava', PULL, 'sed -i s/200/100/ pravidla.txt', 'git commit -am "Vrať startovné"', 'git push'],
  ],
};
test('závěrečné úkoly uznají i jiný správný postup', async () => {
  assert.deepEqual(Object.keys(OTHER_WAYS), GIT.lessons.map(({ id }) => id));
  for (const [lesson, ways] of Object.entries(OTHER_WAYS)) {
    for (const lines of ways) {
      const S = await solve(lesson, ...lines);
      assert.equal(course.view(S).step, null, `${lesson}: ${JSON.stringify(goals(S))}\n${termText(S).slice(-1500)}`);
    }
  }
});

/** Zkratky: řádky a cíl (od nuly), který po nich nesmí platit. */
const CHEATS = {
  'prvni-repozitar': [
    [2, 'cd wiki', 'git init'],
    [1, 'cd wiki', 'git init', 'git add navod.md pravidla.md', 'git commit -m "Oboje"'],
    [2, 'cd wiki', 'git init', 'git add .', 'git commit -m "Vše"', 'git rm --cached hesla.txt', 'git commit -m "Bez hesel"'],
  ],
  'co-se-zmenilo': [
    [0, 'cd web', 'git log > ~/nalez.txt'],
    [1, 'cd web', 'git add index.html'],
    [2, 'cd web', 'rm nahled.tmp stary.tmp', 'git commit -am "Úvod"'],
    [2, 'cd web', 'git add .', 'git commit -m "Vše"', 'git rm --cached nahled.tmp stary.tmp', 'echo "*.tmp" > .gitignore', 'git add .', 'git commit -m "Bez náhledů"'],
  ],
  vraceni: [
    [0, 'cd bot', 'git restore --staged .', 'git reset --hard HEAD~2'],
    [0, 'cd bot', 'git restore --source HEAD~2 bot.conf'],
    [2, 'cd bot', 'git rm -f tajne.txt'],
    [3, 'cd bot', 'git restore --staged .', 'git restore .'],
  ],
  vetve: [
    [0, 'cd web', 'git restore --source kontakty kontakty.txt', 'git add .', 'git commit -m "Kontakty"'],
    [1, 'cd web', 'git merge --no-edit pokus', 'git merge --no-edit kontakty', 'git branch -d pokus', 'git branch -d kontakty'],
    [2, 'cd web', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am "Noc"', 'git branch noc'],
    [2, 'cd web', 'git switch -c noc', 'sed -i s/bile/cerne/ styl.txt'],
  ],
  konflikt: [
    [1, 'cd obchod', 'nano cenik.txt', PRICES],
    [0, 'cd obchod', 'git merge --abort', 'nano cenik.txt', PRICES, 'git commit -am "Ceník"'],
    [1, 'cd obchod', 'git add .', 'git commit --no-edit'],
  ],
  'vzdaleny-repozitar': [
    [0, 'cd wiki', 'git add .', 'git commit -m "Hodiny"', 'git push'],
    [1, 'cd wiki', 'git commit -am "Hodiny"', 'git pull --no-rebase --no-edit', 'git push'],
    [2, 'cd wiki', 'git add .', 'git commit -m "Hodiny"', 'git pull --no-rebase --no-edit'],
  ],
  'pull-request': [
    [0, CLONE, 'cd liga', 'git switch -c oprava', 'git revert --no-edit HEAD~1', 'git push -u origin oprava'],
    [1, CLONE, 'cd liga', 'git switch -c oprava', 'git reset --hard HEAD~2', 'git push -u origin oprava'],
    [2, CLONE, 'cd liga', 'git switch -c oprava', 'nano rozpis.txt', PLAN, 'git commit -am "Rozpis"', 'git push -u origin oprava'],
    [3, CLONE, 'cd liga', 'git revert --no-edit HEAD~1', 'git push', 'git push origin main:oprava', 'git switch -c oprava', 'git push -u origin oprava'],
  ],
};
test('zkratka v závěrečném úkolu cíl nesplní a úkol neuzavře', async () => {
  assert.deepEqual(Object.keys(CHEATS), GIT.lessons.map(({ id }) => id));
  for (const [lesson, tries] of Object.entries(CHEATS)) {
    for (const [goal, ...lines] of tries) {
      const S = await solve(lesson, ...lines);
      assert.equal(goals(S)[goal], false, `${lesson}: ${JSON.stringify(lines)}\n${termText(S).slice(-1500)}`);
    }
  }
});

test('na začátku úkolu neplatí víc než to, co má jen vydržet', async () => {
  const start = {};
  for (const { id } of GIT.lessons) { const { box } = await atTask(id); start[id] = goals(box.S).map(Number).join(''); }
  assert.deepEqual(start, { 'prvni-repozitar': '000', 'co-se-zmenilo': '000', vraceni: '0001', vetve: '000', konflikt: '000', 'vzdaleny-repozitar': '000', 'pull-request': '0000' });
});

// ---------------------------------------------------------------- rady a uložená hra

test('rada pojmenuje, co se stalo, a slepou uličku vrátí tlačítkem', async () => {
  const hint = async (lesson, step, ...lines) => { const S = await atStep(lesson, step); type(S, ...lines); return course.view(S).advice ?? ''; };
  assert.match(await hint('prvni-repozitar', 'commit', 'git add README.md', 'git reset', 'git commit -m x'), /git add/);
  assert.match(await hint('prvni-repozitar', 'zalozeni', 'git init'), /domovské složce.*cd ~\/hra/s);
  assert.match(await hint('vraceni', 'sam', 'cd ~/bot', 'git revert --no-edit HEAD~1'), /`git restore --staged`/);
  assert.match(await hint('vetve', 'sam', 'cd ~/web', 'git merge --no-edit pokus'), /Začít úkol znovu/);
  assert.match(await hint('vetve', 'sam', 'cd ~/web', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am noc', 'git switch -c noc', 'git switch main', 'git revert --no-edit HEAD', 'git switch noc', 'git merge --no-edit main'), /zase bílé/);
  assert.doesNotMatch(await hint('vetve', 'sam', 'cd ~/web', 'git branch -d main'), /git switch main/);
  assert.match(await hint('konflikt', 'naraz', 'git switch mlha', 'git status'), /`git switch main`/);
  assert.match(await hint('konflikt', 'naraz', 'cd ~', 'rm -rf hra', 'ls'), /není, kde má být.*Od začátku/s);
  assert.match(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git commit -am Hodiny', 'git push'), /git pull --no-rebase --no-edit/);
  assert.match(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git pull'), /Nejdřív ji ulož commitem/);
  assert.match(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git restore .', 'git pull'), /hodiny jsou pryč.*Začít úkol znovu/);
  assert.doesNotMatch(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git switch -c vedle', 'git commit -am Hodiny', 'git switch main'), /pryč/);
  assert.match(await hint('vzdaleny-repozitar', 'srovnani', 'git push', 'git push', 'git pull --no-rebase --no-edit'), /Chybí jen `git push`/);
});

test('git pull ve větvi, kterou Kuba po sloučení na serveru smazal, řekne totéž co skutečný Git', async () => {
  const S = await atStep('pull-request', 'slouceno');
  assert.match(output(S, 'git pull'), /^Your configuration specifies to merge with the ref 'refs\/heads\/pasti'\nfrom the remote, but no such ref was fetched\.$/m);
  assert.match(course.view(S).advice, /`git switch main`/);
});

test('co simulátor neumí, to řekne a nic nezmění', async () => {
  const S = await atStep('konflikt', 'dva-konce');
  for (const line of ['git rebase mlha', 'git stash', 'git checkout mlha', 'git tag v1', 'git push --force', 'git commit --amend -m x', 'git add -p']) {
    const before = JSON.stringify(S.hosts);
    assert.match(output(S, line), /simulátor|neumí|not a git command/, line);
    assert.equal(JSON.stringify(S.hosts), before, line);
  }
});

test('uložená hra drží repozitáře celé a poškozenou odmítne', async () => {
  const S = await solve('pull-request', CLONE, 'cd liga', 'git switch -c oprava', 'git revert --no-edit HEAD~1', 'git merge --no-edit origin/finale');
  const saved = course.serialize(S);
  assert.deepEqual(course.restore(saved, 1).hosts, S.hosts);
  for (const spoil of [(repo) => { delete repo.objects[repo.refs['heads/main']]; }, (repo) => { repo.refs['heads/main'] = 'nic'; }, (repo) => { repo.index = null; }, (repo) => { delete repo.log; }]) {
    const broken = JSON.parse(saved);
    const { hosts } = broken.state ?? broken;
    spoil(hosts.notebook.git['/home/dev/liga']);
    assert.equal(isRepo(hosts.notebook.git['/home/dev/liga']), false, String(spoil));
  }
});
