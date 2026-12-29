// Zajížďky: co hráč napíše jinak nebo rozbije a hra to musí ustát jako skutečný Linux. Každý test je jedna chyba, která se už jednou stala.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as game from '../src/engine/game.js';
import { logProtected } from '../src/engine/services.js';
import { trouble } from '../src/content/missions.js';
import { act, at, finish, output, run, solve, step } from './helpers.mjs';

const UNIT = '/etc/systemd/system/krypta.service';
const CONF = '/etc/nginx/conf.d/krypta.conf';
const CODE = '/home/deploy/apps/server';
const nudge = (S) => game.currentStep(S).nudge?.(S) ?? trouble(S);
const write = (S, path, text) => act(S, { edit: path, text, cmd: `sudo nano ${path}` });

function login(S, host) {
  output(S, `ssh ${host}`);
  if (S.mode?.type === 'hostkey') game.answer(S, 'yes');
  return S;
}
/** Dohraje rozehranou misi jen podle pátého stupně nápovědy. Každý krok smí potřebovat nejvýš dva pokusy. */
function followHints(S) {
  for (let tries = 0; S.stage === 'run'; tries += 1) {
    const before = step(S);
    solve(S);
    if (step(S) !== before) tries = -1;
    else assert.ok(tries < 1, `nápověda nedovedla hráče z kroku ${before}: ${nudge(S)}`);
  }
}
/** Řešení kroku s upraveným playbookem. */
function playbook(S, change) {
  for (const action of game.currentStep(S).solution(S)) {
    if (action.edit?.endsWith('site.yml')) {
      const text = change(action.text);
      assert.notEqual(text, action.text, 'úprava playbooku se neprovedla');
      act(S, { ...action, text });
    } else act(S, action);
  }
  return S.term.map((row) => row.s).join('');
}

// ---------------------------------------------------------------- nápověda z rozbitého světa

test('nápověda dovede hráče dál, i když si před tím krokem něco rozbil', () => {
  const restart = 'sudo systemctl daemon-reload; sudo systemctl restart krypta';
  const byHand = `sudo systemctl stop krypta; cd ${CODE}; nohup ./krypta-server > /dev/null 2>&1 &`;
  const renamed = `sudo systemctl disable --now krypta; sudo mv ${UNIT} /etc/systemd/system/hra.service; sudo systemctl daemon-reload; sudo systemctl enable --now hra`;
  const moved = `sudo systemctl stop krypta; mv ${CODE} /home/deploy/apps/hra; sudo sed -i s,apps/server,apps/hra, ${UNIT}; ${restart}`;
  const typo = `sudo sed -i s/multi-user/multiuser/ ${UNIT}; sudo systemctl daemon-reload; sudo systemctl reenable krypta`;
  for (const [mission, id, host, damage] of [
    ['m1', 'start', 'vps-01', `echo port = 9000 > ${CODE}/config.ini`],
    ['m2', 'service', 'vps-01', `chmod 644 ${CODE}/krypta-server`],
    ['m2', 'service', 'vps-01', `echo x > ${CODE}/krypta-server`],
    ['m2', 'survive', 'notebook', 'echo Host novy > ~/.ssh/config'],
    ['m2', 'survive', 'vps-01', typo],
    ['m3', 'load', 'vps-01', `sudo rm ${UNIT}; sudo systemctl daemon-reload`],
    ['m3', 'second', 'vps-02', byHand],
    ['m3', 'balancer', 'lb-01', 'echo blbost | sudo tee /etc/nginx/nginx.conf'],
    ['m3', 'balancer', 'lb-01', 'echo "upstream krypta { server 10.0.0.11:8080; }" | sudo tee /etc/nginx/conf.d/a.conf'],
    ['m3', 'dns', 'notebook', 'sudo chown -R root ~/dns'],
    ['m3', 'ttl', 'notebook', 'echo "play IN A 203.0.113.11" >> ~/dns/krypta.example.zone'],
    ['m4', 'manual', 'vps-01', renamed],
    ['m4', 'manual', 'vps-02', moved],
    ['m4', 'manual', 'vps-03', `mv ${CODE}/.git zaloha`],
    ['m4', 'script', 'vps-05', `sudo rm ${UNIT}; sudo systemctl daemon-reload`],
    ['m4', 'script', 'vps-06', byHand],
    ['m4', 'script', 'notebook', 'rm ~/.ssh/config'],
    ['m4', 'playbook', 'vps-04', typo],
    ['m4', 'playbook', 'vps-05', `mv ${CODE}/.git zaloha`],
    ['m4', 'playbook', 'vps-06', renamed],
    ['m4', 'playbook', 'vps-08', `chmod 644 ${CODE}/krypta-server`],
    ['m4', 'again', 'vps-07', typo],
    ['boss', 'free', 'vps-03', renamed],
    ['boss', 'free', 'vps-03', `mv ${CODE}/.git zaloha`],
    ['boss', 'rotate', 'vps-03', moved],
    ['boss', 'fleet', 'vps-06', moved],
  ]) {
    const S = at(mission, id);
    assert.equal(step(S), id);
    if (host !== 'notebook') login(S, host);
    output(S, damage);
    if (host !== 'notebook') output(S, 'exit');
    followHints(S);
    assert.equal(S.stage, 'done', `${mission}.${id} po: ${damage}`);
  }
});

test('postrčení pojmenuje, co na serveru překáží', () => {
  const S = at('m4', 'script');
  output(S, `ssh -o StrictHostKeyChecking=accept-new vps-05 "mv ${CODE}/.git zaloha"`);
  write(S, '/home/dev/deploy.sh', 'for i in {01..10}; do ssh -o StrictHostKeyChecking=accept-new "vps-$i" "cd apps/server && git pull && sudo systemctl restart krypta"; done\n');
  output(S, 'bash deploy.sh');
  assert.equal(step(S), 'script');
  assert.match(nudge(S), /vps-05.*chybí \.git/);
  const T = at('m3', 'dns');
  output(T, 'echo "play IN A 203.0.113.5" >> ~/dns/krypta.example.zone');
  assert.equal(step(T), 'dns', 'stará adresa tam pořád je');
  assert.match(nudge(T), /víc adres: 203\.0\.113\.11, 203\.0\.113\.5/);
  const U = at('m4', 'manual');
  output(U, 'echo Host novy > ~/.ssh/config');
  assert.match(trouble(U), /V ~\/\.ssh\/config chybí vps-01/);
});

test('ps aux | grep: nápověda netvrdí, že prázdný výpis znamená mrtvou hru', () => {
  const S = at('m2', 'look');
  assert.match(game.currentStep(S).hints[3], /samotný grep, ten se nepočítá/);
});

// ---------------------------------------------------------------- shell

test('ssh předá vzdálenému příkazu vstup z roury', () => {
  const S = at('m2', 'survive');
  run(S, 'echo ahoj > a', 'cat a | ssh vps-01 "cat > b"');
  assert.equal(output(S, 'ssh vps-01 cat b'), 'ahoj\n');
});

test('break a continue řídí smyčku', () => {
  const S = at('m2');
  assert.equal(output(S, 'for i in 1 2 3; do if [ $i = 2 ]; then break; fi; echo $i; done'), '1\n');
  assert.equal(output(S, 'for i in 1 2 3; do if [ $i = 2 ]; then continue; fi; echo $i; done'), '1\n3\n');
});

test('skript: set -e, "$@", proměnné bez export a výstup smyčky do souboru', () => {
  const S = at('m2');
  write(S, '/home/dev/a.sh', 'set -e\nfor i in 1 2; do [ $i = 1 ] && echo jedna; done\necho konec\n');
  assert.equal(output(S, 'bash a.sh'), 'jedna\nkonec\n');
  write(S, '/home/dev/b.sh', 'for s in "$@"; do echo [$s]; done\necho "X=$X"\n');
  assert.equal(run(S, 'X=ahoj', 'bash b.sh "a b" c'), '[a b]\n[c]\nX=\n');
  assert.equal(run(S, 'export X', 'bash b.sh'), 'X=ahoj\n');
  assert.equal(run(S, 'for i in 1 2; do echo $i; done > log', 'cat log'), '1\n2\n');
});

test('printf, >&2 a dva vykřičníky v apostrofech', () => {
  const S = at('m2');
  assert.equal(output(S, 'printf "%s\\n" a b'), 'a\nb\n');
  assert.equal(output(S, 'printf "vps-%02d\\n" 3'), 'vps-03\n');
  assert.equal(run(S, 'echo nic >&2 > /dev/null', 'echo chyba > /dev/null >&2', 'echo chyba >&2 | wc -l'), 'chyba\nchyba\n0\n', 'přesměrování platí zleva doprava');
  assert.equal(output(S, "echo 'wow!!'"), 'wow!!\n');
});

test('volby textových příkazů dělají, co mají, nebo se příkaz ozve', () => {
  const S = at('m2');
  run(S, 'seq 10 > c');
  for (const [command, wanted] of [
    ['tail -n +8 c', '8\n9\n10\n'], ['head -n -8 c', '1\n2\n'], ['tail -c 3 c', '10\n'], ['grep -m 1 1 c', '1\n'],
    ['printf "foo bar\\nfoobar\\n" | grep -w foo', 'foo bar\n'], ['printf "foo bar\\n" | grep -o foo', 'foo\n'],
    ['echo a1 | sed "s/[[:digit:]]/X/"', 'aX\n'], ['printf "10K\\n9M\\n1G\\n" | sort -n', '1G\n9M\n10K\n'], ['date +%F', '2027-01-08\n'],
  ]) assert.equal(output(S, command), wanted, command);
  assert.match(output(S, 'sort -k 2 c'), /neumí/);
});

test('hvězdička ve jméně souboru nezamrzne ani na dlouhém vzoru', () => {
  const S = at('m2');
  output(S, `touch ${'a'.repeat(60)}`);
  const before = performance.now();
  output(S, 'ls *a*a*a*a*a*a*a*a*a*b');
  assert.ok(performance.now() - before < 500);
});

// ---------------------------------------------------------------- soubory

test('cp a scp drží práva, cesta s lomítkem na konci musí být složka', () => {
  const S = at('m2');
  run(S, 'echo tajne > s; chmod 600 s; echo v > v; cp v s');
  assert.match(output(S, 'ls -l s'), /^-rw-------/);
  run(S, 'echo e > e; chmod 755 e; scp e vps-01:~/e');
  assert.match(output(S, 'ssh vps-01 ls -l e'), /^-rwxr-xr-x/);
  run(S, 'mkdir -p p/d q; echo x > p/d/f; cp -r p/. q');
  assert.match(output(S, 'ls q'), /^d/);
  assert.match(output(S, 'mv p/d/f neni/'), /Not a directory/);
  assert.equal(output(S, 'cat p/d/f'), 'x\n');
});

test('přesunuté .git, a+rX, /dev/null, nohup.out a ping -c', () => {
  const S = at('m4');
  assert.match(run(S, 'cd ~/krypta-server', 'mv .git ../zaloha', 'git status'), /not a git repository/);
  assert.doesNotMatch(run(S, 'mv ../zaloha .git', 'git status'), /not a git repository|undefined/);
  run(S, 'mkdir g; echo x > g/f; chmod 600 g/f; chmod -R a+rX g');
  assert.match(output(S, 'ls -l g'), /^-rw-r--r--/);
  assert.equal(run(S, 'cp /dev/null g/f', 'cat g/f'), '');
  run(S, 'nohup sleep 1 &');
  assert.match(output(S, 'ls'), /nohup\.out/);
  assert.match(output(S, 'ping -c 1 vps-01'), /1 packets transmitted, 1 received/);
});

test('cp -r vynechá, co nesmí číst, a historii cílového repozitáře nechá být', () => {
  const S = at('m4');
  run(S, 'cd; cp -r krypta-server cil; cd cil; echo poklad > moje; git add moje; git commit -m poklad; rm moje; cd ..; chmod 000 krypta-server/.git');
  assert.match(output(S, 'cp -r krypta-server/. cil'), /^cp: cannot access 'krypta-server\/\.\/\.git': Permission denied\n$/);
  assert.match(output(S, 'cd cil; git log --oneline -n 1; git restore moje; cat moje'), /poklad\npoklad\n$/);
});

test('výstup zahozený do /dev/null hráč neviděl', () => {
  const S = login(at('m2', 'look'), 'vps-01');
  output(S, 'ps aux > /dev/null');
  assert.equal(step(S), 'look');
  output(S, 'ps aux');
  assert.notEqual(step(S), 'look');
  const T = login(at('m3', 'load'), 'vps-01');
  output(T, 'uptime > /dev/null');
  assert.equal(step(T), 'load');
});

test('velikost logu je celé číslo a server zná svoje adresy, smazané soubory i dobu běhu', () => {
  const S = login(at('boss', 'free'), 'vps-03');
  assert.match(output(S, `ls -l ${CODE}/logs`), / \d+ Jan/);
  assert.equal(output(S, 'hostname -I'), '203.0.113.13 10.0.0.13\n');
  output(S, `rm ${CODE}/logs/server.log`);
  assert.match(output(S, 'sudo lsof'), /server\.log \(deleted\)/);
  output(S, 'sudo reboot');
  assert.match(output(S, 'ssh vps-03 uptime'), /up 0 min/);
});

// ---------------------------------------------------------------- systemd

test('jednotka: lomítko na konci složky, číselný uživatel i zdvojené lomítko fungují, relativní složka ne', () => {
  const unit = (folder, user, program) => `[Service]\nUser=${user}\nWorkingDirectory=${folder}\nExecStart=${program}\n[Install]\nWantedBy=multi-user.target\n`;
  const S = login(at('m2', 'service'), 'vps-01');
  write(S, UNIT, unit('apps/server', 'deploy', `${CODE}/krypta-server`));
  assert.match(run(S, 'sudo systemctl daemon-reload', 'sudo systemctl start krypta', 'systemctl status krypta'), /path is not absolute: apps\/server/);
  assert.equal(step(S), 'service');
  for (const [folder, user, program] of [[`${CODE}/`, 'deploy', `${CODE}/krypta-server`], [CODE, '1000', '/home/deploy//apps/server/krypta-server']]) {
    const T = login(at('m2', 'service'), 'vps-01');
    write(T, UNIT, unit(folder, user, program));
    run(T, 'sudo systemctl daemon-reload', 'sudo systemctl start krypta');
    assert.equal(step(T), 'survive', `${folder} ${user} ${program}`);
  }
});

test('překlep ve WantedBy: enable varuje, po startu serveru služba neběží a postrčení řekne proč', () => {
  const S = login(at('m2', 'survive'), 'vps-01');
  write(S, UNIT, `[Service]\nUser=deploy\nWorkingDirectory=${CODE}\nExecStart=${CODE}/krypta-server\nRestart=on-failure\n[Install]\nWantedBy=multiuser.target\n`);
  run(S, 'sudo systemctl daemon-reload', 'sudo systemctl restart krypta');
  assert.match(output(S, 'sudo systemctl enable krypta'), /non-existent unit multiuser\.target/);
  assert.equal(step(S), 'survive');
  assert.match(nudge(S), /multi-user\.target/);
  run(S, `sudo sed -i s/multiuser/multi-user/ ${UNIT}`, 'sudo systemctl daemon-reload');
  assert.equal(step(S), 'survive', 'zapnutá je pořád podle starého popisu');
  output(S, 'sudo systemctl reenable krypta');
  assert.equal(step(S), 'verify');
});

test('služba bez souboru po daemon-reload zmizí, běžící hra ale jede dál', () => {
  const S = login(at('m2', 'verify'), 'vps-01');
  run(S, `sudo rm ${UNIT}`, 'sudo systemctl daemon-reload');
  assert.match(output(S, 'sudo systemctl restart krypta'), /Unit krypta\.service not found/);
  assert.equal(output(S, 'systemctl is-active krypta'), 'active\n');
});

// ---------------------------------------------------------------- nginx, DNS, curl, ssh

test('nginx: co by hráče nerozdělilo, krok nesplní, a platný jiný zápis ano', () => {
  const group = (extra = '') => `upstream krypta { server 10.0.0.11:8080; server 10.0.0.12:8080${extra}; }\n`;
  const site = (listen = 'listen 8080;', scheme = 'http') => `server { ${listen} location / { proxy_pass ${scheme}://krypta; } }\n`;
  const nginx = (files) => {
    const S = login(at('m3', 'balancer'), 'lb-01');
    for (const [path, text] of Object.entries(files)) write(S, path, text);
    const said = output(S, 'sudo nginx -t');
    output(S, 'sudo systemctl reload nginx');
    return { S, said };
  };
  for (const [files, message] of [
    [{ [CONF]: group(' backup') + site() }, /backup/],
    [{ [CONF]: group() + site('listen 127.0.0.1:8080;') }, /nedostane/],
    [{ [CONF]: group() + site(undefined, 'https') }, /https/],
    [{ [CONF]: group() + site('listen 8080; return 503;') }, /503/],
  ]) {
    const { S } = nginx(files);
    assert.equal(step(S), 'balancer');
    assert.match(nudge(S), message);
  }
  assert.match(nginx({ [CONF]: group() + group() + site() }).said, /duplicate upstream "krypta"/);
  assert.match(nginx({ '/etc/nginx/nginx.conf': 'blbost', [CONF]: group() + site() }).said, /\[emerg\].*nginx\.conf/);
  assert.equal(step(nginx({ '/etc/nginx/conf.d/a.conf': group(), [CONF]: site() }).S), 'dns', 'skupina v jiném souboru');
  assert.equal(step(nginx({ [CONF]: group() + site('listen 8080; listen 80;') }).S), 'dns', 'dva porty');
});

test('zóna: TTL smí stát u záznamu, i v minutách', () => {
  for (const line of ['play IN 60 A 203.0.113.5', 'play 5m IN A 203.0.113.5']) {
    const S = at('m3', 'dns');
    write(S, '/home/dev/dns/krypta.example.zone', `$ORIGIN krypta.example.\n$TTL 300\n@ IN NS ns1.krypta.example.\n${line}\n`);
    assert.equal(step(S), 'ttl', line);
  }
});

test('curl: cizí cesta je 404, https neprojde a krok splní jen /health', () => {
  const S = at('m2', 'verify');
  assert.match(output(S, 'curl http://play.krypta.example:8080/blbost'), /404/);
  assert.match(output(S, 'curl -k https://play.krypta.example:8080/health'), /curl: \(35\)/);
  assert.equal(step(S), 'verify');
  assert.match(output(S, 'curl -s -o /dev/null -w "%{http_code}" http://play.krypta.example:8080/health'), /^200/);
});

test('StrictHostKeyChecking platí i z ~/.ssh/config, i když stojí nad prvním Host', () => {
  for (const command of ['printf "Host *\\n  StrictHostKeyChecking accept-new\\n" >> ~/.ssh/config', 'printf "StrictHostKeyChecking accept-new\\n$(cat ~/.ssh/config)\\n" > ~/.ssh/config']) {
    const S = at('m4', 'script');
    output(S, command);
    assert.match(output(S, 'for i in 04 05; do ssh vps-$i hostname; done'), /vps-04\n[\s\S]*vps-05\n/, command);
  }
});

// ---------------------------------------------------------------- Ansible

test('Ansible: samotné daemon_reload nepotřebuje jméno služby', () => {
  const S = at('m4', 'playbook');
  playbook(S, (text) => text.replace('    - name: Služba běží', '    - name: Reload\n      systemd:\n        daemon_reload: true\n\n    - name: Služba běží'));
  assert.equal(step(S), 'again');
});

test('Ansible: ansible_become v inventáři dá práva roota', () => {
  const S = at('m4', 'playbook');
  write(S, '/home/dev/ansible/inventory.ini', '[krypta]\nvps-[01:10]\n\n[krypta:vars]\nansible_user=deploy\nansible_become=true\n');
  assert.equal(output(S, 'ansible vps-01 -i ~/ansible/inventory.ini -m command -a whoami').split('\n')[1], 'root');
});

test('Ansible: mode bez nuly na začátku jsou jiná práva, s nulou nebo v uvozovkách ta správná', () => {
  for (const [mode, wanted] of [['644', '--w----r--'], ['0644', '-rw-r--r--'], ['"0644"', '-rw-r--r--']]) {
    const S = at('m4', 'again');
    write(S, '/home/dev/ansible/p.yml', `- hosts: krypta\n  tasks:\n    - copy:\n        content: ahoj\n        dest: /home/deploy/plan.txt\n        mode: ${mode}\n`);
    output(S, 'cd ~/ansible; ansible-playbook -i inventory.ini p.yml');
    assert.ok(output(S, 'ssh vps-01 ls -l plan.txt').startsWith(wanted), mode);
  }
});

test('playbook, který spadl před handlerem, nechá starou verzi běžet a postrčení to vysvětlí', () => {
  const S = at('m4', 'playbook');
  const said = playbook(S, (text) => text.replace('  become: true\n', '').replace('      become: false\n', ''));
  assert.match(said, /fatal: \[vps-01\]/);
  write(S, '/home/dev/ansible/inventory.ini', '[krypta]\nvps-[01:10]\n\n[krypta:vars]\nansible_user=deploy\nansible_become=true\n');
  output(S, 'cd ~/ansible; ansible-playbook -i inventory.ini site.yml');
  assert.equal(step(S), 'playbook');
  assert.match(nudge(S), /nová verze leží, ale běží stará.*Restartuj/);
  followHints(S);
});

// ---------------------------------------------------------------- noc, nákupy, logy

test('noc: vypnutý balancer není výpadek jednoho serveru a nenasazená záplata není výpadek hry', () => {
  const S = at('boss');
  finish(S, 'boss');
  const T = structuredClone(S);
  output(S, 'ssh lb-01 sudo systemctl stop nginx');
  const lost = game.goToSleep(S).report.events.find(({ title }) => /zmizel ze sítě/.test(title));
  assert.match(lost.text, /už předtím/);
  output(T, 'rm -rf ~/ansible');
  const { report } = game.goToSleep(T);
  assert.deepEqual([report.outages, report.availability, report.manual > 0], [0, 100, true]);
  assert.match(T.discord.at(-1).text, /V noci to jelo/);
});

test('výkonnější server a optimalizace dají v obou pořadích stejně a ani spolu nestačí', () => {
  for (const order of [['vyber 1', 'vyber 2'], ['vyber 2', 'vyber 1']]) {
    const S = at('m3', 'choose');
    run(S, ...order);
    assert.equal(S.hosts['vps-01'].capacity, 840);
    assert.equal(step(S), 'choose');
    assert.equal(S.stars.m3.got[0], false);
  }
});

test('logrotate zná nodateext i dateformat a jedno pravidlo smí mít víc cest', () => {
  for (const word of ['nodateext', 'dateext\n    dateformat -%Y%m%d']) {
    const S = login(at('boss', 'rotate'), 'vps-03');
    write(S, '/etc/logrotate.d/krypta', `/home/deploy/jinde/*.log\n${CODE}/logs/*.log {\n    daily\n    rotate 7\n    compress\n    ${word}\n    copytruncate\n}\n`);
    assert.ok(logProtected(S, S.hosts['vps-03']), word);
  }
});
