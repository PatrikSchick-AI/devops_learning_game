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
  // Na konci je asi 500 souborů z kurzu s náhodnou změnou, u části i to, kdo potom odpoví. Mlčící server měl v laboratoři jinou adresu, v záznamu je 192.0.2.77.
  // Záznam: » a druh řádku. # scénář, > soubor do řádku s tečkou, ! web nebo čekání, $ na lb-01, ~ z notebooku, @ od druhého klienta.
  const lines = gunzipSync(fs.readFileSync(new URL('fixtures/nginx-1.24.txt.gz', import.meta.url))).toString().split('\n');
  const plain = (text) => text.replace(/\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d/g, 'CAS').replace(/\d+#\d+:/g, 'P:').replace(/Date: .*/g, 'Date').replace(/\[\d\d\/\w+\/[\d: +]+\]/g, '[CAS]').replace(/^\{ \[\d+ bytes data\]\n/gm, '').replace(/kill\(\d+/, 'kill(P').replace(/after \d+ milliseconds/, 'after N milliseconds').trimEnd();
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
      clock = S.clock;
      assert.equal(plain(S.term.slice(1).map(({ s }) => s).join('')), plain(body.join('\n')), `${scene}: ${rest}`);
      compared += 1;
    }
  }
  assert.equal(compared, 1140);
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
    ['udrzba-bez-vypadku', (S) => { write(S, conf([A, `${B} down`, C, `${D} backup`])); type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web'); }, /dostane web-01 \d, web-03 \d\. web-01 má dostávat přesně dvakrát víc/],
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
  const results = { 'jedny-dvere': { helped: false } };
  for (const spoil of [(D) => { delete D.hosts['lb-01'].lb; }, (D) => { D.hosts['lb-01'].lb.files = null; }, (D) => { D.hosts['lb-01'].lb.peers = { krypta: 'x' }; }, (D) => { delete D.hosts['web-01'].site; }, (D) => { D.hosts['web-02'].site.port = 'x'; }, (D) => { D.hosts['lb-01'].procs = null; }]) {
    const data = JSON.parse(saved);
    data.course.results = results;
    spoil(data);
    const back = course.restore(JSON.stringify(data), 5);
    // Lekce začne znovu ve zdravém světě a hotové lekce zůstanou.
    assert.deepEqual([course.view(back).step.id, back.course.results, back.hosts['web-02'].site.port], ['kdo-se-pta', results, 8080], String(spoil));
    assert.match(termText(back), /začíná od začátku\. Hotové lekce zůstaly/);
    assert.equal(output(back, 'curl http://play.krypta.example'), 'Tady web-01.\n');
  }
});

test('úkol nepřepíše zálohu, kterou si hráč udělal pod stejným jménem', async () => {
  const S = await atStep('jedny-dvere', 'pres-dvere');
  const fs = S.hosts['lb-01'].fs;
  const mine = `# moje\n${fs[FILE].c}`;
  write(S, 'stará záloha', `${FILE}.moje`);
  write(S, mine);
  type(S, LOAD, 'exit', 'curl http://play.krypta.example');
  assert.ok(course.isTask(S));
  assert.deepEqual([fs[`${FILE}.moje`].c.trim(), fs[`${FILE}.moje2`].c], ['stará záloha', mine]);
  assert.match(termText(S), /zůstalo vedle: \/etc\/nginx\/conf\.d\/krypta\.conf\.moje2\./);
});

test('úkol nechá i složku s koncovkou .conf, jen ji přejmenuje a řekne o ní', async () => {
  const S = await atStep('jedny-dvere', 'pres-dvere');
  const fs = S.hosts['lb-01'].fs;
  const mine = FILE.replace('krypta', 'zaloha');
  type(S, `sudo mkdir ${mine}`, `sudo chmod 700 ${mine}`);
  write(S, 'data', `${mine}/poznamky.conf`);
  type(S, 'exit', 'curl http://play.krypta.example');
  assert.ok(course.isTask(S));
  assert.deepEqual([fs[mine], fs[`${mine}.moje`].t, fs[`${mine}.moje`].m, fs[`${mine}.moje/poznamky.conf`].c.trim()], [undefined, 'd', 0o700, 'data']);
  assert.match(termText(S), /zůstalo vedle: \/etc\/nginx\/conf\.d\/zaloha\.conf\.moje\./);
});

test('záloha se stejným obsahem si nechá svoje oprávnění', async () => {
  const S = await atStep('jedny-dvere', 'pres-dvere');
  const fs = S.hosts['lb-01'].fs;
  write(S, `# moje\n${fs[FILE].c}`);
  type(S, `sudo cp ${FILE} ${FILE}.moje`, `sudo chmod 600 ${FILE}.moje`, 'sudo systemctl reload nginx', 'exit', 'curl http://play.krypta.example');
  assert.ok(course.isTask(S));
  assert.deepEqual([fs[`${FILE}.moje`].m, Boolean(fs[`${FILE}.moje2`])], [0o600, true]);
});

test('listen s konkrétní adresou balanceru krok uzná', async () => {
  const S = await atStep('kdyz-server-spadne', 'kolik-pokusu');
  write(S, course.view(S).step.file.text.replace('listen 80', 'listen 203.0.113.5:80'));
  type(S, LOAD);
  assert.equal(course.view(S).step.id, 'dva-pokusy');
});

test('poměr vah se zkouší na celém kole, takže 5 a 2 není dvakrát víc', async () => {
  for (const [weights, finished] of [[[5, 2], false], [[7, 3], false], [[4, 2], true], [[200, 100], true]]) {
    const S = await onBalancer('udrzba-bez-vypadku');
    write(S, conf([`10.0.0.11:8080 weight=${weights[0]}`, `10.0.0.13:8080 weight=${weights[1]}`, '10.0.0.14:8080 backup']));
    type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web');
    assert.equal(S.course.finished, finished, `${weights}: ${S.course.advice}`);
  }
});

test('poměr vah platí přesně i u dlouhého kola, takže 67 a 33 není dvakrát víc', async () => {
  for (const [weights, finished] of [[[67, 33], false], [[1001, 500], false], [[66, 33], true], [[1000, 500], true]]) {
    const S = await onBalancer('udrzba-bez-vypadku');
    write(S, conf([`10.0.0.11:8080 weight=${weights[0]}`, `10.0.0.13:8080 weight=${weights[1]}`, '10.0.0.14:8080 backup']));
    type(S, LOAD, 'exit', 'ssh web-02 sudo systemctl stop krypta-web');
    assert.equal(S.course.finished, finished, `${weights}: ${S.course.advice}`);
    if (!finished) assert.match(S.course.advice, new RegExp(`dostane web-01 ${weights[0]}, web-03 ${weights[1]}\\.`));
  }
});

test('zastavený web není odstavený server: krok chce změnu na balanceru', async () => {
  const S = await atStep('udrzba-bez-vypadku', 'odstav');
  course.switchWindow(S, 0);
  type(S, 'ssh web-01 sudo systemctl stop krypta-web');
  assert.equal(course.view(S).step.id, 'odstav');
  assert.match(S.course.advice, /Na web-01 neběží web hry/);
  type(S, 'ssh web-01 sudo reboot');
  assert.match(S.course.advice, /Balancer s web-01 pořád počítá\. Na konec jeho řádku, před středník, patří `down`/);
  // Kdo řádek po kroku zase vrátí, dostane při restartu radu, a ne pochvalu.
  const back = await atStep('udrzba-bez-vypadku', 'restart');
  course.switchWindow(back, 1);
  write(back, back.hosts['lb-01'].fs[FILE].c.replace(' down', ''));
  type(back, LOAD, 'okno 1', ...course.view(back).step.command.split('\n'));
  assert.equal(course.view(back).step.id, 'restart');
  assert.match(back.course.advice, /Balancer s web-01 zase počítá/);
});

test('Date i access.log mají čas odpovědi, takže sedí s error.log', async () => {
  const times = (text) => [...text.matchAll(/\d\d:\d\d:\d\d(?= GMT| \[error\]| \+0000)/g)].map(([time]) => time);
  const S = await onBalancer('kdyz-server-spadne');
  write(S, conf(['100.0.0.13:8080']));
  type(S, LOAD);
  const shown = times(output(S, 'curl -i http://play.krypta.example; sudo tail -n 1 /var/log/nginx/error.log; sudo tail -n 1 /var/log/nginx/access.log'));
  assert.equal(shown.length, 3);
  assert.equal(new Set(shown).size, 1, `${shown}`);
});

test('pomalý požadavek je v logu, až když doběhne, a to za rychlými, které ho předběhly', async () => {
  const last = (S, command) => output(S, command).trim().split('\n').map((line) => /GET (\S+)/.exec(line)?.[1]);
  const slow = await atStep('skutecna-adresa', 'pomaly');
  type(slow, ...course.view(slow).step.command.split('\n'));
  assert.deepEqual(last(slow, 'ssh lb-01 sudo tail -n 5 /var/log/nginx/access.log').slice(-4), ['/', '/', '/', '/']);
  assert.deepEqual(last(slow, 'sleep 40; ssh lb-01 sudo tail -n 5 /var/log/nginx/access.log'), ['/', '/', '/', '/', '/zebricek']);
  // Stejně tak chyba: na server, který mlčí, čeká nginx minutu a do té doby o ní v logu nic není.
  const S = await onBalancer('kdyz-server-spadne');
  write(S, conf(['100.0.0.13:8080']));
  type(S, LOAD, 'curl -s http://play.krypta.example > /dev/null &');
  const errors = 'sudo grep -c "timed out" /var/log/nginx/error.log';
  assert.deepEqual([output(S, errors), output(S, `sleep 60; ${errors}`)], ['0\n', '1\n']);
});

test('zastavený nginx rozdělaný požadavek nedokončí ani nezapíše, při reloadu a -s quit doběhne', async () => {
  for (const [command, wanted] of [['sudo systemctl stop nginx', '0\n'], ['sudo systemctl restart nginx', '0\n'], ['sudo nginx -s stop', '0\n'], ['sudo reboot', '0\n'], ['sudo nginx -s quit', '1\n'], ['sudo systemctl reload nginx', '1\n']]) {
    const S = await atStep('skutecna-adresa', 'pomaly');
    type(S, ...course.view(S).step.command.split('\n'), 'ssh lb-01', command);
    if (S.shell.at(-1).host !== 'lb-01') type(S, 'ssh lb-01');
    type(S, 'sudo systemctl start nginx', 'sleep 60');
    assert.equal(output(S, 'sudo grep -c zebricek /var/log/nginx/access.log'), wanted, command);
  }
});

test('rada o souboru navíc ví, že soubor s tečkou na začátku nginx nečte, a lekce to říká taky', async () => {
  assert.match(LESSONS[0].steps.find(({ id }) => id === 'precti').why, /končí na `\.conf` a nezačíná tečkou/);
  for (const [name, wanted] of [['.krypta', /`\S+\/\.krypta\.conf`, ale nginx ho nečte/], ['krypta2', /`\S+\/krypta2\.conf` a nginx ho čte taky/]]) {
    const S = await atStep('jedny-dvere', 'predej');
    write(S, course.stepOf(S).file[1], FILE.replace('krypta', name));
    assert.match(S.course.advice, wanted);
    assert.equal(output(S, 'sudo nginx -T').includes(`/${name}.conf`), name !== '.krypta');
  }
});

test('bez proxy_pass rada řekne, že odpovídá sám nginx, a nemluví o chybě 200', async () => {
  for (const [lesson, id] of [['kdyz-server-spadne', 'sam'], ['udrzba-bez-vypadku', 'vahy'], ['udrzba-bez-vypadku', 'sam'], ['skutecna-adresa', 'sam']]) {
    const S = id === 'sam' ? await onBalancer(lesson) : await atStep(lesson, id);
    if (S.shell.at(-1).host !== 'lb-01') type(S, 'ssh lb-01');
    for (const one of ['web-01', 'web-02', 'web-03']) type(S, `exit`, `ssh ${one} sudo systemctl start krypta-web`, 'ssh lb-01');
    write(S, conf(['10.0.0.11:8080', '10.0.0.12:8080 weight=2', '10.0.0.13:8080 backup']).replace('proxy_pass http://krypta;', ''));
    type(S, LOAD);
    assert.match(S.course.advice, /odpovídá sám nginx.*chybí v `location \/` řádek s `proxy_pass`/, `${lesson}.${id}`);
    assert.doesNotMatch(S.course.advice, /chybu 200/);
  }
});

test('velikost písmen ve jménu skupiny, v http:// a v proměnné nevadí, stejně jako skutečnému nginx', async () => {
  for (const [from, to] of [['http://krypta', 'http://Krypta'], ['http://krypta', 'HTTP://krypta'], ['upstream krypta', 'upstream Krypta']]) {
    const S = await atStep('skupina-serveru', 'skupina');
    write(S, course.view(S).step.file.text.replace(from, to));
    assert.equal(course.view(S).step.id, 'soubor-neni-vse', to);
  }
  const S = await atStep('skutecna-adresa', 'hlavicky');
  write(S, course.view(S).step.file.text.replace('$remote_addr', '$Remote_Addr'));
  type(S, LOAD);
  assert.equal(course.view(S).step.id, 'uz-to-vi');
});

test('úkol s mapou uzná i jméno s hvězdičkou', async () => {
  for (const name of ['*.krypta.example', '.krypta.example']) {
    const S = await onBalancer('skupina-serveru');
    write(S, conf(['10.0.0.11:8080', '10.0.0.12:8080', '10.0.0.13:8080']).replace('play.krypta.example', name));
    type(S, 'sudo rm /etc/nginx/conf.d/mapa.conf', LOAD);
    assert.ok(S.course.finished, `${name}: ${S.course.advice}`);
  }
});

test('překlep v adrese, na které nikdo neodpovídá, má v logu skutečnou hlášku a hráč dostane 504', async () => {
  const S = await onBalancer('kdyz-server-spadne');
  write(S, conf(['100.0.0.13:8080']));
  type(S, LOAD);
  const before = S.clock;
  assert.match(output(S, 'curl http://play.krypta.example'), /504 Gateway Time-out/);
  assert.equal(S.clock - before, 68); // 8 vteřin psaní a minuta čekání
  assert.match(output(S, 'sudo tail -n 1 /var/log/nginx/error.log'), /upstream timed out \(110: Connection timed out\) while connecting to upstream/);
});

test('curl s překlepem v portu se nikoho nezeptá a krok neplatí', async () => {
  const S = await atStep('jedny-dvere', 'zevnitr');
  assert.equal(output(S, 'curl http://10.0.0.11:8080O'), 'curl: (3) URL rejected: Port number was not a decimal number between 0 and 65535\n');
  assert.equal(course.view(S).step.id, 'zevnitr');
  assert.match(S.course.advice, /má být jen číslo portu/);
  assert.match(output(S, 'curl - http://10.0.0.11:8080'), /^curl: option -: is unknown\n/);
  assert.equal(output(S, 'for i in 1 2; do curl http://10.0.0.11:8080;; done'), "bash: syntax error near unexpected token `;;'\n");
  assert.match(S.course.advice, /Bash tomu řádku nerozumí/);
  assert.equal(course.view(S).step.id, 'zevnitr');
});

test('fail_timeout s opakovanou jednotkou nginx odmítne a krok neplatí', async () => {
  const S = await atStep('kdyz-server-spadne', 'kolik-pokusu');
  write(S, course.view(S).step.file.text.replace('30s', '30s0s'));
  assert.match(output(S, LOAD), /invalid parameter "fail_timeout=30s0s"/);
  assert.equal(course.view(S).step.id, 'kolik-pokusu');
});

test('postup k úkolu s 502 ukáže všechny tři příčiny i po tom, co se hráč na hru už ptal', async () => {
  for (const before of [[], ['curl -i'], ['curl -s', 'curl -s', 'curl -s'], ['curl -s', 'sleep 11', 'curl -s']]) {
    const { S } = (await atTask('kdyz-server-spadne')).box;
    type(S, ...before.map((line) => (line.startsWith('curl') ? `${line} http://play.krypta.example` : line)));
    course.showHelp(S);
    const shown = output(S, course.view(S).step.help[0].code).trim().split('\n').map((line) => /upstream: "http:\/\/([^/]+)/.exec(line)?.[1]);
    assert.deepEqual(shown.sort(), ['10.0.0.11:8081', '10.0.0.12:8080', '10.0.0.31:8080'], `${before}`);
  }
});

test('least_conn se ukáže, jen když rychlé požadavky přijdou během pomalého', async () => {
  const S = await atStep('skutecna-adresa', 'pomaly');
  const [slow, fast] = course.view(S).step.command.split('\n');
  type(S, fast, slow);
  assert.equal(course.view(S).step.id, 'pomaly');
  assert.match(S.course.advice, /Teď, dokud běží, pošli čtyři/);
  type(S, slow);
  assert.match(S.course.advice, /počítají oba servery.*`sleep 40`/);
  type(S, 'sleep 40', slow, fast);
  assert.equal(course.view(S).step.id, 'slabe-misto');
});

test('krok s restartem počítá až odpovědi po něm a řekne, že příkaz ve hře na stroj počká', async () => {
  const S = await atStep('udrzba-bez-vypadku', 'restart');
  const { command, why, parts } = course.view(S).step;
  const [reboot, ask] = command.split('\n');
  type(S, ask, reboot);
  assert.equal(course.view(S).step.id, 'restart');
  type(S, ask);
  assert.equal(course.view(S).step.id, 'vahy');
  assert.doesNotMatch(JSON.stringify([why, parts]), /během restartu/);
  assert.match(JSON.stringify(course.view(S)), /Ve hře příkaz počká, až stroj naběhne/);
});

test('odpověď před odmítnutým načtením a log přečtený před smyčkou krok nedokončí', async () => {
  const refused = await atStep('skupina-serveru', 'reload-s-chybou');
  type(refused, 'curl http://play.krypta.example', 'sudo systemctl reload nginx');
  assert.equal(course.view(refused).step.id, 'reload-s-chybou');
  type(refused, 'curl http://play.krypta.example');
  assert.equal(course.view(refused).step.id, 'oprava');
  const counted = await atStep('kdyz-server-spadne', 'dva-pokusy');
  const [ask, read] = course.view(counted).step.command.split('\n');
  type(counted, read, ask);
  assert.equal(course.view(counted).step.id, 'dva-pokusy');
  type(counted, read);
  assert.equal(course.view(counted).step.id, 'oba-dole');
});

test('co lekce říká o ip_hash a backup, odpovídá oběma pořadím řádků', async () => {
  const S = await atStep('skutecna-adresa', 'stejny-server');
  const { file } = course.view(S).step;
  write(S, file.text.replace('10.0.0.12:8080;', '10.0.0.12:8080 backup;'));
  assert.match(output(S, 'sudo nginx -t'), /balancing method does not support parameter "backup"/);
  write(S, file.text.replace('    ip_hash;\n', '').replace('10.0.0.12:8080;', '10.0.0.12:8080 backup;\n    ip_hash;'));
  assert.match(output(S, 'sudo nginx -t'), /test is successful/);
  write(S, file.text);
  type(S, LOAD);
  assert.match(JSON.stringify(course.view(S)), /nginx nepodporuje\. Když je `ip_hash` ve skupině první jako tady, takové nastavení rovnou odmítne/);
});
