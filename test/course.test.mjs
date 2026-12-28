// Kurz: devět lekcí SSH projde hráč, který čte jen obrazovku. A co se nesmí: splnit úkol bez práce, prozradit heslo, sáhnout na rozehranou hru.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as course from '../src/engine/course.js';
import { harmless } from '../src/engine/openssh.js';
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
    assert.deepEqual(box.S.course.apart ?? [], [], 'kdo píše příkazy z kroků, vidí všechno, o čem mluví vysvětlení');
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

/** Příkazy, které radí kurz. */
const orders = (S) => [...(S.course.advice ?? '').matchAll(/`([a-z][^`]* [^`]+)`/g)].map((one) => one[1]);
/** Napíše řádky za sebou, ať se terminál zrovna ptá, nebo ne. Pole je obsah souboru otevřeného v editoru. */
const type = (S, ...lines) => {
  for (const line of lines) {
    if (Array.isArray(line)) {
      assert.equal(course.saveFile(S, line[0]), null);
      course.closeEditor(S);
    } else if (S.mode?.type === 'ask') course.answer(S, line);
    else course.run(S, line);
    assert.doesNotMatch(S.course.advice ?? '', /undefined|null|NaN|\[object/, 'rada nesmí ukázat díru v programu');
  }
  return S;
};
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
  assert.match(termText(S), /Kurz vrátil vps-02 a vps-03 do stavu ze začátku lekce, i se záznamem v known_hosts/);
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

// ---------------------------------------------------------------- co se nesmí počítat

test('počítá se jen to, co hráč opravdu vidí', async () => {
  // [lekce, krok, příkazy, po kterých hráč nic neviděl, příkazy, po kterých ano]
  const cases = [
    ['prvni-prihlaseni', 'udaje', ['cp poznamky.txt /chybi/kopie', 'cp poznamky.txt kopie.txt', 'cat poznamky.txt > /dev/null', 'wc -l poznamky.txt', 'cat poznamky.txt > kopie.txt', 'grep adresa poznamky.txt', 'cat poznamky.txt; clear'], 'head -7 poznamky.txt'],
    ['prvni-prihlaseni', 'known-hosts', ['cat ~/.ssh/known_hosts | wc -l', 'cp ~/.ssh/known_hosts kopie'], 'nano ~/.ssh/known_hosts'],
    ['vlastni-klice', 'prava', ['ls ~/.ssh', 'ls -l ~/.ssh > /dev/null', 'ls -l ~/.ssh | grep known'], 'ls -la ~/.ssh | grep id_'],
    ['vlastni-klice', 'verejny', ['cp ~/.ssh/id_ed25519.pub klic', 'grep nic ~/.ssh/id_ed25519.pub'], 'cat ~/.ssh/*.pub'],
    ['vlastni-klice', 'otisk', ['ssh-keygen -lf ~/.ssh/id_ed25519.pub > otisk.txt'], 'ssh-keygen -lf ~/.ssh/id_ed25519'],
    ['klic-na-server', 'seznam', ['cp ~/.ssh/authorized_keys kopie'], 'tail -1 ~/.ssh/authorized_keys'],
    ['klic-na-server', 'prava', ['ls ~/.ssh', 'ls -l ~/.ssh'], 'ls -la ~/.ssh'],
    ['klic-na-server', 'log', ['sudo journalctl -u ssh -n 5 > log.txt', 'journalctl -u ssh'], 'sudo journalctl -u ssh | grep refused'],
    ['agent', 'vypis', ['ssh-add -l > /dev/null', 'ssh-add -L'], 'ssh-add -l'],
    ['zmeneny-klic', 'proc', ['cp zprava.txt kopie', 'grep vps-03 zprava.txt'], 'grep vps-01 zprava.txt'],
    ['zabezpeceni', 'stav', ['sudo sshd -T > nastaveni.txt', 'sudo sshd -T | grep -i passwordauth'], 'sudo sshd -T'],
    ['zabezpeceni', 'soubory', ['ls /etc/ssh/sshd_config.d > soubory.txt'], 'sudo cat /etc/ssh/sshd_config.d/50-cloud-init.conf'],
    ['kopie-a-tunely', 'porty', ['ssh vps-01 ss -tln > porty.txt', 'ssh vps-01 ss -tln | grep :22'], 'ssh vps-01 ss -tln | grep 3000'],
    ['ztraceny-notebook', 'kdo', ['ssh vps-01 cat .ssh/authorized_keys | grep novy'], 'ssh vps-01 cat .ssh/authorized_keys'],
    ['ztraceny-notebook', 'seznam-gh', ['gh ssh-key list > klice.txt'], 'gh ssh-key list'],
  ];
  for (const [lesson, id, blind, seen] of cases) {
    const S = await atStep(lesson, id);
    for (const line of blind) assert.equal(now(type(S, line)), id, `${lesson}.${id}: ${line}`);
    assert.notEqual(now(type(S, seen)), id, `${lesson}.${id}: ${seen}`);
  }
});

test('vzdálený příkaz s překlepem krok nesplní a kurz řekne, co se stalo', () => {
  const S = type(start('agent').S, 'ssh vps-01 uptim', 'modra-ponozka');
  assert.equal(now(S), 'otrava');
  assert.match(S.course.advice, /Příkaz `uptim` tu není/);
  assert.equal(now(type(S, 'ssh vps-01 hostname', 'modra-ponozka')), 'spust');
});

test('„jsi na serveru“ platí, jen když tam hráč opravdu je', async () => {
  for (const [lesson, id, ...away] of [
    ['prvni-prihlaseni', 'podruhe', 'ssh deploy@203.0.113.11 uptime', 'vlak-mlha-42'],
    ['vic-klicu', 'zkratka', 'ssh vps-01 uptime', 'modra-ponozka'],
    ['zmeneny-klic', 'novy', 'ssh vps-01 uptime', 'yes'],
  ]) {
    const S = type(await atStep(lesson, id), ...away);
    assert.equal(now(S), id);
    assert.match(S.course.advice, /na serveru nejsi/);
    type(S, away[0].replace(' uptime', ''));
    if (S.mode?.type === 'ask') type(S, away[1]);
    assert.notEqual(now(S), id);
  }
  // Heslo k příkazu na dálku krok s přihlášením taky nesplní.
  const S = type(await atStep('prvni-prihlaseni', 'zavolej'), 'ssh deploy@203.0.113.11 uptime', 'yes', 'vlak-mlha-42');
  assert.equal(now(S), 'heslo');
  assert.match(S.course.advice, /na serveru nejsi/);
});

test('stránka z tunelu se počítá, až když ji hráč dostal', async () => {
  const S = await atStep('kopie-a-tunely', 'skrz');
  type(S, 'okno 2');
  for (const line of ['curl https://localhost:8080', 'curl -o /dev/null http://localhost:8080', 'curl -s http://localhost:8080 > /dev/null', 'curl http://localhost:8081']) assert.equal(now(type(S, line)), 'skrz', line);
  type(S, 'curl https://localhost:8080');
  assert.match(S.course.advice, /Napiš `http:\/\/`/);
  assert.equal(now(type(S, 'curl localhost:8080')), 'zavri');
});

test('co má hráč hotové předem, závěrečný úkol nesplní', async () => {
  // Druhý klíč i otisk ještě před úkolem: kurz je odloží stranou a chce nové.
  const keys = await atStep('vlastni-klice', 'odvod');
  type(keys, 'ssh-keygen -N b -f .ssh/id_github -C dev@github', 'ssh-keygen -lf .ssh/id_github.pub', 'ssh-keygen -y -f .ssh/id_ed25519', 'modra-ponozka');
  assert.equal(now(keys), 'sam');
  assert.deepEqual(course.view(keys).step.goals.map(({ met }) => met), [false, false, false, true]);
  assert.match(termText(keys), /přejmenoval na id_github_stary/);
  type(keys, 'mv .ssh/id_github_stary .ssh/id_github', 'mv .ssh/id_github_stary.pub .ssh/id_github.pub', 'ssh-keygen -lf .ssh/id_github');
  assert.equal(now(keys), 'sam');
  assert.match(keys.course.advice, /už jsi měl před úkolem/);
  type(keys, 'rm .ssh/id_github .ssh/id_github.pub', 'ssh-keygen -N c -f .ssh/id_github -C dev@github', 'ssh-keygen -lf .ssh/id_github');
  assert.equal(now(keys), 'hotovo');

  // Panel přečtený tunelem ještě před úkolem.
  const web = await atStep('kopie-a-tunely', 'zavri');
  type(web, 'okno 2', 'ssh -N -L 9000:localhost:9000 vps-02', 'okno 1', 'exit', 'curl localhost:9000 > kod.txt', 'scp kod.txt vps-02:', 'okno 2');
  course.interrupt(web);
  assert.equal(now(web), 'sam');
  assert.deepEqual(course.view(web).step.goals.map(({ met }) => met), [false, true, false]);
});

test('kdo si řešení závěrečného úkolu přehraje dopředu, nedostane ho zadarmo při přechodu na něj', async () => {
  for (const lesson of LESSONS) {
    const last = lesson.steps.at(-2);
    const box = { S: await atStep(lesson.id, last.id) };
    const screen = screenOf(box, { reload: false });
    const player = createPlayer(screen);
    /** Zruší dotazy a odhlásí se v obou oknech, ať se dá pokračovat z notebooku. */
    const home = () => {
      for (const window of [2, 1]) {
        if (box.S.mode) course.interrupt(box.S);
        screen.window(window);
        if (box.S.mode) course.interrupt(box.S);
        while (box.S.shell.length > 1) type(box.S, 'exit');
      }
    };
    if (last.command !== 'exit') home();
    for (const [code, text] of lesson.steps.at(-1).help) {
      const window = /V prvním okně/.test(text) ? 1 : /V druhém okně/.test(text) ? 2 : null;
      if (window) screen.window(window);
      if (box.S.mode?.type !== 'hold') await player.command(code, [text]);
    }
    home();
    if (last.window) screen.window(last.window);
    for (const line of last.command.split('\n')) if (now(box.S) === last.id && line !== 'exit') await player.command(line);
    assert.equal(now(box.S), 'sam', `${lesson.id}: přechod na úkol se musí opravdu stát`);
    assert.ok(!box.S.course.just.includes('sam') && done(box.S).includes(false), `${lesson.id}: úkol se splnil spolu s krokem ${box.S.course.just}`);
  }
});

test('spojení, které jen drží okno, je pořád otevřené spojení', async () => {
  const { box: { S } } = await atTask('prvni-prihlaseni');
  type(S, 'exit', 'ssh -N -L 8080:localhost:3000 deploy@203.0.113.12', 'yes', 'pes-okno-17');
  assert.equal(S.mode.type, 'hold');
  assert.equal(now(S), 'sam');
  assert.match(S.course.advice, /okně 1 .*Ctrl\+C/);
  course.interrupt(S);
  assert.equal(now(S), 'hotovo');
});

test('klíč k serverům nesmí skončit na GitHubu a kurz řekne, jak ho odebrat', async () => {
  const S = await atStep('vic-klicu', 'github');
  type(S, 'gh ssh-key add .ssh/id_ed25519.pub');
  type(S, 'gh ssh-key add .ssh/id_github.pub');
  assert.equal(now(S), 'github');
  assert.match(S.course.advice, /gh ssh-key delete/);
  const id = S.hosts['github.com'].keys[0].id;
  assert.equal(now(type(S, `gh ssh-key delete ${id} --yes`)), 'odmitnuti');
  // Přihlášení správným klíčem není odmítnutí, které má krok ukázat.
  type(S, 'ssh -i .ssh/id_github -T git@github.com', 'yes', 'zelena-rukavice');
  assert.equal(now(S), 'odmitnuti');
  assert.match(S.course.advice, /ukázal sám volbou `-i`/);
  assert.equal(now(type(S, 'ssh -T git@github.com')), 'volba-i');
});

test('kdo si config napsal dopředu, dostane se k odmítnutí taky', async () => {
  const S = await atStep('vic-klicu', 'odmitnuti');
  type(S, 'nano .ssh/config', ['Host github.com\n  IdentityFile ~/.ssh/id_github\n  IdentitiesOnly yes\n'], 'ssh -T git@github.com', 'yes', 'zelena-rukavice');
  assert.equal(now(S), 'odmitnuti');
  assert.match(S.course.advice, /mv ~\/\.ssh\/config/);
  assert.equal(now(type(S, 'mv ~/.ssh/config ~/.ssh/config.zatim', 'ssh -T git@github.com')), 'volba-i');
});

test('zkratka se počítá, jen když ji opravdu dělá config', async () => {
  const { box: { S } } = await atTask('vic-klicu');
  type(S, 'ssh-keygen -N x -f .ssh/dva', 'ssh-copy-id -i .ssh/dva.pub deploy@203.0.113.12', 'pes-okno-17', 'ssh -o HostName=203.0.113.12 -i .ssh/dva deploy@vps-02', 'x', 'exit');
  assert.equal(now(S), 'sam');
  // Totéž bez uživatele před jménem: na řádku stojí `vps-02`, ale adresu, uživatele i klíč dodaly volby.
  type(S, 'ssh -o HostName=203.0.113.12 -o User=deploy -i .ssh/dva vps-02', 'x');
  assert.equal(S.shell.at(-1).host, 'vps-02');
  type(S, 'exit');
  assert.equal(now(S), 'sam');
  assert.match(S.course.advice, /zapiš do `~\/\.ssh\/config`/);
  assert.equal(now(type(S, 'ssh vps-02')), 'sam');
  type(S, 'nano .ssh/config', [`${S.hosts.notebook.fs['/home/dev/.ssh/config'].c}\nHost vps-02\n  HostName 203.0.113.12\n  User deploy\n  IdentityFile ~/.ssh/dva\n`], 'scp poznamky.txt vps-02:', 'x');
  assert.equal(now(S), 'sam', 'scp není ssh vps-02');
  assert.equal(now(type(S, 'ssh vps-02', 'x')), 'hotovo');

  const named = await atStep('vic-klicu', 'zkratka');
  type(named, 'ssh -i .ssh/id_ed25519 -o HostName=203.0.113.11 deploy@vps-01', 'modra-ponozka', 'exit');
  assert.equal(now(named), 'zkratka');
  const git = await atStep('vic-klicu', 'spravny');
  type(git, 'exit', 'ssh -i .ssh/id_github -T git@github.com', 'zelena-rukavice');
  assert.equal(now(git), 'spravny');
});

test('klíč, který otevírá víc, než má, závěrečný úkol nepustí', async () => {
  const { box: { S }, met } = await atTask('vic-klicu');
  type(S, 'gh ssh-key add .ssh/id_ed25519.pub');
  assert.equal(met()[2], false);
  assert.match(S.course.advice, /GitHub zná i klíč id_ed25519/);
  type(S, `gh ssh-key delete ${S.hosts['github.com'].keys.at(-1).id} --yes`);
  assert.equal(met()[2], true);
});

test('zákaz hesla platí, až když jsou zavřené obě cesty, kterými se na něj server ptá', async () => {
  const { box: { S }, met } = await atTask('zabezpeceni');
  const lock = (kbd) => type(S, 'sudo nano /etc/ssh/sshd_config.d/10-zabezpeceni.conf', [`PasswordAuthentication no\nKbdInteractiveAuthentication ${kbd}\nPermitRootLogin no\n`], 'sudo systemctl reload ssh', 'exit');
  type(S, 'ssh vps-02');
  lock('yes');
  assert.deepEqual(met(), [false, true, false]);
  assert.match(S.course.advice, /KbdInteractiveAuthentication/);
  type(S, 'ssh -o PubkeyAuthentication=no vps-02');
  assert.equal(S.mode.prompt, '(deploy@203.0.113.12) Password: ');
  assert.equal(S.mode.kind, 'secret');
  type(S, 'pes-okno-17');
  assert.equal(S.shell.at(-1).host, 'vps-02', 'druhou cestou heslo opravdu projde');
  assert.match(type(S, 'sudo journalctl -u ssh -n 3').term.at(-1).s, /Accepted keyboard-interactive\/pam for deploy/);
  lock('no');
  type(S, 'ssh -o PubkeyAuthentication=no vps-02');
  assert.match(termText(S), /Permission denied \(publickey\)/);
  assert.equal(now(type(S, 'ssh vps-02')), 'hotovo');
});

test('kdo si zvolil vlastní heslo ke klíči, nedostane radu s cizím', async () => {
  const S = await atStep('vlastni-klice', 'vyrob');
  type(S, 'ssh-keygen', '', 'moje', 'moje', 'ls -l .ssh', 'cat .ssh/id_ed25519.pub', 'ssh-keygen -lf .ssh/id_ed25519.pub', 'ssh-keygen -y -f .ssh/id_ed25519', 'modra-ponozka');
  assert.equal(now(S), 'odvod');
  assert.match(S.course.advice, /zvolil sám/);
  assert.doesNotMatch(S.course.advice, /modra-ponozka/);
  assert.equal(now(type(S, 'ssh-keygen -y -f .ssh/id_ed25519', 'moje')), 'sam');
});

test('zápis kurzu bez druhého okna se nenačte jako hratelný', () => {
  const { S } = start('zabezpeceni');
  for (const windows of [[null], [], [null, null], [{ ...S.course.windows[1] }, null], [null, { shell: [] }]]) {
    const data = JSON.parse(course.serialize(S));
    data.course.windows = windows;
    const back = course.restore(JSON.stringify(data), 2);
    assert.equal(course.view(back).windows.length, 2);
    course.switchWindow(back, 1);
    assert.equal(back.course.window, 1);
    assert.match(termText({ term: back.course.windows[0].term }), /nejde načíst/);
  }
});

test('hráč v testu nezná řešení: řádek ke smazání bere z textu', async () => {
  const saved = [];
  const player = createPlayer({ type() {}, asking: () => null, editing: () => ({ content: 'dev@stary-notebook\ndev@novy-notebook' }), save: (text) => saved.push(text) });
  await player.command('nano ~/.ssh/authorized_keys', ['Smaž řádek dev@novy-notebook, ulož a zavři.']);
  assert.deepEqual(saved, ['dev@stary-notebook']);
  await assert.rejects(player.command('nano ~/.ssh/authorized_keys', ['Smaž řádek se starým klíčem.']), /neříká, který řádek/);
});

test('rada o hesle ví, kdo se ptá a na co, a neradí to, co hráč zrovna napsal', async () => {
  // [lekce, krok, řádky, co rada říká, co říct nesmí]
  const cases = [
    ['prvni-prihlaseni', 'zavolej', ['ssh 203.0.113.11', 'yes', 'vlak-mlha-42'], /hlásíš jako `dev`.*Ctrl\+C.*`deploy@203\.0\.113\.11`/, /Správné je/],
    ['prvni-prihlaseni', 'podruhe', ['ssh root@203.0.113.11', 'vlak-mlha-42'], /hlásíš jako `root`/, /Správné je/],
    ['prvni-prihlaseni', 'sam', ['exit', 'ssh deploy@203.0.113.11', 'pes-okno-17'], /Ptá se na něj vps-01, ale teď potřebuješ vps-02/, /Správné je/],
    ['klic-na-server', 'nahraj', ['ssh-copy-id deploy@203.0.113.12', 'vlak-mlha-42'], /Ptá se na něj vps-02, ale teď potřebuješ vps-01/, /Správné je/],
    ['ztraceny-notebook', 'sam', ['ssh 203.0.113.13', 'yes', 'most-sova-88'], /hlásíš jako `dev`/, /Správné je/],
    ['ztraceny-notebook', 'sam', ['ssh deploy@203.0.113.13', 'yes', 'spatne'], /Správné je `most-sova-88`/, /hlásíš/],
    ['vic-klicu', 'dukaz', ['ssh -i .ssh/id_github deploy@203.0.113.11', 'pes-okno-17'], /žádné heslo nemá/, /Správné je/],
    ['agent', 'pridej', ['ssh-add ~/.ssh/id_github', 'modra-ponozka'], /`~\/\.ssh\/id_github` heslo `zelena-rukavice`/, /modra-ponozka/],
    ['vic-klicu', 'spravny', ['exit', 'ssh vps-01', 'zelena-rukavice'], /`~\/\.ssh\/id_ed25519` heslo `modra-ponozka`/, /zelena-rukavice/],
    ['klic-na-server', 'klicem', ['ssh deploy@203.0.113.11', 'a', 'b', 'c'], /teď se ptá na heslo účtu.*Ctrl\+C/, /Napiš ho znovu/],
  ];
  for (const [lesson, id, lines, says, never] of cases) {
    const S = type(await atStep(lesson, id), ...lines);
    assert.match(S.course.advice ?? '', says, `${lesson}.${id}`);
    assert.doesNotMatch(S.course.advice, never, `${lesson}.${id}`);
  }
});

test('brzy smazaný záznam o serveru lekci o změněném klíči nerozbije', async () => {
  // Hned po poplachu, jak to dělá skoro každý.
  const S = type(start('zmeneny-klic').S, 'ssh vps-01', 'ssh-keygen -R 203.0.113.11', 'cat zprava.txt');
  assert.match(termText(S), /Kurz vrátil vps-01/);
  assert.equal(now(type(S, 'ssh-keygen -F 203.0.113.11')), 'stary', 'bez -l otisk vidět není');
  assert.match(S.course.advice, /Přidej volbu `-l`/);
  assert.equal(now(type(S, 'ssh-keygen -l -F 203.0.113.11')), 'zapomen');
  assert.match(termText(S), /found: line 1 \n(?![^]*found: line 1 \n)/);
  // Až v kroku, který se na něj chce podívat. Nový klíč se za starý vydávat nesmí.
  const late = type(await atStep('zmeneny-klic', 'stary'), 'ssh-keygen -R 203.0.113.11', 'ssh vps-01', 'yes', 'exit', 'ssh-keygen -l -F 203.0.113.11');
  assert.equal(now(late), 'stary');
  const [, advised] = /`(ssh-keygen -l -F [^`]*known_hosts\.old)`/.exec(late.course.advice);
  assert.equal(now(type(late, advised)), 'novy');
  // Ještě před poplachem.
  assert.match(type(start('zmeneny-klic').S, 'ssh-keygen -R 203.0.113.11').course.advice, /„Od začátku“/);
  // Server, o kterém nikdo nic neřekl, přijatý dřív než v úkolu.
  const early = await atStep('zmeneny-klic', 'zapomen');
  type(early, 'ssh-keygen -R 203.0.113.13', 'ssh vps-03', 'yes', 'exit', 'ssh-keygen -R 203.0.113.11', 'ssh vps-01', 'yes');
  assert.equal(now(early), 'sam');
  type(early, 'exit', 'ssh-keygen -R 203.0.113.12', 'ssh vps-02', 'yes', 'exit', 'ssh vps-03');
  assert.equal(now(early), 'hotovo');
});

test('cíl o původních klíčích platí, jen když svoje místa opravdu otevírají', async () => {
  const { box: { S }, met } = await atTask('vic-klicu');
  assert.equal(met()[2], true);
  type(S, `gh ssh-key delete ${S.hosts['github.com'].keys[0].id} --yes`);
  assert.equal(met()[2], false);
  type(S, /`(gh ssh-key add [^`]+)`/.exec(S.course.advice)[1]);
  assert.equal(met()[2], true);
  type(S, 'ssh vps-01', 'modra-ponozka', 'okno 2', 'ssh-keygen -t ed25519 -C dev@vps-02', '', 'y', 'tajne', 'tajne');
  assert.equal(met()[2], false);
  assert.match(S.course.advice, /„Začít úkol znovu“/);
});

test('z místa, odkud lekce nejde dojít, vede rada na tlačítko, které pomůže', async () => {
  const over = ['ssh-keygen -t ed25519 -C dev@github', '', 'y', 'x', 'x'];
  const typo = ['PasswordAuthentification no\n'];
  const drop = 'sudo nano /etc/ssh/sshd_config.d/10-zabezpeceni.conf';
  for (const [lesson, id, lines, button] of [
    ['vic-klicu', 'druhy', over, 'Od začátku'],
    ['vic-klicu', 'sam', over, 'Začít úkol znovu'],
    ['agent', 'otrava', over, 'Od začátku'],
    ['ztraceny-notebook', 'smaz', ['nano .ssh/authorized_keys', ['\n'], 'exit'], 'Od začátku'],
    ['zabezpeceni', 'zapis', [drop, typo, 'sudo systemctl restart ssh', 'exit'], 'Od začátku'],
    ['ztraceny-notebook', 'sam', ['ssh deploy@203.0.113.13', 'yes', 'most-sova-88', drop, typo, 'sudo systemctl restart ssh', 'exit'], 'Začít úkol znovu'],
  ]) {
    const S = type(await atStep(lesson, id), ...lines);
    assert.match(S.course.advice, new RegExp(`už se nedostaneš.*„${button}“`), `${lesson}.${id}`);
    if (button !== 'Od začátku') {
      course.retryTask(S);
      type(S, 'pwd');
      assert.doesNotMatch(S.course.advice ?? '', /už se nedostaneš/);
    }
  }
  // Dokud je někde otevřené okno, dá se to spravit a rada to ví.
  const S = type(await atStep('zabezpeceni', 'zapis'), drop, typo, 'sudo systemctl restart ssh');
  assert.match(S.course.advice, /nezavírej, soubor oprav/);
  type(S, drop, ['PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n']);
  assert.match(S.course.advice ?? '', /^$/);
  type(S, 'sudo sshd -t', 'sudo systemctl reload ssh');
  assert.match(S.course.advice, /restart ssh/);
  assert.equal(now(type(S, 'sudo systemctl restart ssh')), 'druhe');
  // Smazaný jen nový klíč: dovnitř ještě vede ten starý.
  const old = type(await atStep('ztraceny-notebook', 'smaz'), "sed -i '/novy/d' .ssh/authorized_keys", 'exit');
  type(old, /`(ssh -i [^`]+)`/.exec(old.course.advice)[1]);
  assert.equal(old.shell.at(-1).host, 'vps-01');
});

test('běžnou cestou lekcí se nikdy neukáže rada o slepé uličce ani o špatném hesle', async () => {
  for (const { id } of LESSONS) {
    const box = start(id);
    const screen = screenOf(box);
    const watched = Object.fromEntries(Object.entries(screen).map(([name, act]) => [name, async (...args) => {
      const result = await act(...args);
      assert.doesNotMatch(box.S.course.advice ?? '', /už se nedostaneš|nesedělo|„Od začátku“|„Začít úkol znovu“/, id);
      return result;
    }]));
    await createPlayer(watched).lesson();
    assert.ok(box.S.course.finished);
  }
});

test('zkouška zvenku platí jen z notebooku a jen s chybou na obrazovce', async () => {
  const S = await atStep('kopie-a-tunely', 'porty');
  type(S, 'ssh vps-01', 'ss -tln', 'curl http://203.0.113.11:3000');
  assert.equal(now(S), 'zvenku');
  type(S, 'exit', 'curl -s http://203.0.113.11:3000');
  assert.equal(now(S), 'zvenku');
  assert.match(S.course.advice, /nic nevypsal/);
  assert.match(type(S, 'curl http://vps-01:3000').course.advice, /Pro `curl` napiš adresu/);
  assert.equal(now(type(S, 'curl http://203.0.113.11:3000')), 'tunel');
  assert.match(type(S, 'ssh -L 80:localhost:3000 vps-01').course.advice, /pod 1024/);
});

test('rada odpovídá tomu, co se právě stalo', async () => {
  const S = await atStep('vic-klicu', 'zkratka');
  type(S, 'ssh deploy@203.0.113.11', 'modra-ponozka');
  assert.match(S.course.advice, /napiš jen `ssh vps-01`/);
  type(S, 'exit');
  assert.match(S.course.advice, /napiš jen `ssh vps-01`/);
  assert.equal(now(type(S, 'ssh vps-01', 'modra-ponozka')), 'spravny');

  const { box: { S: copy } } = await atTask('kopie-a-tunely');
  type(copy, 'okno 1', 'echo x > kod.txt', 'scp kod.txt vps-02');
  assert.match(copy.course.advice, /dvojtečku/);
  assert.equal(type(copy, 'scp kod.txt vps-02:').course.advice, null);

  const lock = type(await atStep('zabezpeceni', 'druhe'), 'okno 2', 'ssh vps-01 uptime');
  assert.match(lock.course.advice, /na serveru nejsi/);
  type(lock, 'okno 1', 'exit', 'okno 2', 'ssh vps-01');
  assert.match(lock.course.advice, /v okně 1 na vps-01 nejsi/);

  const { box: { S: hop }, met } = await atTask('prvni-prihlaseni');
  type(hop, 'ssh deploy@203.0.113.12', 'yes', 'pes-okno-17');
  assert.match(hop.course.advice, /z vps-01, ne z notebooku/);
  assert.deepEqual(met(), [false, false, false]);

  const { box: { S: last } } = await atTask('ztraceny-notebook');
  type(last, 'ssh-keygen -t ed25519', '', 'y', 'x', 'x');
  assert.match(last.course.advice, /na notebooku už není ten/);
  const loose = type(await atStep('ztraceny-notebook', 'smaz'), 'chmod 777 .ssh');
  assert.match(loose.course.advice, /Vrať práva/);
});

test('krok uzná každou cestu, kterou hráč vidí totéž', async () => {
  for (const [lesson, id, ...lines] of [
    ['klic-na-server', 'prava', 'ls -ld ~/.ssh ~/.ssh/authorized_keys'],
    ['klic-na-server', 'prava', 'ls -l ~/.ssh', 'ls -ld ~/.ssh'],
    ['klic-na-server', 'log', 'sudo systemctl status ssh'],
    ['vlastni-klice', 'prava', 'ls -l ~/.ssh/id_ed25519 ~/.ssh/id_ed25519.pub'],
    ['vlastni-klice', 'prava', 'cd ~/.ssh', 'ls -l'],
    ['zabezpeceni', 'stav', 'sudo sshd -T | grep passwordauth', 'sudo sshd -T | grep permitroot'],
  ]) {
    const S = type(await atStep(lesson, id), ...lines);
    assert.notEqual(now(S), id, `${lesson}.${id}: ${lines.join(' ⏎ ')}`);
  }
  // Odmítnutý klíč je vidět i podle toho, že se server začne ptát na heslo účtu.
  for (const [lesson, id, line, next] of [
    ['vic-klicu', 'dukaz', 'ssh -i ~/.ssh/id_github deploy@203.0.113.11', 'sam'],
    ['ztraceny-notebook', 'zkouska', 'ssh -i ~/zaloha/stary_klic -o IdentitiesOnly=yes deploy@203.0.113.11', 'seznam-gh'],
  ]) {
    const S = type(await atStep(lesson, id), ...(id === 'zkouska' ? ['exit'] : []), line);
    course.interrupt(S);
    assert.equal(now(S), next);
    assert.equal(S.mode, null);
  }
  // Kde hráč něco vynechal, řekne kurz co.
  const file = type(await atStep('zabezpeceni', 'zapis'), 'sudo nano /etc/ssh/sshd_config.d/10-zabezpeceni', ['PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n']);
  assert.match(file.course.advice, /koncovkou `\.conf`/);
  assert.equal(now(type(file, 'sudo mv /etc/ssh/sshd_config.d/10-zabezpeceni /etc/ssh/sshd_config.d/10-zabezpeceni.conf')), 'kontrola');
  const rows = type(await atStep('klic-na-server', 'prava'), 'ls -l ~/.ssh');
  assert.match(rows.course.advice, /práva složky samotné/);
  for (const [lesson, id] of [['vlastni-klice', 'sam'], ['vic-klicu', 'druhy']]) {
    const S = type(await atStep(lesson, id), 'ssh-keygen -t ed25519 -C dev@github', 'id_github', 'x', 'x');
    type(S, /`(mv [^`]+)`/.exec(S.course.advice)[1], 'ssh-keygen -lf .ssh/id_github');
    assert.notEqual(now(S), id, `${lesson}.${id}`);
  }
});

test('krok se neodškrtne za něco jiného, než co říká', async () => {
  const wrong = type(await atStep('prvni-prihlaseni', 'zavolej'), 'ssh deploy@203.0.113.12');
  assert.equal(now(wrong), 'zavolej');
  assert.match(wrong.course.advice, /jiný server/);
  assert.equal(now(type(await atStep('vlastni-klice', 'prazdno'), 'ls -ld ~/.ssh')), 'prazdno');
  const home = type(await atStep('klic-na-server', 'rozbij'), 'chmod 777 ~');
  assert.equal(now(home), 'rozbij');
  assert.match(home.course.advice, /přímo u složky/);
  // Výpis z doby, kdy klíč na serveru ještě nebyl.
  const { S } = start('klic-na-server');
  type(S, 'ssh -v deploy@203.0.113.11');
  course.interrupt(S);
  for (const line of ['ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@203.0.113.11', 'vlak-mlha-42', 'ssh deploy@203.0.113.11', 'modra-ponozka', 'cat ~/.ssh/authorized_keys', 'ls -la ~/.ssh', 'chmod 777 ~/.ssh', 'exit']) type(S, line);
  assert.equal(now(S), 'vypis');
});

test('server připravený dřív začne závěrečný úkol znovu od začátku', async () => {
  const lock = ['PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n'];
  const drop = 'sudo nano /etc/ssh/sshd_config.d/10-zabezpeceni.conf';
  // [lekce, krok, příprava předem, zbytek kroku, kolik cílů smí platit hned na začátku]
  for (const [lesson, id, ahead, finish, free] of [
    ['prvni-prihlaseni', 'known-hosts', ['ssh deploy@203.0.113.12', 'yes', 'pes-okno-17', 'exit'], ['cat .ssh/known_hosts', 'ssh deploy@203.0.113.11', 'vlak-mlha-42'], 0],
    ['klic-na-server', 'over', ['exit', 'ssh-copy-id deploy@203.0.113.12', 'pes-okno-17', "ssh deploy@203.0.113.12 'chmod 700 .ssh; chmod 600 .ssh/authorized_keys'", 'pes-okno-17'], ['ssh deploy@203.0.113.11', 'modra-ponozka'], 0],
    ['vic-klicu', 'dukaz', ['ssh-keygen -N x -f .ssh/dva', 'ssh-copy-id -i .ssh/dva.pub deploy@203.0.113.12', 'pes-okno-17'], [commandOf('vic-klicu', 'dukaz')], 1],
    ['zabezpeceni', 'druhe', ['okno 2', 'ssh vps-02', drop, lock, 'sudo systemctl reload ssh', 'exit'], ['ssh vps-01', 'exit', 'ssh -o PubkeyAuthentication=no vps-01'], 0],
    ['ztraceny-notebook', 'smaz-gh', ["ssh vps-02 'sed -i /stary/d .ssh/authorized_keys'"], [commandOf('ztraceny-notebook', 'smaz-gh')], 0],
  ]) {
    const S = type(await atStep(lesson, id), ...ahead, ...finish);
    assert.equal(now(S), 'sam', lesson);
    assert.match(termText(S), /Kurz vrátil vps-02 do stavu ze začátku lekce/);
    assert.equal(done(S).filter(Boolean).length, free, `${lesson}: ${done(S)}`);
  }
});

test('úkol nezačne uprostřed dotazu, příprava by se s odpovědí ztratila', async () => {
  const S = await atStep('vlastni-klice', 'odvod');
  type(S, 'ssh-keygen -N b -f .ssh/id_github -C dev@github', 'ssh-keygen -y -f .ssh/id_ed25519; ssh-keygen -y -f .ssh/id_github', 'modra-ponozka');
  assert.equal(S.mode.type, 'ask');
  assert.equal(now(S), 'odvod');
  type(S, 'b');
  assert.equal(now(S), 'sam');
  assert.ok(S.hosts.notebook.fs['/home/dev/.ssh/id_github_stary']);
  course.retryTask(S);
  assert.equal(S.mode, null);
});

test('druhá cesta pro heslo mluví jako OpenSSH 9.6 a zná i její starší jméno', async () => {
  const { box: { S } } = await atTask('zabezpeceni');
  type(S, 'ssh vps-02', 'sudo nano /etc/ssh/sshd_config.d/10-zabezpeceni.conf', ['PasswordAuthentication no\nChallengeResponseAuthentication yes\nPermitRootLogin no\n'], 'sudo sshd -t', 'sudo sshd -T | grep kbd');
  assert.match(S.term.at(-1).s, /^kbdinteractiveauthentication yes\n$/);
  type(S, 'sudo systemctl reload ssh', 'exit');
  const from = S.term.length;
  type(S, 'ssh -o PubkeyAuthentication=no vps-02', 'a', 'b', 'c');
  const text = S.term.slice(from).map(({ s }) => s).join('\n');
  assert.doesNotMatch(text, /please try again/); // to píše jen userauth_passwd
  assert.equal(text.match(/Password: /g).length, 3);
  assert.match(text, /Permission denied \(publickey,keyboard-interactive\)/);
  type(S, 'ssh vps-02 sudo journalctl -u ssh -n 20');
  assert.equal(termText(S).match(/error: PAM: Authentication failure for deploy from/g).length, 3);
  assert.doesNotMatch(termText(S), /Failed keyboard-interactive/);
  type(S, 'ssh -o PubkeyAuthentication=no -o SkeyAuthentication=no vps-02');
  assert.equal(S.mode, null, 'klient zná starší jméno taky');
});

test('po omylu, který krok rozbije, řekne kurz nejpozději napodruhé, jak zpátky', async () => {
  const slips = [['rm -rf ~/.ssh'], ['rm ~/.ssh/config'], ['rm ~/.ssh/known_hosts'], ['chmod 644 ~/.ssh/id_ed25519'], ['ssh-keygen -t ed25519', '', 'y', 'x', 'x'], ['cd /tmp'], ['ssh deploy@203.0.113.12', 'yes', 'pes-okno-17']];
  let stuck = 0;
  for (const lesson of LESSONS) {
    for (const { id, command, on, window } of lesson.steps) {
      if (!command || !/^(ssh|scp|cat|ls|curl|gh)/.test(command)) continue;
      for (const slip of slips) {
        const S = await atStep(lesson.id, id);
        if (S.mode) course.interrupt(S);
        type(S, ...slip);
        if (S.mode) course.interrupt(S);
        for (let n = 0; n < 2 && now(S) === id; n += 1) {
          if (window) course.switchWindow(S, window - 1);
          type(S, ...command.split('\n'));
          if (S.mode?.type === 'ask' && now(S) === id && n) break; // odpověď na dotaz je na hráči
          if (S.mode) course.interrupt(S);
        }
        if (now(S) !== id || S.mode) continue;
        stuck += 1;
        assert.ok(/„Od začátku“/.test(S.course.advice) || (on && on !== S.shell.at(-1).host), `${lesson.id}.${id} po „${slip[0]}“: ${S.course.advice}`);
      }
    }
  }
  assert.ok(stuck > 20, `omyly musí opravdu něco rozbít: ${stuck}`);
});

test('správný příkaz, který ani podruhé neplatí, ukáže cestu zpátky, a jen tehdy', async () => {
  const S = await atStep('vlastni-klice', 'verejny');
  type(S, 'rm ~/.ssh/id_ed25519.pub', commandOf('vlastni-klice', 'verejny'));
  assert.doesNotMatch(S.course.advice, /„Od začátku“/);
  type(S, commandOf('vlastni-klice', 'verejny'));
  assert.match(S.course.advice, /chybí.*ssh-keygen -y .*Příkaz máš správně.*„Od začátku“/);
  assert.doesNotMatch(type(await atStep('vlastni-klice', 'verejny'), 'ls', 'ls', 'pwd').course.advice ?? '', /Příkaz máš správně/);
  // Dotaz se správnou odpovědí se počítá taky: tady klíč vystřídal jiný a přihlášení jím server nebere.
  const asked = type(await atStep('klic-na-server', 'vypis'), 'chmod 700 /home/deploy');
  type(asked, "ssh deploy@203.0.113.11 'chmod 700 .ssh'", 'vlak-mlha-42');
  for (let n = 0; n < 2; n += 1) type(asked, commandOf('klic-na-server', 'vypis'), 'modra-ponozka', 'exit');
  assert.match(asked.course.advice ?? '', /„Od začátku“/);
  // Kdo dotaz zrušil nebo otisk nepotvrdil, tomu se nic nerozbilo.
  const quit = await atStep('prvni-prihlaseni', 'podruhe');
  for (let n = 0; n < 3; n += 1) course.interrupt(type(quit, commandOf('prvni-prihlaseni', 'podruhe')));
  type(quit, 'rm ~/.ssh/known_hosts', commandOf('prvni-prihlaseni', 'podruhe'), 'no', commandOf('prvni-prihlaseni', 'podruhe'), 'no');
  assert.match(quit.course.advice, /nepotvrdil/);
  assert.doesNotMatch(quit.course.advice, /Příkaz máš správně/);
  const typo = await atStep('vic-klicu', 'config');
  for (let n = 0; n < 3; n += 1) type(typo, commandOf('vic-klicu', 'config'), ['Host vps-01\n']);
  assert.equal(now(typo), 'config');
  assert.doesNotMatch(typo.course.advice ?? '', /Příkaz máš správně/);
  // Příkaz napsaný na jiném stroji správně není, a lekce uložená starší verzí počítadlo nemá.
  const away = type(await atStep('klic-na-server', 'nahraj'), 'ssh deploy@203.0.113.11', 'vlak-mlha-42');
  delete away.course.tries;
  assert.doesNotMatch(type(away, commandOf('klic-na-server', 'nahraj')).course.advice ?? '', /Příkaz máš správně/);
});

test('ztracený záznam, zavřený klíč a zkratka napsaná na serveru mají každý svoje vysvětlení', async () => {
  const lost = type(await atStep('agent', 'ticho'), 'rm ~/.ssh/known_hosts', 'ssh vps-01');
  assert.match(lost.course.advice, /Záznam o vps-01 v known_hosts není/);
  assert.ok(termText(lost).includes(/Pravý otisk je `(SHA256:[^`]+)`/.exec(lost.course.advice)[1]));
  // Server, který notebook nikdy neznal, si hráč ověřit musí sám.
  assert.equal(type((await atTask('ztraceny-notebook')).box.S, 'ssh deploy@203.0.113.13').course.advice, null);
  const alarm = type(start('zmeneny-klic').S, 'ssh-keygen -R 203.0.113.13', 'ssh vps-03');
  assert.doesNotMatch(alarm.course.advice ?? '', /napiš `yes`/);

  const empty = type(await atStep('agent', 'ticho'), 'ssh-add -D', 'ssh vps-01 uptime', 'modra-ponozka');
  assert.match(empty.course.advice, /klíč v agentovi není.*`ssh-add/);
  assert.equal(now(type(empty, 'ssh-add ~/.ssh/id_ed25519', 'modra-ponozka', 'ssh vps-01 uptime')), 'cas');

  const loose = type(await atStep('vic-klicu', 'zkratka'), 'chmod 644 ~/.ssh/id_ed25519', 'ssh vps-01', 'x');
  assert.match(loose.course.advice, /může číst i někdo jiný.*`chmod 600 ~\/\.ssh\/id_ed25519`/);
  const locked = type(await atStep('vic-klicu', 'zkratka'), 'ssh vps-01', 'x', 'x', 'x', 'vlak-mlha-42');
  assert.match(locked.course.advice, /Otevře ho klíč `~\/\.ssh\/id_ed25519`, heslo k němu je `modra-ponozka`/);

  // Ztracený klíč ze zálohy by server ještě pustil, ale radit ho kurz nesmí.
  const wrong = type(await atStep('ztraceny-notebook', 'kdo'), 'ssh-keygen -t ed25519', '', 'y', 'x', 'x', 'ssh-add -D', 'ssh vps-01', 'y', 'y', 'y');
  assert.match(wrong.course.advice, /už na notebooku není.*„Od začátku“/);

  const inner = type(await atStep('zabezpeceni', 'stav'), 'ssh vps-02');
  assert.match(inner.course.advice, /má v ~\/\.ssh\/config jen notebook a ty jsi na vps-01/);

  const note = type(await atStep('ztraceny-notebook', 'smaz-gh'), 'rm uvitani.txt poznamky.txt', commandOf('ztraceny-notebook', 'smaz-gh'));
  assert.equal(now(note), 'sam');
  assert.ok(note.hosts.notebook.fs['/home/dev/uvitani.txt'] && note.hosts.notebook.fs['/home/dev/poznamky.txt']);
});

test('odmítnutí platí jen pro účet, o který jde, a dokud klíč opravdu neotevírá', async () => {
  const S = await atStep('vic-klicu', 'dukaz');
  type(S, 'ssh -i .ssh/id_github -o PreferredAuthentications=publickey 203.0.113.11');
  assert.equal(now(S), 'dukaz');
  assert.match(S.course.advice, /Hlásíš se jako `dev`/);
  // Klíč, který server zná, odmítne u jiného uživatele taky. O tom, co klíč otevírá, to nic neříká.
  type(S, 'ssh-copy-id -i .ssh/id_github.pub deploy@203.0.113.11', 'modra-ponozka', 'ssh -i .ssh/id_github -o PreferredAuthentications=publickey 203.0.113.11');
  assert.equal(now(S), 'dukaz');
  type(S, commandOf('vic-klicu', 'dukaz'), 'zelena-rukavice', 'exit');
  assert.equal(now(S), 'dukaz');
  assert.match(S.course.advice, /vps-01 .*id_github.*[Ss]maž/);
  type(S, 'ssh vps-01', 'modra-ponozka', "sed -i '/dev@github/d' .ssh/authorized_keys", 'exit', commandOf('vic-klicu', 'dukaz'));
  assert.equal(now(S), 'sam');

  const old = await atStep('ztraceny-notebook', 'zkouska');
  type(old, 'exit', 'ssh -i zaloha/stary_klic -o IdentitiesOnly=yes -o PreferredAuthentications=publickey 203.0.113.11');
  assert.equal(now(old), 'zkouska');
  const github = await atStep('vic-klicu', 'odmitnuti');
  assert.equal(now(type(github, 'ssh -T github.com', 'yes')), 'odmitnuti');
  assert.match(github.course.advice, /git@github\.com/);
  const verbose = await atStep('klic-na-server', 'vypis');
  type(verbose, 'ssh -v 203.0.113.11');
  assert.equal(now(verbose), 'vypis');
});

test('co úkol chce, musí platit i na jeho konci, ne jen někdy cestou', async () => {
  // Zkratka fungovala, pak z configu zmizel klíč.
  const { box: { S } } = await atTask('vic-klicu');
  type(S, 'ssh-keygen -N x -f .ssh/dva', 'ssh-copy-id -i .ssh/dva.pub deploy@203.0.113.12', 'pes-okno-17', 'nano .ssh/config', [`${S.hosts.notebook.fs['/home/dev/.ssh/config'].c}\nHost vps-02\n  HostName 203.0.113.12\n  User deploy\n  IdentityFile ~/.ssh/dva\n`], 'gh ssh-key add .ssh/id_ed25519.pub', 'ssh vps-02', 'x', 'exit');
  assert.deepEqual(done(S), [true, true, false, true]);
  type(S, 'sed -i /dva/d .ssh/config');
  assert.deepEqual(done(S), [true, true, false, false]);
  type(S, `gh ssh-key delete ${S.hosts['github.com'].keys.at(-1).id} --yes`);
  assert.equal(now(S), 'sam');
  assert.match(S.course.advice, /IdentityFile/);
  // Bez configu, ale s klíčem v agentovi: samotné `ssh vps-02` taky funguje.
  type(S, 'eval "$(ssh-agent -s)"', 'ssh-add .ssh/dva', 'x');
  assert.equal(now(S), 'hotovo');

  // Zkratka, na které se ssh nesmí zeptat na heslo ke klíči, nefunguje. S relativní cestou funguje jen z té složky.
  const batch = (await atTask('vic-klicu')).box.S;
  const own = (more) => `${batch.hosts.notebook.fs['/home/dev/.ssh/config'].c}\nHost vps-02\n  HostName 203.0.113.12\n  User deploy\n${more}`;
  type(batch, 'gh ssh-key add .ssh/id_ed25519.pub', 'ssh-keygen -N x -f .ssh/dva', 'ssh-copy-id -i .ssh/dva.pub deploy@203.0.113.12', 'pes-okno-17', 'cd .ssh', 'nano config', [own('  IdentityFile dva\n')], 'ssh vps-02', 'x', 'exit');
  assert.deepEqual(done(batch), [true, true, false, true]);
  assert.deepEqual(done(type(batch, 'cd')), [true, true, false, false]);
  assert.deepEqual(done(type(batch, 'cd .ssh')), [true, true, false, true]);
  assert.deepEqual(done(type(batch, 'echo BatchMode yes >> config')), [true, true, false, false]);

  // Klíč, který po přihlášení ze serveru zmizel, už nic neotevírá.
  const lock = await atTask('zabezpeceni');
  const drop = (root) => ['sudo nano /etc/ssh/sshd_config.d/10-zabezpeceni.conf', [`PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin ${root}\n`], 'sudo systemctl reload ssh'];
  type(lock.box.S, 'ssh vps-02', ...drop('yes'), 'exit', 'ssh vps-02');
  assert.deepEqual(lock.met(), [true, false, false], 'root ještě smí, takže zamčeno není');
  type(lock.box.S, ...drop('no'));
  assert.deepEqual(lock.met(), [true, true, false], 'po posledním reloadu ještě nové přihlášení nebylo');
  // Nové přihlášení po reloadu projde, ale stejný řádek zároveň klíč ze serveru smaže.
  type(lock.box.S, 'exit', "ssh vps-02 'mv .ssh/authorized_keys .ssh/pryc'");
  assert.ok(lock.box.S.course.logins.at(-1).n > lock.box.S.hosts['vps-02'].sshd.loadedAt);
  assert.deepEqual(lock.met(), [true, true, false]);
});

test('přihlášení z úkolu platí, dokud by stejný příkaz prošel stejným klíčem', async () => {
  const agent = await atStep('agent', 'sam');
  type(agent, 'ssh-add .ssh/id_github', 'zelena-rukavice', 'ssh-add -t 1h .ssh/id_ed25519', 'modra-ponozka', 'ssh vps-02 uptime');
  assert.deepEqual(done(agent), [true, false, true]);
  assert.deepEqual(done(type(agent, 'mv .ssh/config .ssh/pryc')), [true, false, false]);
  assert.deepEqual(done(type(agent, 'ssh deploy@203.0.113.12 uptime')), [true, false, true], 'jiný příkaz se stejným klíčem platí taky');
  // Volba, která nic nemění, na tom nic nemění.
  type(agent, 'mv .ssh/pryc .ssh/config', 'ssh -p 22 vps-02 uptime', 'mv .ssh/config .ssh/pryc');
  assert.deepEqual(done(agent), [true, false, true], 'přihlášení přes adresu pořád platí');
  const port = await atStep('agent', 'sam');
  type(port, 'ssh-add .ssh/id_github', 'zelena-rukavice', 'ssh-add -t 1h .ssh/id_ed25519', 'modra-ponozka', 'ssh -p 22 vps-02 uptime');
  assert.deepEqual(done(port), [true, false, true]);
  assert.deepEqual(done(type(port, 'mv .ssh/config .ssh/pryc')), [true, false, false]);
  // Klíč s vlastním jménem a volbou -i je v pořádku, i když ho samotné ssh nenajde.
  const own = await atStep('klic-na-server', 'sam');
  type(own, 'exit', 'ssh-keygen -N x -f .ssh/muj', 'ssh-copy-id -i .ssh/muj.pub deploy@203.0.113.12', 'yes', 'pes-okno-17', "ssh deploy@203.0.113.12 'chmod 700 .ssh; chmod 600 .ssh/authorized_keys'", 'pes-okno-17', 'ssh -i .ssh/muj deploy@203.0.113.12', 'x');
  assert.equal(now(own), 'hotovo', JSON.stringify(done(own)));
});

test('otisk platí i z agenta, veřejný klíč místo otisku ne', async () => {
  const { box: { S } } = await atTask('vlastni-klice');
  type(S, 'ssh-keygen -N b -f .ssh/id_github -C dev@github', 'eval "$(ssh-agent -s)"', 'ssh-add .ssh/id_github', 'b', 'ssh-add -L');
  assert.deepEqual(done(S), [true, true, false, true]);
  assert.equal(now(type(S, 'ssh-add -l')), 'hotovo');
  const agent = type(await atStep('agent', 'vypis'), 'ssh-add -L');
  assert.equal(now(agent), 'vypis');
  assert.match(agent.course.advice, /`ssh-add -l`/);
});

test('soubor stažený tunelem se počítá, ať byl zbytek výstupu zahozený, nebo ne', async () => {
  for (const rest of ['', ' >/dev/null', ' >/dev/null 2>&1']) {
    const { box: { S } } = await atTask('kopie-a-tunely');
    type(S, 'okno 1', 'ssh -L 9000:localhost:9000 vps-02', 'okno 2', `curl -o kod.txt localhost:9000${rest}`, 'scp kod.txt vps-02:', 'okno 1', 'exit');
    assert.equal(now(S), 'hotovo', rest);
  }
});

test('odložený klíč nepřepíše soubor, který už tam je', async () => {
  const S = await atStep('vlastni-klice', 'odvod');
  type(S, 'echo MOJE > .ssh/id_github_stary', 'echo TAKY > .ssh/id_github_stary2.pub', 'ssh-keygen -N a -f .ssh/id_github', 'ssh-keygen -y -f .ssh/id_ed25519', 'modra-ponozka');
  assert.equal(now(S), 'sam');
  const file = (name) => S.hosts.notebook.fs[`/home/dev/.ssh/${name}`]?.c;
  assert.equal(file('id_github_stary'), 'MOJE\n');
  assert.equal(file('id_github_stary2.pub'), 'TAKY\n');
  assert.match(file('id_github_stary3'), /VYMYŠLENÝ/);
  assert.match(file('id_github_stary3.pub'), /^ssh-ed25519 /);
  assert.match(termText(S), /přejmenoval na id_github_stary3\./);
});

test('vysvětlení výpisu nemluví o něčem, co hráč na obrazovce neměl', async () => {
  const APART = /^Krok platí, jen jsi na to šel jinak, .* Kdo jde přesně podle kroků, vidí tohle: /;
  const result = (S, id) => course.view(S).steps.find((one) => one.id === id).result;
  // [lekce, krok, jiný správný postup, řádky]
  for (const [lesson, id, ...lines] of [
    ['prvni-prihlaseni', 'zavolej', 'ssh -o StrictHostKeyChecking=accept-new deploy@203.0.113.11'],
    ['vlastni-klice', 'prazdno', 'ls ~/.ssh'],
    ['vlastni-klice', 'vyrob', 'ssh-keygen -q -N x -f .ssh/id_ed25519'],
    ['klic-na-server', 'nahraj', "cat .ssh/id_ed25519.pub | ssh deploy@203.0.113.11 'mkdir -p .ssh && cat >> .ssh/authorized_keys'", 'yes', 'vlak-mlha-42'],
    ['vic-klicu', 'dukaz', 'ssh -i .ssh/id_github deploy@203.0.113.11'],
    ['agent', 'otrava', 'ssh vps-01 true', 'modra-ponozka'],
    ['agent', 'otrava', 'ssh vps-01 uptim', 'modra-ponozka', 'clear', 'ssh vps-01 true', 'modra-ponozka'],
    ['agent', 'otrava', 'ssh vps-01 uptim', 'modra-ponozka', 'ssh vps-01 uptime > /dev/null', 'modra-ponozka'],
    ['vlastni-klice', 'prazdno', 'ssh-keygen -q -N x -f .ssh/id_ed25519', 'ls -la ~/.ssh'],
    ['vlastni-klice', 'prazdno', 'ssh-keygen -q -N x -f .ssh/id_github', 'ls -la ~/.ssh'],
    ['vlastni-klice', 'prazdno', 'echo x > .ssh/config', 'ls -la ~/.ssh'],
    ['vlastni-klice', 'prava', 'chmod 644 .ssh/id_ed25519', 'ls -l ~/.ssh'],
    ['vlastni-klice', 'odvod', 'echo jiny > .ssh/id_ed25519.pub', 'ssh-keygen -y -f ~/.ssh/id_ed25519', 'modra-ponozka'],
    ['vlastni-klice', 'odvod', 'ssh-keygen -p -N "" -f .ssh/id_ed25519', 'modra-ponozka', 'ssh-keygen -y -f ~/.ssh/id_ed25519'],
    ['klic-na-server', 'prava', 'chmod 755 ~/.ssh', 'ls -la ~/.ssh'],
    ['vic-klicu', 'dukaz', 'ssh-keygen -N x -f .ssh/treti', 'ssh-copy-id -i .ssh/treti.pub vps-01', 'modra-ponozka', 'ssh -i ~/.ssh/id_github -o PreferredAuthentications=publickey deploy@203.0.113.11'],
    ['vic-klicu', 'dukaz', 'ssh vps-01', 'modra-ponozka', 'mv .ssh/authorized_keys .ssh/stranou', 'exit', 'ssh -i ~/.ssh/id_github -o PreferredAuthentications=publickey deploy@203.0.113.11'],
    ['zabezpeceni', 'soubory', 'sudo sed -i s/yes/no/ /etc/ssh/sshd_config.d/50-cloud-init.conf', 'ls /etc/ssh/sshd_config.d'],
    ['ztraceny-notebook', 'kdo', 'ssh vps-01 "cat .ssh/authorized_keys > a; cat a a > .ssh/authorized_keys"', 'ssh vps-01 cat .ssh/authorized_keys'],
    ['klic-na-server', 'rozbij', 'chmod 777 ~/.ssh; ls -ld ~/.ssh'],
    ['zabezpeceni', 'zapis', 'echo PasswordAuthentication no > x; echo KbdInteractiveAuthentication no >> x; echo PermitRootLogin no >> x; sudo cp x /etc/ssh/sshd_config.d/10-x.conf; sudo systemctl reload ssh'],
    ['agent', 'pridej', 'ssh-add -q .ssh/id_ed25519', 'modra-ponozka'],
    ['zmeneny-klic', 'zapomen', "sed -i '/203.0.113.11/d' .ssh/known_hosts"],
    ['kopie-a-tunely', 'tam', 'cat uvitani.txt | ssh vps-01 "cat > /tmp/uvitani.txt"'],
  ]) {
    const S = type(await atStep(lesson, id), ...lines);
    if (S.mode?.type === 'ask' && now(S) === id) course.interrupt(S);
    assert.notEqual(now(S), id, `${lesson}.${id}: jiný správný postup platí\n${termText(S).slice(-500)}`);
    assert.match(result(S, id), APART, `${lesson}.${id}`);
    assert.match(course.view(S).just.find(({ title }) => title === LESSONS.find((one) => one.id === lesson).steps.find((one) => one.id === id).title)?.result ?? result(S, id), APART);
  }
  const S = type(await atStep('agent', 'otrava'), 'ssh vps-01 hostname', 'modra-ponozka');
  assert.doesNotMatch(result(S, 'otrava'), APART, 'jiný příkaz s výpisem je v pořádku');
  assert.match(result(S, 'otrava'), /^Výpis přišel ze serveru/);
});

test('„na otisk se nikdo neptal“ platí, jen když to je pravda', async () => {
  const S = await atStep('prvni-prihlaseni', 'podruhe');
  type(S, 'rm .ssh/known_hosts', 'ssh deploy@203.0.113.11', 'yes', 'vlak-mlha-42');
  assert.equal(now(S), 'podruhe');
  assert.match(S.course.advice, /ještě jednou/);
  assert.equal(now(type(S, 'exit', 'ssh deploy@203.0.113.11', 'vlak-mlha-42')), 'sam');
});

test('server poznává kurz podle toho, kdo se ozval, ne podle napsaného textu', async () => {
  const S = type(await atStep('prvni-prihlaseni', 'zavolej'), 'IP=203.0.113.11', 'ssh deploy@$IP');
  assert.equal(now(S), 'otisk');
  const other = type(await atStep('prvni-prihlaseni', 'zavolej'), 'ssh deploy@203.0.113.12 # 203.0.113.11');
  assert.equal(now(other), 'zavolej');
  assert.match(other.course.advice, /jiný server/);
});

test('kurz s porušeným kterýmkoliv oknem začne lekci znovu a jde hrát', async () => {
  const broken = [
    (one) => { delete one.shell[0].cwd; }, (one) => { one.shell[0].host = 'nikde'; }, (one) => { one.shell[0].user = 7; }, (one) => { one.shell[0] = null; },
    (one) => { one.shell.push({ ...one.shell[0], forwards: [null] }); }, (one) => { one.shell[0].host = 'vps-01'; }, (one) => { one.shell[0].exported = 7; }, (one) => { one.shell[0].exported = [{}]; }, (one) => { one.shell[0].env = { X: null }; },
  ];
  for (const [index, harm] of broken.entries()) {
    for (const window of [0, 1]) {
      const data = JSON.parse(course.serialize(await atStep('zabezpeceni', 'stav')));
      data.course.results = { agent: { helped: false } };
      harm(window === data.course.window ? data : data.course.windows[window]);
      const back = course.restore(JSON.stringify(data), 2);
      for (const other of [1, 0]) {
        course.switchWindow(back, other);
        assert.equal(back.course.window, other);
        type(back, 'ls', 'pwd');
      }
      assert.equal(back.course.lesson, 'zabezpeceni', `poškození ${index}`);
      assert.deepEqual(back.course.results, { agent: { helped: false } });
      assert.equal(back.course.step, 0, `poškození ${index} v okně ${window + 1} se pozná`);
    }
  }
});

test('co vytvoří sama hra, to se načte beze změny', async () => {
  const unit = '/etc/systemd/system/pokus.service';
  const plays = [
    ['zabezpeceni', 'ssh vps-01', 'echo MOJE > moje', `sudo touch ${unit}`, 'sudo systemctl start pokus', `printf '[Service]\\nExecStart=/bin/false\\n' | sudo tee ${unit}`, 'sudo systemctl daemon-reload', 'sudo systemctl enable --now pokus', 'systemctl status pokus', `sudo rm ${unit}`, 'sudo systemctl daemon-reload', 'exit'],
    ['zabezpeceni', 'ssh vps-01', 'sudo systemctl stop ssh', 'exit', 'ssh vps-01', 'okno 2', 'ssh vps-02'],
    ['agent', 'mkdir hra', 'cd hra', 'export A=1', 'B=2', 'cd /tmp', 'cd -', 'ssh-keygen -f ~/x', '', '', 'eval $(ssh-agent)', 'ssh-add -t 1h ~/.ssh/id_ed25519', 'modra-ponozka', 'sleep 9', 'ssh-agent -k', 'mv ~/.ssh ~/pryc', 'echo > __proto__'],
    ['kopie-a-tunely', 'ssh -L 8080:localhost:3000 vps-01', 'ssh -L 8081:localhost:3000 vps-01', 'okno 2', 'ssh -N -L 8082:localhost:3000 vps-01', 'okno 1', 'exit', 'exit'],
    ['zmeneny-klic', 'ssh vps-01', 'rm .ssh/known_hosts', 'mkdir .ssh/known_hosts', 'ssh vps-01', 'yes', 'gh ssh-key list'],
    ['ztraceny-notebook', 'gh ssh-key delete 118203300 --yes', 'ssh vps-01', 'sudo rm -rf /etc/ssh', 'sudo systemctl restart ssh', 'cat /dev/null > .ssh/authorized_keys', 'exit'],
  ];
  for (const [lesson, ...lines] of plays) {
    const S = start(lesson).S;
    for (const line of lines) {
      type(S, line);
      const saved = course.serialize(S);
      assert.equal(course.serialize(course.restore(saved, 2)), saved, `${lesson}: ${line}`);
    }
  }
});

test('příprava kroku nepřepíše nic, co má hráč na místě known_hosts, .ssh nebo id_github', async () => {
  const S = start('zmeneny-klic').S;
  const { fs } = S.hosts.notebook;
  type(S, 'ssh vps-01', 'mv .ssh/known_hosts .ssh/zaloha', 'mkdir .ssh/known_hosts', 'echo MOJE > .ssh/known_hosts/data', 'mkdir .ssh/known_hosts_stary', 'cat zprava.txt');
  assert.equal(now(S), 'stary');
  assert.deepEqual([fs['/home/dev/.ssh/known_hosts'].t, fs['/home/dev/.ssh/known_hosts/data'], fs['/home/dev/.ssh/known_hosts_stary2/data'].c], ['f', undefined, 'MOJE\n']);
  assert.match(termText(S), /Co jsi měl místo `~\/\.ssh\/known_hosts`, je teď v `~\/\.ssh\/known_hosts_stary2`/);
  const file = type(start('zmeneny-klic').S, 'ssh vps-01', 'mv .ssh pryc', 'echo MOJE > .ssh', 'cat zprava.txt');
  assert.deepEqual([now(file), file.hosts.notebook.fs['/home/dev/.ssh'].t, file.hosts.notebook.fs['/home/dev/.ssh_stary'].c], ['stary', 'd', 'MOJE\n']);
  const pair = type(await atStep('vlastni-klice', 'odvod'), 'mkdir .ssh/id_github', 'echo MOJE > .ssh/id_github/data', 'ssh-keygen -y -f .ssh/id_ed25519', 'modra-ponozka');
  assert.deepEqual([now(pair), pair.hosts.notebook.fs['/home/dev/.ssh/id_github'], pair.hosts.notebook.fs['/home/dev/.ssh/id_github_stary/data'].c], ['sam', undefined, 'MOJE\n']);
});

test('nepoužitelná kopie klíče nevadí, když vedle ní leží použitelná', async () => {
  const { box: { S } } = await atTask('ztraceny-notebook');
  type(S, 'mv .ssh/id_ed25519 .ssh/zaloha', 'cp .ssh/zaloha .ssh/id_ed25519', 'chmod 000 .ssh/zaloha');
  const first = done(S);
  type(S, 'mv .ssh/zaloha .ssh/archiv');
  assert.deepEqual(done(S), first, 'na jméně zálohy nezáleží');
  const { box: { S: four } } = await atTask('vic-klicu');
  assert.equal(done(four)[2], true);
  assert.equal(done(type(four, 'mv .ssh/id_ed25519 .ssh/a', 'cp .ssh/a .ssh/id_ed25519', 'chmod 000 .ssh/a'))[2], true);
  assert.equal(done(type(four, 'chmod 000 .ssh/id_ed25519'))[2], false);
  assert.match(four.course.advice, /id_ed25519` nesmíš číst ani ty.*chmod 600 ~\/\.ssh\/id_ed25519`/);
});

test('co si hráč v ~/.ssh rozbije, na to dostane příkaz, který pomůže', async () => {
  // Lekce, krok, škoda a kolikrát stačí radu poslechnout a zkusit příkaz z kroku znovu.
  const harms = [
    ['vic-klicu', 'zkratka', 'chmod 000 .ssh'], ['vic-klicu', 'zkratka', 'sudo chown root .ssh/config .ssh/id_ed25519'], ['vic-klicu', 'zkratka', 'chmod 000 .ssh/id_ed25519'], ['vic-klicu', 'zkratka', 'mv .ssh/id_ed25519 .ssh/zaloha'],
    ['vic-klicu', 'zkratka', 'mv .ssh pryc'], ['vic-klicu', 'zkratka', 'chmod 000 .ssh/config'],
    ['agent', 'pridej', 'mv .ssh/id_ed25519 .ssh/zaloha'], ['agent', 'pridej', 'chmod 644 .ssh/id_ed25519'], ['klic-na-server', 'nahraj', 'rm .ssh/id_ed25519.pub'], ['klic-na-server', 'nahraj', 'rm .ssh/id_ed25519.pub; mkdir .ssh/id_ed25519.pub'],
    ['klic-na-server', 'nahraj', 'echo MOJE > .ssh/id_ed25519.pub; chmod 400 .ssh/id_ed25519.pub'], ['vlastni-klice', 'otisk', 'rm .ssh/id_ed25519.pub'], ['prvni-prihlaseni', 'podruhe', 'chmod 000 .ssh/known_hosts'],
  ];
  for (const [lesson, step, harm] of harms) {
    const S = await atStep(lesson, step);
    type(S, ...harm.split('; '));
    const asked = () => { for (let n = 0; S.mode?.type === 'ask' && n < 6; n += 1) course.answer(S, /yes\/no/.test(S.mode.prompt) ? 'yes' : /passphrase/.test(S.mode.prompt) ? 'modra-ponozka' : 'vlak-mlha-42'); };
    const seen = [];
    for (let round = 0; round < 4 && now(S) === step; round += 1) {
      if (S.shell.length > 1) type(S, 'exit');
      type(S, commandOf(lesson, step));
      if (/account|password: $/.test(S.mode?.prompt ?? '') && lesson !== 'prvni-prihlaseni' && lesson !== 'klic-na-server') course.interrupt(S);
      asked();
      if (now(S) !== step) break;
      assert.ok(orders(S).length, `${harm}: rada bez příkazu: ${S.course.advice}`);
      assert.ok(!seen.includes(S.course.advice), `${harm}: rada se opakuje: ${S.course.advice}`);
      seen.push(S.course.advice);
      for (const order of orders(S)) { if (S.shell.length > 1) type(S, 'exit'); type(S, order); asked(); }
    }
    assert.notEqual(now(S), step, `${harm}: ${S.course.advice}`);
  }
  for (const [lesson, step, harm] of [['agent', 'pridej', 'rm .ssh/id_ed25519'], ['agent', 'otrava', 'echo MOJE > .ssh/config'], ['agent', 'pridej', 'cp .ssh/id_github .ssh/id_ed25519'], ['vic-klicu', 'zkratka', 'rm .ssh/config'], ['klic-na-server', 'nahraj', 'rm -rf .ssh']]) {
    const S = type(await atStep(lesson, step), harm);
    for (let n = 0; n < 2 && !/„Od začátku“/.test(S.course.advice ?? ''); n += 1) { type(S, commandOf(lesson, step)); for (let k = 0; S.mode?.type === 'ask' && k < 6; k += 1) course.answer(S, 'zelena-rukavice'); }
    assert.match(S.course.advice, /^(?!Příkaz máš správně).*tlačítkem „Od začátku“/, harm);
  }
});

test('rada nic nepřepíše, nesmaže ani neodnese, co k ní nepatří', async () => {
  // Lekce, krok a co hráč zpřehází. Pak plní rady doslova, dokud krok neprojde.
  const plays = [
    ['vic-klicu', 'zkratka', 'echo MOJE > config', 'mv .ssh/id_ed25519 .'],
    ['vic-klicu', 'zkratka', 'mv .ssh/id_ed25519 .', 'echo MOJE > .ssh/id_ed25519', 'echo MOJE2 > .ssh/id_ed25519_stary'],
    ['vic-klicu', 'zkratka', 'mv .ssh/* .', 'rm -rf .ssh', 'echo MOJE > dopis'],
    ['vic-klicu', 'zkratka', 'mkdir pryc', 'echo MOJE > pryc/dopis', 'mv .ssh/* pryc', 'rm -rf .ssh'],
    ['vic-klicu', 'zkratka', 'mv .ssh "moje klice"', 'echo MOJE > "moje klice/dopis"'],
    ['agent', 'pridej', 'mkdir pryc', 'mv .ssh/id_ed25519 pryc', 'mkdir .ssh/id_ed25519', 'echo MOJE > .ssh/id_ed25519/data', 'mkdir .ssh/id_ed25519_stary'],
    ['klic-na-server', 'nahraj', 'echo MOJE > .ssh/id_ed25519.pub', 'echo MOJE2 > .ssh/id_ed25519.pub_stary'],
    ['klic-na-server', 'nahraj', 'echo MOJE > .ssh/id_ed25519.pub', 'chmod 400 .ssh/id_ed25519.pub', 'chmod 500 .ssh'],
    ['vic-klicu', 'druhy', 'mkdir .ssh/id_github.pub', 'echo MOJE > .ssh/id_github.pub/data'],
  ];
  const files = (S) => Object.entries(S.hosts.notebook.fs).filter(([path, node]) => node.t === 'f' && path.startsWith('/home') && !path.includes('known_hosts'));
  for (const [lesson, step, ...mess] of plays) {
    const S = type(await atStep(lesson, step), ...mess);
    const secret = () => { for (let n = 0; S.mode?.type === 'ask' && n < 6; n += 1) course.answer(S, /yes\/no/.test(S.mode.prompt) ? 'yes' : /Overwrite/.test(S.mode.prompt) ? 'n' : lesson === 'vic-klicu' && step === 'druhy' ? 'zelena-rukavice' : /passphrase/.test(S.mode.prompt) ? 'modra-ponozka' : 'vlak-mlha-42'); };
    const before = files(S);
    assert.ok(before.some(([, node]) => node.c === 'MOJE\n'), `${mess}`);
    for (let round = 0; round < 5 && now(S) === step; round += 1) {
      type(S, commandOf(lesson, step));
      if (/password: $/.test(S.mode?.prompt ?? '') && step === 'zkratka') course.interrupt(S);
      secret();
      if (now(S) !== step) break;
      assert.ok(orders(S).length, `${mess}: ${S.course.advice}`);
      assert.doesNotMatch(S.course.advice, /`rm |\*/);
      for (const order of orders(S)) { type(S, order); secret(); }
    }
    assert.notEqual(now(S), step, `${mess}: ${S.course.advice}`);
    const after = files(S);
    for (const [path, node] of before) {
      assert.ok(after.some(([, one]) => one.c === node.c), `${mess}: zmizel obsah ${path}`);
      if (/dopis|poznamky/.test(path) || (path === '/home/dev/config' && node.c === 'MOJE\n')) assert.ok(after.some(([one]) => one === path), `${mess}: odneslo ${path}`);
    }
  }
});

test('rada k souborům na notebooku má přesné příkazy ve správném pořadí, a když by nepomohly, pošle na tlačítko', async () => {
  const key = '~/.ssh/id_ed25519';
  const back = (from) => `mv ${from} ${key}`;
  const ssh = ['vic-klicu', 'zkratka', 'ssh vps-01'];
  const gen = 'ssh-keygen -t ed25519 -C "dev@notebook"';
  const cases = [
    // Vrací se jen to, co v ~/.ssh chybí a patří tam. Cizí config zůstane, i když vypadá jako config, nebo když složka chybí celá.
    [...ssh, ['echo "Host moje" > config', 'mv .ssh/id_ed25519 .'], [back('~/id_ed25519')]],
    [...ssh, ['mkdir pryc', 'echo MOJE > pryc/config', 'mv .ssh/id_ed25519 pryc', 'rm -rf .ssh'], ['mkdir ~/.ssh', 'chmod 700 ~/.ssh', back('~/pryc/id_ed25519')]],
    [...ssh, ['mv .ssh pryc'], ['mv ~/pryc ~/.ssh']],
    [...ssh, ['mv .ssh/* /tmp', 'rm -rf .ssh'], ['mkdir ~/.ssh', 'chmod 700 ~/.ssh', 'mv /tmp/id_ed25519 /tmp/id_ed25519.pub /tmp/id_github /tmp/id_github.pub /tmp/config /tmp/known_hosts ~/.ssh/']],
    [...ssh, ['mv .ssh /tmp/x'], ['mkdir ~/.ssh', 'chmod 700 ~/.ssh', 'mv /tmp/x/id_ed25519 /tmp/x/id_ed25519.pub /tmp/x/id_github /tmp/x/id_github.pub /tmp/x/config /tmp/x/known_hosts ~/.ssh/']],
    // Zavřené složky a věci v cestě.
    [...ssh, ['mkdir pryc', 'mv .ssh/id_ed25519 pryc', 'chmod 500 pryc', 'echo MOJE > .ssh/id_ed25519'], ['chmod 700 ~/pryc', `mv ${key} ${key}_stary`, back('~/pryc/id_ed25519')]],
    [...ssh, ['mv .ssh/id_ed25519 .', 'chmod 500 .ssh'], ['chmod 700 ~/.ssh', back('~/id_ed25519')]],
    [...ssh, ['mkdir -p a/b', 'mv .ssh/id_ed25519 a/b', 'chmod 500 a/b', 'chmod 000 a'], ['chmod 700 ~/a', 'chmod 700 ~/a/b', back('~/a/b/id_ed25519')]],
    [...ssh, ['mkdir a', 'mv .ssh/id_ed25519 a', 'chmod 700 a', 'sudo chown root a'], [], /Příkazem to tady nespravíš\. .*„Od začátku“/],
    // Kde už něco leží, tam se nevrací nic.
    [...ssh, ['mkdir pryc', 'mv .ssh/id_ed25519 .ssh/id_ed25519.pub pryc', 'echo MOJE > .ssh/id_ed25519.pub'], [back('~/pryc/id_ed25519')]],
    // Config se pozná podle obsahu, ne podle jména.
    [...ssh, ['echo "Host moje" > config', 'mv .ssh/config nastaveni', 'echo MOJE > .ssh/config'], ['mv ~/.ssh/config ~/.ssh/config_stary', 'cp ~/nastaveni ~/.ssh/config']],
    [...ssh, ["printf 'Host vps-01\\n  HostName 203.0.113.11\\n' > aaa", "echo 'HostName 203.0.113.11' > .ssh/aaa", 'mkdir zaloha', 'mv .ssh/config zaloha/config', 'chmod 000 zaloha'], ['chmod 700 ~/zaloha', 'cp ~/zaloha/config ~/.ssh/config']],
    ['zmeneny-klic', 'stary', 'ssh-keygen -l -F 203.0.113.11', ['mv .ssh/known_hosts .'], ['cp ~/known_hosts ~/.ssh/known_hosts']],
    // Jména, která se musí napsat v uvozovkách.
    [...ssh, ['mkdir "moje klice"', 'mv .ssh/id_ed25519 "moje klice"'], [back("~/'moje klice/id_ed25519'")]],
    [...ssh, [`mkdir "it's x"`, `mv .ssh/id_ed25519 "it's x"`], [back('~/"it\'s x/id_ed25519"')]],
    [...ssh, ['mkdir "it\'s \\"x\\" \\$HOME"', 'mv .ssh/id_ed25519 "it\'s \\"x\\" \\$HOME"'], [back('~/"it\'s \\"x\\" \\$HOME/id_ed25519"')]],
    [...ssh, ['chmod 777 .ssh/config'], ['chmod 600 /home/dev/.ssh/config']],
    // Klíč, který si hráč vyrobil sám, a odešla s ním i veřejná polovina.
    ['vic-klicu', 'github', 'gh ssh-key add ~/.ssh/id_github.pub', ['mv .ssh/id_github* .'], ['mv ~/id_github ~/id_github.pub ~/.ssh/']],
    ['vlastni-klice', 'prava', 'ls -l ~/.ssh', ['mv .ssh pryc'], ['mv ~/pryc ~/.ssh']],
    ['vlastni-klice', 'verejny', 'cat ~/.ssh/id_ed25519.pub', ['mv .ssh/id_ed25519 .ssh/muj', 'mv .ssh/id_ed25519.pub .ssh/muj.pub'], ['mv ~/.ssh/muj ~/.ssh/id_ed25519', 'mv ~/.ssh/muj.pub ~/.ssh/id_ed25519.pub']],
    ['vlastni-klice', 'vyrob', 'ssh-keygen -t ed25519 -N x -f projekt/klic; chmod 500 projekt', ['mkdir projekt'], ['chmod 700 ~/projekt', 'mv ~/projekt/klic ~/.ssh/id_ed25519', 'mv ~/projekt/klic.pub ~/.ssh/id_ed25519.pub']],
    // Místo, kam se klíč uložit nedá.
    ['vlastni-klice', 'vyrob', 'ssh-keygen -t ed25519 -N x -f /id_github', [], [], /Do složky `\/` nesmíš zapisovat.*jako cestu napiš `\/home\/dev\/\.ssh\/id_ed25519`/],
    ['vlastni-klice', 'vyrob', 'ssh-keygen -t ed25519 -N x -f projekt/klic', ['mkdir projekt', 'chmod 500 projekt'], ['chmod 700 ~/projekt']],
    ['vlastni-klice', 'vyrob', 'ssh-keygen -t ed25519 -N x -f projekt/klic', ['mkdir projekt', 'chmod 500 projekt', 'sudo chown root projekt'], [], /Do složky `\/home\/dev\/projekt` nesmíš zapisovat/],
    ['vlastni-klice', 'vyrob', 'ssh-keygen -t ed25519 -N x -f klic', ['echo MOJE > klic', 'chmod 400 klic'], ['chmod 600 ~/klic'], null, ['y']],
    ['vlastni-klice', 'verejny', 'cat ~/.ssh/id_ed25519.pub', ['chmod 644 .ssh/id_ed25519', 'rm .ssh/id_ed25519.pub'], [`chmod 600 ${key}`, `ssh-keygen -y -f ${key} > ${key}.pub`]],
    // Výroba klíče narazí na něco, co tam už je.
    ['vlastni-klice', 'vyrob', gen, ['echo MOJE > .ssh/id_ed25519', 'echo MOJE > .ssh/id_ed25519_stary.pub'], [`mv ${key} ${key}_stary2`], /Na dotaz odpověz `n`/, ['']],
    ['vlastni-klice', 'vyrob', gen, ['echo MOJE > .ssh/id_ed25519', 'echo MOJE2 > .ssh/id_ed25519.pub'], [`mv ${key}.pub ${key}_stary.pub`, `mv ${key} ${key}_stary`], /Na dotaz odpověz `n`/, ['']],
    // Vlastní zamčený klíč na správném místě se nepřejmenovává, chybí mu jen veřejná polovina.
    ['vlastni-klice', 'vyrob', gen, ['ssh-keygen -t ed25519 -N tajne-heslo -f .ssh/id_ed25519; rm .ssh/id_ed25519.pub'], [`ssh-keygen -y -f ${key} > ${key}.pub`], /veřejná polovina chybí/, ['']],
    ['vlastni-klice', 'vyrob', gen, [], [], /je složka, ale klíč je soubor.*jako cestu napiš `\/home\/dev\/\.ssh\/id_ed25519`/, ['/home/dev/.ssh', 'y', 'x', 'x']],
    ['vic-klicu', 'sam', 'ssh-keygen -t ed25519 -f ~/.ssh', [], [], /je složka, ale klíč je soubor.*jako cestu napiš `\/home\/dev\/\.ssh\/novy_klic`/, ['y', 'x', 'x']],
    ['vlastni-klice', 'vyrob', gen, [], ['mv ~/muj ~/.ssh/id_ed25519', 'mv ~/muj.pub ~/.ssh/id_ed25519.pub'], /Nejspíš v cestě chyběla složka/, ['muj', 'x', 'x']],
    ['vic-klicu', 'druhy', 'ssh-keygen -t ed25519', ['echo MOJE > .ssh/id_github'], ['mv ~/.ssh/id_github ~/.ssh/id_github_stary', 'mv ~/id_github ~/id_github.pub ~/.ssh/'], /Nový klíč leží v/, ['id_github', 'x', 'x']],
    ['vic-klicu', 'druhy', 'ssh-keygen -t ed25519', [], ['mv ~/id_github ~/.ssh/', `ssh-keygen -y`], null, ['id_github', 'x', 'x'], 'rm id_github.pub'],
    // Starší záloha configu se nepřepíše.
    ['vic-klicu', 'odmitnuti', 'ssh -T git@github.com', ["printf 'Host github.com\\n  IdentityFile ~/.ssh/id_github\\n' > .ssh/config", 'echo MOJE > .ssh/config_stary'], ['mv ~/.ssh/config ~/.ssh/config_stary2'], null, ['yes', 'zelena-rukavice']],
  ];
  for (const [lesson, step, command, mess, expected, words, answers = [], then] of cases) {
    const S = type(await atStep(lesson, step), ...mess, command);
    for (const one of answers) if (S.mode) type(S, one);
    if (S.mode && !words) course.interrupt(S);
    if (then) type(S, then);
    const said = `${lesson}.${step}: ${mess.join('; ')}: ${S.course.advice}`;
    assert.equal(now(S), step, said);
    assert.deepEqual(orders(S).filter((one) => !/^(git|ssh) /.test(one)).slice(0, then ? 1 : undefined), then ? expected.slice(0, 1) : expected, said);
    if (words) assert.match(S.course.advice, words);
  }
  // Na serveru a u otevřeného dotazu rada začne tím, jak se z toho dostat.
  const away = type(await atStep('klic-na-server', 'nahraj'), 'rm .ssh/known_hosts', 'chmod 500 .ssh', 'ssh deploy@203.0.113.11', 'yes', 'vlak-mlha-42');
  assert.equal(away.shell.at(-1).host, 'vps-01');
  assert.match(away.course.advice, /^Nejdřív se odhlas přes `exit`, .*: `chmod 700 ~\/\.ssh`\.$/);
  const asked = type(await atStep('vic-klicu', 'zkratka'), 'mv .ssh/id_ed25519 .', 'ssh vps-01');
  assert.match(asked.course.advice, /^Dotaz zruš přes Ctrl\+C\. Klíč/);
  // Do složky se zapsat nedá, ale do known_hosts ano, takže není co opravovat.
  const writable = type(await atStep('zmeneny-klic', 'novy'), 'chmod 500 .ssh', 'ssh vps-01');
  assert.equal(writable.mode.kind, 'host');
  assert.equal(writable.course.advice, null);
  // Záloha vedle souboru s nastavením je v pořádku, soubor bez správné koncovky ne.
  const spare = type(await atStep('zabezpeceni', 'sam'), 'ssh vps-02', 'sudo cp /etc/ssh/sshd_config.d/10-zabezpeceni.conf /etc/ssh/sshd_config.d/10-zabezpeceni.conf.bak');
  assert.equal(spare.course.advice, null);
  const drop = '/etc/ssh/sshd_config.d/';
  type(spare, `sudo cp ${drop}10-zabezpeceni.conf ${drop}10-zabezpeceni-bak`);
  assert.equal(spare.course.advice, null, 'záloha pod jiným jménem by po přejmenování začala platit i s chybou');
  const named = type(await atStep('zabezpeceni', 'zapis'), `sudo touch ${drop}README`);
  assert.equal(named.course.advice, null);
  assert.equal(type(named, `echo 'PasswordAuthentication no' | sudo tee ${drop}.10-moje.conf.swp`).course.advice, null);
  assert.equal(type(named, `sudo cp ${drop}50-cloud-init.conf ${drop}zaloha`).course.advice, null, 'co hesla povoluje, to se do platnosti neuvádí');
  assert.deepEqual(orders(type(named, `echo 'PasswordAuthentication no' | sudo tee "${drop}10 moje.conf.txt"`)), [`sudo mv '${drop}10 moje.conf.txt' '${drop}10 moje.conf'`]);
  // Otevřený tunel ani editor se příkazem z rady neovládá, nejdřív se musí zavřít.
  const tunnel = await atStep('kopie-a-tunely', 'tunel');
  type(tunnel, 'ssh-keygen -R 203.0.113.11', 'chmod 400 .ssh/known_hosts', 'ssh -N -L 8080:localhost:4000 vps-01', 'yes');
  if (tunnel.mode.type === 'ask') type(tunnel, 'modra-ponozka');
  assert.equal(tunnel.mode.type, 'hold');
  assert.match(tunnel.course.advice, /^Spojení ukonči přes Ctrl\+C\. .*`chmod 600 ~\/\.ssh\/known_hosts`/);
  const editor = type(await atStep('klic-na-server', 'nahraj'), 'rm .ssh/known_hosts', 'chmod 500 .ssh', 'ssh deploy@203.0.113.11', 'yes', 'vlak-mlha-42', 'nano poznamka');
  assert.equal(editor.mode.type, 'editor');
  assert.match(editor.course.advice, /^Editor zavři přes Ctrl\+X\. .*`chmod 700 ~\/\.ssh`/);
  const loose = type(await atStep('klic-na-server', 'klicem'), 'chmod 644 .ssh/id_ed25519', 'ssh deploy@203.0.113.11');
  assert.match(loose.course.advice, /^Dotaz zruš přes Ctrl\+C\. .*`chmod 600 ~\/\.ssh\/id_ed25519`/);
  // Cizí klíč, který tu ležel už před úkolem, kurz za nový nevydává.
  const older = await atStep('vlastni-klice', 'odvod');
  type(older, 'ssh-keygen -t ed25519 -N x -f stary');
  while (now(older) === 'odvod') type(older, commandOf('vlastni-klice', 'odvod'), 'modra-ponozka');
  assert.equal(now(older), 'sam');
  assert.doesNotMatch(type(older, 'ls').course.advice ?? '', /Nový klíč/);
});

test('rada pomůže i tomu, kdo ji plní doslova a po jednom příkazu', async () => {
  const gen = commandOf('vlastni-klice', 'vyrob');
  // Cesta z rady se opíše do dotazu, kde se vlnovka nerozbalí.
  for (const [step, file] of [['vyrob', 'id_ed25519'], ['sam', 'id_github']]) for (const folder of ['/home/dev/.ssh', '/home/dev', '/tmp', '.ssh', '/']) {
    const S = type(await atStep('vlastni-klice', step), gen, folder);
    while (S.mode) type(S, /Overwrite/.test(S.mode.prompt) ? 'y' : 'modra-ponozka');
    const path = /jako cestu napiš `([^`]+)`/.exec(S.course.advice)?.[1];
    assert.ok(path, `${folder}: ${S.course.advice}`);
    type(S, gen, path, 'modra-ponozka', 'modra-ponozka');
    assert.ok(['', '.pub'].every((end) => S.hosts.notebook.fs[`/home/dev/.ssh/${file}${end}`]?.t === 'f'), `${step} ${folder}`);
  }
  // Po každém příkazu rady hráč hned zkusí krok znovu. O svoje soubory nesmí přijít ani tak.
  for (const [lesson, step, key] of [['vlastni-klice', 'vyrob', 'id_ed25519'], ['vic-klicu', 'druhy', 'id_github']]) {
    const S = type(await atStep(lesson, step), `echo MOJE > .ssh/${key}`, `echo MOJE2 > .ssh/${key}.pub`);
    const command = commandOf(lesson, step);
    for (let guard = 0; guard < 6 && now(S) === step; guard += 1) {
      type(S, command);
      while (S.mode) type(S, /Enter file/.test(S.mode.prompt) ? '' : /Overwrite/.test(S.mode.prompt) ? 'n' : 'zelena-rukavice');
      const [first] = orders(S);
      if (now(S) === step && first) type(S, first);
    }
    assert.notEqual(now(S), step);
    const kept = Object.values(S.hosts.notebook.fs).map(({ c }) => c);
    assert.ok(kept.includes('MOJE\n') && kept.includes('MOJE2\n'), `${lesson}: hráč přišel o svůj soubor`);
  }
  // Klíč odnesený do domovské složky se vrátí i ze závěrečného úkolu.
  const task = type(await atStep('vic-klicu', 'dukaz'), 'mv .ssh/id_ed25519 .');
  while (now(task) === 'dukaz') type(task, commandOf('vic-klicu', 'dukaz'), ...(task.mode ? ['zelena-rukavice'] : []));
  if (task.mode) course.interrupt(task);
  assert.equal(now(task), 'sam');
  assert.deepEqual(orders(type(task, 'ls')), ['mv ~/id_ed25519 ~/.ssh/id_ed25519']);
});

test('ztracený klíč kurz nezamění za jiný, který si hráč vyrobil', async () => {
  const third = 'ssh-keygen -q -t ed25519 -N x -f ~/.ssh/id_vps02';
  // V úkolu je nový klíč ten třetí, ne ztracený id_github.
  for (const [mess, expected] of [
    [['mv .ssh/id_github .ssh/github', 'mv .ssh/id_github.pub .ssh/github.pub'], ['mv ~/.ssh/github ~/.ssh/id_github']],
    [['rm .ssh/id_github .ssh/id_github.pub'], null],
  ]) {
    const S = type(await atStep('vic-klicu', 'sam'), third, ...mess, 'ssh -T git@github.com');
    if (S.mode) course.interrupt(S);
    if (expected) assert.deepEqual(orders(S), expected);
    else assert.match(S.course.advice, /už není .*„Začít úkol znovu“/);
    assert.doesNotMatch(S.course.advice, /id_vps02/);
  }
  // Původní klíč se pozná podle toho, jaký byl na začátku úkolu.
  const first = type(await atStep('vlastni-klice', 'sam'), 'ssh-keygen -q -t ed25519 -N x -f .ssh/id_github', 'mv .ssh/id_ed25519 .ssh/muj', 'mv .ssh/id_ed25519.pub .ssh/muj.pub', 'ssh-keygen -lf /home/dev/.ssh/id_ed25519');
  assert.deepEqual(orders(first), ['mv ~/.ssh/muj ~/.ssh/id_ed25519']);
  // V krocích po přidání na GitHub rozhoduje, který klíč GitHub zná.
  for (const step of ['volba-i', 'dukaz', 'spravny']) {
    const home = step === 'spravny' ? ['exit'] : []; // krok začíná na serveru
    const command = commandOf('vic-klicu', step).split('\n').at(-1);
    const lost = type(await atStep('vic-klicu', step), ...home, third, 'rm .ssh/id_github .ssh/id_github.pub', command);
    if (lost.mode) course.interrupt(lost);
    assert.match(lost.course.advice, /už není .*„Od začátku“/, step);
    const moved = type(await atStep('vic-klicu', step), ...home, third, 'mv .ssh/id_github muj', 'rm .ssh/id_github.pub', command);
    if (moved.mode) course.interrupt(moved);
    assert.deepEqual(orders(moved), ['mv ~/muj ~/.ssh/id_github'], step);
  }
});

test('vyzkoušení rady hru nezmění a pozná příkaz, který by něco zničil nebo neprošel', async () => {
  const S = await atStep('vic-klicu', 'zkratka');
  type(S, 'echo MOJE > moje', 'echo JINE > jine');
  const before = JSON.stringify(S);
  assert.equal(harmless(S, ['mv ~/moje ~/dal', 'chmod 700 ~/.ssh', 'ssh-keygen -y -f ~/.ssh/id_ed25519 > ~/nova.pub']), true);
  for (const bad of ['mv ~/moje ~/jine', 'rm ~/moje', 'echo x > ~/moje', 'mv ~/neni ~/dal', 'mv ~/moje ~/neni/dal', "mv ~/moje ~/'a`b'"]) assert.equal(harmless(S, [bad]), false, bad);
  assert.equal(JSON.stringify(S), before);
});

test('poškozený tunel, záloha úkolu ani svět pod dotazem hru neshodí', async () => {
  const tunnel = type(course.startLesson('kopie-a-tunely', { seed: 7 }), 'okno 2', 'ssh -N -L 8080:localhost:3000 vps-01', 'okno 1');
  const held = type(course.startLesson('kopie-a-tunely', { seed: 7 }), 'ssh -N -L 8080:localhost:3000 vps-01');
  assert.equal(held.mode.type, 'hold');
  const task = await atStep('zabezpeceni', 'sam');
  const asked = type(await atStep('agent', 'pridej'), 'ssh-add .ssh/id_ed25519');
  assert.equal(asked.mode.type, 'ask');
  const cases = [
    [tunnel, (S) => { delete S.course.windows[1].mode.forwards; }], [tunnel, (S) => { S.course.windows[1].mode.host = 'nikde'; }], [tunnel, (S) => { S.course.windows[1].mode.forwards = [null]; }],
    [tunnel, (S) => { S.course.windows[1].shell[0].forwards = [{ port: 8080, to: 'localhost', toPort: 3000 }]; }], [held, (S) => { delete S.mode.type; }], [held, (S) => { S.mode = {}; }],
    [task, (S) => { S.hosts['vps-02'].role = 'git'; }], [task, (S) => { S.hosts['vps-09'] = structuredClone(S.hosts['vps-01']); }],
    [task, (S) => { delete S.course.backup.shell[0].cwd; }], [task, (S) => { S.course.backup = {}; }], [task, (S) => { S.course.backup.course.step = 99; }], [task, (S) => { S.course.backup.hosts['vps-02'].sshd = null; }],
    [asked, (S) => { delete S.mode.before.shell; }], [asked, (S) => { S.mode.answers = 7; }], [asked, (S) => { S.hosts.notebook.fs['/home/dev/.ssh/id_ed25519'].c = 7; }],
  ];
  for (const [index, [S, harm]] of cases.entries()) {
    const fine = course.restore(course.serialize(S), 2);
    assert.equal(fine.course.step, S.course.step, 'nepoškozený se načte');
    const data = JSON.parse(course.serialize(S));
    data.course.results = { agent: { helped: false } };
    harm(data);
    const back = course.restore(JSON.stringify(data), 2);
    assert.deepEqual([back.course.lesson, back.course.step, back.course.backup, back.mode, back.course.results], [S.course.lesson, 0, null, null, { agent: { helped: false } }], `poškození ${index} se pozná`);
    type(back, 'curl localhost:8080', 'okno 2', 'ls');
  }
});

test('kdo se hlásí jako někdo jiný, dozví se to hned, i když krok zrovna splnil', async () => {
  const S = type(await atStep('prvni-prihlaseni', 'zavolej'), 'ssh 203.0.113.11');
  assert.equal(now(S), 'zavolej');
  assert.match(S.course.advice, /Hlásíš se jako `dev`.*Zruš to přes Ctrl\+C a napiš `deploy@203\.0\.113\.11`/);
  type(S, 'yes');
  assert.equal(S.mode.prompt, "dev@203.0.113.11's password: ");
  assert.match(S.course.advice, /Hlásíš se jako `dev`/);
  assert.match(course.view(S).steps.find(({ id }) => id === 'otisk').result, /^Krok platí, jen jsi na to šel jinak/, 'na heslo účtu deploy se nikdo neptal');
  course.interrupt(S);
  assert.equal(now(type(S, 'ssh deploy@203.0.113.11', 'vlak-mlha-42')), 'zdroj');
  assert.equal(S.course.advice, null);
});

test('klíč poznává úkol podle něj samotného, ne podle jména souboru', async () => {
  const S = await atStep('agent', 'sam');
  type(S, 'ssh-add .ssh/id_github', 'zelena-rukavice', 'ssh-add -t 1h .ssh/id_ed25519', 'modra-ponozka', 'ssh vps-02 uptime', 'mv .ssh/id_github .ssh/zaloha');
  assert.deepEqual(done(S), [true, false, true]);
  assert.match(S.course.advice, /klíč od GitHubu/);
  type(S, 'mv .ssh/id_ed25519 .ssh/muj');
  assert.deepEqual(done(S), [true, false, true]);
  assert.equal(now(type(S, 'ssh-add -d .ssh/zaloha')), 'hotovo');

  const { box, met } = await atTask('vic-klicu');
  type(box.S, 'mv .ssh/id_github .ssh/hub', 'mv .ssh/id_github.pub .ssh/hub.pub');
  assert.equal(met()[2], true, 'přejmenovaný klíč otevírá pořád totéž');
  type(box.S, 'ssh-copy-id -i .ssh/hub.pub deploy@203.0.113.12', 'pes-okno-17');
  assert.deepEqual(met().slice(0, 3), [false, false, false], 'přejmenovaný klíč není třetí klíč');
});

test('klíč, který ssh odmítne použít, neotevírá nic, ani když ho server zná', async () => {
  const { box: { S } } = await atTask('vic-klicu');
  type(S, 'ssh-keygen -N x -f .ssh/dva', 'ssh-copy-id -i .ssh/dva.pub deploy@203.0.113.12', 'pes-okno-17', 'chmod 644 .ssh/id_ed25519');
  assert.deepEqual(done(S), [true, true, false, false]);
  assert.match(S.course.advice, /chmod 600 ~\/\.ssh\/id_ed25519/);
  assert.deepEqual(done(type(S, 'chmod 600 .ssh/id_ed25519')), [true, true, true, false]);
  assert.deepEqual(done(type(S, 'chmod 640 .ssh/id_github')), [true, true, false, false]);
  assert.match(S.course.advice, /chmod 600 ~\/\.ssh\/id_github/);
  type(S, 'chmod 600 .ssh/id_github', 'echo "PubkeyAuthentication no" >> .ssh/config');
  assert.deepEqual(done(S), [true, true, false, false]);
  assert.match(S.course.advice, /ssh -i ~\/\.ssh\/id_github git@github\.com/, 'volba platí jen pro poslední Host');
});

test('přihlášení druhým ze dvou platných klíčů platí stejně jako prvním', async () => {
  const { box: { S } } = await atTask('vic-klicu');
  for (const name of ['a', 'b']) type(S, `ssh-keygen -N x -f .ssh/${name}`, `ssh-copy-id -i .ssh/${name}.pub deploy@203.0.113.12`, 'pes-okno-17');
  type(S, 'nano .ssh/config', [`${S.hosts.notebook.fs['/home/dev/.ssh/config'].c}\nHost vps-02\n  HostName 203.0.113.12\n  User deploy\n  IdentityFile ~/.ssh/a\n  IdentityFile ~/.ssh/b\n`]);
  assert.equal(now(type(S, 'ssh vps-02', '')), 'sam');
  assert.match(S.mode.prompt, /\.ssh\/b'/);
  assert.equal(now(type(S, 'x')), 'hotovo');
});

test('klíč bez správné veřejné poloviny není pár', async () => {
  const { box: { S } } = await atTask('vlastni-klice');
  type(S, 'echo MOJE > .ssh/id_github.pub', 'chmod 400 .ssh/id_github.pub', 'ssh-keygen -C dev@github -N x -f .ssh/id_github', 'ssh-keygen -lf .ssh/id_github');
  assert.deepEqual(done(S), [false, true, true, true]);
  // Kdo radu udělá doslova, má hotovo.
  assert.deepEqual(orders(S), ['mv ~/.ssh/id_github.pub ~/.ssh/id_github.pub_stary', 'ssh-keygen -y -f ~/.ssh/id_github > ~/.ssh/id_github.pub']);
  assert.equal(now(type(S, ...orders(S), 'x')), 'hotovo');
});

test('nástroje nepřepíšou nic, kam by se skutečné nedostaly', async () => {
  const known = (S) => S.hosts.notebook.fs['/home/dev/.ssh/known_hosts'].c;
  const dir = await atStep('zmeneny-klic', 'zapomen');
  const old = known(dir);
  type(dir, 'mkdir .ssh/known_hosts.old', 'echo MOJE > .ssh/known_hosts.old/data', 'ssh-keygen -R 203.0.113.11');
  const { fs } = dir.hosts.notebook;
  assert.deepEqual([dir.shell[0].last, fs['/home/dev/.ssh/known_hosts.old'].t, fs['/home/dev/.ssh/known_hosts.old/data'].c, known(dir)], [255, 'd', 'MOJE\n', old]);
  assert.match(termText(dir), /unlink \/home\/dev\/\.ssh\/known_hosts\.old: Is a directory/);
  assert.match(dir.course.advice, /known_hosts\.old` je složka/);
  assert.equal(now(type(dir, 'rm -r .ssh/known_hosts.old', 'chmod 400 .ssh/known_hosts', 'ssh-keygen -R 203.0.113.11')), 'novy', 'soubor jen ke čtení se vymění, rozhodují práva složky');

  const shut = type(await atStep('zmeneny-klic', 'zapomen'), 'chmod 500 .ssh', 'ssh-keygen -R 203.0.113.11');
  assert.equal(known(shut), old);
  assert.match(shut.course.advice, /chmod 700 ~\/\.ssh/);

  const lock = type(await atStep('klic-na-server', 'sam'), 'exit', 'chmod 400 .ssh/id_ed25519');
  const key = lock.hosts.notebook.fs['/home/dev/.ssh/id_ed25519'].c;
  type(lock, 'ssh-keygen -p -N nove -f .ssh/id_ed25519', 'modra-ponozka');
  assert.match(termText(lock), /Saving key ".*id_ed25519" failed: Permission denied/);
  assert.equal(lock.hosts.notebook.fs['/home/dev/.ssh/id_ed25519'].c, key);

  const home = await atStep('klic-na-server', 'nahraj');
  home.hosts['vps-01'].fs['/home/deploy'].o = 'root';
  type(home, 'ssh-copy-id -i .ssh/id_ed25519.pub deploy@203.0.113.11', 'vlak-mlha-42');
  assert.equal(home.hosts['vps-01'].fs['/home/deploy/.ssh'], undefined);
  assert.equal(now(home), 'nahraj');
});

test('kdo si z nastavení serveru nechá jen jména voleb, dozví se, že chybí hodnoty', async () => {
  const S = type(await atStep('zabezpeceni', 'stav'), 'sudo sshd -T | grep -oE "passwordauthentication|permitrootlogin"');
  assert.equal(now(S), 'stav');
  assert.match(S.course.advice, /`passwordauthentication` vidíš jen jméno, hodnotu ti filtr zahodil/);
  assert.match(type(S, 'sudo sshd -T | grep passwordauth').course.advice, /`permitrootlogin` vidíš jen jméno/);
  assert.equal(now(type(S, 'sudo sshd -T | grep permitroot')), 'soubory');
});

test('klíč k serverům smí znát i GitHub, v agentovi vadí jen ten druhý', async () => {
  const S = type(await atStep('agent', 'sam'), 'gh ssh-key add .ssh/id_ed25519.pub', 'ssh-add -t 1h .ssh/id_ed25519', 'modra-ponozka');
  assert.deepEqual(done(S), [true, true, false]);
  assert.equal(now(type(S, 'ssh vps-02 uptime')), 'hotovo');
});

test('kdo si z výpisu nechá jen slovo, o které jde, viděl ho taky', async () => {
  const { box: { S } } = await atTask('vlastni-klice');
  type(S, 'ssh-keygen -N b -f .ssh/id_github -C dev@github', 'ssh-keygen -lf .ssh/id_github.pub | grep -o "SHA256:....."', 'ssh-keygen -lf .ssh/id_github.pub | grep -o "^256"', 'ssh-keygen -lf .ssh/id_ed25519.pub | grep -o "SHA256:[^ ]*"');
  assert.deepEqual(done(S), [true, true, false, true]);
  assert.equal(now(type(S, 'ssh-keygen -lf .ssh/id_github.pub | grep -o "SHA256:[^ ]*"')), 'hotovo');
  // Práva a jméno musí být ze stejného řádku.
  const mode = type(await atStep('vlastni-klice', 'prava'), 'ls ~/.ssh; ls -l ~/.ssh | grep known', 'ls -l ~/.ssh | grep -o "^[-drwx]*"');
  assert.match(termText(mode), /\$ ls -l ~\/\.ssh \| grep -o .*\n-rw-------\n-rw-r--r--\n-rw-r--r--\n$/);
  assert.equal(now(mode), 'prava');
});

test('ssh-keygen nepřepíše veřejný soubor, do kterého se nesmí psát, a kurz řekne, co s tím', async () => {
  const S = type(await atStep('vlastni-klice', 'vyrob'), 'echo MOJE > .ssh/id_ed25519.pub', 'chmod 400 .ssh/id_ed25519.pub', 'ssh-keygen -t ed25519', '', 'x', 'x');
  const file = S.hosts.notebook.fs['/home/dev/.ssh/id_ed25519.pub'];
  assert.deepEqual([file.c, file.m.toString(8)], ['MOJE\n', '400']);
  assert.match(termText(S), /identification has been saved in .*\nUnable to save public key to \/home\/dev\/\.ssh\/id_ed25519\.pub: Permission denied\n$/);
  assert.equal(now(S), 'vyrob');
  assert.deepEqual(orders(S), ['mv ~/.ssh/id_ed25519.pub ~/.ssh/id_ed25519.pub_stary', 'ssh-keygen -y -f ~/.ssh/id_ed25519 > ~/.ssh/id_ed25519.pub']);
  assert.equal(now(type(S, ...orders(S), 'x')), 'prava');
  assert.equal(S.hosts.notebook.fs['/home/dev/.ssh/id_ed25519.pub_stary'].c, 'MOJE\n');
  // Do known_hosts, kam se nesmí psát, ssh server nezapíše a kurz řekne, jak to spravit.
  const known = type(await atStep('prvni-prihlaseni', 'zavolej'), 'touch .ssh/known_hosts', 'mkdir -p .ssh', 'touch .ssh/known_hosts', 'chmod 400 .ssh/known_hosts', 'ssh deploy@203.0.113.11', 'yes');
  assert.match(termText(known), /Failed to add the host to the list of known hosts \(\/home\/dev\/\.ssh\/known_hosts\)\./);
  assert.equal(now(known), 'otisk');
  assert.match(known.course.advice, /nemůže zapsat.*Vrať je: `chmod 600 ~\/\.ssh\/known_hosts`/);
  course.interrupt(known);
  assert.equal(now(type(known, 'chmod 600 .ssh/known_hosts', 'ssh deploy@203.0.113.11', 'yes', 'vlak-mlha-42')), 'zdroj');
  const github = type(await atStep('vic-klicu', 'odmitnuti'), 'chmod 000 .ssh', 'ssh -T git@github.com', 'yes', 'chmod 700 .ssh', 'ssh -i .ssh/id_github -T git@github.com');
  assert.equal(now(github), 'volba-i');
  assert.match(github.course.advice, /github\.com v known_hosts není.*SHA256:\+DiY3/, 'otisk z minulého kroku už není na očích');
  const taken = type(await atStep('prvni-prihlaseni', 'podruhe'), 'rm .ssh/known_hosts', 'sudo chown root .ssh', 'ssh deploy@203.0.113.11');
  assert.match(taken.course.advice, /sudo chown dev ~\/\.ssh`/);
  course.interrupt(taken);
  assert.match(taken.course.advice, /sudo chown dev ~\/\.ssh`/, 'co napsat po Ctrl+C, musí být vidět i po něm');
  // Zavřenou složku ssh nepřečte, takže se ptá znovu. Smazanou si založí samo a není co radit.
  assert.match(type(await atStep('prvni-prihlaseni', 'podruhe'), 'chmod 000 .ssh', 'ssh deploy@203.0.113.11').course.advice, /chmod 700 ~\/\.ssh`/);
  const shut = type(await atStep('vic-klicu', 'zkratka'), 'chmod 000 .ssh', 'ssh vps-02');
  assert.match(shut.course.advice, /nedostaneš ty ani `ssh`.*chmod 700 ~\/\.ssh`/);
  assert.match(type(shut, 'nano .ssh/config').course.advice, /chmod 700 ~\/\.ssh`/);
  assert.match(type(shut, 'chmod 700 .ssh', 'ssh vps-O1').course.advice, /nikdo nezná/, 'překlep zůstane překlepem');
  const gone = type(await atStep('prvni-prihlaseni', 'podruhe'), 'rm -rf .ssh', 'ssh deploy@203.0.113.11');
  assert.equal(gone.mode.kind, 'host');
  assert.doesNotMatch(gone.course.advice ?? '', /nemůže zapsat/);
});
