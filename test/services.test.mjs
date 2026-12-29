import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, closeEditor, currentStep, interrupt, run, saveFile } from '../src/engine/game.js';
import { appOf, diskPercent, resolveName, serves, traffic, GAME_NAME } from '../src/engine/world.js';
import { parseUnit, parseLogrotate } from '../src/engine/services.js';
import { parseZone, dropSessions } from '../src/engine/net.js';
import { parseInventory } from '../src/engine/ansible.js';
import { survives } from '../src/engine/night.js';
import { finish, output, reach, startOf } from './helpers.mjs';
import { newGame } from '../src/engine/game.js';

const write = (S, command, text) => {
  run(S, command);
  assert.equal(S.mode?.type, 'editor', command);
  assert.equal(saveFile(S, text), null);
  closeEditor(S);
};
const onServer = () => {
  const S = startOf('m1');
  run(S, 'ssh vps-01');
  answer(S, 'yes');
  run(S, 'git clone https://git.example.com/krypta/server.git');
  run(S, 'cd server');
  return S;
};

test('program z terminálu zabije SIGHUP, s nohup přežije, ale pád ani restart ne', () => {
  const S = onServer();
  run(S, 'bash start.sh &');
  assert.ok(serves(S.hosts['vps-01']));
  assert.equal(survives(S, 'hangup', 'vps-01'), false);
  run(S, 'pkill krypta');
  run(S, 'nohup bash start.sh &');
  assert.ok(survives(S, 'hangup', 'vps-01'));
  assert.equal(survives(S, 'crash', 'vps-01'), false);
  assert.equal(survives(S, 'reboot', 'vps-01'), false);
  dropSessions(S);
  assert.ok(serves(S.hosts['vps-01']));
});

test('zkoušky nanečisto nesahají na ostrý stav', () => {
  const S = startOf('m3');
  const before = JSON.stringify(S.hosts);
  for (const fault of ['hangup', 'crash', 'reboot', 'down']) survives(S, fault, 'vps-01');
  assert.equal(JSON.stringify(S.hosts), before);
});

test('systemd: start mlčí i po pádu, status řekne proč', () => {
  const S = onServer();
  write(S, 'sudo nano /etc/systemd/system/hra.service', '[Service]\nExecStart=/home/deploy/server/krypta-server\nUser=deploy\n');
  assert.equal(output(S, 'sudo systemctl start hra'), '');
  assert.match(output(S, 'systemctl status hra'), /failed[\s\S]*VERSION/, 'chybí WorkingDirectory');
  write(S, 'sudo nano /etc/systemd/system/hra.service', '[Service]\nExecStart=/home/deploy/server/krypta-server\nUser=deploy\nWorkingDirectory=/home/deploy/server\n');
  assert.match(output(S, 'sudo systemctl start hra'), /daemon-reload/, 'změněný soubor bez načtení');
  run(S, 'sudo systemctl daemon-reload');
  run(S, 'sudo systemctl start hra');
  assert.equal(output(S, 'systemctl is-active hra'), 'active\n');
  assert.match(output(S, 'sudo systemctl enable hra'), /no installation config/, 'bez [Install] enable nejde');
  assert.match(output(S, 'systemctl restart hra'), /authentication required/, 'bez sudo to nejde');
});

test('systemd: relativní cesta v ExecStart je chyba a Restart rozhoduje o pádu', () => {
  assert.match(parseUnit('[Service]\nExecStart=./start.sh').problem, /absolute path/);
  assert.match(parseUnit('[Service]\nExecStart=-./start.sh').problem, /absolute path/);
  assert.match(parseUnit('[Service]\nExecStart=-').problem, /no ExecStart=/);
  for (const sign of ['', '-', '@', '+', '!!']) assert.equal(parseUnit(`[Service]\nExecStart=${sign}/srv/start.sh`).problem, null, sign);
  const S = startOf('m3');
  assert.ok(survives(S, 'crash', 'vps-01'));
  run(S, "ssh vps-01 'sudo sed -i s/on-failure/no/ /etc/systemd/system/krypta.service && sudo systemctl daemon-reload'");
  assert.equal(survives(S, 'crash', 'vps-01'), false);
  assert.ok(survives(S, 'reboot', 'vps-01'));
});

test('nginx: chybu hlásí s řádkem, reload s chybou nechá běžet starou konfiguraci', () => {
  const S = reach(startOf('m3'), 'dns');
  const tested = (text) => {
    write(S, 'sudo nano /etc/nginx/conf.d/krypta.conf', text);
    return output(S, 'sudo nginx -t');
  };
  assert.match(tested('server {\n  listen 8080\n}'), /unexpected "}" in \/etc\/nginx\/conf.d\/krypta.conf:3/);
  assert.match(tested('upstream a {\n server nikde:80;\n}'), /host not found in upstream "nikde:80" in .*krypta.conf:2/);
  write(S, 'sudo nano /etc/nginx/conf.d/krypta.conf', 'server { listen 8080; blbost; }');
  assert.match(output(S, 'sudo nginx -t'), /unknown directive "blbost" in \/etc\/nginx\/conf.d\/krypta.conf:1/);
  run(S, 'sudo systemctl reload nginx');
  assert.ok(S.hosts['lb-01'].nginx.active);
  run(S, 'sudo systemctl restart nginx');
  assert.equal(S.hosts['lb-01'].nginx.active, false);
});

test('DNS: změna se projeví až po vypršení TTL a chybná zóna se nezveřejní', () => {
  const S = reach(startOf('m3'), 'ttl');
  assert.equal(resolveName(S, GAME_NAME).ip, '203.0.113.11');
  assert.equal(S.dns.records[GAME_NAME].ip, '203.0.113.5');
  assert.match(output(S, `dig +short @ns1.krypta.example ${GAME_NAME}`), /203\.0\.113\.5/);
  run(S, 'sleep 310');
  assert.equal(resolveName(S, GAME_NAME).ip, '203.0.113.5');
  assert.match(parseZone('play IN A 999.1.1.1').error, /není IPv4/);
  assert.match(output(S, 'echo "play IN A nesmysl" >> ~/dns/krypta.example.zone; sed -i s/nic/nic/ ~/dns/krypta.example.zone'), /nezveřejnila/);
  assert.equal(S.dns.records[GAME_NAME].ip, '203.0.113.5');
});

test('síť: refused proti timeout a vnitřní adresa z notebooku', () => {
  const S = reach(startOf('m3'), 'second');
  assert.match(output(S, 'curl http://10.0.0.12:8080/health'), /refused/, 'ze serveru je vnitřní síť vidět');
  run(S, 'exit');
  assert.match(output(S, 'curl http://203.0.113.12:8080/health'), /refused/);
  assert.match(output(S, 'curl http://10.0.0.12:8080/health'), /Timeout/);
  assert.match(output(S, 'curl http://neexistuje.example/'), /Could not resolve/);
});

test('nespuštěný server balancer přeskočí, plný disk ne', () => {
  const S = startOf('boss');
  const t = traffic(S);
  assert.equal(t.failing, 400, 'server s plným diskem dostává hráče dál a vrací jim chyby');
  S.hosts['vps-05'].up = false;
  assert.ok(traffic(S).load['vps-05'] === undefined);
});

test('smazaný otevřený log dál zabírá místo, dokud se hra nerestartuje', () => {
  const S = startOf('boss');
  const host = S.hosts['vps-03'];
  run(S, "ssh vps-03 'rm ~/apps/server/logs/server.log'");
  assert.equal(diskPercent(host), 100);
  assert.match(output(S, "ssh vps-03 'sudo lsof +L1'"), /deleted/);
  assert.equal(output(S, "ssh vps-03 'du -sh ~/apps/server/logs'").startsWith('4.0K'), true);
  run(S, "ssh vps-03 'sudo systemctl restart krypta'");
  assert.ok(diskPercent(host) < 30);
  assert.ok(serves(host));
});

test('find najde velký log a na cizí volbu řekne, co umí', () => {
  const S = startOf('boss');
  run(S, 'ssh vps-03');
  assert.equal(output(S, 'find / -type f -size +1G 2>/dev/null'), '/home/deploy/apps/server/logs/server.log\n');
  assert.match(output(S, 'find / -type f -size +1G'), /find: ‘\/root’: Permission denied/, 'bez sudo find přizná, kam nevidí');
  assert.equal(currentStep(S).id, 'free', 'najít log přes find platí stejně jako přes df a du');
  assert.equal(output(S, 'cd ~/apps/server && find . -name "*.sh"'), './start.sh\n');
  assert.match(output(S, 'find / -mtime 1'), /find umí/);
  assert.match(output(S, 'find /nic'), /No such file/);
});

test('logrotate: chybné pravidlo se nepočítá', () => {
  assert.match(parseLogrotate('/a.log {\n dayly\n}').error, /unknown option/);
  assert.match(parseLogrotate('/a.log {\n daily\n').error, /uzavírací/);
});

test('Ansible: inventář s rozsahem, nesmysly odmítne s číslem řádku', () => {
  const inventory = parseInventory('[a]\nvps-[01:03] ansible_user=x\n[a:vars]\nport=1\n');
  assert.deepEqual([...inventory.hosts.keys()], ['vps-01', 'vps-02', 'vps-03']);
  assert.equal(inventory.hosts.get('vps-02').port, '1');
  assert.throws(() => parseInventory('all:\n  hosts:'), /řádek 1/);
});

test('Ansible: --check nic nezmění, YAML chyba má řádek, neznámý modul je chyba', () => {
  const S = reach(startOf('m4'), 'again');
  run(S, "ssh vps-04 'sudo systemctl stop krypta'");
  run(S, 'ansible-playbook -i inventory.ini site.yml --check');
  assert.equal(appOf(S.hosts['vps-04']), undefined);
  assert.equal(currentStep(S).id, 'again');
  write(S, 'nano rozbity.yml', '- hosts: all\n  tasks:\n   - name: a\n     pingg:\n');
  assert.match(output(S, 'ansible-playbook -i inventory.ini rozbity.yml'), /couldn't resolve module/);
  write(S, 'nano rozbity.yml', '- hosts: all\n\ttasks: []\n');
  assert.match(output(S, 'ansible-playbook -i inventory.ini rozbity.yml'), /řádek 2/);
});

test('sudo reboot vezme spojení i ruční hru, zapnutá služba naběhne', () => {
  const S = newGame(1);
  finish(S, 'm1');
  interrupt(S);
  run(S, 'cd ~/apps/server && nohup sh start.sh > /dev/null 2>&1 &');
  assert.ok(appOf(S.hosts['vps-01']));
  assert.match(output(S, 'reboot'), /authentication required/);
  assert.match(output(S, 'sudo reboot; echo dal'), /closed by remote host\.\n$/, 'zbytek řádku už nemá kdo spustit');
  assert.equal(S.shell.length, 1);
  assert.equal(output(S, 'echo $?').trim(), '255');
  assert.equal(appOf(S.hosts['vps-01']), undefined);
  assert.match(output(S, 'reboot'), /command not found/, 'vlastní notebook si hráč nerestartuje');

  finish(S, 'm2');
  output(S, 'ssh vps-01 sudo reboot');
  assert.ok(serves(S.hosts['vps-01']));

  // Deset serverů po stažení nové verze stačí i restartovat celé.
  const fleet = reach(startOf('m4'), 'manual');
  output(fleet, 'for i in 01 02 03; do ssh -o StrictHostKeyChecking=accept-new vps-$i "cd apps/server && git pull && sudo reboot"; done');
  assert.equal(currentStep(fleet).id, 'script');
});

test('git status -s je krátký, printf snese --', () => {
  const S = startOf('m4');
  output(S, 'cd krypta-server; git add VERSION; echo x > novy; rm README.md');
  assert.equal(output(S, 'git status -s'), ' M CHANGELOG.md\n D README.md\nM  VERSION\n?? novy\n');
  assert.equal(output(S, 'printf -- "- a\\n"'), '- a\n');
});

test('Git: push bez commitu nic nepošle, server kód poslat nesmí', () => {
  const S = startOf('m4');
  assert.match(output(S, 'cd ~/krypta-server && git push'), /up-to-date/);
  assert.match(output(S, 'git commit -m x'), /no changes added/);
  assert.equal(currentStep(S).id, 'release');
  const G = newGame(1);
  finish(G, 'm1');
  interrupt(G);
  run(G, 'cd ~');
  assert.match(output(G, 'git status'), /not a git repository/);
  run(G, 'cd ~/apps/server && echo pokus > pokus.txt && git add pokus.txt && git commit -m pokus');
  assert.match(output(G, 'git log --oneline'), /pokus/, 'commit na serveru vznikl, takže je co poslat');
  const commits = G.remote.commits.length;
  assert.match(output(G, 'git push'), /Could not read from remote repository/);
  assert.notEqual(G.shell.at(-1).last, 0);
  assert.equal(G.remote.commits.length, commits, 'do společného repozitáře se nic nedostalo');
});
