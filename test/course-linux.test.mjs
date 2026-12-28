// Kurz Linux: výpisy podle skutečného Ubuntu 24.04, práva a skupiny, a úkoly, které nejde obejít.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as course from '../src/engine/course.js';
import * as vfs from '../src/engine/fs.js';
import { LINUX_COURSE } from '../src/content/course-linux.js';
import { atTask, screenOf, start, termText } from './kurz-lekce.mjs';

const vps = (S) => S.hosts['vps-01'];
/** Napíše řádky do terminálu a vrátí, co na ně server vypsal. */
const type = (S, ...lines) => { S.term = []; for (const line of lines) course.run(S, line); return S.term.filter(({ k }) => k !== 'cmd').map(({ s }) => s).join(''); };
const says = (S, line, expected) => assert.equal(type(S, line), expected, line);
const task = async (id) => { const { box, met } = await atTask(id); return { S: box.S, box, met, go: (...lines) => type(box.S, ...lines) }; };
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
    ['uzivatele', ['sudo useradd petr'], 0, /domovská složka chybí/],
    ['uzivatele', ['sudo useradd -m -s /bin/bash petr', 'mkdir /srv/krypta/grafika', 'chmod 777 /srv/krypta/grafika'], 2, /pořád smí i ostatní/],
    ['procesy', ['pkill -9 pocitadlo'], 1, /Začít úkol znovu/],
    ['procesy', ['pkill odesilac'], 2, /Slušně už to nepůjde/],
    ['procesy', ['pkill -9 odesilac'], 2, /zůstal po něm zámek/],
    ['procesy', ['pkill krypta-server'], 3, /Ukončil jsi i samotnou hru/],
    ['sluzby', ['sudo systemctl stop krypta'], 3, /Ostrá hra teď neběží/],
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
  for (const hurt of [
    (host) => { host.procs[0].started = 'včera'; }, (host) => { host.procs[0].svc = 'neni.service'; }, (host) => { host.units['krypta.service'].def = null; }, (host) => { delete host.units['krypta.service'].since; },
    (host) => { host.units['krypta.service'].main = 5; }, (host) => { host.fs['/etc/passwd'].at = 'dnes'; }, (host) => { host.fs['/etc/group'].g = 7; }, (host) => { host.booted = 'ano'; }, (host) => { host.procs[0].cmd = null; },
  ]) {
    const broken = JSON.parse(saved);
    hurt(broken.hosts['vps-01']);
    const loaded = course.restore(JSON.stringify(broken), 1);
    assert.match(termText(loaded), /Rozdělaná lekce nejde načíst/, hurt.toString());
    type(loaded, 'ls -la /', 'ps aux', 'systemctl status krypta', 'id');
  }
});

test('účty smazané nebo rozbité ručně nic neshodí', () => {
  for (const line of ['sudo rm /etc/group', 'sudo rm /etc/passwd', 'echo nesmysl | sudo tee /etc/passwd /etc/group', 'sudo rm -r /etc', 'sudo rm -r /home', 'sudo rm -r /srv']) {
    for (const { id } of LINUX_COURSE.lessons) {
      const box = start(id);
      const screen = screenOf(box);
      for (const text of [line, 'id', 'ls -la', 'ps aux', 'touch x', 'sudo useradd eva', 'sudo groupadd nova', 'sudo usermod -aG nova eva', 'sudo -u eva ls', 'chmod 600 x', 'sudo chown root:root x', 'systemctl status krypta', 'journalctl -u krypta', 'cd /srv']) if (!box.S.mode) screen.type(text);
      assert.ok(course.view(box.S).lesson.id === id);
    }
  }
});
