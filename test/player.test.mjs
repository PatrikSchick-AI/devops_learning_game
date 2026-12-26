// Co všechno může hráč napsat jinak než vzorové řešení. Každý test je jedna chyba, která se už jednou stala.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as game from '../src/engine/game.js';
import * as world from '../src/engine/world.js';
import { act, finish, output, reach, solve, startOf } from './helpers.mjs';

const step = (S) => game.currentStep(S)?.id;
const editOf = (S) => game.currentStep(S).solution(S).find((action) => action.edit);
const run = (S, ...lines) => lines.map((line) => output(S, line)).join('');
const last = (S) => S.shell[0].last;

// ---------------------------------------------------------------- ovládání z terminálu

test('misi spustí start, další otevře dalsi, noc pustí spat', () => {
  const S = game.newGame(1);
  assert.match(output(S, 'dalsi'), /start/);
  assert.match(output(S, 'spat'), /až po první misi/);
  game.run(S, 'start');
  assert.equal(S.stage, 'run');
  assert.match(output(S, 'start'), /už běží/);
  assert.match(output(S, 'dalsi'), /Nejdřív dodělej/);
  assert.match(output(S, 'vyber 1'), /není z čeho/);
  finish(S, 'm1');
  assert.equal(S.mode.type, 'app', 'hra drží terminál a příkazy hry přesto fungují');
  assert.equal(output(S, 'pwd'), '', 'příkaz pro shell by teď nikdo nepřečetl');
  assert.equal(game.run(S, 'spat')[0].type, 'night');
  game.run(S, 'dalsi');
  assert.deepEqual([S.mission, S.stage], ['m2', 'intro']);
});

test('mise 03: možnosti ukáže a koupí příkaz vyber', () => {
  const shop = reach(startOf('m3'), 'choose');
  assert.match(output(shop, 'vyber'), /4 {2}.*\$/);
  assert.match(output(shop, 'vyber 9'), /tu není/);
  const { money } = shop;
  shop.money = 0;
  assert.match(output(shop, 'vyber 4'), /nemáš/);
  assert.equal(step(shop), 'choose');
  shop.money = money;
  output(shop, 'vyber 4');
  assert.equal(step(shop), 'second');
  assert.equal(shop.money, money - 30);
});

test('dalsi, spat ani vyber nejdou schovat do řetězu příkazů, který selhal', () => {
  const after = startOf('m2');
  finish(after, 'm2');
  const cases = [
    ['start', () => game.newGame(1), (S) => S.stage],
    ['dalsi', () => structuredClone(after), (S) => S.mission],
    ['spat', () => structuredClone(after), (S) => S.nights.length],
    ['vyber 4', () => reach(startOf('m3'), 'choose'), (S) => S.money],
  ];
  for (const [command, begin, seen] of cases) {
    const S = begin();
    const before = seen(S);
    run(S, `false && ${command}`, `echo ${command}`);
    assert.equal(seen(S), before, command);
    output(S, command);
    assert.notEqual(seen(S), before, `samotné ${command} musí fungovat`);
  }
});

// ---------------------------------------------------------------- co krok uzná a co ne

test('mise 01: odmítnuté SSH není přihlášení', () => {
  const S = startOf('m1');
  output(S, 'for i in 1; do ssh -o StrictHostKeyChecking=accept-new vps-01; done');
  assert.equal(last(S), 255);
  assert.equal(step(S), 'login');
  output(S, 'ssh vps-01 uptime');
  assert.equal(step(S), 'login', 'jeden příkaz přes SSH ještě neznamená být přihlášený');
});

test('mise 02: neexistující operace systemctl nic nezjistila', () => {
  const S = startOf('m2');
  output(S, 'ssh vps-01 systemctl blbost');
  assert.equal(step(S), 'look');
  output(S, 'ssh vps-01 "ps aux"');
  assert.equal(step(S), 'why');
});

test('mise 02: příčinu pádu ukáže jen skutečný log, ne vypsané slovo', () => {
  const S = reach(startOf('m2'), 'why');
  output(S, 'echo FATAL; echo "java.lang.OutOfMemoryError"');
  assert.equal(step(S), 'why');
  assert.equal(S.skills['logs-and-metrics'], undefined);
  output(S, 'tail -n 3 ~/apps/server/logs/server.log');
  assert.equal(step(S), 'service');
});

test('mise 03: na nesmyslné adrese hra nenaslouchá', () => {
  const S = reach(startOf('m3'), 'second');
  run(S, 'exit', 'ssh -o StrictHostKeyChecking=accept-new vps-02');
  output(S, 'echo bind=nesmysl > apps/server/config.ini; sudo systemctl restart krypta');
  assert.equal(step(S), 'second');
  output(S, 'echo bind=0.0.0.0 > apps/server/config.ini; sudo systemctl restart krypta');
  assert.equal(step(S), 'balancer');
});

test('mise 03: zónu jde změnit jakkoliv, třeba přesměrováním', () => {
  const S = reach(startOf('m3'), 'dns');
  output(S, 'exit');
  const said = output(S, 'echo "play IN A 203.0.113.5" > dns/krypta.example.zone');
  assert.match(said, /zóna .* je zveřejněná/, 'hra řekne, že změna vyšla ven');
  assert.equal(output(S, 'dig +short @ns1.krypta.example play.krypta.example').trim(), '203.0.113.5');
  output(S, 'sleep 300');
  assert.equal(S.steps['m3.dns'], true);
});

test('mise 04: vydat se dá jen verze 1.1 i se seznamem změn', () => {
  const S = startOf('m4');
  run(S, 'cd krypta-server', 'echo 1.0.1 > VERSION', 'git add VERSION', 'git commit -m x', 'git push');
  assert.equal(step(S), 'release');
  assert.match(game.currentStep(S).nudge(S), /1\.0\.1/);
  run(S, 'echo 1.1 > VERSION', 'git add VERSION', 'git commit -m x', 'git push');
  assert.equal(step(S), 'release');
  assert.match(game.currentStep(S).nudge(S), /CHANGELOG/);
  solve(S);
  assert.equal(step(S), 'manual');
});

test('mise 04: nasazovací skript platí, ať ho hráč pustí jakkoliv, a prázdný neplatí', () => {
  for (const start of ['bash $HOME/deploy.sh', 'chmod +x deploy.sh && ./deploy.sh', 'cd / && sh ~/deploy.sh', 'F=~/deploy.sh; bash "$F"']) {
    const S = reach(startOf('m4'), 'script');
    output(S, 'cd');
    act(S, editOf(S));
    output(S, start);
    assert.equal(step(S), 'inventory', start);
  }
  const S = reach(startOf('m4'), 'script');
  output(S, 'cd');
  act(S, editOf(S));
  run(S, 'mv deploy.sh pravy.sh', 'echo "echo hotovo" > nic.sh', 'bash nic.sh');
  assert.equal(step(S), 'script');
  output(S, 'for h in 04 05 06 07 08 09 10; do ssh -o StrictHostKeyChecking=accept-new vps-$h "cd apps/server && git pull && sudo systemctl restart krypta"; done');
  output(S, 'bash nic.sh');
  assert.equal(step(S), 'script', 'servery jsou nové, ale nic.sh to neumí');
  output(S, 'bash pravy.sh');
  assert.equal(step(S), 'inventory');
});

test('mise 04: load balancer nenahradí chybějící herní server', () => {
  const S = reach(startOf('m4'), 'inventory');
  output(S, 'echo vps-[01:09] > i; echo lb-01 >> i; ansible all -i i -m ping');
  assert.equal(step(S), 'inventory');
  assert.match(game.currentStep(S).nudge(S), /vps-10/);
  output(S, 'echo vps-10 >> i; ansible all -i i -m ping');
  assert.equal(step(S), 'playbook');
});

test('mise 04: druhý běh musí být ten samý playbook, prázdný nestačí', () => {
  const S = reach(startOf('m4'), 'again');
  output(S, 'echo "- hosts: all" > nic.yml; ansible-playbook -i inventory.ini nic.yml');
  output(S, 'ansible-playbook -i inventory.ini nic.yml');
  assert.equal(step(S), 'again');
  assert.equal(S.skills.automation, undefined);
  solve(S);
  assert.equal(S.stage, 'done');
  assert.match(S.facts.nightly.cmd.at(-1), /site\.yml/);
  assert.equal(game.goToSleep(S).report.events.find(({ by }) => by === 'Ansible')?.ok, true);
});

test('mise 04: playbook, který servery jen teď spravil, ale příště je nespraví, neplatí', () => {
  const S = reach(startOf('m4'), 'playbook');
  // Jednorázová oprava z terminálu a k ní playbook, který jen zkontroluje verzi 1.2.
  const [, unit] = Object.entries(S.hosts['vps-01'].fs).find(([path]) => path === '/etc/systemd/system/krypta.service');
  assert.ok(unit);
  run(S, 'cd ~/ansible', 'scp vps-01:/etc/systemd/system/krypta.service .');
  output(S, 'ansible all -i inventory.ini -b -m copy -a "src=krypta.service dest=/etc/systemd/system/krypta.service"');
  output(S, 'ansible all -i inventory.ini -a "git -C /home/deploy/apps/server pull"');
  output(S, 'ansible all -i inventory.ini -b -m systemd -a "name=krypta state=restarted enabled=true daemon_reload=true"');
  output(S, 'echo "- {hosts: all, tasks: [{ansible.builtin.ping: }]}" > ping.yml; ansible-playbook -i inventory.ini ping.yml');
  assert.equal(step(S), 'playbook');
  assert.match(game.currentStep(S).nudge(S), /neudrží/);
  solve(S);
  assert.equal(step(S), 'again');
});

test('boss: log na zdravém serveru nic neříká o vps-03', () => {
  const S = startOf('boss');
  output(S, 'ssh vps-01 ls -lh apps/server/logs');
  assert.equal(step(S), 'find');
  output(S, 'ssh vps-03 df -h');
  assert.equal(step(S), 'eater');
  output(S, 'ssh vps-03 ls -lh apps/server/logs');
  assert.equal(step(S), 'free');
});

test('boss: slovo HUP v postrotate log neuvolní, skutečný restart ano', () => {
  const rule = (script) => `echo -e "/home/deploy/apps/server/logs/*.log {\\ndaily\\nrotate 7\\ncompress\\npostrotate\\n${script}\\nendscript\\n}" | sudo tee /etc/logrotate.d/hra`;
  const S = reach(startOf('boss'), 'rotate');
  output(S, rule('echo HUP'));
  assert.equal(step(S), 'rotate');
  assert.match(game.currentStep(S).nudge(S), /postrotate/);
  output(S, rule('systemctl restart krypta'));
  assert.equal(step(S), 'fleet');
});

test('boss: hvězda Funguje čeká, až nikdo nestojí ve frontě', () => {
  const S = reach(startOf('boss'), 'free');
  run(S, 'exit', 'ansible all -i inventory.ini -b -m systemd -a "name=krypta state=stopped"', 'ssh vps-03 truncate -s 0 apps/server/logs/server.log', 'ssh vps-03 sudo systemctl start krypta');
  assert.ok(world.traffic(S).queue > 0);
  assert.equal(S.stars.boss.got[0], false);
  output(S, 'ansible all -i inventory.ini -b -m systemd -a "name=krypta state=started"');
  assert.equal(S.stars.boss.got[0], true);
});

test('uložený soubor splní krok i po obnovení stránky', () => {
  const S = reach(startOf('boss'), 'rotate');
  const action = editOf(S);
  game.run(S, action.cmd);
  assert.equal(game.saveFile(S, action.text), null);
  const back = game.restore(game.serialize(S));
  assert.equal(back.mode, null);
  assert.equal(step(back), 'fleet');
});

// ---------------------------------------------------------------- vzorové řešení z jiného platného stavu

test('řešení playbooku funguje i bez složky ~/ansible', () => {
  const S = reach(startOf('m4'), 'inventory');
  output(S, 'echo vps-[01:10] > ~/hosts; ansible all -i ~/hosts -m ping');
  assert.equal(step(S), 'playbook');
  solve(S);
  assert.equal(step(S), 'again');
  finish(S, 'boss');
});

test('řešení bosse najde pravidlo logrotate pod jiným jménem i nečitelné pro ostatní', () => {
  for (const mode of ['644', '600']) {
    const S = reach(startOf('boss'), 'rotate');
    const action = editOf(S);
    act(S, { ...action, cmd: action.cmd.replace('krypta', 'hra') });
    assert.equal(step(S), 'fleet');
    output(S, `sudo chmod ${mode} /etc/logrotate.d/hra`);
    solve(S);
    assert.equal(S.stage, 'done', mode);
  }
});

test('řešení dovede hráče dál i z odbočky, kterou si sám udělal', () => {
  const unit = '/etc/systemd/system/krypta.service';
  const detours = [
    ['m1', 'start', 'cd /tmp; sudo chown -R root ~/server'],
    ['m2', 'verify', 'sudo systemctl stop krypta'],
    ['m3', 'load', 'ssh vps-01 sudo systemctl disable --now krypta'],
    ['m3', 'balancer', 'exit; ssh lb-01 "echo chyba | sudo tee /etc/nginx/conf.d/a.conf"; ssh lb-01 sudo systemctl restart nginx'],
    ['m3', 'balancer', `exit; ssh vps-01 sudo systemctl stop krypta; ssh vps-01 sudo rm ${unit}`],
    ['m3', 'ttl', 'ssh lb-01 sudo rm /etc/nginx/conf.d/krypta.conf; ssh lb-01 sudo systemctl reload nginx'],
    ['m4', 'release', 'rm -rf ~/krypta-server'],
    ['m4', 'manual', 'ssh vps-01 sudo chown -R root apps/server; ssh vps-01 "echo 9 | sudo tee apps/server/VERSION"'],
    ['m4', 'inventory', 'sudo mkdir ~/ansible'],
    ['m4', 'playbook', 'ssh vps-08 "echo bind=127.0.0.1 > apps/server/config.ini"; ssh vps-08 sudo systemctl restart krypta'],
    ['m4', 'playbook', `ssh vps-01 sudo rm ${unit}; ssh vps-05 "echo x >> apps/server/start.sh"`],
    ['m4', 'again', 'rm -rf ~/ansible'],
    ['m4', 'again', 'ssh vps-08 "echo 9 > apps/server/VERSION"'],
    ['boss', 'find', 'ssh vps-03 "rm apps/server/logs/server.log && sudo systemctl stop krypta"'],
    ['boss', 'eater', 'ssh vps-03 rm -rf apps/server/logs'],
    ['boss', 'free', 'rm ~/apps/server/logs/server.log'],
    ['boss', 'free', 'echo bind=127.0.0.1 > ~/apps/server/config.ini; sudo systemctl restart krypta'],
    ['boss', 'fleet', 'exit; ssh vps-05 sudo systemctl stop krypta'],
    ['boss', 'fleet', 'echo vps-01 > ~/ansible/inventory.ini'],
    ['boss', 'fleet', 'mv ~/ansible ~/playbooky'],
    ['boss', 'fleet', 'echo x | sudo tee /etc/logrotate.d/krypta'],
  ];
  for (const [mission, id, line] of detours) {
    const S = reach(startOf(mission), id);
    if (S.mode?.type === 'app') game.interrupt(S);
    game.run(S, line);
    if (step(S) === id) solve(S);
    assert.notEqual(step(S), id, `${mission}.${id} po: ${line}`);
  }
});

// ---------------------------------------------------------------- soubory hráče

test('mise 04: hra nesmaže soubory na load balanceru, rozbitou konfiguraci jen odloží', () => {
  const S = reach(startOf('m3'), 'dns');
  output(S, 'echo poznamka | sudo tee /etc/nginx/conf.d/notes; echo chyba | sudo tee /etc/nginx/conf.d/x.conf');
  finish(S, 'm3');
  game.nextMission(S);
  game.startMission(S);
  const { fs } = S.hosts['lb-01'];
  assert.equal(fs['/etc/nginx/conf.d/notes'].c.trim(), 'poznamka');
  assert.equal(fs['/etc/nginx/conf.d/x.conf.zaloha'].c.trim(), 'chyba');
  assert.ok(S.discord.some(({ text }) => text.includes('x.conf.zaloha')));
  assert.equal(world.traffic(S).backends.length, 10);
});

test('mise 04: vlastní upstream se jen rozšíří a rozdělaná práce v ~/krypta-server zůstane', () => {
  const S = startOf('m3');
  output(S, `git clone https://git.example.com/krypta/server.git ~/krypta-server; echo moje > ~/krypta-server/napad.txt`);
  reach(S, 'balancer');
  for (const action of game.currentStep(S).solution(S)) act(S, action.edit ? { ...action, text: `# moje poznámka\n${action.text}` } : action);
  finish(S, 'm3');
  game.nextMission(S);
  game.startMission(S);
  const conf = S.hosts['lb-01'].fs['/etc/nginx/conf.d/krypta.conf'].c;
  assert.match(conf, /^# moje poznámka/);
  assert.equal(conf.match(/^\s*server 10\./gm).length, 10);
  assert.equal(S.hosts.notebook.fs['/home/dev/krypta-server.zaloha/napad.txt'].c.trim(), 'moje');
  finish(S, 'm4');
});

test('ansible --check nic nezmění ani u jednorázového příkazu', () => {
  const S = startOf('boss');
  output(S, 'ssh vps-01 "echo poznamka > muj.txt"');
  assert.match(output(S, 'ansible vps-01 -i inventory.ini -m file -a "path=muj.txt state=absent" --check'), /CHANGED/);
  assert.equal(output(S, 'ssh vps-01 cat muj.txt').trim(), 'poznamka');
  output(S, 'ansible vps-01 -i inventory.ini -m file -a "path=muj.txt state=absent"');
  assert.match(output(S, 'ssh vps-01 cat muj.txt'), /No such file/);
});

test('rmdir maže jen prázdné složky', () => {
  const S = startOf('m1');
  assert.match(output(S, 'echo důležité > notes; rmdir notes'), /Not a directory/);
  assert.equal(last(S), 1);
  assert.equal(output(S, 'cat notes').trim(), 'důležité');
  assert.match(output(S, 'mkdir d; touch d/x; rmdir d'), /not empty/);
  assert.equal(output(S, 'rm d/x; rmdir d; ls d 2>&1 | grep -c "No such"').trim(), '1');
});

test('git pull nepřepíše nesledovaný soubor', () => {
  const S = startOf('m4');
  output(S, 'ssh vps-01 "echo lokalni > apps/server/notes"');
  run(S, 'cd krypta-server', 'echo vzdaleny > notes', 'git add .', 'git commit -m x', 'git push');
  assert.match(output(S, 'ssh vps-01 git -C apps/server pull'), /untracked working tree files would be overwritten[\s\S]*notes/);
  assert.notEqual(last(S), 0);
  assert.equal(output(S, 'ssh vps-01 cat apps/server/notes').trim(), 'lokalni');
});

test('inventář má každý soubor zvlášť a vždycky v poslední podobě', () => {
  const S = startOf('m1');
  run(S, 'echo ahoj > a', 'echo 123456789012 > b', 'echo oprava > b', 'mkdir x y', 'echo prvni > x/s', 'echo druhy > y/s');
  const files = Object.fromEntries(world.inventory(S).map(({ path, content }) => [path.replace('/home/dev/', ''), content.trim()]));
  assert.deepEqual(files, { a: 'ahoj', b: 'oprava', 'x/s': 'prvni', 'y/s': 'druhy' });
});

// ---------------------------------------------------------------- práva

test('git clone nezapíše tam, kam uživatel nesmí', () => {
  const S = startOf('m2');
  output(S, 'ssh vps-01');
  assert.match(output(S, 'git clone https://git.example.com/krypta/server.git /etc/systemd/system'), /Permission denied|already exists and is not an empty/);
  assert.match(output(S, 'cat /etc/systemd/system/VERSION'), /No such file/);
  assert.match(output(S, 'git clone https://git.example.com/krypta/server.git /etc/hra'), /Permission denied/);
});

test('bash nespustí skript, který uživatel nesmí číst', () => {
  const home = startOf('m1');
  assert.match(output(home, 'echo echo pokus > n; chmod 600 n; sudo chown root n; bash n'), /Permission denied/);
  assert.equal(last(home), 126);
});

test('soubor v zamčené složce nejde přečíst, i kdyby byl sám čitelný', () => {
  const home = startOf('m1');
  assert.match(output(home, 'echo ABC > a; sudo cp a /root/file; cat /root/file'), /Permission denied/);
  assert.equal(output(home, 'sudo cat /root/file').trim(), 'ABC');
});

// ---------------------------------------------------------------- noc

test('ranní report popisuje ráno, ne večer', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  output(S, 'ansible all -i inventory.ini -b -m systemd -a "name=krypta state=stopped"');
  assert.equal(world.traffic(S).players, 0);
  const { report } = game.goToSleep(S);
  assert.equal(world.traffic(S).players, 4000);
  assert.equal(report.manual, 0, 'ráno není co spravovat');
  assert.ok(report.outages > 0, 'výpadek ale byl');
  assert.match(report.events[0].text, /napravil/);
  assert.ok(!report.events.some(({ text }) => text.includes('Ráno to pořád čekalo')));
});

test('logrotate dostane poděkování, jen když opravdu na serverech je', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  output(S, 'ansible all -i inventory.ini -b -m file -a "path=/etc/logrotate.d/krypta state=absent"');
  const event = game.goToSleep(S).report.events.find(({ title }) => /log/i.test(title));
  assert.equal(event.by, undefined);
  assert.match(event.text, /vps-01.*vps-10/);
});

// ---------------------------------------------------------------- nástroje mluví pravdu

test('git -C bere cesty ze složky, do které míří', () => {
  const S = startOf('m4');
  assert.equal(output(S, 'git -C krypta-server add VERSION'), '');
  assert.equal(last(S), 0);
  assert.match(output(S, 'git -C krypta-server status'), /Changes to be committed[\s\S]*VERSION/);
});

test('git diff --cached ukazuje to, co půjde do commitu', () => {
  const S = startOf('m4');
  const diff = output(S, 'cd krypta-server; git add VERSION; echo 1.2 > VERSION; git diff --cached');
  assert.match(diff, /^\+1\.1$/m);
  assert.doesNotMatch(diff, /1\.2/);
  assert.match(output(S, 'git diff VERSION'), /^\+1\.2$/m);
  run(S, 'git commit -m x', 'git push');
  assert.equal(S.remote.commits.at(-1).files.VERSION.trim(), '1.1');
});

test('$? drží výsledek SSH odmítnutého po potvrzení klíče', () => {
  const S = startOf('m1');
  output(S, 'ssh root@vps-01');
  game.answer(S, 'yes');
  assert.equal(output(S, 'echo $?').trim(), '255');
});

test('$? po syntaktické chybě je 2', () => {
  const S = startOf('m1');
  output(S, 'true');
  output(S, 'echo |');
  assert.equal(output(S, 'echo $?').trim(), '2');
});

test('obří rozsah čísel terminál nezahltí', () => {
  const S = startOf('m1');
  const began = Date.now();
  for (const line of ['echo {9007199254740992..9007199254740992}', 'echo {1..999999999999}', 'seq 9007199254740992 9007199254740993']) output(S, line);
  assert.ok(Date.now() - began < 1000);
});

test('řetěz !! nenafoukne historii ani uložený postup', () => {
  const S = startOf('m1');
  output(S, 'echo ok');
  for (let i = 0; i < 9; i += 1) output(S, '!! !! !! !!');
  assert.ok(Math.max(...S.history.map((line) => line.length)) <= 4096);
  assert.ok(game.serialize(S).length < 1.5e6);
});

test('špatný typ hodnoty v playbooku ohlásí Ansible, hra nespadne', () => {
  const S = reach(startOf('m4'), 'playbook');
  const play = (dest) => output(S, `cd ~/ansible; echo "- {hosts: vps-01, tasks: [{copy: {content: abc, dest: ${dest}}}]}" > t; ansible-playbook -i inventory.ini t`);
  // Číslo si Ansible převede na text, takže vznikne soubor „123“. Seznam převést nejde.
  assert.match(play('123'), /failed=0/);
  assert.equal(output(S, 'ssh vps-01 cat 123').trim(), 'abc');
  assert.match(play('[1]'), /fatal: \[vps-01\].*argument 'dest' is of type list/);
});

test('ExecStart=/usr/bin/env bez programu je chyba služby, hra nespadne', () => {
  const unit = reach(startOf('m2'), 'service');
  output(unit, 'echo -e "[Service]\\nExecStart=/usr/bin/env" | sudo tee /etc/systemd/system/test.service; sudo systemctl start test');
  assert.match(output(unit, 'systemctl status test'), /inactive|failed/);
});

// ---------------------------------------------------------------- uložený postup

test('postup uložený první verzí hry se převede a jde dohrát', () => {
  // Skutečné uložení z commitu 59e7b44: mise 04, playbook jednou prošel.
  const S = game.restore(gunzipSync(readFileSync(new URL('fixtures/save-v1.json.gz', import.meta.url))).toString());
  assert.deepEqual([S.mission, step(S), S.v], ['m4', 'again', world.SAVE_VERSION]);
  assert.ok(world.inventory(S).some(({ name }) => name === 'site.yml'), 'soubory hráče zůstaly v inventáři');
  finish(S, 'boss');
  assert.equal(S.stage, 'done');
});

test('pravidlo, které si v postrotate smaže archiv, hru ani uložený postup nerozbije', () => {
  const S = reach(startOf('boss'), 'rotate');
  output(S, 'mkdir ~/apps/server/logs/stare.log.1; touch ~/apps/server/logs/stare.log ~/apps/server/logs/stare.log.1/poznamka');
  game.run(S, 'sudo nano /etc/logrotate.d/krypta');
  const rule = editOf(S).text.replace('copytruncate', 'copytruncate\n    postrotate\n        rm /home/deploy/apps/server/logs/*.1\n    endscript');
  assert.equal(game.saveFile(S, rule), null);
  assert.equal(game.restore(game.serialize(S))?.mission, 'boss');
  game.closeEditor(S);
  assert.equal(step(S), 'fleet');
  output(S, 'sudo logrotate -f /etc/logrotate.d/krypta');
  assert.equal(output(S, 'ls ~/apps/server/logs/stare.log.1'), 'poznamka\n', 'složka hráče na místě archivu zůstane');
});

test('služba ani logrotate, které volají samy sebe, hru nezahltí', () => {
  const S = reach(startOf('boss'), 'rotate');
  run(S, 'echo "/home/deploy/apps/server/logs/*.log {" > x; printf "daily\\npostrotate\\nlogrotate -f /etc/logrotate.d/x\\nendscript\\n}\\n" >> x; sudo cp x /etc/logrotate.d/x');
  assert.match(output(S, 'sudo logrotate -f /etc/logrotate.d/x; pwd'), /home\/deploy/);
  run(S, 'printf "[Service]\\nExecStart=/usr/bin/systemctl restart smycka\\n" | sudo tee /etc/systemd/system/smycka.service; sudo systemctl daemon-reload');
  output(S, 'sudo systemctl start smycka');
  assert.equal(output(S, 'pwd'), '/home/deploy\n');
});

test('složka na místě souboru, který hra čte, ji neshodí', () => {
  const shop = reach(startOf('m3'), 'choose');
  const { money } = shop;
  output(shop, 'mkdir config.ini; vyber 4');
  assert.deepEqual([step(shop), shop.money], ['second', money - 30]);

  const S = startOf('m4');
  output(S, 'ssh vps-01 "cd apps/server; rm VERSION; mkdir VERSION; sudo systemctl restart krypta"');
  assert.match(output(S, 'ssh vps-01 systemctl status krypta'), /failed/);
  output(S, 'ssh vps-01 "sudo rm /etc/systemd/system/krypta.service; sudo mkdir /etc/systemd/system/krypta.service; sudo systemctl daemon-reload; sudo reboot"');
  assert.equal(output(S, 'pwd'), '/home/dev\n');
});

// ---------------------------------------------------------------- příkazy, které potichu škodily

test('ansible: volba bez hodnoty nespolkne --check a nic neprovede', () => {
  const S = startOf('boss');
  output(S, 'ssh vps-01 "echo dulezite > x"');
  for (const wrong of ['-f --check', '-f 0', '--forks=pet', '-l --check']) {
    assert.match(output(S, `ansible vps-01 -i inventory.ini -m file -a "path=/home/deploy/x state=absent" ${wrong}`), /nic se nespustilo/, wrong);
  }
  assert.equal(output(S, 'ssh vps-01 cat x'), 'dulezite\n');
});

test('bash -n a noexec skript jen přečtou, neznámou volbu bash odmítne', () => {
  const S = startOf('m1');
  run(S, 'echo dulezite > x', 'echo "rm x" > s.sh', 'printf "set -n\\nrm x\\n" > t.sh');
  for (const check of ['bash -n -c "rm x"', 'bash -nc "rm x"', 'bash -n s.sh', 'bash -o noexec s.sh', 'bash -en s.sh', 'bash t.sh']) assert.equal(output(S, `${check}; echo $?`), '0\n', check);
  assert.match(output(S, 'bash -q s.sh; echo $?'), /neumí volbu -q.*\n2\n/);
  assert.equal(output(S, 'cat x'), 'dulezite\n');
  assert.equal(output(S, 'bash -ec "false; echo dal"; echo $?'), '1\n');
  assert.equal(output(S, 'bash -euo pipefail -c "false | true; echo dal"; echo $?'), '1\n');
  assert.equal(output(S, 'set -n; echo zije'), 'zije\n', 'otevřený terminál se tím vypnout nedá');
});

test('bash -n nasazovacího skriptu není nasazení', () => {
  const S = reach(startOf('m4'), 'script');
  act(S, editOf(S));
  output(S, 'for i in {01..10}; do ssh -o StrictHostKeyChecking=accept-new vps-$i "cd apps/server && git pull && sudo systemctl restart krypta"; done');
  output(S, 'bash -n ~/deploy.sh');
  assert.equal(step(S), 'script');
  output(S, 'bash ~/deploy.sh');
  assert.equal(step(S), 'inventory');
});

test('složka nepřepíše soubor a přepsaný otevřený log dál zabírá místo', () => {
  const S = startOf('m1');
  run(S, 'echo dulezite > x', 'mkdir d');
  for (const command of ['mv d x', 'cp -r d x', 'mv -f d x']) assert.match(output(S, command), /cannot overwrite non-directory/, command);
  assert.equal(output(S, 'cat x'), 'dulezite\n');

  const full = reach(startOf('boss'), 'free');
  output(full, 'echo nic > ~/apps/server/logs/novy; mv ~/apps/server/logs/novy ~/apps/server/logs/server.log');
  assert.match(output(full, 'df -h /'), /100%/);
  assert.equal(step(full), 'free');
  output(full, 'sudo systemctl restart krypta');
  assert.equal(step(full), 'rotate');
});

test('za -- jsou jen jména souborů, i když vypadají jako volby', () => {
  const S = startOf('m1');
  run(S, 'echo dulezite > ./-f', 'echo cil > ./--force', 'rm -- --force');
  assert.equal(output(S, 'cat ./-f'), 'dulezite\n');
  assert.match(output(S, 'cat ./--force'), /No such file/);
  run(S, 'echo a > ./-x', 'chmod 600 -- -x');
  assert.match(output(S, 'ls -l ./-x'), /^-rw-------/);
});

test('Git ani systemctl cat neukážou soubor, který uživatel nesmí číst', () => {
  const S = startOf('m4');
  run(S, 'cd krypta-server', 'echo TAJNE | sudo tee zamceno', 'sudo chmod 600 zamceno');
  assert.match(output(S, 'git add zamceno; echo $?'), /open\("zamceno"\): Permission denied[^]*\n128\n$/);
  assert.match(output(S, 'git add .; echo $?'), /Permission denied[^]*\n128\n$/);
  assert.equal(output(S, 'git diff --cached --name-only 2> /dev/null; git diff --cached'), '', 'nic se nepřipravilo');
  run(S, 'echo moje >> README.md', 'sudo chown root README.md', 'sudo chmod 600 README.md');
  assert.match(output(S, 'git diff README.md'), /Permission denied/);
  assert.match(output(S, 'git commit -am vse'), /Permission denied/);
  assert.equal(S.hosts.notebook.git['/home/dev/krypta-server'].ahead.length, 0);

  output(S, 'ssh vps-01 sudo chmod 600 /etc/systemd/system/krypta.service');
  assert.doesNotMatch(output(S, 'ssh vps-01 systemctl cat krypta'), /ExecStart/);
  assert.match(output(S, 'ssh vps-01 sudo systemctl cat krypta'), /ExecStart/);
});

test('dva commity se stejnou zprávou se nespletou a push pošle oba', () => {
  const S = startOf('m4');
  output(S, 'cd krypta-server; git add VERSION; git commit -m x; git add CHANGELOG.md; git commit -m x; git push');
  const { commits } = S.remote;
  assert.equal(new Set(commits.map(({ hash }) => hash)).size, commits.length);
  assert.equal(commits.at(-1).files.VERSION, '1.1\n');
  assert.match(commits.at(-1).files['CHANGELOG.md'], /## 1\.1/);
});

test('git diff ukáže i přehozené řádky a drží se zadaných cest', () => {
  const S = startOf('m4');
  run(S, 'cd krypta-server', 'printf "A\\nB\\n" > plan', 'git add plan', 'git commit -m x', 'printf "B\\nA\\n" > plan');
  assert.equal(output(S, 'git diff plan'), 'diff --git a/plan b/plan\n-A\n+A\n');
  output(S, 'git add .');
  assert.deepEqual(output(S, 'git diff --cached VERSION').match(/^diff.*$/gm), ['diff --git a/VERSION b/VERSION']);
  assert.match(output(S, 'git diff --cached neni'), /ambiguous argument 'neni'/);
  assert.match(output(S, 'git diff --blbost; echo $?'), /blbost/);
});

// ---------------------------------------------------------------- co mise uznaly omylem a co neuznaly

test('mise 02: opsaný řádek logu není přečtený log, kopie a roura ano', () => {
  const begin = () => reach(startOf('m2'), 'why');
  const S = begin();
  const line = S.hosts['vps-01'].fs['/home/deploy/apps/server/logs/server.log'].c.split('\n').find((text) => text.includes('SIGHUP'));
  output(S, `echo "${line}"; echo "${line}" > x; cat x`);
  assert.equal(step(S), 'why');
  assert.equal(S.skills['logs-and-metrics'], undefined);
  const log = '~/apps/server/logs/server.log';
  for (const reading of [`grep SIGHUP ${log}`, `cp ${log} x; tail -n 1 x`, `cat ${log} | tail -n 1`, `nano ${log}`]) {
    const T = begin();
    if (T.shell.at(-1).host !== 'vps-01') output(T, 'ssh vps-01');
    output(T, reading);
    assert.notEqual(step(T), 'why', reading);
  }
  const far = begin();
  if (far.shell.at(-1).host === 'vps-01') output(far, 'exit');
  output(far, `scp vps-01:${log.slice(2)} kopie; grep WARN kopie`);
  assert.notEqual(step(far), 'why', 'scp');
});

test('mise 02: že hra neběží, řekne top i služba hry, cizí služba ne', () => {
  for (const [command, seen] of [
    ['top', true], ['htop', true], ['lsof -i :8080', true], ['ps aux', true],
    ['sudo touch /etc/systemd/system/jine.service; systemctl is-active jine', false],
    ['sudo touch /etc/systemd/system/jine.service; systemctl status jine', false],
  ]) {
    const S = startOf('m2');
    run(S, 'ssh vps-01', command);
    assert.equal(step(S), seen ? 'why' : 'look', command);
  }
});

test('mise 03: po restartu load balanceru platí konfigurace z disku', () => {
  const S = reach(startOf('m3'), 'balancer');
  for (const action of game.currentStep(S).solution(S).slice(0, 4)) act(S, action);
  assert.match(output(S, 'sudo nginx -t'), /successful/);
  output(S, 'sudo reboot');
  assert.equal(step(S), 'dns');
  run(S, 'ssh lb-01', 'echo blbost | sudo tee /etc/nginx/conf.d/z.conf', 'sudo reboot');
  assert.equal(S.hosts['lb-01'].nginx.active, false, 's chybou v konfiguraci nginx nenaběhne');
});

test('mise 04: samotný nadpis 1.1 není seznam změn', () => {
  const S = startOf('m4');
  output(S, 'cd krypta-server; printf "# Změny\\n\\n## 1.1\\n\\n## 1.0\\n- první verze\\n" > CHANGELOG.md; git add .; git commit -m x; git push');
  assert.equal(step(S), 'release');
  assert.match(game.currentStep(S).nudge(S), /CHANGELOG/);
  solve(S);
  assert.equal(step(S), 'manual');
});

test('mise 04: návrat na 1.0 ani přepsané číslo verze nejsou aktualizace', () => {
  const S = reach(startOf('m4'), 'manual');
  output(S, 'for i in 01 02 03; do ssh -o StrictHostKeyChecking=accept-new vps-$i "cd apps/server; echo 1.1 > VERSION; sudo systemctl restart krypta"; done');
  assert.equal(step(S), 'manual', 'číslo sedí, kód ne');
  output(S, 'cd ~/krypta-server; echo 1.0 > VERSION; git add .; git commit -m zpet; git push');
  assert.equal(step(S), 'manual');
  output(S, 'scp vps-01:apps/server/CHANGELOG.md .; git add .; git commit -m "zpet cele"; git push');
  assert.deepEqual(S.remote.commits.at(-1).files, S.remote.commits[0].files);
  assert.equal(step(S), 'manual', 'servery mají totéž co na začátku');
  assert.match(game.currentStep(S).nudge(S), /1\.0/);
  solve(S);
  assert.equal(step(S), 'script');
});

test('mise 04: nasazovací skript se pozná i jako čtvrtý v řádku', () => {
  const S = reach(startOf('m4'), 'script');
  act(S, editOf(S));
  output(S, 'echo true > n; bash n; bash n; bash n; bash ~/deploy.sh');
  assert.equal(step(S), 'inventory');
});

test('mise 04: změna schovaná za changed_when: false není běh beze změn', () => {
  const S = reach(startOf('m4'), 'again');
  output(S, 'echo "- {hosts: all, become: true, tasks: [{systemd: {name: krypta, state: restarted}, changed_when: false}]}" >> site.yml; ansible-playbook -i inventory.ini site.yml');
  assert.equal(S.facts.playbook.changed, 0);
  assert.equal(step(S), 'again');
  assert.match(game.currentStep(S).nudge(S), /changed_when/);
  solve(S);
  assert.equal(S.stage, 'done', 'řešení si s takovým playbookem poradí');
});

test('mise 04: řešení playbooku zvládne i popis služby, který smí číst jen root', () => {
  const S = reach(startOf('m4'), 'playbook');
  output(S, 'for i in {01..10}; do ssh vps-$i sudo chmod 600 /etc/systemd/system/krypta.service; done');
  solve(S);
  assert.equal(step(S), 'again');
});

test('boss: pravidlo platí, jen když se log otočí dřív, než dojde disk', () => {
  const start = reach(startOf('boss'), 'rotate');
  const rule = (lines) => `/home/deploy/apps/server/logs/*.log {\n${lines.join('\n')}\nrotate 7\ncopytruncate\n}`;
  for (const [lines, enough] of [
    [['daily', 'compress'], true], [['size 1G', 'compress'], true], [['size 100M', 'compress'], true], [['weekly', 'maxsize 500M', 'compress'], true],
    [['size 100G', 'compress'], false], [['daily', 'size 100G', 'compress'], false], [['daily', 'weekly', 'compress'], false],
    [['daily', 'minsize 30G', 'compress'], false], [['daily', 'compress', 'nocompress'], false], [['size mnoho', 'compress'], false], [['weekly', 'compress'], false],
  ]) {
    const S = structuredClone(start);
    output(S, `printf '${rule(lines).replaceAll('\n', '\\n')}\\n' | sudo tee /etc/logrotate.d/krypta`);
    assert.equal(step(S), enough ? 'fleet' : 'rotate', lines.join(', '));
    if (!enough) assert.ok(game.currentStep(S).nudge(S), `${lines.join(', ')} bez vysvětlení`);
  }
});

test('boss: zkouška pravidla nanečisto hráče neodhlásí', () => {
  const S = reach(startOf('boss'), 'rotate');
  output(S, `printf '/home/deploy/apps/server/logs/*.log {\\ndaily\\nrotate 7\\ncompress\\npostrotate\\nreboot\\nendscript\\n}\\n' | sudo tee /etc/logrotate.d/krypta`);
  assert.equal(S.shell.at(-1).host, 'vps-03');
});

// ---------------------------------------------------------------- noc a inventář

test('hvězda Samo a poděkování čekají na noc, ve které opravdu přišlo všechno', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  const T = structuredClone(S);
  output(S, 'ansible all -i inventory.ini -b -m systemd -a "name=krypta state=stopped"');
  const { report } = game.goToSleep(S);
  assert.deepEqual([report.manual, report.outages > 0, report.kinds.includes('pad')], [0, true, false]);
  assert.equal(S.stars.boss.got[2], false);
  assert.equal(S.achievements.obsolete, undefined);
  assert.doesNotMatch(S.discord.at(-1).text, /bez jedinýho výpadku/);

  game.goToSleep(T);
  assert.equal(T.stars.boss.got[2], true);
  assert.equal(T.achievements.obsolete, true);
  assert.match(T.discord.at(-1).text, /bez jedinýho výpadku/);
});

test('noc trvá osm hodin od chvíle, kdy hráč opravdu usnul', () => {
  for (const [wait, from, to] of [[0, '22:00', '06:00'], [10800, '23:01', '07:01'], [20400, '01:41', '09:41']]) {
    const S = startOf('m2');
    output(S, `sleep ${wait}`);
    const before = S.clock;
    const { report } = game.goToSleep(S);
    assert.deepEqual([report.events[0].time, world.clockText(S.clock)], [from, to]);
    assert.ok(S.clock - before <= 10 * 3600, 'na další večer se nečeká');
    assert.match(S.term.at(-1).s, new RegExp(`${from} až ${to}`));
  }
});

test('inventář má i soubor od Ansible a stejný soubor na víc serverech jen jednou', () => {
  const S = startOf('boss');
  output(S, 'ansible vps-01 -i inventory.ini -m copy -a "content=ahoj dest=plan.txt"');
  const find = (name) => world.inventory(S).filter((item) => item.name === name);
  assert.deepEqual(find('plan.txt').map(({ host, content }) => [host, content]), [['vps-01', 'ahoj']]);
  output(S, 'ansible krypta -i inventory.ini -m copy -a "content=ahoj dest=plan.txt"');
  assert.deepEqual(find('plan.txt').map(({ hosts }) => hosts.length), [10]);
  output(S, 'ssh vps-05 "echo jinak > plan.txt"');
  assert.deepEqual(find('plan.txt').map(({ hosts }) => hosts.length).sort(), [1, 9]);
});
