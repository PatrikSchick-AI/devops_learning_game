// Kurz Linux: výpisy podle skutečného Ubuntu 24.04, práva a skupiny, a úkoly, které nejde obejít.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as course from '../src/engine/course.js';
import * as vfs from '../src/engine/fs.js';
import { LINUX_COURSE } from '../src/content/course-linux.js';
import { createPlayer } from './kurz-hrac.mjs';
import { atStep, atTask, screenOf, start, termText } from './kurz-lekce.mjs';

const vps = (S) => S.hosts['vps-01'];
/** Napíše řádky do terminálu a vrátí, co na ně server vypsal. */
const type = (S, ...lines) => { S.term = []; for (const line of lines) course.run(S, line); return S.term.filter(({ k }) => k !== 'cmd').map(({ s }) => s).join(''); };
const says = (S, line, expected) => assert.equal(type(S, line), expected, line);
const task = async (id) => { const { box, met } = await atTask(id); return { S: box.S, box, met, go: (...lines) => type(box.S, ...lines) }; };
/** Lekce dohraná podle textu až ke kroku `step`. */
function at(id, step) {
  const { S } = start(id);
  while (course.stepOf(S).id !== step) {
    const { command, file, id: now } = course.stepOf(S);
    for (const line of command.split('\n')) {
      course.run(S, line);
      if (S.mode?.type === 'editor') { course.saveFile(S, file[1]); course.closeEditor(S); }
    }
    assert.notEqual(course.stepOf(S).id, now, S.course.advice);
  }
  return { S };
}
const save = (S, path, text) => { course.run(S, `sudo nano ${path}`); assert.equal(course.saveFile(S, text), null); course.closeEditor(S); };
const goals = (S) => course.view(S).step?.goals.map(({ met }) => met) ?? 'hotovo';

// ---------------------------------------------------------------- výpisy

test('soubory a práva vypisují totéž co coreutils v Ubuntu 24.04', () => {
  const { S } = start('prava');
  type(S, 'mkdir ~/pokus', 'cd ~/pokus', 'touch a', 'mkdir b');
  for (const [line, expected] of [
    ['ls -l', 'total 4\n-rw-rw-r-- 1 deploy deploy    0 Jan  8 20:00 a\ndrwxrwxr-x 2 deploy deploy 4096 Jan  8 20:00 b\n'],
    ['ls -ld .', 'drwxrwxr-x 3 deploy deploy 4096 Jan  8 20:00 .\n'],
    ['ls nic', "ls: cannot access 'nic': No such file or directory\n"],
    ['ls /root', "ls: cannot open directory '/root': Permission denied\n"],
    ['ls a b', 'a\n\nb:\n'],
    ["stat -c '%a %A %U %G %n' a", '664 -rw-rw-r-- deploy deploy a\n'],
    ['stat -c %a nic', "stat: cannot statx 'nic': No such file or directory\n"],
    ['chmod 999 a', "chmod: invalid mode: ‘999’\nTry 'chmod --help' for more information.\n"],
    ['chmod 644', "chmod: missing operand after ‘644’\nTry 'chmod --help' for more information.\n"],
    ['chmod 644 /etc/passwd', "chmod: changing permissions of '/etc/passwd': Operation not permitted\n"],
    ['chmod 644 nic', "chmod: cannot access 'nic': No such file or directory\n"],
    ['chown nikdo a', 'chown: invalid user: ‘nikdo’\n'],
    ['sudo chown deploy:nic a', 'chown: invalid group: ‘deploy:nic’\n'],
    ['chgrp nic a', 'chgrp: invalid group: ‘nic’\n'],
    ['chown root a', "chown: changing ownership of 'a': Operation not permitted\n"],
    ['touch /etc/x', "touch: cannot touch '/etc/x': Permission denied\n"],
    ['mkdir b', 'mkdir: cannot create directory ‘b’: File exists\n'],
    ['cp b c', "cp: -r not specified; omitting directory 'b'\n"],
    ['rm b', "rm: cannot remove 'b': Is a directory\n"],
  ]) says(S, line, expected);
  // Co nesmí číst, to cp -r vynechá, ohlásí a zbytek zkopíruje.
  type(S, 'mkdir -p s/d; touch s/a s/b s/c s/d/x; chmod 200 s/b; chmod 000 s/d');
  says(S, 'cp -r s z; echo $?; ls z', "cp: cannot access 's/d': Permission denied\ncp: cannot open 's/b' for reading: Permission denied\n1\na  c  d\n");
  type(S, 'chmod 700 s/d z/d', 'rm -rf s z');
  // Jméno s mezerou je v terminálu v apostrofech a ostatní se o ně odsadí.
  type(S, 'rm -r a b', "touch 'a b' c");
  says(S, 'ls', "'a b'   c\n");
  says(S, 'ls | cat', 'a b\nc\n');
  // Složka jen s r: jména jsou vidět, zbytek ne.
  type(S, 'chmod 444 ~/pokus');
  says(S, 'ls -l ~/pokus', "ls: cannot access '/home/deploy/pokus/a b': Permission denied\nls: cannot access '/home/deploy/pokus/c': Permission denied\ntotal 0\n-????????? ? ? ? ?            ? 'a b'\n-????????? ? ? ? ?            ?  c\n");
});

test('účty a skupiny odpovídají nástrojům z balíku shadow', () => {
  const { S } = start('uzivatele');
  for (const [line, expected] of [
    ['id', 'uid=1000(deploy) gid=1000(deploy) groups=1000(deploy),4(adm),27(sudo)\n'],
    ['groups', 'deploy adm sudo\n'],
    ['id nikdo', 'id: ‘nikdo’: no such user\n'],
    ['id nobody', 'uid=65534(nobody) gid=65534(nogroup) groups=65534(nogroup)\n'],
    ['useradd jana', 'useradd: Permission denied.\nuseradd: cannot lock /etc/passwd; try again later.\n'],
    ['sudo useradd jana', ''], ['ls /home', 'deploy\n'], ['tail -n 1 /etc/passwd', 'jana:x:1001:1001::/home/jana:/bin/sh\n'],
    ['sudo useradd jana', "useradd: user 'jana' already exists\n"],
    ['sudo useradd -r -s /usr/sbin/nologin turnaj', ''], ['id turnaj', 'uid=999(turnaj) gid=999(turnaj) groups=999(turnaj)\n'],
    ['sudo groupadd mapy', ''], ['sudo groupadd mapy', "groupadd: group 'mapy' already exists\n"], ['sudo useradd mapy', 'useradd: group mapy exists - if you want to add this user to that group, use -g.\n'],
    ['sudo usermod -aG nic jana', "usermod: group 'nic' does not exist\n"], ['sudo usermod -aG mapy nikdo', "usermod: user 'nikdo' does not exist\n"],
    ['sudo gpasswd -a jana mapy', 'Adding user jana to group mapy\n'], ['groups jana', 'jana : jana mapy\n'],
    ['sudo -u nikdo ls', 'sudo: unknown user nikdo\nsudo: error initializing audit plugin sudoers_audit\n'],
  ]) says(S, line, expected);
  // -G bez -a vyhodí z ostatních skupin.
  type(S, 'sudo groupadd grafici', 'sudo usermod -G grafici jana');
  says(S, 'groups jana', 'jana : jana grafici\n');
  // Přihlášenému by nová skupina začala platit až po dalším přihlášení, a to simulátor neumí.
  const before = vfs.textAt(vps(S).fs, '/etc/group');
  assert.match(type(S, 'sudo usermod -aG mapy deploy'), /^simulátor: .*nic se nezměnilo\n$/);
  assert.equal(vfs.textAt(vps(S).fs, '/etc/group'), before);
  assert.match(type(S, 'sudo -u jana sudo ls'), /jana nemá právo na sudo/);
});

test('rozhoduje první trojice, která na uživatele sedí, a nové soubory mají umask podle Ubuntu', () => {
  const { S } = start('uzivatele');
  type(S, 'sudo useradd -m jana', 'sudo groupadd mapy', 'sudo usermod -aG mapy jana', 'cd /srv/krypta', 'sudo chgrp mapy cenik.txt');
  const { fs } = vps(S);
  const node = fs['/srv/krypta/cenik.txt'];
  const rights = (mode) => { node.m = mode; return ['deploy', 'jana', 'nobody', 'root'].map((user) => [4, 2, 1].map((bit) => (vfs.can(node, user, bit, fs) ? 'rwx'[[4, 2, 1].indexOf(bit)] : '-')).join('')); };
  assert.deepEqual(rights(0o640), ['rw-', 'r--', '---', 'rwx']);
  assert.deepEqual(rights(0o077), ['---', 'rwx', 'rwx', 'rwx'], 'vlastník nedostane, co mají ostatní');
  assert.deepEqual(rights(0o707), ['rwx', '---', 'rwx', 'rwx'], 'ani člen skupiny');
  type(S, 'touch novy', 'mkdir nova', 'sudo touch /srv/od-roota', 'cp novy kopie', 'chmod 777 novy', 'cp novy dalsi', 'chmod 600 kopie', 'chmod +w kopie');
  const modes = Object.fromEntries(['novy', 'nova', 'kopie', 'dalsi'].map((name) => [name, fs[`/srv/krypta/${name}`].m.toString(8)]));
  assert.deepEqual(modes, { novy: '777', nova: '775', kopie: '620', dalsi: '775' });
  assert.equal(fs['/srv/od-roota'].m, 0o644);
  // Notebook, mise a ostatní témata skupiny neznají a nic se na nich nemění.
  type(S, 'exit', 'touch tady', 'mkdir tam');
  assert.deepEqual([S.hosts.notebook.fs['/home/dev/tady'].m, S.hosts.notebook.fs['/home/dev/tam'].m], [0o644, 0o755]);
});

test('procesy a signály hlásí totéž co procps a bash', () => {
  const { S } = start('procesy');
  assert.equal(type(S, 'ps aux').split('\n')[0], 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND');
  assert.match(type(S, 'ps'), /^ {4}PID TTY {10}TIME CMD\n {3}\d{4} pts\/0 {4}00:00:00 bash\n {3}\d{4} pts\/0 {4}00:00:00 ps\n$/);
  for (const [line, expected] of [
    ['pgrep -a nahledy', '2214 /srv/krypta/nahledy\n'], ['pgrep nic', ''],
    ['kill 9999', 'bash: kill: (9999) - No such process\n'], ['kill 1', 'bash: kill: (1) - Operation not permitted\n'], ['kill abc', 'bash: kill: abc: arguments must be process or job IDs\n'],
    ['sudo kill 9999', 'kill: (9999): No such process\n'], ['pkill cron', 'pkill: killing pid 772 failed: Operation not permitted\n'], ['killall nic', 'nic: no process found\n'],
    ['kill 2214', ''], ['kill 2231', ''], ['ls /srv/krypta/*.lock', '/srv/krypta/kopirka.lock\n'], ['pgrep -a kopirka', '2231 /srv/krypta/kopirka\n'], ['kill -9 2231', ''], ['pgrep kopirka', ''], ['ls /srv/krypta/*.lock', '/srv/krypta/kopirka.lock\n'],
  ]) says(S, line, expected);
  assert.match(type(S, 'sudo kill 1'), /^simulátor: .*Nic se nestalo\n$/);
  assert.match(type(S, 'kill -STOP 1188'), /^simulátor: /);
});

test('služba vypisuje stav a log jako systemd 255', () => {
  const { S } = start('sluzby');
  const head = '○ krypta.service - Krypta Online\n     Loaded: loaded (/etc/systemd/system/krypta.service; disabled; preset: enabled)\n     Active: inactive (dead)\n';
  says(S, 'systemctl status krypta', head);
  says(S, 'systemctl status nic', 'Unit nic.service could not be found.\n');
  assert.match(type(S, 'systemctl start krypta'), /Interactive authentication required/);
  type(S, 'sudo systemctl start krypta');
  const { pid } = vps(S).procs.find(({ svc }) => svc === 'krypta.service');
  assert.match(type(S, 'systemctl status krypta'), new RegExp(`^● krypta\\.service - Krypta Online\\n[^]*Active: active \\(running\\) since Fri 2027-01-08 [\\d:]{8} UTC; \\d+s ago\\n   Main PID: ${pid} \\(krypta-server\\)\\n[^]*└─${pid} /srv/krypta/krypta-server\\n\\n.* vps-01 systemd\\[1\\]: Started krypta\\.service - Krypta Online\\.\\n.* vps-01 krypta-server\\[${pid}\\]: poslouchám na 0\\.0\\.0\\.0:8080\\n$`));
  // Obyčejný TERM službu ukončí, KILL ji podle Restart= zvedne s novým číslem.
  type(S, `kill -9 ${pid}`);
  const next = vps(S).procs.find(({ svc }) => svc === 'krypta.service');
  assert.ok(next && next.pid !== pid);
  type(S, `kill ${next.pid}`);
  assert.match(type(S, 'systemctl status krypta'), /Active: inactive \(dead\) since[^]*code=killed, signal=TERM\)[^]*krypta\.service: Deactivated successfully\./);
  type(S, 'sudo systemctl enable krypta');
  assert.match(type(S, 'sudo systemctl disable krypta'), /^Removed "\/etc\/systemd\/system\/multi-user\.target\.wants\/krypta\.service"\.\n$/);
  // Chyby ve vlastní službě: co se stalo, je ve stavu i v logu.
  const unit = (rows) => `[Service]\n${rows.join('\n')}\n[Install]\nWantedBy=multi-user.target\n`;
  for (const [rows, status, log] of [
    [['User=nikdo', 'ExecStart=/srv/krypta/krypta-server'], 'status=217/USER', /status=217\/USER/],
    [['ExecStart=/srv/krypta/neni'], 'status=203/EXEC', /status=203\/EXEC/],
    [['WorkingDirectory=/srv/neni', 'ExecStart=/srv/krypta/krypta-server'], 'status=200/CHDIR', /status=200\/CHDIR/],
    [['User=deploy', 'WorkingDirectory=/srv/krypta-test', 'ExecStart=/srv/krypta/krypta-server'], 'status=1/FAILURE', /config\.ini: Permission denied/],
  ]) {
    save(S, '/etc/systemd/system/zk.service', unit(rows));
    type(S, 'sudo systemctl daemon-reload', 'sudo systemctl restart zk');
    const shown = type(S, 'systemctl status zk');
    assert.match(shown, /^× zk\.service\n/);
    assert.ok(shown.includes('failed (Result: exit-code)') && shown.includes(status), shown);
    assert.match(type(S, 'journalctl -u zk -n 6'), log);
  }
  save(S, '/etc/systemd/system/zk.service', unit(['User=deploy']));
  type(S, 'sudo systemctl daemon-reload');
  assert.match(type(S, 'sudo systemctl start zk'), /Unit zk\.service has a bad unit file setting/);
  save(S, '/etc/systemd/system/zk.service', unit(['User=deploy', 'MemoryMax=1G', 'ExecStart=/srv/krypta/krypta-server']));
  assert.match(type(S, 'sudo systemctl daemon-reload'), /^simulátor: řádku „MemoryMax=1G“/m, 'klíč, kterému simulátor nerozumí, nepřejde potichu');
});

test('bit na složce /tmp, dotaz před smazáním cizího souboru a volby, které simulátor nemá', () => {
  const { S } = start('prava');
  type(S, 'sudo touch /tmp/cizi', 'touch /tmp/moje');
  says(S, 'ls -ld /tmp', 'drwxrwxrwt 2 root root 4096 Jan  8 20:00 /tmp\n');
  says(S, 'rm -f /tmp/cizi', "rm: cannot remove '/tmp/cizi': Operation not permitted\n");
  says(S, 'mv /tmp/cizi ~/x', "mv: cannot move '/tmp/cizi' to '/home/deploy/x': Operation not permitted\n");
  says(S, 'rm /tmp/moje', '');
  type(S, 'touch a', 'chmod 444 a');
  assert.match(type(S, 'rm a'), /^simulátor: /);
  assert.ok(vps(S).fs['/home/deploy/a']);
  says(S, 'rm -f a', '');
  // Za -- už není volba, ale jméno souboru, i když vypadá jako -f.
  type(S, 'echo poklad > ./-f', 'chmod 400 ./-f', 'touch zdroj');
  for (const line of ['mv -- zdroj -f', 'rm -- -f']) assert.match(type(S, line), /^simulátor: do \/home\/deploy\/-f nesmíš psát/, line);
  says(S, 'cat ./-f', 'poklad\n');
  says(S, 'rm -f -- -f', '');
  type(S, 'sudo chown nobody /dev/null');
  says(S, 'wc -l /etc/hostname /srv/krypta/config.ini', ' 1 /etc/hostname\n 4 /srv/krypta/config.ini\n 5 total\n');
  for (const line of ['cp -v uklid.sh b', 'rm -v uklid.sh', 'mkdir -v b', 'less +F uklid.sh', 'free -h', 'uname -r', 'df -T', 'whoami --help', 'nano -l uklid.sh']) assert.match(type(S, line), /^simulátor: |^whoami: /, line);
  assert.equal(vps(S).fs['/home/deploy/b'], undefined);
});

test('jména, vzory, časy a návratové kódy se berou přesně', () => {
  const { S } = start('procesy');
  type(S, 'sudo useradd janak', 'sudo useradd jan.k', 'sudo usermod -s /bin/bash jan.k');
  says(S, 'tail -n 2 /etc/passwd', 'janak:x:1001:1001::/home/janak:/bin/sh\njan.k:x:1002:1002::/home/jan.k:/bin/bash\n');
  says(S, 'sudo usermod -s /bin/neni jan.k', "usermod: Warning: missing or non-executable shell '/bin/neni'\n");
  // Dvojtečka nebo neúplná cesta by v /etc/passwd rozbila celý účet, tak se odmítne dřív, než se něco změní.
  for (const [line, name] of [['sudo usermod -s /bin/bash: jan.k', 'usermod'], ['sudo usermod -s bash -aG adm jan.k', 'usermod'], ['sudo useradd -s /bin/bash: eva', 'useradd']]) {
    says(S, `${line}; echo $?`, `${name}: invalid shell '${line.split(' ')[3]}'\n3\n`);
  }
  says(S, 'groups jan.k; id eva', 'jan.k : jan.k\nid: ‘eva’: no such user\n');
  says(S, 'sudo useradd -g "" eva', "useradd: group '' does not exist\n");
  says(S, 'groups deploy nikdo nobody', 'deploy : deploy adm sudo\ngroups: ‘nikdo’: no such user\nnobody : nogroup\n');
  says(S, 'pgrep -a "^nahledy$"', '2214 /srv/krypta/nahledy\n');
  says(S, 'pgrep "nah.*y|cron"', '772\n2214\n');
  says(S, 'pgrep "^ahledy"; echo $?', '1\n');
  assert.doesNotMatch(type(S, 'sudo kill 1 && echo OK', 'sudo pkill cron && echo OK'), /OK/);
  // Program po sobě uklidí jen svůj zámek, ne složku, která se na jeho místo dostala.
  type(S, 'cd /srv/krypta', 'rm nahledy.lock', 'mkdir nahledy.lock', 'touch nahledy.lock/x', 'kill 2214');
  says(S, 'ls nahledy.lock', 'x\n');
  const { S: swapped } = start('procesy');
  type(swapped, 'cd /srv/krypta', 'mv nahledy.lock stary', 'echo poklad > nahledy.lock', 'kill 2214');
  says(swapped, 'cat nahledy.lock', 'poklad\n');
  // Dlouhá volba jiného příkazu není zkratka pro něco, co ten příkaz znamená jinak.
  for (const line of ['sudo useradd --recursive eva', 'cp --parents kopirka /tmp', 'cp --append kopirka /tmp']) assert.match(type(S, line), /^simulátor: \w+ neumí volbu --/, line);
  type(S, 'chmod --recursive 700 mapy');
  assert.equal(vps(S).fs['/srv/krypta/mapy/archiv'].m, 0o700);
  // Čas patří zápisu, ne prvnímu výpisu po něm. Smazaný soubor mění i čas své složky.
  const { S: later } = start('soubory');
  type(later, 'mkdir d', 'echo A > d/a', 'sleep 120', 'echo B > d/a; sleep 120', 'sleep 120');
  assert.match(type(later, 'ls -l d'), / 20:02 a\n$/);
  assert.match(type(later, 'ls -ld d'), / 20:00 d\n$/);
  assert.match(type(later, 'sudo useradd jana', 'ls -l /etc/passwd'), / Jan  8 20:0\d \/etc\/passwd\n$/);
  type(later, 'rm d/a');
  assert.match(type(later, 'ls -ld d'), / 20:07 d\n$/);
});

test('soubor služby: co systemd bere, co odmítne a co simulátor přizná, že neumí', () => {
  const { S } = start('sluzby');
  says(S, 'systemctl is-enabled ssh; systemctl is-enabled cron ssh && echo ano; systemctl is-enabled neni; echo $?', 'disabled\nenabled\ndisabled\nano\nnot-found\n4\n');
  assert.match(type(S, 'systemctl status ssh'), /ssh\.service; disabled;/);
  save(S, '/etc/systemd/system/holy.service', '[Service]\nExecStart=/srv/krypta/krypta-server\n');
  assert.match(type(S, 'systemctl status holy'), /holy\.service; static\)/);
  says(S, 'systemctl is-enabled holy; echo $?', 'static\n0\n');
  says(S, 'systemctl is-enabled logrotate.timer; echo $?; systemctl is-enabled undefined; echo $?', 'enabled\n0\nnot-found\n4\n');
  says(S, 'systemctl is-active logrotate.timer neni; echo $?; systemctl is-active neni logrotate.timer; echo $?; systemctl is-active neni krypta; echo $?', 'active\ninactive\n0\ninactive\nactive\n0\ninactive\ninactive\n3\n');
  says(S, 'systemctl is-active logrotate.timer undefined; systemctl status logrotate.timer', 'active\ninactive\n● logrotate.timer\n     Active: active\n');
  says(S, 'sudo mv /etc/systemd/system/holy.service /tmp/; systemctl is-enabled holy; echo $?; systemctl is-active neni; echo $?', 'not-found\n4\ninactive\n4\n');
  const unit = (rows) => { save(S, '/etc/systemd/system/z.service', `[Service]\nUser=deploy\nWorkingDirectory=/srv/krypta\n${rows}\n`); return type(S, 'sudo systemctl daemon-reload', 'sudo systemctl restart z'); };
  assert.match(unit('ExecStart=-'), /has a bad unit file setting/);
  assert.match(unit('ExecStart=krypta/krypta-server'), /has a bad unit file setting/);
  assert.equal(unit('ExecStart=-/srv/krypta/krypta-server'), '');
  assert.match(unit('ExecStart=/srv/krypta/krypta-server\nRestart=on-failure\nRestartSec=60'), /řádku „RestartSec=60“/);
  assert.match(unit('ExecStart=/srv/krypta/krypta-server\nRestart=ano'), /řádku „Restart=ano“/);
  says(S, 'journalctl -u z -n 0', '-- No entries --\n');
  // Po slušném konci zvedne službu on-success a always, po KILL naopak on-failure a always.
  for (const [restart, afterTerm, afterKill] of [['on-success', 'active', 'failed'], ['on-failure', 'inactive', 'active'], ['always', 'active', 'active']]) {
    for (const [signal, state] of [['TERM', afterTerm], ['KILL', afterKill]]) {
      assert.equal(unit(`ExecStart=/srv/krypta/krypta-server\nRestart=${restart}`), '');
      type(S, `kill -${signal} $(pgrep krypta-server)`);
      says(S, 'systemctl is-active z', `${state}\n`);
    }
  }
  assert.equal(type(S, 'journalctl -u z -n 2').trim().split('\n').length, 2);
});

test('co simulátor neumí, to řekne a nic nezmění', () => {
  const { S } = start('prava');
  const world = () => JSON.stringify([vps(S).fs, vps(S).procs, vps(S).units]);
  type(S, 'ls -l /srv/krypta');
  const before = world();
  for (const line of ['ls -lt', 'ls --sort=size', 'stat uklid.sh', "stat -c '%y' uklid.sh", 'chmod 4755 uklid.sh', 'chmod u+s uklid.sh', 'chmod +t .', 'chmod -v 600 uklid.sh', 'sudo chown --from=deploy root uklid.sh', 'sudo useradd -u 5000 eva', 'sudo groupadd -g 5000 nova',
    'sudo usermod -L nobody', 'adduser eva', 'sudo userdel nobody', 'ps -eo pid', 'top', 'kill -STOP 1', 'journalctl -f', 'systemctl list-units', 'sudo systemctl mask cron', 'sudo systemctl stop cron', 'man ssh', 'ln -s a b', '/srv/krypta/krypta-server', 'find . -newer uklid.sh', 'touch -d zítra uklid.sh']) {
    assert.match(type(S, line), /simulátor|Unknown command verb/, line);
    assert.equal(world(), before, `${line} něco změnil`);
  }
});

// ---------------------------------------------------------------- úkoly

test('každý úkol jde splnit i jinak než podle ukázaného postupu', async () => {
  const ways = {
    'kde-jsem': (S) => { type(S, 'cd /var/log/krypta/', 'okno 1', 'cd ../../srv/krypta/mapy/archiv/2026'); },
    cteni: (S) => { type(S, 'cd /srv/krypta/logs', 'grep -n " ERROR " server.log.1 | tee ~/chyby.txt', 'cd ../mapy', 'echo "$(pwd)/archiv/2025/duchove.ini" > ~/kde.txt'); },
    soubory: (S) => { type(S, 'mkdir zaloha mapy', 'cp -r stahovani zaloha', 'cd stahovani', 'mv drak.map labyrint.map ../mapy', "rm 'sleva na mece.txt' config.ini", 'cd ..', 'rmdir stahovani'); },
    prava: (S) => { type(S, 'cd /srv/turnaj', 'chmod o+x .', 'chmod u=rwx,go= losovani.sh', 'chmod go+r tabulka.txt', 'chmod go-rwx rozhodci'); },
    uzivatele: (S) => { type(S, 'sudo groupadd grafici', 'sudo useradd -m -s /bin/bash -G grafici petr', 'sudo gpasswd -a jana grafici', 'sudo mkdir /srv/krypta/grafika', 'sudo chown petr:grafici /srv/krypta/grafika', 'sudo chmod u=rwx,g=rwx,o= /srv/krypta/grafika'); },
    procesy: (S) => { type(S, 'sudo kill 2417', 'killall pocitadlo', 'kill -9 2458', 'rm -f /srv/krypta/*.lock'); },
    sluzby: (S) => {
      type(S, 'sudo useradd turnaj', 'sudo chown -R turnaj /srv/turnaj', 'sudo chmod o= /srv/turnaj/config.ini', 'sudo chgrp turnaj /srv/turnaj/config.ini');
      save(S, '/etc/systemd/system/turnaj.service', '[Service]\nUser=turnaj\nWorkingDirectory=/srv/turnaj\nExecStart=/srv/turnaj/turnaj-server\n[Install]\nWantedBy=multi-user.target\n');
      type(S, 'sudo systemctl daemon-reload', 'sudo systemctl enable --now turnaj', 'pkill -KILL turnaj-server', 'sudo systemctl restart turnaj');
    },
  };
  for (const [id, way] of Object.entries(ways)) {
    const { S } = await task(id);
    way(S);
    assert.ok(S.course.finished, `${id}: ${JSON.stringify(goals(S))} ${S.course.advice}\n${termText(S)}`);
  }
});

test('zkratka, po které by svět v pořádku nebyl, se nepočítá a kurz řekne proč', async () => {
  // [lekce, příkazy, kolikátý cíl nesmí platit, co má říct rada]
  const cases = [
    ['kde-jsem', ['cd /srv/krypta/mapy/archiv/2026', 'okno 1', 'cd /var/log/krypta'], 0, /prohozené/],
    ['kde-jsem', ['exit'], 1, /odhlášené/],
    ['cteni', ['grep -i error /srv/krypta/logs/server.log.1 > ~/chyby.txt'], 0, /i řádky, které chyba nejsou/],
    ['cteni', ['grep ERROR /srv/krypta/logs/server.log > ~/chyby.txt'], 0, /z dneška/],
    ['cteni', ['grep ERROR /srv/krypta/logs/server.log.1 >> ~/chyby.txt', 'grep ERROR /srv/krypta/logs/server.log.1 >> ~/chyby.txt'], 0, /víckrát/],
    ['cteni', ['cd /srv/krypta', 'find . -name duchove.ini > ~/kde.txt'], 1, /úplná cesta/],
    ['cteni', ['find /srv > ~/kde.txt'], 1, /jen jedna/],
    ['soubory', ['mkdir mapy', 'mv stahovani/*.map mapy/', 'cp -r stahovani zaloha', 'rm -r stahovani'], 0, /Začít úkol znovu/],
    ['soubory', ['mv stahovani zaloha'], 1, null],
    ['soubory', ['cp -r stahovani zaloha', 'mv stahovani/drak.map mapy'], 1, /je soubor, ne složka/],
    ['prava', ['chmod 644 /srv/turnaj/tabulka.txt'], 1, /ke vstupu potřebují/i],
    ['prava', ['chmod -R 777 /srv/turnaj'], 1, /zapisovat kdokoli/],
    ['prava', ['chmod 700 /srv/turnaj/losovani.sh', 'chmod 000 /srv/turnaj/rozhodci'], 2, null],
    ['uzivatele', ['sudo groupadd grafici', 'sudo usermod -G grafici jana'], 1, /bez `-a`/],
    ['uzivatele', ['sudo useradd petr'], 0, /nemá domovskou složku/],
    ['uzivatele', ['sudo useradd -m -s /bin/bash petr', 'mkdir /srv/krypta/grafika', 'chmod 777 /srv/krypta/grafika'], 2, /pořád smí i ostatní/],
    ['procesy', ['pkill -9 pocitadlo'], 1, /Začít úkol znovu/],
    ['procesy', ['pkill odesilac'], 2, /Slušně už to nepůjde/],
    ['procesy', ['pkill -9 odesilac'], 2, /už neběží, takže zámek jen překáží/],
    ['procesy', ['pkill krypta-server'], 3, /Ukončil jsi i samotnou hru/],
    ['sluzby', ['sudo systemctl stop krypta'], 3, /Ostrá hra teď neběží/],
    // Ostatní nejsou jen nobody: dostane se k tomu i účet, který je ve skupině souboru.
    ['prava', ['sudo chgrp adm /srv/turnaj/losovani.sh', 'sudo usermod -aG adm www-data', 'chmod 750 /srv/turnaj/losovani.sh', 'chmod 755 /srv/turnaj'], 0, /dostane účet `www-data`/],
    ['uzivatele', ['sudo groupadd grafici', 'sudo useradd -m -s /bin/bash -G grafici petr', 'sudo usermod -aG grafici jana', 'sudo usermod -aG grafici www-data', 'mkdir /srv/krypta/grafika', 'sudo chgrp grafici /srv/krypta/grafika', 'chmod 770 /srv/krypta/grafika'], 2, /i účet `www-data`/],
    // Hledaný soubor musí na té cestě opravdu ležet.
    ['kde-jsem', ['cd /srv/krypta/mapy/archiv/2026', 'rm drak.map'], 0, /`drak\.map` už pod .* není/],
    ['cteni', ['find /srv -name duchove.ini > ~/kde.txt', 'rm -r /srv/krypta/mapy/archiv/2025'], 1, /`duchove\.ini` už pod .* není/],
    ['uzivatele', ["echo 'grafici:x:1010:petr,jana' | sudo tee -a /etc/group"], 1, null],
    ['uzivatele', ['sudo rm /etc/passwd', 'mkdir /srv/krypta/grafika', 'chmod 700 /srv/krypta/grafika'], 2, /„Začít úkol znovu“/],
    ['procesy', ['sudo rm -r /srv/turnaj', 'pkill pocitadlo'], 1, /už na serveru není/],
  ];
  for (const [id, lines, goal, advice] of cases) {
    const { S, go } = await task(id);
    go(...lines);
    assert.equal(S.course.finished, false, `${id}: ${lines.join('; ')}`);
    assert.equal(goals(S)[goal], false, `${id}: ${lines.join('; ')}`);
    if (advice) assert.match(S.course.advice ?? '', advice, `${id}: ${lines.join('; ')}`);
  }
});

test('turnaj jako služba platí, až když vydrží i restart a běží pod vlastním účtem', async () => {
  const { S, go } = await task('sluzby');
  const unit = (user) => `[Service]\nUser=${user}\nWorkingDirectory=/srv/turnaj\nExecStart=/srv/turnaj/turnaj-server\n[Install]\nWantedBy=multi-user.target\n`;
  const path = '/etc/systemd/system/turnaj.service';
  save(S, path, unit('turnaj'));
  go('sudo systemctl enable --now turnaj');
  assert.match(S.course.advice, /Účet `turnaj` na serveru není/);
  go('sudo useradd -r turnaj', 'sudo systemctl restart turnaj');
  assert.match(S.course.advice, /Port 9000 pořád drží/);
  go('pkill turnaj-server', 'sudo chmod 600 /srv/turnaj/config.ini', 'sudo systemctl restart turnaj');
  assert.match(S.course.advice, /nesmí přečíst/);
  save(S, path, unit('deploy'));
  go('sudo systemctl daemon-reload', 'sudo systemctl restart turnaj');
  assert.equal(goals(S)[0], false);
  assert.match(S.course.advice, /má běžet jako `turnaj`/);
  save(S, path, unit('turnaj'));
  go('sudo chown turnaj /srv/turnaj/config.ini', 'sudo systemctl daemon-reload', 'sudo systemctl disable turnaj', 'sudo systemctl restart turnaj');
  assert.match(S.course.advice, /po restartu serveru by nenaběhla/);
  save(S, path, `${unit('turnaj')}# poznámka\n`);
  go('sudo systemctl status turnaj');
  assert.match(S.course.advice, /podle staré verze/);
  go('sudo systemctl daemon-reload', 'sudo systemctl enable turnaj');
  assert.ok(S.course.finished, S.course.advice);
});

test('záloha platí v kterékoli podsložce a cesta k souboru tam, kde soubor opravdu je', async () => {
  const deep = await task('soubory');
  deep.go('mkdir -p ~/zaloha/leden ~/mapy', 'cp -r ~/stahovani ~/zaloha/leden/kopie', 'mv ~/stahovani/*.map ~/mapy', 'rm -r ~/stahovani');
  assert.ok(deep.S.course.finished, deep.S.course.advice);
  const moved = await task('cteni');
  moved.go('mv /srv/krypta/mapy/archiv/2025 /srv/krypta/stare', 'find /srv -name duchove.ini > ~/kde.txt');
  assert.deepEqual(goals(moved.S), [false, true]);
  for (const [from, right] of [['/srv/.', true], ['//srv/krypta/logs/..', true], ['.', false]]) {
    moved.go(`cd /srv; find ${from} -name duchove.ini > ~/kde.txt; cd`);
    assert.equal(goals(moved.S)[1], right, from);
  }
  for (const end of ['/', '/.', '/..']) {
    moved.go(`echo /srv/krypta/stare/duchove.ini${end} > ~/kde.txt`);
    assert.equal(goals(moved.S)[1], false, end);
  }
  // Dvě kopie, dvě cesty: patří tam jedna a rada řekne, jak ji vybrat.
  const twice = await task('cteni');
  twice.go('cp /srv/krypta/mapy/archiv/2025/duchove.ini /srv/krypta/', 'find /srv -name duchove.ini > ~/kde.txt');
  assert.equal(goals(twice.S)[1], false);
  assert.match(twice.S.course.advice, /je teď na serveru víckrát.*`\| head -n 1`/);
  twice.go('find /srv -name duchove.ini | head -n 1 > ~/kde.txt');
  assert.equal(goals(twice.S)[1], true);
  // K přidávání souborů stačí w a x, a co si hráč nazve .lock sám, to zámek není.
  const drop = await task('uzivatele');
  drop.go('sudo groupadd grafici', 'sudo useradd -m -s /bin/bash -G grafici petr', 'sudo usermod -aG grafici jana', 'mkdir /srv/krypta/grafika', 'sudo chgrp grafici /srv/krypta/grafika', 'chmod 730 /srv/krypta/grafika');
  assert.ok(drop.S.course.finished, drop.S.course.advice);
  // Domov je tam, kde ho má účet v /etc/passwd, ne tam, kde by ho založilo useradd -m.
  const elsewhere = await task('uzivatele');
  elsewhere.go('sudo useradd -m -s /bin/bash petr', "sudo sed -i 's,/home/petr,/srv/petr,' /etc/passwd");
  assert.equal(goals(elsewhere.S)[0], false);
  assert.match(elsewhere.S.course.advice, /má `petr` domov v `\/srv\/petr`/);
  elsewhere.go('sudo mkdir /srv/petr', 'sudo chown petr: /srv/petr');
  assert.equal(goals(elsewhere.S)[0], true);
  for (const [home, right] of [['/srv/petr/', true], ['/srv//petr', true], ['/srv/krypta/../petr/.', true], ['/srv/chybi/../petr', false]]) {
    elsewhere.go(`sudo sed -i 's,^\\(petr:.*:\\)/[^:]*:,\\1${home}:,' /etc/passwd`);
    assert.ok(vps(elsewhere.S).fs['/etc/passwd'].c.includes(`:${home}:`), home);
    assert.equal(goals(elsewhere.S)[0], right, home);
  }
  elsewhere.go("sudo sed -i 's,/srv/chybi/../petr,/srv/petr,' /etc/passwd", 'sudo chown deploy /srv', 'chmod 700 /srv');
  assert.equal(goals(elsewhere.S)[0], false);
  assert.match(elsewhere.S.course.advice, /do své domovské složky nedostane.*`sudo chmod a\+x \/srv`/);
  elsewhere.go('sudo chmod a+x /srv');
  assert.equal(goals(elsewhere.S)[0], true);
  const mine = await task('procesy');
  mine.go('mkdir /srv/krypta/stare.lock', 'pkill preklad-map', 'pkill pocitadlo', 'pkill -KILL odesilac', 'rm /srv/krypta/odesilac.lock');
  assert.ok(mine.S.course.finished, mine.S.course.advice);
  const near = await task('kde-jsem');
  near.go('okno 1', 'mv /srv/krypta/mapy/archiv/2026/drak.map /srv/krypta/mapy', 'cd /srv/krypta/mapy');
  assert.equal(goals(near.S)[0], true);
});

test('služba, která naběhne jen teď, za hotovou neplatí', async () => {
  const { S, go } = await task('sluzby');
  go('sudo useradd -r turnaj', 'sudo chown turnaj /srv/turnaj/config.ini', 'sudo chmod 600 /srv/turnaj/config.ini', 'pkill turnaj-server');
  const path = '/etc/systemd/system/turnaj.service';
  // Jiný program ani stejný program s cizím nastavením turnaj není, i kdyby běžel na správném portu.
  type(S, 'mkdir /tmp/jinde', 'echo port=9000 > /tmp/jinde/config.ini');
  for (const [folder, exec, advice] of [['/tmp/jinde', '/srv/krypta/krypta-server', /turnajový server je ale `\/srv\/turnaj\/turnaj-server`/], ['/tmp/jinde', '/srv/turnaj/turnaj-server', /Do `WorkingDirectory=` patří `\/srv\/turnaj`/]]) {
    save(S, path, `[Service]\nUser=turnaj\nWorkingDirectory=${folder}\nExecStart=${exec}\n[Install]\nWantedBy=multi-user.target\n`);
    go('sudo systemctl daemon-reload', 'sudo systemctl enable turnaj', 'sudo systemctl restart turnaj');
    assert.deepEqual(goals(S), [false, true, true, true]);
    assert.match(S.course.advice, advice);
  }
  go('sudo systemctl disable --now turnaj');
  const unit = (target) => `[Service]\nUser=turnaj\nWorkingDirectory=/srv/turnaj\nExecStart=/srv/turnaj/turnaj-server\n[Install]\nWantedBy=${target}\n`;
  save(S, path, unit('multiuser.target'));
  go('sudo systemctl enable --now turnaj');
  assert.deepEqual(goals(S), [false, true, true, true]);
  assert.match(S.course.advice, /v cíli, kterého server při startu nedosáhne/);
  save(S, path, unit('multi-user.target'));
  go('sudo chmod 000 /srv/turnaj/turnaj-server', 'sudo systemctl daemon-reload', 'sudo systemctl enable turnaj');
  assert.equal(S.course.finished, false, 'program po restartu nejde spustit');
  go('sudo chmod 755 /srv/turnaj/turnaj-server', 'sudo systemctl restart turnaj');
  assert.ok(S.course.finished, S.course.advice);
});

test('po opravě příčiny kurz řekne, že službu je potřeba pustit znovu', () => {
  const { S } = at('sluzby', 'oprava');
  type(S, 'sudo chown deploy:deploy /srv/krypta-test/config.ini', 'journalctl -u krypta-test -n 20');
  assert.match(S.course.advice, /Příčina pádu je pryč.*`sudo systemctl restart krypta-test`/);
  type(S, 'sudo systemctl restart krypta-test', 'systemctl status krypta-test');
  assert.equal(course.stepOf(S).id, 'sam');
});

/** Příkazy, které hráči nabízí rada na obrazovce. */
const offered = (S) => [...(S.course.advice ?? '').matchAll(/`((?:sudo |mv |cp |mkdir |chmod |rm |ssh )[^`]+)`/g)].map(([, line]) => line);

test('rada vede ven i z rozbitého světa, jde rovnou vložit a hráči nic nesmaže', async () => {
  // [lekce, čím to hráč rozbil, co rada řekne, co musí hráč dodělat sám]. Slovo „poklad“ je obsah, o který nesmí přijít.
  const cases = [
    ['cteni', ['sudo touch ~/chyby.txt'], /patří účtu `root`/],
    ['cteni', ['mkdir ~/chyby.txt', 'echo poklad > ~/chyby.txt/a', 'touch ~/chyby.txt_stary'], /je složka, výsledek patří do souboru/],
    ['cteni', ['chmod 600 /srv/krypta/logs'], /`sudo chmod \+rx \/srv\/krypta\/logs`/],
    ['cteni', ['chmod 000 /srv/krypta/logs/server.log.1'], /teď nepřečteš/],
    ['cteni', ['mv /srv/krypta/mapy/archiv "/srv/krypta/moje mapy"', 'chmod 000 "/srv/krypta/moje mapy"'], /`sudo chmod \+rx '\/srv\/krypta\/moje mapy'`/],
    ['soubory', ['mv ~/stahovani/drak.map ~/mapy'], /je soubor, ne složka/],
    ['soubory', ['echo poklad > ~/mapy'], /je soubor, ne složka/],
    ['soubory', ['echo poklad > ~/zaloha_stary; echo omyl > ~/zaloha'], /je to soubor, ne složka/],
    ['soubory', ['cp -r ~/stahovani ~/zaloha; rm -r ~/stahovani'], /v záloze zůstaly/],
    ['soubory', ['mkdir -p "zaloha/moje kopie"; cp -r stahovani "zaloha/moje kopie/"; rm -r stahovani'], /`cp '.*moje kopie\/stahovani\/drak\.map' '.*labyrint\.map'/],
    ['soubory', ['chmod 000 ~/stahovani'], /ti chybí práva.*`chmod u\+rwx/],
    ['soubory', ['sudo chown www-data ~/stahovani'], /`sudo chown deploy \/home\/deploy\/stahovani` a `chmod u\+rwx/],
    ['soubory', ['chmod 000 ~/stahovani/*.map; mv ~/stahovani ~/zaloha'], /nesmíš číst/],
    ['soubory', ['cp -r stahovani zaloha; rm -r stahovani; mkdir mapy; echo poklad > mapy/moje.map; echo cizi > zaloha/moje.map'], /v záloze zůstaly/],
    ['soubory', ['mkdir mapy; echo poklad > mapy/drak.map'], /není ta mapa, která byla ve `stahovani`/],
    ['soubory', ['mv "stahovani/sleva na mece.txt" mapy'], /`mv ~\/mapy '\/home\/deploy\/stahovani\/sleva na mece\.txt'`/],
    ['uzivatele', ['sudo groupadd grafici; sudo useradd -g grafici -s /bin/bash petr'], /`sudo chown petr: \/home\/petr`/],
    ['procesy', ['pkill -KILL odesilac; echo poklad > /srv/krypta/odesilac.lock'], /soubor, který takhle program nenechal/],
    ['procesy', ['pkill -KILL odesilac; cd /srv/krypta; mv odesilac.lock old; touch odesilac.lock; chmod 400 odesilac.lock'], /Nemaž to, ukliď to stranou: `mv /],
    ['procesy', ['echo poklad > /srv/turnaj/vysledky.txt', 'pkill -KILL odesilac'], /zámek jen překáží/],
    ['prava', ['chmod 755 /srv/turnaj; chmod 700 /srv/turnaj/losovani.sh /srv/turnaj/rozhodci; chmod 244 /srv/turnaj/tabulka.txt'], /nepřečteš ani ty/],
    ['uzivatele', ['echo poklad | sudo tee /home/petr', 'sudo useradd -m -s /bin/bash petr'], /je soubor, domov musí být složka/],
    ['uzivatele', ['echo poklad > /srv/krypta/grafika'], /je soubor, má to být složka/],
    ['procesy', ['pkill -KILL odesilac; sudo chown root /srv/krypta/odesilac.lock'], /`rm -f \/srv\/krypta\/odesilac\.lock`/],
    ['procesy', ['chmod 000 /srv/krypta/*.lock', 'pkill -KILL odesilac'], /`rm -f \/srv\/krypta\/odesilac\.lock`/],
    ['soubory', ['cp -r ~/stahovani ~/zaloha; mkdir mapy; mv stahovani/labyrint.map mapy; rm -r stahovani; echo poklad | sudo tee mapy/drak.map'], /není ta mapa, která byla ve `stahovani`/],
    ['uzivatele', ['sudo chown root /srv/krypta'], /nesmíš psát, takže v ní složku nezaložíš/],
    ['procesy', ['rm /srv/krypta/odesilac.lock; mkdir /srv/krypta/odesilac.lock; echo poklad > /srv/krypta/odesilac.lock/a; pkill -KILL odesilac'], /Na místě zámku je teď složka/],
    ['sluzby', ['sudo mkdir /etc/systemd/system/turnaj.service; echo poklad | sudo tee /etc/systemd/system/turnaj.service/a'], /je složka, má to být soubor/],
    ['sluzby', ['sudo groupadd turnaj', 'sudo useradd -r turnaj', 'exit'], /`ssh vps-01`/, ['sudo useradd -r -g turnaj turnaj']],
  ];
  for (const [id, wrong, advice, rest = []] of cases) {
    const { box, S, go } = await task(id);
    const label = `${id}: ${wrong.join('; ')}`;
    go(...wrong);
    assert.match(S.course.advice ?? '', advice, label);
    for (let n = 0; n < 3 && offered(S).length; n += 1) go(...offered(S));
    go(...rest);
    screenOf(box);
    for (const [line, text] of course.stepOf(S)?.help ?? []) {
      if (line.startsWith('sudo nano')) save(S, line.slice(10), text.slice(text.indexOf('\n') + 1));
      else go(line);
    }
    assert.ok(S.course.finished, `${label} -> ${S.course.advice}`);
    if (label.includes('poklad')) assert.ok(Object.values(vps(S).fs).some(({ c }) => c === 'poklad\n'), `${label}: rada smazala hráčův soubor`);
  }
  // Program, který účet služby nesmí spustit, a složka, do které se krok nedostane.
  const shut = await task('sluzby');
  shut.go('chmod 700 /srv/turnaj/turnaj-server', 'sudo useradd -r turnaj', 'sudo chown turnaj /srv/turnaj/config.ini', 'sudo chmod 600 /srv/turnaj/config.ini', 'pkill turnaj-server');
  save(shut.S, '/etc/systemd/system/turnaj.service', '[Service]\nUser=turnaj\nWorkingDirectory=/srv/turnaj\nExecStart=/srv/turnaj/turnaj-server\n[Install]\nWantedBy=multi-user.target\n');
  shut.go('sudo systemctl enable --now turnaj');
  assert.match(shut.S.course.advice, /nesmí spustit/);
  shut.go(...offered(shut.S), 'sudo systemctl restart turnaj');
  assert.ok(shut.S.course.finished, shut.S.course.advice);
  const closed = at('kde-jsem', 'nahoru');
  type(closed.S, 'cd', 'chmod 600 /srv/krypta/logs', 'cd ../mapy');
  assert.match(closed.S.course.advice, /`sudo chmod \+rx \/srv\/krypta\/logs`/);
  const twice = at('soubory', 'cp-r');
  type(twice.S, 'mkdir ~/pokus-zaloha', 'echo poklad > ~/pokus-zaloha/moje', 'cp -r ~/pokus ~/pokus-zaloha');
  type(twice.S, ...offered(twice.S), 'cp -r ~/pokus ~/pokus-zaloha', 'ls ~/pokus-zaloha');
  assert.equal(course.stepOf(twice.S).id, 'mv', twice.S.course.advice);
  says(twice.S, 'cat ~/pokus-zaloha_stary/moje', 'poklad\n');
  type(twice.S, 'echo poklad > ~/pokus/test.ini', 'ls ~/pokus');
  assert.match(twice.S.course.advice, /`mv` by ho přepsal.*`mv ~\/pokus\/test\.ini ~\/pokus\/test\.ini_stary`/);
  // Co překáželo už před úkolem, to úkol odloží vedle, takže výsledky mají kam přijít.
  const busy = at('procesy', 'cizi');
  type(busy.S, 'echo poklad > /srv/krypta/preklad-map.lock', 'kill 772');
  says(busy.S, 'cat /srv/krypta/preklad-map.lock; cat /srv/krypta/preklad-map.lock.zaloha', 'poklad\n');
  const early = at('procesy', 'cizi');
  type(early.S, 'sudo mkdir -p /srv/turnaj/vysledky.txt', 'echo poklad | sudo tee /srv/turnaj/vysledky.txt/a', 'kill 772', 'pkill pocitadlo', 'pkill preklad-map', 'pkill -KILL odesilac', 'rm /srv/krypta/odesilac.lock');
  assert.ok(early.S.course.finished, early.S.course.advice);
  assert.equal(vps(early.S).fs['/srv/turnaj.zaloha/vysledky.txt/a'].c, 'poklad\n');
  // Bez práva na sudo nebo bez klíče už cesta zpátky není, zbývá tlačítko, a to takové, které pomůže.
  for (const line of ['echo x | sudo tee /etc/group', 'echo x | sudo tee /etc/passwd']) {
    const { S, go } = await task('uzivatele');
    go(line);
    assert.match(S.course.advice, /správce nepůjčíš.*„Začít úkol znovu“/, line);
  }
  const { S, go } = await task('prava');
  go('rm ~/.ssh/authorized_keys', 'exit', 'ssh vps-01');
  assert.match(S.course.advice, /Přihlášení na `vps-01` se cestou rozbilo.*„Od začátku“/);
});

test('ukázaný příkaz ani program nesmaže, co si hráč uložil na místo zámku nebo mapy', async () => {
  /** Hráč jde jen podle toho, co je na obrazovce, a po každém příkazu se na ni podívá znovu. */
  const follow = (screen) => {
    const { id } = screen.view().step;
    screen.help();
    for (const done = []; screen.view().step?.id === id;) {
      const { command, help } = screen.view().step;
      const next = (command?.split('\n') ?? help.map(({ code }) => code)).find((line) => !done.includes(line));
      assert.ok(next, `${id}: ${screen.view().advice}`);
      screen.type(next);
      done.push(next);
    }
  };
  const kept = (box, count) => assert.equal(Object.values(vps(box.S).fs).filter(({ c }) => c === 'poklad\n').length, count);
  const box = at('procesy', 'zamek');
  type(box.S, 'echo poklad > /srv/krypta/kopirka.lock');
  assert.match(box.S.course.advice, /Nemaž to, ukliď to stranou/);
  follow(screenOf(box));
  kept(box, 1);
  const busy = await atTask('procesy');
  busy.screen.type('pkill -9 odesilac; echo poklad > /srv/krypta/odesilac.lock');
  follow(busy.screen);
  kept(busy.box, 1);
  const maps = await atTask('soubory');
  maps.screen.type('mkdir mapy; echo poklad | tee mapy/moje.map mapy/drak.map; echo cizi > stahovani/moje.map');
  follow(maps.screen);
  kept(maps.box, 2);
  // Složka úkolu, kterou si hráč založil dřív, zůstane vedle i s vlastníkem a právy.
  for (const id of ['procesy', 'sluzby']) {
    const taken = start(id);
    type(taken.S, 'sudo mkdir /srv/turnaj', 'sudo chmod 700 /srv/turnaj');
    await createPlayer(screenOf(taken)).lesson();
    says(taken.S, "sudo stat -c '%U:%a %n' /srv/turnaj.zaloha", 'root:700 /srv/turnaj.zaloha\n');
  }
  // Úklid po Kubovi: co se nezkopíruje, co už v záloze leží a mapa s vlastními právy.
  for (const [line, check, left] of [
    ['echo poklad > stahovani/moje.map; chmod 200 stahovani/moje.map', 'sudo cat stahovani_stary/moje.map', 'poklad\n'],
    ['mkdir -p zaloha/stahovani; echo poklad > zaloha/stahovani/drak.map', 'cat zaloha/stahovani_stary/drak.map', 'poklad\n'],
    ['cp -r stahovani zaloha; mkdir zaloha/stahovani; echo poklad > zaloha/stahovani/drak.map', 'cat zaloha/stahovani_stary/drak.map', 'poklad\n'],
    ['mkdir mapy; cp stahovani/drak.map mapy/; chmod 600 mapy/drak.map', "stat -c '%a' mapy/drak.map_stary", '600\n'],
  ]) {
    const tidy = await atTask('soubory');
    tidy.screen.type(line);
    follow(tidy.screen);
    says(tidy.box.S, check, left);
  }
  // Výsledné soubory, zámek jiného programu a soubor místo složky.
  for (const [id, line, aside] of [
    ['cteni', 'echo poklad | tee chyby.txt kde.txt', 'chyby.txt_stary kde.txt_stary'], ['soubory', 'echo poklad > mapy', 'mapy_stary'],
    ['procesy', 'pkill -9 preklad-map; echo poklad > /srv/krypta/preklad-map.lock', '/srv/krypta/preklad-map.lock_stary'], ['uzivatele', 'echo poklad > /srv/krypta/grafika; chmod 600 /srv/krypta/grafika', '/srv/krypta/grafika_stary'],
  ]) {
    const own = await atTask(id);
    own.screen.type(line);
    follow(own.screen);
    says(own.box.S, `cat ${aside}`, 'poklad\n'.repeat(aside.split(' ').length));
  }
  // Postup přečtený jednou na začátku a dodržený do konce, i když některý příkaz cestou selže.
  for (const [id, line, text] of [
    ['cteni', 'echo poklad > chyby.txt; touch kde.txt; chmod 555 ~', 'poklad\n'], ['soubory', 'mkdir -p zaloha/stahovani; echo poklad > zaloha/stahovani/drak.map; chmod 555 zaloha', 'poklad\n'],
    ['soubory', 'chmod 200 stahovani/config.ini', 'port = 7777\n'], ['soubory', 'mkdir zaloha; chmod 555 zaloha', 'port = 7777\n'], ['soubory', 'mv stahovani stare; echo x > stahovani; echo poklad > zaloha', 'poklad\n'],
  ]) {
    const { box: blind, screen } = await atTask(id);
    screen.type(line);
    screen.help();
    for (const { code, text } of screen.view().step.help) {
      assert.doesNotMatch(text, /`/, 'postup se vypisuje jako prostý text');
      screen.type(code);
    }
    assert.ok(Object.values(vps(blind.S).fs).some(({ c }) => c === text), `${id}: ${line}`);
  }
  // Ochrana platí i pro krok, do kterého hráč se souborem teprve vstoupí, a svět při tom jen čte.
  for (const [id, line, place] of [['cteni', 'echo poklad > varovani.txt', 'varovani.txt_stary'], ['soubory', 'mkdir pokus; echo poklad > pokus/test.ini; echo poklad2 > pokus/config.ini', 'pokus/test.ini_stary']]) {
    const before = start(id);
    type(before.S, line);
    await createPlayer(screenOf(before)).lesson();
    says(before.S, `cat ${place}`, 'poklad\n');
  }
  // Čí je obsah, to se nehádá: podobný ukázce, delší než ukázka i na místě souboru, který má krok zničit.
  const unit = '[Unit]\\nDescription=Poklad\\n[Service]\\nExecStart=/srv/vlastni\\n';
  for (const [id, line, text, left = 1] of [
    ['cteni', 'echo chybi mi duchove.ini | tee chyby.txt varovani.txt', 'chybi mi duchove.ini\n', 2], ['prava', 'echo poklad > /srv/krypta/cenik.txt', 'poklad\n'],
    ['sluzby', `printf "${unit}" | sudo tee /etc/systemd/system/krypta-test.service /etc/systemd/system/turnaj.service`, unit.replaceAll('\\n', '\n')],
  ]) {
    const own = start(id);
    type(own.S, line);
    await createPlayer(screenOf(own)).lesson();
    assert.equal(Object.values(vps(own.S).fs).filter(({ c }) => c === text).length, left, id);
  }
  // Rozepsaný pokus zůstane v editoru a jednou se schová.
  const draft = at('soubory', 'nano');
  const shown = () => screenOf(draft).view().step.command;
  assert.equal(shown(), 'nano ~/pokus/config.ini');
  type(draft.S, "sed -i 's/8080/808/' ~/pokus/config.ini");
  assert.equal(shown(), 'cp ~/pokus/config.ini ~/pokus/config.ini_stary && nano ~/pokus/config.ini');
  type(draft.S, 'cp ~/pokus/config.ini ~/pokus/config.ini_stary');
  assert.equal(shown(), 'nano ~/pokus/config.ini');
  const still = await atTask('soubory');
  still.screen.type('echo poklad > mapy');
  still.screen.help();
  const world = course.serialize(still.box.S);
  assert.match(still.screen.view().step.help[2].code, /^mv ~\/mapy ~\/mapy_stary && mkdir ~\/mapy$/);
  assert.equal(course.serialize(still.box.S), world);
  const shut = at('cteni', 'presmeruj');
  type(shut.S, 'echo poklad > varovani.txt');
  assert.match(shut.S.course.advice, /něco jiného než řádky z logu.*`mv ~\/varovani\.txt ~\/varovani\.txt_stary`/);
  // Nový prázdný soubor na místě zámku není zámek, i když vypadá stejně. Ani začátek úkolu ho nezahodí.
  const { S } = start('procesy');
  type(S, 'cd /srv/krypta', 'mv nahledy.lock old', 'touch nahledy.lock', 'chmod 400 nahledy.lock', 'kill 2214');
  says(S, 'ls old nahledy.lock', 'nahledy.lock  old\n');
  const early = at('procesy', 'cizi');
  type(early.S, 'cd /srv/krypta; touch preklad-map.lock; chmod 400 preklad-map.lock', 'kill 772', 'pkill preklad-map');
  says(early.S, "stat -c '%a %n' preklad-map.lock*", '400 preklad-map.lock.zaloha\n');
});

test('v cestě zálohy přežijí i desítky hráčových souborů', async () => {
  const { box, screen, player } = await atTask('soubory');
  screen.type('mkdir -p zaloha/stahovani');
  for (let i = 1; i <= 60; i += 1) screen.type(`echo moje${i} > zaloha/stahovani/f${i}; echo x > stahovani/f${i}`);
  await player.lesson();
  assert.equal(new Set(Object.values(vps(box.S).fs).map(({ c }) => /^moje\d+$/m.exec(c ?? '')?.[0]).filter(Boolean)).size, 60);
});

test('vynechaný řádek postupu hráče o nic nepřipraví a dá se dohnat', async () => {
  const { box, screen, player } = await atTask('soubory');
  const notes = () => Object.values(vps(box.S).fs).filter(({ c }) => c === 'poklad\n').length;
  screen.type('echo poklad > stahovani/moje.txt');
  screen.help();
  await player.follow(1); // bez zálohy
  const { step, advice } = screen.view();
  assert.ok(step.help.every(({ code }) => !code.startsWith('rm')), 'mazat ještě není co, záloha chybí');
  assert.match(step.help.at(-1).text, /Pokračování se ukáže, až bude bezpečné: teď by zničilo ~\/stahovani\/config\.ini/);
  assert.match(advice, /Vrať tam kopie: `cp ~\/mapy\/drak\.map ~\/mapy\/labyrint\.map ~\/stahovani\/`/);
  assert.equal(notes(), 1);
  await player.follow();
  assert.ok(box.S.course.finished);
  assert.equal(notes(), 1);
  // Každý úkol, pokaždé bez jiného řádku a potom jen podle postupu.
  for (const { id } of LINUX_COURSE.lessons) {
    const { box: fresh, player: whole } = await atTask(id);
    course.showHelp(fresh.S);
    const ready = structuredClone(fresh.S);
    await whole.follow();
    for (let skip = 0; skip < LINUX_COURSE.lessons.find((one) => one.id === id).steps.at(-1).help.length; skip += 1) {
      const again = { S: structuredClone(ready) };
      const { follow } = createPlayer(screenOf(again, { reload: false }));
      await follow(skip);
      if (!again.S.course.finished) await follow();
      assert.ok(again.S.course.finished, `${id} bez řádku ${skip + 1}: ${again.S.course.advice}`);
    }
  }
});

test('po běžném překlepu rada pojmenuje, co se stalo, a její příkaz to spraví', async () => {
  for (const [id, step, slip, says, then] of [
    ['soubory', 'mv', 'mv ~/pokus/config.ini ~/pokus/test.in', /teď jmenuje `~\/pokus\/test\.in`/, []],
    ['soubory', 'cp', 'sudo rm -r ~/pokus; sudo mkdir -p ~/pokus/2027; cp /srv/krypta/config.ini ~/pokus/', /`~\/pokus` patří účtu `root`/, ['cp /srv/krypta/config.ini ~/pokus/']],
    ['prava', 'slozka', 'mkdir -p /srv/krypta/tajne; chmod 700 /srv/krypta', /ani nedostane, nesmí projít přes `\/srv\/krypta`/, ['chmod 700 /srv/krypta/tajne', 'sudo -u nobody ls /srv/krypta/tajne']],
    ['uzivatele', 'zkouska', 'chmod 770 /srv/krypta', /ani nedostane, nesmí projít přes `\/srv\/krypta`/, ['sudo -u jana touch /srv/krypta/mapy/jeskyne.map']],
  ]) {
    const { S } = at(id, step);
    type(S, slip);
    assert.match(S.course.advice, says, slip);
    type(S, /`((?:mv|chmod|sudo chown) [^`]+)`/.exec(S.course.advice)[1], ...then, course.stepOf(S)?.command.split('\n').at(-1) ?? 'pwd');
    assert.notEqual(course.stepOf(S).id, step, `${slip}: ${S.course.advice}`);
  }
  // `mv` bez cíle na konci přepíše druhou mapu první. V záloze jsou obě a postup je odtamtud vezme.
  const { box, screen, player } = await atTask('soubory');
  screen.type('cp -r ~/stahovani ~/zaloha; mv ~/stahovani/drak.map ~/stahovani/labyrint.map');
  assert.match(box.S.course.advice, /`cp ~\/zaloha\/drak\.map ~\/zaloha\/labyrint\.map ~\/mapy\/`/);
  screen.help();
  await player.follow();
  assert.ok(box.S.course.finished, box.S.course.advice);
});

test('rada neopravuje, co už platí, a u chyby pojmenuje pravou příčinu', async () => {
  const unit = (head) => `[Unit]\nDescription=Turnaj\n\n${head}\nUser=turnaj\nWorkingDirectory=/srv/turnaj\nExecStart=/srv/turnaj/turnaj-server\n\n[Install]\nWantedBy=multi-user.target\n`;
  for (const [id, step, slip, says] of [
    ['uzivatele', 'zkouska', ['sudo -u jana touch /srv/krypta/mapy/jeskyne.map', 'ls -l /srv/krypta/mapyy'], /překlepy/], // platí, jen se hráč podíval vedle
    ['cteni', 'presmeruj', ['grep WARN /srv/krypta/logs/server.log > ~/varovani.txt', 'cat ~/varovni.txt'], /překlepy/],
    ['soubory', 'nano', [['/srv/krypta/config.ini', 'port = 8081\n']], /ostré nastavení hry, ne kopii/],
    ['soubory', 'mkdir', ['mkdir -p /pokus/2027'], /kořeni `\/`.*`~\/pokus`/],
    ['uzivatele', 'passwd', ['/etc/passwd'], /patří před cestu `cat`/],
    ['uzivatele', 'useradd', ['sudo useradd -m -s /bin/bash jana', 'id janaa'], /překlep/],
    ['uzivatele', 'g-w', ['chmod g=w /srv/krypta/mapy'], /`chmod g\+rwx \/srv\/krypta\/mapy`/],
    ['kde-jsem', 'relativni', ['cd /logs'], /`cd logs` bez lomítka/],
    ['prava', 'nobody', ['cd ~', 'sudo -u nobody cat config.ini'], /Napiš celou cestu/],
    ['uzivatele', 'skupina', ['sudo groupadd mapy; sudo usermod -aG jana mapy'], /přehozené: za `-aG` patří nejdřív skupina/],
    ['soubory', 'cp-r', ['mv ~/pokus ~/pokus-zaloha; ls ~/pokus-zaloha'], /`cp -r ~\/pokus-zaloha ~\/pokus`/],
    ['soubory', 'sam', ['cp -r ~/stahovani ~/zaloha; mv ~/stahovani/drak.map ~/mapy'], /`mv ~\/mapy ~\/stahovani\/drak\.map`.*`mkdir ~\/mapy`/],
    ['soubory', 'rm', ['rm ~/pokus'], /ta má zůstat.*`rm ~\/pokus\/test\.ini`/],
    ['uzivatele', 'sam', ['sudo useradd grafici'], /`grafici` je teď účet.*„Začít úkol znovu“/],
    ['prava', 'x', ['sudo ./uklid.sh'], /není, nebo mu chybí právo `x`/],
    ['sluzby', 'sam', ['sudo useradd -r turnaj; sudo chown turnaj /srv/turnaj/config.ini; pkill turnaj-server', ['/etc/systemd/system/turnaj.service', unit('[Service]').replace('/srv/turnaj\n', '/srv/krypta-test\n')], 'sudo systemctl enable --now turnaj', 'journalctl -u turnaj -n 20'], /Do `WorkingDirectory=` patří `\/srv\/turnaj`/],
    ['prava', 'sam', ['sudo -u nobody cat /srv/turnaj/losovani.sh'], /Odmítnutý je účet `nobody`, ne ty/],
    ['sluzby', 'enable', ['sudo systemctl enable kripta'], /`kripta\.service` systemd nezná/],
    ['sluzby', 'sam', ['sudo useradd -r turnaj; pkill turnaj-server', ['/etc/systemd/system/turnaj.service', unit('[Servce]')], 'sudo systemctl daemon-reload', 'sudo systemctl enable --now turnaj'], /soubor služby nevzal/],
  ]) {
    const { S } = at(id, step);
    for (const one of slip) Array.isArray(one) ? save(S, ...one) : type(S, one);
    assert.equal(course.stepOf(S).id, step, slip.join('; '));
    assert.match(S.course.advice, says, slip.join('; '));
  }
});

test('výklad mluví o výpisu jen k tomu, kdo napsal, co krok ukazuje', async () => {
  for (const { id } of LINUX_COURSE.lessons) assert.equal((await atTask(id)).box.S.course.apart, undefined, id);
  for (const [id, step, ...lines] of [
    ['procesy', 'term', 'kill -9 2214', 'rm /srv/krypta/nahledy.lock', 'ls /srv/krypta/*.lock'],
    ['cteni', 'find', 'cd /srv/krypta', "find . -name '*.map'"],
    ['cteni', 'grep', 'grep -i error /srv/krypta/logs/server.log'],
    ['procesy', 'term', 'kill 2214 && kill 2214; ls /srv/krypta/*.lock'], // druhý kill už nemá koho
    ['uzivatele', 'chown', 'chmod g+w /srv/krypta/mapy', 'sudo chown deploy:mapy /srv/krypta/mapy', 'ls -ld /srv/krypta/mapy'],
  ]) {
    const { S } = at(id, step);
    type(S, ...lines);
    assert.deepEqual(S.course.apart, [step], lines.join('; '));
  }
});

test('kdo přesune mapu dřív, než založí složku nebo zálohu, dojde podle postupu do konce', async () => {
  for (const slip of ['mv ~/stahovani/drak.map ~/mapy', 'mv ~/stahovani/labyrint.map ~/zaloha', 'mv ~/stahovani/drak.map ~/zaloha; mv ~/zaloha ~/zaloha_stary', 'cp ~/stahovani/drak.map ~/zaloha']) {
    const { box, screen, player } = await atTask('soubory');
    screen.type(slip);
    screen.help();
    await player.follow();
    assert.ok(box.S.course.finished, `${slip}: ${box.S.course.advice}`);
  }
});

test('řádek z logu není hráčova chyba a zastavení se v pokusech o start neopakuje', () => {
  const { S } = at('sluzby', 'oprava');
  assert.match(type(S, 'journalctl -u krypta-test -n 20'), /config\.ini: Permission denied/);
  assert.equal(S.course.advice, null);
  const { S: box } = at('sluzby', 'sam');
  save(box, '/etc/systemd/system/krypta-test.service', S.hosts['vps-01'].fs['/etc/systemd/system/krypta-test.service'].c.replace('User=deploy', 'User=nikdo'));
  type(box, 'sudo systemctl daemon-reload', 'sudo systemctl restart krypta-test');
  assert.equal(type(box, 'journalctl -u krypta-test -n 60').split('Scheduled restart job, restart counter is at 1.').at(-1).match(/Stopp|Deactivated/g), null);
  type(box, 'chmod 644 /srv/turnaj; sudo chown deploy /srv/turnaj; chmod 644 /srv/turnaj; mkdir -p ~/x/y; chmod 644 ~/x');
  assert.match(type(box, 'ls -l ~/x'), /^d\?{9} /m);
});

test('ověření platí podle toho, na co příkaz opravdu sáhl, ne kde hráč stojí nebo jak to napsal', () => {
  for (const [id, step, passes, ...lines] of [
    ['prava', 'nobody', true, 'cd /srv/krypta/logs', 'sudo -u nobody cat ../config.ini'],
    ['prava', 'nobody', true, 'sudo -u nobody head /srv/krypta/config.ini'],
    ['prava', 'nobody', false, 'sudo -u nobody cat config.ini', 'cd /srv/krypta'],
    ['prava', 'slozka', true, 'mkdir -p /srv/krypta/tajne; chmod 700 /srv/krypta/tajne', 'cd /srv/krypta/logs', 'sudo -u nobody ls ../tajne/'],
    ['prava', 'slozka', true, 'mkdir -p /srv/krypta/tajne; chmod 700 /srv/krypta/tajne', 'sudo -u nobody find /srv/krypta/tajne'],
    ['prava', 'slozka', false, 'mkdir -p /srv/krypta/tajne; chmod 700 /srv/krypta/tajne', 'mkdir -p /srv/krypta/logs/tajne; chmod 700 /srv/krypta/logs/tajne; sudo -u nobody ls /srv/krypta/logs/tajne'],
    ['uzivatele', 'useradd', true, 'sudo useradd -m -s /bin/bash jana', 'groups jana'],
    ['uzivatele', 'skupina', true, 'sudo groupadd mapy; sudo usermod -aG mapy jana', 'groups jana'],
    ['uzivatele', 'skupina', false, 'sudo groupadd mapy; sudo usermod -aG mapy jana', 'groups mapy'],
  ]) {
    const { S } = at(id, step);
    if (step === 'nobody') type(S, 'cd');
    type(S, ...lines);
    assert.equal(course.stepOf(S).id !== step, passes, lines.join('; '));
  }
});

test('zavřít složku služby před ostatními je správné řešení, ne závada', async () => {
  const { S, go } = await task('sluzby');
  go('sudo useradd -r -s /usr/sbin/nologin turnaj', 'sudo chown -R turnaj:turnaj /srv/turnaj', 'sudo chmod 750 /srv/turnaj');
  assert.equal(S.course.advice, null);
  assert.equal(goals(S)[1], true);
  go('sudo chmod 600 /srv/turnaj'); // teď do ní nesmí ani služba
  assert.match(S.course.advice, /`sudo chmod \+rx \/srv\/turnaj`/);
});

test('hlášky a čísla procesů odpovídají Ubuntu 24.04', () => {
  const { S } = at('soubory', 'rm');
  says(S, 'rm /test.ini; mkdir -p /pokus/2027; mkdir -p ~/predani.txt/x', "rm: cannot remove '/test.ini': No such file or directory\nmkdir: cannot create directory ‘/pokus’: Permission denied\nmkdir: cannot create directory ‘/home/deploy/predani.txt’: Not a directory\n");
  says(S, 'sudo systemctl enable kripta; echo $?; sudo systemctl stop kripta; echo $?', 'Failed to enable unit: Unit file kripta.service does not exist.\n1\nFailed to stop kripta.service: Unit kripta.service not loaded.\n5\n');
  const { S: box } = at('sluzby', 'log');
  const pids = type(box, 'journalctl -u krypta-test --no-pager').match(/(?<=krypta-server\[)\d+/g);
  assert.equal(new Set(pids).size, 5, 'každý pokus o start je nový proces');
  assert.match(type(box, 'systemctl status krypta-test'), new RegExp(`Main PID: ${pids.at(-1)} `));
});

test('příkaz v radě projde stejnou zkouškou jako ukázaný', () => {
  const { S } = at('prava', 'x');
  type(S, 'echo poklad > /srv/krypta/logs/moje.tmp', 'chmod u+x uklid.sh');
  const [, line] = /teď ho ještě spusť: `([^`]+)`/.exec(S.course.advice);
  assert.equal(line, 'mv /srv/krypta/logs/moje.tmp /srv/krypta/logs/moje.tmp_stary && ~/uklid.sh');
  type(S, line);
  assert.equal(course.stepOf(S).id, '640');
  says(S, 'cat /srv/krypta/logs/moje.tmp_stary', 'poklad\n');
});

test('soubor služby platí tak, jak ho čte systemd, ne jak je zapsaný', () => {
  const { S } = at('sluzby', 'jednotka');
  const [path, text] = course.stepOf(S).file;
  const after = (content) => { const one = structuredClone(S); save(one, path, content); return one; };
  for (const same of [text.replaceAll('=', ' = '), text.replace(/ExecStart=(.*)/, 'ExecStart="$1"'), text.replace('/srv/krypta-test\n', '/srv/krypta-test/\n'), text.replace('on-failure', 'always')]) {
    const one = after(same);
    assert.equal(course.stepOf(one).id, 'zapni', same);
    type(one, ...course.stepOf(one).command.split('\n'));
    assert.match(termText(one), /restart counter is at 5\.\n[^]*Start request repeated too quickly/, 'výklad mluví o pěti pokusech');
    assert.equal(course.stepOf(one).id, 'log');
  }
  for (const row of ['[Service]', 'User=deploy', 'WorkingDirectory=/srv/krypta-test', 'ExecStart=/srv/krypta/krypta-server', 'Restart=on-failure', '[Install]', 'WantedBy=multi-user.target']) {
    const one = after(text.replace(`${row}\n`, ''));
    assert.equal(course.stepOf(one).id, 'jednotka', `bez řádku ${row}`);
    assert.match(one.course.advice, /něco v něm chybí nebo je jinak než v ukázce/);
  }
});

test('správný příkaz ve špatné složce není rozbitý svět', async () => {
  const { S } = at('kde-jsem', 'pwd');
  type(S, 'cd /srv', 'pwd', 'pwd', 'pwd');
  assert.match(S.course.advice, /stojíš ve složce `\/srv` a krok vychází z `\/home\/deploy`/);
  assert.doesNotMatch(S.course.advice, /„Od začátku“/);
  // A polovina dvouřádkového kroku taky ne.
  const half = start('kde-jsem');
  type(half.S, 'hostname', 'hostname', 'hostname');
  assert.doesNotMatch(half.S.course.advice ?? '', /„Od začátku“/);
  // Ani překlep v upraveném souboru, když hráč druhý řádek kroku pouští znovu a znovu. Stačí ho opravit.
  const typo = await atStep('kdyz-jmeno-nefunguje', 'oprava');
  save(typo, '/etc/bind/db.krypta.example', '$TTL 60\nchyba\n');
  const check = course.stepOf(typo).command.split('\n').at(-1);
  type(typo, check, check, check);
  assert.match(typo.course.advice, /db\.krypta\.example:2: .*Číslo za jménem souboru je řádek\.$/);
});

test('dvouřádkový krok čeká, až si hráč výsledek ověří, a řekne to', () => {
  const { S } = start('soubory');
  type(S, 'mkdir -p ~/pokus/2027');
  assert.equal(S.course.step, 0);
  assert.equal(S.course.advice, 'Tohle máš. Ještě si ověř, jak to dopadlo: `ls ~/pokus`.');
  type(S, 'ls ~/pokus > /dev/null');
  assert.equal(S.course.step, 0, 'co hráč neviděl, to si neověřil');
  type(S, 'ls ~/pokus');
  assert.equal(S.course.step, 1);
});

test('kontrola cílů svět jen čte a úkol začatý znovu ho vrátí celý', async () => {
  for (const { id } of LINUX_COURSE.lessons) {
    const { box, met } = await atTask(id);
    const before = course.serialize(box.S);
    assert.ok(met().includes(false));
    assert.equal(course.serialize(box.S), before, id);
    const world = JSON.stringify(box.S.hosts);
    type(box.S, 'cd', 'sudo rm -r /srv /var/log /home/jana', 'pkill -9 krypta-server');
    assert.notEqual(JSON.stringify(box.S.hosts), world);
    course.retryTask(box.S);
    assert.equal(JSON.stringify(box.S.hosts), world, id);
  }
});

test('poškozené uložení lekce o Linuxu hru neshodí', () => {
  const { S } = start('sluzby');
  type(S, 'sudo systemctl start krypta');
  const saved = course.serialize(S);
  assert.equal(course.serialize(course.restore(saved, 1)), saved);
  // Překlep v souboru služby je věc hráče, ne poškozené uložení.
  for (const exec of ['"', "'", '-"', '@"/bin/x', '""x', '%', '-', '"" x', "/bin/x '"]) {
    const box = start('sluzby');
    type(box.S, 'echo poklad > moje', `printf '%s\\n' '[Service]' ${JSON.stringify(`ExecStart=${exec}`)} | sudo tee /etc/systemd/system/z.service`, 'sudo systemctl daemon-reload', 'sudo systemctl start z', 'systemctl is-enabled z');
    assert.ok(vps(box.S).fs['/etc/systemd/system/z.service'].c.includes(`ExecStart=${exec}\n`), exec);
    assert.equal(course.serialize(course.restore(course.serialize(box.S), 1)), course.serialize(box.S), exec);
  }
  for (const hurt of [
    (host) => { host.procs[0].started = 'včera'; }, (host) => { host.procs[0].svc = 'neni.service'; }, (host) => { host.units['krypta.service'].def = null; }, (host) => { delete host.units['krypta.service'].since; },
    (host) => { host.units['krypta.service'].main = 5; }, (host) => { host.fs['/etc/passwd'].at = 'dnes'; }, (host) => { host.fs['/etc/group'].g = 7; }, (host) => { host.booted = 'ano'; }, (host) => { host.procs[0].cmd = null; },
    (host) => { host.units['krypta.service'].def.exec = ''; }, ...[[], ['/srv/turnaj/x'], ['x', 'y'], ['/x', 'y', 'z']].map((saves) => (host) => { host.procs[0].saves = saves; }),
    ...[1e15, -1, 1.5].flatMap((when) => [(host) => { host.units['krypta.service'].since = when; }, (host) => { host.procs[0].started = when; }, (host) => { host.fs['/etc/passwd'].at = when; }, (host) => { host.booted = when; }, (host) => { host.journal[0].t = when; }]),
  ]) {
    const broken = JSON.parse(saved);
    hurt(broken.hosts['vps-01']);
    const loaded = course.restore(JSON.stringify(broken), 1);
    assert.match(termText(loaded), /Rozdělaná lekce nejde načíst/, hurt.toString());
    type(loaded, 'ls -la /', 'ps aux', 'systemctl status krypta', 'id');
  }
});

test('účty a složky smazané nebo rozbité ručně nic neshodí', async () => {
  const tasks = {};
  for (const { id } of LINUX_COURSE.lessons) {
    const { box, screen } = await atTask(id);
    screen.help();
    tasks[id] = course.serialize(box.S);
  }
  for (const line of ['sudo rm /etc/group', 'sudo rm /etc/passwd', 'echo nesmysl | sudo tee /etc/passwd /etc/group', 'sudo rm -r /etc', 'sudo rm -r /home', 'sudo rm -r /srv', 'sudo rm -r /srv/krypta', 'sudo rm -r /srv/turnaj ~/stahovani']) {
    for (const [id, box] of LINUX_COURSE.lessons.flatMap(({ id: one }) => [[one, start(one)], [one, { S: course.restore(tasks[one], 1) }]])) {
      const screen = screenOf(box);
      for (const text of [line, 'id', 'ls -la', 'ps aux', 'touch x', 'sudo useradd eva', 'sudo groupadd nova', 'sudo usermod -aG nova eva', 'sudo -u eva ls', 'chmod 600 x', 'sudo chown root:root x', 'systemctl status krypta', 'journalctl -u krypta', 'cd /srv']) if (!box.S.mode) screen.type(text);
      assert.ok(course.view(box.S).lesson.id === id);
      assert.doesNotMatch(screen.term(), /Rozdělaná lekce nejde načíst/, `${id}: ${line}`);
    }
  }
});
