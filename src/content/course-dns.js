// Kurz DNS: šest lekcí o tom, kdo na jméno odpovídá, proč se změna neprojeví hned a jak jméno přestěhovat bez výpadku.
// Výpisy v textech odpovídají dig a BIND 9.18 z Ubuntu 24.04, jména končí na .example a adresy jsou z rozsahů pro dokumentaci (RFC 2606 a RFC 5737).
import * as vfs from '../engine/fs.js';
import { HOME, addServer, allow, clientConfig, emptyWorld, entry, giveKey, know } from '../engine/courseworld.js';
import { MOBILE, RESOLVER, addressesOf, checkzone, configured, dig, getent, hostsRows, peek, publish, resolvectl, rndc, sameZone, seenKey, services, staleUntil, startDns, startNamed, startTrouble, stragglers, warm, whole } from '../engine/dns.js';
import { newer, parseZone, targetOf } from '../engine/zone.js';
import { explain } from './course-errors.js';

// ---------------------------------------------------------------- odkazy

const BIND = 'https://bind9.readthedocs.io/en/v9.18.39';
const bind = (page, anchor) => `${BIND}/${page}.html#${anchor}`;
const rfc = (number, section) => `https://www.rfc-editor.org/rfc/rfc${number}.html${section ? `#section-${section}` : ''}`;
const ubuntu = (page, section, anchor) => `https://manpages.ubuntu.com/manpages/noble/man${section}/${page}.${section}.html${anchor ? `#${anchor}` : ''}`;
const CHECK_LINK = ['named-checkzone(8): kontrola zóny', bind('manpages', 'named-checkzone-zone-file-validation-tool')];
const RELOAD_LINK = ['rndc(8): reload', bind('manpages', 'rndc-name-server-control-utility')];

// ---------------------------------------------------------------- svět

const IP = { ns1: '203.0.113.53', 'vps-01': '203.0.113.11', 'vps-02': '203.0.113.12' };
const PARENT = '192.0.2.2';
const KRYPTA = 'krypta.example';
const LIGA = 'liga.example';
const PLAY = `play.${KRYPTA}`;
const FILE = `/etc/bind/db.${KRYPTA}`;
const LIGA_FILE = `/etc/bind/db.${LIGA}`;
const LOAD = `sudo named-checkzone ${KRYPTA} ${FILE} && sudo rndc reload ${KRYPTA}`;

const SERIAL = 2027010800;
const ROWS = {
  ns1: ['A', IP.ns1], play: ['A', IP['vps-01']], www: ['CNAME', 'play'], mail: ['A', '203.0.113.25'],
};
/** Zónový soubor. `change` přidává a mění řádky: { jméno: [typ, data, ttl] }. */
function zoneText(revision, change = {}, { top = [['@', 'A', IP['vps-01']], ['@', 'MX', '10 mail'], ['@', 'TXT', '"v=spf1 mx -all"']], rows = ROWS } = {}) {
  const line = (name, type, data, ttl = '') => `${name.padEnd(8)}${String(ttl).padEnd(ttl ? 5 : 0)}IN  ${type.padEnd(6)}${data}\n`;
  return `$TTL 3600\n@       IN  SOA   ns1 admin (\n                  ${SERIAL + revision}  ; serial, po každé změně ho zvedni\n                  3600        ; refresh\n                  900         ; retry\n                  604800      ; expire\n                  300 )       ; minimum\n${
    line('@', 'NS', 'ns1')}${top.map((one) => line(...one)).join('')}${Object.entries({ ...rows, ...change }).map(([name, one]) => line(name, ...one)).join('')}`;
}
const KRYPTA_1 = zoneText(1);

/** Notebook, server ns1 s BINDem a dva webové servery. Klíč i zkratky pro ssh jsou hotové, ty jsou z kurzu SSH. */
function world(seed, { zones = { [KRYPTA]: KRYPTA_1 }, foreign = {} } = {}) {
  const S = emptyWorld(seed);
  const key = giveKey(S, 'id_ed25519');
  for (const [name, ip] of Object.entries(IP)) {
    addServer(S, name, Number(ip.split('.')[3]), { web: name === 'ns1' ? [] : [{ port: 80, bind: '0.0.0.0', name: 'nginx', body: `Tady ${name}.` }] });
    know(S, name);
    allow(S, name, key);
  }
  clientConfig(S, Object.entries(IP).map(([name, ip]) => entry(name, ip, 'deploy', '~/.ssh/id_ed25519')).join('\n'));
  startDns(S, Object.fromEntries(Object.keys(zones).map((name) => [name, { ns: `ns1.${KRYPTA}`, ip: IP.ns1 }])), foreign);
  startNamed(S, S.hosts.ns1, zones);
  return S;
}

// ---------------------------------------------------------------- čtení světa

const here = (S) => S.shell.at(-1).host;
const ns1 = (S) => S.hosts.ns1;
const text = (S, name, path) => vfs.textAt(S.hosts[name].fs, path) ?? '';
/** Smí hráč pod svým jménem soubor přečíst? */
const readable = (S, name, path) => vfs.readable(S.hosts[name].fs, path, name === 'notebook' ? 'dev' : 'deploy');
/** Je v souboru na notebooku tohle jméno nebo adresa jako celé slovo? Tečka na konci nevadí, píše ji i `dig`. IPv4 na konci IPv6 nebo rozsah sítě je jiná adresa. Seznam adres na zkoušku není odpověď, opsané výpisy z lekce ano. */
function noted(S, path, word) {
  const split = (one) => (/^[\da-f.]*:[\da-f.]*:|\d\/\d+$/.test(one) ? [one] : one.split(/[:/]+/));
  const words = readable(S, 'notebook', path) ? text(S, 'notebook', path).toLowerCase().split(/[\s,;=@()[\]<>"'`„“‚‘]+/).flatMap(split).map((one) => one.replace(/\.$/, '')) : [];
  return words.includes(word) && new Set(words.filter((one) => /^\d+(\.\d+){3}$/.test(one))).size <= 12;
}
/** Co měl hráč v tomhle kroku na obrazovce z odpovědí serveru `from` na daný dotaz. */
const told = (S, from, name, type = 'A') => S.facts[seenKey(S, from, name, type)] ?? '';
const saw = (S, from, name, type, ...pieces) => pieces.every((piece) => told(S, from, name, type).includes(piece));
const got = (S, name) => S.facts[`getent:${S.course.step}:notebook:${name}`] ?? '';
const web = (S, name) => S.facts[`web:notebook:${name}`] ?? '';
const read = (S, name, path, ...pieces) => pieces.every((piece) => (S.facts[`read:${name}:${path}`] ?? '').includes(piece));
const checked = (S, domain, piece) => (S.facts[`check:${domain}`] ?? '').includes(piece);

/** Adresa stroje je IPv4 i IPv6 dohromady. */
const HOST = ['A', 'AAAA'];
/** Víc záznamů jako jeden. Když jich je víc, nerovná se žádné samotné adrese. */
const together = (rows) => (rows.length ? { ...rows[0], data: [...new Set(rows.map(({ data }) => data))].sort().join(' a ') } : null);
/** Všechny adresy jména, jak je dává `server`. Platí nejkratší TTL z celé cesty, i z přezdívek. */
function addressesFrom(S, server, name) {
  // K přezdívce do jiné zóny dá ns1 jen ji. Kdo se ptá, jde dál za jejím cílem.
  const follow = (type, from, been = []) => {
    const { status, answer } = peek(S, server, from, type) ?? { answer: [] };
    if (status !== 'NOERROR' || !answer.length || been.includes(from)) return [];
    if (answer.at(-1).type === type) return answer;
    const more = follow(type, targetOf(answer.at(-1)), [...been, from]);
    return more.length ? [...answer, ...more] : [];
  };
  const rows = HOST.flatMap((type) => follow(type, name));
  const found = together(rows.filter(({ type }) => HOST.includes(type)));
  return found && { ...found, ttl: Math.min(...rows.map(({ ttl }) => ttl)), rows };
}
/** Co teď o jméně říká ns1 a co resolver operátora. */
const served = (S, name) => addressesFrom(S, IP.ns1, name);
const resolved = (S, name) => addressesFrom(S, RESOLVER, name);
const loaded = (S, domain = KRYPTA) => (ns1(S).named.active ? ns1(S).named.zones[domain] ?? null : null);
const fileOf = (domain) => (domain === KRYPTA ? FILE : LIGA_FILE);
const draft = (S, path = FILE, domain = KRYPTA) => parseZone(text(S, 'ns1', path), domain, path, { strict: path.startsWith('/etc/') });
const find = (zone, name, types = HOST) => together(zone?.records.filter((one) => one.name === name && types.includes(one.type)) ?? []);
/** Zóna, kterou mají záložní servery. Změnu bez vyššího serialu neuvidí. */
const copy = (S, domain = KRYPTA) => ns1(S).named.copies[domain] ?? null;
const spread = (S, domain = KRYPTA) => sameZone(loaded(S, domain), copy(S, domain));
/** Platí to, co je v zónovém souboru, vydrží to restart a vědí to i záložní servery? */
const settled = (S, domain = KRYPTA) => spread(S, domain) && sameZone(loaded(S, domain), draft(S, fileOf(domain), domain).zone) && !missingFile(fileOf(domain))(S) && !unset(domain)(S);
/** Změna je načtená a serial se s ní zvedl. */
const live = (S, name, address, fits = () => true) => { const row = served(S, name); return row?.data === address && fits(row) && settled(S); };
/** Servery, které na jméno odpovídají špatně nebo ještě postaru. První je ns1, za ním resolvery obou operátorů. */
const behind = (S, right) => [IP.ns1, RESOLVER, MOBILE].filter((server) => !right(server));
const leads = (S, name, address) => (server) => addressesFrom(S, server, name)?.data === address;
/** Chyba, se kterou se zóna načte, ale `named-checkzone` na ni upozorní. */
const flaw = (log) => log.find((line) => /illegal|bad (owner )?name/.test(line)) ?? null;
/** Záznam, který v zóně `now` proti `before` chybí, změnil se nebo přibyl, nebo null. Jména `changes` se měnit smí, záznamy typu `more` smí přibýt. Bez `ttl` nevadí kratší TTL. */
function differs(before, now, changes, { more = null, ttl = true } = {}) {
  const content = ({ type, data }) => (type === 'SOA' ? data.split(' ').filter((_, at) => at !== 2).join(' ') : data); // v SOA se mění jen serial
  const same = (one, other) => one.name === other.name && one.type === other.type && content(one) === content(other);
  const stay = (one) => !changes.includes(one.name) && before.records.some(({ name }) => name === one.name);
  return before.records.find((one) => stay(one) && !now.records.some((other) => same(one, other) && (!ttl || other.ttl >= one.ttl)))
    ?? now.records.find((one) => stay(one) && one.type !== more && !before.records.some((other) => same(one, other))) ?? null;
}
const CHANGED = ({ name, type }) => `Záznam ${type} u \`${name}\` není v zóně tak jako na začátku úkolu: chybí, přibyl, nebo má jiný obsah či kratší TTL.${type === 'SOA' ? ' V SOA se mění jen serial.' : ''}`;
/** Zóna, jak byla na začátku úkolu. Když tam server zrovna nejel, platí ta, se kterou ho hráč pustil. */
const today = (S) => loaded(S.course.backup) ?? loaded(S);
/** Co hráč v zóně cestou pokazil, nebo null. `changes` jsou jména, která se v úkolu mění. Dokud se hráč na změnu teprve chystá (`soon`), kratší TTL celé zóny nevadí. */
function harm(S, changes, soon = false) {
  const now = loaded(S);
  const bad = now && differs(today(S), now, changes, { ttl: !soon });
  if (bad) return `${CHANGED(bad)} Nejpozději s poslední změnou zóny to vrať, zvedni serial a načti ji, nebo začni úkol znovu.`;
  const warning = now && flaw(draft(S).log);
  return warning ? `Zóna se načetla, ale \`named-checkzone\` v ní vidí chybu: \`${warning}\`. Oprav ji, zvedni serial a načti zónu znovu.` : null;
}
/** Proč resolver u jména ještě nedává to, co ns1. */
function remembers(S, server, name) {
  const [fresh, held] = [IP.ns1, server].map((from) => HOST.flatMap((type) => peek(S, from, name, type).answer));
  const old = held.find((one) => !fresh.some((other) => other.name === one.name && other.data === one.data));
  const who = server === RESOLVER ? 'resolver tvého operátora' : `resolver mobilního operátora ${MOBILE}`;
  if (old) return `ns1 už pro \`${name}\` dává správnou odpověď, ale ${who} si tu předchozí nechá ještě ${minutes(old.ttl)}.`;
  const { status, authority } = peek(S, server, name);
  return `ns1 už \`${name}\` zná, ale ${who} si ještě ${minutes(authority[0]?.ttl ?? 0)} pamatuje, že ${status === 'NXDOMAIN' ? 'neexistuje' : 'nemá adresu'}.`;
}
/** Nejkratší TTL, které hráč v odpovědích resolveru viděl. */
const lowest = (S, name) => Math.min(...[...told(S, RESOLVER, name).matchAll(/\t(\d+)\tIN\tA\t/g)].map((one) => Number(one[1])));
const minutes = (seconds) => { const n = Math.ceil(seconds / 60); return `${n} ${n === 1 ? 'minutu' : n < 5 ? 'minuty' : 'minut'}`; };

// ---------------------------------------------------------------- rady

const broken = (S) => !['ns1', 'vps-01', 'vps-02'].every((name) => text(S, 'notebook', `${HOME}/.ssh/config`).includes(`Host ${name}`)) || !S.hosts.notebook.fs[`${HOME}/.ssh/id_ed25519`];
/** Tlačítko, které svět opravdu spraví. */
const wayBack = (S, wrong) => (S.course.backup && !wrong(S.course.backup) ? 'Vrať se tlačítkem „Začít úkol znovu“.' : 'Vrať se tlačítkem „Od začátku“.');
/** Není zóna v nastavení serveru se svým obvyklým souborem? */
const unset = (domain) => (S) => configured(S, ns1(S))?.[domain] !== fileOf(domain);
const missingFile = (path) => (S) => ns1(S).fs[path]?.t !== 'f' || !vfs.readable(ns1(S).fs, path, 'bind');

/** Na co příkaz neměl právo nebo čemu nerozuměl. Tohle hráč potřebuje vědět dřív, než co je v zóně. První shoda platí. */
const TOOLS = [
  [/simulátor: (\S+ je adresa.+|v kurzu jsou jen jména.+)/, (match) => `${match[1][0].toUpperCase()}${match[1].slice(1)}. Drž se jmen z kroku.`],
  [/rndc: error: open:/, 'BIND smí ovládat jen root. Dej před `rndc` slovo `sudo`.'],
  [/rndc: 'reload' failed: not found/, 'Takovou doménu ns1 nemá. Zkontroluj, jestli v ní není překlep.'],
  [/couldn't get address for '(.+?)'/, (match) => `Server \`${match[1]}\` nejde najít. Zkontroluj jméno za zavináčem.`],
  [/#53: connection refused/, 'Stroj na téhle adrese běží, ale DNS na něm neposlouchá. Zkontroluj, koho se ptáš za zavináčem.'],
  [/no servers could be reached/, 'Na téhle adrese nikdo neodpovídá. Zkontroluj, co máš za zavináčem.'],
  [/Invalid option: (\S+)/, (match) => `Volbu \`${match[1]}\` \`dig\` nezná, nejspíš překlep.`],
  [/is not a legal name/, 'Tohle není platné jméno, nejspíš jsou v něm dvě tečky za sebou.'],
  [/loading from master file (\S+) failed: file not found/, (match) => `Soubor \`${match[1]}\` neexistuje. Zkontroluj cestu.`],
  [/^(?:cat|grep|head|tail|less|sort|wc): \/etc\/hosts: Permission denied/m, 'Soubor /etc/hosts teď smí číst jen root, takže z něj nic nemají ani ostatní programy. Vrať mu práva: `sudo chmod 644 /etc/hosts`.'],
  [/^(?:cat|grep|head|tail|less|sort|wc): (\/etc\/\S+): Permission denied/m, (match) => `Soubor ${match[1]} smí číst jen root. Ke čtení přes roota je \`sudo\` před příkazem.`],
  [/\/etc\/\S+: Permission denied/, 'Soubory v /etc smí měnit jen root. Pozor na `sudo echo … >> soubor`: zápis dělá tvůj shell ještě bez práv roota. Proto se používá `| sudo tee -a`.'],
];
/** Co říkají odpovědi a zóna samotná. */
const REPLIES = [
  [/rndc: 'reload' failed: /, 'Zóna se nenačetla, je v ní chyba. Na kterém řádku, řekne `named-checkzone`.'],
  [/CNAME and other data/, 'U jednoho jména je přezdívka i jiný záznam. Vedle CNAME nesmí být nic, jedno z toho smaž.'],
  [/unknown RR type '(.+?)'/, (match) => `\`${match[1]}\` není typ záznamu. Nejspíš je na řádku překlep nebo něco chybí.`],
  [/near '(.+?)': bad dotted quad/, (match) => `\`${match[1]}\` není adresa IPv4. Ta má čtyři čísla od 0 do 255 oddělená tečkou.`],
  [/not loaded due to errors/, 'V zóně je chyba. Číslo za jménem souboru je řádek a za slovem `near` to, co se nelíbilo.'],
  [/curl: \(6\) Could not resolve host: (\S+)/, (match) => `Jméno \`${match[1]}\` se nepodařilo přeložit na adresu. Proč, ukáže \`dig ${match[1]}\`.`],
  [/status: NXDOMAIN/, 'Takové jméno v DNS není, nebo je to přezdívka a není až to, na co ukazuje. Hledej překlep.'],
  [/status: REFUSED/, 'Tenhle server za tu doménu neodpovídá. Zkontroluj, koho se ptáš a na co.'],
];

function advice(S, step, output) {
  if (here(S) === 'notebook' && broken(S) && (step.on !== 'notebook' || /Could not resolve hostname|Permission denied \(publickey|Bad (owner|configuration)/.test(output))) return `Klíč nebo zkratky v \`~/.ssh\` na notebooku nejsou jako na začátku a bez nich se na servery nedostaneš. ${wayBack(S, broken)}`;
  if (!ns1(S).named.active) {
    const trouble = startTrouble(S, ns1(S));
    return `Služba \`named\` na ns1 neběží, takže za ${KRYPTA} nikdo neodpovídá. ${trouble ? `A takhle ji nespustíš, ${trouble.replace(/^simulátor: |\. Nic se nezměnilo\n$/g, '')}. ${wayBack(S, (from) => Boolean(startTrouble(from, ns1(from))))}` : 'Spustíš ji na ns1: `sudo systemctl start named`.'}`;
  }
  if (!/^nameserver 127\.0\.0\.53$/m.test(text(S, 'notebook', '/etc/resolv.conf'))) return `Notebook se kvůli změně v \`/etc/resolv.conf\` ptá jiného serveru, než se kterým lekce počítá. ${wayBack(S, (from) => !text(from, 'notebook', '/etc/resolv.conf').includes('127.0.0.53'))}`;
  // Bez zóny nejde najít ani ns1 podle jména. Překlep v dotazu za to nemůže.
  const lost = !loaded(S) && /couldn't get address for '\S*krypta\.example|'reload' failed: not found/.test(output);
  if (!lost && TOOLS.some(([pattern]) => pattern.test(output))) return explain(output, TOOLS);
  return loaded(S) ? null : `Server ns1 teď o ${KRYPTA} nic neví. ${zoneTrouble(S)}`;
}
/** Nejbližší vyšší serial. Po nejvyšším čísle se začíná znovu od jedničky. */
const next = (serial) => (serial % 4294967295) + 1;
/** Co brání tomu, aby platilo, co má hráč v zónovém souboru. Null, když je načtený a v pořádku. */
function zoneTrouble(S, domain = KRYPTA) {
  const path = fileOf(domain);
  if (unset(domain)(S)) return `V \`/etc/bind/named.conf.local\` na ns1 není blok zóny ${domain} se souborem \`${path}\`, kterému by server rozuměl, nebo je tam navíc zóna, kterou kurz neumí. ${wayBack(S, unset(domain))}`;
  if (missingFile(path)(S)) return `Zónový soubor \`${path}\` na ns1 není, nebo ho BIND nesmí číst. ${wayBack(S, missingFile(path))}`;
  const { zone, error, fault, unable } = draft(S, path, domain);
  if (unable) return `Simulátor v zónovém souboru neumí ${unable}, kurz to nepotřebuje. Smaž ten řádek.`;
  if (error) return `V \`${path}\` je chyba a server ho v téhle podobě nenačte: \`${fault}\`. Číslo za jménem souboru je řádek.`;
  const now = loaded(S, domain);
  const theirs = copy(S, domain);
  if (now?.text === text(S, 'ns1', path) || sameZone(now, zone)) return spread(S, domain) ? null : `Zóna ${domain} je načtená, ale serial ${now.serial === theirs.serial ? 'zůstal stejný' : now.serial < theirs.serial ? `${now.serial} je nižší než ${theirs.serial}, který už měla` : `${now.serial} je o tolik vyšší než ${theirs.serial}, že to platí za návrat ke starší verzi`}. Tvému serveru to nevadí, záložní servery by si ale změny nevšimly. Napiš do \`${path}\` serial ${next(theirs.serial)} a načti zónu znovu.`;
  if (now && !newer(zone.serial, theirs.serial) && !sameZone(zone, theirs)) return `Serial v \`${path}\` je ${zone.serial}, ale server už měl ${theirs.serial}. Podívej se, jestli v souboru máš všechny změny, a napiš ${next(theirs.serial)}, jinak si jich nevšimnou záložní servery.`;
  return `Soubor je v pořádku, ale server ho ještě nenačetl: \`sudo rndc reload${ns1(S).named.files[domain] === path ? ` ${domain}` : ''}\`.`;
}
/** Záznam, u kterého chybí tečka na konci: BIND za něj připsal doménu ještě jednou. */
const undotted = (zone, domain = KRYPTA) => zone?.records.find((one) => ['CNAME', 'MX'].includes(one.type) && one.data.endsWith(`.example.${domain}.`)) ?? null;
const DOT = ({ name, data }) => `U \`${name}\` chybí tečka na konci jména, takže BIND doménu připsal ještě jednou a vzniklo \`${data.split(' ').at(-1)}\` Napiš jen první slovo, nebo celé jméno s tečkou.`;
const edit = (S, domain = KRYPTA) => { const dot = undotted(draft(S, fileOf(domain), domain).zone, domain); return dot ? DOT(dot) : zoneTrouble(S, domain); };
/** Hráč se zeptal bez zavináče, takže mu odpověděl někdo jiný, než krok chce. */
const wrongServer = (S, from, name, type) => (!told(S, from, name, type) && [RESOLVER, 'hosts', MOBILE, IP.ns1, PARENT].some((one) => told(S, one, name, type)) ? `Odpověděl ti jiný server, než chce tenhle krok. Koho se \`dig\` ptá, určuje část za zavináčem.` : null);
/** Úkol počítá se zónou z kroků. Když ji má hráč jinou, vrátí se do té podoby. */
function asInSteps(S, wanted, mark) {
  const same = loaded(S)?.text === wanted && text(S, 'ns1', FILE) === wanted && spread(S);
  if (!same) publish(S, ns1(S), { [KRYPTA]: wanted });
  mark?.();
  return same ? null : `Kurz vrátil zónu ${KRYPTA} na ns1 do podoby z kroků, úkol s ní počítá.`;
}

const LOGIN = {
  id: 'na-server', title: 'Přihlas se na ns1', on: 'notebook', command: 'ssh ns1', parts: [['ns1', 'zkratka z ~/.ssh/config, vede na 203.0.113.53']],
  check: (S) => here(S) === 'ns1', shows: [(S) => here(S) === 'ns1'], done: 'jsi přihlášený na ns1',
  link: ['BIND 9: hlavní autoritativní server', bind('chapter3', 'primary-authoritative-name-server')],
};

// ---------------------------------------------------------------- lekce 1

const TEST = `test.${KRYPTA}`;
const POST = `${HOME}/posta.txt`;
const l1 = {
  id: 'jmeno-a-adresa', title: 'Jméno a adresa', about: 'Co je v odpovědi DNS, dig a +short, soubor /etc/hosts a getent.',
  setup: `Hráči chodí na \`${PLAY}\` a hra běží na serveru vps-01. Kolega připravil nový server vps-02 s adresou ${IP['vps-02']}. Celá lekce se odehraje na tvém notebooku.`,
  world: (seed) => world(seed),
  steps: [
    {
      id: 'prvni-dotaz', title: 'Zeptej se na adresu', on: 'notebook',
      why: 'Počítače se hledají podle adres, lidi si pamatují jména. Jedno na druhé překládá DNS (Domain Name System). Program `dig` mu pošle jediný dotaz a ukáže celou odpověď, i to, co ostatní programy zahodí.',
      command: `dig ${PLAY}`, parts: [['dig', 'pošle dotaz do DNS a vypíše odpověď'], [PLAY, 'jméno, na které se ptáš; typ psát nemusíš, výchozí je A']],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', 'status: NOERROR', IP['vps-01']), shows: ['QUESTION SECTION', 'ANSWER SECTION', IP['vps-01'], ';; SERVER:'], done: `máš na obrazovce celou odpověď na ${PLAY}`,
      result: `\`status: NOERROR\` znamená, že dotaz prošel. \`QUESTION SECTION\` opakuje, na co ses ptal. V \`ANSWER SECTION\` je odpověď: jméno, 3600 vteřin platnosti, třída \`IN\` jako internet, typ \`A\` jako adresa IPv4 a nakonec ${IP['vps-01']}. Řádek \`SERVER\` říká, kdo odpověděl.`,
      link: ['dig(1): dotazy do DNS', bind('manpages', 'dig-dns-lookup-utility')],
      advice: (S) => (told(S, RESOLVER, PLAY) ? 'Část výpisu sis schoval. Pusť `dig` jen se jménem, ať vidíš celou odpověď.' : null),
    },
    {
      id: 'jen-adresa', title: 'Nech si vypsat jen adresu', on: 'notebook',
      why: 'Na rychlou kontrolu nebo do skriptu celý výpis nepotřebuješ. S `+short` zbude jen to podstatné.',
      command: `dig +short ${PLAY}`, parts: [['+short', 'vypiš jen data z odpovědi; volby začínající plusem mění, co `dig` ukáže a jak se ptá']],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', IP['vps-01']), shows: [(S, output) => output.trim() === IP['vps-01']], done: 'vypsala se samotná adresa',
      result: 'Jediný řádek. Kdyby jméno neexistovalo, nevypíše se nic a chybu ti `+short` neřekne. Až bude něco divné, vrať se k celému výpisu.',
      link: ['dig(1): +short', bind('manpages', 'cmdoption-dig-arg-short')],
    },
    {
      id: 'program', title: 'Podívej se, jak jméno použije program', on: 'notebook',
      why: 'Prohlížeč, hra i `curl` dělají totéž co ty: nejdřív si jméno nechají přeložit na adresu a teprve na ni se připojí.',
      command: `curl http://${PLAY}`, parts: [['curl', 'stáhne stránku a vypíše ji'], [`http://${PLAY}`, 'jméno serveru, adresu si zjistí sám']],
      check: (S) => web(S, PLAY).includes('vps-01'), shows: ['Tady vps-01.'], done: 'ozval se vps-01',
      result: `Odpověděl vps-01, protože na jeho adresu \`${IP['vps-01']}\` jméno vede. O překladu ti \`curl\` nic neřekl. Když potom web nefunguje, nepoznáš z toho, jestli je chyba ve jméně, nebo na serveru. Proto se ptáš zvlášť přes \`dig\`.`,
      link: ['RFC 1034: k čemu DNS je', rfc(1034, '2.4')],
    },
    {
      id: 'soubor', title: 'Najdi, co má přednost před DNS', on: 'notebook',
      why: 'Než se program zeptá DNS, podívá se do souboru `/etc/hosts` na vlastním počítači. Pořadí určuje řádek `hosts:` v `/etc/nsswitch.conf`: `files` je tenhle soubor, až po něm přijdou na řadu dotazy do DNS.',
      command: 'cat /etc/hosts', parts: [['/etc/hosts', 'seznam adres a jmen, který platí jen na tomhle počítači']],
      check: (S) => read(S, 'notebook', '/etc/hosts', 'localhost'), shows: ['127.0.0.1 localhost'], done: 'víš, co v /etc/hosts je',
      result: 'Na řádku je adresa a za ní jména, která na ni vedou. Zatím tu je jen `localhost` a jméno notebooku.',
      link: ['nsswitch.conf(5): pořadí hledání', ubuntu('nsswitch.conf', 5, 'description')],
    },
    {
      id: 'zaznam', title: 'Pošli jméno jinam, jen u sebe', on: 'notebook',
      why: `Nový server vps-02 si chceš vyzkoušet pod skutečným jménem dřív, než na něj pustíš hráče. Zápis do \`/etc/hosts\` platí jen pro tvůj notebook, takže nikomu nic nerozbiješ.`,
      command: `echo '${IP['vps-02']} ${PLAY}' | sudo tee -a /etc/hosts`, parts: [[`${IP['vps-02']} ${PLAY}`, 'adresa vps-02 a jméno, které na ni má vést'], ['sudo tee -a', 'připíše řádek na konec souboru jako root; samotné >> by psal tvůj shell bez práv roota']],
      check: (S) => hostsRows(S.hosts.notebook, PLAY)[0]?.ip === IP['vps-02'], shows: [`${IP['vps-02']} ${PLAY}`], done: `/etc/hosts posílá ${PLAY} na vps-02`,
      result: '`tee` řádek zapsal a zároveň ti ho ukázal.',
      link: ['hosts(5): příklady', ubuntu('hosts', 5, 'examples')],
      advice(S) {
        const rows = hostsRows(S.hosts.notebook, PLAY);
        return rows.length && rows[0].ip !== IP['vps-02'] ? `První řádek pro \`${PLAY}\` v \`/etc/hosts\` vede na ${rows[0].ip} a platí právě první. Oprav ho: \`sudo nano /etc/hosts\`.` : null;
      },
    },
    {
      id: 'jako-program', title: 'Zeptej se jako program', on: 'notebook',
      why: '`getent hosts` hledá jméno stejnou cestou jako programy: nejdřív v souboru, potom v DNS. Ukáže ti proto, kam se opravdu připojí. Ověř to i přes `curl`.',
      command: `getent hosts ${PLAY}\ncurl http://${PLAY}`, parts: [['getent hosts', 'přeloží jméno tak, jak to na tomhle počítači dostanou programy']],
      check: (S) => got(S, PLAY).includes(IP['vps-02']) && web(S, PLAY).includes('vps-02'), shows: ['Tady vps-02.'], done: '`getent` ukázal novou adresu a `curl` se dovolal na vps-02',
      result: 'Obojí vede na vps-02. Nový server tak vidíš přesně tak, jak ho po stěhování uvidí hráči.',
      link: ['getent(1): čtení systémových databází', ubuntu('getent', 1, 'description')],
      advice: (S) => (got(S, PLAY).includes(IP['vps-02']) ? 'Adresa sedí. Ještě si stáhni stránku přes `curl`.' : web(S, PLAY).includes('vps-02') ? 'Stránka sedí. Ještě si nech jméno přeložit přes `getent hosts`.' : null),
    },
    {
      id: 'ostatni', title: 'Ověř, co vidí ostatní', on: 'notebook',
      why: `Zavináč říká, kterého serveru se \`dig\` zeptá. Na \`${RESOLVER}\` běží server tvého operátora, ten o tvém \`/etc/hosts\` nic neví. Bez zavináče by ses ptal programu na vlastním počítači a ten ten soubor čte taky.`,
      command: `dig +short @${RESOLVER} ${PLAY}`, parts: [[`@${RESOLVER}`, 'zeptej se přímo tohohle serveru']],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', IP['vps-01']), shows: [(S, output) => output.trim() === IP['vps-01']], done: 'server operátora dává pořád původní adresu',
      result: `Operátor pořád odpovídá ${IP['vps-01']}, takže hráči chodí na vps-01. Zkušební řádek v \`/etc/hosts\` po sobě vždycky ukliď. Zapomenutý záznam se hledá strašně blbě, protože všem ostatním jméno funguje.`,
      link: ['dig(1): @server', bind('manpages', 'cmdoption-dig-arg-server')],
      advice: (S) => wrongServer(S, RESOLVER, PLAY, 'A'),
    },
    {
      id: 'sam', title: 'Teď sám: úklid po zkoušce', on: 'notebook',
      why: `Zkouška nového serveru skončila. Notebook má jít s \`${PLAY}\` zase tam, kam všichni ostatní. Kolega chce ještě chvíli zkoušet pod jménem \`${TEST}\`, které v DNS není. A pošťák potřebuje vědět, na jaké adrese je \`mail.${KRYPTA}\`.`,
      goals: [
        { text: `Na notebooku vede ${PLAY} zase tam, kam ho posílá DNS.`, check: (S) => !hostsRows(S.hosts.notebook, PLAY).length && onNotebook(S, PLAY) === resolved(S, PLAY)?.data },
        { text: `Jméno ${TEST} vede na notebooku na vps-02.`, check: (S) => onNotebook(S, TEST) === IP['vps-02'] },
        { text: `V souboru ~/posta.txt je adresa, na kterou vede mail.${KRYPTA}, a žádná z herních serverů.`, check: (S) => noted(S, POST, served(S, `mail.${KRYPTA}`)?.data) && ![IP['vps-01'], IP['vps-02']].some((one) => noted(S, POST, one)) },
      ],
      help: [['sudo nano /etc/hosts', `Zkušební řádek uprav na jméno ${TEST}. V souboru má být:\n127.0.0.1 localhost\n127.0.1.1 notebook\n${IP['vps-02']} ${TEST}\n`], [`dig +short mail.${KRYPTA} > ~/posta.txt`, 'Samotnou adresu rovnou zapiš do souboru.'], [`getent hosts ${PLAY} ${TEST}`, 'Kontrola: první jméno z DNS, druhé ze souboru.']],
      result: 'Teď rozlišíš, co ví DNS a co jen tvůj počítač. Co dostanou programy, ukáže `getent`. Co říká samotné DNS, ukáže `dig` se zavináčem. Bez něj se ptá tvého počítače a ten čte i `/etc/hosts`.',
      link: ['nsswitch.conf(5): pořadí hledání', ubuntu('nsswitch.conf', 5, 'description')],
      advice: (S) => (onNotebook(S, TEST) === IP['vps-02'] && hostsRows(S.hosts.notebook, PLAY).length ? `V \`/etc/hosts\` je pořád řádek se jménem \`${PLAY}\` a ten má přednost před DNS.` : null),
    },
  ],
  summary: ['`dig` ukáže celou odpověď, `+short` jen data. Se zavináčem se ptá přímo serveru, který napíšeš.', 'Programy se dívají nejdřív do `/etc/hosts`, potom do DNS. Stejně hledá `getent hosts`.', 'Zápis v `/etc/hosts` platí jen na jednom počítači. Po zkoušce ho smaž.'],
};
/** Kam jméno vede na notebooku. Ptá se kopie, aby resolver o dotazu kurzu nevěděl. */
const onNotebook = (S, name) => addressesOf({ S: { ...S, dns: structuredClone(S.dns) }, H: S.hosts.notebook }, name).filter((one, at, all) => all.indexOf(one) === at).join(' a ');

// ---------------------------------------------------------------- lekce 2

const ARENA = 'arena.example';
const ARENA_NS = '192.0.2.77';
const ARENA_WEB = '192.0.2.80';
const ARENA_FILE = `${HOME}/arena.txt`;
const l2 = {
  id: 'kdo-odpovida', title: 'Kdo odpovídá', about: 'Resolver, autoritativní server, příznak aa a delegace.',
  setup: `Kolega tvrdí, že v DNS změnil adresu a tobě se pořád ukazuje stará. Než se začnete hádat, zjisti, kdo ti vlastně odpovídá. Doménu \`${KRYPTA}\` máš na vlastním serveru ns1.`,
  world(seed) {
    const S = world(seed, { foreign: { [ARENA]: { ns: `dns.${ARENA}`, ip: ARENA_NS, text: `$TTL 3600\n@ IN SOA dns admin 2027010814 3600 900 604800 300\n@ IN NS dns\ndns IN A ${ARENA_NS}\nwww IN A ${ARENA_WEB}\n` } } });
    S.dns.cache[RESOLVER][`www.${ARENA} A`] = { until: S.clock + 6900, rows: [{ name: `www.${ARENA}`, ttl: 7200, type: 'A', data: '192.0.2.79' }] };
    return S;
  },
  steps: [
    {
      id: 'komu', title: 'Zjisti, koho se notebook ptá', on: 'notebook',
      why: 'Adresu serveru, kterému počítač posílá dotazy do DNS, najdeš v `/etc/resolv.conf` za slovem `nameserver`.',
      command: 'cat /etc/resolv.conf', parts: [['/etc/resolv.conf', 'nastavení, koho se programy ptají na jména']],
      check: (S) => read(S, 'notebook', '/etc/resolv.conf', 'nameserver 127.0.0.53'), shows: ['nameserver 127.0.0.53'], done: 'víš, že se notebook ptá na 127.0.0.53',
      result: '`127.0.0.53` je tvůj vlastní počítač. Na Ubuntu tam poslouchá služba `systemd-resolved`. Podívá se do `/etc/hosts` a do svojí paměti, a co tam nenajde, na to se zeptá dál. Koho, to z tohohle souboru nepoznáš.',
      link: ['systemd-resolved(8): /etc/resolv.conf', ubuntu('systemd-resolved.service', 8, 'etc-resolv-conf')],
    },
    {
      id: 'resolver', title: 'Najdi skutečný resolver', on: 'notebook',
      why: 'Komu `systemd-resolved` dotazy předává, řekne příkaz `resolvectl`. Adresu mu přidělí síť, ke které se připojíš.',
      command: 'resolvectl dns', parts: [['resolvectl', 'ovládá systemd-resolved'], ['dns', 'vypíše servery pro každé síťové rozhraní']],
      check: (S) => (S.facts['resolvectl:notebook'] ?? '').includes(RESOLVER), shows: [RESOLVER], done: 'znáš adresu resolveru svého operátora',
      result: `\`${RESOLVER}\` je resolver tvého operátora. Dostane jméno, obejde za tebe servery, které o něm něco vědí, a výsledek si na chvíli zapamatuje. Vlastní data o \`${KRYPTA}\` nemá.`,
      link: ['resolvectl(1): příkazy', ubuntu('resolvectl', 1, 'commands')],
    },
    {
      id: 'spravce', title: 'Zjisti, kdo o doméně rozhoduje', on: 'notebook',
      why: 'Pravdu o doméně drží autoritativní server. Má u sebe její zónu, tedy seznam všech záznamů. Který server to je, říká záznam typu NS (name server).',
      command: `dig NS ${KRYPTA}`, parts: [['NS', 'ptej se na záznamy typu NS, ne na adresu'], [KRYPTA, 'doména bez www a bez play']],
      check: (S) => saw(S, RESOLVER, KRYPTA, 'NS', `ns1.${KRYPTA}.`), shows: ['ANSWER SECTION', 'ADDITIONAL SECTION', `ns1.${KRYPTA}.`], done: `víš, že za ${KRYPTA} odpovídá ns1`,
      result: `Za doménu odpovídá \`ns1.${KRYPTA}\`. V \`ADDITIONAL SECTION\` ti resolver rovnou přibalil i jeho adresu ${IP.ns1}, ať se nemusíš ptát dvakrát.`,
      link: ['RFC 9499: servery a klienti DNS', rfc(9499, '6')],
    },
    {
      id: 'primo', title: 'Zeptej se přímo jeho', on: 'notebook',
      why: 'Přes zavináč se dostaneš k serveru, který má data z první ruky. Ve výpisu sleduj řádek `flags`.',
      command: `dig @ns1.${KRYPTA} ${PLAY}`, parts: [[`@ns1.${KRYPTA}`, 'ptej se autoritativního serveru, resolver vynech']],
      check: (S) => saw(S, IP.ns1, PLAY, 'A', 'flags: qr aa rd', IP['vps-01']), shows: ['flags: qr aa rd;', 'recursion requested but not available'], done: 'ns1 ti odpověděl a ve výpisu je příznak `aa`',
      result: '`aa` znamená authoritative answer: odpovídá ten, kdo o doméně rozhoduje. Varování `recursion requested but not available` není chyba. Jen říká, že jména z cizích domén za tebe tenhle server hledat nebude.',
      link: ['RFC 1035: příznaky v hlavičce', rfc(1035, '4.1.1')],
      advice: (S) => wrongServer(S, IP.ns1, PLAY, 'A') ?? (told(S, IP.ns1, PLAY) ? 'Příznaky jsou v hlavičce výpisu. Pusť `dig` bez voleb s plusem.' : null),
    },
    {
      id: 'z-druhe-ruky', title: 'Porovnej to s resolverem', on: 'notebook',
      why: 'Teď stejný dotaz obyčejnou cestou, bez zavináče. Zase se dívej na `flags`.',
      command: `dig ${PLAY}`, parts: [[`dig ${PLAY}`, 'bez zavináče odpovídá resolver']],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', 'flags: qr rd ra', IP['vps-01']), shows: ['flags: qr rd ra;'], done: 'máš i odpověď od resolveru a vidíš rozdíl v příznacích',
      result: '`aa` zmizelo. Odpověď je z druhé ruky a resolver ji klidně mohl vytáhnout z paměti. `ra` (recursion available) naopak říká, že tenhle server jména hledat umí. Když se obě odpovědi liší, platí ta s `aa`. Tady se shodují, takže resolver nic starého nedrží: kolega adresu na ns1 nezměnil.',
      link: ['BIND 9: rekurzivní dotaz', bind('chapter1', 'recursive-query')],
      advice: (S) => (told(S, RESOLVER, PLAY) ? 'Příznaky jsou v hlavičce výpisu. Pusť `dig` bez voleb s plusem.' : null),
    },
    {
      id: 'delegace', title: 'Zeptej se o patro výš', on: 'notebook',
      why: `Jak resolver zjistí, že má jít zrovna za ns1? Jména se čtou odzadu: \`${KRYPTA}\` patří pod \`example\`. Server o patro výš ví, komu doménu předal, a tomu předání se říká delegace. O \`example\` se tady stará \`a.nic.example\`.`,
      command: `dig @a.nic.example NS ${KRYPTA}`, parts: [['@a.nic.example', 'server, který spravuje example']],
      check: (S) => saw(S, PARENT, KRYPTA, 'NS', 'ANSWER: 0', `ns1.${KRYPTA}.`), shows: ['ANSWER: 0', 'AUTHORITY SECTION', 'ADDITIONAL SECTION'], done: 'server o patro výš tě poslal za ns1',
      result: `\`ANSWER: 0\` a chybějící \`aa\`: odpověď nemá, ale v \`AUTHORITY SECTION\` tě posílá za \`ns1.${KRYPTA}\`. V \`ADDITIONAL SECTION\` je i jeho adresa, takzvaný glue záznam. Bez ní by ses točil v kruhu, protože ns1 leží uvnitř domény, kterou hledáš. Resolver takhle sejde od kořene DNS až k odpovědi.`,
      link: ['RFC 9499: delegace a glue záznamy', rfc(9499, '7')],
      advice: (S) => wrongServer(S, PARENT, KRYPTA, 'NS'),
    },
    {
      id: 'cizi', title: 'Zkus na ns1 cizí jméno', on: 'notebook',
      why: `Kamarádka má vlastní doménu \`${ARENA}\` na vlastním serveru. Zeptej se na ni svého ns1 a uvidíš, čím se autoritativní server liší od resolveru.`,
      command: `dig @ns1.${KRYPTA} www.${ARENA}`, parts: [[`www.${ARENA}`, 'jméno z domény, kterou ns1 nemá']],
      check: (S) => saw(S, IP.ns1, `www.${ARENA}`, 'A', 'status: REFUSED'), shows: ['status: REFUSED'], done: 'ns1 dotaz na cizí doménu odmítl',
      result: '`REFUSED`: tenhle server odpovídá jen za svoje domény. Kdybys ho nastavil jako resolver, nenašel bys nic než vlastní záznamy.',
      link: ['RFC 9499: návratové kódy', rfc(9499, '3')],
      advice: (S) => wrongServer(S, IP.ns1, `www.${ARENA}`, 'A') ?? (told(S, IP.ns1, `www.${ARENA}`) ? null : /^dig\b.*\+short/.test(S.history.at(-1) ?? '') ? 'S `+short` se odmítnutí neukáže. Pusť `dig` bez něj.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: komu věřit', on: 'notebook',
      why: `Kamarádka před chvílí přestěhovala \`www.${ARENA}\` na nový server a tobě se pořád otevírá starý. Zjisti, který server o \`${ARENA}\` rozhoduje a jakou adresu dává on. Obojí si zapiš do \`~/arena.txt\`.`,
      goals: [
        { text: `V souboru ~/arena.txt je jméno serveru, který je pro ${ARENA} autoritativní.`, check: (S) => noted(S, ARENA_FILE, `dns.${ARENA}`) },
        { text: `Je v něm adresa www.${ARENA}, která platí, a ta stará ne.`, check: (S) => noted(S, ARENA_FILE, ARENA_WEB) && !noted(S, ARENA_FILE, '192.0.2.79') },
      ],
      help: [[`dig +short NS ${ARENA} > ~/arena.txt`, 'Kdo o doméně rozhoduje, rovnou do souboru.'], ['cat ~/arena.txt', 'Přečti si, kdo to je.'], [`dig @dns.${ARENA} www.${ARENA}`, 'Zeptej se přímo jeho, v příznacích je `aa`.'], [`dig +short @dns.${ARENA} www.${ARENA} >> ~/arena.txt`, 'Tutéž odpověď připiš do souboru.']],
      result: 'Kamarádka měla pravdu a resolver taky nelhal, jen si pamatoval starší odpověď. Proč si ji nechal a jak dlouho, je v lekci o TTL.',
      link: ['RFC 1034: autoritativní data a cache', rfc(1034, '4.3.1')],
      advice: (S) => (noted(S, ARENA_FILE, '192.0.2.79') ? 'V souboru je stará adresa, kterou si pamatoval resolver. Platí ta, kterou dává autoritativní server.' : null),
    },
  ],
  summary: ['Resolver jména hledá a pamatuje si, co našel. Autoritativní server má data svojí domény a jiné nehledá.', 'Příznak `aa` znamená odpověď z první ruky. Dostaneš ji přes `dig @server`.', 'Kdo je autoritativní, řekne `dig NS doména`. Server o patro výš doménu předává, tomu se říká delegace.'],
};

// ---------------------------------------------------------------- lekce 3

const NEW = '/home/deploy/nova.zone';
const SPARE = '203.0.113.26';
const V6 = '2001:db8::11';
const TYPED = { play: ['A', IP['vps-01']], 'play ': ['AAAA', V6] };
const KRYPTA_3 = (revision, more = {}, top) => zoneText(revision, { ...TYPED, www: ['CNAME', 'play'], mail: ROWS.mail, ...more }, { rows: { ns1: ROWS.ns1 }, ...(top ? { top } : {}) });
const NEW_TEXT = KRYPTA_3(2, { chat: ['CNAME', 'play'], zaloha: ['A', SPARE] }, [['@', 'A', IP['vps-01']], ['@', 'MX', '10 mail'], ['@', 'MX', '20 zaloha'], ['@', 'TXT', '"v=spf1 mx -all"']]);
const planned = (S) => (readable(S, 'ns1', NEW) ? draft(S, NEW) : { zone: null, log: [], error: 'permission denied' });
/** Pořadí, ve kterém pošta domény zkouší server `name`, bez jména nejbližší z ostatních. Nekonečno, když ho nezkouší vůbec. */
function level(zone, name) {
  const wanted = (one) => (name ? targetOf(one) === `${name}.${KRYPTA}` : !['mail', 'zaloha'].some((other) => targetOf(one) === `${other}.${KRYPTA}`));
  return Math.min(...(zone?.records ?? []).filter((one) => one.type === 'MX' && one.name === KRYPTA && wanted(one)).map(({ data }) => Number(data.split(' ')[0])));
}
/** Vede ns1 zónu, její soubor i záložní servery pořád tak jako na začátku úkolu a nic jiného mezitím nerozdával? */
function untouched(S) {
  const from = S.course.backup;
  const [was, is] = [from, S].map((world) => ns1(world).named.past.zones.filter(({ type }) => type !== 'via').map((one) => JSON.stringify(one)));
  const known = ({ name, type, data }) => today(S).records.some((one) => one.name === name && (!data || (one.type === type && one.data === data)));
  const safe = [unset(KRYPTA), missingFile(FILE)].every((wrong) => !wrong(S) || wrong(from));
  return safe && sameZone(loaded(S), today(S)) && sameZone(copy(S), copy(from)) && is.filter((one) => !was.includes(one)).every((one) => known(JSON.parse(one)))
    && (text(S, 'ns1', FILE) === text(from, 'ns1', FILE) || sameZone(draft(S).zone, draft(from).zone));
}
const kept = (S) => { const { zone, log } = planned(S); return Boolean(zone) && untouched(S) && !flaw(log) && !differs(today(S), zone, [], { more: 'MX' }); };
const l3 = {
  id: 'druhy-zaznamu', title: 'Druhy záznamů', about: 'A, AAAA, CNAME, MX a TXT, zónový soubor a proč holá doména nesmí být přezdívka.',
  setup: `U jednoho jména může být v DNS víc věcí než adresa. Projdeš si, co všechno má \`${KRYPTA}\`, a pak se podíváš přímo do souboru na ns1, kde to je napsané.`,
  world: (seed) => world(seed, { zones: { [KRYPTA]: KRYPTA_3(1) } }),
  steps: [
    {
      id: 'aaaa', title: 'Zeptej se na adresu IPv6', on: 'notebook',
      why: 'Záznam A drží adresu IPv4. Pro delší adresy IPv6 je vlastní typ AAAA. Jméno může mít oba a program si vybere, kterou cestou půjde.',
      command: `dig AAAA ${PLAY}`, parts: [['AAAA', 'typ záznamu s adresou IPv6']],
      check: (S) => saw(S, RESOLVER, PLAY, 'AAAA', V6), shows: ['AAAA', V6], done: 'máš na obrazovce adresu IPv6',
      result: `\`${V6}\` je tentýž server jako ${IP['vps-01']}, jen po IPv6. Při stěhování na to mysli: kdo změní jen A, nechá část lidí chodit na starý server.`,
      link: ['RFC 3596: záznam AAAA', rfc(3596, '2.1')],
    },
    {
      id: 'cname', title: 'Najdi přezdívku', on: 'notebook',
      why: 'CNAME říká „tohle je jen jiné jméno pro támhleto“. Vlastní adresu nemá. Zeptej se obyčejně na adresu `www` a sleduj, kolik řádků přijde.',
      command: `dig www.${KRYPTA}`, parts: [[`www.${KRYPTA}`, 'jméno, které je ve skutečnosti přezdívka']],
      check: (S) => saw(S, RESOLVER, `www.${KRYPTA}`, 'A', `CNAME\t${PLAY}.`, IP['vps-01']), shows: ['ANSWER: 2', 'CNAME'], done: 'vidíš přezdívku i adresu, ke které vede',
      result: `Dva řádky: \`www\` je přezdívka pro \`${PLAY}\` a ten má adresu. Resolver došel až na konec za tebe. Když změníš adresu u \`play\`, \`www\` půjde automaticky s ním.`,
      link: ['RFC 1034: přezdívky a CNAME', rfc(1034, '3.6.2')],
      advice: (S) => (told(S, RESOLVER, `www.${KRYPTA}`) ? 'Vidíš jen část odpovědi. Pusť `dig` bez voleb s plusem.' : null),
    },
    {
      id: 'mx', title: 'Kam chodí pošta', on: 'notebook',
      why: `Pošta pro \`někdo@${KRYPTA}\` nejde na adresu domény, ale tam, kam ukazuje záznam MX (mail exchange).`,
      command: `dig MX ${KRYPTA}`, parts: [['MX', 'servery, které pro doménu přijímají poštu']],
      check: (S) => saw(S, RESOLVER, KRYPTA, 'MX', `10 mail.${KRYPTA}.`), shows: [`10 mail.${KRYPTA}.`], done: 'víš, který server bere poštu',
      result: 'Číslo 10 je pořadí: když je serverů víc, zkouší se nejdřív ten s nejnižším. Za ním je jméno. Adresa tam být nesmí a přezdívka taky ne.',
      link: ['RFC 5321: jak se hledá server pro poštu', rfc(5321, '5.1')],
    },
    {
      id: 'txt', title: 'Přečti si textový záznam', on: 'notebook',
      why: 'TXT je libovolný text. Dávají se do něj důkazy, že ti doména patří, a pravidla pro poštu.',
      command: `dig +short TXT ${KRYPTA}`, parts: [['TXT', 'textové záznamy u jména']],
      check: (S) => saw(S, RESOLVER, KRYPTA, 'TXT', 'v=spf1'), shows: ['"v=spf1 mx -all"'], done: 'máš na obrazovce text u domény',
      result: 'Tohle je SPF: seznam toho, kdo smí jménem domény posílat poštu. `mx` jsou servery ze záznamu MX, `-all` znamená, že nikdo jiný.',
      link: ['RFC 7208: co znamená mx a all', rfc(7208, '5')],
    },
    { ...LOGIN, why: 'Všechny tyhle záznamy leží v jediném souboru na autoritativním serveru. Jdi se na něj podívat.', result: 'Jsi na serveru, který za doménu odpovídá. Běží na něm program BIND, jeho služba se jmenuje `named`.' },
    {
      id: 'zona', title: 'Otevři zónový soubor', on: 'ns1',
      why: 'Zóna je obyčejný text, na každém řádku jeden záznam. `@` znamená samotnou doménu. Za středníkem je poznámka.',
      command: `cat ${FILE}`, parts: [[FILE, `soubor se zónou ${KRYPTA}, cestu k němu má BIND v named.conf.local`]],
      check: (S) => read(S, 'ns1', FILE, '$TTL', 'SOA', 'CNAME'), shows: ['$TTL 3600', 'SOA', 'minimum'], done: 'máš před sebou celou zónu',
      result: '`$TTL` je platnost pro záznamy, které nemají vlastní. V závorce za `SOA` je pět čísel. První je serial, číslo verze: po každé změně ho zvedni, podle něj záložní servery poznají, že si mají zónu stáhnout znovu. A hlavně tečky: jméno bez tečky na konci se doplní o doménu, takže `play` je `play.krypta.example.`',
      link: ['BIND 9: zápis zónového souboru', bind('chapter3', 'zone-file')],
    },
    {
      id: 'hola-domena', title: 'Zkus přezdívku na holé doméně', on: 'ns1',
      why: `Láká to udělat přezdívku i z \`${KRYPTA}\` bez www. Zkus to na kopii v domovské složce, ať se nic nerozbije. \`named-checkzone\` soubor zkontroluje a nikam ho nenačte.`,
      command: `cp ${FILE} ~/pokus.zone\necho '@ IN CNAME play' >> ~/pokus.zone\nnamed-checkzone ${KRYPTA} ~/pokus.zone`, parts: [['>>', 'připíše řádek na konec kopie'], [`named-checkzone ${KRYPTA}`, 'zkontroluj soubor jako zónu téhle domény']],
      check: (S) => checked(S, KRYPTA, `${KRYPTA}: CNAME and other data`), shows: ['CNAME and other data', 'not loaded due to errors'], done: 'kontrola přezdívku na holé doméně odmítla',
      result: '`CNAME and other data`: vedle přezdívky nesmí být u stejného jména nic jiného. Holá doména ale vždycky má aspoň SOA a NS, takže přezdívkou být nemůže. Proto má vlastní záznam A a přezdívku má až `www`.',
      link: ['RFC 1034: proč CNAME musí být sám', rfc(1034, '3.6.2')],
      advice: (S, output) => (/^OK$/m.test(output) ? 'Tahle kopie prošla, takže v ní přezdívka na `@` není. Připiš na konec řádek `@ IN CNAME play`.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: zóna na zítřek', on: 'ns1',
      why: 'Zítra přibude chat a záložní pošta. Připrav na ns1 nový soubor `~/nova.zone`. Zatím nic nezveřejňuj, stačí, když projde kontrolou.',
      goals: [
        { text: `Soubor ~/nova.zone projde kontrolou a zůstalo v něm všechno, co je v zóně ${KRYPTA} dnes. Tu ns1 zatím vede beze změny.`, check: (S) => kept(S) },
        { text: `Je v něm vyšší serial než v dnešní zóně.`, check: (S) => newer(planned(S).zone?.serial, today(S)?.serial) },
        { text: `chat.${KRYPTA} je přezdívka pro ${PLAY}.`, check: (S) => find(planned(S).zone, `chat.${KRYPTA}`, ['CNAME'])?.data === `${PLAY}.` },
        { text: `Když nepojede mail, vezme poštu zaloha.${KRYPTA} na adrese ${SPARE}.`, check: (S) => { const { zone } = planned(S); return level(zone, 'zaloha') > level(zone, 'mail') && level(zone, 'zaloha') < level(zone) && find(zone, `zaloha.${KRYPTA}`)?.data === SPARE; } },
      ],
      help: [[`cp ${FILE} ~/nova.zone`, 'Začni kopií dnešní zóny.'], ['nano ~/nova.zone', `Přibyly tři řádky a serial je o jedničku vyšší. V souboru má být:\n${NEW_TEXT}`], [`named-checkzone ${KRYPTA} ~/nova.zone`, 'Musí skončit slovem OK.']],
      result: 'Zónu umíš přečíst i napsat. Zveřejníš ji až v další lekci. Tam taky uvidíš, proč se změna neukáže všem hned.',
      link: CHECK_LINK,
      advice(S) {
        if (!untouched(S)) return `Dnešní zónu ${KRYPTA} jsi na ns1 změnil: soubor \`${FILE}\`, jeho práva, nastavení serveru, nebo to, co server dává. Úkol chce změny zatím jen připravit. Vrať se tlačítkem „Začít úkol znovu“.`;
        if (ns1(S).fs[NEW]?.t !== 'f') return null;
        if (!readable(S, 'ns1', NEW)) return 'Soubor `~/nova.zone` teď nesmíš přečíst ani ty, ani kontrola. Vrať mu práva: `sudo chmod 644 ~/nova.zone`.';
        const { zone, log, error, fault, unable } = planned(S);
        if (unable) return `Simulátor v zónovém souboru neumí ${unable}, kurz to nepotřebuje. Smaž ten řádek.`;
        if (error) return `Soubor by kontrolou neprošel: \`${fault}\`. Číslo za jménem souboru je řádek.`;
        if (undotted(zone)) return DOT(undotted(zone));
        if (flaw(log)) return `Kontrola v souboru vidí chybu: \`${flaw(log)}\`.`;
        if (!kept(S)) return `${CHANGED(differs(today(S), zone, [], { more: 'MX' }))} Porovnej nový soubor s \`${FILE}\`.`;
        return level(zone, 'zaloha') <= level(zone, 'mail') ? 'Pošta se nese nejdřív serveru s nižším číslem. Záložní proto musí mít vyšší číslo než `mail`.' : null;
      },
    },
  ],
  summary: ['A je adresa IPv4, AAAA adresa IPv6, CNAME přezdívka, MX pošta a TXT text.', 'Vedle CNAME nesmí být u stejného jména nic jiného, proto nejde dát na holou doménu.', 'V zónovém souboru se jméno bez tečky na konci doplní o doménu. Po každé změně zvedni serial.'],
};

// ---------------------------------------------------------------- lekce 4

const MAIL = `mail.${KRYPTA}`;
const L4_DONE = zoneText(2, { play: ['A', IP['vps-02']] });
const L4_TASK = zoneText(3, { play: ['A', IP['vps-02']], mail: ['A', SPARE] });
const l4 = {
  id: 'ttl-a-cache', title: 'TTL a cache', about: 'Jak dlouho si resolver odpověď pamatuje a kdy se změna konečně ukáže.',
  setup: `Hra se přestěhovala na vps-02 a ty máš upravit DNS. Změníš \`${PLAY}\` na ${IP['vps-02']} a budeš sledovat, kdo to kdy uvidí. Čekání obstará příkaz \`sleep\`, ve hře uteče hned.`,
  world: (seed) => world(seed),
  steps: [
    {
      id: 'ttl', title: 'Podívej se na TTL', on: 'notebook',
      why: 'Každý záznam má TTL (time to live), počet vteřin, po které si ho smí kdokoliv pamatovat. Určuje ho správce domény.',
      command: `dig ${PLAY}`, parts: [[`dig ${PLAY}`, 'v odpovědi sleduj číslo hned za jménem']],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', '\tIN\tA\t'), shows: [/\t3600\tIN\tA\t203\.0\.113\.11/], done: 'vidíš odpověď i s jejím TTL',
      result: 'Číslo 3600 je hodina. Resolver se teď zeptal ns1 a odpověď si uložil do cache. Do hodiny ji dá každému dalšímu bez ptaní.',
      link: ['RFC 9499: TTL', rfc(9499, '5')],
      advice: (S) => (told(S, RESOLVER, PLAY) ? 'S `+short` TTL nevidíš. Pusť `dig` bez něj.' : null),
    },
    {
      id: 'odpocet', title: 'Zeptej se za minutu znovu', on: 'notebook',
      why: 'Z cache nepřijde stejné číslo, ale kolik vteřin ještě zbývá.',
      command: `sleep 60\ndig ${PLAY}`, parts: [['sleep 60', 'počká 60 vteřin']],
      check: (S) => lowest(S, PLAY) < 3600, shows: [(S) => lowest(S, PLAY) < 3600], done: 'TTL v odpovědi kleslo',
      result: 'TTL kleslo, takže odpověď přišla z paměti resolveru. Až dojde na nulu, resolver ji zahodí a zeptá se ns1 znovu. Samotný ns1 ukazuje pořád plných 3600.',
      link: ['RFC 1034: TTL a cache', rfc(1034, '3.6')],
    },
    { ...LOGIN, why: 'Změna se dělá tam, kde leží zóna, na autoritativním serveru.', result: 'Zónový soubor smí měnit jen root, na úpravu proto budeš potřebovat `sudo`.' },
    {
      id: 'uprava', title: 'Změň adresu v zóně', on: 'ns1',
      why: `Mění se dva řádky. U \`play\` přepiš adresu na ${IP['vps-02']} a nahoře zvedni serial o jedničku. Bez vyššího serialu by si záložní servery změny nevšimly.`,
      command: `sudo nano ${FILE}`, parts: [['sudo nano', 'soubor v /etc smí měnit jen root'], [FILE, `zóna ${KRYPTA}`]],
      then: ['Uprav oba řádky, soubor ulož a editor zavři. Celý má vypadat jako níž.'], file: [FILE, L4_DONE],
      check: (S) => { const { zone } = draft(S); return live(S, PLAY, IP['vps-02']) || (find(zone, PLAY)?.data === IP['vps-02'] && newer(zone.serial, copy(S)?.serial ?? 0)); }, shows: [(S) => served(S, PLAY)?.data === IP['vps-01']], done: 'v souboru je nová adresa a vyšší serial',
      result: 'Soubor na disku je nový. BIND má ale v paměti pořád starou verzi a odpovídá podle ní.',
      link: ['RFC 1912: serial v záznamu SOA', rfc(1912, '2.2')],
      advice(S) {
        const { zone, error } = draft(S);
        if (!zone || error) return zoneTrouble(S);
        const data = find(zone, PLAY)?.data;
        return data === IP['vps-02'] ? zoneTrouble(S) : newer(zone.serial, copy(S).serial) ? `Serial máš, ale \`play\` má v souboru pořád ${data ? `adresu ${data}` : 'něco jiného než adresu'}.` : null;
      },
    },
    {
      id: 'kontrola', title: 'Zkontroluj zónu, než ji pustíš', on: 'ns1',
      why: 'Když je v zóně chyba, BIND ji nenačte a potichu jede dál podle staré. Kontrola ti to řekne předem.',
      command: `named-checkzone ${KRYPTA} ${FILE}`, parts: [[KRYPTA, 'doména, které zóna patří'], [FILE, 'soubor, který se má zkontrolovat']],
      check: (S) => checked(S, KRYPTA, `loaded serial ${draft(S).zone?.serial}`), shows: ['loaded serial', /^OK$/m], done: '`named-checkzone` nový soubor schválil',
      result: '`loaded serial` ukazuje číslo verze, kterou přečetl, a `OK` říká, že zápis dává smysl. Jestli je adresa ta správná, už nepozná.',
      link: CHECK_LINK, advice: (S) => zoneTrouble(S),
    },
    {
      id: 'nacteni', title: 'Načti zónu', on: 'ns1',
      why: '`rndc` je dálkové ovládání BINDu. `reload` mu řekne, ať si zónu přečte znovu. Služba přitom běží dál a ostatních domén se to nedotkne.',
      command: `sudo rndc reload ${KRYPTA}`, parts: [['rndc', 'ovládá běžící named'], [`reload ${KRYPTA}`, 'načti znovu jen tuhle zónu']],
      check: (S) => live(S, PLAY, IP['vps-02']), shows: ['zone reload queued'], done: 'ns1 už odpovídá novou adresou',
      result: '`zone reload queued` znamená jen „pustil jsem se do toho“. Stejnou větu dostaneš, i když je zóna rozbitá. Jestli se to povedlo, poznáš až dotazem.',
      link: RELOAD_LINK, advice: (S) => zoneTrouble(S),
    },
    {
      id: 'autorita', title: 'Ověř to u autority', on: null,
      why: 'Vrať se na notebook a zeptej se přímo ns1. Tím zjistíš, jestli je změna venku.',
      command: `exit\ndig +short @ns1.${KRYPTA} ${PLAY}`, parts: [['exit', 'zpátky na notebook'], [`@ns1.${KRYPTA}`, 'odpověď z první ruky, bez cache']],
      check: (S) => saw(S, IP.ns1, PLAY, 'A', IP['vps-02']), shows: [(S, output) => output.trim() === IP['vps-02'], (S) => here(S) === 'notebook'], done: 'ns1 ti dal novou adresu',
      result: `\`${IP['vps-02']}\`. U zdroje je změna hotová.`,
      link: ['dig(1): @server', bind('manpages', 'cmdoption-dig-arg-server')],
      advice: (S) => wrongServer(S, IP.ns1, PLAY, 'A'),
    },
    {
      id: 'stara-odpoved', title: 'A teď obyčejně, přes resolver', on: 'notebook',
      why: 'Stejný dotaz bez zavináče. Takhle se ptají všichni ostatní.',
      command: `dig ${PLAY}`, parts: [[`dig ${PLAY}`, 'odpoví resolver tvého operátora']],
      then: ['Zkus i `resolvectl flush-caches`. Vyprázdní jen paměť v tvém počítači, resolver operátora odpoví dál ze svojí.'],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', '\tIN\tA\t'), shows: [IP['vps-01']], done: 'víš, co říká resolver',
      result: `Pořád ${IP['vps-01']} a TTL, které odpočítává. Nic se nerozbilo: slíbil jsi, že odpověď platí hodinu, a resolver tě bere za slovo. Často se tomu říká propagace, ale nic se nikam nešíří. Jen postupně vyprší staré kopie.`,
      link: ['RFC 1034: TTL a cache', rfc(1034, '3.6')],
      advice: (S) => (told(S, RESOLVER, PLAY) ? 'S `+short` neuvidíš, kolik platnosti zbývá. Pusť `dig` bez něj.' : null),
    },
    {
      id: 'jiny-resolver', title: 'Zeptej se jiného resolveru', on: 'notebook',
      why: `Každý resolver má vlastní cache. \`${MOBILE}\` patří mobilnímu operátorovi a na \`${PLAY}\` se ho dnes ještě nikdo neptal.`,
      command: `dig +short @${MOBILE} ${PLAY}`, parts: [[`@${MOBILE}`, 'resolver jiného operátora']],
      check: (S) => saw(S, MOBILE, PLAY, 'A', IP['vps-02']), shows: [(S, output) => output.trim() === IP['vps-02']], done: 'jiný resolver už dává novou adresu',
      result: 'Tenhle nic starého v paměti neměl, takže se zeptal ns1 a dostal novou adresu. Proto po změně jednomu web funguje a druhému ne.',
      link: ['RFC 9499: resolver a cache', rfc(9499, '6')],
      advice: (S) => wrongServer(S, MOBILE, PLAY, 'A'),
    },
    {
      id: 'vyprseni', title: 'Počkej, až kopie vyprší', on: 'notebook',
      why: 'Některé veřejné resolvery mají na vymazání stránku, všechny ale takhle neobejdeš. Počkej jedno celé TTL, déle si odpověď z cache nikdo brát nemá.',
      command: `sleep 3600\ndig +short ${PLAY}`, parts: [['sleep 3600', 'počká hodinu, tedy celé původní TTL']],
      check: (S) => saw(S, RESOLVER, PLAY, 'A', IP['vps-02']), shows: [(S, output) => output.trim() === IP['vps-02']], done: 'i tvůj resolver dává novou adresu',
      result: 'Kopie vypršela, resolver se zeptal znovu a dostal novou adresu. Na nejhorší případ se čeká celé TTL, které záznam měl před změnou.',
      link: ['BIND 9: nastavení TTL', bind('chapter3', 'setting-ttls')],
      advice: (S) => (resolved(S, PLAY)?.data === IP['vps-01'] ? `Resolver si starou odpověď nechá ještě ${minutes(resolved(S, PLAY).ttl)}. Počkej a zeptej se znovu.` : null),
    },
    {
      id: 'sam', title: 'Teď sám: nová adresa pošty',
      begin: (S) => asInSteps(S, L4_DONE, () => warm(S, RESOLVER, MAIL)),
      why: `Poštovní server dostal novou adresu ${SPARE}. Uprav \`${MAIL}\` a neskonči dřív, než ji dává i tvůj resolver. Kolega se na to jméno před chvílí ptal, takže ho resolver má v cache.`,
      goals: [
        { text: `ns1 dává pro ${MAIL} adresu ${SPARE}, zóna má vyšší serial a všechno ostatní v ní zůstalo.`, check: (S) => live(S, MAIL, SPARE) && !harm(S, [MAIL]) },
        { text: 'Novou adresu dává i resolver tvého operátora.', check: (S) => resolved(S, MAIL)?.data === SPARE },
      ],
      help: [['ssh ns1', 'Zóna leží tam.'], [`sudo nano ${FILE}`, `Nová adresa u mail a serial o jedničku výš. V souboru má být:\n${L4_TASK}`], [LOAD, 'Kontrola, a když projde, rovnou načtení.'], ['exit', 'Zpátky na notebook.'], [`dig +short @ns1.${KRYPTA} ${MAIL}`, 'Autorita už novou adresu dává.'], [`dig ${MAIL}`, 'Resolver ještě ne, u staré odpovědi vidíš, kolik jí zbývá.'], ['sleep 3600', 'Starou odpověď si resolver nechá nejdéle hodinu.']],
      result: 'Prošel jsi celou cestu změny: soubor, kontrola, načtení, ověření u autority a čekání na TTL. A když bude jiný resolver chvíli tvrdit něco jiného, víš proč.',
      link: ['RFC 1034: TTL a cache', rfc(1034, '3.6')],
      advice(S) {
        if (!live(S, MAIL, SPARE)) return text(S, 'ns1', FILE) === L4_DONE && loaded(S)?.text === L4_DONE ? null : edit(S);
        return harm(S, [MAIL]) ?? remembers(S, RESOLVER, MAIL);
      },
    },
  ],
  summary: ['TTL říká, kolik vteřin smí odpověď zůstat v cache. Resolver ho odpočítává, autorita ukazuje vždycky celé.', 'Změna: uprav zónu, zvedni serial, `named-checkzone`, `rndc reload` a ověř ji přes `dig @ns1`.', 'Starou odpověď může mít někdo ještě celé původní TTL. Všechny cizí cache nevymažeš, takže s tím počítej předem.'],
};

// ---------------------------------------------------------------- lekce 5

const WIKI = `wiki.${KRYPTA}`;
const L5 = (revision, address, ttl, wiki = IP['vps-01'], wikiTtl) => zoneText(revision, { play: ['A', address, ttl], wiki: ['A', wiki, wikiTtl] });
const [OLD, NOW] = [IP['vps-01'], IP['vps-02']];
const SHORT = 300;
const BEFORE = [OLD, V6]; // adresy vps-01, IPv4 i IPv6
const EDIT = `sudo nano ${FILE}\n${LOAD}`;
/** Kdo mění adresu dřív, než vyprší staré TTL. */
function early(S, name) {
  const late = stragglers(ns1(S), name, BEFORE, NOW);
  const now = served(S, name)?.data;
  const both = now?.includes(NOW) && BEFORE.some((one) => now.includes(one));
  if (!both && (now !== NOW || !(late > SHORT))) return null;
  if (!settled(S)) return edit(S); // dokud hráč rozdělanou opravu nenačte, je na řadě ona
  const again = S.course.backup ? ' Nebo začni úkol znovu.' : '';
  if (both) return `\`${name}\` má na ns1 dvě adresy, ${now}, takže část lidí dostane pořád tu starou. Nech v zóně jen jednu.${again}`;
  return late === Infinity ? null : `Adresu jsi změnil moc brzy, serial zvedl až po ní, nebo ns1 potom neodpovídal. Ještě ${minutes(late)} po změně mohl někdo na \`${name}\` dostat starou nebo žádnou odpověď. Vrať tam ${OLD} s TTL nejvýš ${SHORT}, zvedni serial, počkej celé původní TTL a teprve potom adresu změň, zase s vyšším serialem.${again}`;
}
const moved = (S, name) => { const late = stragglers(ns1(S), name, BEFORE, NOW); return live(S, name, NOW) && late !== null && late <= SHORT; };
/** Proč ještě nejde změnit adresu, i když už je TTL krátké. */
function waiting(S, name) {
  const now = served(S, name);
  if (now && !settled(S)) return zoneTrouble(S);
  if (now?.data !== OLD || !staleUntil(ns1(S), name)) return null;
  const long = now.rows.find(({ ttl }) => ttl > SHORT); // cestou může být i přezdívka a její cíl
  if (long) return `\`${long.name}\` má TTL ${long.ttl}, takže po změně toho záznamu by starou odpověď mohl mít někdo ještě ${minutes(long.ttl)}. Nejdřív ho sniž, nejvýš na ${SHORT}.`;
  const left = Math.max(...now.rows.map((one) => staleUntil(ns1(S), one.name))) - S.clock;
  return left > 0 ? `Krátké TTL už platí, ale kopii s tím původním může mít někdo ještě ${minutes(left)}.` : null;
}
const editAdvice = (S, output) => (S.mode ? null : /^\s*(sudo\s+)?(named-checkzone|rndc|nano)\b/.test(S.history.at(-1) ?? '') || output.includes('named') ? edit(S) : null);
const l5 = {
  id: 'stehovani', title: 'Stěhování bez výpadku', about: 'Nejdřív snížit TTL, vyčkat to původní, změnit adresu, ověřit a TTL vrátit.',
  setup: `\`${PLAY}\` se má přestěhovat z vps-01 (${OLD}) na vps-02 (${NOW}) tak, aby si toho nikdo nevšiml. Oba servery běží. TTL je zatím hodina.`,
  world: (seed) => world(seed, { zones: { [KRYPTA]: L5(1, OLD) } }),
  steps: [
    {
      id: 'dnes', title: 'Podívej se, kdo odpovídá dnes', on: 'notebook',
      why: 'Než začneš cokoliv měnit, zapamatuj si, jak vypadá funkční stav.',
      command: `curl http://${PLAY}`, parts: [[`http://${PLAY}`, 'stejná cesta, kterou chodí hráči']],
      check: (S) => web(S, PLAY).includes('vps-01'), shows: ['Tady vps-01.'], done: 'ozval se vps-01',
      result: 'Jméno vede na vps-01. Až se tu místo toho ozve vps-02, je přestěhováno.',
      link: ['RFC 1034: k čemu DNS je', rfc(1034, '2.4')],
    },
    {
      id: 'novy-server', title: 'Vyzkoušej nový server', on: 'notebook',
      why: 'Dokud nový server neodpovídá, nemá smysl na něj někoho posílat. Zavolej ho rovnou adresou, DNS tím obejdeš.',
      command: `curl http://${NOW}`, parts: [[NOW, 'adresa vps-02']],
      check: (S) => web(S, NOW).includes('vps-02'), shows: ['Tady vps-02.'], done: 'vps-02 odpovídá',
      result: 'Nový server je připravený. Teď jde jen o to, aby na něj všichni přešli ve stejnou chvíli.',
      link: ['RFC 3986: místo jména může být adresa', rfc(3986, '3.2.2')],
    },
    {
      id: 'kolik', title: 'Zjisti, jak dlouho by to trvalo', on: 'notebook',
      why: 'Zeptej se na TTL přímo ns1, ten ukazuje vždycky plnou hodnotu. Volby `+noall +answer` nechají z výpisu jen řádek s odpovědí.',
      command: `dig +noall +answer @ns1.${KRYPTA} ${PLAY}`, parts: [['+noall', 'schovej všechno'], ['+answer', 'a ukaž jen odpověď']],
      check: (S) => saw(S, IP.ns1, PLAY, 'A', '\tIN\tA\t'), shows: [/\t3600\tIN\tA\t/], done: 'znáš TTL, se kterým se bude stěhovat',
      result: `3600. Kdybys adresu změnil hned, část hráčů by ještě hodinu chodila na vps-01 a část už na vps-02. S tím se dá něco udělat, ale musíš začít předem.`,
      link: ['dig(1): +noall', bind('manpages', 'cmdoption-dig-arg-noall')],
      advice: (S) => wrongServer(S, IP.ns1, PLAY, 'A') ?? (told(S, IP.ns1, PLAY) ? 'S `+short` TTL nevidíš. Pusť příkaz s `+noall +answer`.' : null),
    },
    { ...LOGIN, why: 'Zóna se upravuje na ns1.', result: 'Budeš ji měnit třikrát a pokaždé stejně: serial nahoru, kontrola, načtení.' },
    {
      id: 'kratke-ttl', title: 'Sniž TTL, adresu nech být', on: 'ns1',
      why: 'Adresa zůstává stará. Jen k `play` připiš vlastní TTL 60, takže si ji každý napříště zapamatuje na minutu. Nezapomeň na serial.',
      command: EDIT, parts: [['60', 'číslo mezi jménem a IN je TTL jen pro tenhle záznam'], ['&&', 'načti zónu, jen když prošla kontrolou']],
      then: ['V editoru uprav řádek `play` a serial, celý soubor má vypadat jako níž. Potom pusť druhý řádek.'], file: [FILE, L5(2, OLD, 60)],
      check: (S) => live(S, PLAY, OLD, ({ ttl }) => ttl <= SHORT), shows: ['OK', 'zone reload queued'], done: `ns1 dává ${PLAY} s krátkým TTL`,
      result: 'Kdo se zeptá teď, zapamatuje si adresu jen na minutu. Kdo se ale ptal před chvílí, má kopii s původní hodinou a o změně neví.',
      link: ['RFC 1034: snížení TTL před změnou', rfc(1034, '3.6')],
      advice: (S, output) => (served(S, PLAY)?.data === NOW ? `Adresu ještě neměň. Vrať u \`play\` ${OLD} a nech tam jen kratší TTL.` : editAdvice(S, output) ?? (loaded(S)?.serial > SERIAL + 1 && served(S, PLAY)?.ttl > SHORT ? `Zóna je načtená, ale \`play\` má TTL pořád ${served(S, PLAY).ttl}. Číslo patří mezi jméno a \`IN\`.` : null)),
    },
    {
      id: 'cekani', title: 'Počkej původní TTL',
      why: 'Čeká se hodina, ne minuta. Musí vypršet i ty kopie, které si někdo uložil těsně před tvojí úpravou.',
      command: 'sleep 3600', parts: [['3600', 'TTL, které záznam měl předtím']],
      check: (S) => S.clock >= staleUntil(ns1(S), PLAY), shows: [], done: 'kopie s původním TTL už nikdo nemá',
      result: 'Od téhle chvíle si adresu nikdo nepamatuje déle než minutu. Teprve teď je bezpečné ji změnit.',
      link: ['BIND 9: nastavení TTL', bind('chapter3', 'setting-ttls')],
      advice: (S) => { const left = staleUntil(ns1(S), PLAY) - S.clock; return left > 0 && /^\s*sleep/.test(S.history.at(-1) ?? '') ? `Ještě ${minutes(left)} může mít někdo kopii s původním TTL.` : null; },
    },
    {
      id: 'zmena', title: 'Změň adresu', on: 'ns1',
      why: `Teď přepiš u \`play\` adresu na ${NOW}. Krátké TTL nech, kdyby se něco pokazilo, vrátíš se stejně rychle. A zase serial.`,
      command: EDIT, parts: [[NOW, 'adresa nového serveru'], ['60', 'TTL zatím zůstává krátké']],
      then: ['Celý soubor má vypadat jako níž. Potom pusť kontrolu a načtení.'], file: [FILE, L5(3, NOW, 60)],
      check: (S) => live(S, PLAY, NOW, ({ ttl }) => ttl <= SHORT) && moved(S, PLAY), shows: ['OK', 'zone reload queued'], done: `ns1 posílá ${PLAY} na vps-02`,
      result: 'Změna je venku. Starou adresu má někdo v paměti nejvýš minutu, a tu minutu na ní vps-01 pořád odpovídá. Proto ho hned nevypínej.',
      link: RELOAD_LINK, advice: (S, output) => early(S, PLAY) ?? editAdvice(S, output),
    },
    {
      id: 'overeni', title: 'Ověř to očima hráče', on: null,
      why: 'Vrať se na notebook, počkej tu minutu a jdi stejnou cestou jako na začátku.',
      command: `exit\nsleep 60\ncurl http://${PLAY}`, parts: [['sleep 60', 'nové, krátké TTL'], ['curl', 'ověřuje celou cestu: jméno, adresu i server']],
      check: (S) => web(S, PLAY).includes('vps-02'), shows: ['Tady vps-02.'], done: `na ${PLAY} se ozývá vps-02`,
      result: 'Stejné jméno, jiný server a žádný výpadek. vps-01 vypni, až na něj podle logů opravdu nikdo nechodí. Když se resolver nedovolá autoritativnímu serveru, smí dál dávat i prošlou odpověď.',
      link: ['RFC 8767: odpověď po vypršení TTL', rfc(8767, '4')],
      advice: (S) => (here(S) === 'notebook' && resolved(S, PLAY)?.data === OLD ? `Resolver má starou adresu ještě ${minutes(resolved(S, PLAY).ttl)}.` : null),
    },
    {
      id: 'vraceni', title: 'Vrať TTL zpátky', on: null,
      why: 'S minutovým TTL se tě resolvery ptají pořád dokola a když ns1 vypadne, jméno přestane fungovat do minuty. V klidu je lepší hodina, takže číslo 60 zase smaž.',
      command: `ssh ns1\n${EDIT}`, parts: [['ssh ns1', 'zpátky na server se zónou']],
      then: ['Celý soubor má vypadat jako níž.'], file: [FILE, L5(4, NOW)],
      check: (S) => live(S, PLAY, NOW, ({ ttl }) => ttl >= 3600), shows: ['OK', 'zone reload queued'], done: `${PLAY} má zase hodinové TTL`,
      result: 'Hotové stěhování: snížit TTL, vyčkat to původní, změnit adresu, ověřit a TTL vrátit.',
      link: ['RFC 1034: návrat k původnímu TTL', rfc(1034, '3.6')], advice: (S, output) => editAdvice(S, output),
    },
    {
      id: 'sam', title: 'Teď sám: přestěhuj wiki', begin: (S) => asInSteps(S, L5(4, NOW)),
      why: `Na vps-02 se má přestěhovat i \`${WIKI}\`. Zatím vede na vps-01 a má hodinové TTL. Udělej to tak, aby starou adresu po změně nikdo neměl v paměti déle než pět minut.`,
      goals: [
        { text: `ns1 dává pro ${WIKI} adresu ${NOW}.`, check: (S) => served(S, WIKI)?.data === NOW },
        { text: 'Nejpozději pět minut po změně vede wiki na nový server úplně všem.', check: (S) => moved(S, WIKI) },
        { text: 'Nová adresa má nakonec TTL aspoň hodinu, zóna má vyšší serial a všechno ostatní v ní zůstalo.', check: (S) => live(S, WIKI, NOW, ({ ttl }) => ttl >= 3600) && !harm(S, [WIKI]) },
      ],
      help: [
        [`sudo nano ${FILE}`, `Na ns1, z notebooku tam vede \`ssh ns1\`. Nejdřív jen krátké TTL. V souboru má být:\n${L5(5, NOW, undefined, OLD, 60)}`], [LOAD, 'Kontrola a načtení.'], ['sleep 3600', 'Vyprší kopie s původní hodinou.'],
        [`sudo nano ${FILE}`, `Teď nová adresa. V souboru má být:\n${L5(6, NOW, undefined, NOW, 60)}`], [LOAD, 'Kontrola a načtení.'], ['sleep 60', 'Vyprší i krátké kopie. Tady je čas ověřit, že nový server jede.'],
        [`sudo nano ${FILE}`, `A nakonec TTL zpátky. V souboru má být:\n${L5(7, NOW, undefined, NOW)}`], [LOAD, 'Kontrola a načtení.'],
      ],
      result: 'Tohle je postup, který se opravdu používá, když se stěhuje web nebo hra. Většina práce je čekání, a to si naplánuješ předem.',
      link: ['RFC 1034: snížení TTL před změnou', rfc(1034, '3.6')],
      advice(S, output) {
        return early(S, WIKI) ?? editAdvice(S, output) ?? harm(S, [WIKI], served(S, WIKI)?.data === OLD) ?? waiting(S, WIKI);
      },
    },
  ],
  summary: ['Před stěhováním sniž TTL a vyčkej to původní, ne to nové.', 'Po změně nech starý server běžet, dokud na něj někdo chodí.', 'Až je hotovo, vrať TTL na běžnou hodnotu.'],
};

// ---------------------------------------------------------------- lekce 6

const [FOTO, FORUM, API, STATS] = ['foto', 'forum', 'api', 'stats'].map((name) => `${name}.${KRYPTA}`);
const LIGA_ZONE = (revision, web1, more = {}) => zoneText(revision, more, { top: [['@', 'A', web1]], rows: { www: ['A', web1] } }).replace('SOA   ns1 admin', `SOA   ns1.${KRYPTA}. admin`).replace('NS    ns1\n', `NS    ns1.${KRYPTA}.\n`);
const LIGA_BAD = LIGA_ZONE(1, NOW).replace(`www     IN  A     ${NOW}`, 'www     IN  A     203.0.113.300');
const L6_DONE = zoneText(2, { forum: ['CNAME', 'play'], foto: ['A', NOW] });
const L6_TASK = (revision, play, ttl, rest) => zoneText(revision, { play: ['A', play, ttl], forum: ['CNAME', 'play'], foto: ['A', NOW], ...rest });
const FIXED = { stats: ['CNAME', 'play'], api: ['A', NOW] };
const WEBS = [LIGA, `www.${LIGA}`, `info.${LIGA}`];
/** Co má po opravě odpovídat každý server: přezdívka stats vede přes play, všechno ostatní na vps-02. */
const answers = (S, name) => (name === STATS ? (server) => {
  const [four, six] = HOST.map((type) => peek(S, server, STATS, type)?.answer ?? []);
  const alias = (rows) => rows.some((one) => one.name === STATS && one.data === `${PLAY}.`);
  return Boolean(addressesFrom(S, server, STATS)) && alias(four) && (!six.length || alias(six));
} : leads(S, name, NOW));
const fixed = (S, name) => !behind(S, answers(S, name)).length && settled(S, WEBS.includes(name) ? LIGA : KRYPTA);
const LIGA_TASK = LIGA_ZONE(3, NOW, { info: ['CNAME', 'www'], 'info ': ['A', NOW] });
const l6 = {
  id: 'kdyz-jmeno-nefunguje', title: 'Když jméno nefunguje', about: 'NXDOMAIN, prázdná odpověď, SERVFAIL, chybějící tečka a zapamatované „neexistuje“.',
  setup: `Hlásí se ti lidi, že jim nefungují fotky, fórum a web ligy. Všechno běží na ns1, kromě \`${KRYPTA}\` má na starosti i doménu \`${LIGA}\`. „Nefunguje“ může v DNS znamenat, že jméno není, že nemá správný záznam, že vede jinam, nebo že server neumí odpovědět. Každé se opravuje jinak.`,
  world: (seed) => world(seed, { zones: { [KRYPTA]: zoneText(1, { forum: ['CNAME', PLAY] }), [LIGA]: LIGA_BAD } }),
  steps: [
    {
      id: 'neexistuje', title: 'Jméno, které neexistuje', on: 'notebook',
      why: 'První hlášení: fotky. U každého problému se jménem začni celým výpisem a slovem za `status:`.',
      command: `dig ${FOTO}`, parts: [[FOTO, 'jméno, které podle lidí nefunguje']],
      check: (S) => saw(S, RESOLVER, FOTO, 'A', 'status: NXDOMAIN'), shows: ['status: NXDOMAIN', 'ANSWER: 0', 'SOA'], done: 'víš, jak vypadá neexistující jméno',
      result: '`NXDOMAIN`: takové jméno v DNS vůbec není, v žádném typu. Nikdo ho nezaložil, nebo je v něm překlep. V `AUTHORITY SECTION` je SOA a před ním číslo 300. Tak dlouho si resolver bude pamatovat, že jméno neexistuje.',
      link: ['RFC 2308: jméno neexistuje', rfc(2308, '2.1')],
      advice: (S) => (/\+short/.test(S.history.at(-1) ?? '') ? 'S `+short` nevidíš nic, ani proč. Pusť `dig` bez něj.' : null),
    },
    {
      id: 'prazdna', title: 'Jméno je, záznam ne', on: 'notebook',
      why: 'Další stížnost: přes IPv6 se nedá hrát. Zeptej se na typ AAAA u jména, které určitě existuje.',
      command: `dig AAAA ${PLAY}`, parts: [['AAAA', 'adresa IPv6']],
      check: (S) => saw(S, RESOLVER, PLAY, 'AAAA', 'status: NOERROR', 'ANSWER: 0'), shows: ['status: NOERROR', 'ANSWER: 0'], done: 'víš, jak vypadá prázdná odpověď',
      result: '`NOERROR`, ale `ANSWER: 0`. Jméno existuje, jen u sebe nemá záznam tohohle typu. Říká se tomu NODATA, i když tohle slovo ve výpisu nenajdeš. Na `status` tady nestačí koukat, musíš i na počet odpovědí. Adresa IPv6 z lekce o záznamech tu není, každá lekce má vlastní zónu.',
      link: ['RFC 2308: jméno bez záznamu', rfc(2308, '2.2')],
      advice: (S) => (/\+short/.test(S.history.at(-1) ?? '') ? 'S `+short` nevidíš nic, ani proč. Pusť `dig` bez něj.' : null),
    },
    {
      id: 'tecka', title: 'Přezdívka, která vede do zdi', on: 'notebook',
      why: 'Fórum v zóně prokazatelně je, zakládal ho včera kolega. Přesto nejde otevřít.',
      command: `dig ${FORUM}`, parts: [[FORUM, 'přezdívka, která má vést na play']],
      check: (S) => saw(S, RESOLVER, FORUM, 'A', 'status: NXDOMAIN', `${PLAY}.${KRYPTA}.`), shows: ['status: NXDOMAIN', 'ANSWER: 1', `${PLAY}.${KRYPTA}.`], done: 'vidíš, kam přezdívka opravdu vede',
      result: `Přezdívka se našla, ale vede na \`${PLAY}.${KRYPTA}\`, a to neexistuje. Doména je tam dvakrát, protože v zóně chybí na konci jména tečka. BIND takové jméno považuje za zkrácené a doménu připíše. Kontrola zóny to neodhalí, zápis je totiž v pořádku.`,
      link: ['RFC 1035: jména bez tečky na konci', rfc(1035, '5.1')],
      advice: (S) => (told(S, RESOLVER, FORUM) ? 'Vidíš jen část odpovědi. Pusť `dig` bez voleb s plusem.' : null),
    },
    { ...LOGIN, why: 'Obojí se opraví v zóně na ns1.', result: 'Teď oprav fórum a založ fotky.' },
    {
      id: 'oprava', title: 'Oprav tečku a přidej fotky', on: 'ns1',
      why: `U \`forum\` napiš jen \`play\`, doména se doplní sama. Stejně dobře by fungovalo celé jméno s tečkou: \`${PLAY}.\` Na konec přidej \`foto\` s adresou ${NOW} a zvedni serial.`,
      command: EDIT, parts: [['play', 'zkrácené jméno bez tečky, doplní se na celé'], [LOAD.split(' && ')[1], 'načte zónu, když prošla kontrolou']],
      then: ['V editoru uprav soubor podle toho, co je níž. Potom pusť druhý řádek.'], file: [FILE, L6_DONE],
      check: (S) => served(S, FORUM)?.name === PLAY && live(S, FOTO, NOW), shows: ['OK', 'zone reload queued'], done: 'ns1 zná fotky a fórum vede k adrese',
      result: 'U zdroje je obojí v pořádku. Jestli to vidí i ostatní, je jiná otázka.',
      link: RELOAD_LINK,
      advice: (S, output) => (served(S, FORUM)?.name === PLAY && spread(S) ? `Fórum je opravené, ještě přidej \`foto\` s adresou ${NOW}.` : editAdvice(S, output)),
    },
    {
      id: 'pamatuje', title: 'Resolver si pamatuje i „neexistuje“', on: null,
      why: 'Zeptej se na fotky z notebooku dvakrát: nejdřív přímo ns1, potom obyčejně přes resolver.',
      command: `exit\ndig +short @ns1.${KRYPTA} ${FOTO}\ndig ${FOTO}`, parts: [[`@ns1.${KRYPTA}`, 'odpověď od zdroje'], [`dig ${FOTO}`, 'odpověď od resolveru']],
      check: (S) => saw(S, IP.ns1, FOTO, 'A', NOW) && saw(S, RESOLVER, FOTO, 'A', 'status: '), shows: ['status: NXDOMAIN', (S) => told(S, IP.ns1, FOTO).includes(NOW)], done: 'máš odpověď od ns1 i od resolveru',
      result: 'ns1 fotky zná, resolver pořád hlásí `NXDOMAIN`. Zapamatoval si odpověď na tvůj první dotaz a teď ji odpočítává. Proto se na nové jméno neptej dřív, než ho zveřejníš.',
      link: ['RFC 2308: zapamatovaná záporná odpověď', rfc(2308, '5')],
      advice: (S) => (saw(S, IP.ns1, FOTO, 'A', NOW) ? 'Od ns1 odpověď máš. Teď se zeptej bez zavináče.' : told(S, RESOLVER, FOTO) ? `Od resolveru odpověď máš. Teď se zeptej přímo \`@ns1.${KRYPTA}\`.` : null),
    },
    {
      id: 'vyprsi', title: 'Počkej, až to zapomene', on: 'notebook',
      why: 'Jak dlouho si resolver „neexistuje“ nechá, určuje SOA: vezme se menší z jeho TTL a posledního čísla v závorce. Tady to je 300 vteřin.',
      command: `sleep 300\ndig +short ${FOTO}`, parts: [['sleep 300', 'pět minut, tolik platí záporná odpověď']],
      check: (S) => saw(S, RESOLVER, FOTO, 'A', NOW), shows: [(S, output) => output.trim() === NOW], done: 'resolver už fotky zná',
      result: 'Záporná odpověď vypršela a nová adresa je vidět. Fórum si ještě počká: u něj si resolver pamatuje samotnou chybnou přezdívku a ta má TTL hodinu.',
      link: ['RFC 2308: platnost záporné odpovědi', rfc(2308, '3')],
    },
    {
      id: 'servfail', title: 'Server, který neumí odpovědět', on: 'notebook',
      why: `Zbývá web ligy. Doména \`${LIGA}\` je taky na ns1.`,
      command: `dig www.${LIGA}`, parts: [[`www.${LIGA}`, 'web ligy']],
      check: (S) => saw(S, RESOLVER, `www.${LIGA}`, 'A', 'status: SERVFAIL') || Boolean(served(S, `www.${LIGA}`)), shows: ['status: SERVFAIL'], done: 'víš, jak vypadá selhání serveru',
      result: '`SERVFAIL` neříká, že jméno neexistuje. Říká, že se resolver odpovědi nedobral: autoritativní server neběží, nebo tuhle zónu nemá načtenou. Chyba bývá u správce domény, ne u tebe v síti.',
      link: ['RFC 9499: SERVFAIL', rfc(9499, '3')],
      advice: (S) => (/\+short/.test(S.history.at(-1) ?? '') ? 'S `+short` nevidíš nic, ani proč. Pusť `dig` bez něj.' : null),
    },
    {
      id: 'chyba-v-zone', title: 'Najdi chybu v zóně', on: null,
      why: 'ns1 běží, za `krypta.example` přece odpovídá. Podezřelá je tedy samotná zóna ligy. Nech si ji zkontrolovat.',
      command: `ssh ns1\nnamed-checkzone ${LIGA} ${LIGA_FILE}`, parts: [[LIGA, 'doména'], [LIGA_FILE, 'její zónový soubor']],
      check: (S) => checked(S, LIGA, 'bad dotted quad') || Boolean(loaded(S, LIGA)), shows: ["near '203.0.113.300': bad dotted quad", 'not loaded due to errors'], done: 'víš, na kterém řádku je chyba',
      result: 'Za jménem souboru je číslo řádku a za slovem `near` to, co se nelíbilo. Adresa 203.0.113.300 neexistuje, každá část může být nejvýš 255. Kvůli jednomu překlepu se nenačetla celá zóna.',
      link: CHECK_LINK,
    },
    {
      id: 'oprava-ligy', title: 'Oprav ji a načti', on: 'ns1',
      why: `U \`www\` má být ${NOW}, stejně jako u samotné domény. Zvedni i serial.`,
      command: `sudo nano ${LIGA_FILE}\nsudo rndc reload ${LIGA}`, parts: [[`reload ${LIGA}`, 'načti jen zónu ligy']],
      then: ['Celý soubor má vypadat jako níž.'], file: [LIGA_FILE, LIGA_ZONE(2, NOW)],
      check: (S) => served(S, `www.${LIGA}`)?.data === NOW, shows: ['zone reload successful'], done: `ns1 zase odpovídá za ${LIGA}`,
      result: '`zone reload successful`. Tentokrát to víš jistě: zónu, kterou server ještě neměl, načítá `rndc` hned a případnou chybu by ti řekl.',
      link: RELOAD_LINK, advice: (S) => (text(S, 'ns1', LIGA_FILE) === LIGA_BAD ? null : zoneTrouble(S, LIGA) ?? `Zóna je načtená, ale \`www\` nevede na ${NOW}.`),
    },
    {
      id: 'sam', title: 'Teď sám: pondělní ráno',
      begin(S) {
        publish(S, ns1(S), { [KRYPTA]: L6_TASK(3, OLD, undefined, { stats: ['CNAME', PLAY] }), [LIGA]: LIGA_TASK });
        for (const [name, domain] of [[API], [STATS], [`www.${LIGA}`], [PLAY]]) warm(S, RESOLVER, name, domain);
        return 'Přes víkend zóny na ns1 upravil kolega. Úkol začíná s jeho verzí.';
      },
      why: `Kolega přes víkend „jen něco málo upravil“. \`${API}\` podle lidí neexistuje, má vést na ${NOW}. \`${STATS}\` má být přezdívka pro \`${PLAY}\` a nikam nevede. Web \`www.${LIGA}\` zase neodpovídá. A hra se dnes stěhuje z vps-01 na vps-02, bez výpadku.`,
      goals: [
        { text: `${API} vede na ${NOW} u ns1, u záložních serverů i u resolverů obou operátorů.`, check: (S) => fixed(S, API) },
        { text: `${STATS} je tamtéž přezdívka pro ${PLAY} a dojde až k adrese.`, check: (S) => fixed(S, STATS) },
        { text: `Na web ligy, ${NOW}, tamtéž vede www.${LIGA}, info.${LIGA} i ${LIGA}.`, check: (S) => WEBS.every((name) => fixed(S, name)) },
        { text: `${PLAY} vede na vps-02, nejpozději pět minut po změně úplně všem, a všechno ostatní v zóně zůstalo.`, check: (S) => moved(S, PLAY) && !harm(S, [PLAY, STATS]) },
      ],
      help: [
        [`sudo nano ${FILE}`, `Na ns1, z notebooku tam vede \`ssh ns1\`. Přidej api, u stats napiš jen play a rovnou sniž TTL u play. V souboru má být:\n${L6_TASK(4, OLD, 60, FIXED)}`], [LOAD, 'Kontrola a načtení.'],
        [`named-checkzone ${LIGA} ${LIGA_FILE}`, 'Řekne, že u info je přezdívka i adresa najednou.'], [`sudo nano ${LIGA_FILE}`, `Adresa u info je navíc. V souboru má být:\n${LIGA_ZONE(4, NOW, { info: ['CNAME', 'www'] })}`], [`sudo rndc reload ${LIGA}`, 'Načti ligu.'],
        ['sleep 3600', 'Vyprší kopie play s původním TTL a cestou i zapamatované „neexistuje“ u api.'], [`sudo nano ${FILE}`, `Teď adresa play. V souboru má být:\n${L6_TASK(5, NOW, 60, FIXED)}`], [LOAD, 'Kontrola a načtení.'], ['sleep 60', 'Za minutu jsou na vps-02 všichni.'], [`dig ${API}`, 'Kontrola přes resolver.'],
      ],
      result: 'Umíš poznat, kdo odpovídá, přečíst chybu, opravit zónu a přestěhovat jméno, aniž by si toho někdo všiml. To je DNS, jak se používá v práci.',
      link: ['RFC 1912: běžné chyby v DNS', rfc(1912)],
      advice(S, output) {
        if (early(S, PLAY)) return early(S, PLAY);
        const last = S.history.at(-1) ?? '';
        const liga = !S.mode && (loaded(S, LIGA) || (last.includes(LIGA) && /rndc|nano|checkzone/.test(last))) ? edit(S, LIGA) : null;
        if (liga) return liga;
        if (editAdvice(S, output) && text(S, 'ns1', FILE) !== L6_TASK(3, OLD, undefined, { stats: ['CNAME', PLAY] })) return editAdvice(S, output);
        const wrong = harm(S, [PLAY, STATS], served(S, PLAY)?.data === OLD);
        if (wrong) return wrong;
        if (loaded(S, LIGA)) for (const name of WEBS) if (!served(S, name)) {
          const alias = find(loaded(S, LIGA), name, ['CNAME']);
          return alias ? `\`${name}\` je přezdívka pro \`${alias.data}\` a tam žádná adresa není. Oprav, na co ukazuje, zvedni serial a načti zónu znovu.` : `V zóně ${LIGA} teď nemá \`${name}\` adresu ani přezdívku. Dva záznamy, které vedle sebe být nesmí, se opravují smazáním jednoho z nich, ne obou. Ten druhý vrať, zvedni serial a načti zónu.`;
        }
        // Co je na ns1 už správně, ale záložní servery nebo resolvery to ještě nevědí.
        for (const name of [API, STATS, ...WEBS]) {
          const domain = WEBS.includes(name) ? LIGA : KRYPTA;
          const [late] = behind(S, answers(S, name));
          if (late === IP.ns1) continue;
          if (!settled(S, domain)) return zoneTrouble(S, domain);
          if (late) return remembers(S, late, name);
        }
        return waiting(S, PLAY);
      },
    },
  ],
  summary: ['`NXDOMAIN`: jméno neexistuje. `NOERROR` s `ANSWER: 0`: jméno je, záznam toho typu ne. `SERVFAIL`: resolver se odpovědi nedobral, hledej chybu u serveru domény.', 'Doména dvakrát za sebou v odpovědi znamená chybějící tečku v zóně.', 'I „neexistuje“ se pamatuje, tak dlouho, jak říká SOA. Na nové jméno se ptej, až když je zveřejněné.'],
};

// ---------------------------------------------------------------- téma

const OTHER = 'totéž ti ukáže `dig`';
export const DNS_COURSE = {
  id: 'dns', name: 'DNS', title: 'DNS od dotazu po stěhování', skill: 'dns', advice, errors: [...TOOLS, ...REPLIES],
  about: 'Kdo na jméno odpovídá, proč se změna neprojeví hned a jak přestěhovat hru na jiný server bez výpadku.',
  overview: 'Jména, servery i resolvery jsou simulované. Žádný dotaz z hry neodejde do internetu.', pretend: 'Jména i servery jsou jen jako, do skutečného DNS se nic neposílá.',
  lessons: [l1, l2, l3, l4, l5, l6], services, whole,
  commands: {
    dig: { help: 'zeptá se DNS: dig jméno, dig MX doména, dig @server jméno', run: dig },
    getent: { help: 'přeloží jméno jako programy: getent hosts jméno', run: getent },
    resolvectl: { help: 'koho se počítač ptá na jména: resolvectl dns', run: resolvectl },
    'named-checkzone': { help: 'zkontroluje zónový soubor: named-checkzone doména soubor', on: (host) => host === 'ns1', run: checkzone },
    rndc: { help: 'ovládá BIND: sudo rndc reload doména', on: (host) => host === 'ns1', run: rndc },
  },
  missing: { host: OTHER, nslookup: OTHER, drill: OTHER, delv: OTHER, whois: 'kdo za doménu odpovídá, řekne `dig NS`', 'named-checkconf': 'nastavení BINDu lekce nemění', nsupdate: 'zóna se tu mění v souboru' },
  sources: [
    ['RFC 1034: jak DNS funguje', rfc(1034)], ['RFC 1035: zprávy a zónový soubor', rfc(1035)], ['RFC 2308: záporné odpovědi', rfc(2308)], ['RFC 9499: slovník DNS', rfc(9499)], ['RFC 1912: běžné chyby v DNS', rfc(1912)],
    ['dig(1)', bind('manpages', 'dig-dns-lookup-utility')], ['named-checkzone(8)', CHECK_LINK[1]], ['rndc(8)', RELOAD_LINK[1]], ['BIND 9: úvod do DNS', bind('chapter1', 'the-domain-name-system-dns')], ['BIND 9: nastavení a zónové soubory', bind('chapter3', 'zone-file')],
    ['hosts(5)', ubuntu('hosts', 5)], ['getent(1)', ubuntu('getent', 1)], ['resolvectl(1)', ubuntu('resolvectl', 1)], ['systemd-resolved(8)', ubuntu('systemd-resolved.service', 8)],
  ],
};
