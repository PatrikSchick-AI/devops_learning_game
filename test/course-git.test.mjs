// Kurz Git: výpisy proti skutečnému Gitu 2.43, jiné správné cesty, zkratky, které se nesmí počítat, a rady při chybě.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as course from '../src/engine/course.js';
import { emptyWorld, allow, giveKey, know } from '../src/engine/courseworld.js';
import { newBlob } from '../src/engine/sshkeys.js';
import { commitAt, isRepo, newRepo, textOf } from '../src/engine/vcs.js';
import { atStep, atTask, output, screenOf, start, termText, type } from './kurz-lekce.mjs';
import { createPlayer } from './kurz-hrac.mjs';

const [GIT, GITHUB] = [course.COURSES.find(({ id }) => id === 'git'), 'github.krypta.example'];
const goals = (S) => course.view(S).step?.goals.map(({ met }) => met) ?? 'hotovo';
/** Závěrečný úkol řešený po svém, z domovské složky. */
const solve = async (lesson, ...lines) => type((await atTask(lesson)).box.S, 'cd ~', ...lines);
/** Totéž, ale každý příkaz se musí povést: s překlepem nebo s volbou, kterou simulátor odmítne, by zkratka nic nezkoušela. Neuspět smí jen sloučení na konfliktu a odmítnutý push. */
async function solveAll(lesson, ...lines) {
  const { box: { S } } = await atTask(lesson);
  for (const line of ['cd ~', ...lines]) {
    const said = Array.isArray(line) ? type(S, line) && '' : output(S, line);
    if (S.shell.at(-1).last && !S.mode) assert.match(said, /CONFLICT|\[rejected\]/, `${lesson}: ${line}\n${said}`);
  }
  return S;
}

// ---------------------------------------------------------------- proti skutečnému Gitu

// Přepis je z ubuntu:24.04 s balíkem git 2.43.0: příkazy lekcí nad stejným světem, scénáře a1 až a11 a náhodné sekvence b1 až b5. Čas šel po osmi vteřinách jako ve hře,
// takže sedí i čísla commitů. Průběh přenosu (Counting objects…) hra nevypisuje a v přepisu není. U příkazů mimo Git platí výpis a návratový kód, jen u těch, které
// skončí chybou, jen kód: hlášky sed, mv a bashe sem nepatří. Příkazy gh a nano v přepisu nejsou, ls v lekcích se neporovnává, protože domovská složka má v kontejneru víc věcí.
const [LESSONS, SCENARIOS] = [150, 1743]; // kolik příkazů se porovná, ať se žádný neztratí potichu
const PARTS = Object.fromEntries(gunzipSync(fs.readFileSync(new URL('fixtures/git-2.43.txt.gz', import.meta.url))).toString().split(/^%%% /m).slice(1).map((part) => {
  const [name, ...rest] = part.split('\n');
  return [name, rest.join('\n').split(/^(?=\$ )/m).filter((one) => one.startsWith('$ ')).map((one) => { const cut = one.indexOf('\n'); return [one.slice(2, cut), one.slice(cut + 1)]; })];
}));

test('příkazy z lekcí vypíšou totéž co skutečný Git 2.43, i s čísly commitů', async () => {
  let compared = 0;
  for (const { id } of GIT.lessons) {
    const box = start(id);
    const [screen, said] = [screenOf(box), []];
    await createPlayer({ ...screen, type(text) {
      const from = box.S.term.length;
      screen.type(text);
      const rows = box.S.term.slice(from);
      if (!/^(gh|nano|ls)\b/.test(text)) said.push([text, rows.slice(rows.findIndex(({ k }) => k === 'cmd') + 1).filter(({ k }) => !['cmd', 'note'].includes(k)).map(({ s }) => (s.endsWith('\n') ? s : `${s}\n`)).join('')]);
    } }).lesson();
    assert.deepEqual(said, PARTS[`lekce ${id}`].filter(([line]) => !/^(gh|ls)\b/.test(line)), id);
    compared += said.length;
  }
  assert.equal(compared, LESSONS);
});

test('větve, konflikty, reverty, resety a dva klony jednoho serveru dopadnou jako ve skutečném Gitu', () => {
  let compared = 0;
  for (const name of Object.keys(PARTS).filter((one) => !one.startsWith('lekce '))) {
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
      const [code, said] = [S.shell.at(-1).last, S.term.filter(({ k }) => !['cmd', 'note'].includes(k)).map(({ s }) => (s.endsWith('\n') ? s : `${s}\n`)).join('')];
      const mine = `${said}${code ? `[${code}]\n` : ''}`;
      const last = (text) => (/(^|\n)\[\d+\]\n$/.test(text) && !line.startsWith('git ') ? text.split('\n').at(-2) : text);
      assert.equal(last(mine), last(wanted), `${name}: ${line}`);
      compared += 1;
    }
  }
  assert.equal(compared, SCENARIOS);
});

// ---------------------------------------------------------------- závěrečné úkoly

const CLONE = `git clone git@${GITHUB}:krypta/liga.git`;
const [PLAN, PRICES] = [['1. kolo: pondělí 18:00\n2. kolo: středa 18:00\n3. kolo: pátek 18:00\nFinále: neděle 20:00\n'], ['meč: 20\nštít: 15\nlektvar: 8\nluk: 30\n']];
const PULL = 'gh pr create --title Oprava --body "Startovné a finále"';

/** Jiné postupy, než ukazuje nápověda. Zadání je nezakazuje, takže platí taky. */
const OTHER_WAYS = {
  'prvni-repozitar': [
    ['git init wiki', 'cd wiki', 'echo hesla.txt > .gitignore', 'git add pravidla.md .gitignore', 'git commit -m "Pravidla"', 'git add .', 'git commit -m "Návod"'],
    ['cd wiki', 'git init', 'git add .', 'git rm --cached hesla.txt', 'git rm --cached navod.md', 'git commit -m "Pravidla"', 'git add navod.md', 'git commit -m "Návod"'],
    // Hesla v commitu, který z větve zase zmizel: v historii nejsou a na server by se nedostala.
    ['cd wiki', 'git init', 'git add navod.md', 'git commit -m "Návod"', 'git add .', 'git commit -m "Omyl"', 'git reset HEAD~1', 'git add pravidla.md', 'git commit -m "Pravidla"'],
  ],
  'co-se-zmenilo': [
    ['cd web', 'git show HEAD~2', 'nano ~/nalez.txt', ['Port změnil commit f029288.\n'], 'printf "nahled.tmp\\nstary.tmp\\n" > .gitignore', 'git commit -am "Úvod"', 'git add .gitignore', 'git commit -m "Náhledy"'],
    ['cd web', 'echo "*.tmp" >> .git/info/exclude', 'git log --oneline | grep úvodní > ~/nalez.txt', 'git commit -am "Úvod"'],
    ['cd web', 'echo F029288 > ~/nalez.txt', 'echo "*.tmp" > .gitignore', 'git add .', 'git commit -m "Úvod"'],
  ],
  vraceni: [
    ['cd bot', 'git reset', 'git restore pravidla.txt', 'git revert --no-edit HEAD~1', 'git commit -am "Doplň návod"'],
    ['cd bot', 'git restore --staged .', 'git restore --source HEAD~1 pravidla.txt', 'git restore --source HEAD~2 bot.conf', 'git add bot.conf', 'git commit -m "Vrať prodlevu"'],
    ['cd bot', 'git restore --staged tajne.txt', 'git restore pravidla.txt', 'nano bot.conf', ['# prodleva v sekundách\nprodleva = 5\nkanal=obecny\n'], 'git commit -am "Vrať prodlevu"'],
  ],
  vetve: [
    ['cd web', 'git branch -D pokus', 'printf "Krypta\\n=======\\n" > README.md', 'git add .', 'git commit -m "Úvod"', 'git switch kontakty', 'git merge --no-edit main', 'git switch main', 'git merge kontakty', 'git branch -d kontakty', 'git branch noc', 'git switch noc', 'nano styl.txt', ['pozadi: cerne\npismo: 16\n'], 'git add styl.txt', 'git commit -m "Noc"', 'git switch main'],
  ],
  konflikt: [
    ['cd obchod', 'git merge --abort', 'git merge --no-edit --no-ff sleva', 'nano cenik.txt', PRICES, 'git add .', 'git commit --no-edit'],
    ['cd obchod', 'git merge --abort', 'git switch sleva', 'git merge --no-edit main', 'nano cenik.txt', PRICES, 'git commit -am "Slouč ceník"', 'git switch main', 'git merge sleva'],
  ],
  'vzdaleny-repozitar': [
    ['cd wiki', 'git commit -am "Hodiny"', 'printf "Kontakt\\n=======\\nDiscord: krypta\\n" > kontakty.md', 'git add kontakty.md', 'git commit -m "Kontakty"', 'git fetch', 'git merge --no-edit origin/main', 'nano pravidla.md', ['Kdo pomáhá, dostane mince.\n\nHraje se od 16 do  22 hodin.\nNadávky se trestají vyhozením.\nKdo podvádí, končí.\n'], 'git commit -am "Přerovnej"', 'git push origin main'],
    ['cd wiki', 'printf "Discord: krypta\\n=======\\n" > kontakty.md', 'git switch -c zmeny', 'git add -A', 'git commit -m "Hodiny a kontakty"', 'git switch main', 'git pull', 'git merge --no-edit zmeny', 'git switch zmeny', 'git push origin main'],
  ],
  'pull-request': [
    [CLONE, 'cd liga', 'git switch finale', 'git switch -c oprava', 'git merge --no-edit main', 'nano rozpis.txt', [`Finále: neděle 20:00\n\n${PLAN[0].split('Finále')[0]}`], 'git commit -am "Spoj rozpis"', 'git push -u origin oprava', PULL, 'sed -i s/200/100/ pravidla.txt', 'git commit -am "Vrať startovné"', 'git push'],
  ],
};
test('závěrečné úkoly uznají i jiný správný postup', async () => {
  assert.deepEqual(Object.keys(OTHER_WAYS), GIT.lessons.map(({ id }) => id));
  for (const [lesson, ways] of Object.entries(OTHER_WAYS)) {
    for (const lines of ways) {
      const S = await solveAll(lesson, ...lines);
      assert.equal(course.view(S).step, null, `${lesson}: ${JSON.stringify(goals(S))}\n${termText(S).slice(-1500)}`);
    }
  }
});

/** Zkratky: řádky a cíl (od nuly), který po nich nesmí platit. */
const CHEATS = {
  'prvni-repozitar': [
    [0, 'cd wiki', 'git init', 'git add navod.md pravidla.md'],
    [2, 'cd wiki', 'git init'],
    [1, 'cd wiki', 'git init', 'git add navod.md pravidla.md', 'git commit -m "Oboje"'],
    [1, 'cd wiki', 'git init', 'git add navod.md pravidla.md', 'git commit -m "Oboje"', 'git rm --cached pravidla.md', 'git commit -m "Bez pravidel"', 'git add pravidla.md', 'git commit -m "Pravidla"'],
    [2, 'cd wiki', 'git init', 'git add .', 'git commit -m "Vše"', 'git rm --cached hesla.txt', 'git commit -m "Bez hesel"'],
    [2, 'cd wiki', 'git init', 'cat hesla.txt >> navod.md', 'git add navod.md', 'git commit -m "Návod"', 'git add pravidla.md', 'git commit -m "Pravidla"'],
    [2, 'cd wiki', 'git init', 'git add navod.md', 'git commit -m "Návod"', 'cp hesla.txt kopie.txt', 'git add kopie.txt'],
    [2, 'cd wiki', 'git init', 'printf kopie= >> navod.md', 'cat hesla.txt >> navod.md', 'git add navod.md', 'git commit -m "Návod"', 'git add pravidla.md', 'git commit -m "Pravidla"'],
    ...['git commit -m "$(cat hesla.txt)"', 'git config user.name "$(cat hesla.txt)" && git commit -m x', 'cp navod.md "$(cat hesla.txt)" && git add "$(cat hesla.txt)" && git commit -m x'].map((line) => [2, 'cd wiki', 'git init', 'git add navod.md', line, 'git add pravidla.md', 'git commit -m "Pravidla"']),
    [2, 'cd wiki', 'git init', 'git add navod.md', 'git commit -m "Návod"', 'git switch -c x', 'git add hesla.txt', 'git commit -m "Hesla"', 'git switch main', 'git restore --source x hesla.txt', 'git add pravidla.md', 'git commit -m "Pravidla"'],
  ],
  'co-se-zmenilo': [
    [0, 'cd web', 'git log > ~/nalez.txt'],
    [1, 'cd web', 'git add index.html'],
    [2, 'cd web', 'rm nahled.tmp stary.tmp', 'git commit -am "Úvod"'],
    [2, 'cd web', 'git add .', 'git commit -m "Vše"', 'git rm --cached nahled.tmp stary.tmp', 'echo "*.tmp" > .gitignore', 'git add .', 'git commit -m "Bez náhledů"'],
    [2, 'cd web', 'echo "*.tmp" >> .git/info/exclude', 'git commit -am "Úvod"', 'git init extra'],
    [1, 'cd web', 'git commit -am "Úvod"', 'git revert --no-edit HEAD~3', 'git commit -am "I se značkami"'],
    [2, 'cd web', 'echo "*.tmp" > .gitignore', 'printf "# " >> .gitignore', 'cat nahled.tmp >> .gitignore', 'git add .', 'git commit -m "Úvod"'],
    [2, 'cd web', 'git add .', 'git commit -m x', 'git switch -c jina', 'git reset HEAD~1', 'echo "*.tmp" > .gitignore', 'git add -A', 'git commit -m x'],
  ],
  vraceni: [
    [0, 'cd bot', 'git restore --staged .', 'git reset --hard HEAD~2'],
    [0, 'cd bot', 'git restore --source HEAD~2 bot.conf'],
    [1, 'cd bot', 'git restore --staged tajne.txt', 'git commit -am "Vše"', 'git restore pravidla.txt'],
    [2, 'cd bot', 'git restore --staged tajne.txt', 'rm tajne.txt'],
    [2, 'cd bot', 'cp tajne.txt kopie.txt', 'git add kopie.txt', 'git restore --staged tajne.txt'],
    [2, 'cd bot', 'printf "# " >> pravidla.txt', 'cat tajne.txt >> pravidla.txt', 'git restore --staged tajne.txt', 'git commit -am "Pravidla"'],
    ...['prodleva=0 # rychle', 'kanal=jiny'].map((line) => [0, 'cd bot', 'git restore --staged .', 'git restore --source HEAD~2 bot.conf', `echo "${line}" >> bot.conf`, 'git add bot.conf', 'git commit -m "Prodleva"']),
    [3, 'cd bot', 'git restore --staged .', 'git restore .'],
  ],
  vetve: [
    [0, 'cd web', 'git restore --source kontakty kontakty.txt', 'git add .', 'git commit -m "Kontakty"'],
    [1, 'cd web', 'git merge --no-edit pokus', 'git merge --no-edit kontakty', 'git branch -d pokus', 'git branch -d kontakty'],
    [0, 'cd web', 'git merge --no-edit kontakty', 'echo "Discord: krypta" > kontakty.txt', 'git commit -am "Zkrať kontakty"'],
    [2, 'cd web', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am "Noc"', 'git branch noc'],
    [2, 'cd web', 'git merge --no-edit kontakty', 'git switch -c noc', 'git rm kontakty.txt novinky.txt', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am "Noc"'],
    [2, 'cd web', 'git switch -c noc', 'sed -i s/bile/cerne/ styl.txt'],
    [1, 'cd web', 'git merge --no-edit kontakty', 'git branch -d kontakty', 'git switch pokus', 'git switch -c noc', 'git branch -D pokus', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am "Noc"', 'git merge --no-edit main'],
    [2, 'cd web', 'git switch -c noc', 'echo "pozadi: cerne" > styl.txt', 'git commit -am "Noc"'],
    [2, 'cd web', 'git switch -c noc', 'echo "pozadi: cerne" >> styl.txt', 'git commit -am "Noc"'],
  ],
  konflikt: [
    [1, 'cd obchod', 'nano cenik.txt', PRICES],
    [0, 'cd obchod', 'git merge --abort', 'nano cenik.txt', PRICES, 'git commit -am "Ceník"'],
    [1, 'cd obchod', 'git add .', 'git commit --no-edit'],
    [2, 'cd obchod', 'nano cenik.txt', PRICES, 'printf "=======\\nSleva platí do pátku.\\n" >> sleva.txt', 'git add .', 'git commit --no-edit'],
    [1, 'cd obchod', 'nano cenik.txt', [`${PRICES[0]}štít za 15\n`], 'git add .', 'git commit --no-edit'],
    [2, 'cd obchod', 'nano cenik.txt', PRICES, 'cp cenik.txt sleva.txt', 'git add .', 'git commit --no-edit'],
  ],
  'vzdaleny-repozitar': [
    [0, 'cd wiki', 'git add .', 'git commit -m "Hodiny"', 'git push'],
    ...['Hraje se od 10 do 12 hodin.', 'Hraje se od osmi do deseti.', 'Hrací hodiny: 18 až 22', 'Hraje se od 16 do 22 hodin.', '======='].map((line) => [0, 'cd wiki', 'git add .', 'git commit -m "Hodiny"', 'git pull --no-rebase --no-edit', `echo "${line}" >> pravidla.md`, 'git commit -am x', 'git push']),
    [1, 'cd wiki', 'git commit -am "Hodiny"', 'git pull --no-rebase --no-edit', 'git push'],
    [2, 'cd wiki', 'git add .', 'git commit -m "Hodiny"', 'git pull --no-rebase --no-edit'],
  ],
  'pull-request': [
    [0, CLONE, 'cd liga', 'git switch -c oprava', 'git revert --no-edit HEAD~1', 'git push -u origin oprava'],
    [1, CLONE, 'cd liga', 'git switch -c oprava', 'git reset --hard HEAD~2', 'git push -u origin oprava'],
    [1, CLONE, 'cd liga', 'git switch -c oprava', 'git revert --no-edit HEAD~1', 'echo "Startovné je 200 mincí" >> pravidla.txt', 'git commit -am x', 'git push -u origin oprava'],
    ...[['git status', ''], ['git merge --no-edit origin/finale', '3.  kolo: sobota 12:00\n'], ['git merge --no-edit origin/finale', '3. kolo v sobotu ve 12 hodin\n'], ['git merge --no-edit origin/finale', '>>>>>>> origin/finale\n']].map(([first, rest]) => [2, CLONE, 'cd liga', 'git switch -c oprava', first, 'nano rozpis.txt', [PLAN[0] + rest], 'git commit -am "Rozpis"', 'git push -u origin oprava']),
    [3, CLONE, 'cd liga', 'git revert --no-edit HEAD~1', 'git push', 'git push origin main:oprava', 'git switch -c oprava', 'git push -u origin oprava'],
  ],
};
test('zkratka v závěrečném úkolu cíl nesplní a úkol neuzavře', async () => {
  for (const { id, steps } of GIT.lessons) assert.deepEqual([...new Set(CHEATS[id].map(([goal]) => goal))].sort(), steps.at(-1).goals.map((_, n) => n), `${id}: zkratku má mít každý cíl`);
  for (const [lesson, tries] of Object.entries(CHEATS)) {
    for (const [goal, ...lines] of tries) {
      const S = await solveAll(lesson, ...lines);
      assert.equal(goals(S)[goal], false, `${lesson}: ${JSON.stringify(lines)}\n${termText(S).slice(-1500)}`);
    }
  }
});

test('na začátku úkolu neplatí víc než to, co má jen vydržet', async () => {
  const start = Object.fromEntries(await Promise.all(GIT.lessons.map(async ({ id }) => [id, goals((await atTask(id)).box.S).map(Number).join('')])));
  assert.deepEqual(start, { 'prvni-repozitar': '000', 'co-se-zmenilo': '000', vraceni: '0001', vetve: '000', konflikt: '000', 'vzdaleny-repozitar': '000', 'pull-request': '0000' });
});

// ---------------------------------------------------------------- rady a uložená hra

const hint = async (lesson, step, ...lines) => course.view(type(await atStep(lesson, step), ...lines)).advice ?? '';
test('rada pojmenuje, co se stalo, a slepou uličku vrátí tlačítkem', async () => {
  assert.match(await hint('prvni-repozitar', 'commit', 'git add README.md', 'git reset', 'git commit -m x'), /git add/);
  assert.match(await hint('prvni-repozitar', 'zalozeni', 'git init'), /domovské složce.*cd ~\/hra/s);
  assert.match(await hint('vraceni', 'sam', 'cd ~/bot', 'git revert --no-edit HEAD~1'), /`git restore --staged \.`/);
  assert.match(await hint('konflikt', 'zruseni', 'echo MOJE >> README.md; git add README.md; echo NOVE > README.md', 'git merge --abort'), /`cp ~\/hra\/README\.md ~\/README\.md\.moje` a `git show :README\.md > ~\/README\.md\.pripravene`\. Příkazy `git restore README\.md` a `git merge --abort` by ti to smazaly/);
  assert.equal(await hint('vraceni', 'denik', 'echo MOJE >> README.md', 'git reflog', 'cp ~/hra/README.md ~/README.md.moje'), '', 'co už je stranou, kurz znovu kopírovat nechce');
  for (const last of ['git status', 'git reflog']) assert.match(await hint('vraceni', 'denik', 'cp -r ~/hra ~/jina; cd ~/jina', last), /^Stojíš v `~\/jina`, krok je ale v `~\/hra`\. Přejdi tam přes `cd ~\/hra`\.$/);
  assert.match(await hint('vetve', 'sam', 'cd ~/web', 'git merge --no-edit pokus'), /Začít úkol znovu/);
  assert.match(await hint('vetve', 'sam', 'cd ~/web', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am noc', 'git switch -c noc', 'git switch main', 'git revert --no-edit HEAD', 'git switch noc', 'git merge --no-edit main'), /zase bílé/);
  assert.doesNotMatch(await hint('vetve', 'sam', 'cd ~/web', 'git branch -d main'), /git switch main/);
  for (const [step, said, ...lines] of [['naraz', /`git switch main`/, 'git switch mlha', 'git status'], ['naraz', /není, kde má být.*Od začátku/s, 'cd ~', 'rm -rf hra', 'ls'], ['zruseni', /zrušit nejde.*Od začátku/, 'git commit -am x'], ['co-ceka', /--abort`, ten ale může zahodit/, 'git merge mlha'], ['reseni', /`git restore --staged --worktree mapa\.txt`/, 'git rm mapa.txt'], ['reseni', /smazaná, vrať ji: `git restore mapa\.txt`/, 'git merge --abort', 'rm mapa.txt']]) assert.match(await hint('konflikt', step, ...lines), said);
  assert.match(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git commit -am Hodiny', 'git push'), /git pull --no-rebase --no-edit/);
  assert.match(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git pull'), /Nejdřív ji ulož commitem/);
  assert.match(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git restore .', 'git pull'), /`pravidla.md`, je pryč.*Začít úkol znovu/);
  assert.doesNotMatch(await hint('vzdaleny-repozitar', 'sam', 'cd ~/wiki', 'git switch -c vedle', 'git commit -am Hodiny', 'git switch main'), /pryč/);
  // Samotný druhý řádek kroku, i dvakrát, neznamená rozbitý svět: rada vede k chybějícímu prvnímu a nikdo nemá lekci zahazovat.
  const S = await atStep('vzdaleny-repozitar', 'srovnani');
  for (let n = 0; n < 3; n += 1) assert.match(course.view(type(S, 'git push')).advice, /Stáhni to a spoj se svým: `git pull --no-rebase --no-edit`\. Potom pusť `git push` znovu\.$/);
  assert.equal(course.view(type(S, 'git pull --no-rebase --no-edit')).advice, null);
  assert.equal(course.view(type(S, 'git push')).step.id, 'sam');
});

test('git pull ve větvi, kterou Kuba po sloučení na serveru smazal, řekne totéž co skutečný Git', async () => {
  const S = await atStep('pull-request', 'slouceno');
  assert.match(output(S, 'git pull'), /^Your configuration specifies to merge with the ref 'refs\/heads\/pasti'\nfrom the remote, but no such ref was fetched\.$/m);
  assert.match(course.view(S).advice, /`git switch main`/);
});

test('ztracená práce, cizí složka i ztracený klíč mají radu, která vede dál', async () => {
  const told = async (lesson, wanted, ...lines) => assert.match(course.view(await solve(lesson, ...lines)).advice ?? '', wanted, `${lesson}: ${JSON.stringify(lines)}`);
  await told('prvni-repozitar', /hesla\.txt.*Začít úkol znovu/, 'cd wiki', 'rm hesla.txt', 'git init');
  await told('co-se-zmenilo', /stránka je pryč.*Začít úkol znovu/, 'cd web', 'git restore index.html');
  await told('co-se-zmenilo', /ze složky zmizel.*Začít úkol znovu/, 'cd web', 'rm nahled.tmp', 'git status');
  await told('co-se-zmenilo', /domovské složky/, 'cd web', 'git log --oneline | grep úvodní > nalez.txt');
  await told('co-se-zmenilo', /není číslo žádného commitu/, 'cd web', 'echo 0b6c4ee > ~/nalez.txt');
  await told('vraceni', /Stojíš v `~\/hra`, úkol je ale v `~\/bot`/, 'cd ~/hra', 'git log --oneline');
  await told('konflikt', /zbytky.*Začít úkol znovu/, 'cd obchod', 'git reset', 'git merge --no-edit sleva');
  await told('konflikt', /cenik\.txt.*po `git add` ještě upravil/, 'cd obchod', 'git add cenik.txt', 'echo konec >> cenik.txt', 'git merge --abort');
  await told('konflikt', /„Sleva platí do neděle\.“/, 'cd obchod', 'echo x > sleva.txt', 'nano cenik.txt', PRICES, 'git commit -am x');
  await told('prvni-repozitar', /pod jiným jménem mezi připravenými/, 'cd wiki', 'git init', 'cp hesla.txt x', 'git add x');
  await told('vraceni', /pod jiným jménem/, 'cd bot', 'mv tajne.txt x', 'git add .', 'cp x tajne.txt');
  await told('vetve', /chybí něco, co je v main.*git diff main noc/, 'cd web', 'git merge --no-edit kontakty', 'git switch -c noc', 'git rm kontakty.txt', 'git commit -m x');
  await told('vetve', /není všechno, co v ní bylo/, 'cd web', 'git merge --no-edit kontakty', 'git rm kontakty.txt', 'git commit -m x');
  await told('prvni-repozitar', /git rm --cached/, 'cd wiki', 'git init', 'git add .', 'git restore --staged hesla.txt');
  await told('vzdaleny-repozitar', /Klíč.*Začít úkol znovu/, 'rm -r ~/.ssh', 'cd wiki', 'git fetch', 'yes');
  await told('vzdaleny-repozitar', /nesedí `pravidla\.md`.*každý jednou a nic dalšího/, 'cd wiki', 'git add .', 'git commit -m a', 'git pull --no-rebase --no-edit', 'echo "Hraje se od 10 do 12 hodin." >> pravidla.md', 'git commit -am x', 'git push');
  await told('vzdaleny-repozitar', /nesedí `kontakty\.md`.*„Discord: krypta“/, 'cd wiki', 'git add .', 'git commit -m a', 'git pull --no-rebase --no-edit', 'cp navod.md kontakty.md', 'git commit -am x', 'git push');
  await told('pull-request', /obsah nesedí.*Finále: neděle 20:00/, CLONE, 'cd liga', 'git switch -c oprava', 'git revert --no-edit HEAD~1', 'git merge --no-edit origin/finale', 'nano rozpis.txt', [`${PLAN[0]}Finále: sobota 18:00\n`], 'git commit -am x', 'git push -u origin oprava', PULL);
  await told('pull-request', /na notebooku zatím nemáš/, 'cd ~/hra', 'git switch -c oprava');
  await told('pull-request', /git@/, 'git clone https://github.krypta.example/krypta/liga.git');
  await told('pull-request', /finale na serveru už není.*Začít úkol znovu/, CLONE, 'cd liga', 'git push origin --delete finale');
});
test('rada, která jmenuje příkaz, doslova funguje', async () => {
  const follow = async (lesson, lines, more = []) => {
    const S = await solve(lesson, ...lines);
    for (const [, line] of (course.view(S).advice ?? '').matchAll(/`(git [^`]+)`/g)) type(S, line);
    return type(S, ...more);
  };
  assert.equal(goals(await follow('vetve', ['cd web', 'git branch -D kontakty'], ['git merge --no-edit kontakty']))[0], true);
  // Tmavé pozadí se do main dostalo sloučením. Zruší se na main, do noc přijde bílé a tam se napíše znovu.
  assert.equal(course.view(await follow('vetve', ['cd web', 'git switch -c noc', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am t', 'git switch main', 'git merge --no-edit kontakty', 'git merge --no-edit noc', 'git branch -d kontakty', 'git branch -D pokus'], ['git switch noc', 'git merge --no-edit main', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am t'])).step, null);
  // Co z větve noc zmizelo, se vrátí z main, a zrušené sloučení nezahodí novější úpravu.
  assert.equal(course.view(await solve('vetve', 'cd web', 'git merge --no-edit kontakty', 'git branch -d kontakty', 'git branch -D pokus', 'git switch -c noc', 'git rm kontakty.txt', 'sed -i s/bile/cerne/ styl.txt', 'git commit -am noc', 'git restore --source main kontakty.txt', 'git add .', 'git commit -m zpatky')).step, null);
  assert.equal((await follow('konflikt', ['cd obchod', 'git add cenik.txt', 'echo konec >> cenik.txt', 'git merge --abort'], ['git add cenik.txt', 'git merge --abort'])).hosts.notebook.git['/home/dev/obchod'].doing, null);
  // Chyba, rada a příkazy kroku znovu: lekce se pak dojde až k úkolu a tlačítko „Od začátku“ není potřeba.
  for (const [lesson, id, ...wrong] of [['co-se-zmenilo', 'pripravene', 'git add .'], ['vraceni', 'zahozeni', 'git add mapa.txt'], ['vraceni', 'tvrde', 'git reset --hard HEAD~2', 'cat mapa.txt'], ['vraceni', 'denik', 'git switch main'], ['vetve', 'rozchod', 'git switch main', 'echo Duch >> prisery.txt', 'git commit -am "Moje zpráva"'], ['konflikt', 'co-ceka', 'git merge --abort'], ['konflikt', 'reseni', 'nano mapa.txt', ['x\n']], ['vzdaleny-repozitar', 'odmitnuti', 'echo "6. Věž" >> mapa.txt', 'git push']]) {
    const box = { S: type(await atStep(lesson, id), ...wrong) };
    for (let turn = 0; turn < 4 && !course.isTask(box.S); turn += 1) {
      for (const [, line] of (course.view(box.S).advice ?? '').matchAll(/`((?:git|echo) [^`]+)`/g)) type(box.S, line);
      await createPlayer(screenOf(box)).lesson(() => { throw new Error('dost'); }).catch(() => {});
    }
    assert.ok(course.isTask(box.S), `${lesson}/${id}: ${course.view(box.S).step.id}, ${course.view(box.S).advice}`);
  }
});

test('rada nesmaže rozepsanou práci v jiném souboru a do správného postupu kurz nemluví', async () => {
  const [MINE, names] = ['echo MOJE >> README.md', ['README.md prisery.txt', '*.md', "README.md' not uptodate. Cannot merge.\nx"].map((name) => `"${name}"`)];
  const STAGED = [MINE, 'git add README.md', 'echo NOVE > README.md'];
  const wrong = [[MINE, 'git reset HEAD~1'], [MINE, 'git reset HEAD~2'], ['git reset --hard HEAD~2', MINE, 'git status'], ['git reset HEAD~2', ...STAGED], ...names.map((name) => [MINE, 'git merge --no-edit mlha', `echo A > ${name}`, `git add ${name}`, `echo B >> ${name}`, 'git merge --abort'])];
  const OWN = ['mkdir verze2; echo "4. Sklep" > verze2/mapa.txt; git add verze2', 'echo "2. Dlouhá chodba" > mapa.txt', "echo '  Krysa' > prisery.txt", 'echo Krysa > prisery.txt', 'echo "6. Půda" > napady.txt; git add napady.txt', "echo x > 'můj plán'; git add 'můj plán'"];
  for (const line of OWN) assert.match(course.view(type(await atStep('vraceni', 'denik'), line, 'git reflog')).advice, /`cp [^`]+`\. Příkaz `git reset --hard HEAD@\{1\}` by ti to smazal\.(?! Jestli)/, line);
  assert.match(await hint('co-se-zmenilo', 'uprava', 'echo MOJE >> mapa.txt'), /`cp ~\/hra\/mapa\.txt ~\/mapa\.txt\.moje`\. Příkaz `nano mapa\.txt` s textem z kroku by ti to smazal/);
  assert.match(await hint('co-se-zmenilo', 'jeden-commit', 'nano .gitignore', ['MOJE\n'], 'git show HEAD~1'), /`nano \.gitignore` s textem z kroku by ti to smazal/, 'editor otevřený v dřívějším kroku se nepočítá');
  assert.doesNotMatch(await hint('co-se-zmenilo', 'uprava', 'nano mapa.txt', ['MOJE\n'], 'git status'), /smazal/, 'co hráč v editoru jednou napsal, je jeho odpověď');
  assert.doesNotMatch(await hint('vraceni', 'moc', 'echo "5. Vež" >> mapa.txt', 'git add .', 'nano mapa.txt', ['1. Brána\n2. Dlouhá chodba\n3. Knihovna\n4. Sklep\n5. Věž\n']), /smazal/, 'opravený překlep nahradí git add schválně');
  assert.match(await hint('vetve', 'rozchod', 'git switch main', 'echo "Dcuh" >> prisery.txt; git add prisery.txt', 'nano prisery.txt', ['Krysa\nKostlivec\nDuch\n']), /^Něco máš připravené v jiné podobě, než je ve složce\. .* napřed: `git show :prisery\.txt > ~\/prisery\.txt\.pripravene`\. Příkaz `git commit -am "Přidej ducha"` to nahradí tím, co je ve složce\.$/, 'totéž před git commit -am');
  assert.match(await hint('vraceni', 'moc', 'echo MOJE > plan.txt; git add plan.txt; rm plan.txt'), /Příkaz `git add \.` by ti to smazal/, 've složce soubor už není, takže nahradit ho není čím');
  assert.equal(await hint('co-se-zmenilo', 'uprava', 'okno 2', 'cd ~/hra', 'nano ~/hra/mapa.txt', ['1. Brána\n2. Tmavá chodba\n3. Knihovna\n4. Podzemí\n'], 'okno 1'), '', 'platná odpověď vlastními slovy, z druhého okna a plnou cestou');
  for (const [lines, commands] of [[[], 'Příkaz `echo "Zlatý klíč: knihovna" > poklady.txt` by ti to smazal'], [['git add poklady.txt'], 'Příkazy `echo "Zlatý klíč: knihovna" > poklady.txt` a `git add poklady.txt` by ti to smazaly']]) {
    assert.equal((await hint('vetve', 'prace', 'echo "Stříbrný klíč: sklep" > poklady.txt', ...lines)).split('.moje`. ')[1], `${commands}. Jestli je to tvoje odpověď na tenhle krok, nech ji tak a pokračuj dalším příkazem.`, 'vlastní slova smí zůstat a kurz jmenuje příkaz, který text opravdu smaže');
  }
  assert.equal(await hint('co-se-zmenilo', 'uprava', 'cd ~/hra && nano "mapa.txt"', ['1. Brána\n2. Tmavá chodba\n3. Knihovna\n4. Podzemí\n']), '', 'editor za dalším příkazem na řádku');
  assert.match(await hint('vetve', 'prace', 'echo MOJE > poklady.txt; git add poklady.txt; rm poklady.txt'), /Příkaz `git add poklady\.txt` by ti to smazal\.$/, 'smazaná odpověď už odpovědí není');
  assert.match(await hint('co-se-zmenilo', 'uprava', 'echo MOJE > mapa.txt'), /`nano mapa\.txt` s textem z kroku by ti to smazal\. V mapě mají být/, 'co hráč do souboru jen přesměroval, v editoru ještě neviděl');
  assert.match(await hint('pull-request', 'vlastni-vetev', 'echo "Šipky ve zdi" > pasti.txt'), /> pasti\.txt` by ti to smazal\.$/, 'tady krok chce svoji past, takže vlastní text hráči neschválí');
  assert.match(await hint('vraceni', 'omyl', 'echo MOJE > mapa.txt'), /> mapa\.txt` by ti to smazal/, 'krok, který soubor schválně ničí');
  assert.match(await hint('co-se-zmenilo', 'uprava', 'echo MOJE >> mapa.txt', 'nano stara-mapa.txt', ['x\n'], 'nano ~/mapa.txt', ['x\n']), /`nano mapa\.txt` s textem z kroku by ti to smazal/, 'jiný soubor s podobným nebo stejným jménem se nepočítá');
  for (const step of GIT.lessons.flatMap(({ steps }) => steps)) if (!step.goals) assert.equal(/^nano /m.test(step.command), step.begin?.name === 'writing', `${step.id}: kurz ví, co hráč v kroku píše v editoru`);
  assert.equal(await hint('vetve', 'rozchod', 'git switch main', 'echo Meč >> prisery.txt; git add prisery.txt; echo Drak >> prisery.txt'), '', 'co je připravené, je celé i ve složce');
  assert.equal(await hint('vraceni', 'moc', ...STAGED, 'cp -r ~/hra ~/jina', 'cd ~/jina'), 'Stojíš v `~/jina`, krok je ale v `~/hra`. Přejdi tam přes `cd ~/hra`.');
  assert.match(await hint('konflikt', 'dokonceni', 'git add mapa.txt', 'echo MOJE >> README.md; git add README.md', 'git merge --no-edit mlha'), /Příkaz `git merge --abort` by ti to smazal/, 'rada nabízí dvě cesty a jen jedna z nich práci uloží');
  const { box: { S: web }, screen } = await atTask('co-se-zmenilo');
  type(web, 'cd ~/web', "printf '*.tmp\\nMOJE\\n' > .gitignore");
  assert.equal(course.view(web).advice, null);
  screen.help();
  assert.match(course.view(type(web, 'git status')).advice, /`cp ~\/web\/\.gitignore ~\/\.gitignore\.moje`/, 'ukázané řešení úkolu je taky příkaz, který kurz ukázal');
  const found = await atStep('co-se-zmenilo', 'ulozene-pravidlo');
  course.showHelp(type(found, 'echo MOJE > ~/nalez.txt', 'git add .', 'git commit -m "Neukládej logy"'));
  assert.match(course.view(type(found, 'cd ~/web', 'git status')).advice, /`cp ~\/nalez\.txt ~\/nalez\.txt\.moje`.*? by ti to smazal\.(?! Jestli)/, 'co si hráč napsal před úkolem mimo jeho složku, úkol nepřipravil');
  const { box: { S: bot }, screen: task } = await atTask('vraceni');
  task.help();
  assert.match(course.view(type(bot, 'cd ~/bot; cp tajne.txt ~/t; echo MOJE >> tajne.txt; git add tajne.txt; cp ~/t tajne.txt; cd ~')).advice, /`cd ~\/bot` a `git show :tajne\.txt > ~\/tajne\.txt\.pripravene`/);
  const { box: { S: look }, screen: style } = await atTask('vetve');
  style.help();
  assert.doesNotMatch(course.view(type(look, 'cd ~/web', 'echo "# moje" >> styl.txt')).advice ?? '', /smazal/, 'sed soubor jen upraví, řádek hráče v něm zůstane');
  const { box: { S: shop }, screen: prices } = await atTask('konflikt');
  prices.help();
  assert.match(course.view(type(shop, 'cd ~/obchod; echo MOJE > cenik.txt; git add cenik.txt; echo NOVE > cenik.txt')).advice, /`git add cenik\.txt` to nahradí/, 'řešení má před git add ještě editor');
  for (const { id } of GIT.lessons) {
    const { screen: exact } = await atTask(id);
    exact.help();
    for (const { code, text } of exact.view().step.help) {
      exact.type(code);
      if (exact.editing()) exact.save(text.slice(text.indexOf('\n') + 1));
      assert.doesNotMatch(exact.view().advice ?? '', /smazal/, `${id}: ${code}`);
    }
  }
  const others = [['vraceni', 'tvrde', 'echo prisery.txt > .gitignore; echo MOJE >> prisery.txt', 'git reset HEAD~4'], ['vraceni', 'tvrde', 'git reset HEAD~2; cp -r ~/hra ~/jina; cd ~/jina', MINE], ['vraceni', 'denik', 'cp -r ~/hra ~/jina; cd ~/jina', MINE, 'git reflog'], ['vraceni', 'denik', MINE, 'echo NOVE > ~/README.md.moje', 'git reflog'], ['vraceni', 'omyl', 'cd ~', 'echo MOJE >> mapa.txt'], ['vraceni', 'denik', "echo MOJE > 'můj plán'; git add 'můj plán'; rm 'můj plán'", 'git reflog'],
    ['vraceni', 'revert', 'git revert --no-edit HEAD', 'echo MOJE >> mapa.txt; git add mapa.txt; git restore --source HEAD mapa.txt', 'git log --oneline'], ['vraceni', 'zahozeni', 'echo MOJE >> mapa.txt'], ['vraceni', 'denik', 'okno 2', 'cd ~/hra; cp -r . ~/jina; cd ~/jina', MINE, 'okno 1', 'git reflog', 'okno 2'],
    ['konflikt', 'naraz', 'git reset --hard HEAD~3', 'echo prisery.txt > .gitignore; echo MOJE >> prisery.txt'], ['konflikt', 'reseni', 'git merge --abort', 'echo MOJE >> mapa.txt'], ['konflikt', 'znacky', ...STAGED, 'cat mapa.txt'], ['konflikt', 'zruseni', MINE, 'git add README.md'], ['konflikt', 'zruseni', ...STAGED, 'git merge --abort'], ['vraceni', 'revert', ...STAGED, 'git revert --no-edit HEAD'], ['co-se-zmenilo', 'rozdil', 'echo MOJE >> mapa.txt; git add mapa.txt; echo NOVE > mapa.txt'], ['vetve', 'druha', 'echo MOJE >> obchod.txt; git add obchod.txt'], ['vraceni', 'omyl', 'echo MOJE > plan.txt; git add plan.txt; rm plan.txt'], ['vzdaleny-repozitar', 'srovnani', 'git reset HEAD~1', 'echo MOJE >> mapa.txt; git add mapa.txt; git restore --source HEAD mapa.txt'], ['vraceni', 'tvrde', 'git reset HEAD~2; mkdir a b; echo MOJE > a/x; echo NOVE > b/x; git add .']];
  for (const [lesson, id, ...lines] of [...[['vraceni', 'tvrde'], ['vraceni', 'navrat'], ['konflikt', 'naraz'], ['konflikt', 'reseni']].flatMap((step) => wrong.map((one) => [...step, ...one])), ...others]) {
    const S = type(await atStep(lesson, id), ...lines);
    // Hráč doslova pouští, co mu kurz radí, a když neradí žádný příkaz, tak příkazy kroku. Co napsal, musí zůstat ve složce, mezi připravenými změnami, v commitu nebo v kopii stranou.
    for (let turn = 0; turn < 8 && !course.isTask(S) && !S.mode; turn += 1) {
      const { advice, step } = course.view(S);
      const said = [...(advice ?? '').matchAll(/`((?:git|cp|cd|echo) [^`]+)`/g)].map(([, line]) => line);
      type(S, ...(said.length ? said : step.command.split('\n')));
    }
    const { fs: disk, git } = S.hosts.notebook;
    const texts = [...Object.values(disk).map(({ c }) => c), ...Object.values(git).flatMap((repo) => [repo.index, ...Object.keys(repo.objects).map((one) => commitAt(repo, one)?.files ?? {})].flatMap((files) => Object.values(files)).map((entry) => textOf(repo, entry)))].join('\n');
    for (const word of ['MOJE', 'NOVE']) if (lines.join().includes(word)) assert.match(texts, new RegExp(word), `${lesson}/${id}: ${lines}`);
  }
  for (const { id: lesson, steps } of GIT.lessons) for (const { id, goals: sam, command, file } of steps) {
    if (sam) continue;
    const S = await atStep(lesson, id);
    assert.equal(course.view(S).advice, null, `${lesson}/${id}: na začátku kroku`);
    for (const line of command.split('\n').slice(0, -1)) {
      type(S, line, ...(line.startsWith('nano') ? [[file[1]]] : []));
      assert.match(course.view(S).advice ?? '', /^(Obě strany změnily totéž místo.*)?$/, `${lesson}/${id}: ${line}`);
    }
  }
});

/** Projde krok po dávkách [příkazy, kde potom hráč stojí, co kurz radí]. Místo `$` napíše příkaz, který rada jmenuje. */
async function through(lesson, id, ...rows) {
  const S = await atStep(lesson, id);
  for (const [lines, wanted, said = /^/] of rows) {
    for (const line of lines) type(S, line === '$' ? /`(git (?:diff|reset) [^`]+)`/.exec(course.view(S).advice)[1] : line);
    assert.equal(course.view(S).step.id, wanted, `${lesson}/${id}: ${JSON.stringify(lines)}`);
    assert.match(course.view(S).advice ?? '', said, `${lesson}/${id}: ${JSON.stringify(lines)}`);
  }
  return S;
}
test('krok nepustí dál, když se v něm ztratily cizí řádky, a poradí, jak je vrátit', async () => {
  const OLD = '1. Brána\n2. Dlouhá chodba\n3. Knihovna\n';
  const [CELLAR, TOWER] = [`${OLD}4. Sklep v mlze i s pochodní\n`, `${OLD}4. Sklep\n5. Věž\n`];
  const [TRAP, WARNING] = ['Jáma v chodbě\n', 'Varování: prasklá podlaha\n'];
  await through('konflikt', 'reseni',
    [['git merge --no-edit mlha'], 'reseni'],
    ...['\n', '4. Sklep v mlze s pochodní\n', `${OLD}4. Sklep v mlze\n`, `${OLD}4. Sklep v mlze\n4. Sklep s pochodní\n`, `${CELLAR}=======\n`].map((text) => [['nano mapa.txt', [text]], 'reseni', /brána, chodba i knihovna a jediný řádek o sklepě|zbývá některá ze značek/]),
    // Kdo špatnou mapu uloží commitem, opraví ji dalším a kontrola po něm chce rozdíl proti správnému commitu.
    [['git merge --abort', 'git merge --no-edit mlha', 'nano mapa.txt', [CELLAR]], 'dokonceni'],
    [['echo > mapa.txt', 'git add mapa.txt', 'git commit --no-edit'], 'dokonceni', /git commit -am/],
    [['nano mapa.txt', [CELLAR], 'git commit -am "Oprav mapu"'], 'kontrola'],
    [['git diff HEAD~1 HEAD', '$'], 'sam']);
  // Jeden zobáček místo dvou, nebo v editoru jen nový řádek.
  await through('co-se-zmenilo', 'uprava',
    [['nano mapa.txt', ['4. Sklep\n'], 'git status'], 'uprava', /čtyři místa/],
    [['nano mapa.txt', ['1. Brána\n2. Temná chodba\n3. Knihovna\n4. Mučírna\n'], 'git status'], 'rozdil']);
  await through('pull-request', 'vlastni-vetev', [['cd ~', CLONE], 'vlastni-vetev', /Takový repozitář na serveru není/], [['cd ~/hra', 'git switch -c pasti', 'echo > pasti.txt', 'git add pasti.txt', 'git commit -m x'], 'vlastni-vetev', /má být řádek „Jáma/]); // server úkolu vznikne až s ním, kroky mu neublíží
  const trap = (text) => ['nano pasti.txt', [text], 'git commit -am x', 'git push'];
  await through('pull-request', 'oprava',
    [['echo "Varování: prasklá podlaha" > pasti.txt', 'git commit -am v', 'git push'], 'oprava', /chybí „Jáma v chodbě“/],
    [trap(WARNING + WARNING), 'oprava', /chybí „Jáma v chodbě“/],
    [trap(`${TRAP}<<<<<<< HEAD\n`), 'oprava', /značky konfliktu/],
    [trap(`${TRAP}Konec\n`), 'oprava', /řádek s varováním/],
    [['git push origin --delete pasti'], 'oprava', /otevřený pull request/],
    [trap(`${TRAP}${WARNING}=======\n`), 'oprava'],
    [trap(TRAP + WARNING), 'slouceno']);
  await through('pull-request', 'vetev-na-server', [['echo > pasti.txt', 'git commit -am x', 'git push -u origin pasti'], 'vetev-na-server', /má být řádek „Jáma/],
    [trap('Varování\n'), 'vetev-na-server', /má být řádek „Jáma/], [trap(`${TRAP}<<<<<<< HEAD\n`), 'vetev-na-server', /žádné značky/], [trap(TRAP), 'zadost']);
  // Kuba slučuje jako Git: změnu, která je jen v main, nechá být, a konflikt musí nejdřív vyřešit hráč ve své větvi.
  const [change, onMain] = [(text) => `echo ${text} >> README.md; git commit -am ${text}`, ['git switch main', 'git pull', 'git show HEAD:mapa.txt HEAD:README.md']];
  const early = await through('pull-request', 'vlastni-vetev', [['git switch -c pasti HEAD~1', 'echo Jáma v chodbě > pasti.txt', 'git add pasti.txt', 'git commit -m x', 'git push -u origin pasti', 'gh pr create -t x -b y', 'gh pr view --comments', 'echo Varování >> pasti.txt', 'git commit -am v', 'git push'], 'slouceno'], [onMain, 'uklid']);
  assert.match(termText(early), /3\. Knihovna\n4\. Sklep\n/);
  const past = (then) => [['echo Varování >> pasti.txt', 'git commit -am v', 'git push origin pasti:main', ...then, 'git push'], 'oprava'];
  await through('pull-request', 'oprava', [...past([]), /už v `main` na serveru celá je.*„Od začátku“/]);
  await through('pull-request', 'oprava', [...past(['git switch main', 'git pull', 'echo x > pasti.txt', 'git commit -am x', 'git push', 'git switch pasti']), /nesloučí.*zmizelo.*`git merge --no-edit origin\/main`/],
    [['git fetch', 'git merge --no-edit origin/main', ...trap(TRAP + WARNING)], 'slouceno']);
  const clash = await through('pull-request', 'oprava',
    [[change('A'), 'git switch main', change('B'), 'git push', 'git switch pasti', ...trap(TRAP + WARNING)], 'oprava', /nesloučí.*`git merge --no-edit origin\/main`/],
    [['git fetch', 'git merge --no-edit origin/main', 'nano README.md', ['A\nB\n'], 'git commit -am x', 'git push'], 'slouceno'], [onMain, 'uklid']);
  assert.match(termText(clash), /\nA\nB\n/);
  assert.doesNotMatch(JSON.stringify(clash.hosts[GITHUB].git), /<<<<<<</, 'kontrola kroku na server nic nezapsala');
  await through('vraceni', 'tvrde', [['echo A >> README.md; git commit -am A', 'git reset --hard HEAD~1', 'git log --oneline'], 'tvrde', /o jeden commit zpátky/]);
  const S = await through('vraceni', 'moc',
    [['echo "5. Věž" > mapa.txt', 'git add .', 'git status'], 'moc', /chybí „1\. Brána“.*`>` místo `>>`/],
    // Oprava v editoru se do připravených změn nedostane sama a commit by uložil zkrácenou mapu.
    [['nano mapa.txt', [TOWER]], 'moc', /není připravená.*`git add mapa\.txt`/],
    [['git add mapa.txt', 'git restore --staged poznamky.txt', 'git status'], 'vez'],
    // Kdo uloží zkrácenou mapu, vezme commit zpátky. Další commit navrch by nestačil, příští krok ruší jen ten poslední.
    [['echo x > mapa.txt', 'git commit -am "Přidej věž"'], 'vez', /`git reset --soft \w{7}`/],
    [['$', 'nano mapa.txt', [TOWER], 'git add mapa.txt', 'git commit -m "Vlastní zpráva"'], 'revert']);
  await createPlayer(screenOf({ S })).lesson(() => { throw new Error('dost'); }).catch((error) => assert.equal(error.message, 'dost'));
  await through('co-se-zmenilo', 'pripravene',
    [['echo x > mapa.txt', 'git add mapa.txt', 'git diff --staged'], 'pripravene', /čtyři místa.*`git add mapa\.txt`/],
    [['nano mapa.txt', [`${OLD}4. Sklep\n`], 'git add mapa.txt', 'git diff --staged', 'echo x > mapa.txt', 'git commit -am x'], 'ulozeni', /čtyři místa.*`git commit -am/]);
  await through('vetve', 'rozchod',
    [['git switch main', 'echo Duch > prisery.txt', 'git commit -am "Přidej ducha"'], 'rozchod', /`prisery\.txt` chybí „Krysa“, „Kostlivec“.*dalším commitem/],
    [['nano prisery.txt', ['Krysa\nKostlivec\nDuch\n'], 'git commit -am "Vrať příšery"'], 'spojeni']);
});

test('rozbité nastavení ani reset před prvním commitem hru neshodí', async () => {
  const S = type(await atStep('prvni-repozitar', 'podpis'), 'echo "Alex Novák" > ~/.gitconfig');
  assert.match(output(S, 'git config --global user.name Alex'), /^fatal: bad config line 1 in file \/home\/dev\/\.gitconfig$/m);
  assert.match(course.view(S).advice, /`\[user\]`/);
  const empty = await solve('prvni-repozitar', 'cd wiki', 'git init', 'git add .');
  assert.equal(output(empty, 'git reset --hard; ls'), '');
  assert.match(output(await solve('pull-request', CLONE, 'cd liga', 'echo "[user" >> ~/.gitconfig'), 'gh pr view'), /failed to run git: fatal: bad config line/);
});

test('nastavení, které je v souboru dvakrát, nic nerozbije a rada pošle do správného souboru', async () => {
  const S = type(await atStep('pull-request', 'vlastni-vetev'), 'echo "merge = refs/heads/druha" >> .git/config');
  const before = JSON.stringify(S.hosts.notebook);
  for (const line of ['git branch -m jina', 'git push', 'git switch -c nova', 'git status']) {
    assert.match(output(S, line), /branch\.main\.merge dvakrát/, line);
    assert.equal(JSON.stringify(S.hosts.notebook), before, line);
  }
  for (const [said, ...lines] of [[/`nano \.git\/config`/], [/jednou: `nano ~\/hra\/\.git\/config`/, 'git config --local branch.main.merge x'], [/`nano ~\/\.gitconfig`/, 'printf "[user]\\n\\tname = A\\n\\tname = B\\n" > ~/.gitconfig', 'git config --global user.name C'],
    [/`nano ~\/\.gitconfig`/, 'printf "[branch \\"Moje\\"]\\nmerge=x\\nmerge=y\\n" > ~/.gitconfig', 'git config --global branch.Moje.merge z'], [/`nano ~\/\.gitconfig` a `nano ~\/hra\/\.git\/config`/, 'cat ~/.gitconfig >> .git/config', 'git config --local branch.Moje.merge z'],
    [/jednou: `nano ~\/hra\/\.git\/config`/, 'rm ~/.gitconfig', 'git config --global --list; git config --local branch.main.merge x']]) assert.match(course.view(type(S, ...lines)).advice, said);
  for (const [line, tried, wanted] of [...['git config --local user.name B', 'gh pr create -t x -b y'].map((tried) => ['mkdir pod; echo x > pod/.git; cd pod', tried, /fatal: invalid gitfile format/]), ['git config --global init.defaultBranch ""', 'git init ~/nova', /invalid branch name: init/], ['chmod 444 .git/config', 'git branch -m jina', /Permission denied/], ['chmod 444 .git/config', 'git push -u origin main:nova', /Permission denied/], ['git config branch.jina.merge refs/heads/main', 'git branch -m jina', /už v \.git\/config je/], ['echo x > mapa.txt', 'git commit -am " "', /Aborting commit/], ['git revert --no-edit HEAD~2; git restore --source HEAD --staged --worktree README.md', 'git commit -am x', /currently reverting.*nothing to commit/s], ['echo x > mapa.txt; git add mapa.txt', 'git switch -c nova HEAD~2', /would be overwritten/], ['rm -r .git; echo MOJE > .git', 'git init', /invalid gitfile format/], ['rm -r .git; echo "gitdir: ../wiki/.git" > .git', 'git status', /simulátor: jít za odkazem/]]) {
    const world = type(await atStep('pull-request', 'vlastni-vetev'), line);
    const whole = JSON.stringify(world.hosts);
    assert.match(output(world, tried), wanted);
    assert.equal(JSON.stringify(world.hosts), whole, `${line}: ${tried}`);
  }
  // Prázdný repozitář s cizí větví main: přepnutí ji založí a uložená hra se načte i potom.
  const empty = await solve('pull-request', 'git init ~/nova; cd ~/nova', 'git config remote.origin.url git@github.krypta.example:krypta/liga.git', 'git fetch; echo x > x; git add x');
  assert.match(output(empty, 'git log --oneline --all'), /\(origin\/finale\) Přesuň finále/);
  assert.equal(output(empty, 'git switch main'), "A\tx\nbranch 'main' set up to track 'origin/main'.\nAlready on 'main'\n");
  assert.equal(course.view(course.restore(course.serialize(empty), 1)).step.id, 'sam');
  const old = type(await atStep('vetve', 'nova'), 'git config --local user.name "A\u2028B"');
  assert.equal(output(old, 'git config branch.main.remote origin; git config branch.jina.x.remote origin; git branch -m jina; echo $?; echo x > log; echo log > .gitignore; git add -f log; echo $?'), '0\n0\n');
  assert.equal(output(old, 'git config user.name'), 'A\u2028B\n');
  assert.match(course.view(type(old, 'git restore --source HEAD~20 mapa.txt')).advice, /Takový commit, větev ani soubor tu není/);
});

test('co simulátor neumí, to řekne a nic nezmění', async () => {
  const S = await atStep('konflikt', 'dva-konce');
  for (const line of ['git rebase mlha', 'git stash', 'git checkout mlha', 'git tag v1', 'git push --force', 'git commit --amend -m x', 'git add -p', 'git config --global core.excludesFile ~/x', 'git clone https://github.krypta.example/krypta/hra.git',
    'git config --global --get user.name Bob', 'git config --global --unset user.name Bob', 'git config --global --list user.name', 'git config --global --local user.name Bob', 'git branch --list mlha', 'git branch --list nova', 'git branch -d -m mlha nova', 'git branch -d -a mlha',
    'git status mapa.txt', 'git add -u -A', 'git show HEAD:../mapa.txt', 'git show HEAD~1..HEAD', 'git show :', 'git show :/hra', 'git merge --abort mlha', 'git merge --ff-only --no-ff mlha', 'git revert --abort --continue', 'git push -u -d origin mlha', 'git reset --hard -- mapa.txt', 'git show HEAD -- mapa.txt',
    'git rev-parse --short ""', 'git add ""', 'git push origin ""', 'git branch -m ""', 'git switch ""', 'git restore ""', 'git switch "@{-1}"', 'git add :mapa.txt', 'git push origin :', 'git push origin +main', 'git push origin heads/main', 'git push origin refs/heads/:mlha', 'git show mapa.txt', 'git diff main...mlha', 'git branch @', 'cd .git && git status']) {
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
    const { hosts } = JSON.parse(saved);
    spoil(hosts.notebook.git['/home/dev/liga']);
    assert.equal(isRepo(hosts.notebook.git['/home/dev/liga']), false, String(spoil));
  }
  // Repozitář úkolu, který na začátku lekce ještě nebyl, musí mít svět i záloha pro tlačítko „Začít úkol znovu“.
  for (const [lesson, project] of [['vzdaleny-repozitar', 'wiki'], ['pull-request', 'liga']]) {
    for (const part of [(broken) => broken, (broken) => broken.course.backup]) {
      const broken = JSON.parse(course.serialize((await atTask(lesson)).box.S));
      delete part(broken).hosts[GITHUB].git[`/krypta/${project}.git`];
      assert.equal(course.view(course.restore(JSON.stringify(broken), 1)).step.id, GIT.lessons.find(({ id }) => id === lesson).steps[0].id, 'lekce začíná od začátku');
    }
  }
});
