// Nálezy nezávislé kontroly: tichá škoda, pád a krok uznaný za příkaz, který nic neukázal. Každý test je jedna chyba, která se už jednou stala.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as game from '../src/engine/game.js';
import * as world from '../src/engine/world.js';
import { newer } from '../src/engine/git.js';
import { parent } from '../src/engine/fs.js';
import { growLogs } from '../src/engine/night.js';
import { logProtected, unitFile } from '../src/engine/services.js';
import { noci } from '../godot/hra/zkouska_noci.mjs';
import { act, at, finish, output, reach, run, solve, startOf, step } from './helpers.mjs';

const UNIT = '/etc/systemd/system/krypta.service';
const LOGS = '/home/deploy/apps/server/logs';
/** Soubory, které visí ve složce, která není. */
const orphans = ({ fs }) => Object.keys(fs).filter((path) => path !== '/' && fs[parent(path)]?.t !== 'd');
const nudge = (S) => game.currentStep(S).nudge(S);
const rule = (S, options, file = 'test') => run(S, `printf '${LOGS}/*.log {\\n${options.join('\\n')}\\n}\\n' | sudo tee /etc/logrotate.d/${file}`);
const release = (S, version) => run(S, `cd ~/krypta-server; echo ${version} > VERSION; git add .; git commit -m x; git push; cd`);
/** Dohraje misi 03, na load balanceru pustí `setup` a začne misi 04. */
function nextStart(S, setup) {
  finish(S, 'm3');
  if (setup) run(S, 'ssh -o StrictHostKeyChecking=accept-new lb-01', setup, 'exit');
  game.nextMission(S);
  game.startMission(S);
  return S;
}

// ---------------------------------------------------------------- dvě tečky ze složky, která není

test('přes složku, která není nebo kam uživatel nesmí, cesta nevede', () => {
  for (const [line, complaint] of [
    ['rm chybi/../plan', /No such file/], ['rm -r ./chybi/../plan', /No such file/], ['mv chybi/../plan jinam', /No such file/], ['cp plan chybi/../kopie', /No such file/],
    ['echo jine > chybi/../plan', /No such file/], ['cat poznamky.txt/../plan', /No such file|Not a directory/], ['cd chybi/..', /No such file/], ['rm /root/../home/dev/plan', /Permission denied/],
  ]) {
    const S = game.newGame(1);
    run(S, 'echo dulezite > plan');
    assert.match(run(S, line), complaint, line);
    assert.equal(run(S, 'cat plan'), 'dulezite\n', line);
    assert.equal(run(S, 'ls'), 'plan  poznamky.txt\n', line);
  }
});

test('přes složku, která je, cesta vede a mkdir -p si ji založí', () => {
  const S = game.newGame(1);
  run(S, 'echo dulezite > plan; mkdir slozka');
  for (const path of ['slozka/../plan', '../dev/plan', '~/../dev/plan', '/home/../home/dev/plan', '../../../home/dev/plan']) assert.equal(run(S, `cat ${path}`), 'dulezite\n', path);
  run(S, 'cd slozka; rmdir ../slozka');
  assert.equal(run(S, 'cd ..; pwd'), '/home/dev\n', 'ze smazané složky jde odejít');
  assert.equal(run(S, 'mkdir -p nova/../vedle/a/../b; ls; ls vedle'), 'nova/  plan  poznamky.txt  vedle/\na/  b/\n');
  assert.deepEqual(orphans(S.hosts.notebook), []);
});

// ---------------------------------------------------------------- koncové lomítko a tečka

for (const [name, line, kept, complaint] of [
  ['mv z', 'echo jine > f; mv f/ x', 'dulezite\n', /Not a directory/],
  ['mv na', 'echo jine > f; mv f x/.', 'dulezite\n', /Not a directory/],
  ['rm', 'rm x/', 'dulezite\n', /Not a directory/],
  ['rm -f', 'rm -f x/', 'dulezite\n', /Not a directory/],
  ['přesměrování', 'echo jine > x/', 'dulezite\n', /Not a directory/],
  ['tee', 'echo jine | tee x/', 'dulezite\n', /Not a directory/],
  ['sed -i', 'sed -i s/dulezite/jine/ x/', 'dulezite\n', /Not a directory/],
  ['truncate', 'truncate -s 0 x/', 'dulezite\n', /Not a directory/],
  ['touch', 'touch x/', 'dulezite\n', /Not a directory/],
  ['cat', 'cat x/ > y; cat y', 'dulezite\n', /Not a directory/],
  ['vstup přesměrováním', 'cat < x/', 'dulezite\n', /Not a directory/],
  ['curl -o', 'curl -o x/ http://203.0.113.11:8080/health', 'dulezite\n', /Not a directory/],
  ['scp z notebooku', 'scp x/ vps-01:kopie; ssh vps-01 ls kopie', 'dulezite\n', /Not a directory/],
  ['scp na notebook', 'ssh vps-01 "echo jine > f"; scp vps-01:f x/', 'dulezite\n', /Not a directory/],
]) {
  test(`koncové lomítko u souboru: ${name} ohlásí chybu a soubor nechá být`, () => {
    const S = at('m3');
    const said = output(S, `echo dulezite > x; ${line}`);
    assert.match(said, complaint);
    assert.equal(output(S, 'cat x'), kept);
  });
}

test('přesměrování do novy/ soubor nezaloží, tak jako touch a nano', () => {
  const S = at('m2');
  assert.match(output(S, 'echo a > novy/'), /Is a directory/);
  assert.match(output(S, 'touch novy/'), /Is a directory/);
  assert.match(output(S, 'nano novy/'), /is a directory/);
  assert.equal(S.hosts.notebook.fs['/home/dev/novy'], undefined);
});

test('git restore VERSION/ se souboru VERSION netýká', () => {
  const S = at('m4');
  assert.match(output(S, 'cd ~/krypta-server; git restore VERSION/'), /did not match/);
  assert.equal(output(S, 'cat VERSION'), '1.1\n');
});

test('ansible file s koncovým lomítkem soubor nesmaže', () => {
  const S = at('boss');
  run(S, 'ssh vps-01 "echo dulezite > x"');
  assert.match(output(S, 'cd ~/ansible; ansible vps-01 -i inventory.ini -m file -a "path=/home/deploy/x/ state=absent"'), /FAILED! => Not a directory\n/);
  assert.match(output(S, 'ansible vps-01 -i inventory.ini -m file -a "path=/home/deploy/novy/ state=touch"'), /FAILED! => Is a directory/);
  assert.equal(output(S, 'ssh vps-01 "cat x; ls -d novy"'), "dulezite\nls: cannot access 'novy': No such file or directory\n");
});

test('rm a rmdir odmítnou složku zapsanou tečkou, mv ji nepřejmenuje pod rukama', () => {
  const S = at('m2');
  run(S, 'mkdir d; echo dulezite > d/x; mkdir prazdna');
  assert.match(output(S, 'rm -rf d/.; cd d; rm -rf .; rm -r ./; rm -rf ../d/..'), /(refusing to remove[^]*){4}/);
  assert.match(output(S, 'mv ./ ../e; cd ..; rmdir prazdna/.'), /busy[^]*Invalid argument/);
  assert.equal(output(S, 'cat d/x; ls -d prazdna'), 'dulezite\nprazdna\n');
});

// ---------------------------------------------------------------- shell

test('elif bez else projde a přesměrování za fi platí pro celý blok', () => {
  const S = at('m2');
  assert.equal(output(S, 'if false; then echo a; elif true; then echo b; fi'), 'b\n');
  assert.equal(output(S, 'if false; then echo a; elif false; then echo b; elif true; then echo c; fi > v; cat v'), 'c\n');
});

test('hvězdička neprozradí jména v zavřené složce', () => {
  const S = at('m2');
  assert.equal(output(S, 'mkdir r; echo a > r/tajne; chmod 000 r; echo r/*'), 'r/*\n');
});

test('lsof s portem ukáže jen ten port a neznámou volbu odmítne', () => {
  const S = at('m2');
  run(S, 'ssh vps-01 lsof -i :22; ssh vps-01 lsof -p 1');
  assert.equal(step(S), 'look');
  assert.match(output(S, 'ssh vps-01 lsof -u deploy'), /simulátor: lsof umí/);
  run(S, 'ssh vps-01 sudo lsof -iTCP:8080 -sTCP:LISTEN -nP');
  assert.notEqual(step(S), 'look');
});

// ---------------------------------------------------------------- výstup, který nikdo neviděl

for (const [mission, line] of [
  ['m3', 'ssh vps-01 uptime | cat > /dev/null'],
  ['m3', 'ssh vps-01 "uptime | cat > /dev/null"'],
  ['m3', 'ssh vps-01 uptime | true'],
  ['m3', 'ssh vps-01 uptime | grep -q load'],
  ['m3', 'echo $(ssh vps-01 uptime) > /dev/null'],
  ['m3', 'ssh vps-01 "printf \'[Service]\\nExecStart=/usr/bin/bash -c uptime\\n\' | sudo tee /etc/systemd/system/x.service; sudo systemctl start x"'],
  ['m2', 'ssh vps-01 ps aux | cat > /dev/null'],
  ['m2', 'ssh vps-01 "printf \'[Service]\\nUser=deploy\\nWorkingDirectory=/home/deploy/apps/server\\nExecStart=/home/deploy/apps/server/krypta-server\\n\' | sudo tee /etc/systemd/system/k.service; sudo systemctl enable k; systemctl list-units --all > /dev/null"'],
  ['boss', 'curl -s http://203.0.113.13:8080/health > /dev/null'],
  ['boss', 'curl -s -o /dev/null http://203.0.113.13:8080/health'],
  ['boss', 'cd ~/ansible; ansible all -i inventory.ini -a "df -h /" > /dev/null'],
  ['boss', 'cd ~/ansible; echo "- {hosts: all, tasks: [{command: df -h /}]}" > d.yml; ansible-playbook -i inventory.ini d.yml'],
]) {
  test(`${mission}: krok nesplní výstup, který nikdo neviděl: ${line}`, () => {
    const S = at(mission);
    const before = step(S);
    output(S, line);
    assert.equal(step(S), before);
  });
}

test('výstup, který došel až k hráči, krok pořád splní', () => {
  for (const [mission, line] of [
    ['m3', 'ssh vps-01 uptime 2> /dev/null | cat'],
    ['m3', 'ssh vps-01 uptime | tee vytizeni > /dev/null'],
    ['m2', 'ssh vps-01 ps aux | grep krypta > /dev/null || echo nebezi'],
    ['m2', 'ssh vps-01 ps aux | grep -q krypta || echo nebezi'],
    ['boss', 'curl -sf http://203.0.113.13:8080/health > /dev/null || echo spatne'],
    ['boss', 'curl -s -o /dev/null -w "%{http_code}" http://203.0.113.13:8080/health'],
    ['boss', 'cd ~/ansible; ansible all -i inventory.ini -a "df -h /"'],
  ]) {
    const S = at(mission);
    const before = step(S);
    output(S, line);
    assert.notEqual(step(S), before, line);
  }
});

// ---------------------------------------------------------------- proč hra skončila

for (const [name, line] of [
  ['vlastní soubor ve složce logs', 'mkdir logs; echo SIGHUP received, koncim > logs/x; cat logs/x'],
  ['řádek připsaný do logu hry', `echo "SIGHUP received, koncim" >> ${LOGS}/server.log; tail -n 1 ${LOGS}/server.log`],
  ['služba, která ta slova jen vypíše', 'printf "[Service]\\nExecStart=/usr/bin/bash -c \\"echo SIGHUP received, koncim\\"\\n" | sudo tee /etc/systemd/system/x.service > /dev/null; sudo systemctl start x; journalctl -u x; systemctl status x'],
]) {
  test(`mise 02: proč hra skončila, neprozradí ${name}`, () => {
    const S = reach(startOf('m2'), 'why');
    assert.match(output(S, line), /SIGHUP received, koncim/);
    assert.equal(step(S), 'why');
    output(S, `cat ${LOGS}/server.log`);
    assert.notEqual(step(S), 'why');
  });
}

test('mise 02: vyprázdněný log popostrčení nepovažuje za místo, kde se ještě něco dozvíš', () => {
  const S = reach(startOf('m2'), 'why');
  assert.equal(nudge(S), null);
  output(S, `> ${LOGS}/server.log; echo "SIGHUP received, koncim" >> ${LOGS}/server.log`);
  assert.notEqual(nudge(S), null);
});

test('mise 02: řádek o novém startu neříká, proč hra předtím skončila', () => {
  const S = reach(startOf('m2'), 'why');
  run(S, 'cd ~/apps/server', 'nohup ./start.sh > /dev/null 2>&1 &');
  assert.match(output(S, 'tail -n 1 logs/server.log'), /posloucham/);
  assert.equal(step(S), 'why');
});

test('mise 02: řádek o dřívějším konci hry nevysvětluje ten poslední', () => {
  const S = startOf('m1');
  finish(S, 'm1');
  game.interrupt(S); // první konec, Ctrl+C
  output(S, 'cd ~/apps/server; ./start.sh');
  game.nextMission(S);
  game.startMission(S);
  run(S, 'ssh vps-01 ps aux');
  assert.equal(step(S), 'why');
  assert.match(output(S, `ssh vps-01 head -n 3 ${LOGS}/server.log`), /SIGINT/);
  assert.equal(step(S), 'why');
  output(S, `ssh vps-01 cat ${LOGS}/server.log`);
  assert.notEqual(step(S), 'why');
});

// ---------------------------------------------------------------- cizí služby a rozbitý soubor služby

for (const [name, unit] of [
  ['podobná cesta', 'ExecStart=/home/deploy/apps/server-backup/start.sh'],
  ['složka hry, ale jiný program', 'WorkingDirectory=/home/deploy/apps/server\\nExecStart=/bin/true'],
]) {
  test(`mise 02: zastavená cizí služba o hře nic neříká: ${name}`, () => {
    const S = at('m2');
    run(S, 'ssh vps-01', `printf "[Service]\\n${unit}\\n" | sudo tee /etc/systemd/system/jine.service; systemctl is-active jine; systemctl status jine`);
    assert.equal(step(S), 'look');
  });
}

test('mise 02: zastavená služba, která hru spouští přes start.sh, o hře něco říká', () => {
  const S = at('m2');
  run(S, 'ssh vps-01', 'printf "[Service]\\nUser=deploy\\nWorkingDirectory=/home/deploy/apps/server\\nExecStart=/bin/bash start.sh\\n" | sudo tee /etc/systemd/system/moje.service; systemctl is-active moje');
  assert.notEqual(step(S), 'look');
});

test('služba nevstoupí do složky, kam její uživatel nesmí', () => {
  const S = at('m3');
  output(S, 'ssh vps-01 "sudo chown root ~/apps; sudo chmod 700 /home/deploy/apps; sudo systemctl restart krypta"');
  assert.match(output(S, 'ssh vps-01 sudo journalctl -u krypta'), /status=200\/CHDIR/);
});

test('koupě druhého serveru bez složky hry nezaloží soubor bez složky', () => {
  const S = reach(startOf('m3'), 'choose');
  run(S, 'sudo systemctl stop krypta; rm -rf ~/apps', 'vyber 4');
  assert.deepEqual(orphans(S.hosts['vps-02']), []);
});

test('koupě druhého serveru přežije prázdný soubor služby a nic nesmaže', () => {
  const S = reach(startOf('m3'), 'choose');
  output(S, `sudo truncate -s 0 ${UNIT}`);
  output(S, 'vyber 4');
  assert.ok(S.hosts['lb-01'], 'druhý server i load balancer existují');
  assert.equal(S.hosts['vps-02'].units['krypta.service'].active, false);
  run(S, 'exit', 'ssh -o StrictHostKeyChecking=accept-new vps-02 "echo dulezite > x"', 'vyber 4');
  assert.equal(output(S, 'ssh vps-02 cat x'), 'dulezite\n');
});

test('server s prázdným souborem zapnuté služby se restartuje, jen hra na něm neběží', () => {
  const S = at('m3');
  output(S, `ssh vps-01 "sudo truncate -s 0 ${UNIT}; sudo reboot"`);
  assert.equal(world.appOf(S.hosts['vps-01']), undefined);
  assert.match(output(S, 'ssh vps-01 systemctl status krypta'), /bad-setting/);
});

test('mise 03: řešení i popostrčení poznají rozbitý soubor služby na vps-02', () => {
  const S = at('m3', 'second');
  run(S, `ssh -o StrictHostKeyChecking=accept-new vps-02 "sudo truncate -s 0 ${UNIT}; sudo systemctl daemon-reload; sudo systemctl stop krypta"`);
  assert.match(nudge(S), /systemd odmítá soubor služby/);
  solve(S);
  assert.notEqual(step(S), 'second');
});

test('boss: řešení kroku s plným diskem opraví i rozbitý soubor služby', () => {
  const S = reach(startOf('boss'), 'free');
  output(S, `sudo truncate -s 0 ${UNIT}; sudo systemctl daemon-reload; sudo systemctl stop krypta`);
  assert.match(nudge(S), /systemd odmítá soubor služby/);
  solve(S);
  assert.notEqual(step(S), 'free');
});

test('mise 03: když stačí přepsat adresu v nastavení, řešení nic většího nechce', () => {
  const S = reach(startOf('m3'), 'second');
  assert.ok(game.currentStep(S).solution(S).some(({ cmd }) => cmd?.startsWith('sed -i ')));
});

test('řešení playbooku nesmaže cizí službu, která soubor hry jen čte', () => {
  const S = at('m4', 'playbook');
  output(S, 'ssh vps-03 "printf \'[Service]\\nExecStart=/usr/bin/bash -c \\"wc /home/deploy/apps/server/krypta-server\\"\\n[Install]\\nWantedBy=multi-user.target\\n\' | sudo tee /etc/systemd/system/soucet.service; sudo systemctl daemon-reload; sudo systemctl enable soucet"');
  solve(S);
  assert.notEqual(step(S), 'playbook');
  assert.match(unitFile(S.hosts['vps-03'], 'soucet.service').c, /wc/);
});

test('mise 02: popostrčení mluví o službě hry, ne o cizí, kterou hráč založil dřív', () => {
  for (const [name, exec] of [['krypta', '/home/deploy/apps/server/neni'], ['hra', '/neni']]) {
    const S = reach(startOf('m2'), 'service');
    if (name === 'krypta') output(S, 'printf "[Service]\\nExecStart=/usr/bin/bash -c true\\n" | sudo tee /etc/systemd/system/a.service; sudo systemctl start a');
    output(S, `printf "[Service]\\nExecStart=${exec}\\n" | sudo tee /etc/systemd/system/${name}.service; sudo systemctl start ${name}`);
    assert.match(nudge(S), /umřela/, name);
  }
});

test('řešení nepřepíše cizí službu, kterou hráč založil dřív než službu hry', () => {
  const S = reach(startOf('m2'), 'why');
  output(S, 'printf "[Service]\\nExecStart=/bin/true\\n" | sudo tee /etc/systemd/system/a.service; sudo systemctl start a');
  reach(S, 'verify');
  output(S, 'sudo systemctl stop krypta');
  finish(S, 'm2');
  assert.match(unitFile(S.hosts['vps-01'], 'a.service').c, /bin\/true/);
});

// ---------------------------------------------------------------- git a práva

test('git -C nenahlédne za složku, do které hráč nesmí', () => {
  const S = at('m4');
  const said = output(S, 'mkdir rodic; mv krypta-server rodic; echo TAJNE > rodic/krypta-server/x; sudo chmod 000 rodic; git -C rodic/krypta-server add x; git -C rodic/krypta-server diff --cached x');
  assert.match(said, /cannot change to 'rodic\/krypta-server': Permission denied/);
  assert.doesNotMatch(said, /TAJNE/);
});

test('git nepracuje v repozitáři, který hráči zavřeli pod rukama', () => {
  const S = at('m4');
  const said = output(S, 'mkdir r; mv krypta-server r; cd r/krypta-server; echo TAJNE > x; sudo chmod 000 /home/dev/r; git add x; git diff --cached x');
  assert.match(said, /fatal: cannot open/);
  assert.doesNotMatch(said, /TAJNE/);
});

test('git bez práva zápisu do .git necommituje, ale stav ukáže', () => {
  const S = at('m4');
  run(S, 'cd ~/krypta-server; chmod 500 .git');
  assert.match(output(S, 'git add .; git commit -m x'), /(cannot open[^]*Permission denied[^]*){2}/);
  assert.match(output(S, 'git status'), /modified: +VERSION/);
  assert.equal(S.hosts.notebook.git['/home/dev/krypta-server'].ahead.length, 0);
  assert.match(output(S, 'chmod 000 .git; git log'), /cannot open/);
});

test('ansible git bez práva zápisu do .git hlásí chybu', () => {
  const S = at('boss');
  assert.match(output(S, 'ssh vps-01 chmod 500 apps/server/.git; cd ~/ansible; ansible vps-01 -i inventory.ini -m git -a "repo=https://git.example.com/krypta/server.git dest=/home/deploy/apps/server"'), /FAILED! => cannot open/);
});

test('ansible command do zavřené složky nevstoupí', () => {
  const S = at('boss');
  run(S, 'ssh vps-01 "mkdir zavrena; echo a > zavrena/x; sudo chown root zavrena; sudo chmod 700 zavrena"');
  const said = output(S, 'cd ~/ansible; ansible vps-01 -i inventory.ini -m command -a "chdir=/home/deploy/zavrena ls"; ansible vps-01 -i inventory.ini -m command -a "creates=/home/deploy/zavrena/x echo spusteno"; ansible vps-01 -i inventory.ini -m command -a "removes=/home/deploy/zavrena/x echo zbytecne"');
  assert.match(said, /Unable to change directory[^]*Permission denied/);
  assert.match(said, /spusteno/, 'soubor, na který uživatel nevidí, jako by nebyl');
  assert.doesNotMatch(said, /zbytecne/);
});

// ---------------------------------------------------------------- velká a malá písmena v DNS

test('v DNS na velikosti písmen nezáleží', () => {
  const S = at('m3', 'dns');
  const { ip } = S.hosts['lb-01'];
  run(S, `sed -i 's/^play.*/PLAY IN A ${ip}/' ~/dns/krypta.example.zone; sleep 301`);
  assert.equal(S.dns.records['play.krypta.example']?.ip, ip);
  assert.match(output(S, 'dig +short Play.Krypta.Example'), new RegExp(ip));
  assert.match(output(S, 'dig +short @ns1.krypta.example Play.Krypta.Example'), new RegExp(ip));
  assert.notEqual(step(S), 'dns');
});

test('ani v nginxu na velikosti písmen ve jménech nezáleží', () => {
  const S = at('m3', 'dns');
  run(S, 'ssh lb-01', 'cd /etc/nginx/conf.d; sudo sed -i "s/server 10.0.0.11/server VPS-01/" krypta.conf; sudo sed -i "s/listen 8080;/listen 8080; server_name Play.Krypta.Example;/" krypta.conf');
  assert.match(output(S, 'echo "server { listen 8080 default_server; return 404; }" | sudo tee a.conf; sudo nginx -t && sudo systemctl reload nginx'), /test is successful/);
  assert.deepEqual(world.balancerBackends(S, S.hosts['lb-01'])?.map(({ address }) => address), ['10.0.0.11', '10.0.0.12']);
});

// ---------------------------------------------------------------- mise 04: verze, skript a playbook

test('mise 04: starší verze není aktualizace a hra řekne, co je venku', () => {
  const S = at('m4', 'manual');
  release(S, '0.9');
  run(S, 'for i in {01..10}; do ssh -o StrictHostKeyChecking=accept-new vps-$i "cd apps/server && git pull && sudo systemctl restart krypta"; done');
  assert.equal(S.hosts['vps-01'].procs[0].ver, '0.9');
  assert.equal(step(S), 'manual');
  assert.match(nudge(S), /verze 0\.9/);
  assert.equal(S.stars.m4.got[0], false);
  solve(S);
  assert.notEqual(step(S), 'manual');
});

test('verze se porovnávají po číslech, ne po písmenech', () => {
  for (const [a, b] of [['1.10', '1.9'], ['2', '1.9'], ['1.1', '1.0'], ['1.0.1', '1.0'], ['v1.1', '1.0']]) assert.deepEqual([newer(a, b), newer(b, a)], [true, false], `${a} > ${b}`);
  for (const text of ['', '1.0', '1.0.0', '1', 'nova']) assert.equal(newer(text, '1.0'), false, text);
});

test('boss: ladicí log píše jen verze novější než 1.1', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  for (const host of world.gameHosts(S)) world.appOf(host).ver = '0.9';
  const size = () => S.hosts['vps-01'].fs[`${LOGS}/server.log`].size;
  run(S, 'ssh vps-01 sudo rm /etc/logrotate.d/krypta');
  const before = size();
  growLogs(S, world.GB);
  assert.equal(size(), before);
});

test('mise 04: skript pro dva servery z mise 03 nestačí na deset', () => {
  const S = at('m3', 'dns');
  run(S, 'echo "for i in 1 2; do ssh -o StrictHostKeyChecking=accept-new vps-0\\$i \\"cd apps/server && git pull && sudo systemctl restart krypta\\"; done" > d.sh; bash d.sh');
  assert.equal(S.facts.scriptDeploy, true);
  reach(nextStart(S), 'script');
  assert.equal(step(S), 'script');
  run(S, 'cd; for i in {01..10}; do ssh -o StrictHostKeyChecking=accept-new vps-$i "cd apps/server && git pull && sudo systemctl restart krypta"; done');
  assert.equal(S.hosts['vps-10'].procs[0].ver, '1.1');
  assert.equal(step(S), 'script');
});

test('mise 04: skript spuštěný před vydáním nové verze nestačí, musí ji i nasadit', () => {
  const S = at('m4');
  run(S, 'echo "for i in {01..10}; do ssh -o StrictHostKeyChecking=accept-new vps-\\$i \\"cd apps/server && git pull && sudo systemctl restart krypta\\"; done" > d.sh; bash d.sh');
  reach(S, 'script');
  assert.equal(step(S), 'script');
  run(S, 'cd; bash d.sh');
  assert.notEqual(step(S), 'script');
});

for (const [name, line, counts] of [
  ['bash < deploy.sh', 'bash < ~/deploy.sh', true],
  ['cat deploy.sh | bash', 'cat ~/deploy.sh | bash', true],
  ['bash -c "$(cat deploy.sh)"', 'bash -c "$(cat ~/deploy.sh)"', true],
  ['smyčka napsaná rovnou do řádku', 'rm ~/deploy.sh; bash -c \'for i in {01..10}; do ssh -o StrictHostKeyChecking=accept-new "vps-$i" "cd apps/server && git pull && sudo systemctl restart krypta"; done\'', false],
]) {
  test(`mise 04: ${name} ${counts ? 'je' : 'není'} spuštěný skript`, () => {
    const S = at('m4', 'script');
    act(S, game.currentStep(S).solution(S).find((action) => action.edit));
    output(S, line);
    assert.equal(S.hosts['vps-10'].procs[0].ver, '1.1');
    assert.equal(step(S) !== 'script', counts);
  });
}

for (const [name, task] of [
  ['do souboru ve složce logs', '{shell: echo zasah >> apps/server/logs/audit.txt, changed_when: false}'],
  ['do logu hry', '{shell: echo zasah >> apps/server/logs/server.log, changed_when: false}'],
  ['do připravených změn gitu', '{shell: cd apps/server && git restore --staged x || git add x, changed_when: false}'],
]) {
  test(`mise 04: playbook, který potichu připisuje ${name}, není v klidu`, () => {
    const S = at('m4', 'again');
    run(S, 'for i in {01..10}; do ssh vps-$i touch apps/server/x; done');
    run(S, `cd ~/ansible; echo "- {hosts: all, tasks: [${task}]}" >> site.yml; ansible-playbook -i inventory.ini site.yml; ansible-playbook -i inventory.ini site.yml`);
    assert.equal(S.facts.playbook.touched, true);
    assert.equal(step(S), 'again');
  });
}

// ---------------------------------------------------------------- nginx na load balanceru

for (const [name, setup] of [
  ['soubor v conf.d na portu 22', 'echo "server { listen 22; }" | sudo tee /etc/nginx/conf.d/a.conf'],
  ['hlavní soubor na portu 22', 'echo "events {} http { include /etc/nginx/conf.d/*.conf; server { listen 22; } }" | sudo tee /etc/nginx/nginx.conf'],
  ['dva soubory se stejnou skupinou', 'echo "upstream a { server 10.0.0.11:80; }" | sudo tee /etc/nginx/conf.d/a.conf /etc/nginx/conf.d/b.conf'],
  ['smazaná složka conf.d', 'sudo rm -r /etc/nginx/conf.d'],
  ['smazaná celá složka nginxu', 'sudo rm -r /etc/nginx'],
  ['hra spuštěná na lb-01', 'sudo systemctl stop nginx; git clone https://git.example.com/krypta/server.git; cd server; nohup ./krypta-server > /dev/null 2>&1 &'],
]) {
  test(`začátek mise 04 ustojí na load balanceru ${name}`, () => {
    const S = nextStart(startOf('m3'), setup);
    assert.equal(world.traffic(S).backends.length, 10);
    assert.deepEqual(orphans(S.hosts['lb-01']), []);
    assert.equal(world.traffic(game.restore(game.serialize(S))).backends.length, 10);
  });

  test(`mise 03: řešení rozdělí hráče, i když na lb-01 je ${name}`, () => {
    const S = at('m3', 'balancer');
    run(S, 'ssh -o StrictHostKeyChecking=accept-new lb-01', setup);
    solve(S);
    assert.notEqual(step(S), 'balancer', nudgeOrStep(S));
  });
}
function nudgeOrStep(S) {
  return game.currentStep(S)?.nudge?.(S) ?? step(S);
}

test('začátek mise 04 odloží soubor, který hráč dal na místo složky conf.d', () => {
  const S = nextStart(startOf('m3'), 'sudo rm -r /etc/nginx/conf.d; echo dulezite | sudo tee /etc/nginx/conf.d');
  assert.equal(world.traffic(S).backends.length, 10);
  assert.deepEqual(orphans(S.hosts['lb-01']), []);
  assert.equal(output(S, 'ssh lb-01 cat /etc/nginx/conf.d.zaloha'), 'dulezite\n');
});

test('mise 03: druhé odložení stejného souboru nepřepíše první zálohu', () => {
  const S = at('m3', 'balancer');
  run(S, 'ssh -o StrictHostKeyChecking=accept-new lb-01', 'cd /etc/nginx/conf.d; echo dulezite | sudo tee a.conf.zaloha; echo chyba | sudo tee a.conf');
  solve(S);
  assert.notEqual(step(S), 'balancer');
  assert.equal(output(S, 'cat a.conf.zaloha a.conf.zaloha2'), 'dulezite\nchyba\n');
});

test('hra nenaběhne na portu, který drží nginx', () => {
  const S = at('m3', 'dns');
  const said = output(S, 'ssh lb-01 "git clone https://git.example.com/krypta/server.git; cd server; nohup ./krypta-server > /dev/null 2>&1 & sleep 1; ss -tlnp"');
  assert.match(said, /8080[^]*nginx/);
  assert.equal(world.appOf(S.hosts['lb-01']), undefined);
});

// ---------------------------------------------------------------- logrotate

test('logrotate nesmaže složku, kterou skript v postrotate dal na místo archivu', () => {
  const S = reach(startOf('boss'), 'rotate');
  rule(S, ['daily', 'rotate 7', 'compress', 'copytruncate', 'postrotate', `cd ${LOGS}`, 'mv server.log.1 /tmp/old && mkdir server.log.1 && echo a > server.log.1/x', 'endscript']);
  output(S, 'sudo logrotate -f /etc/logrotate.d/test');
  assert.equal(output(S, `ls ${LOGS}/server.log.1`), 'x\n');
});

test('logrotate posune starší archivy a nejstarší zahodí', () => {
  const S = reach(startOf('boss'), 'rotate');
  rule(S, ['daily', 'rotate 3', 'compress', 'copytruncate']);
  run(S, `cd ${LOGS}; echo prvni > server.log.1.gz; echo druhy > server.log.2.gz; echo treti > server.log.3.gz`);
  output(S, 'sudo logrotate -f /etc/logrotate.d/test');
  assert.equal(output(S, 'cat server.log.2.gz server.log.3.gz; ls -d server.log.*'), 'prvni\ndruhy\nserver.log.1.gz\nserver.log.2.gz\nserver.log.3.gz\n');
});

test('logrotate se vzorem, který chytá i archivy, žádný neztratí', () => {
  const S = reach(startOf('boss'), 'rotate');
  run(S, `cd; mkdir l; printf '/home/deploy/l/* {\\nrotate 9\\n}\\n' | sudo tee /etc/logrotate.d/x; echo a > l/a; echo b > l/a.1; echo c > l/a.2; sudo logrotate -f /etc/logrotate.d/x`);
  assert.equal(output(S, 'ls l; cat l/*'), 'a.1  a.2  a.3\na\nb\nc\n');
});

test('logrotate nevezme soubor s pravidlem zapsaný jako složku', () => {
  const S = reach(startOf('boss'), 'rotate');
  rule(S, ['daily', 'rotate 3', 'copytruncate']);
  assert.match(output(S, 'sudo logrotate -f /etc/logrotate.d/test/'), /^error: cannot stat/);
});

test('logrotate s rotate -1 nechá všechny archivy', () => {
  const S = reach(startOf('boss'), 'rotate');
  run(S, `printf '/home/deploy/x.log {\\nrotate -1\\ncopytruncate\\n}\\n' | sudo tee /etc/logrotate.d/x`);
  run(S, 'cd; echo a > x.log; sudo logrotate -f /etc/logrotate.d/x; echo b > x.log; sudo logrotate -f /etc/logrotate.d/x');
  assert.equal(output(S, 'cat x.log.1 x.log.2'), 'b\na\n');
});

test('logrotate pustí prerotate před otočením a postrotate po něm', () => {
  const S = reach(startOf('boss'), 'rotate');
  run(S, `printf '/home/deploy/x.log {\\nrotate 2\\nprerotate\\nls /home/deploy/x.log* > /home/deploy/pred\\nendscript\\npostrotate\\nls /home/deploy/x.log* > /home/deploy/po\\nendscript\\n}\\n' | sudo tee /etc/logrotate.d/x`);
  run(S, 'cd; echo a > x.log; sudo logrotate -f /etc/logrotate.d/x');
  assert.equal(output(S, 'cat pred po'), '/home/deploy/x.log\n/home/deploy/x.log.1\n');
});

test('log, kterému stojí v cestě složka, logrotate přeskočí nahlas a noc to pozná', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  assert.match(output(S, `ssh vps-03 "mkdir ${LOGS}/server.log.1; sudo logrotate -f /etc/logrotate.d/krypta"`), /přeskočeno: .*server\.log\.1 je složka/);
  assert.equal(logProtected(S, S.hosts['vps-03']), false);
  assert.match(game.goToSleep(S).report.events.at(-1).text, /chybí na: vps-03/);
});

test('log smazaný pod rukama běžící hry žádné pravidlo neotočí', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  output(S, `ssh vps-05 rm ${LOGS}/server.log`);
  assert.equal(logProtected(S, S.hosts['vps-05']), false);
});

test('boss: pravidlo, které při otočení hru zastaví, se nepočítá', () => {
  const S = reach(startOf('boss'), 'rotate');
  rule(S, ['daily', 'rotate 7', 'compress', 'copytruncate', 'postrotate', 'systemctl stop krypta', 'endscript']);
  assert.equal(step(S), 'rotate');
});

for (const [name, damage, reason] of [
  ['složku na místě archivu', `mkdir ${LOGS}/server.log.1`, /leží složka/],
  ['smazaný log', `rm ${LOGS}/server.log`, /na disku nemá jméno/],
]) {
  test(`boss: řešení i popostrčení si poradí na ${name}`, () => {
    const S = reach(startOf('boss'), 'rotate');
    output(S, damage);
    rule(S, ['daily', 'rotate 7', 'compress', 'copytruncate'], 'krypta');
    assert.match(nudge(S), reason);
    solve(S);
    assert.notEqual(step(S), 'rotate');
    run(S, 'exit', `ssh -o StrictHostKeyChecking=accept-new vps-04 "${damage}"`);
    solve(S);
    assert.notEqual(step(S), 'fleet', nudgeOrStep(S));
  });
}

test('boss: řešení kroku fleet opraví i server s rozbitým souborem služby', () => {
  const S = at('boss', 'fleet');
  run(S, `ssh -o StrictHostKeyChecking=accept-new vps-04 "sudo truncate -s 0 ${UNIT}; sudo systemctl daemon-reload; sudo systemctl stop krypta"`);
  solve(S);
  assert.notEqual(step(S), 'fleet', nudgeOrStep(S));
  assert.ok(world.appOf(S.hosts['vps-04']), 'hra na vps-04 zase běží');
});

// ---------------------------------------------------------------- inventář a uložený postup

test('soubor hráče ve složce logs je v inventáři, log hry ne', () => {
  const S = at('m2');
  run(S, 'mkdir logs; echo ahoj > logs/plan.txt', `ssh vps-01 "echo poznamka >> ${LOGS}/server.log"`);
  const names = world.inventory(S).map(({ name }) => name);
  assert.ok(names.includes('plan.txt'));
  assert.ok(!names.includes('server.log'));
});

const saved = (name) => JSON.parse(gunzipSync(readFileSync(new URL(`fixtures/${name}.json.gz`, import.meta.url))).toString());

test('uložení z druhé verze pozná log hry i journal a mise 02 jde dohrát', () => {
  // Skutečné uložení z commitu 37fcb50: mise 02, hráč hledá, proč hra skončila.
  const old = saved('save-v2-mise02');
  old.hosts['vps-01'].journal.push({ t: old.clock, unit: 'moje.service', text: 'Main process exited, code=killed, signal=SIGTERM' });
  for (const line of [`cat ${LOGS}/server.log`, 'sudo journalctl', null]) {
    const S = game.restore(JSON.stringify(old));
    assert.deepEqual([S.mission, step(S), S.v], ['m2', 'why', world.SAVE_VERSION]);
    if (line) output(S, line);
    else solve(S);
    assert.notEqual(step(S), 'why');
    finish(S, 'm2');
  }
});

test('uložení z druhé verze s velkými písmeny v DNS dál najde hru', () => {
  const old = saved('save-v2-mise04');
  old.dns.records = Object.fromEntries(Object.entries(old.dns.records).map(([name, value]) => [name.toUpperCase(), value]));
  old.dns.cache = {};
  assert.ok(world.resolveName(game.restore(JSON.stringify(old)), 'play.krypta.example'));
});

test('uložení rozbité pádem na začátku mise 04 se vrátí před misi a jde dohrát', () => {
  // Skutečné uložení z commitu 37fcb50 po pádu na nginx.conf s listen 22.
  const S = game.restore(JSON.stringify(saved('save-v2-mise04')));
  assert.deepEqual([S.mission, S.stage], ['m4', 'intro']);
  assert.ok(world.traffic(S), 'mapa provozu se nakreslí ještě před začátkem mise');
  game.startMission(S);
  assert.equal(world.traffic(S).backends.length, 10);
  finish(S, 'm4');
});

// ---------------------------------------------------------------- jméno, které v bashi znamená něco jiného

test('prázdné jméno není aktuální složka', () => {
  const S = startOf('m1');
  run(S, 'mkdir -p projekt/dulezite', 'echo prace > projekt/dulezite/plan', 'cd projekt');
  assert.match(run(S, 'rm -rf "$NENI"; chmod 000 ""; cp dulezite/plan ""; ls ""'), /No such file or directory/);
  assert.equal(run(S, '[ -d "" ] || echo neni', 'cat dulezite/plan'), 'neni\nprace\n');
});

test('vlnovku v uvozovkách shell nerozbalí, v přiřazení ano a Ansible si ji rozbalí sám', () => {
  const S = startOf('m1');
  run(S, 'mkdir zaloha', 'echo prace > zaloha/plan');
  assert.match(run(S, 'rm -r "~/zaloha"'), /No such file or directory/);
  assert.equal(run(S, 'export KDE=~/zaloha', 'cat $KDE/plan', 'JINAM=~/zaloha', 'cat $JINAM/plan', 'cd zaloha', 'cd', 'pwd'), 'prace\nprace\n/home/dev\n');
  const T = at('m4', 'playbook');
  run(T, 'cd ~/ansible', 'printf -- "- hosts: vps-01\n  tasks:\n    - shell: { cmd: pwd > kde, chdir: ~/apps }\n" > kde.yml', 'ansible-playbook -i inventory.ini kde.yml');
  assert.equal(run(T, "ssh vps-01 'cat ~/apps/kde'"), '/home/deploy/apps\n');
  run(T, 'printf "[defaults]\\ninventory = ~/ansible/inventory.ini\\nhost_key_checking = False\\n" > ~/ansible/ansible.cfg');
  assert.match(run(T, 'ansible vps-01 -m ping'), /SUCCESS/);
});

test('cd se dvěma složkami nikam nejde, $PWD a $HOSTNAME platí', () => {
  const S = startOf('m1');
  run(S, 'mkdir stary novy', 'echo a > stary/f', 'echo b > f');
  assert.match(run(S, 'cd stary novy && rm f'), /too many arguments/);
  assert.equal(run(S, 'cat stary/f f', 'cd stary', 'cp f $PWD/g', 'cat g', 'echo $HOSTNAME'), 'a\nb\na\nnotebook\n');
});

test('mv a cp nepřepíšou, co samy právě vytvořily', () => {
  for (const command of ['mv', 'cp']) {
    const S = startOf('m1');
    run(S, 'mkdir a b cil', 'echo prvni > a/x; echo druhy > b/x');
    assert.match(run(S, `${command} a/x b/x cil/`), /will not overwrite just-created/);
    assert.equal(run(S, 'cat cil/x b/x'), 'prvni\ndruhy\n');
  }
});

test('přesměrování do proměnné s mezerou nic nepřepíše', () => {
  const S = startOf('m1');
  run(S, 'F="moje poznamky"', 'echo stare > "moje poznamky"');
  assert.match(run(S, 'echo nove > $F'), /\$F: ambiguous redirect/);
  assert.equal(run(S, 'cat "moje poznamky"', 'echo nove > "$F"', 'cat "moje poznamky"'), 'stare\nnove\n');
});

test('program puštěný přes nohup přežije, že si smaže nohup.out', () => {
  const S = startOf('m1');
  assert.doesNotThrow(() => run(S, 'nohup bash -c "rm nohup.out; echo ahoj"'));
  assert.equal(run(S, 'pwd'), '/home/dev\n');
});

test('cd -- složka vejde do té složky, ne do složky jménem --', () => {
  const S = startOf('m1');
  run(S, 'mkdir -- -- nova', 'echo A > ./--/plan', 'echo B > nova/plan');
  assert.equal(run(S, 'cd -- nova && rm plan; pwd', 'cat /home/dev/--/plan', 'cd -- -- && pwd'), '/home/dev/nova\nA\nbash: cd: --: No such file or directory\n');
  assert.equal(run(S, 'cd --', 'pwd', 'cd -- --', 'pwd', 'cd -- -'), '/home/dev\n/home/dev/--\n/home/dev\n');
  assert.match(run(S, 'cd -- nova --'), /too many arguments/);
});

test('mkdir -p -m nesáhne na práva složky, která už byla', () => {
  const S = startOf('m1');
  const prava = () => run(S, 'ls -ld /home /home/dev');
  const puvodni = prava();
  run(S, 'mkdir -p -m 777 x/../..', 'mkdir -p -m 777 y/.. /home');
  assert.equal(prava(), puvodni);
  run(S, 'mkdir -p -m 700 z/../tajne');
  assert.match(run(S, 'ls -ld tajne', 'ls -ld z'), /^drwx------.*tajne\/\ndrwxr-xr-x.*z\/\n$/);
});

test('hvězdička funguje v proměnné, uprostřed cesty i s množinou, v uvozovkách je to obyčejný znak', () => {
  const S = startOf('m1');
  run(S, 'mkdir -p t/d/s t/e/s', 'cd t', 'touch a b "*zaloha" "c[1]"');
  const cases = {
    'D=~/t; echo $D/*': '/home/dev/t/*zaloha /home/dev/t/a /home/dev/t/b /home/dev/t/c[1] /home/dev/t/d /home/dev/t/e', 'X=[ab]; echo $X "$X"': 'a b [ab]',
    'echo */s ./*/s': 'd/s e/s ./d/s ./e/s', 'echo */': 'd/ e/', 'echo "*"* \\**': '*zaloha *zaloha', 'echo "c["*': 'c[1]', 'echo [!a-b]': 'd e', 'echo nic* "a"*': 'nic* a', 'echo [ab \\[ab]': '[ab [ab]',
    'echo ["!"1] [a"-"b]': '[!1] a b', 'echo [[:constructor:]]': '[[:constructor:]]', 'X=x; echo "$X""a"': 'xa',
  };
  for (const [command, expected] of Object.entries(cases)) assert.equal(run(S, command), `${expected}\n`, command);
});

test('co se nastaví v rouře, ven z ní neuteče', () => {
  const S = startOf('m1');
  assert.equal(run(S, 'CIL=stary; echo x | CIL=novy; echo $CIL', 'for i in 1 2; do CIL=$i; done | cat; echo $CIL', 'export Y=1 | cat; echo "[$Y]"'), 'stary\nstary\n[]\n');
});

test('grep a sed čtou vzor jako skutečné, ne jako JavaScript', () => {
  const S = startOf('m1');
  const cases = {
    "echo '$TTL 300' | sed 's/$TTL 300/$TTL 60/'": '$TTL 60', "echo '$5' | grep '$5'": '$5', "echo 'port=1 report' | sed 's/\\<port\\>/X/g'": 'X=1 report', "echo 'a  ' | sed 's/ *$/;/g'": 'a;',
    "echo a | sed 's/^/\\t/'": '\ta', "echo 'a*b' | sed 's/a*b/x/'": 'a*x', "echo '*b' | sed 's/*b/x/'": 'x', "echo 'a^b' | grep 'a^b'": 'a^b', "echo 'x]' | sed 's/[]]/;/'": 'x;', "echo aab | sed -E 's/(a)\\1/<&>/'": '<aa>b',
    "echo 'a\\b' | grep -c '[\\]'": '1', "echo 'ab1' | sed 's/[[:digit:]]/x/'": 'abx', "echo 'a+b' | sed 's/a+b/x/'": 'x',
    "echo abc | sed -E 's/a|ab/x/'": 'xc', "echo abc | grep -oE 'b|bc'": 'bc', "echo aaa | sed 's/a\\{,2\\}/x/'": 'xa', "echo | grep -c '^$'": '1',
  };
  for (const [command, expected] of Object.entries(cases)) assert.equal(run(S, command), `${expected}\n`, command);
  assert.match(run(S, "echo a | sed 's/a/\\U&/'"), /simulátor umí jen nahrazení/);
  for (const bad of ["sed -i 's/a/\\1/' f", "sed -i 's/\\(a\\)/\\2/' f", "sed -i 's/[[:toString:]]/x/' f", "sed -i 's/a\\{2}/X/' f", "sed -i 's/\\(a\\1\\)/X/' f", "sed -i 's/a/X/gg' f", "sed -E -i 's/a|(b)|\\1/X/' f"]) assert.match(run(S, 'echo aa > f', `${bad} && echo proslo`, 'cat f'), /^sed: [^]*\naa\n$/, bad);
});

test('sed s prázdným vzorem soubor nechá být', () => {
  const S = startOf('m1');
  run(S, 'echo a > f');
  assert.match(run(S, 'sed -i "s/$NIC/x/" f; echo $?'), /no previous regular expression\n1\n$/);
  assert.equal(run(S, 'cat f'), 'a\n');
});

test('složku .. mv nepřesune a cp z ní vezme obsah', () => {
  const S = startOf('m1');
  run(S, 'mkdir -p a/b c', 'echo x > a/f', 'cd a/b');
  assert.match(run(S, 'mv .. ../../c/a'), /Device or resource busy/);
  assert.equal(run(S, 'cd', 'cp -r a/b/.. c', 'cat c/f'), 'x\n');
});

test('příkaz, který ve skutečnosti selže, selže i tady, takže && nepokračuje', () => {
  const S = startOf('m1');
  for (const command of ['cd -', 'mkdir -p "$NIC"', '[ "$NIC" -eq 0 ]', '[ abc -ne 0 ]', 'mkdir z; cd z; rmdir ../z; mkdir -p nova', 'git clone https://git.example.com/krypta/server.git']) assert.doesNotMatch(run(S, `${command} && echo pokracuje`), /pokracuje/, command);
});

test('cat a echo zapíšou přesně to, co skutečné', () => {
  const S = startOf('m1');
  assert.equal(run(S, 'echo ahoj | wc -c -', 'echo A | cat - -'), '5 -\nA\n');
  run(S, 'echo b > b', 'echo a | cat - b > n', 'echo -n x > x', 'cat x x > dve', 'echo -ne "1\\n2\\n" > e');
  assert.deepEqual(['n', 'dve', 'e'].map((name) => S.hosts.notebook.fs[`/home/dev/${name}`].c), ['a\nb\n', 'xx', '1\n2\n']);
});

test('sed a grep berou nejdelší shodu, česká písmena i oddělovač ve vzoru a co neumí, odmítnou beze změny souboru', () => {
  const S = startOf('m1');
  const cases = {
    "echo 'a b a|b' | sed 's|a\\|b|X|g'": 'a b X', "echo 'a b a|b' | sed -E 's|a\\|b|X|g'": 'X X X|X', "echo a,b | sed 's,a\\,b,X,'": 'X',
    "echo kůň | sed 's/[^[:alpha:]]//g'": 'kůň', "echo 'Kůň 1' | sed 's/\\w/x/g'": 'xxx x', "echo 'kůň' | grep -ow '[[:lower:]]*'": 'kůň', "echo 'ŮŇ' | grep -ic 'ůň'": '1',
    "echo xabcabcd | grep -oE '(abc|abcabcd)'": 'abcabcd', "echo aabb | sed -E 's/(a|b)+/<\\1>/'": '<b>', "echo ab | sed -E 's/(a?)(ab)?/<\\1,\\2>/'": '<,ab>',
    "echo abab-abab | sed -E 's/(ab)+\\1/x/g'": 'x-x', "echo '10.0.0.1 x' | grep -oE '([0-9]{1,3}\\.){3}[0-9]{1,3}'": '10.0.0.1',
  };
  for (const [command, wanted] of Object.entries(cases)) assert.equal(run(S, command), `${wanted}\n`, command);
  // Platný zápis, který simulátor neumí: řekne to a soubor nechá být.
  for (const limit of ["sed -E -i 's/a+?/x/' f", "sed -i 's/[a-ž]/x/' f", "sed -i 's/[[=a=]]/x/' f"]) assert.match(run(S, 'echo aa > f', `${limit} && echo proslo`, 'cat f'), /^sed: tenhle vzor simulátor nevezme: [^\n]+\naa\n$/, limit);
  assert.equal(run(S, 'grep -e a -e b f'), "simulátor: grep bere jen jedno -e, víc možností napiš grep -E 'jedna|druhá'\n");
  assert.equal(run(S, 'mkdir d; cd d; touch 1 a g; echo [![:xdigit:]] [[:punct:]]; cd'), 'g [[:punct:]]\n');
});

test('hledání podle vzoru ani na dlouhém řádku hru nezdrží', () => {
  const S = startOf('m1');
  const long = 'a'.repeat(4000);
  const started = performance.now();
  assert.equal(run(S, `echo ${long} | sed -E "s/(a)/b/g" | wc -c`, `echo ${long} | grep -cE '(a*)*b'`), '4001\n0\n');
  assert.ok(performance.now() - started < 2000);
  assert.match(run(S, `echo ${long} | grep -c '\\(.*\\)\\1b'`), /^grep: tenhle vzor simulátor nevezme: na tak dlouhém textu/);
});

test('chmod +w nedá zápis všem a chmod -R se do zavřené složky nedostane', () => {
  const S = startOf('m1');
  const mode = (name) => S.hosts.notebook.fs[`/home/dev/${name}`].m.toString(8);
  run(S, 'touch f', 'chmod +w f', 'mkdir d', 'touch d/x');
  assert.equal(mode('f'), '644');
  assert.match(run(S, 'chmod -R 600 d'), /Permission denied/);
  assert.deepEqual([mode('d'), mode('d/x')], ['600', '644']);
  run(S, 'mkdir -p a/b', 'touch a/b/plan', 'chmod 600 a/b/plan', 'chmod -R 666 a');
  assert.deepEqual([mode('a'), mode('a/b'), mode('a/b/plan')], ['666', '755', '600']);
});

test('jména vlastností JavaScriptu a /dev/null žádný příkaz neshodí', () => {
  const S = at('m4', 'release');
  for (const command of ['curl constructor', 'curl toString', 'sudo chmod 666 /dev/null', 'sudo chown dev /dev/null', 'cd ~/krypta-server; git toString -x', "ssh vps-01 'sudo logrotate /dev/null'"]) assert.doesNotThrow(() => run(S, command), command);
});

// ---------------------------------------------------------------- git

test('git reset --hard s cestou odmítne a práci nechá, jako skutečný Git', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'echo prace > VERSION');
  for (const cesta of ['-- HEAD', 'HEAD -- VERSION', '-- VERSION']) assert.match(run(S, `git reset --hard ${cesta}`), /nic se nezměnilo/, cesta);
  assert.equal(run(S, 'cat VERSION'), 'prace\n');
  assert.match(run(S, 'git reset --hard --'), /^HEAD is now at/);
});

test('git reset --hard vrátí programu spustitelnost, i když se jeho obsah nezměnil', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'chmod -x krypta-server', 'git reset --hard');
  assert.match(run(S, 'ls -l krypta-server'), /^-rwxr-xr-x/);
  run(S, 'chmod +x VERSION', 'git reset --hard');
  assert.match(run(S, 'ls -l VERSION'), /^-rw-r--r--/);
  // Co má v commitu právo ke spuštění, tomu ho reset nechá.
  run(S, 'echo ls > nasad.sh', 'chmod +x nasad.sh', 'git add nasad.sh', 'git commit -m skript', 'echo pwd > nasad.sh', 'git reset --hard');
  assert.match(run(S, 'ls -l nasad.sh', 'cat nasad.sh'), /^-rwxr-xr-x[^]*\nls\n$/);
  run(S, 'git push', "ssh vps-01 'cd ~/apps/server && git pull'", 'cd', 'git clone https://git.example.com/krypta/server.git kopie');
  assert.match(run(S, 'ls -l kopie/nasad.sh', "ssh vps-01 'ls -l apps/server/nasad.sh'"), /^-rwxr-xr-x[^]*\n-rwxr-xr-x/);
});

test('git nese právo ke spuštění od git add až na server, i když se mezitím soubor na disku změní', () => {
  const S = at('m4', 'release');
  const server = (command) => `ssh vps-01 'cd ~/apps/server && ${command}'`;
  run(S, 'cd ~/krypta-server', 'echo ls > x', 'chmod +x x', 'git add x', 'rm x', 'git commit -m a', 'git restore x', 'git push', server('git pull'));
  assert.match(run(S, 'ls -l x', server('ls -l x')), /^-rwxr-xr-x[^]*\n-rwxr-xr-x/, 'commit bere právo z git add, restore ho vrátí');
  run(S, 'echo pwd > x', 'chmod -x x', 'git add x', 'git commit -m b', 'git push');
  assert.match(run(S, server('git pull && ./x')), /Permission denied/, 'odebrané právo platí i po stažení');
  assert.match(run(S, 'chmod +x x', 'git add x', 'git diff --cached', 'git commit -m "jen prava"', 'git push', server('git pull && ./x')), /old mode 100644\nnew mode 100755\n[^]*\n\/home\/deploy\/apps\/server\n$/, 'samotná změna práv');
  assert.match(run(S, 'chmod -x x', 'git add x', 'git restore --staged --worktree x', 'ls -l x'), /^-rwxr-xr-x/);
  reach(S, 'playbook');
  assert.match(run(S, 'cd', 'git clone https://git.example.com/krypta/server.git kopie', 'ls -l kopie/x'), /-rwxr-xr-x/, 'cizí hotfix práva ostatních souborů nechá být');
});

test('stažení nové verze nesebere serveru právo, které si hráč přidal sám', () => {
  const S = at('m4', 'release');
  run(S, "ssh vps-01 'chmod +x ~/apps/server/VERSION'", 'cd ~/krypta-server', 'git add .', 'git commit -m a', 'git push');
  assert.match(run(S, "ssh vps-01 'cd ~/apps/server && git pull && ls -l VERSION'"), /\n-rwxr-xr-x/);
});

test('git add ignorovanou složku odmítne, ať je v ní souborů kolik chce, a zbytek přidá', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'git restore .', 'mkdir logs');
  const refused = 'The following paths are ignored by one of your .gitignore files:\nlogs\n1\n';
  for (const file of ['a', 'b', 'c']) assert.equal(run(S, 'git add logs; echo $?', `touch logs/${file}`), refused, file);
  assert.equal(run(S, 'touch novy', 'git add logs/a novy; echo $?', 'git status -s'), `${refused}A  novy\n`);
});

test('.gitignore platí hned po zápisu a umí hvězdičku, složku i výjimku', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'git restore .', 'printf "# tajné\\n*.env\\n/koren\\n!ukazka.env\\n" >> .gitignore', 'mkdir -p x logs', 'touch a.env x/b.env ukazka.env koren x/koren logs/novy', 'git add .');
  assert.equal(run(S, 'git status -s'), 'M  .gitignore\nA  ukazka.env\nA  x/koren\n');
  run(S, 'git reset --hard', 'printf "**/*.tmp\\n!logs/plan\\n" >> .gitignore', 'mkdir -p a/b', 'touch logs/plan x.tmp a/b/y.tmp', 'git add .');
  assert.doesNotMatch(run(S, 'git status -s'), /plan|tmp/);
});

/** Dva klony téhož repozitáře v domovské složce: v A pracuje kolega, v B hráč. */
function twoClones() {
  const S = at('m4', 'release');
  run(S, 'cd ~', 'U=https://git.example.com/krypta/server.git; git clone $U A; git clone $U B');
  return S;
}

test('git add . před stažením cizí změny ji potom nevrátí zpátky: ani obsah, ani právo ke spuštění', () => {
  const S = twoClones();
  run(S, 'cd ~/B', 'cp VERSION ../puvodni', 'echo z > VERSION', 'git add .', 'cp ../puvodni VERSION', 'git add .');
  run(S, 'cd ~/A', 'echo 9 > VERSION', 'chmod +x start.sh', 'git add .', 'git commit -m kolega', 'git push');
  run(S, 'cd ~/B', 'git pull');
  assert.equal(run(S, 'git status -s'), '');
  run(S, 'echo n > novy', 'git add novy', 'git commit -m hrac', 'git push', 'cd ~/A', 'git pull');
  assert.equal(run(S, 'cat VERSION; [ -x start.sh ] && echo jde; cat novy'), '9\njde\nn\n');
});

test('po odmítnutém git pull vrátí git reset --hard origin/main verzi ze serveru, ne tu starou', () => {
  const S = twoClones();
  run(S, 'cd ~/A', 'echo 9 > VERSION', 'git commit -am 9', 'git push', 'cd ~/B', 'echo 8 > VERSION', 'git commit -am 8');
  assert.match(run(S, 'git pull'), /Not possible to fast-forward/);
  const saved = game.restore(game.serialize(S));
  assert.equal(run(saved, 'git reset --hard origin/main >/dev/null; cat VERSION; git status -s'), '9\n');
  assert.match(run(saved, 'git pull'), /Already up to date/);
});

test('git push z klonu, který zaostává, neprojde, i když nemá co poslat', () => {
  const S = twoClones();
  assert.match(run(S, 'cd ~/B', 'git push; echo $?'), /Everything up-to-date\n0/);
  assert.match(run(S, 'cd ~/A', 'echo 9 > VERSION', 'git commit -am 9', 'git push', 'cd ~/B', 'git push; echo $?').split('main -> main\n').at(-1), /rejected[\s\S]*\n1\n$/);
});

test('git restore --staged --worktree odstraní soubor, který v commitu není', () => {
  const S = twoClones();
  assert.match(run(S, 'cd ~/A', 'echo a > novy', 'git add novy', 'git restore --staged --worktree novy', 'ls novy'), /No such file/);
});

test('uložený postup, kde první commit nemá číslo verze, hra odmítne', () => {
  const save = JSON.parse(game.serialize(at('m4', 'release')));
  assert.ok(game.restore(JSON.stringify(save)));
  delete save.remote.commits[0].files.VERSION;
  assert.equal(game.restore(JSON.stringify(save)), null);
});

for (const [mission, stuck, command] of [
  ['m4', 'release', 'chmod -R 644 ~/krypta-server'],
  ['m4', 'release', 'chmod 000 ~/krypta-server/VERSION'],
  ['m4', 'release', 'chmod 000 ~/krypta-server/.git'],
  ['m2', 'look', "ssh vps-01 'chmod -R 644 ~/apps/server'"],
  ['m2', 'look', "ssh vps-01 'chmod 000 ~/apps'"],
  ['m4', 'manual', "ssh vps-03 'chmod -R 644 ~/apps/server'"],
]) test(`nápověda otevře složku, kterou si hráč zavřel: ${command}`, () => {
  const S = at(mission, stuck);
  run(S, command);
  finish(S, mission);
  assert.equal(S.stage, 'done');
});

test('vzory v grep a sed: jednoduchá množina, lomítko v množině a první možnost, která projde', () => {
  const S = startOf('m1');
  assert.match(run(S, "echo 'Restart=on-failure' | sed 's/[:space:]*$//'; echo $?"), /\[\[:space:\]\][\s\S]*\n1\n$/);
  assert.match(run(S, "echo a | grep '[:alpha:]'; echo $?"), /\n2\n$/);
  assert.equal(run(S, "echo 'a:b' | sed 's/[:a]/X/g'"), 'XXb\n');
  assert.equal(run(S, "echo anb | sed 's/[\\\\n]/X/g'"), 'aXb\n');
  assert.equal(run(S, "echo 'https://x' | sed -E 's#(http|https)(s?)://#\\1|\\2|#'"), 'http|s|x\n');
  assert.equal(run(S, "echo aaaa | sed -E 's/(a|aa)*/<\\1>/'"), '<a>\n');
  assert.equal(run(S, "echo ab | sed -E 's/((a)|b)*/<\\1,\\2>/'"), '<b,a>\n');
});

test('sed nevezme konec řádku uvnitř nahrazení, nic nezmění a soubory bez konce řádku neslepí', () => {
  const S = startOf('m1');
  run(S, "printf 'a\\nb\\n' > k", 'echo K > cil');
  assert.match(run(S, 'sed -i "s/K/$(cat k)/" cil; echo $?'), /\n1\n$/);
  assert.equal(run(S, 'cat cil'), 'K\n');
  run(S, 'printf foo > b', 'echo foo > c');
  assert.equal(run(S, "sed 's/x/y/' b c"), 'foo\nfoo\n');
  assert.match(run(S, "sed 's/a/b/' neni; echo $?"), /\n2\n$/);
});

test('grep: víc -e odmítne, chybějící soubor je kód 2 a cesty u -r píše tak, jak je hráč zadal', () => {
  const S = startOf('m1');
  run(S, 'mkdir -p d/e', 'echo foo > d/e/a', 'echo foo > c');
  assert.match(run(S, "printf 'white\\ngreen\\n' | grep -ewhite -egreen"), /jen jedno -e/);
  assert.match(run(S, 'grep foo c neni; echo $?'), /c:foo\n2\n$/);
  assert.match(run(S, 'grep nic c neni; echo $?'), /\n2\n$/);
  assert.equal(run(S, 'grep -r foo d; grep -r foo ./d/; grep -r foo c d; cd d; grep -r foo; cd ..'), 'd/e/a:foo\n./d/e/a:foo\nc:foo\nd/e/a:foo\ne/a:foo\n');
  assert.equal(run(S, 'grep -A1 foo c d/e/a'), 'c:foo\n--\nd/e/a:foo\n');
  assert.equal(run(S, 'grep -H -h foo c; grep -h -H foo c'), 'foo\nc:foo\n');
});

test('git restore, kterému stojí v cestě zavřená složka, nechá připravený obsah být', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'mkdir d', 'echo puvodni > d/x', 'echo druhy > y', 'git add d/x y', 'echo nove > d/x', 'chmod 555 d');
  assert.match(run(S, 'git restore -SW y d/x; echo $?'), /unable to create file d\/x: Permission denied\n1\n$/);
  assert.equal(run(S, 'cat y'), 'druhy\n');
  assert.equal(run(S, 'chmod 755 d', 'git restore d/x', 'cat d/x'), 'puvodni\n');
});

test('git add ani commit -a nezjistí nic o souboru v zavřené složce, nečitelný soubor odmítnou', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'mkdir d', 'echo pwd > d/x', 'git add .', 'git commit -m a', 'sudo chmod +x d/x', 'sudo chown root d', 'sudo chmod 700 d');
  assert.match(run(S, 'git add d; echo $?; git diff --cached; git commit -am b; git status -s'), /could not open directory 'd\/'[\s\S]*\n0\nd\/x: Permission denied\nOn branch main\nno changes added to commit/);
  assert.match(run(S, 'chmod 000 VERSION', 'git add VERSION; echo $?'), /open\("VERSION"\): Permission denied[\s\S]*\n128\n$/);
});

test('git pull nevrátí právo ke spuštění, které hráč na serveru odebral', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'echo pwd > x', 'chmod +x x', 'git add x', 'git commit -m a', 'git push', 'ssh vps-01 "cd apps/server && git pull && chmod -x x krypta-server"');
  run(S, 'echo echo bezi > x', 'git commit -am b', 'git push');
  assert.match(run(S, 'ssh vps-01 "cd apps/server; git status -s; git diff; git pull; ./x"'), /^ M x\n[\s\S]*old mode 100755\nnew mode 100644\nerror: Your local changes[\s\S]*\tx\n[\s\S]*x: Permission denied\n$/);
  assert.match(run(S, 'ssh vps-01 "cd apps/server; git restore x; git pull; ./x; ls -l krypta-server"'), /\nbezi\n-rw-r--r-- /);
});

test('git status po odmítnutém stažení řekne, že větev zaostává', () => {
  const S = twoClones();
  run(S, 'cd ~/A', 'echo 9 > VERSION', 'git commit -am 9', 'git push', 'cd ~/B', 'echo 2 > VERSION', 'git pull');
  assert.match(run(S, 'git status'), /is behind 'origin\/main' by 1 commit/);
  assert.match(run(S, 'git commit -am 2', 'git status'), /have diverged,\nand have 1 and 1 different/);
  assert.match(run(S, 'git reset --hard origin/main', 'git status'), /up to date with 'origin\/main'/);
});

test('git diff HEAD ukáže i připravenou změnu samotného práva ke spuštění', () => {
  const S = twoClones();
  const wanted = 'diff --git a/start.sh b/start.sh\nold mode 100644\nnew mode 100755\n';
  run(S, 'cd ~/A', 'chmod +x start.sh', 'git add start.sh');
  assert.deepEqual(['git diff --cached', 'git diff HEAD', 'git diff'].map((line) => run(S, line)), [wanted, wanted, '']);
});

test('sed -i odmítne vzor dřív, než přepíše první soubor', () => {
  const S = startOf('m1');
  run(S, 'echo aab > a', `echo ${'a'.repeat(2000)} > b`);
  assert.match(run(S, 'sed -i.bak "s/\\(.*\\)\\1b/X/" a b; echo $?'), /moc dlouho[\s\S]*\n1\n$/);
  assert.equal(run(S, 'cat a a.bak'), 'cat: a.bak: No such file or directory\naab\n');
  assert.equal(run(S, 'echo a > c', 'sed -i s/a/aa/ c c', 'cat c'), 'aaa\n');
});

test('pojmenované množiny berou stejné znaky jako Linux, i mezery a písmena z Unicode', () => {
  const S = startOf('m1');
  run(S, 'mkdir d', 'cd d', 'touch "x\u2003" "x\u00a0" xa');
  assert.equal(run(S, 'rm x[![:space:]]', 'ls -1'), 'x\u2003\n');
  for (const [name, yes, no] of [
    ['alpha', 'ažⅧ', '²·1 \u00a0'], ['space', ' \u2003\u3000', '\u00a0\u2007a'], ['punct', '.²½😀\u00a0', 'aⅧ1 \u2003'], ['upper', 'AŽⅧ', 'až1'], ['lower', 'ažⅷ', 'AŽ1'],
  ]) assert.equal(run(S, `echo '${yes}${no}' | sed 's/[^[:${name}:]]//g'`), `${yes}\n`, name);
});

test('nápověda píše cestu se zvláštními znaky jako jeden parametr a hru jde celou dohrát', () => {
  for (const folder of ['moje hra', "kuba's", 'a$b & "c"', 'a[1]{#', 'a: b']) {
    const S = startOf('m1');
    solve(S);
    const name = `'${folder.replaceAll("'", "'\\''")}'`;
    run(S, 'mkdir apps', `git clone https://git.example.com/krypta/server.git apps/${name}`, 'touch hra', `chmod 000 hra apps/${name}`);
    solve(S);
    assert.equal(S.hosts['vps-01'].fs['/home/deploy/hra'].m, 0, folder);
    finish(S, 'boss');
    assert.equal(S.stage, 'done', folder);
    assert.ok(Object.keys(S.hosts['vps-01'].git).includes(`/home/deploy/apps/${folder}`), folder);
  }
});

test('grep snese vzor s mnoha skupinami, prázdnou složku nečte jako rouru a nečitelné soubory ohlásí', () => {
  const S = startOf('m1');
  assert.equal(run(S, `echo ${'ab'.repeat(20)} | grep -cE "${'(a|b)'.repeat(40)}"`), '1\n');
  assert.equal(run(S, 'mkdir d', 'echo foo | grep -r foo d; echo $?'), '1\n');
  assert.equal(run(S, 'echo foo > d/a', 'echo foo > d/b', 'mkdir d/z', 'chmod 000 d/b d/z', 'grep -r foo d; echo $?'), 'grep: d/z: Permission denied\ngrep: d/b: Permission denied\nd/a:foo\n2\n');
});

test('grep: -e bez hodnoty je chyba a vstup z roury má jméno', () => {
  const S = startOf('m1');
  assert.match(run(S, 'echo x > f', 'grep x f -e; echo $?'), /requires an argument -- 'e'\n2\n$/);
  assert.equal(run(S, 'echo x | grep -H x; echo x | grep -l x; echo x | grep x f -'), '(standard input):x\n(standard input)\nf:x\n(standard input):x\n');
});

test('nečitelný soubor, který git nesleduje, nezastaví git add . a krok s vydáním jde splnit', () => {
  for (const [file, ...lines] of [
    ['config.ini', 'echo "port = 8080" > config.ini', 'chmod 600 config.ini', 'sudo chown root config.ini'],
    ['README.md', 'chmod 600 README.md', 'sudo chown root README.md'],
    ['VERSION', 'echo 1 > VERSION', 'sudo chown root VERSION'],
  ]) {
    const S = at('m4', 'release');
    run(S, 'cd ~/krypta-server', ...lines);
    if (file === 'config.ini') assert.equal(run(S, 'git add .; echo $?; git add -A ./; echo $?'), '0\n0\n');
    solve(S);
    assert.notEqual(step(S), 'release', file);
  }
});

test('git diff neukáže obsah souboru ze zavřené složky, ale soubor ve složce, do které se dá jen vstoupit, git přidá', () => {
  const S = twoClones();
  run(S, 'cd ~/A', 'mkdir k', 'echo tajne > k/a', 'git add k', 'git commit -m k', 'echo nove > k/a', 'chmod 000 k');
  for (const line of ['git diff', 'git diff HEAD', 'git diff k/a']) assert.equal(run(S, line), 'k/a: Permission denied\n', line);
  assert.match(run(S, 'chmod 311 k', 'git add k/a; echo $?; git diff --cached'), /\n0\ndiff --git a\/k\/a b\/k\/a\n-tajne\n\+nove\n$/);
});

test('git restore: připravené smazání není známý soubor a nezměněný soubor v zamčené složce nevadí', () => {
  const S = twoClones();
  assert.match(run(S, 'cd ~/A', 'rm README.md', 'git add .', 'git restore README.md; echo $?'), /did not match any file\(s\) known to git\n1\n$/);
  assert.equal(run(S, 'git restore --staged README.md && git restore README.md; echo $?; ls README.md'), '0\nREADME.md\n');
  run(S, 'mkdir docs', 'echo a > docs/a', 'git add docs', 'git commit -m d', 'echo x > CHANGELOG.md', 'chmod a-w docs');
  assert.equal(run(S, 'git restore .; echo $?; git status -s'), '0\n');
});

test('sed -i na /dev/null nespadne, grep -s mlčí a --color neschová -e bez hodnoty', () => {
  const S = startOf('m1');
  assert.equal(run(S, 'echo x > f', "sed -i 's/x/y/' f /dev/null", 'cat f'), 'y\n');
  assert.equal(run(S, 'mkdir d', 'echo y > d/a', 'echo y > d/b', 'chmod 000 d/b', 'grep -rs y d; echo $?; grep -s y neni; echo $?'), 'd/a:y\n2\n2\n');
  assert.match(run(S, 'grep --color y f -e; echo $?'), /requires an argument -- 'e'\n2\n$/);
});

test('hvězdičky berou emoji jako jeden znak', () => {
  const S = startOf('m1');
  assert.equal(run(S, 'mkdir d', 'cd d', "touch '😀.txt' ab.txt", 'ls ?.txt'), '😀.txt\n');
  assert.equal(run(S, 'rm [!😀]*', 'ls'), '😀.txt\n');
});

test('po přejmenování logu poradí nápověda restart hry a pravidlo pak platí', () => {
  for (const line of ['cd ~/apps/server/logs; mv server.log server.log.old', 'mv ~/apps/server/logs/server.log ~/server.log']) {
    const S = at('boss', 'rotate');
    while (S.shell.length > 1) run(S, 'exit');
    run(S, `ssh vps-03 '${line}'`);
    assert.match(game.currentStep(S).solution(S).map(({ cmd }) => cmd).join('\n'), /systemctl restart krypta/);
    solve(S);
    assert.notEqual(step(S), 'rotate', line);
  }
});

test('službu se jménem, které systemd nevezme, nejde zapnout a mise jde dohrát', () => {
  const S = at('m2', 'service');
  run(S, 'ssh vps-01', "printf '[Service]\\nUser=deploy\\nWorkingDirectory=/home/deploy/apps/server\\nExecStart=/home/deploy/apps/server/krypta-server\\n[Install]\\nWantedBy=multi-user.target\\n' | sudo tee '/etc/systemd/system/moje hra.service'", 'sudo systemctl daemon-reload');
  assert.match(run(S, "sudo systemctl enable --now 'moje hra'; echo $?"), /Invalid unit name "moje hra\.service"[\s\S]*does not exist\.\n1\n$/);
  finish(S, 'm2');
  assert.equal(S.stage, 'done');
});

test('git add nechá připravený obsah ze zavřené složky, i když soubor na disku už není', () => {
  const S = twoClones();
  run(S, 'cd ~/A', 'mkdir d', 'echo jedna > d/x', 'echo dva > d/y', 'git add d', 'echo nove > d/x', 'rm d/y', 'chmod 000 d');
  for (const line of ['git add d', 'git add .', 'git add -A', 'git add -u', 'git add d/y']) run(S, line);
  assert.equal(run(S, 'chmod 755 d', 'git restore d', 'cat d/x d/y'), 'jedna\ndva\n');
});

test('sed -i se povede celý, nebo nezmění nic, ani když odmítne vzor až na vlastní záloze', () => {
  const S = startOf('m1');
  run(S, 'echo aab > a', 'echo aab > b', 'echo stara > b.bak', 'chmod 444 b.bak');
  const before = JSON.stringify(S.hosts.notebook.fs);
  for (const files of ['a a.bak a.bak', 'a b.bak b a.bak a']) {
    assert.match(run(S, `sed -i.bak "s/\\(.*\\)\\1b/${'a'.repeat(2000)}/" ${files}; echo $?`), /simulátor nevezme[^\n]*\n1\n$/, files);
    assert.equal(JSON.stringify(S.hosts.notebook.fs), before, files);
  }
  assert.equal(run(S, 'sed -i.bak s/a/x/ a a.bak', 'cat a a.bak a.bak.bak'), 'xab\nxab\naab\n');
});

test('nápověda otevře jen složku, kterou hráč zavřel, i když má mezeru na konci', () => {
  for (const folder of ['moje hra ', "a' ' ", 'a\\ ', ' b']) {
    const S = startOf('m1');
    solve(S);
    const q = (name) => `'${name.replaceAll("'", "'\\''")}'`;
    const others = [...new Set([folder.trim(), folder.trimEnd()])].filter((name) => name !== folder);
    run(S, 'mkdir apps', 'cd apps', `git clone https://git.example.com/krypta/server.git ${q(folder)}`, `touch ${others.map(q).join(' ')}`, `chmod 000 ${[folder, ...others].map(q).join(' ')}`);
    const { fs } = S.hosts['vps-01'];
    run(S, game.currentStep(S).solution(S)[0].cmd);
    assert.equal(fs[`/home/deploy/apps/${folder}`].m & 0o700, 0o700, folder);
    for (const name of others) assert.equal(fs[`/home/deploy/apps/${name}`].m, 0, `${folder}: ${name}`);
  }
});

test('mezera za zpětným lomítkem na konci řádku patří ke slovu', () => {
  const S = startOf('m1');
  assert.equal(run(S, 'mkdir d', 'cd d', 'touch a\\ ', 'touch b\\\\   ', 'ls -Q 2>/dev/null; for f in *; do echo "[$f]"; done').split('\n').filter((line) => line.startsWith('[')).join(), '[a ],[b\\]');
});

test('sed -i s příponou při odmítnutém zápisu nepřepíše starší zálohu', () => {
  const S = startOf('m1');
  assert.equal(run(S, 'echo A > a', 'echo STARA > a.bak', 'chmod 444 a', 'sed -i.bak s/A/B/ a; echo $?', 'cat a a.bak'), 'sed: a: Permission denied\n2\nA\nSTARA\n');
  assert.equal(run(S, 'chmod 644 a', 'chmod 444 a.bak', 'sed -i.bak s/A/B/ a; echo $?', 'cat a a.bak'), 'sed: a: Permission denied\n2\nA\nSTARA\n');
  // Ostatní soubory z příkazu se upraví a nezapsaná záloha po sobě nic nenechá.
  assert.equal(run(S, 'rm -f a.bak', 'chmod 444 a', 'echo A > c', 'sed -i.bak s/A/B/ a c', 'cat a c c.bak; ls a.bak'), "sed: a: Permission denied\nA\nB\nA\nls: cannot access 'a.bak': No such file or directory\n");
});

test('grep -r bez složky čte i soubor pojmenovaný pomlčkou, a pomlčka od hráče je pořád roura', () => {
  const S = startOf('m1');
  run(S, 'mkdir d', 'cd d', 'echo foo > ./-');
  assert.equal(run(S, 'grep -r foo; echo $?', 'grep -rl foo', 'grep -r foo .', 'echo foo | grep -r foo -'), '-:foo\n0\n-\n./-:foo\nfoo\n');
});

test('git status o souborech v zavřené složce neřekne nic', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'mkdir d', 'echo a > d/x', 'echo b > d/y', 'git add .', 'git commit -m a', 'echo c > d/x', 'rm d/y', 'chmod 000 d', 'echo z >> CHANGELOG.md');
  assert.equal(run(S, 'git status -s'), "d/x: Permission denied\nd/y: Permission denied\nwarning: could not open directory 'd/': Permission denied\n M CHANGELOG.md\n");
  assert.equal(run(S, 'chmod 755 d', 'git status -s'), ' M CHANGELOG.md\n M d/x\n D d/y\n');
});

test('služba podle nápovědy se rozběhne i ve složce s mezerou na konci jména', () => {
  for (const folder of ['moje hra ', 'a\\ ']) {
    const S = startOf('m1');
    solve(S);
    run(S, 'mkdir apps', 'cd apps', `git clone https://git.example.com/krypta/server.git '${folder.replaceAll("'", "'\\''")}'`);
    finish(S, 'm2');
    assert.equal(S.stage, 'done', folder);
  }
});

test('prázdné řádky a komentáře na začátku ~/.ssh/config nápovědu nezdrží', () => {
  for (const [top, loose] of [['Host neco\n', false], ['User nekdo\n', true]]) {
    const S = at('m4', 'manual');
    run(S, 'mkdir -p ~/.ssh', 'touch ~/.ssh/config');
    S.hosts.notebook.fs['/home/dev/.ssh/config'].c = `${'\n'.repeat(3000)}${'  # poznámka\n'.repeat(3000)}${top}`;
    const start = performance.now();
    const { text } = game.currentStep(S).solution(S).find(({ edit }) => edit?.endsWith('.ssh/config'));
    assert.ok(performance.now() - start < 1000);
    assert.equal(/^Host \*$/m.test(text), loose);
  }
});

test('git nehlásí úspěch, když nic neudělal', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server');
  assert.equal(run(S, 'mkdir prazdna', 'git add prazdna prazdna/ && echo proslo', 'git add prazdna/nic && echo proslo'), "proslo\nfatal: pathspec 'prazdna/nic' did not match any files\n");
  for (const command of ['git commit -m', 'git log -n', 'git clone https://git.example.com/krypta/server.git x -b']) assert.match(run(S, `${command} && echo proslo`), /^error: option `\w' requires a value\n$/, command);
  assert.match(run(S, 'git remote remove origin; echo $?', 'git commit -am "   "; echo $?', 'cd; git clone -b neni https://git.example.com/krypta/server.git jinam; echo $?', 'ls'), /nic se nezměnilo\n1\n[^]*empty commit message[^]*\n1\n[^]*Remote branch neni not found[^]*\n128\n(?![^]*jinam)/);
});

test('git restore s jedním překlepem nevrátí nic', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'echo x > todo.txt', 'echo rozepsano > CHANGELOG.md');
  assert.match(run(S, 'git restore CHANGELOG.md todo.txt'), /pathspec 'todo.txt' did not match/);
  assert.match(run(S, 'git restore ""'), /empty string is not a valid pathspec/);
  assert.equal(run(S, 'cat CHANGELOG.md'), 'rozepsano\n');
});

test('git reset --hard zahodí místní commit i změny, jinou podobu odmítne', () => {
  const S = at('m4', 'release');
  run(S, 'cd ~/krypta-server', 'git restore .');
  const puvodni = run(S, 'cat CHANGELOG.md', 'ls');
  run(S, 'echo x > navic', 'git add .', 'git commit -m pokus', 'echo rozepsano > CHANGELOG.md');
  assert.match(run(S, 'git reset', 'git reset --soft HEAD', 'git reset --hard HEAD~1'), /nic se nezměnilo/);
  assert.match(run(S, 'git status'), /ahead of 'origin\/main'/);
  run(S, 'git reset --hard');
  assert.match(run(S, 'git status', 'ls'), /ahead of[^]*navic/);
  assert.match(run(S, 'git reset --hard origin/main'), /^HEAD is now at/);
  assert.equal(run(S, 'cat CHANGELOG.md', 'ls'), puvodni);
  assert.doesNotMatch(run(S, 'git status'), /ahead/);
});

test('commit, který zůstal na serveru, nasazení nezastaví: nápověda ho zahodí a Ansible taky', () => {
  const commit = ['ssh vps-01', 'cd ~/apps/server', 'echo x >> README.md', 'git add .', 'git commit -m x', 'exit'];
  const S = at('m4', 'manual');
  run(S, ...commit);
  assert.match(run(S, "ssh vps-01 'cd ~/apps/server && git pull'"), /Not possible to fast-forward[^]*git reset --hard origin\/main/);
  solve(S);
  assert.notEqual(step(S), 'manual');
  const T = at('m4', 'playbook');
  run(T, ...commit);
  solve(T);
  assert.notEqual(step(T), 'playbook');
});

// ---------------------------------------------------------------- kroky a noc

test('mise 02 jde dohrát, i když log s posledními slovy hry není odkud vzít', () => {
  const S = game.newGame(1);
  finish(S, 'm1');
  game.interrupt(S);
  run(S, 'cd', 'rm -rf ~/apps/server/logs', 'exit');
  assert.equal(S.shell.length, 1);
  game.nextMission(S);
  game.startMission(S);
  solve(S);
  assert.equal(step(S), 'service');
});

test('smazaná složka ~/.ssh: nápověda ji založí a krok jde splnit', () => {
  const S = at('m4', 'manual');
  run(S, 'rm -rf ~/.ssh');
  solve(S);
  assert.notEqual(step(S), 'manual');
});

test('pravidlo logrotate, které nepatří rootovi, neprojde a postrčení to řekne', () => {
  const S = at('boss', 'fleet');
  run(S, 'ssh vps-05', `printf '${LOGS}/*.log {\\ndaily\\nrotate 7\\ncompress\\ncopytruncate\\n}\\n' > /tmp/krypta`, 'sudo mv /tmp/krypta /etc/logrotate.d/krypta');
  assert.match(run(S, 'sudo logrotate -d /etc/logrotate.d/krypta'), /file owner is wrong/);
  assert.match(nudge(S), /Na vps-05 pravidlo nepatří uživateli root/);
  assert.match(run(S, 'sudo chown root /etc/logrotate.d/krypta', 'sudo logrotate -d /etc/logrotate.d/krypta'), /rotating pattern/);
});

test('noční playbook, po kterém se hráči do hry nedostanou, je výpadek, i když hra na serverech běží', () => {
  const S = startOf('boss');
  finish(S, 'boss');
  const { path } = S.facts.nightly;
  const { fs } = S.hosts.notebook;
  fs[path].c += '\n- name: Balancer\n  hosts: lb\n  become: true\n  tasks:\n    - service: {name: nginx, state: stopped}\n';
  const inventory = path.replace(/[^/]+$/, 'inventory.ini');
  fs[inventory].c = `[lb]\nlb-01\n\n${fs[inventory].c}`;
  const { report } = game.goToSleep(S);
  const zaplata = report.events.find(({ title }) => title.startsWith('Vyšla'));
  assert.deepEqual([report.outages, report.manual > 0, report.patched, zaplata.ok, zaplata.outage], [1, true, undefined, false, true]);
  assert.match(zaplata.text, /do hry nedostane/);
  assert.ok(!S.achievements.obsolete);
});

test('noční playbook, po kterém hra nejede, není noc bez zásahu', () => {
  const S = startOf('boss');
  while (S.shell.length > 1) run(S, 'exit');
  run(S, "ssh vps-09 'echo \"bind = 127.0.0.1\" > ~/apps/server/config.ini'");
  const { report } = game.goToSleep(S);
  const zaplata = report.events.find(({ title }) => title.startsWith('Vyšla'));
  assert.equal(zaplata.ok, false);
  assert.match(zaplata.text, /Hra po něm ale nejede na vps-09/);
  assert.ok(report.manual > 0 && !report.patched);
});

test('ukázkové noci pro zkoušky bytu odpovídají tomu, co hra opravdu hlásí', () => {
  const saved = JSON.parse(readFileSync(new URL('../godot/hra/zkouska_noci.json', import.meta.url), 'utf8'));
  assert.deepEqual(saved, JSON.parse(JSON.stringify(noci)), 'spusť znovu: node godot/hra/zkouska_noci.mjs');
});
