// Kurz DNS: výpisy proti skutečnému BIND 9.18, jiné správné cesty, zkratky, které se nesmí počítat, a rady při chybě.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as course from '../src/engine/course.js';
import * as game from '../src/engine/game.js';
import { CONF } from '../src/engine/dns.js';
import { parseZone } from '../src/engine/zone.js';
import { atTask, screenOf, start, termText } from './kurz-lekce.mjs';
import { createPlayer } from './kurz-hrac.mjs';
import { finish, output as said, step } from './helpers.mjs';

const FILE = '/etc/bind/db.krypta.example';
const RELOAD = 'sudo rndc reload krypta.example';
const zone = (S, name = 'krypta') => S.hosts.ns1.fs[`/etc/bind/db.${name}.example`].c;
/** Napíše řádky za sebou. Pole je obsah souboru otevřeného v editoru. */
const type = (S, ...lines) => {
  for (const line of lines) {
    if (Array.isArray(line)) { assert.equal(course.saveFile(S, line[0]), null); course.closeEditor(S); } else if (S.mode?.type === 'ask') course.answer(S, line); else course.run(S, line);
    assert.doesNotMatch(S.course.advice ?? '', /undefined|null|NaN|\[object/, 'rada nesmí ukázat díru v programu');
  }
  return S;
};
const output = (S, line) => { const before = termText(S).length; type(S, line); return termText(S).slice(before).replace(/^.*\$ .*\n/m, ''); };
/** Úprava zóny přímo z notebooku: výrazy pro sed a potom načtení. */
const sed = (changes, file = FILE) => `sudo sed -i ${changes.map((one) => `-e '${one}'`).join(' ')} ${file}`;
const remote = (...changes) => `ssh ns1 "${sed(changes)} && ${RELOAD}"`;
/** Lekce dovedená podle kroků až ke kroku `id`. */
async function atStep(lesson, id) {
  const box = start(lesson);
  const screen = screenOf(box);
  const halted = new Error('dost');
  const guard = (act) => (...given) => { if (course.view(box.S).step?.id === id && !box.S.mode) throw halted; return act(...given); };
  await createPlayer({ ...screen, type: guard(screen.type) }).lesson().catch((error) => { if (error !== halted) throw error; });
  assert.equal(course.view(box.S).step.id, id);
  return box.S;
}

test('dig, getent, rndc a named-checkzone vypíšou nad zónami z lekcí totéž co skutečný BIND 9.18', () => {
  const plain = (text) => text.replace(/^Kurz .*\n/, '').replace(/id: \d+|COOKIE: \w+|Query time: \d+|WHEN: .*/g, (found) => found.split(':')[0]);
  let S = null;
  let compared = 0;
  for (const part of fs.readFileSync(new URL('fixtures/dns-bind-9.18.txt', import.meta.url), 'utf8').split(/^(?=[#$] )/m)) {
    const [head, ...rest] = part.split('\n');
    const line = head.slice(2);
    if (head.startsWith('#')) ({ S } = start(line));
    else {
      assert.equal(plain(output(S, /^(named|rndc)/.test(line) ? `ssh ns1 'sudo ${line}'` : line)), plain(rest.join('\n')), line);
      compared += 1;
    }
  }
  assert.equal(compared, 34);
});

test('co simulátor neumí, to řekne a nevymýšlí si výpis', () => {
  const { S } = start('kdo-odpovida');
  for (const line of ['dig .', 'dig +qr play.krypta.example', 'dig +tls-ca play.krypta.example', 'dig @198.51.100.53 @203.0.113.53 play.krypta.example', 'dig play.krypta.example @ns1.krypta.example mail.krypta.example', 'dig +noednsopt play.krypta.example', 'dig 203.0.113.11', "ssh ns1 'sudo rndc status'", "ssh ns1 'named-checkzone krypta.example'"]) assert.match(output(S, line), /^simulátor: /, line);
  assert.match(output(S, 'dig +shrot play.krypta.example'), /^Invalid option: \+shrot/);
});

test('chyby v zóně hlásí stejná slova a stejný řádek jako named-checkzone', () => {
  const text = zone(start('ttl-a-cache').S);
  const last = text.split('\n').length;
  // [řádek přidaný na konec, začátek hlášky ze skutečného named-checkzone 9.18]
  for (const [line, message] of [
    ['x IN A 1.2.3.4.5', `dns_rdata_fromtext: z:${last}: near '1.2.3.4.5': bad dotted quad`], ['x IN FOO 1', `z:${last}: unknown RR type 'FOO'`], ['@ IN CNAME play', `dns_master_load: z:${last}: krypta.example: CNAME and other data`],
    ['x IN A', `dns_rdata_fromtext: z:${last}: near eol: unexpected end of input`], ['x IN CNAME play\nx IN CNAME mail', `dns_master_load: z:${last + 1}: x.krypta.example: multiple RRs of singleton type`],
  ]) assert.equal(parseZone(`${text}${line}\n`, 'krypta.example', 'z').log[0], message);
  assert.deepEqual(parseZone(`${text}x IN CNAME play.krypta.example\n`, 'krypta.example', 'z').log, [], 'chybějící tečku BIND nepozná');
  assert.ok(parseZone(`${text}*.x IN A 203.0.113.9\n`, 'krypta.example', 'z').unable, 'co simulátor neumí, to řekne');
  // Čas delší než 32 bitů není čas, delší než 31 bitů BIND srazí na nulu. Nezalomitelná mezera nic neodděluje a čtení neukončí.
  for (const [line, message] of [
    [`x ${'9'.repeat(310)} A 203.0.113.9`, `z:${last}: unknown RR type '${'9'.repeat(310)}'`], ['x 7102w A 203.0.113.9', `z:${last}: unknown RR type '7102w'`], ['x 4294967295 A 203.0.113.9', `dns_master_load: z:${last}: $TTL 4294967295 > MAXTTL, setting $TTL to 0`],
    ['\u00a0\nbad A 203.0.113.300', `dns_master_load: z:${last}: unexpected end of line`], ['x IN A\u00a0203.0.113.9', `z:${last}: unknown RR type 'A\u00a0203.0.113.9'`],
  ]) assert.equal(parseZone(`${text}${line}\n`, 'krypta.example', 'z').log[0], message);
  // Jméno, které nepatří stroji: kontrola varuje, server zónu nenačte. Ukazuje se po bajtech.
  for (const [line, message, refused] of [
    ['@ MX 20 mail\u00a0', `z:${last}: warning: mail\\194\\160.krypta.example: bad name (check-names)`, `dns_rdata_fromtext: z:${last}: near 'mail\u00a0': bad name (check-names)`],
    ['@ NS ns_1\nns_1 A 203.0.113.9', `z:${last}: warning: ns_1.krypta.example: bad name (check-names)`, `dns_rdata_fromtext: z:${last}: near 'ns_1': bad name (check-names)`],
  ]) assert.deepEqual([false, true].map((strict) => parseZone(`${text}${line}\n`, 'krypta.example', 'z', { strict }).log[0]), [message, refused]);
  assert.equal(parseZone(text.replace('ns1 admin', 'ns1 ad\u00a0min'), 'krypta.example', 'z').log[0], 'z:2: warning: ad\\194\\160min.krypta.example: bad name (check-names)');
  assert.deepEqual(parseZone(`${text}čau CNAME play\nt TXT "ahoj světe"\n`, 'krypta.example', 'z', { strict: true }).zone.records.slice(-2).map(({ name, data }) => [name, data]), [['\\196\\141au.krypta.example', 'play.krypta.example.'], ['t.krypta.example', '"ahoj sv\\196\\155te"']]);
  assert.deepEqual([31, 32].map((length) => parseZone(`${text}${'á'.repeat(length)} CNAME play\n`, 'krypta.example', 'z').error), [null, 'label too long'], 'délka se počítá v bajtech');
  assert.equal(parseZone(`${text}a\\.b A 203.0.113.9\n`, 'krypta.example', 'z').unable, 'zpětné lomítko');
  assert.equal(parseZone(text.replace('300 )', `${'9'.repeat(310)} )`), 'krypta.example', 'z').error, 'syntax error');
});

test('každý úkol jde splnit i jinak než podle ukázaného postupu', async () => {
  const ways = {
    'jmeno-a-adresa': ["sudo sed -i '/play/d' /etc/hosts", "echo '203.0.113.12 neco test.krypta.example' | sudo tee -a /etc/hosts", 'getent hosts mail.krypta.example > posta.txt'],
    'kdo-odpovida': ['dig SOA arena.example > cele.txt', 'dig +noall +answer @192.0.2.77 www.arena.example', 'echo "plati 192.0.2.80, rozhoduje DNS.arena.example." > arena.txt'],
    // Celá jména s tečkou, jiné pořadí řádků a serial podle data.
    'druhy-zaznamu': ['nano nova.zone', (S) => [`${zone(S).replace('2027010801', '2027010901')}zaloha 300 IN A 203.0.113.26\nkrypta.example. MX 50 zaloha.krypta.example.\nchat CNAME play.krypta.example.\n`]],
    // Bez přihlášení na server a s restartem celé služby.
    'ttl-a-cache': [`ssh ns1 "${sed(['s/203.0.113.25/203.0.113.26/', 's/2027010802/2027010901/'])} && sudo systemctl restart named"`, 'sleep 1800', 'sleep 1800'],
    // Krátké TTL pro celou zónu, čekání nadvakrát a nakonec den místo hodiny.
    stehovani: [remote('s/TTL 3600/TTL 120/', 's/2027010804/2027010805/'), 'sleep 3000', 'sleep 600', remote('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010805/2027010806/'), remote('s/TTL 120/TTL 1d/', 's/2027010806/2027010807/')],
    // Všechno z notebooku, liga opravená smazáním přezdívky, čekání rozdělené.
    'kdyz-jmeno-nefunguje': [remote('s/^play  */&60 /', 's/play.krypta.example$/&./', 's/2027010803/2027010810/').replace(' && ', ` && echo 'api A 203.0.113.12' | sudo tee -a ${FILE} && `), "ssh ns1 \"sudo sed -i '/^info .*CNAME/d' /etc/bind/db.liga.example && sudo rndc reload\"", 'sleep 3600', remote('s/^play .*/play 60 IN A 203.0.113.12/', 's/2027010810/2027010811/')],
  };
  assert.deepEqual(Object.keys(ways), course.COURSES.find(({ id }) => id === 'dns').lessons.map(({ id }) => id));
  for (const [id, lines] of Object.entries(ways)) {
    const { S } = (await atTask(id)).box;
    if (S.shell.at(-1).host === 'ns1' && id !== 'druhy-zaznamu') type(S, 'exit');
    type(S, ...lines.map((line) => (typeof line === 'function' ? line(S) : line)));
    assert.ok(S.course.finished, `${id}: ${JSON.stringify(course.view(S).step?.goals)}\n${termText(S).slice(-1500)}`);
    assert.deepEqual(S.course.results[id], { helped: false });
  }
});

test('zóna s chybou nic nerozbije, dokud server neztratí tu starou, a „neexistuje“ platí pro všechny typy', () => {
  const { S } = start('kdyz-jmeno-nefunguje');
  const asked = (line) => output(S, line).trim();
  assert.match(asked('dig AAAA foto.krypta.example'), /NXDOMAIN/);
  assert.equal(asked(`ssh ns1 "${sed(['s/^play .*/play IN A 203.0.113.300/', 's/2027010801/2027010802/'])}; ${RELOAD}"`), 'zone reload queued', 'o chybě rndc neřekne nic');
  assert.equal(asked('dig +short @ns1.krypta.example play.krypta.example'), '203.0.113.11', 'platí poslední dobrá verze');
  type(S, `ssh ns1 "echo 'foto IN A 203.0.113.12' | sudo tee -a ${FILE}"`, remote('s/^play .*/play IN A 203.0.113.11/'));
  assert.equal(asked('dig +short @ns1.krypta.example foto.krypta.example'), '203.0.113.12');
  assert.match(asked('dig foto.krypta.example'), /NXDOMAIN/, 'resolver si pamatuje, že jméno není, ať se ptal na cokoliv');
  type(S, `ssh ns1 "${sed(['s/^play .*/play IN A 203.0.113.300/'])}; sudo systemctl restart named"`);
  assert.match(asked('dig @ns1.krypta.example play.krypta.example'), /SERVFAIL/, 'po restartu už starou verzi nemá');
});

test('na začátku úkolu není splněné nic', async () => {
  for (const { id } of course.COURSES.find((topic) => topic.id === 'dns').lessons) {
    const { S } = (await atTask(id)).box;
    assert.deepEqual(course.view(S).step.goals.filter(({ met }) => met), [], id);
  }
});

test('ani restart služby nenahradí vyšší serial a zónu, kterou BIND nesmí číst, server nemá', async () => {
  const { S } = (await atTask('ttl-a-cache')).box;
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  type(S, `ssh ns1 "${sed(['s/203.0.113.25/203.0.113.26/'])}; sudo systemctl restart named"`);
  assert.equal(course.view(S).step.goals[0].met, false);
  assert.equal(output(S, 'dig +short @ns1.krypta.example mail.krypta.example').trim(), '203.0.113.26');
  type(S, `ssh ns1 "sudo chmod 600 ${FILE}; sudo systemctl restart named"`);
  assert.match(output(S, 'dig @ns1.krypta.example mail.krypta.example'), /SERVFAIL/);
  assert.match(S.course.advice, /nebo ho BIND nesmí číst/);
});

test('úkol, který vrací zóny, začíná s resolvery bez odpovědí z kroků', async () => {
  const { S } = (await atTask('kdyz-jmeno-nefunguje')).box;
  assert.equal(Object.keys(S.dns.cache['198.51.100.53']).some((key) => key.startsWith('forum.')), false);
});

test('zkratka, po které by zůstal výpadek nebo stará odpověď, se nepočítá', async () => {
  const met = (S) => course.view(S).step.goals.map((goal) => goal.met);
  // Řádek v /etc/hosts se stejnou adresou, jakou dává DNS, není úklid. A dvě adresy v souboru nejsou odpověď.
  const first = (await atTask('jmeno-a-adresa')).box.S;
  type(first, "sudo sed -i 's/^203.0.113.12 play/203.0.113.11 play/' /etc/hosts");
  assert.equal(met(first)[0], false);
  const second = (await atTask('kdo-odpovida')).box.S;
  type(second, 'dig +short NS arena.example > arena.txt', 'dig +short www.arena.example >> arena.txt', 'dig +short @dns.arena.example www.arena.example >> arena.txt');
  assert.deepEqual(met(second), [true, false]);
  // Kus delší adresy nebo jména není odpověď.
  for (const [file, content] of [['kdo-odpovida', '192.0.2.80.1'], ['kdo-odpovida', '1192.0.2.80'], ['kdo-odpovida', '192.0.2.801'], ['kdo-odpovida', 'dns.arena.example.česko 192.0.2.80..1'], ['kdo-odpovida', 'nedns.arena.example dns.arena.example.com dns.arena.example-2'], ['jmeno-a-adresa', '203.0.113.25.1'], ['jmeno-a-adresa', '1.203.0.113.25']]) {
    const { S } = (await atTask(file)).box;
    type(S, `echo '${content}' | tee arena.txt posta.txt`);
    assert.equal(met(S).some(Boolean), false, content);
  }
  // Jméno, které na notebooku vede ještě na starý server po IPv6, na nový nevede.
  const both = (await atTask('jmeno-a-adresa')).box.S;
  type(both, "sudo sed -i 's/ play/ test/' /etc/hosts; echo 2001:db8::11 test.krypta.example | sudo tee -a /etc/hosts", 'dig +short mail.krypta.example > posta.txt');
  assert.equal(output(both, 'getent hosts test.krypta.example').split(' ')[0], '2001:db8::11');
  assert.deepEqual(met(both), [true, false, true]);
  // Záložní pošta se stejným pořadím není záložní a verze se starým serialem není nová.
  const planned = (await atTask('druhy-zaznamu')).box.S;
  if (planned.shell.at(-1).host !== 'ns1') type(planned, 'ssh ns1');
  type(planned, `cp ${FILE} nova.zone`, "printf 'chat IN CNAME play\\nzaloha IN A 203.0.113.26\\n@ IN MX 10 zaloha\\n' >> nova.zone");
  assert.deepEqual(met(planned), [true, false, true, false]);
  assert.match(planned.course.advice, /musí mít vyšší číslo než `mail`/);
  type(planned, "sed -i 's/^@ IN MX 10 zaloha/mimo IN MX 20 zaloha/' nova.zone");
  assert.deepEqual(met(planned), [true, false, true, false], 'pošta pro jiné jméno není záložní pošta domény');
  type(planned, "printf '@ IN MX 20 zaloha\\n@ IN MX 15 play\\n' >> nova.zone");
  assert.deepEqual(met(planned), [true, false, true, false], 'po mailu by poštu dostal play');
  type(planned, "sed -i -e '/^mimo/d' -e '/MX 15/d' nova.zone");
  assert.deepEqual(met(planned), [true, false, true, true]);
  type(planned, "echo 'mail IN AAAA 2001:db8::11' >> nova.zone");
  assert.deepEqual(met(planned), [false, false, true, true], 'mail má v nové zóně i cizí adresu');
  assert.match(planned.course.advice, /Záznam AAAA u `mail.krypta.example` není v zóně tak.*Porovnej nový soubor/);
  // Opravené jméno, o kterém si resolver ještě pamatuje, že neexistuje.
  const monday = (await atTask('kdyz-jmeno-nefunguje')).box.S;
  if (monday.shell.at(-1).host === 'ns1') type(monday, 'exit');
  type(monday, `ssh ns1 "echo 'api IN A 203.0.113.12' | sudo tee -a ${FILE}"`, remote('s/2027010803/2027010804/'));
  assert.deepEqual(met(monday), [false, false, false, false]);
  type(monday, 'sleep 300');
  assert.deepEqual(met(monday), [true, false, false, false]);
  // Stará dobrá odpověď v paměti resolveru nezakryje, že ns1 už posílá jinam, ani že o jménu nevědí záložní servery.
  type(monday, 'dig api.krypta.example', remote('s/^api .*/api IN A 203.0.113.99/', 's/2027010804/2027010805/'));
  assert.equal(output(monday, 'dig +short api.krypta.example'), '203.0.113.12\n');
  assert.deepEqual(met(monday), [false, false, false, false]);
  type(monday, remote('s/^api .*/api IN A 203.0.113.12/', 's/2027010805/2027010802/'));
  assert.deepEqual(met(monday), [false, false, false, false]);
  assert.match(monday.course.advice, /serial 2027010802 je nižší než 2027010805/);
  type(monday, remote('s/2027010802/2027010806/'));
  assert.deepEqual(met(monday), [true, false, false, false]);
  // Přezdívka je opravená, ale resolver si ještě pamatuje tu, která nikam nevedla.
  const late = (await atTask('kdyz-jmeno-nefunguje')).box.S;
  if (late.shell.at(-1).host === 'ns1') type(late, 'exit');
  type(late, 'sleep 3000', 'dig stats.krypta.example', 'sleep 1000', 'dig stats.krypta.example', remote('s/play.krypta.example$/play/', 's/2027010803/2027010804/'));
  assert.deepEqual(met(late), [false, false, false, false]);
  assert.match(late.course.advice, /pro `stats\.krypta\.example` dává správnou odpověď, ale resolver tvého operátora si tu předchozí nechá ještě \d+ minut/);
  type(late, 'sleep 3600');
  assert.deepEqual(met(late), [false, true, false, false]);
  // Resolver zná jinou adresu, než ke které přezdívka vede, a druhý operátor si pamatuje starou.
  type(late, remote('s/^stats .*/stats A 203.0.113.99/', 's/2027010804/2027010805/'), 'sleep 3600', 'dig stats.krypta.example', 'dig @192.0.2.153 stats.krypta.example', 'sleep 60', remote('s/^stats .*/stats CNAME play/', 's/2027010805/2027010806/'));
  assert.deepEqual(met(late), [false, false, false, false]);
  type(late, 'sleep 3540', 'dig stats.krypta.example', 'dig @192.0.2.153 stats.krypta.example');
  assert.deepEqual(met(late), [false, true, false, false]);
  type(late, "ssh ns1 \"sudo sed -i -e '/^info .* A /d' -e 's/^www .*/www A 203.0.113.99/' /etc/bind/db.liga.example; sudo rndc reload liga.example\"", 'dig @192.0.2.153 www.liga.example', "ssh ns1 \"sudo sed -i -e 's/2027010803/2027010804/' -e 's/^www .*/www A 203.0.113.12/' /etc/bind/db.liga.example; sudo rndc reload liga.example\"");
  assert.deepEqual(met(late), [false, true, false, false]);
  assert.match(late.course.advice, /pro `www\.liga\.example` dává správnou odpověď, ale resolver mobilního operátora 192\.0\.2\.153 si tu předchozí nechá ještě 60 minut/);
  type(late, 'sleep 3600');
  assert.deepEqual(met(late), [false, true, true, false]);
  // Liga se načte, ale její web vede na adresu, kde nic neběží.
  type(monday, "ssh ns1 \"sudo sed -i -e '/^info .* A /d' -e 's/^www .*/www IN A 203.0.113.99/' /etc/bind/db.liga.example; sudo rndc reload liga.example\"");
  assert.equal(output(monday, 'dig +short @ns1.krypta.example www.liga.example'), '203.0.113.99\n');
  assert.deepEqual(met(monday), [true, false, false, false]);
  type(monday, 'dig www.liga.example', "ssh ns1 \"sudo sed -i -e 's/2027010803/2027010804/' -e 's/^www .*/www IN A 203.0.113.12/' /etc/bind/db.liga.example; sudo rndc reload liga.example\"");
  assert.deepEqual(met(monday), [true, false, false, false], 'resolver má ještě tu špatnou');
  assert.match(monday.course.advice, /pro `www\.liga\.example` dává správnou odpověď, ale resolver tvého operátora si tu předchozí nechá ještě 60 minut/);
  type(monday, 'sleep 3600');
  assert.deepEqual(met(monday), [true, false, true, false]);
  type(monday, 'dig www.liga.example', "ssh ns1 \"sudo sed -i -e 's/2027010804/2027010805/' -e 's/^www .*/www IN A 203.0.113.99/' /etc/bind/db.liga.example; sudo rndc reload liga.example\"");
  assert.deepEqual(met(monday), [true, false, false, false], 'resolver má ještě tu dobrou');
  // Zápis do /etc/hosts na notebooku DNS nezmění.
  let { S } = (await atTask('ttl-a-cache')).box;
  type(S, "echo '203.0.113.26 mail.krypta.example' | sudo tee -a /etc/hosts", 'dig mail.krypta.example');
  assert.deepEqual(met(S), [false, false]);
  // Nová adresa bez vyššího serialu, a potom s ním, ale bez čekání na resolver.
  type(S, remote('s/203.0.113.25/203.0.113.26/'));
  assert.deepEqual(met(S), [false, false]);
  assert.match(S.course.advice, /serial zůstal stejný/);
  type(S, remote('s/2027010802/2027010803/'), 'dig +short @ns1.krypta.example mail.krypta.example');
  assert.deepEqual(met(S), [true, false]);
  // Změna adresy rovnou, nebo dřív, než vyprší původní TTL.
  for (const wait of [null, 'sleep 600']) {
    ({ S } = (await atTask('stehovani')).box);
    if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
    if (wait) type(S, remote('s/^wiki  */&60 /', 's/2027010804/2027010805/'), wait);
    type(S, remote('s/^wiki .*/wiki 3600 IN A 203.0.113.12/', 's/20270108../2027010806/'));
    assert.deepEqual(met(S), [true, false, true], `po čekání ${wait}`);
    assert.match(S.course.advice, /Adresu jsi změnil moc brzy/);
    // Napravit to jde podle rady, bez začátku znovu.
    type(S, remote('s/^wiki .*/wiki 60 IN A 203.0.113.11/', 's/2027010806/2027010807/'), 'sleep 3600', remote('s/^wiki .*/wiki 60 IN A 203.0.113.12/', 's/2027010807/2027010808/'), remote('s/^wiki 60/wiki/', 's/2027010808/2027010809/'));
    assert.ok(S.course.finished, JSON.stringify(course.view(S).step?.goals));
  }
});

test('kdo si rozbije zónu v lekci, která s ní nepracuje, dozví se, čím to je', async () => {
  const { S } = (await atTask('jmeno-a-adresa')).box;
  type(S, `ssh ns1 "sudo chmod 600 ${FILE}; sudo systemctl restart named; sudo chmod 644 ${FILE}"`, "echo '203.0.113.12 test.krypta.example' | sudo tee /etc/hosts", 'dig +short mail.krypta.example > ~/posta.txt');
  assert.match(S.course.advice, /ns1 teď o krypta\.example nic neví\. .*`sudo rndc reload krypta\.example`/);
  type(S, `ssh ns1 '${RELOAD}'`, 'sleep 3600', 'dig +short mail.krypta.example > ~/posta.txt');
  assert.ok(S.course.finished, 'a podle rady úkol dokončí');
});

test('starou adresu má někdo v paměti i přes přezdívku, po IPv6 a po výpadku', async () => {
  const failed = `ssh ns1 "sudo chmod 600 ${FILE}; sudo systemctl restart named; sudo chmod 644 ${FILE}; ${RELOAD}"`;
  const [OLD, NOW, V6] = ['A 203.0.113.11', 'A 203.0.113.12', 'AAAA 2001:db8::11'];
  // [co hráč postupně zveřejní nebo pustí, splněné cíle, rada]
  for (const [moves, goals, advice] of [
    [[[`wiki 60 ${OLD}`], 'sleep 3600', [`wiki ${NOW}`, `wiki ${OLD}`]], [false, false, false], /`wiki.krypta.example` má na ns1 dvě adresy/],
    [[[`wiki 60 ${OLD}`], 'sleep 3600', ['wiki CNAME pom', `pom ${NOW}`, `pom ${V6}`]], [false, false, false], /`pom.krypta.example` má na ns1 dvě adresy/],
    [[[`wiki 60 ${OLD}`, `wiki ${V6}`], 'sleep 3600', [`wiki ${NOW}`]], [true, false, true], /moc brzy/],
    [[['wiki 60 CNAME pom', `pom ${OLD}`], 'sleep 3600', ['wiki CNAME pom', `pom ${NOW}`]], [true, false, true], /moc brzy/],
    [[['wiki CNAME pom', `pom 60 ${OLD}`], 'sleep 3600', [`wiki ${NOW}`, `pom 60 ${OLD}`]], [true, false, true], /moc brzy/],
    [[[`wiki 60 ${OLD}`], ...Array(9).fill(failed), [`wiki ${NOW}`]], [true, false, true], /moc brzy/],
    [[[`wiki 60 ${OLD}`], "ssh ns1 'sudo systemctl stop named'", 'sleep 3600', [`wiki ${NOW}`], "ssh ns1 'sudo systemctl start named'"], [true, false, true], /moc brzy/],
    [[['wiki 60 CNAME pom', `pom 60 ${OLD}`], 'sleep 3600', ['wiki CNAME play']], null],
    [[[`wiki 60 ${OLD}`], 'sleep 3600', failed.replace(`; ${RELOAD}`, ''), [`wiki ${NOW}`]], null],
    [[[`wiki 60 ${OLD}`], 'sleep 3600', ['wiki 60 CNAME play']], [true, true, false], /^/],
    [[['wiki CNAME pom', `pom 60 ${OLD}`], 'sleep 3600', [`wiki ${NOW}`]], [true, false, true], /moc brzy.*Ještě 60 minut po změně/],
    [[[`wiki 60 ${OLD}`], 'sleep 3600', [], 'sleep 3600', [`wiki ${NOW}`]], [true, false, true], /moc brzy.*Ještě 66 minut po změně/],
  ]) {
    const { S } = (await atTask('stehovani')).box;
    if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
    let serial = 2027010804;
    for (const move of moves) type(S, typeof move === 'string' ? move : `ssh ns1 "sudo sed -i -e '/^wiki/d' -e '/^pom/d' -e 's/${serial}/${serial += 1}/' ${FILE}; printf '${move.map((row) => `${row}\\n`).join('')}' | sudo tee -a ${FILE}; ${RELOAD}"`);
    if (!goals) assert.ok(S.course.finished, `tohle je taky správné stěhování: ${JSON.stringify(moves)}`);
    else assert.deepEqual([course.view(S).step.goals.map(({ met }) => met), advice.test(S.course.advice)], [goals, true], `${JSON.stringify(moves)}: ${S.course.advice}`);
  }
});

test('serial je vyšší, jen když je vyšší než ten, který už záložní servery mají', async () => {
  const { S } = (await atTask('ttl-a-cache')).box;
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  type(S, remote('s/2027010802/2027010801/'));
  assert.match(S.course.advice, /serial 2027010801 je nižší než 2027010802/);
  type(S, remote('s/203.0.113.25/203.0.113.26/', 's/2027010801/2027010802/'), 'sleep 3600');
  assert.deepEqual(course.view(S).step.goals.map(({ met }) => met), [false, true]);
  type(S, remote('s/2027010802/2027010803/'));
  assert.ok(S.course.finished);
  // Kdo si serial zkusmo zvedl už v krocích a vrátil, začne úkol se servery, které o tom nevědí.
  const before = await atStep('ttl-a-cache', 'vyprseni');
  if (before.shell.at(-1).host === 'ns1') type(before, 'exit');
  type(before, remote('s/2027010802/2027010809/'), remote('s/2027010809/2027010802/'), 'sleep 3600', 'dig play.krypta.example');
  assert.ok(course.isTask(before));
  type(before, remote('s/203.0.113.25/203.0.113.26/', 's/2027010802/2027010803/'), 'sleep 3600');
  assert.ok(before.course.finished);
});

test('změna bez vyššího serialu se nepočítá ani při stěhování, záložní servery o ní nevědí', async () => {
  const met = (S) => course.view(S).step.goals.map((goal) => goal.met);
  // [změny po sobě, splněné cíle, rada po poslední z nich]
  for (const [lines, goals, advice] of [
    // Krátké TTL nemá vyšší serial, takže záložní servery dávají starou adresu pořád na hodinu.
    [[remote('s/^wiki  */&60 /'), 'sleep 3600'], [false, false, false], /serial zůstal stejný/],
    [[remote('s/^wiki  */&60 /'), 'sleep 3600', remote('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010804/2027010805/')], [true, false, true], /moc brzy.*Ještě 60 minut po změně.*zvedni serial/],
    // Nová adresa nemá vyšší serial a záložní servery se ji dozvěděly pozdě, nebo vůbec.
    [[remote('s/^wiki  */&60 /', 's/2027010804/2027010805/'), 'sleep 3600', remote('s/^wiki .*/wiki A 203.0.113.12/')], [true, false, false], /serial zůstal stejný.*záložní servery/],
    [[remote('s/^wiki  */&60 /', 's/2027010804/2027010805/'), 'sleep 3600', remote('s/^wiki .*/wiki A 203.0.113.12/'), 'sleep 3600', remote('s/2027010805/2027010806/')], [true, false, true], /moc brzy/],
  ]) {
    const { S } = (await atTask('stehovani')).box;
    if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
    type(S, ...lines);
    assert.deepEqual(met(S), goals, lines.join('\n'));
    assert.match(S.course.advice, advice);
    // Podle rady to jde napravit bez začátku znovu.
    if (goals[0]) type(S, remote('s/^wiki .*/wiki 60 IN A 203.0.113.11/', 's/20270108../2027010811/'), 'sleep 3600', remote('s/^wiki .*/wiki IN A 203.0.113.12/', 's/2027010811/2027010812/'));
    if (goals[0]) assert.ok(S.course.finished, S.course.advice);
  }
});

test('úkol se zónou neprojde, když cestou zmizel nebo se změnil jiný záznam, a rada řekne který', async () => {
  const [mail, wiki] = [remote('s/203.0.113.25/203.0.113.26/', 's/2027010802/2027010803/'), [remote('s/^wiki  */&60 /', 's/2027010804/2027010805/'), 'sleep 3600', remote('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010805/2027010806/')]];
  const monday = [remote('s/^play  */&60 /', 's/play.krypta.example$/play/', 's/2027010803/2027010804/').replace(' && ', ` && echo 'api A 203.0.113.12' | sudo tee -a ${FILE} && `), "ssh ns1 \"sudo sed -i -e '/^info .*CNAME/d' /etc/bind/db.liga.example && sudo rndc reload\"", 'sleep 3600', remote('s/^play .*/play 60 IN A 203.0.113.12/', 's/2027010804/2027010805/')];
  // [úkol, správný postup, chyba navíc, jméno v radě, oprava]
  for (const [id, lines, harm, name, repair] of [
    ['ttl-a-cache', [mail, 'sleep 3600'], ['/^www/d', 's/2027010802/2027010802/'], 'www.krypta.example', 'www CNAME play'],
    ['ttl-a-cache', [mail, 'sleep 3600'], ['/^play/d'], 'play.krypta.example', 'play A 203.0.113.12'],
    ['ttl-a-cache', [mail, 'sleep 3600'], ['/ MX /d'], 'krypta.example', '@ MX 10 mail'],
    ['ttl-a-cache', [mail, 'sleep 3600'], ['s/^@ .* MX .*/&\\n@ MX 5 play/'], 'krypta.example', null],
    ['stehovani', wiki, ['/^mail/d'], 'mail.krypta.example', 'mail A 203.0.113.25'],
    ['stehovani', wiki, ['s/^@ .* A .*/@ A 203.0.113.12/'], 'krypta.example', null],
    ['kdyz-jmeno-nefunguje', monday, ['s/^foto .*/foto A 203.0.113.99/'], 'foto.krypta.example', null],
  ]) {
    const { S } = (await atTask(id)).box;
    if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
    type(S, `ssh ns1 "${sed(harm)}"`, ...lines);
    assert.equal(S.course.finished, false, `${id}: ${harm[0]}`);
    assert.ok(S.course.advice.includes(`u \`${name}\` není v zóně tak jako na začátku úkolu`), `${id}: ${S.course.advice}`);
    const add = repair ? `echo '${repair}' | sudo tee -a ${FILE}` : sed(['/MX 5/d', 's/^@ A .*/@ A 203.0.113.11/', 's/^foto .*/foto A 203.0.113.12/']);
    type(S, `ssh ns1 "${add}; ${sed(['s/20270108../2027010820/'])}; ${RELOAD}"`);
    assert.ok(S.course.finished, `${id}: ${harm[0]}: ${S.course.advice}`);
  }
});

test('oprava ligy nesmí smazat jméno, u kterého byly dva záznamy', async () => {
  const { S } = (await atTask('kdyz-jmeno-nefunguje')).box;
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  const liga = (change) => `ssh ns1 "${change}; sudo rndc reload liga.example"`;
  type(S, liga("sudo sed -i '/^info/d' /etc/bind/db.liga.example"));
  assert.equal(course.view(S).step.goals[2].met, false);
  assert.match(S.course.advice, /V zóně liga\.example teď nemá `info\.liga\.example` adresu ani přezdívku/);
  type(S, liga("echo 'info CNAME www' | sudo tee -a /etc/bind/db.liga.example; sudo sed -i 's/2027010803/2027010804/' /etc/bind/db.liga.example"));
  assert.equal(course.view(S).step.goals[2].met, true);
});

test('pošta nesmí skončit na přezdívce, i když adresa sedí', async () => {
  const { S } = (await atTask('ttl-a-cache')).box;
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  type(S, remote('s/^mail .*/mail CNAME zaloha\\nzaloha A 203.0.113.26/', 's/2027010802/2027010803/'), 'sleep 3600');
  assert.deepEqual(course.view(S).step.goals.map(({ met }) => met), [false, true]);
  assert.match(S.course.advice, /named-checkzone` v ní vidí chybu: `zone krypta\.example\/IN: krypta\.example\/MX 'mail\.krypta\.example' is a CNAME \(illegal\)/);
  type(S, remote('/^mail/d', 's/^zaloha/mail/', 's/2027010803/2027010804/'), 'sleep 3600');
  assert.ok(S.course.finished);
});

test('serial se počítá dokola, takže moc velký skok záložní servery nevezmou', async () => {
  const { S } = (await atTask('ttl-a-cache')).box;
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  type(S, remote('s/203.0.113.25/203.0.113.26/', 's/2027010802/4294967295/'), 'sleep 3600');
  assert.deepEqual(course.view(S).step.goals.map(({ met }) => met), [false, true]);
  type(S, "ssh ns1 'sudo journalctl -u named | tail -n 2'");
  assert.match(termText(S), /zone serial \(4294967295\/2027010802\) has gone backwards/);
  type(S, `ssh ns1 '${RELOAD}'`);
  assert.match(S.course.advice, /o tolik vyšší než 2027010802.*serial 2027010803/);
  type(S, remote('s/4294967295/4000000000/'));
  assert.ok(S.course.finished);
  // Po nejvyšším možném čísle se začíná od jedničky.
  const top = (await atTask('ttl-a-cache')).box.S;
  if (top.shell.at(-1).host === 'ns1') type(top, 'exit');
  type(top, remote('s/2027010802/4000000000/'), remote('s/4000000000/4294967295/'), remote('s/203.0.113.25/203.0.113.26/'));
  assert.match(top.course.advice, /serial 1 a načti/);
  type(top, remote('s/4294967295/1/'), 'sleep 3600');
  assert.ok(top.course.finished);
});

test('úkol rozhoduje podle světa, ne podle toho, co hráč zrovna měl na obrazovce', async () => {
  for (const { id } of course.COURSES.find((topic) => topic.id === 'dns').lessons) {
    const { screen, player, box } = await atTask(id);
    const same = () => {
      const { S } = box;
      const blind = course.restore(course.serialize(S), 1);
      blind.facts = {};
      if (!S.course.finished) assert.deepEqual(course.view(blind).step.goals.map(({ met }) => met), course.view(S).step.goals.map(({ met }) => met), id);
    };
    screen.help();
    for (const { code, text } of screen.view().step.help) { await player.command(code, [text]); same(); }
    assert.ok(box.S.course.finished, id);
  }
});

test('zóna s neobvyklými jmény přežije uložení, nebo ji server nenačte', async () => {
  for (const line of ['@ MX 20 mail\u00a0', 'čau CNAME play', 'x CNAME ahoj\u00a0y', 't TXT "ahoj světe"', '@ MX 20 ma_il', 'x CNAME mail\\\\ y', 't TXT a\\\\;b', '@ NS n\u20281', 'x\fy TXT z', 'x AAAA 2001:db8:0:0::1', `${'á'.repeat(31)} CNAME play`]) {
    const { S } = (await atTask('ttl-a-cache')).box;
    if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
    type(S, `ssh ns1 "${sed(['s/2027010802/2027010803/'])}; echo '${line}' | sudo tee -a ${FILE}; ${RELOAD}"`, 'dig TXT t.krypta.example', 'dig x.krypta.example');
    const saved = course.serialize(S);
    assert.equal(course.serialize(course.restore(saved, 1)), saved, line);
  }
});

test('zapsat odpověď jde z celého výpisu, z filtru i z editoru', async () => {
  for (const lines of [['dig NS arena.example > arena.txt', 'dig @dns.arena.example www.arena.example >> arena.txt'], ['dig @dns.arena.example www.arena.example > cele.txt', 'echo dns.arena.example > arena.txt', 'grep -o 192.0.2.80 cele.txt >> arena.txt'], ['nano arena.txt', ['server=dns.arena.example. web=192.0.2.80.']]]) {
    const { S } = (await atTask('kdo-odpovida')).box;
    type(S, ...lines);
    assert.ok(S.course.finished, lines[0]);
  }
});

test('zóna, kterou server po startu nepřečetl, pořád ví, jaký měla serial a kdo má starou odpověď', async () => {
  const { S } = (await atTask('ttl-a-cache')).box;
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  const lost = `sudo chmod 600 ${FILE}; sudo systemctl restart named; sudo chmod 644 ${FILE}`;
  type(S, `ssh ns1 "${lost}; ${sed(['s/203.0.113.25/203.0.113.26/'])}; ${RELOAD}"`, 'sleep 3600');
  assert.deepEqual(course.view(S).step.goals.map(({ met }) => met), [false, true]);
  assert.match(S.course.advice, /serial zůstal stejný/);
  type(S, remote('s/2027010802/2027010803/'));
  assert.ok(S.course.finished);

  const moving = (await atTask('stehovani')).box.S;
  if (moving.shell.at(-1).host === 'ns1') type(moving, 'exit');
  type(moving, `ssh ns1 "${lost}; ${sed(['s/^wiki .*/wiki 60 IN A 203.0.113.11/', 's/2027010804/2027010805/'])}; ${RELOAD}"`, 'sleep 60', remote('s/^wiki .*/wiki IN A 203.0.113.12/', 's/2027010805/2027010806/'));
  assert.deepEqual(course.view(moving).step.goals.map(({ met }) => met), [true, false, true], 'kdo se ptal před výpadkem, má starou adresu ještě hodinu');
});

test('rada pojmenuje, co je v zóně špatně, a ukáže na příkaz z kroku', async () => {
  // [krok, co hráč uloží, příkaz potom, rada]
  const cases = [
    ['uprava', (text) => text.replace('play    IN  A     203.0.113.11', 'play    IN  A     203.0.113.12'), null, null],
    ['nacteni', (text) => text.replace('203.0.113.12', '203.0.113.312'), RELOAD, /near '203\.0\.113\.312'.*Číslo za jménem souboru je řádek/],
    ['nacteni', (text) => text.replace('2027010802', '2027010801'), RELOAD, /serial zůstal stejný/],
    ['nacteni', (text) => text, 'cat ~/.ssh/authorized_keys', /server ho ještě nenačetl: `sudo rndc reload krypta\.example`/],
    ['nacteni', (text) => text, 'rndc reload krypta.example', /`sudo`/],
    ['nacteni', (text) => text, 'sudo rndc reload krypa.example', /Takovou doménu ns1 nemá/],
    ['nacteni', (text) => text, 'sudo systemctl stop named', /`sudo systemctl start named`/],
    ['nacteni', (text) => text, 'sudo systemctl stop named; echo chyba | sudo tee /etc/bind/named.conf.local; sudo systemctl start named', /takhle ji nespustíš, v \/etc\/bind\/named\.conf\.local umí jen .*„Od začátku“/],
    ['nacteni', (text) => text, `sudo chmod 600 ${FILE}; sudo systemctl restart named`, /BIND nesmí číst/],
    ['nacteni', (text) => text, `echo | sudo tee ${CONF}; sudo systemctl restart named; ${RELOAD}`, /named\.conf\.local` na ns1 není blok zóny krypta\.example .*„Od začátku“/],
    ['nacteni', (text) => text, 'echo | sudo tee /etc/bind/named.conf.local; sudo systemctl restart named; echo chyba | sudo tee /etc/bind/named.conf.local; sudo rndc reload', /named\.conf\.local` na ns1 není blok zóny krypta\.example .*kterému by server rozuměl.*„Od začátku“/],
    ['nacteni', (text) => text, `sudo cp /etc/bind/named.conf.local zaloha; echo | sudo tee /etc/bind/named.conf.local; sudo systemctl restart named; sudo cp zaloha /etc/bind/named.conf.local`, /ještě nenačetl: `sudo rndc reload`/],
    ['nacteni', (text) => text.replace('2027010802', '2027010801'), `named-checkzone krypta.example ${FILE}`, /Serial v `.*` je 2027010801, ale server už měl 2027010801/],
    ['uprava', (text) => text, `sudo chmod 600 ${FILE}; sudo systemctl restart named`, /BIND nesmí číst/],
  ];
  for (const [step, change, line, advice] of cases) {
    const S = await atStep('ttl-a-cache', step);
    type(S, `sudo nano ${FILE}`, [change(zone(S))], ...(line ? [line] : []));
    if (advice) assert.match(S.course.advice ?? '', advice, `${step}: ${line}`);
    assert.equal(course.view(S).step.id, step, 'krok s chybou nejde dál');
  }
  const S = await atStep('kdyz-jmeno-nefunguje', 'oprava');
  type(S, `sudo nano ${FILE}`, [`${zone(S).replace('2027010801', '2027010802')}foto    IN  A     203.0.113.12\n`], RELOAD);
  assert.match(S.course.advice, /U `forum\.krypta\.example` chybí tečka/);
});

test('kontrola cílů je jen pohled, resolver se při ní na nic neptá', async () => {
  for (const { id } of course.COURSES.find((topic) => topic.id === 'dns').lessons) {
    const { S } = (await atTask(id)).box;
    S.clock += 100000; // paměť resolveru vypršela, takže by se dotaz kurzu na cache poznal
    const before = course.serialize(S);
    course.view(S);
    assert.equal(course.serialize(S), before, id);
  }
});

test('úkol začatý znovu vrátí zóny i paměť resolveru', async () => {
  const { S } = (await atTask('kdyz-jmeno-nefunguje')).box;
  const before = JSON.stringify([S.dns, S.hosts.ns1.named]);
  if (S.shell.at(-1).host === 'ns1') type(S, 'exit');
  type(S, `ssh ns1 "sudo rm ${FILE}; sudo systemctl restart named"`, 'dig play.krypta.example', 'sleep 9000');
  assert.notEqual(JSON.stringify([S.dns, S.hosts.ns1.named]), before);
  course.retryTask(S);
  assert.equal(JSON.stringify([S.dns, S.hosts.ns1.named]), before);
  assert.deepEqual([S.course.advice, S.course.just], [null, []], 'z předchozího kroku nic nezůstane');
});

test('poškozené uložení lekce o DNS hru neshodí', () => {
  const { S } = start('kdyz-jmeno-nefunguje');
  type(S, 'dig foto.krypta.example', 'dig forum.krypta.example', 'dig www.liga.example', remote('s/2027010801/2027010802/'));
  assert.deepEqual(JSON.parse(course.serialize(course.restore(course.serialize(S), 1))), JSON.parse(course.serialize(S)), 'zdravé uložení se vrátí celé');
  let tried = 0;
  const damage = (root, path = []) => {
    for (const key of Object.keys(path.reduce((at, one) => at[one], root))) {
      const here = [...path, key];
      for (const wrong of [null, 7, 'x', [], {}]) {
        const copy = JSON.parse(course.serialize(S));
        here.slice(0, -1).reduce((at, one) => at[one], copy)[key] = wrong;
        const back = course.restore(JSON.stringify(copy), 1);
        type(back, 'dig foto.krypta.example', 'dig forum.krypta.example', 'dig play.krypta.example', 'dig MX krypta.example', 'getent hosts www.krypta.example', `ssh ns1 '${RELOAD}; systemctl status named; journalctl -u named; sudo systemctl restart named'`, 'ls');
        course.view(back);
        tried += 1;
      }
      const value = here.reduce((at, one) => at[one], root);
      if (value && typeof value === 'object' && here.length < 7) damage(root, here);
    }
  };
  const root = JSON.parse(course.serialize(S));
  damage(root, ['dns']);
  damage(root, ['hosts', 'ns1', 'named']);
  assert.ok(tried > 400, `zkoušek ${tried}`);
  for (const copies of [{}, { 'krypta.example': 7, 'liga.example': 7 }]) {
    const copy = structuredClone(root);
    copy.hosts.ns1.named.copies = copies;
    assert.match(course.restore(JSON.stringify(copy), 1).term.at(-1).s, /Rozdělaná lekce nejde načíst/);
  }
});

test('mise 03 má dál vlastní DNS a hra uložená před kurzem o DNS jde dohrát', () => {
  // Skutečné uložení z commitu 83a60b0: mise 03, hráč čeká, až resolver zapomene starou adresu.
  const S = game.restore(gunzipSync(fs.readFileSync(new URL('fixtures/save-v2-mise03.json.gz', import.meta.url))).toString());
  assert.deepEqual([S.mission, step(S)], ['m3', 'ttl']);
  assert.match(said(S, 'dig @ns1.krypta.example play.krypta.example'), /300\tIN\tA\t203\.0\.113\.5\n/);
  assert.match(said(S, 'dig play.krypta.example'), /\tIN\tA\t203\.0\.113\.11\n[^]*127\.0\.0\.53 \(resolver, odpověď může být z cache\)/);
  assert.match(said(S, 'named-checkzone krypta.example x'), /command not found/);
  finish(S, 'boss');
  assert.equal(S.stage, 'done');
});

test('úkol neuzná stav, který se rozpadne, a rada z nejčastějších chyb opravdu vede ven', async () => {
  const met = (S) => course.view(S).step?.goals.map((goal) => goal.met) ?? 'hotovo';
  const LIGA = '/etc/bind/db.liga.example';
  const RELIGA = 'sudo rndc reload liga.example';
  const move = (...changes) => `${sed(changes)} && ${RELOAD}`;
  const short = move('s/^wiki .*/wiki 60 A 203.0.113.11/', 's/2027010804/2027010805/');
  const post = move('s/203.0.113.25/203.0.113.26/', 's/2027010802/2027010803/');
  const hosts = "sudo sed -i 's/ play/ test/' /etc/hosts";
  // [úkol, příkazy na stroji z úkolu, splněné cíle, rada], po dvojicích: chyba a co s ní podle rady
  for (const [id, ...rounds] of [
    // Nepovedené načtení neschová chybu, kterou server dál rozdává.
    ['ttl-a-cache', [[move('s/^mail .*/mail CNAME zaloha\\nzaloha A 203.0.113.26/', 's/2027010802/2027010803/'), 'sleep 3600', move('s/^mail .*/mail A 203.0.113.300/', 's/2027010803/2027010804/')], [false, true], /bad dotted quad/], [[move('s/203.0.113.300/203.0.113.26/')], 'hotovo']],
    // Bez souboru by změna nepřežila restart.
    ['ttl-a-cache', [[post, `sudo mv ${FILE} /root/`, 'sleep 3600'], [false, true], /Zónový soubor .* není/], [[`sudo mv /root/db.krypta.example ${FILE}`], 'hotovo']],
    // Resolver nedrží starou adresu, ale „neexistuje“.
    ['ttl-a-cache', [[move('s/^mail .*/mial A 203.0.113.26/', 's/2027010802/2027010803/'), 'sleep 3600', 'dig mail.krypta.example', move('s/^mial/mail/', 's/2027010803/2027010804/')], [true, false], /ještě 5 minut pamatuje, že neexistuje/], [['sleep 300'], 'hotovo']],
    // Zkrácené TTL celé zóny se má vrátit.
    ['stehovani', [[move('s/TTL 3600/TTL 60/', 's/2027010804/2027010805/'), 'sleep 3600', move('s/^wiki .*/wiki 3600 A 203.0.113.12/', 's/2027010805/2027010806/')], [true, true, false], /u `krypta.example` není v zóně tak.*kratší TTL/], [[move('s/TTL 60/TTL 3600/', 's/2027010806/2027010807/')], 'hotovo']],
    // Den bez odpovědí hned po změně není stěhování bez výpadku.
    ['stehovani', [[short, 'sleep 3600', move('s/^wiki .*/wiki 60 A 203.0.113.12/', 's/2027010805/2027010806/'), 'sudo systemctl stop named', 'sleep 86400', 'sudo systemctl start named'], [true, false, false], /ns1 potom neodpovídal/], [[move('s/^wiki .*/wiki 60 A 203.0.113.11/', 's/2027010806/2027010807/'), 'sleep 3600', move('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010807/2027010808/')], 'hotovo']],
    ['stehovani', [[short, 'sleep 3600', move('s/^wiki .*/wiki 60 A 203.0.113.12/', 's/2027010805/2027010806/'), 'sleep 600', 'sudo systemctl stop named', 'sleep 30', 'sudo systemctl start named', move('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010806/2027010807/')], 'hotovo']],
    // Adresa změněná bez krátkého TTL: rada krátké TTL chce a s ním to vyjde.
    ['stehovani', [[move('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010804/2027010805/')], [true, false, true], /TTL nejvýš 300.*počkej celé původní TTL/], [[move('s/^wiki .*/wiki 300 A 203.0.113.11/', 's/2027010805/2027010806/'), 'sleep 3600', move('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010806/2027010807/')], 'hotovo']],
    ['stehovani', [[move('s/^wiki .*/wiki 600 A 203.0.113.11/', 's/2027010804/2027010805/')], [false, false, false], /má TTL 600.*nejvýš na 300/]],
    // Zapomenutý serial u změny adresy stačí hned zvednout.
    ['stehovani', [[short, 'sleep 3600', move('s/^wiki .*/wiki A 203.0.113.12/')], [true, false, false], /db.krypta.example` serial 2027010806/], [[move('s/2027010805/2027010806/')], 'hotovo']],
    // Rozdělaná oprava uspěchané změny: na řadě je překlep nebo zapomenuté načtení, ne zase celý postup.
    ['stehovani', [[move('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010804/2027010805/'), move('s/^wiki .*/wiki 60 A 203.0.113.11./', 's/2027010805/2027010806/')], [true, false, false], /je chyba.*bad dotted quad/], [[sed(['s/203.0.113.11.$/203.0.113.11/'])], [true, false, false], /ještě nenačetl/], [[RELOAD, 'sleep 3600', move('s/^wiki .*/wiki A 203.0.113.12/', 's/2027010806/2027010807/')], 'hotovo']],
    // Krátké TTL celé zóny je při přípravě v pořádku, vrátit se má až na konci.
    ['stehovani', [[move('s/TTL 3600/TTL 60/', 's/2027010804/2027010805/')], [false, false, false], /Krátké TTL už platí.*60 minut/], [['sleep 3600'], [false, false, false], null], [[move('/^www/d', 's/2027010805/2027010806/')], [false, false, false], /Záznam CNAME u `www.krypta.example`/]],
    // Klíč serveru má číst jen root, rada ho nesmí otevřít všem.
    ['stehovani', [['cat /etc/ssh/ssh_host_ed25519_key'], [false, false, false], /^Soubor \/etc\/ssh\/ssh_host_ed25519_key smí číst jen root\. Ke čtení přes roota je `sudo` před příkazem\.$/]],
    // V SOA se smí změnit jen serial.
    ['ttl-a-cache', [[move('s/604800/1/', 's/203.0.113.25/203.0.113.26/', 's/2027010802/2027010803/'), 'sleep 3600'], [false, true], /V SOA se mění jen serial/], [[move('s/ 1 / 604800 /', 's/2027010803/2027010804/')], 'hotovo']],
    // Soubor vrácený po načtení do staré podoby a nastavení, které by restart nepřežilo.
    ['ttl-a-cache', [[`cp ${FILE} stara`, post, `sudo cp stara ${FILE}`, 'sleep 3600'], [false, true], /Serial v .* je 2027010802, ale server už měl 2027010803/], [[post.replace('2027010803/', '2027010804/')], 'hotovo']],
    ['ttl-a-cache', [[post, `sudo chmod 600 ${FILE}`, 'sleep 3600'], [false, true], /BIND nesmí číst/], [[`sudo chmod 644 ${FILE}`], 'hotovo']],
    ['ttl-a-cache', [[post, 'cp /etc/bind/named.conf.local stare; echo | sudo tee /etc/bind/named.conf.local', 'sleep 3600'], [false, true], /není blok zóny krypta.example/], [['sudo cp stare /etc/bind/named.conf.local'], 'hotovo']],
    // Zítřejší zóna zůstala v souboru serveru, nebo se už zveřejnila a vrátila.
    ['druhy-zaznamu', [[`printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' | sudo tee -a ${FILE}`, sed(['s/2027010801/2027010802/']), `cp ${FILE} nova.zone`], [false, true, true, true], /na ns1 změnil/]],
    ['druhy-zaznamu', [[`cp ${FILE} stara; printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' | sudo tee -a ${FILE}`, move('s/2027010801/2027010802/'), `cp ${FILE} nova.zone; sudo cp stara ${FILE}`, RELOAD], [false, true, true, true], /na ns1 změnil/]],
    // Totéž v poslední lekci: uspěchaná změna, a krátké TTL celé zóny při přípravě.
    ['kdyz-jmeno-nefunguje', [[move('s/play.krypta.example$/play/', 's/^play .*/play A 203.0.113.12/', 's/2027010803/2027010804/')], [false, false, false, false], /moc brzy/]],
    ['kdyz-jmeno-nefunguje', [[move('s/play.krypta.example$/play/', 's/TTL 3600/TTL 60/', 's/2027010803/2027010804/'), 'dig play.krypta.example'], [false, false, false, false], /`stats.krypta.example` dává správnou odpověď.*ještě 60 minut/]],
    // Rada k serialu řekne, ve kterém souboru.
    ['kdyz-jmeno-nefunguje', [[`sudo sed -i -e '/^info .* A /d' -e 's/2027010803/2027010804/' ${LIGA}; ${RELIGA}`, `sudo sed -i 's/^info .*/info CNAME www/' ${LIGA}; ${RELIGA}`, `sudo sed -i 's/^info .*/info A 203.0.113.12/' ${LIGA}; ${RELIGA}`], [false, false, false, false], /Zóna liga.example je načtená.*Napiš do `.*db.liga.example` serial 2027010805/]],
    // V nové zóně má být všechno z dnešní, i když si ji hráč mezitím změnil.
    ['druhy-zaznamu', [[move('/^www/d', 's/2027010801/2027010802/'), `cp ${FILE} nova.zone`, "printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' >> nova.zone", "sed -i 's/2027010802/2027010803/' nova.zone"], [false, true, true, true], /zatím jen připravit.*Začít úkol znovu/]],
    ['druhy-zaznamu', [[`sed 's/2027010801/2027010802/' ${FILE} > nova.zone`, "printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' >> nova.zone && chmod 000 nova.zone"], [false, false, false, false], /`sudo chmod 644/], [['sudo chmod 644 ~/nova.zone'], 'hotovo']],
    // Seznam adres na zkoušku není odpověď, opsaný výpis ano. Jméno za zavináčem je pořád jméno.
    ['jmeno-a-adresa', [[hosts, 'echo 203.0.113.{20..60} > posta.txt'], [true, true, false], null], [['dig mail.krypta.example > posta.txt'], 'hotovo']],
    ['jmeno-a-adresa', [[hosts, 'dig +short play.krypta.example > posta.txt', 'dig +short mail.krypta.example >> posta.txt'], [true, true, false], null]],
    ['kdo-odpovida', [["echo 'dig @dns.arena.example www.arena.example' > arena.txt", 'dig +short @dns.arena.example www.arena.example >> arena.txt; chmod 000 arena.txt'], [false, false], null], [['chmod 644 arena.txt'], 'hotovo']],
    // Chybějící tečka v zóně ligy a chyba v jejím souboru, i když je stará podoba načtená.
    ['kdyz-jmeno-nefunguje', [[`sudo sed -i -e '/^info .* A /d' -e 's/^info .*/info CNAME www.liga.example/' -e 's/2027010803/2027010804/' ${LIGA}; ${RELIGA}`], [false, false, false, false], /U `info.liga.example` chybí tečka/], [[`echo 'info A 203.0.113.12' | sudo tee -a ${LIGA}`, 'sudo rndc reload'], [false, false, false, false], /db.liga.example` je chyba.*CNAME and other data/]],
  ]) {
    const { S } = (await atTask(id)).box;
    if (id !== 'jmeno-a-adresa' && id !== 'kdo-odpovida' && S.shell.at(-1).host !== 'ns1') type(S, 'ssh ns1');
    for (const [lines, goals, advice] of rounds) {
      type(S, ...lines);
      assert.deepEqual(met(S), goals, `${id}: ${lines.join(' | ')}: ${S.course.advice}`);
      if (advice) assert.match(S.course.advice, advice);
    }
  }
  // Soubor, který smí číst jen root, programům nic neřekne.
  const { S } = (await atTask('jmeno-a-adresa')).box;
  type(S, hosts, 'sudo chmod 600 /etc/hosts', 'cat /etc/hosts');
  assert.deepEqual(met(S), [true, false, false]);
  assert.match(S.course.advice, /sudo chmod 644 \/etc\/hosts/);
  // Kdo vejde do úkolu se zastaveným serverem, dokončí ho po jeho startu.
  const late = await atStep('druhy-zaznamu', 'hola-domena');
  type(late, 'sudo systemctl stop named', `cp ${FILE} pokus.zone; echo '@ IN CNAME play' >> pokus.zone`, 'named-checkzone krypta.example pokus.zone');
  assert.ok(course.isTask(late));
  type(late, `sed 's/2027010801/2027010802/' ${FILE} > nova.zone`, "printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' >> nova.zone");
  assert.deepEqual(met(late), [false, true, true, true]);
  assert.match(late.course.advice, /neběží.*sudo systemctl start named/);
  type(late, 'sudo systemctl start named');
  assert.ok(late.course.finished);
  // Soubor pokazil ještě před úkolem a nenačetl. Úkol se dá dokončit i tak.
  const spoiled = await atStep('druhy-zaznamu', 'hola-domena');
  type(spoiled, `cp ${FILE} dobra.zone; echo chyba | sudo tee -a ${FILE}`, "cp dobra.zone pokus.zone; echo '@ IN CNAME play' >> pokus.zone", 'named-checkzone krypta.example pokus.zone');
  assert.ok(course.isTask(spoiled));
  type(spoiled, "sed 's/2027010801/2027010802/' dobra.zone > nova.zone", "printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' >> nova.zone");
  assert.ok(spoiled.course.finished, spoiled.course.advice);
  // Totéž, když chybu opravuje až v úkolu, i po restartu, po kterém server tu zónu nedal.
  for (const [restart, change] of [['true', 'true'], ['sudo systemctl restart named', "sed -i 's/2027010801/2027010802/' dobra.zone"]]) {
    const broken = await atStep('druhy-zaznamu', 'hola-domena');
    type(broken, `cp ${FILE} dobra.zone; echo chyba | sudo tee -a ${FILE}; ${restart}`, "cp dobra.zone pokus.zone; echo '@ IN CNAME play' >> pokus.zone", 'named-checkzone krypta.example pokus.zone');
    type(broken, `${change}; sudo cp dobra.zone ${FILE}; ${RELOAD}`, "sed 's/202701080./2027010803/' dobra.zone > nova.zone; printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' >> nova.zone");
    assert.ok(broken.course.finished, `${restart}: ${broken.course.advice}`);
  }
});

test('úkol pozná i mezistav, který už pominul, a rozlišuje typy záznamů', async () => {
  const wiki = (serial, row, extra = '') => `sudo sed -i -e '/^wiki/d' -e '/^pom/d' -e 's/20270108../20270108${serial}/' ${FILE}; printf 'wiki ${row}\\n${extra}' | sudo tee -a ${FILE}; ${RELOAD}`;
  const [OLD, NOW, WAIT] = ['60 A 203.0.113.11', '60 A 203.0.113.12', 'sleep 3600'];
  const again = 'sudo systemctl stop named; sudo systemctl start named';
  const move = [wiki('05', OLD), WAIT, wiki('06', NOW)];
  const soon = (...changes) => `${sed(changes)}; ${RELOAD}`;
  const tomorrow = `cp ${FILE} dnes; sed 's/2027010801/2027010802/' dnes > nova.zone; printf 'chat CNAME play\\nzaloha A 203.0.113.26\\n@ MX 20 zaloha\\n' >> nova.zone`;
  const task = [soon('s/^play .*/play 60 A 203.0.113.11/', 's/^stats .*/stats AAAA 2001:db8::11/', 's/2027010803/2027010804/'), `echo 'api A 203.0.113.12' | sudo tee -a ${FILE}`, `sudo sed -i -e '/^info .* A /d' -e 's/2027010803/2027010804/' /etc/bind/db.liga.example; sudo rndc reload liga.example`];
  const info = (target) => `sudo sed -i -e '/^info .* A /d' -e 's/^info .*/info CNAME ${target}/' -e 's/2027010803/2027010804/' /etc/bind/db.liga.example; sudo rndc reload liga.example`;
  // [co se zkouší, úkol, příkazy na ns1, dokončeno, rada]
  for (const [what, id, lines, finished, advice] of [
    ['jméno bylo chvíli bez adresy a resolver si to pamatuje', 'stehovani', [...move, 'sleep 180', wiki('07', 'TXT x'), 'dig wiki.krypta.example', wiki('08', 'A 203.0.113.12')], false, /moc brzy/],
    ['totéž, když se server mezitím zastavil', 'stehovani', [...move, 'sleep 180', wiki('06', 'TXT x'), wiki('06', NOW).replace(RELOAD, again), wiki('07', 'A 203.0.113.12')], false, /moc brzy/],
    ['totéž bez mezistavu', 'stehovani', [...move, 'sleep 180', wiki('07', 'A 203.0.113.12')], true],
    ['přezdívka vedla do prázdna a její cíl dostal starou adresu, až když už byla pryč', 'stehovani', [...move, 'sleep 100', wiki('07', '300 CNAME pom'), wiki('08', NOW), 'sleep 600', wiki('09', 'A 203.0.113.12', 'pom A 203.0.113.11\\n')], false, /moc brzy/],
    ['TXT u cíle přezdívky není adresa', 'stehovani', [wiki('05', OLD), WAIT, wiki('06', 'CNAME pom', 'pom A 203.0.113.12\\npom TXT web\\n')], true],
    ['zveřejněná zítřejší zóna se stejným serialem, i když se vrátila', 'druhy-zaznamu', [`cp ${FILE} dnes; echo 'chat CNAME play' | sudo tee -a ${FILE}; ${RELOAD}; sudo cp dnes ${FILE}; ${RELOAD}`, tomorrow], false, /na ns1 změnil/],
    ['pouhý restart nic nezveřejní', 'druhy-zaznamu', ['sudo systemctl stop named; sleep 120; sudo systemctl start named', again, tomorrow], true],
    ['jméno, které by server odmítl', 'druhy-zaznamu', [`${tomorrow}; echo 'z_z A 192.0.2.3' >> nova.zone`], false, /bad owner name/],
    ['komentář připsaný po načtení nic nemění', 'ttl-a-cache', [soon('s/203.0.113.25/203.0.113.26/', 's/2027010802/2027010803/'), `echo '; OK' | sudo tee -a ${FILE}`, WAIT], true],
    ['stats má u resolveru ještě starou IPv6', 'kdyz-jmeno-nefunguje', [...task, RELOAD, WAIT, 'dig AAAA stats.krypta.example @198.51.100.53', soon('s/^stats .*/stats CNAME play/', 's/^play .*/play 60 A 203.0.113.12/', 's/2027010804/2027010805/')], false, /`stats.krypta.example` dává správnou odpověď.*ještě 60 minut/],
    ['resolver si pamatuje, že jméno nemá adresu', 'ttl-a-cache', [soon('s/^mail .*/mail TXT x/', 's/2027010802/2027010803/'), WAIT, 'dig mail.krypta.example @198.51.100.53', soon('s/^mail .*/mail A 203.0.113.26/', 's/2027010803/2027010804/')], false, /ještě 5 minut pamatuje, že nemá adresu/],
    ['komentář v zóně ligy se nemusí načítat', 'kdyz-jmeno-nefunguje', [task[2], "echo '; OK' | sudo tee -a /etc/bind/db.liga.example", soon('s/^stats .*/stats CNAME play/', 's/2027010803/2027010804/')], false, /`stats.krypta.example` dává správnou odpověď/],
    ['stats nemá u resolveru IPv6, a to je v pořádku', 'kdyz-jmeno-nefunguje', [...task, soon('s/^stats .*/stats A 203.0.113.12/'), WAIT, WAIT, 'dig AAAA stats.krypta.example @198.51.100.53', soon('s/^stats .*/stats CNAME play/', 's/^play .*/play 60 A 203.0.113.12/', 's/2027010804/2027010805/')], true],
    ['zóna navíc, o které záložní servery nevědí', 'stehovani', [`echo 'zone "example" { type primary; file "${FILE}"; };' | sudo tee -a ${CONF}; ${RELOAD}`, ...move, 'sleep 180', wiki('07', 'A 203.0.113.12')], false, /zóna, kterou kurz neumí/],
    ['po dalším načtení by se zítřejší zóna zveřejnila', 'druhy-zaznamu', [`${tomorrow}; sudo sed -i s#${FILE}#/home/deploy/nova.zone# ${CONF}`], false, /na ns1 změnil/],
    ['po restartu by server dnešní zónu nepřečetl', 'druhy-zaznamu', [`${tomorrow}; sudo chmod 600 ${FILE}`], false, /na ns1 změnil/],
    ['přezdívka, která nikam nevede, jako jméno existuje', 'kdyz-jmeno-nefunguje', ['dig stats.krypta.example'], false, /nebo je to přezdívka/],
    ['info bez tečky na konci', 'kdyz-jmeno-nefunguje', [info('play.krypta.example')], false, /U `info.liga.example` chybí tečka/],
    ['info na jméno, které není', 'kdyz-jmeno-nefunguje', [info('wwww')], false, /`info.liga.example` je přezdívka pro `wwww.liga.example.` a tam žádná/],
    ['info jako přezdívka do druhé zóny', 'kdyz-jmeno-nefunguje', [task[0], task[1], info('play.krypta.example.'), RELOAD, WAIT, soon('s/^stats .*/stats CNAME play/', 's/^play .*/play 60 A 203.0.113.12/', 's/2027010804/2027010805/'), WAIT], true],
    ['varování před chybou není chyba', 'ttl-a-cache', [soon('/^.TTL/d', 's/203.0.113.25/203.0.113.260/')], false, /nenačte: `dns_rdata_fromtext/],
    ['chyba v podobě varování řekne řádek', 'ttl-a-cache', [`echo 'z_z A 192.0.2.3' | sudo tee -a ${FILE}; ${RELOAD}`], false, /nenačte: `\S+:\d+: z_z.krypta.example: bad owner name/],
    ['zóna bez NS', 'ttl-a-cache', [soon('/ NS /d', 's/^@ IN NS.*//')], false, /nenačte: `zone krypta.example\/IN: has no NS records`/],
    ['přezdívky dokola přes dvě zóny', 'kdyz-jmeno-nefunguje', [info('play.krypta.example.'), soon('s/^play .*/play CNAME info.liga.example./', 's/2027010803/2027010804/')], false],
    ['hra jako přezdívka do ligy, která nemá vyšší serial', 'kdyz-jmeno-nefunguje', [task[2].replace(' -e', " -e 's/^www .*/www A 203.0.113.11/' -e"), soon('s/^play .*/play CNAME www.liga.example./', 's/2027010803/2027010804/'), "sudo sed -i 's/^www .*/www A 203.0.113.12/' /etc/bind/db.liga.example; sudo rndc reload liga.example"], false, /^Zóna liga.example je načtená, ale serial zůstal stejný/],
    ['ns1 podle jména nejde najít, dokud nemá zónu', 'ttl-a-cache', [`${sed(['s/203.0.113.25/203.0.113.260/'])}; sudo systemctl restart named`, 'dig @ns1.krypta.example mail.krypta.example'], false, /nic neví.*bad dotted quad/],
    ['krátké TTL má jen přezdívka', 'stehovani', [wiki('05', '60 CNAME pom', 'pom A 203.0.113.11\\n')], false, /`pom.krypta.example` má TTL 3600/],
    ['cíl přezdívky měl dlouhé TTL', 'stehovani', [wiki('05', '60 CNAME pom', 'pom A 203.0.113.11\\n'), WAIT, wiki('06', '60 CNAME pom', 'pom 60 A 203.0.113.11\\n')], false, /Krátké TTL už platí.*60 minut/],
    ['přezdívka měla dlouhé TTL', 'stehovani', [wiki('05', 'CNAME pom', 'pom 60 A 203.0.113.11\\n'), WAIT, wiki('06', '60 CNAME pom', 'pom 60 A 203.0.113.11\\n')], false, /Krátké TTL už platí.*60 minut/],
    ['odebraný záznam, který se vrátil', 'druhy-zaznamu', [`cp ${FILE} dnes; ${sed(['/TXT/d'])}; ${again}; sudo cp dnes ${FILE}; ${again}`, tomorrow], false, /na ns1 změnil/],
    ['chyba v souboru, který ještě není načtený', 'stehovani', [sed(['s/^mail .*/mail CNAME www/'])], false, /^Serial v/],
    ['dlouhé TTL u přezdívky do druhé zóny', 'kdyz-jmeno-nefunguje', [task[1], soon('s/^play .*/play CNAME hra.liga.example./', 's/^stats .*/stats CNAME play/', 's/2027010803/2027010804/'), `echo 'hra 60 A 203.0.113.11' | sudo tee -a /etc/bind/db.liga.example; ${task[2]}`, WAIT], false, /^`play.krypta.example` má TTL 3600/],
    ['hra se přestěhuje přes přezdívku do ligy', 'kdyz-jmeno-nefunguje', [task[1], soon('s/^play .*/play 60 CNAME hra.liga.example./', 's/^stats .*/stats CNAME play/', 's/2027010803/2027010804/'), `echo 'hra 60 A 203.0.113.11' | sudo tee -a /etc/bind/db.liga.example; ${task[2]}`, WAIT, "sudo sed -i -e 's/^hra .*/hra 60 A 203.0.113.12/' -e 's/2027010804/2027010805/' /etc/bind/db.liga.example; sudo rndc reload liga.example", WAIT], true],
    ['stats bez staré odpovědi', 'kdyz-jmeno-nefunguje', [...task, RELOAD, WAIT, soon('s/^stats .*/stats CNAME play/', 's/^play .*/play 60 A 203.0.113.12/', 's/2027010804/2027010805/'), WAIT], true],
  ]) {
    const { S } = (await atTask(id)).box;
    if (S.shell.at(-1).host !== 'ns1') type(S, 'ssh ns1');
    type(S, ...lines);
    assert.equal(S.course.finished, finished, `${what}: ${S.course.advice}`);
    if (advice) assert.match(S.course.advice, advice, what);
  }
  // Přezdívka na jméno, které v zóně není, k adrese nedojde.
  const { S: lost } = (await atTask('kdyz-jmeno-nefunguje')).box;
  type(lost, soon('/^play/d', 's/play.krypta.example$/play/', 's/2027010803/2027010804/'), 'sleep 7200');
  assert.equal(course.view(lost).step.goals[1].met, false);
  // Nová adresa bez vyššího serialu se nemusí stěhovat znovu, stačí serial.
  const same = await atStep('stehovani', 'zmena');
  type(same, sed(['s/203.0.113.11/203.0.113.12/']), RELOAD);
  assert.match(same.course.advice, /serial zůstal stejný/);
  type(same, sed(['s/^play .*/play A 203.0.113.11/', 's/20270108../2027010803/']), RELOAD, sed(['s/^play .*/play 60 A 203.0.113.12/', 's/2027010803/2027010804/']), RELOAD);
  assert.match(same.course.advice, /moc brzy.*zase s vyšším serialem\.$/, 'v kroku není tlačítko na úkol znovu');
  // Co si hráč zkusil a vrátil ještě před úkolem, se do něj nepočítá.
  const tried = await atStep('druhy-zaznamu', 'hola-domena');
  type(tried, `cp ${FILE} dnes; echo 'novy A 203.0.113.12' | sudo tee -a ${FILE}; ${RELOAD}; sudo cp dnes ${FILE}; ${RELOAD}; sudo chmod 600 ${FILE}`, "cp dnes pokus.zone; echo '@ IN CNAME play' >> pokus.zone", 'named-checkzone krypta.example pokus.zone', tomorrow);
  assert.ok(tried.course.finished, tried.course.advice);
  // Samotná adresa bez jména v /etc/hosts nic neříká.
  type(tried, 'exit', "echo 192.0.2.99 | sudo tee -a /etc/hosts");
  assert.equal(output(tried, 'getent hosts 192.0.2.99'), '');
  for (const [note, right] of [['2001:db8::192.0.2.80', false], ['::ffff:192.0.2.80', false], ['192.0.2.80/24', false], ['web:192.0.2.80', true], ['http://192.0.2.80:80/', true], ['www: 192.0.2.80.', true]]) {
    const { S } = (await atTask('kdo-odpovida')).box;
    type(S, `echo '${note}' > arena.txt`);
    assert.equal(course.view(S).step.goals[1].met, right, note);
  }
});
