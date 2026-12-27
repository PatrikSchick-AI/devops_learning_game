// Kurz: devět lekcí SSH projde hráč, který čte jen obrazovku. A co se nesmí: splnit úkol bez práce, prozradit heslo, sáhnout na rozehranou hru.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as course from '../src/engine/course.js';
import { COURSES } from '../src/content/courses.js';
import { createPlayer } from './kurz-hrac.mjs';

const LESSONS = COURSES[0].lessons;
const termText = (S) => S.term.map((row) => `${row.p ? `${row.p.user}@${row.p.host}:${row.p.place}$ ` : ''}${row.s}${row.s.endsWith('\n') ? '' : '\n'}`).join('');
const start = (id, seed = 7) => ({ S: course.startLesson(id, { seed }) });

/** Obrazovka přímo nad pravidly. Stav se po každé akci uloží a načte, jako kdyby hráč pokaždé zavřel hru. */
function screenOf(box, { reload = true } = {}) {
  const done = () => { if (reload && box.S.mode?.type !== 'editor') box.S = course.restore(course.serialize(box.S), 1); };
  return {
    view: () => course.view(box.S), term: () => termText(box.S),
    asking: () => (box.S.mode?.type === 'ask' ? { prompt: box.S.mode.prompt, secret: box.S.mode.kind === 'secret' } : null),
    editing: () => (box.S.mode?.type === 'editor' ? box.S.mode : null),
    type: (text) => { if (box.S.mode?.type === 'ask') course.answer(box.S, text); else course.run(box.S, text); done(); },
    save: (text) => { assert.equal(course.saveFile(box.S, text), null); course.closeEditor(box.S); done(); },
    window: (n) => { course.switchWindow(box.S, n - 1); done(); },
    help: () => { course.showHelp(box.S); done(); },
  };
}

for (const lesson of LESSONS) {
  test(`lekce „${lesson.title}“ jde projít jen podle obrazovky`, async () => {
    const box = start(lesson.id);
    const seen = await createPlayer(screenOf(box)).lesson();
    assert.deepEqual(seen.map(({ id }) => id), lesson.steps.map(({ id }) => id), 'každý krok přijde na řadu');
    assert.deepEqual(box.S.course.results, { [lesson.id]: { helped: true } });
  });
}

/** Lekce otevřená rovnou na závěrečném úkolu. */
async function atTask(id) {
  const box = start(id);
  const screen = screenOf(box);
  const player = createPlayer(screen);
  await player.lesson(() => { throw new Error('dost'); }).catch((error) => { if (error.message !== 'dost') throw error; });
  assert.ok(course.isTask(box.S));
  return { box, screen, player, met: () => course.view(box.S).step.goals.map(({ met }) => met) };
}

test('úkol zná i jinou správnou cestu a pozná, že hráč postup neviděl', async () => {
  const ways = {
    // Otisk vložený místo yes, přihlášení z domova serveru vps-01 se nepočítá za návrat.
    'prvni-prihlaseni': async ({ box, screen }) => {
      const print = /vps-02[^]*?otisk:\s+(\S+)/.exec(termText(box.S))[1];
      for (const text of ['exit', 'ssh -l deploy 203.0.113.12', print, 'pes-okno-17', 'exit']) await screen.type(text);
    },
    // Klíč vyrobený dotazem na cestu, heslo dodané až potom.
    'vlastni-klice': async ({ screen }) => {
      for (const text of ['ssh-keygen -C dev@github', '/home/dev/.ssh/id_github', '', '', 'ssh-keygen -pf .ssh/id_github', 'tajne', 'tajne', 'ssh-keygen -l -f .ssh/id_github']) await screen.type(text);
    },
    // Klíč připsaný ručně přes ssh a práva 755 a 644, která sshd taky stačí.
    'klic-na-server': async ({ screen }) => {
      for (const text of ['exit', "cat .ssh/id_ed25519.pub | ssh deploy@203.0.113.12 'cat >> .ssh/authorized_keys; chmod 755 .ssh; chmod 644 .ssh/authorized_keys'", 'pes-okno-17', 'ssh deploy@203.0.113.12', 'modra-ponozka']) await screen.type(text);
    },
    // Klíč bez hesla a jiným jménem, zkratka se zápisem přes rovnítko.
    'vic-klicu': async ({ screen, box }) => {
      for (const text of ['ssh-keygen -q -N "" -f ~/.ssh/dvojka', 'ssh-copy-id -i ~/.ssh/dvojka deploy@203.0.113.12', 'pes-okno-17', 'nano ~/.ssh/config']) await screen.type(text);
      await screen.save(`Host=vps-02\nhostname=203.0.113.12\nuser=deploy\nidentityfile=~/.ssh/dvojka\nidentitiesonly=yes\n\n${box.S.mode.content}`);
      await screen.type('ssh vps-02');
    },
    agent: async ({ screen }) => {
      for (const text of ['ssh-add -t 30m', 'modra-ponozka', 'ssh-add -d ~/.ssh/id_github', 'ssh deploy@203.0.113.12']) await screen.type(text);
    },
    // Starý řádek smazaný v editoru místo ssh-keygen -R.
    'zmeneny-klic': async ({ box, screen }) => {
      for (const text of ['exit', 'ssh vps-03', 'nano ~/.ssh/known_hosts']) await screen.type(text);
      await screen.save(box.S.mode.content.split('\n').filter((line) => !line.startsWith('203.0.113.12')).join('\n'));
      for (const text of ['ssh vps-02', 'yes']) await screen.type(text);
    },
    // Oprava přes sed na dálku a restart místo reloadu.
    zabezpeceni: async ({ screen }) => {
      for (const text of ["ssh vps-02 'sudo sed -i s/Authentification/Authentication/ /etc/ssh/sshd_config.d/10-zabezpeceni.conf && sudo systemctl restart ssh'", 'ssh vps-02 uptime']) await screen.type(text);
    },
    // Tunel přes -N v druhém okně a jiný port.
    'kopie-a-tunely': async ({ screen }) => {
      await screen.window(2);
      await screen.type('ssh -N -L 7000:127.0.0.1:9000 vps-02');
      await screen.window(1);
      for (const text of ['curl -s localhost:7000 | ssh vps-02 "cat > kod.txt"', 'okno 2']) await screen.type(text);
      await screen.interrupt();
    },
  };
  for (const [id, way] of Object.entries(ways)) {
    const task = await atTask(id);
    task.screen.interrupt = () => { course.interrupt(task.box.S); };
    await way(task);
    assert.ok(task.box.S.course.finished, `${id}: ${JSON.stringify(course.view(task.box.S).step?.goals)}\n${termText(task.box.S).slice(-1500)}`);
    assert.deepEqual(task.box.S.course.results[id], { helped: false });
  }
});

test('úkol nejde splnit bez skutečné změny stavu', async () => {
  for (const { id } of LESSONS) {
    const { box, screen, met } = await atTask(id);
    const before = met();
    for (const text of ['ls', 'help', 'echo "yes"', 'cat ~/.ssh/config', "echo 'Accepted publickey for deploy'", 'echo Permission denied', 'history']) if (!box.S.mode) await screen.type(text);
    // Opsaný postup vypsaný na obrazovku není provedený postup.
    for (const [code] of LESSONS.find((one) => one.id === id).steps.at(-1).help) if (!box.S.mode) await screen.type(`echo '${code.replaceAll("'", '')}'`);
    assert.deepEqual(met(), before, id);
    assert.ok(!box.S.course.finished);
  }
});

test('úkol začatý znovu vrátí svět na jeho začátek a ukázaný postup si pamatuje', async () => {
  const { box, screen, met } = await atTask('vlastni-klice');
  const before = met();
  course.showHelp(box.S);
  await screen.type('rm ~/.ssh/id_ed25519');
  assert.notDeepEqual(met(), before);
  assert.match(box.S.course.advice, /Začít úkol znovu/);
  course.retryTask(box.S);
  assert.deepEqual(met(), before);
  assert.ok(course.view(box.S).step.help);
});

test('klíč otevírá jen to, co má, a odebraný klíč server nepustí', async () => {
  const run = (S, ...lines) => { for (const line of lines) { if (S.mode?.type === 'ask') course.answer(S, line); else course.run(S, line); } return S.shell.at(-1); };
  const batch = 'ssh -o BatchMode=yes -o IdentitiesOnly=yes';
  const { S } = start('ztraceny-notebook');
  assert.equal(run(S, `${batch} -i ~/zaloha/stary_klic deploy@203.0.113.11 true`).last, 0);
  assert.equal(run(S, "ssh vps-01 'sed -i /x/d .ssh/authorized_keys; grep -v stary-notebook .ssh/authorized_keys > n; cat n > .ssh/authorized_keys'", `${batch} -i ~/zaloha/stary_klic deploy@203.0.113.11 true`).last, 255);
  assert.equal(run(S, `${batch} -i ~/zaloha/stary_klic deploy@203.0.113.12 true`).last, 0, 'na druhém serveru platí dál');
  assert.equal(run(S, 'ssh vps-01 true').last, 0, 'nový klíč funguje');
});

const type = (S, ...lines) => { for (const line of lines) { if (S.mode?.type === 'ask') course.answer(S, line); else course.run(S, line); } };
const commandOf = (lesson, step) => LESSONS.find(({ id }) => id === lesson).steps.find(({ id }) => id === step).command;

test('zkouška cizího klíče rozezná odmítnutí od klíče, který server bere, jen má heslo', () => {
  const { S } = start('vic-klicu');
  type(S, 'ssh-keygen -q -N tajneheslo -f ~/.ssh/id_github');
  const command = commandOf('vic-klicu', 'dukaz');
  type(S, command);
  assert.equal(S.mode, null, 'odmítnutý klíč se na nic neptá');
  assert.match(termText(S), /Permission denied \(publickey,password\)\.\n$/);
  type(S, 'ssh-copy-id -i ~/.ssh/id_github.pub deploy@203.0.113.11', 'modra-ponozka');
  for (let n = 0; S.mode?.type === 'ask' && n < 3; n += 1) type(S, 'vlak-mlha-42');
  type(S, command);
  assert.match(S.mode?.prompt ?? termText(S), /passphrase for key '\/home\/dev\/\.ssh\/id_github'/, 'klíč v seznamu chce svoje heslo');
});

test('ssh -v po přihlášení heslem řekne, proč server klíč přeskočil', () => {
  const { S } = start('klic-na-server');
  type(S, 'ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@203.0.113.11', 'yes', 'vlak-mlha-42', "ssh deploy@203.0.113.11 'chmod 777 .ssh'", 'modra-ponozka', commandOf('klic-na-server', 'vypis'));
  assert.match(S.mode?.prompt ?? '', /password: $/, termText(S));
  assert.doesNotMatch(termText(S), /Ignored authorized keys/, 'nepřihlášenému server důvod neřekne');
  type(S, 'vlak-mlha-42');
  assert.match(termText(S), /using "password"\.\ndebug1: Remote: Ignored authorized keys: bad ownership or modes for directory \/home\/deploy\/\.ssh\n/);
});

test('sshd -T mluví jako OpenSSH v Ubuntu 24.04', () => {
  const { S } = start('zabezpeceni');
  type(S, 'ssh vps-01', 'modra-ponozka');
  type(S, commandOf('zabezpeceni', 'stav'));
  assert.match(termText(S), /passwordauthentication yes\n/);
  assert.match(termText(S), /permitrootlogin without-password\n/);
});

/** Lekce dovedená podle obrazovky až na krok `stop`. */
async function atStep(id, stop) {
  const box = start(id);
  const screen = screenOf(box, { reload: false });
  const player = createPlayer(screen);
  for (let guard = 0; guard < 40 && course.stepOf(box.S)?.id !== stop; guard += 1) {
    const { step } = course.view(box.S);
    if (step.window) screen.window(step.window);
    for (const line of step.command.split('\n')) await player.command(line, /Smaž/.test(step.then.join(' ')) ? step.then : [], step.file);
  }
  assert.equal(course.stepOf(box.S)?.id, stop);
  return box.S;
}
const now = (S) => course.stepOf(S)?.id ?? 'hotovo';
const done = (S) => course.view(S).step?.goals.map(({ met }) => met) ?? 'hotovo';
const edit = (S, path, text) => {
  course.run(S, `${path.startsWith('/etc') ? 'sudo ' : ''}nano ${path}`);
  assert.equal(course.saveFile(S, text), null);
  course.closeEditor(S);
};

test('odmítnutý příkaz se nepočítá jako přihlášení', async () => {
  const agent = await atStep('agent', 'sam');
  type(agent, 'ssh-add -t 1h ~/.ssh/id_ed25519', 'modra-ponozka', 'ssh -N vps-02 &');
  assert.match(termText(agent), /simulátor: ssh -N pusť přímo z terminálu/);
  assert.deepEqual(done(agent), [true, true, false]);
  const first = await atStep('prvni-prihlaseni', 'sam');
  type(first, 'bash -c "ssh deploy@203.0.113.12"');
  assert.equal(first.mode, null, 'odmítne se dřív, než se na cokoliv zeptá');
  assert.deepEqual(done(first), [false, false, false]);
});

test('nastavení sshd, které načítá samo sebe, je chyba v nastavení a ne pád', async () => {
  const S = await atStep('zabezpeceni', 'zapis');
  type(S, 'sudo cp /etc/ssh/sshd_config /etc/ssh/sshd_config.d/10-zabezpeceni.conf', 'sudo sshd -t');
  assert.match(termText(S), /Too many recursive configuration includes\n$/);
  assert.equal(course.stepOf(course.restore(course.serialize(S), 1)).id, 'zapis', 'lekce se načte tam, kde byla');
  edit(S, '/etc/ssh/sshd_config.d/10-zabezpeceni.conf', 'PasswordAuthentication No\nPermitRootLogin NO\n');
  assert.equal(now(S), 'kontrola', 'na velikosti písmen hodnoty nezáleží');
});

test('smazaný known_hosts neudělá ze závěrečného úkolu slepou uličku', async () => {
  const S = await atStep('zmeneny-klic', 'zapomen');
  type(S, 'rm ~/.ssh/known_hosts', 'ssh vps-01', 'yes');
  assert.equal(now(S), 'sam');
  assert.match(termText(S), /Kurz vrátil do known_hosts původní záznam pro vps-02 a vps-03/);
  type(S, 'exit', 'ssh vps-03', 'ssh vps-02', 'ssh-keygen -R 203.0.113.12', 'ssh vps-02', 'yes');
  assert.equal(now(S), 'hotovo');
});

test('v úkolu smí být klíčů navíc víc a stačí, když sedí jeden', async () => {
  const S = await atStep('vic-klicu', 'sam');
  for (const name of ['id_server', 'id_vps02']) type(S, `ssh-keygen -q -N "" -f ~/.ssh/${name}`, `ssh-copy-id -i ~/.ssh/${name}.pub deploy@203.0.113.12`, 'pes-okno-17');
  type(S, "printf 'Host vps-02\\n HostName 203.0.113.12\\n User deploy\\n IdentityFile ~/.ssh/id_vps02\\n IdentitiesOnly yes\\n' >> ~/.ssh/config", 'ssh vps-02');
  assert.equal(now(S), 'hotovo', JSON.stringify(done(S)));
});

test('dlouhý výpis bez mezer kurz nezasekne', () => {
  const { S } = start('vlastni-klice');
  course.run(S, 'nano big');
  course.saveFile(S, 'a'.repeat(65000));
  course.closeEditor(S);
  const begin = performance.now();
  type(S, 'cat big', 'printf %s%s%s%s "$(cat big)" "$(cat big)" "$(cat big)" "$(cat big)"', `ssh -o "a${' '.repeat(800)}\nb\nc" x`);
  assert.ok(performance.now() - begin < 1000);
});

test('divné soubory místo klíčů jsou chyba příkazu a ne hry', () => {
  const { S } = start('klic-na-server');
  type(S, 'eval "$(ssh-agent -s)"', 'ssh-add /dev/null', 'ssh-keygen -y -f /dev/null', 'ssh-keygen -p -f /dev/null', 'mkdir ~/klice ~/klice.pub', 'ssh-copy-id -i ~/klice deploy@203.0.113.11');
  assert.match(termText(S), /Error loading key "\/dev\/null": invalid format\n/);
  assert.match(termText(S), /ERROR: No identities found\n$/);
});

test('rada o spleteném hesle nepřijde po úspěchu', async () => {
  const S = await atStep('klic-na-server', 'nahraj');
  type(S, 'ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@203.0.113.11', 'yes', 'spatne');
  assert.match(S.course.advice, /Heslo účtu nesedělo. Správné je/);
  type(S, 'vlak-mlha-42');
  assert.equal(S.course.advice, null);
  const agent = await atStep('agent', 'sam');
  type(agent, 'ssh vps-01 true; ssh vps-01 true', 'modra-ponozka', 'modra-ponozka');
  assert.equal(agent.course.advice, null);
  type(agent, 'ssh vps-01 true', 'spatne');
  assert.match(agent.course.advice, /Heslo ke klíči nesedělo/);
});

test('příkaz, který v kurzu patří jinam, řekne kam', () => {
  const { S } = start('zabezpeceni');
  type(S, 'ssh vps-01', 'modra-ponozka', 'ssh-add -l');
  assert.match(termText(S), /simulátor: ssh-add je v kurzu jen na notebooku, vrátíš se tam příkazem exit\n$/);
  type(S, 'exit', 'sudo systemctl reload ssh', 'rsync a b');
  assert.match(termText(S), /systemctl je v kurzu jen na serveru, nejdřív se tam přihlas\n/);
  assert.match(termText(S), /simulátor: rsync v kurzu není, lekce ho nepotřebují\n$/);
});

test('prázdného agenta jde vyprázdnit znovu a ssh-agent -k po sobě uklidí', async () => {
  const S = await atStep('agent', 'zapomen');
  type(S, 'ssh-add -d ~/.ssh/id_ed25519');
  assert.equal(now(S), 'zapomen');
  type(S, 'ssh-add -D');
  assert.equal(now(S), 'sam');
  type(S, 'eval "$(ssh-agent -k)"', 'echo "[$SSH_AUTH_SOCK]"');
  assert.match(termText(S), /Agent pid \d+ killed\n[^\n]*\n\[\]\n$/);
});

test('smazaný .pub jde podle rady vrátit ze soukromého klíče', async () => {
  const S = await atStep('vlastni-klice', 'odvod');
  type(S, 'rm ~/.ssh/id_ed25519.pub', 'ssh-keygen -y -f ~/.ssh/id_ed25519', 'modra-ponozka', 'ls');
  assert.deepEqual(done(S), [false, false, false, false]);
  type(S, /`(ssh-keygen -y [^`]+)`/.exec(S.course.advice)[1], 'modra-ponozka');
  assert.deepEqual(done(S), [false, false, false, true]);
});

test('server nebere klíč, který by nevzalo ani skutečné sshd', async () => {
  const login = 'ssh deploy@203.0.113.11 true';
  for (const [spoil, sign] of [['chmod 000 .ssh/authorized_keys', null], ['chmod 600 .ssh', null], ["sed -i 's/^/ZRUSENO /' .ssh/authorized_keys", null], ["sed -i 's/^/from=\"10.0.0.1\" /' .ssh/authorized_keys", /simulátor: řádek 1 v authorized_keys na vps-01 má před klíčem volby/]]) {
    const { S } = start('ztraceny-notebook');
    type(S, "ssh vps-01 'sed -i 1d .ssh/authorized_keys'", login);
    assert.equal(S.mode, null, 'zdravý klíč pustí dovnitř');
    type(S, `ssh vps-01 '${spoil.replaceAll("'", '"')}'`, login);
    assert.match(S.mode?.prompt ?? '', /password: $/, spoil);
    if (sign) assert.match(termText(S), sign);
  }
});

test('příkaz kroku jde vložit i se všemi řádky najednou', async () => {
  const S = await atStep('zabezpeceni', 'bez-klice');
  course.switchWindow(S, 1);
  course.run(S, course.view(S).step.command);
  assert.equal(now(S), 'sam');
});

test('ssh-copy-id s agentem nepřidá klíč podruhé', () => {
  const { S } = start('ztraceny-notebook');
  type(S, 'ssh-copy-id vps-02', 'ssh-copy-id vps-02', 'ssh vps-02 "grep -c novy-notebook .ssh/authorized_keys"');
  assert.match(termText(S), /All keys were skipped/);
  assert.match(termText(S), /\n1\n$/);
});

test('Ctrl+C zruší jen příkaz, který se ptá, ne to, co na řádku proběhlo před ním', () => {
  const { S } = start('agent');
  course.run(S, 'eval "$(ssh-agent -s)"; cd /tmp; ssh-add ~/.ssh/id_ed25519');
  course.interrupt(S);
  type(S, 'pwd; ssh-add -l');
  assert.match(termText(S), /\n\/tmp\nThe agent has no identities\.\n$/);
});

test('odhlášení pozná kurz podle spojení, ne podle okna, na které se hráč dívá', async () => {
  const S = await atStep('prvni-prihlaseni', 'odhlas');
  course.switchWindow(S, 1);
  assert.equal(now(S), 'odhlas');
  course.switchWindow(S, 0);
  type(S, 'exit');
  assert.equal(now(S), 'known-hosts');
  const kept = await atStep('klic-na-server', 'ven');
  course.switchWindow(kept, 1);
  type(kept, 'ssh deploy@203.0.113.11', 'vlak-mlha-42');
  course.switchWindow(kept, 0);
  type(kept, 'exit');
  assert.equal(now(kept), 'vypis', 'druhé spojení smí zůstat otevřené');
});

test('starý klíč jde ze seznamu smazat i přes sed a reload s přihlášením smí být na jednom řádku', async () => {
  const S = await atStep('ztraceny-notebook', 'smaz');
  type(S, "sed -i '/stary-notebook/d' .ssh/authorized_keys");
  assert.equal(now(S), 'zkouska');
  const lock = await atStep('zabezpeceni', 'sam');
  course.switchWindow(lock, 1);
  while (lock.shell.length > 1) type(lock, 'exit');
  type(lock, "ssh vps-02 \"printf 'PasswordAuthentication no\\nPermitRootLogin no\\n' | sudo tee /etc/ssh/sshd_config.d/10-zabezpeceni.conf\"", 'ssh vps-02 "sudo systemctl reload ssh"; ssh vps-02 true');
  assert.equal(now(lock), 'hotovo', JSON.stringify(done(lock)));
});

test('heslo není v uložené hře, v terminálu ani v historii', async () => {
  const { S } = start('prvni-prihlaseni');
  for (const [text, secret] of [['ssh deploy@203.0.113.11'], ['yes'], ['mojePraveHeslo123', true], ['mojePraveHeslo123', true]]) {
    if (S.mode?.type === 'ask') {
      if (secret) assert.equal(S.mode.kind, 'secret');
      course.answer(S, text);
    } else course.run(S, text);
    assert.ok(!course.serialize(S).includes('mojePraveHeslo123'));
  }
});

test('Ctrl+C zruší dotaz a uložený kurz přežije zavření uprostřed otázky', () => {
  let { S } = start('prvni-prihlaseni');
  course.run(S, 'cat poznamky.txt');
  course.run(S, 'ssh deploy@203.0.113.11');
  S = course.restore(course.serialize(S), 1);
  assert.match(S.mode.prompt, /continue connecting/);
  course.interrupt(S);
  assert.equal(S.mode, null);
  assert.equal(S.shell.length, 1);
  assert.match(S.course.advice ?? '', /Dotaz už na obrazovce není/);
});

test('poškozený nebo starší zápis kurzu nechá hotové lekce', () => {
  const { S } = start('agent');
  S.course.results = { 'prvni-prihlaseni': { helped: false } };
  for (const spoil of [(D) => { D.course.v = 0; }, (D) => { delete D.hosts['vps-01']; }, (D) => { D.shell = []; }, (D) => { D.course.windows = [null]; }, (D) => { D.course.step = 99; }, (D) => { D.term = [{ k: 1 }]; }]) {
    const data = JSON.parse(course.serialize(S));
    spoil(data);
    const back = course.restore(JSON.stringify(data), 5);
    course.run(back, 'ls');
    assert.ok(course.view(back).lesson);
    assert.deepEqual(back.course.results, S.course.results);
  }
  for (const text of ['', 'null', '{}', '[]', '{"course":{"results":{"x":1}}}', '{"course":null}']) assert.equal(course.view(course.restore(text, 5)).opened, false);
});

test('každý krok má vysvětlení, příkaz s rozpisem, výklad výstupu a odkaz', () => {
  for (const lesson of LESSONS) {
    assert.ok(lesson.setup && lesson.about && lesson.summary.length >= 2);
    for (const step of lesson.steps) {
      const place = `${lesson.id}.${step.id}`;
      const sentences = step.why.split(/[.!?](?:\s|$)/).filter(Boolean).length;
      assert.ok(sentences >= 1 && sentences <= 5, `${place}: ${sentences} vět`);
      assert.ok(step.result, place);
      assert.match(step.link[1], /^https:\/\//, place);
      if (step.goals) assert.ok(step.help.length && !step.command && step.goals.length >= 2, place);
      else assert.ok(step.command && step.parts.length && step.done, place);
      for (const text of [step.why, step.result, ...(step.then ?? [])]) assert.equal(text.split('`').length % 2, 1, `${place}: neuzavřený kód`);
    }
  }
});
