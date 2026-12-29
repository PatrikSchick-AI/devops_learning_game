// Kurz Load balancery: výpisy a pořadí serverů proti skutečnému nginx 1.24, jiné správné cesty, obvyklé chyby a rady k nim.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as course from '../src/engine/course.js';
import * as game from '../src/engine/game.js';
import * as vfs from '../src/engine/fs.js';
import { addBalancer, addSite, curl, nginx, services, ss } from '../src/engine/nginx.js';
import { addServer, emptyWorld } from '../src/engine/courseworld.js';
import { addTopic } from '../src/engine/topics.js';
import { atStep, atTask, output, screenOf, start, termText, type } from './kurz-lekce.mjs';
import { createPlayer } from './kurz-hrac.mjs';

const LESSONS = course.COURSES.find(({ id }) => id === 'load-balancers').lessons;
const FILE = '/etc/nginx/conf.d/krypta.conf';
const LOAD = 'sudo nginx -t && sudo systemctl reload nginx';
const met = (S) => course.view(S).step.goals.map((goal) => goal.met);
const conf = (servers, { first = '', location = '' } = {}) => `upstream krypta {\n${first}${servers.map((one) => `server ${one};\n`).join('')}}\nserver {\nlisten 80;\nserver_name play.krypta.example;\nlocation / {\nproxy_pass http://krypta;\n${location}}\n}\n`;
/** Úkol v okně, které je na lb-01. */
async function onBalancer(id) {
  const { S } = (await atTask(id)).box;
  if (S.shell.at(-1).host !== 'lb-01') type(S, 'ssh lb-01');
  assert.equal(S.shell.at(-1).host, 'lb-01');
  return S;
}
const write = (S, text, path = FILE) => type(S, `sudo nano ${path}`, [text]);

test('nginx a curl vypíšou totéž co skutečný nginx 1.24 z Ubuntu 24.04 a posílají požadavky ve stejném pořadí', () => {
  addTopic({ id: 'zkouska-nginx', lessons: [{ id: 'zkouska-nginx' }], services, commands: { curl: { run: curl }, nginx: { run: nginx }, ss: { run: ss } } });
  // Záznam: » a druh řádku. # scénář, > soubor do řádku s tečkou, ! web nebo čekání, $ na lb-01, ~ z notebooku, @ od druhého klienta.
  const lines = gunzipSync(fs.readFileSync(new URL('fixtures/nginx-1.24.txt.gz', import.meta.url))).toString().split('\n');
  const plain = (text) => text.replace(/\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d/g, 'CAS').replace(/\d+#\d+:/g, 'P:').replace(/Date: .*/g, 'Date').replace(/\[\d\d\/\w+\/[\d: +]+\]/g, '[CAS]').replace(/^\{ \[\d+ bytes data\]\n/gm, '').replace(/kill\(\d+/, 'kill(P').trimEnd();
  const main = 'user www-data;\nworker_processes 1;\npid /run/nginx.pid;\nerror_log /var/log/nginx/error.log;\n\nevents {\n\tworker_connections 768;\n}\n\nhttp {\n\tsendfile on;\n\ttcp_nopush on;\n\tdefault_type text/plain;\n\n\taccess_log /var/log/nginx/access.log;\n\n\tinclude /etc/nginx/conf.d/*.conf;\n\tinclude /etc/nginx/sites-enabled/*;\n}\n';
  const FRAMES = { '~': ['notebook', 'dev'], '@': ['venku', 'deploy'], $: ['lb-01', 'root'] };
  let [S, clock, scene, compared] = [null, 0, '', 0];
  const serve = (name, verb, unit) => { S.clock = clock; services(S.hosts[name])[0].run({ S, H: S.hosts[name], user: 'root', out() {}, err() {} }, verb, unit); };
  for (let i = 0; i < lines.length;) {
    const [kind, rest] = [lines[i][1], lines[i].slice(3)];
    i += 1;
    const body = [];
    while (i < lines.length && !lines[i].startsWith('»')) { body.push(lines[i]); i += 1; }
    if (kind === '#') {
      scene = rest;
      S = emptyWorld(1);
      Object.assign(S.course, { lesson: 'zkouska-nginx', step: 0 });
      for (const no of [1, 2, 3, 4]) addSite(S, addServer(S, `web-0${no}`, 10 + no));
      addBalancer(S, addServer(S, 'lb-01', 5), '', ['web-01', 'web-02', 'web-03', 'web-04']);
      delete S.hosts['lb-01'].fs[FILE];
      S.hosts['lb-01'].fs['/etc/nginx/nginx.conf'] = vfs.file(main);
      const outside = addServer(S, 'venku', 50);
      outside.ip = '192.0.2.50';
      delete outside.priv;
      for (const name of ['play', 'chat']) S.dns.records[`${name}.krypta.example`] = { ip: '203.0.113.5', ttl: 300 };
      clock = S.clock;
    } else if (kind === '>') S.hosts['lb-01'].fs[rest] = vfs.file(`${body.slice(0, body.lastIndexOf('.')).join('\n')}\n`);
    else if (kind === '!') {
      const [verb, what] = rest.split(' ');
      if (verb === 'sleep') clock += Number(what); else serve(what, verb, 'krypta-web.service');
    } else if (rest.startsWith('echo "==')) scene = rest;
    else if (rest === 'nginx') { if (scene !== 'výpis') serve('lb-01', 'restart', 'nginx.service'); } else {
      const other = /^su deploy -c "(.*)"$/.exec(rest)?.[1];
      const [host, user] = FRAMES[kind];
      Object.assign(S, { shell: [{ host, user: other ? 'deploy' : user, cwd: '/', sid: 1 }], clock: clock - 8, term: [], mode: null });
      game.run(S, other ?? rest);
      assert.equal(plain(S.term.slice(1).map(({ s }) => s).join('')), plain(body.join('\n')), `${scene}: ${rest}`);
      compared += 1;
    }
  }
  assert.equal(compared, 244);
});

test('co simulátor neumí, to řekne a nic nezmění', async () => {
  const S = await onBalancer('kdyz-server-spadne');
  const before = JSON.stringify([S.hosts['lb-01'].fs, S.hosts['lb-01'].procs]);
  for (const line of ['nginx -c /tmp/x', 'sudo nginx -g "daemon off;"', 'sudo systemctl enable nginx', 'curl --http2 http://play.krypta.example', 'curl -X POST http://play.krypta.example', 'curl -w "%{time_total}" http://play.krypta.example']) assert.match(output(S, line), /simulátor: /, line);
  assert.equal(JSON.stringify([S.hosts['lb-01'].fs, S.hosts['lb-01'].procs]), before);
  // Skutečné direktivy, které lekce nepotřebují: kontrola je odmítne slovem simulátor, nikdy je nepřejde.
  for (const [first, location] of [['random;\n', ''], ['zone krypta 64k;\n', ''], ['hash $remote_addr;\n', ''], ['', 'proxy_buffering off;\n'], ['', 'limit_req zone=x;\n']]) {
    write(S, conf(['10.0.0.11:8080', '10.0.0.12:8080'], { first, location }));
    assert.match(output(S, 'sudo nginx -t'), /simulátor: tohle nginx ve hře neumí: .*krypta\.conf:\d+/, first || location);
    assert.match(S.course.advice, /Smaž to, lekce to nepotřebují/);
  }
});

test('každý úkol jde splnit i jinak než podle ukázaného postupu', async () => {
  const [A, B, C, D] = ['10.0.0.11:8080', '10.0.0.12:8080', '10.0.0.13:8080', '10.0.0.14:8080'];
  const [CHAT, MAPA] = ['chat', 'mapa'].map((name) => (target) => `server { listen 80; server_name ${name}.krypta.example; location / { proxy_pass http://${target}; } }\n`);
  const HEADERS = 'proxy_set_header Host $http_host; proxy_set_header X-Real-IP $remote_addr;\n';
  const ways = {
    'jedny-dvere': [
      // Vlastní soubor a načtení přímo přes nginx.
      (S) => type(S, 'sudo nano /etc/nginx/conf.d/chat.conf', [CHAT(B)], 'sudo nginx -s reload'),
      // Skupina o jednom serveru a restart místo reloadu.
      (S) => type(S, 'sudo nano /etc/nginx/conf.d/chat.conf', [`upstream chat { server ${B}; }\n${CHAT('chat')}`], 'sudo systemctl restart nginx'),
    ],
    'skupina-serveru': [
      // Obě jména v jednom bloku a kolegův soubor pryč, jiné jméno skupiny.
      (S) => { write(S, conf([C, B, A]).replaceAll('krypta;', 'hra;').replace('upstream krypta', 'upstream hra').replace('play.krypta.example', 'play.krypta.example mapa.krypta.example')); type(S, 'sudo rm /etc/nginx/conf.d/mapa.conf', LOAD); },
      // Oprava přes sed bez editoru, s poznámkou a bez předchozí kontroly.
      (S) => type(S, "sudo sed -i 's/proxy_pas /proxy_pass /' /etc/nginx/conf.d/mapa.conf", `sudo sed -i 's/server ${B};/server ${B}; server ${C}; # nový/' ${FILE}`, 'sudo systemctl reload nginx'),
    ],
    'kdyz-server-spadne': [
      // Vlastní max_fails, restart nginxu a služba puštěná přímo z webu.
      (S) => { write(S, conf([`${A} max_fails=3`, B, `${C} fail_timeout=5s`])); type(S, 'sudo systemctl restart nginx', 'exit', 'ssh web-02', 'sudo systemctl restart krypta-web'); },
      (S) => type(S, `sudo sed -i -e 's/8081/8080/' -e 's/10.0.0.31/10.0.0.13/' ${FILE}`, LOAD, 'exit', 'ssh web-02 sudo reboot', 'sleep 60'),
    ],
    'udrzba-bez-vypadku': [
      // Řádek web-02 smazaný místo down, váhy 4 a 2.
      (S) => { write(S, conf([`${D} backup`, `${C} weight=2`, `${A} weight=4`])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'); },
      // Zakomentovaný řádek a nejmíň spojení s vahami.
      (S) => { write(S, conf([`${A} weight=2`, C, `${D} backup`], { first: `least_conn;\n# server ${B};\n` })); type(S, LOAD, 'exit', "ssh web-02 'sudo systemctl stop krypta-web'"); },
    ],
    'skutecna-adresa': [
      // least_conn se při klidu střídá, hlavičky v bloku server a Host přes $http_host.
      (S) => { write(S, conf([A, B, `${C} backup`], { first: 'least_conn;\n' }).replace('location', `${HEADERS}location`)); type(S, LOAD, 'exit', 'ssh web-01 sudo systemctl start krypta-web'); },
      (S) => { write(S, conf([A, B, `${C} backup`], { location: HEADERS.replace('$http_host', 'play.krypta.example') })); type(S, 'sudo nginx -s reload', 'exit', 'ssh web-01 sudo reboot'); },
    ],
  };
  assert.deepEqual(Object.keys(ways), LESSONS.map(({ id }) => id));
  for (const [id, list] of Object.entries(ways)) {
    for (const [no, way] of list.entries()) {
      const S = await onBalancer(id);
      way(S);
      assert.ok(S.course.finished, `${id} ${no}: ${S.course.finished || met(S)} ${S.course.advice}\n${termText(S).slice(-1500)}`);
      assert.deepEqual(S.course.results[id], { helped: false });
    }
  }
});

test('úkol čeká na skutečnou změnu, kontrola cílů svět jen čte a nestojí na tom, co má hráč na obrazovce', async () => {
  for (const { id } of LESSONS) {
    const { screen, player, box } = await atTask(id);
    assert.ok(met(box.S).filter(Boolean).length <= (id === 'jedny-dvere' ? 2 : 1), `${id}: ${met(box.S)}`);
    const pure = () => {
      const { S } = box;
      if (S.course.finished) return;
      const before = JSON.stringify(S);
      const goals = met(S);
      assert.equal(JSON.stringify(S), before, `${id}: kontrola změnila svět`);
      const blind = course.restore(course.serialize(S), 1);
      Object.assign(blind, { facts: {}, term: [] });
      assert.deepEqual(met(blind), goals, id);
    };
    pure();
    screen.help();
    for (const { code, text } of screen.view().step.help) {
      screen.window(/V prvním okně/.test(text) ? 1 : /V druhém okně/.test(text) ? 2 : box.S.course.window + 1 || 1);
      await player.command(code, [text]);
      pure();
    }
    assert.ok(box.S.course.finished, id);
  }
});

test('polovičaté řešení se nepočítá a rada řekne, co chybí', async () => {
  const [A, B, C, D] = ['10.0.0.11:8080', '10.0.0.12:8080', '10.0.0.13:8080', '10.0.0.14:8080'];
  const HEADERS = 'proxy_set_header Host $host;\nproxy_set_header X-Real-IP $remote_addr;\n';
  // [úkol, co hráč na lb-01 udělá, rada]
  for (const [id, act, advice] of [
    ['jedny-dvere', (S) => { write(S, `${S.hosts['lb-01'].fs[FILE].c}server { listen 80; server_name chat.krypta.example; location / { proxy_pass http://${B}; } }\n`); }, /Soubor je v pořádku, ale nginx pořád běží se starým nastavením.*reload/],
    ['jedny-dvere', (S) => { write(S, `server { listen 80; server_name chat.krypta.example; location / { proxy_pass http://${B}; } }\n`); type(S, LOAD); }, /Na `play\.krypta\.example` už neodpovídá web-01/],
    ['jedny-dvere', (S) => { write(S, `${S.hosts['lb-01'].fs[FILE].c}server { listen 80; server_name chat.krypta.example; location / { proxy_pass http://${A}; } }\n`); type(S, LOAD); }, /už blok máš, ale web-02 z něj neodpověděl/],
    ['jedny-dvere', (S) => { write(S, `${S.hosts['lb-01'].fs[FILE].c}server { listen 80; server_name chat.krypta.example; location / { proxy_pass http://${B}/chat; } }\n`); type(S, LOAD); }, /port 8080, za ním už nic nepatří/],
    ['skupina-serveru', (S) => { write(S, conf([A, B, C])); type(S, 'sudo rm /etc/nginx/conf.d/mapa.conf', LOAD); }, /nemá v žádném `server_name`/],
    ['skupina-serveru', (S) => { write(S, conf([A, B, C])); type(S, LOAD); }, /Slovo `proxy_pas` nginx nezná, nejspíš překlep\. Soubor `\/etc\/nginx\/conf\.d\/mapa\.conf`, řádek 6/],
    ['skupina-serveru', (S) => { write(S, conf([A, B, `${C} weight=2`])); type(S, "sudo sed -i 's/pas /pass /' /etc/nginx/conf.d/mapa.conf", LOAD); }, /bez dalších voleb/],
    ['kdyz-server-spadne', (S) => { write(S, conf([A, B])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl start krypta-web'); }, /není adresa `10\.0\.0\.13`, na které je web-03/],
    ['kdyz-server-spadne', (S) => { write(S, conf([A, B, C])); type(S, LOAD); }, /web-02 nastavený správně, ale ten spojení odmítá/],
    ['udrzba-bez-vypadku', (S) => type(S, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'), /balancer na něj pořád smí poslat hráče/],
    ['udrzba-bez-vypadku', (S) => { write(S, conf([`${A} weight=2`, `${B} down`, C, `${D} backup`])); type(S, LOAD); }, /Teď na něm můžeš bezpečně zastavit web/],
    ['udrzba-bez-vypadku', (S) => { write(S, conf([`${A} weight=2`, `${B} down`, C, D])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'); }, /Zálohu z něj udělá volba `backup`/],
    ['udrzba-bez-vypadku', (S) => { write(S, conf([`${A} weight=2`, `${B} down`, C, `${D} down`])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'); }, /web-04 je odstavený přes `down`, takže nedostane nikoho/],
    ['udrzba-bez-vypadku', (S) => { write(S, conf([`${A} weight=2`, `${B} down`, C, '10.0.0.14:8081 backup'])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'); }, /web-04 je ve skupině s portem 8081/],
    ['udrzba-bez-vypadku', (S) => { write(S, conf([A, `${B} down`, C, `${D} backup`])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'); }, /Z devíti požadavků dostane/],
    ['skutecna-adresa', (S) => { write(S, conf([A, B, `${C} backup`], { first: 'ip_hash;\n', location: HEADERS })); type(S, LOAD); }, /S `ip_hash` nejde použít `backup`/],
    ['skutecna-adresa', (S) => { write(S, conf([A, B, `${C} down`])); type(S, LOAD, 'exit', 'ssh web-01 sudo systemctl start krypta-web'); }, /web-03 je odstavený přes `down`/],
    ['skutecna-adresa', (S) => { write(S, conf([A, B, `${C} backup`], { location: 'proxy_set_header Host $host;\nproxy_set_header X-Real-IP $proxy_add_x_forwarded_for;\n' })); type(S, LOAD, 'exit', 'ssh web-01 sudo systemctl start krypta-web'); }, /nezná skutečnou adresu hráče/],
    ['skutecna-adresa', (S) => { write(S, conf([A, B, `${C} backup`])); type(S, LOAD, 'exit', 'ssh web-01 sudo systemctl start krypta-web'); }, /Web dostává v `Host` hodnotu `krypta` místo jména hry/],
    ['skutecna-adresa', (S) => { write(S, conf([A, B, `${C} backup`], { location: 'proxy_set_header Host $host;\nproxy_set_header X-Real-IP 198.51.100.7;\n' })); type(S, LOAD, 'exit', 'ssh web-01 sudo systemctl start krypta-web'); }, /nezná skutečnou adresu hráče/],
  ]) {
    const S = await onBalancer(id);
    act(S);
    assert.equal(S.course.finished, false, `${id}: ${act}`);
    assert.match(S.course.advice ?? '', advice, `${id}: ${act}`);
  }
});

test('obvyklé chyby v nastavení kurz vysvětlí a oprava podle rady krok dokončí', async () => {
  const good = conf(['10.0.0.11:8080', '10.0.0.12:8080']);
  for (const [bad, advice] of [
    [good.replace('10.0.0.11:8080;', '10.0.0.11:8080'), /Na předchozím řádku chybí středník, proto nginx bere `server`/],
    [good.replace('10.0.0.12:8080;', '10.0.0.12:8080'), /Nejčastěji chybí středník na řádku nad závorkou/],
    [good.replace('proxy_pass http://krypta;', 'proxy_pass krypta;'), /musí začínat `http:\/\/`/],
    [good.replace('http://krypta;', 'http://kripta;'), /lb-01 nezná `kripta`\. Buď je to překlep v adrese, nebo jméno skupiny/],
    [good.replace('http://krypta;', 'http://krypta:8080;'), /Za jméno skupiny `krypta` se port nepíše/],
    [good.replace('upstream krypta {', 'upstream krypta'), /chybí otevírací závorka/],
    [good.replace('upstream', 'upstraem'), /nejspíš překlep/],
    [good.replace('server 10.0.0.12:8080;', 'server http://10.0.0.12:8080;'), /bez `http:\/\/` a bez lomítka/],
    [good.replace(/\}\n$/, ''), /Chybí uzavírací závorka/],
    [good.replace('10.0.0.12:8080;', '10.0.0.12:8080 weight = 2;'), /bez mezer kolem rovnítka/],
    [good.replace('http://krypta;', 'http://10.0.0.11:8080;'), /pořád ukazuje na jeden server/],
    [good.replace('10.0.0.12', '10.0.0.21'), /`10\.0\.0\.11:8080` a `10\.0\.0\.12:8080`/],
  ]) {
    const S = await atStep('skupina-serveru', 'skupina');
    write(S, bad);
    assert.equal(course.view(S).step.id, 'skupina', bad);
    assert.match(S.course.advice ?? '', advice, bad);
    write(S, good);
    assert.notEqual(course.view(S).step.id, 'skupina');
  }
  // Příkazy bez sudo, na špatném stroji, s překlepem a zapomenutý reload.
  const S = await atStep('skupina-serveru', 'zkus-a-nacti');
  for (const [line, advice] of [
    ['nginx -t', /jen root\. Dej před příkaz `sudo`/], ['systemctl reload nginx', /Služby smí ovládat jen root/], ['curl http://plya.krypta.example', /nikdo nezná/], ['sudo nginx -t', /pořád běží se starým nastavením/], ['curl http://10.0.0.11:80', /běží se starým/], ['ssh web-01', /zná jen notebook a ty jsi na lb-01/], ['sudo ngnix -t', /tu není\. Nejspíš překlep/], ['cat /etc/nginx/krypta.conf', /Soubor na téhle cestě není/],
  ]) { type(S, line); assert.match(S.course.advice ?? '', advice, line); }
});

test('nginx, který po restartu s chybou neběží, se dá podle rady zase pustit', async () => {
  const S = await atStep('skupina-serveru', 'reload-s-chybou');
  type(S, 'sudo systemctl restart nginx', 'curl http://play.krypta.example');
  assert.match(termText(S), /Job for nginx\.service failed[^]*curl: \(7\)/);
  assert.match(S.course.advice, /s chybou v souboru nenaběhne/);
  const fixed = conf(['10.0.0.11:8080', '10.0.0.12:8080']);
  write(S, fixed);
  type(S, 'sudo systemctl start nginx');
  assert.match(output(S, 'curl http://play.krypta.example'), /^Tady web-01\./);
  write(S, fixed.replace('10.0.0.12:8080;', '10.0.0.12:8080'));
  type(S, 'sudo systemctl reload nginx', 'curl http://play.krypta.example');
  assert.equal(course.view(S).step.id, 'oprava');
});

test('rady mluví o tom, co se opravdu stalo, i při překlepu v adrese a před prvním čtením logu', async () => {
  const reading = await atStep('kdyz-server-spadne', 'log');
  course.switchWindow(reading, 1);
  type(reading, 'ssh lb-01');
  assert.equal(reading.course.advice, null, 'log ještě nečetl, takže není co opravovat');
  const direct = await atStep('jedny-dvere', 'zevnitr');
  assert.match(output(direct, 'curl http://10.0.0.111:8080'), /after 3000 ms/);
  assert.match(direct.course.advice, /v síti takový stroj není a v adrese je překlep/);
  // Překlep ve jméně souboru: nginx přečte oba a rada ten navíc pojmenuje.
  const named = await atStep('jedny-dvere', 'predej');
  write(named, course.view(named).step.file.text, '/etc/nginx/conf.d/krytpa.conf');
  assert.match(named.course.advice, /navíc soubor `\/etc\/nginx\/conf\.d\/krytpa\.conf`.*patří jeho obsah do `\/etc\/nginx\/conf\.d\/krypta\.conf`/);
  // Kontrola před reloadem se zastaví na `&&`, takže načtení ještě neproběhlo.
  const refused = await atStep('skupina-serveru', 'reload-s-chybou');
  type(refused, LOAD);
  assert.match(refused.course.advice, /Teď zkus nastavení načíst bez kontroly/);
  type(refused, 'sudo systemctl reload nginx');
  assert.match(refused.course.advice, /Načtení selhalo, jak mělo/);
  // Hlavička, která adresu nepřipisuje, ale přepisuje, by další krok s podvrženou adresou zavřela.
  const headers = await atStep('skutecna-adresa', 'hlavicky');
  write(headers, course.view(headers).step.file.text.replace('$proxy_add_x_forwarded_for', '$remote_addr'));
  type(headers, LOAD);
  assert.equal(course.view(headers).step.id, 'hlavicky');
  assert.match(headers.course.advice, /X-Forwarded-For \$proxy_add_x_forwarded_for;/);
});

/** Všechny soubory světa, které patří hráči, tedy kromě logů a historie příkazů. */
const files = (S) => new Map(Object.values(S.hosts).flatMap((host) => Object.entries(host.fs).filter(([path, { t }]) => t === 'f' && !/^\/(var\/log|proc|run)\/|\.bash_history$|known_hosts$/.test(path)).map(([path, { c }]) => [`${host.name}:${path}`, c])));
test('příkaz, který kurz ukáže nebo poradí, nepřepíše ani nesmaže nic, co hráč napsal', async () => {
  const touched = [];
  const dictated = LESSONS.flatMap(({ steps }) => steps.map(({ file }) => file?.[1])); // text, který do souboru nechal napsat krok
  // Úkol si nastavení nginxu uklidí stranou s koncovkou .moje. I tam je to pořád hráčova práce.
  const kept = (now, path, content) => now.get(path) === content || now.get(`${path}.moje`) === content;
  const safe = (S, line) => {
    const W = course.restore(course.serialize(S), 1);
    const before = files(W);
    type(W, line);
    if (W.mode?.type === 'editor') course.closeEditor(W);
    const now = files(W);
    for (const [path, content] of before) if (!kept(now, path, content) && !dictated.includes(content)) touched.push(`${line}: ${path}`);
  };
  for (const { id } of LESSONS) {
    const box = start(id);
    const screen = screenOf(box);
    // Poznámky na notebooku, vlastní řádek v nastavení a vlastní soubor vedle něj.
    type(box.S, 'echo moje > poznamky.txt', "ssh lb-01 'echo moje > poznamky.txt; echo \"# moje\" | sudo tee /etc/nginx/conf.d/moje.conf'");
    const check = (line) => {
      const { S } = box;
      if (S.mode) return;
      safe(S, line);
      for (const [, code] of (S.course.advice ?? '').matchAll(/`((?:sudo|ssh|curl|sleep|for) [^`]+)`/g)) safe(S, code);
    };
    await createPlayer({ ...screen, type: (line) => { check(line); return screen.type(line); } }).lesson();
    assert.ok(kept(files(box.S), 'lb-01:/etc/nginx/conf.d/moje.conf', '# moje\n'), id);
    assert.equal(files(box.S).get('notebook:/home/dev/poznamky.txt'), 'moje\n');
  }
  assert.deepEqual(touched, []);
});

test('úkol nechá hráčovu verzi nastavení vedle a řekne o ní', async () => {
  const S = await atStep('jedny-dvere', 'pres-dvere');
  const mine = `# moje poznámka\n${S.hosts['lb-01'].fs[FILE].c}`;
  write(S, mine);
  type(S, LOAD, 'exit', 'curl http://play.krypta.example');
  assert.ok(course.isTask(S));
  assert.equal(S.hosts['lb-01'].fs[`${FILE}.moje`].c, mine);
  assert.match(termText(S) + (S.course.advice ?? '') + JSON.stringify(course.view(S)), /krypta\.conf\.moje/);
});

test('poškozené uložení se nenačte, zdravé ano', async () => {
  const S = await onBalancer('skutecna-adresa');
  const saved = course.serialize(S);
  assert.equal(course.serialize(course.restore(saved, 1)), saved);
  for (const spoil of [(D) => { delete D.hosts['lb-01'].lb; }, (D) => { D.hosts['lb-01'].lb.files = null; }, (D) => { D.hosts['lb-01'].lb.peers = { krypta: 'x' }; }, (D) => { delete D.hosts['web-01'].site; }, (D) => { D.hosts['web-02'].site.port = 'x'; }, (D) => { D.hosts['lb-01'].procs = null; }]) {
    const data = JSON.parse(saved);
    spoil(data);
    const back = course.restore(JSON.stringify(data), 5);
    type(back, 'curl http://play.krypta.example');
    assert.ok(course.view(back).lesson);
  }
});
