// Kurz Load balancery: pět lekcí o tom, jak nginx rozdělí provoz mezi servery, co udělá, když jeden spadne, a jak ho odstavit bez výpadku.
// Výpisy v textech odpovídají nginx 1.24 a curl 8.5 z Ubuntu 24.04, jména končí na .example a veřejné adresy jsou z rozsahů pro dokumentaci (RFC 2606 a RFC 5737).
import { explain } from './course-errors.js';
import * as vfs from '../engine/fs.js';
import { HOME, addServer, allow, clientConfig, emptyWorld, entry, giveKey, know } from '../engine/courseworld.js';
import { CONF, LOGS, MAIN, MAIN_TEXT, addBalancer, addSite, answersTo, curl, draft, given, launch, loaded, nginx, poolOf, probe, reboot, running, services, ss, startSite, stopSite, sudo, testKey, webKey, whole } from '../engine/nginx.js';

// ---------------------------------------------------------------- odkazy

const docs = (page, anchor) => `https://nginx.org/en/docs/${page}.html${anchor ? `#${anchor}` : ''}`;
const upstream = (anchor) => docs('http/ngx_http_upstream_module', anchor);
const proxy = (anchor) => docs('http/ngx_http_proxy_module', anchor);
const CURL = 'https://curl.se/docs/manpage.html';
const RELOAD_LINK = ['nginx: načtení nového nastavení', docs('control', 'reconfiguration')];

// ---------------------------------------------------------------- svět

const LB = '203.0.113.5';
const OUTSIDE = '192.0.2.50'; // server u jiného poskytovatele, ze kterého se hra zkouší zvenku
const ME = '198.51.100.7';
const PLAY = 'play.krypta.example';
const CHAT = 'chat.krypta.example';
const MAPA = 'mapa.krypta.example';
const FILE = `${CONF}/krypta.conf`;
const MAPA_FILE = `${CONF}/mapa.conf`;
const ip = (n) => `10.0.0.1${n}`;
const LOAD = 'sudo nginx -t && sudo systemctl reload nginx';
const loop = (count, options = '-s') => `for i in ${Array.from({ length: count }, (_, i) => i + 1).join(' ')}; do curl ${options} http://${PLAY}; done`;
const service = (n, verb) => `ssh web-0${n} sudo systemctl ${verb} krypta-web`;

const site = (inside, name = PLAY) => `server {\n    listen 80;\n    server_name ${name};\n\n    location / {\n${inside.map((line) => `        ${line};\n`).join('')}    }\n}\n`;
/** Skupina a web před ní. `servers` je { číslo webu: volby }, `first` první řádek skupiny, `more` direktivy za proxy_pass. */
const pool = (servers, { first = [], more = [], ports = {} } = {}) => `upstream krypta {\n${first.map((line) => `    ${line};\n`).join('')}${Object.entries(servers).map(([n, options]) => `    server ${ip(n)}:${ports[n] ?? 8080}${options && ` ${options}`};\n`).join('')}}\n\n${site(['proxy_pass http://krypta', ...more])}`;
const HEADERS = ['proxy_set_header Host $host', 'proxy_set_header X-Real-IP $remote_addr', 'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for'];

/** Notebook, balancer a weby za ním. Klíč i zkratky pro ssh jsou hotové, ty jsou z kurzu SSH. */
function world(seed, text, { webs = 2, outside = false } = {}) {
  const S = emptyWorld(seed);
  const key = giveKey(S, 'id_ed25519');
  for (let n = 1; n <= webs; n += 1) addSite(S, addServer(S, `web-0${n}`, 10 + n));
  addBalancer(S, addServer(S, 'lb-01', 5), text);
  if (outside) { Object.assign(addServer(S, 'venku-01', 50), { ip: OUTSIDE }); delete S.hosts['venku-01'].priv; }
  const servers = Object.keys(S.hosts).filter((name) => name !== 'notebook');
  for (const name of servers) { know(S, name); allow(S, name, key); }
  clientConfig(S, servers.map((name) => entry(name, S.hosts[name].ip, 'deploy', '~/.ssh/id_ed25519')).join('\n'));
  S.dns.records = Object.fromEntries([PLAY, CHAT, MAPA].map((name) => [name, { ip: LB, ttl: 300 }]));
  return S;
}

// ---------------------------------------------------------------- čtení světa

const here = (S) => S.shell.at(-1).host;
const lb = (S) => S.hosts['lb-01'];
const web = (S, n) => S.hosts[`web-0${n}`];
const websOf = (S) => Object.values(S.hosts).filter((host) => host.site);
const seen = (S, from, ...pieces) => pieces.every((piece) => (S.facts[webKey(S, from)] ?? '').includes(piece));
/** Viděl hráč v tomhle kroku, jak dopadlo `nginx -t`? */
const tested = (S, how) => (S.facts[testKey(S)] ?? '').includes(`test ${how}`);
/** Viděl hráč v tomhle kroku, že systemctl načtení odmítl? */
const refusedReload = (S) => (S.facts[`job:${S.course.step}`] ?? '').includes('Job for nginx.service failed');
const log = (S) => S.facts[`read:lb-01:${LOGS.error}`] ?? '';
/** Běží nginx s tím, co je na disku? Teprve potom nastavení přežije restart. */
function settled(S) {
  const { fs, lb: state } = lb(S);
  const now = loaded(lb(S));
  const file = draft(lb(S));
  return Boolean(now) && !file.error && String(now.used) === String(file.used) && now.used.every((path) => state.files[path] === fs[path].c);
}
/** Kdo by odpověděl na `count` dotazů za sebou: { 'web-01': 3, 502: 1 }. Zkouší se na kopii světa. */
function tally(S, count, name = PLAY, from = 'notebook') {
  const found = {};
  for (const { by, code, broken } of probe(S, from, name, { count })) {
    const who = (code === 200 && by) || (code ?? `chyba ${broken}`);
    found[who] = (found[who] ?? 0) + 1;
  }
  return found;
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const same = (found, wanted) => Object.keys(found).length === Object.keys(wanted).length && Object.entries(wanted).every(([who, count]) => found[who] === count);
const shares = (found) => Object.entries(found).map(([who, count]) => `${/^\d/.test(who) ? `chybu ${who}` : who} ${count}`).join(', ');
const pooled = (conf, name) => poolOf(conf, name, LB);
/** Věta o tom, že na jméno odpovídá sám nginx a k webům se požadavek nedostane, jinak null. */
function unserved(S, name = PLAY) {
  const [{ by, code }] = probe(S, 'notebook', name);
  return code < 400 && !by ? `Na \`${name}\` teď odpovídá sám nginx a k webům se požadavek vůbec nedostane. V jeho bloku \`server\` chybí v \`location /\` řádek s \`proxy_pass\`, nebo ho přebíjí \`return\`.` : null;
}
/**
 * Null, když se weby o hráče dělí přesně v poměru `wanted`, jinak věta o tom, jak to teď dopadá.
 * Zkouší celá kola vah: v kratší zkoušce by váhy 5 a 2 vypadaly jako 2 a 1. Kola delší než 40 jen dopočítá z vah.
 */
function skewed(S, wanted, name = PLAY) {
  const alone = unserved(S, name);
  if (alone) return alone;
  const parts = {};
  for (const one of pooled(loaded(lb(S)), name)?.servers ?? []) {
    const who = websOf(S).find(({ priv }) => priv === one.ip)?.name ?? one.ip;
    if (!one.down && !one.backup) parts[who] = (parts[who] ?? 0) + one.weight;
  }
  const total = Object.values(parts).reduce((sum, one) => sum + one, 0);
  const whole = total / Object.values(parts).reduce(gcd, 0) || 1;
  const round = Math.min(whole, 40);
  const each = Object.values(wanted).reduce((sum, one) => sum + one);
  const times = round * Math.ceil(6 / (round * each));
  const found = tally(S, times * each, name);
  if (!same(found, Object.fromEntries(Object.entries(wanted).map(([who, part]) => [who, part * times])))) return `Když přijde ${times * each} požadavků, dostane ${shares(found)}.`;
  if (Object.entries(wanted).every(([who, part]) => parts[who] * each === part * total)) return null;
  const count = whole * Math.ceil(5 / whole);
  return `Když přijde ${count} požadavků, dostane ${shares(Object.fromEntries(Object.entries(parts).map(([who, part]) => [who, (part * count) / total])))}.`;
}
/** Servery skupiny, do které jde hra: jejich adresy, porty a volby. */
const group = (S, conf = loaded(lb(S))) => pooled(conf, PLAY)?.servers ?? [];
const member = (S, n, conf) => group(S, conf).find((one) => one.ip === ip(n));
/** Neposílá balancer na web-0`n` nikoho kvůli nastavení, ne proto, že web zrovna stojí? */
const resting = (S, n) => running(lb(S), 'nginx') && !group(S).some((one) => one.ip === ip(n) && !one.down);
/** Proč web-0`n` ještě není záloha, nebo null. */
function notSpare(S, n) {
  const one = member(S, n);
  if (!one) return `Ve skupině ještě není web-0${n}, má tam být jako záloha.`;
  if (one.port !== 8080) return `web-0${n} je ve skupině s portem ${one.port}, hra na něm ale běží na 8080.`;
  if (one.down) return `web-0${n} je odstavený přes \`down\`, takže nedostane nikoho, ani když ostatní spadnou. Zálohu z něj udělá volba \`backup\`.`;
  return one.backup ? null : `web-0${n} teď dostává hráče normálně. Zálohu z něj udělá volba \`backup\`.`;
}
const knows = (S, name) => Boolean(loaded(lb(S))?.sites.some(({ names }) => answersTo(names, name)));
/** Kolik serverů teď vyřizuje pomalý požadavek. */
const busy = (S) => Object.values(lb(S).lb.peers).flat().filter(({ open }) => open.some((until) => until > S.clock)).length;
/** Kolik požadavků z notebooku se zaměstnanému serveru vyhnulo. */
const dodged = (S) => given(S, 'notebook').filter((one) => one.dodged).length;
/** Tenhle svět po výpadku některých webů. Hráči se nic nezmění. */
function without(S, ...numbers) {
  const W = { ...S, hosts: structuredClone(S.hosts) };
  for (const n of numbers) stopSite(W, web(W, n));
  return W;
}

// ---------------------------------------------------------------- rady

const WORDS = 'server|listen|server_name|location|proxy_pass|proxy_set_header|upstream|return|ip_hash|least_conn';
/** Co znamená chyba, kterou nginx našel v nastavení. Poslední číslo v hlášce je řádek. */
const MEANINGS = [
  [/^(simulátor: .+)$/, (match) => `${match[1]}.`],
  [new RegExp(`invalid parameter "(${WORDS})"`), (match) => `Na předchozím řádku chybí středník, proto nginx bere \`${match[1]}\` jako jeho pokračování.`],
  [/invalid parameter "(.+?)"/, (match) => `Volbě \`${match[1]}\` nginx nerozumí. Volby se píšou přesně, malými písmeny a bez mezer kolem rovnítka, třeba \`weight=3\`.`],
  [/unexpected "\}"/, 'Blok skončil dřív, než nginx čekal. Nejčastěji chybí středník na řádku nad závorkou, nebo je závorka navíc.'],
  [/unexpected end of file/, 'Soubor skončil uprostřed bloku. Chybí uzavírací závorka `}`, nebo druhá uvozovka.'],
  [/unexpected "(.+?)"/, (match) => `Znak \`${match[1]}\` je tu navíc.`],
  [/directive "(.+?)" is not terminated by ";"/, (match) => `Direktiva \`${match[1]}\` nekončí středníkem, nebo před ní chybí uzavírací závorka \`}\`. Řádek v hlášce je místo, kde si toho nginx všiml, chyba bývá nad ním.`],
  [/directive "(.+?)" has no opening "\{"/, (match) => `Za \`${match[1]}\` chybí otevírací závorka \`{\`.`],
  [/unknown directive "(.+?)"/, (match) => `Slovo \`${match[1]}\` nginx nezná, nejspíš překlep.`],
  [/"(.+?)" directive is not allowed here/, (match) => `Direktiva \`${match[1]}\` je na špatném místě. Zkontroluj, do kterých závorek patří.`],
  [/host not found in upstream "(.+?)"/, (match) => `lb-01 nezná \`${match[1]}\`. Buď je to překlep v adrese, nebo jméno skupiny, které se neshoduje s tím za slovem \`upstream\`.`],
  [/invalid URL prefix/, 'Adresa za `proxy_pass` musí začínat `http://`.'],
  [/upstream "(.+?)" may not have port/, (match) => `Za jméno skupiny \`${match[1]}\` se port nepíše. Porty jsou u jednotlivých serverů uvnitř skupiny.`],
  [/invalid (?:port|host) in upstream "(.+?)"/, (match) => `Adresa \`${match[1]}\` není v pořádku. Ve skupině má tvar adresa:port, bez \`http://\` a bez lomítka.`],
  [/duplicate upstream "(.+?)"/, (match) => `Skupina \`${match[1]}\` je v nastavení dvakrát, třeba ve dvou souborech. Nech jen jednu.`],
  [/duplicate location "(.+?)"/, (match) => `Blok \`location ${match[1]}\` je u jednoho webu dvakrát. Nech jen jeden.`],
  [/a duplicate /, 'Stejný `listen` je v nastavení dvakrát.'],
  [/"(.+?)" directive is duplicate/, (match) => `Direktiva \`${match[1]}\` smí být v jednom bloku jen jednou.`],
  [/invalid number of arguments in "(.+?)"/, (match) => `U \`${match[1]}\` je jiný počet slov, než nginx čeká. Často za to může chybějící středník, takže se k ní přilepil další řádek.`],
  [/balancing method does not support parameter "backup"/, 'S `ip_hash` nejde použít `backup`. Jedno z toho musí pryč.'],
  [/invalid server name or wildcard "(.+?)"/, (match) => `Jméno \`${match[1]}\` v \`server_name\` je napsané špatně, nejspíš jsou v něm dvě tečky za sebou.`],
  [/invalid variable name/, 'Za znakem `$` má být hned jméno proměnné, třeba `$host`.'],
  [/unknown "(.+?)" variable/, (match) => `Proměnnou \`$${match[1]}\` nginx nezná, nejspíš překlep.`],
  [/no servers (?:are inside|in) upstream/, 'Skupina potřebuje aspoň jeden obyčejný server. Samá záloha nestačí.'],
  [/open\(\) "(.+?)" failed \(2/, (match) => `Soubor \`${match[1]}\` neexistuje.`],
];
function meaning(error) {
  const at = /in (\/\S+):(\d+)$/.exec(error);
  const where = at ? ` Soubor \`${at[1]}\`, řádek ${at[2]}.` : '';
  for (const [pattern, text] of MEANINGS) {
    const match = pattern.exec(error);
    if (match) return `${typeof text === 'function' ? text(match) : text}${where}`;
  }
  return `Nastavení má chybu: \`${error}\`.`;
}
/** Co brání tomu, aby platilo, co má hráč v souborech. Null, když nginx běží s nimi. */
function trouble(S) {
  const { error } = draft(lb(S));
  const on = running(lb(S), 'nginx');
  if (error) return `${meaning(error)} ${on ? 'Nginx zatím běží s předchozím nastavením.' : 'Nginx teď neběží a s touhle chybou ani nenaskočí. Po opravě ho pusť: `sudo systemctl start nginx`.'}`;
  if (!on) return 'Nginx na lb-01 neběží, takže se na hru nikdo nedostane. Spustíš ho tam: `sudo systemctl start nginx`.';
  return settled(S) ? null : 'Soubor je v pořádku, ale nginx pořád běží se starým nastavením. Načti ho na lb-01: `sudo systemctl reload nginx`.';
}
const ERRORS = [
  [/open\(\) "\/run\/nginx\.pid" failed \(13|kill\(\d+, 1\) failed/, 'Nastavení nginxu smí zkoušet a načítat jen root. Dej před příkaz `sudo`.'],
  [/Failed to \w+ \S+: .*authentication/, 'Služby smí ovládat jen root. Dej před `systemctl` slovo `sudo`.'],
  [/Job type reload is not applicable/, 'Tahle služba neumí načíst nastavení za běhu. Umí jen `start`, `stop` a `restart`.'],
  [/Permission denied.*nginx|nginx\/\w+\.log: Permission denied/, 'Logy nginxu obyčejný uživatel číst nesmí. Dej před příkaz `sudo`.'],
  [/curl: \(7\) Failed to connect to (\S+) port (\d+)/, (match) => `Na \`${match[1]}\` port ${match[2]} se nejde připojit. Buď v síti takový stroj není a v adrese je překlep, nebo stroj běží a na tomhle portu nic neposlouchá. Zkontroluj adresu, port a jestli služba běží.`],
  [/bash: (syntax error|unexpected EOF)/, 'Bash tomu řádku nerozumí a nic z něj nepustil. Nejspíš chybí nebo přebývá `;`, `do`, `done` nebo uvozovka. Porovnej ho s příkazem v kroku.'],
  [/curl: \(3\) URL rejected: Port number/, 'Za druhou dvojtečkou v adrese má být jen číslo portu, třeba `:8080`. Něco dalšího se k němu přilepilo.'],
  [/curl: \([13]\)/, 'Adresa je napsaná špatně a `curl` se nikoho ani nezeptal. Má tvar `http://jméno:port/cesta`, bez mezer a čárek.'],
  [/curl: \(28\) Operation timed out/, 'Odpověď nepřišla dřív, než vypršel čas, který jsi dal přes `-m`. Dej víc, nebo volbu vynech.'],
  [/curl: \(28\) Failed to connect to 10\./, 'Adresy 10.0.0.x platí jen uvnitř sítě serverů. Z notebooku se na ně nedostaneš, přihlas se nejdřív na lb-01.'],
  [/curl: \(28\)/, 'Na téhle adrese nikdo neodpovídá. Zkontroluj, jestli v ní není překlep.'],
  [/curl: \(6\) Could not resolve host: (\S+)/, (match) => `Jméno \`${match[1]}\` nikdo nezná. Zkontroluj překlepy. Zkratky z ~/.ssh/config zná jen SSH.`],
  [/502 Bad Gateway|^502$/m, `Balancer běží, ale žádný web za ním mu neodpověděl. Proč, je na konci logu na lb-01: \`sudo tail -n 5 ${LOGS.error}\`.`],
  [/504 Gateway Time-out|^504$/m, `Balancer celou minutu čekal na server, který vůbec neodpovídá. Nejspíš je v nastavení adresa, která vede mimo vnitřní síť. Která, je na konci logu na lb-01: \`sudo tail -n 5 ${LOGS.error}\`.`],
  [/\(110: Connection timed out\)/, 'Na adrese z konce řádku, za slovem `upstream`, vůbec nikdo neodpovídá. Nejspíš je v ní překlep a vede mimo vnitřní síť.'],
];

const intact = (S) => Object.keys(S.hosts).every((name) => name === 'notebook' || vfs.textAt(S.hosts.notebook.fs, `${HOME}/.ssh/config`)?.includes(`Host ${name}`)) && S.hosts.notebook.fs[`${HOME}/.ssh/id_ed25519`];
function advice(S, step, output) {
  if (here(S) === 'notebook' && !intact(S) && /Could not resolve hostname|Permission denied \(publickey|Bad (owner|configuration)/.test(output)) return 'Klíč nebo zkratky v `~/.ssh` na notebooku nejsou jako na začátku a bez nich se na servery nedostaneš. Vrať se tlačítkem „Od začátku“.';
  const alias = here(S) !== 'notebook' && /Could not resolve hostname (\S+?):/.exec(output)?.[1];
  if (alias && S.hosts[alias]) return `Zkratku \`${alias}\` zná jen notebook a ty jsi na ${here(S)}. Napiš to v okně, kde jsi na notebooku, nebo se nejdřív odhlas přes \`exit\`.`;
  // Příkaz se ani nedostal k nginxu: chybí sudo, je v něm překlep, nebo je na špatném stroji.
  if (/sudo|command not found|syntax error near|unexpected EOF|No such file|curl: \((1|3|6|28)\)|Permission denied|authentication required/i.test(output.replace(/^.*\[emerg\](?!.*\(13:).*$/gm, ''))) return explain(output, ERRORS);
  // V kroku se `loose` se má soubor lišit od běžícího nastavení, s `loose: 'off'` má nginx dokonce stát.
  const told = (step.loose ? null : trouble(S)) ?? asleep(S, step) ?? (S.course.lesson === l1.id ? null : unserved(S)) ?? step.advice?.(S, output) ?? (step.loose === 'off' || running(lb(S), 'nginx') ? null : trouble(S));
  const stray = step.file && Object.keys(lb(S).fs).find((path) => vfs.parent(path) === CONF && path.endsWith('.conf') && path !== FILE && lb(S).fs[path].t === 'f');
  return told && stray ? `${told} Ve složce je navíc soubor \`${stray}\`${vfs.base(stray).startsWith('.') ? ', ale nginx ho nečte: vzor `*.conf` soubory s tečkou na začátku vynechává' : ' a nginx ho čte taky'}. Jestli vznikl překlepem ve jméně, patří jeho obsah do \`${FILE}\`.` : told;
}
/** Web, který stojí, i když ho žádný krok lekce zastavit nenechal. Úkol, ve kterém se weby zastavují nebo pouštějí, si to řekne sám. */
function asleep(S, step) {
  const stopped = new Set();
  const { steps } = LOAD_BALANCER_COURSE.lessons.find(({ id }) => id === S.course.lesson);
  for (const [, name, verb] of steps.slice(0, S.course.step + 1).map(({ command }) => command).join('\n').matchAll(/(web-0\d) sudo systemctl (stop|start)/g)) stopped[verb === 'stop' ? 'add' : 'delete'](name);
  const down = step.help?.some(([code]) => code.includes('krypta-web')) ? null : websOf(S).find((one) => !running(one, 'web') && !stopped.has(one.name));
  return down ? `Na ${down.name} neběží web hry a tenhle krok s ním počítá. Pusť ho z notebooku: \`ssh ${down.name} sudo systemctl start krypta-web\`.` : null;
}

// ---------------------------------------------------------------- úkoly

/** Volné jméno, pod kterým zůstane soubor hráče vedle. Obsazené přeskočí, i kdyby v něm bylo totéž. */
function aside(fs, path) {
  for (let n = 1; ; n += 1) {
    const name = `${path}.moje${n > 1 ? n : ''}`;
    if (!fs[name]) return name;
  }
}
/**
 * Závěrečný úkol začíná s tímhle nastavením a se všemi weby v provozu. `before` je, co mají v souboru kroky lekce.
 * Co si hráč v nastavení napsal jinak, zůstane vedle s koncovkou .moje, kterou nginx nečte.
 */
function plant(S, before, text, others = {}) {
  const host = lb(S);
  const kept = [];
  const wanted = { [MAIN]: MAIN_TEXT, [FILE]: text, ...others };
  for (const path of Object.keys(host.fs).filter((one) => one === MAIN || (vfs.parent(one) === CONF && one.endsWith('.conf')))) {
    if (host.fs[path].t === 'f' && [wanted[path], path === FILE ? before : null].includes(host.fs[path].c)) delete host.fs[path];
    else { kept.push(aside(host.fs, path)); vfs.move(host.fs, path, kept.at(-1), 'root'); } // složku i s tím, co v ní je
  }
  Object.assign(host.fs, { [MAIN]: vfs.file(MAIN_TEXT), [FILE]: vfs.file(text) });
  for (const one of websOf(S)) startSite(S, one);
  launch(S, host);
  for (const [path, content] of Object.entries(others)) host.fs[path] = vfs.file(content); // tohle nginx ještě nenačetl
  return kept.length ? `Úkol má vlastní nastavení nginxu. To tvoje zůstalo vedle: ${kept.join(', ')}.` : null;
}
const LIVE = { text: 'nginx běží přesně s tím, co je v souborech, takže to přežije i restart.', check: settled };
const LOGIN = {
  id: 'na-balancer', title: 'Přihlas se na lb-01', on: 'notebook', command: 'ssh lb-01', parts: [['lb-01', `zkratka z ~/.ssh/config, vede na ${LB}`]],
  check: (S) => here(S) === 'lb-01', shows: [(S) => here(S) === 'lb-01'], done: 'jsi přihlášený na lb-01',
  link: ['nginx: co je kde v nastavení', docs('beginners_guide', 'conf_structure')],
};
const LOG = `sudo tail -n 1 ${LOGS.error}`;

// ---------------------------------------------------------------- lekce 1

const EMPTY = site(['return 200 "Tady lb-01. Za mnou zatím nikdo není.\\n"']);
const L1 = site([`proxy_pass http://${ip(1)}:8080`]);
const l1 = {
  id: 'jedny-dvere', title: 'Jedny dveře pro všechny', about: 'K čemu je balancer, co dělá proxy_pass a proč se nastavení nejdřív zkouší.',
  setup: `Web hry Krypta běží na serveru web-01 a brzo nebude stačit. Než přidáš další servery, postavíš před ně balancer lb-01. Jméno \`${PLAY}\` už na něj vede.`,
  world: (seed) => world(seed, EMPTY),
  steps: [
    {
      id: 'kdo-otevre', title: 'Podívej se, kdo otevře', on: 'notebook',
      why: 'Load balancer je server, který sám žádnou hru nemá. Přijme požadavek hráče a předá ho některému serveru za sebou. Hráči tak znají jednu adresu a ty můžeš servery za ní přidávat, opravovat a vypínat.',
      command: `curl http://${PLAY}`, parts: [['curl', 'pošle požadavek a vypíše odpověď'], [`http://${PLAY}`, `jméno hry, vede na balancer ${LB}`]],
      check: (S) => seen(S, 'notebook', 'Tady lb-01.'), shows: ['Tady lb-01.'], done: 'ozval se lb-01',
      result: 'Odpověděl sám lb-01. Běží na něm program nginx, ale zatím neví, že za sebou má nějaké servery.',
      link: ['nginx: rozdělování provozu', docs('http/load_balancing')],
    },
    {
      id: 'zvenku-zavreno', title: 'Zkus balancer obejít', on: 'notebook',
      why: `Na web-01 hra běží na portu 8080. Poslouchá ale jen na jeho vnitřní adrese \`${ip(1)}\`, kterou vidí jen ostatní servery. Zkus se tam dostat přes veřejnou.`,
      command: 'curl http://203.0.113.11:8080', parts: [['203.0.113.11', 'veřejná adresa web-01'], [':8080', 'port, na kterém web hry běží']],
      check: (S) => seen(S, 'notebook', 'curl: (7) Failed to connect to 203.0.113.11 port 8080'), shows: ['curl: (7)'], done: 'web-01 tě zvenku odmítl',
      result: '`Couldn\'t connect to server` a číslo 7: nepovedlo se připojit. Stroj tam je, ale na téhle adrese a portu nikdo neposlouchá, a tak to má být. Kdyby web šel obejít, balancer by neměl přehled, kdo na něj chodí.',
      link: ['curl(1): návratové kódy', `${CURL}#7`],
    },
    { ...LOGIN, why: 'Balancer se nastavuje přímo na serveru lb-01. Přihlas se na něj.', result: 'Jsi na balanceru. Odtud vidíš i na vnitřní síť, ve které jsou weby.' },
    {
      id: 'zevnitr', title: 'Zeptej se webu zevnitř', on: 'lb-01',
      why: 'lb-01 je ve stejné vnitřní síti jako weby, takže na ně dosáhne. Než cokoliv nastavíš, ověř, že web odtud opravdu odpovídá. Jinak bys pak hledal chybu v nginxu, který za ni nemůže.',
      command: `curl http://${ip(1)}:8080`, parts: [[ip(1), 'vnitřní adresa web-01'], [':8080', 'port webu']],
      check: (S) => seen(S, 'lb-01', 'Tady web-01.'), shows: ['Tady web-01.'], done: 'web-01 zevnitř odpověděl',
      result: 'Web běží a balancer na něj vidí. Zbývá mu to říct.',
      link: ['nginx: jednoduchý proxy server', docs('beginners_guide', 'proxy')],
    },
    {
      id: 'precti', title: 'Přečti si nastavení', on: 'lb-01',
      why: `Hlavní soubor \`${MAIN}\` si sám načte všechno, co v \`${CONF}\` končí na \`.conf\` a nezačíná tečkou. Každý web tak může mít vlastní soubor.`,
      command: `cat ${FILE}`, parts: [[FILE, 'nastavení webu hry']],
      check: (S) => (S.facts[`read:lb-01:${FILE}`] ?? '').includes('server_name'), shows: ['listen 80;', `server_name ${PLAY};`, 'location / {'], done: 'víš, co nginx o webu hry ví',
      result: 'Blok `server` je jeden web. `listen` říká, na jakém portu poslouchá, `server_name`, pro jaké jméno platí. `location /` platí pro všechny cesty, které začínají lomítkem, tedy pro každou. Uvnitř je zatím jen `return`: hotová odpověď, kterou nginx vrátí sám.',
      link: ['nginx: jak se hledá správný server', docs('http/request_processing')],
    },
    {
      id: 'predej', title: 'Předej požadavky webu', on: 'lb-01', loose: true,
      why: 'Direktiva `proxy_pass` řekne nginxu, ať požadavek pošle dál a odpověď vrátí hráči. Takovému prostředníkovi se říká reverzní proxy. Řádek s `return` nahraď tímhle.',
      command: `sudo nano ${FILE}`, file: [FILE, L1], parts: [['sudo nano', 'otevře soubor v editoru jako root'], [`proxy_pass http://${ip(1)}:8080;`, 'kam požadavky posílat; každá direktiva končí středníkem']],
      check(S) { const conf = draft(lb(S)); const { by } = probeDraft(S, PLAY); return !conf.error && by === 'web-01'; }, shows: [], done: 'v souboru je proxy_pass na web-01',
      result: 'Soubor je uložený. Nginx o tom ale zatím neví, nastavení čte jen při startu a když mu o to řekneš.',
      link: ['nginx: proxy_pass', proxy('proxy_pass')],
      advice(S) {
        const conf = draft(lb(S));
        if (conf.error) return meaning(conf.error);
        return conf.sites.some(({ places }) => places.some(({ pass }) => pass)) ? `Soubor je v pořádku, ale na \`${PLAY}\` by podle něj neodpověděl web-01. Zkontroluj adresu \`${ip(1)}\` a port 8080.` : 'V bloku `location /` ještě chybí `proxy_pass`. Vlož ho místo řádku s `return`.';
      },
    },
    {
      id: 'zkouska', title: 'Nech si nastavení zkontrolovat', on: 'lb-01', loose: true,
      why: 'Překlep v nastavení umí shodit celou hru, protože přes balancer jde všechno. Proto se každá změna nejdřív zkouší nanečisto.',
      command: 'sudo nginx -t', parts: [['-t', 'jen přečti a zkontroluj nastavení na disku, běžícího nginxu se nedotkni']],
      check: (S) => !draft(lb(S)).error && tested(S, 'is successful'), shows: ['syntax is ok', 'test is successful'], done: 'nginx nastavení schválil',
      result: '`syntax is ok`: soubory jdou přečíst. `test is successful`: nginx v nich nenašel chybu. Jestli web za ním opravdu běží, tahle zkouška nezjišťuje.',
      link: ['nginx: volby příkazové řádky', docs('switches')],
      advice: (S) => { const { error } = draft(lb(S)); return error ? meaning(error) : null; },
    },
    {
      id: 'nacti', title: 'Načti nové nastavení', on: 'lb-01',
      why: 'Při `reload` nginx spustí nové procesy s novým nastavením a ty staré nechá dokončit, co mají rozdělané. Nikomu se nic nepřeruší. `restart` by nginx nejdřív vypnul.',
      command: 'sudo systemctl reload nginx', parts: [['reload', 'načti nastavení za běhu'], ['nginx', 'jméno služby']],
      check: (S) => settled(S) && tally(S, 1)['web-01'] === 1, shows: [], done: 'nginx běží s novým nastavením',
      result: 'Žádný výpis je dobrá zpráva. Kdyby v souborech byla chyba, `systemctl` by to napsal.',
      link: RELOAD_LINK,
    },
    {
      id: 'pres-dvere', title: 'Projdi dveřmi jako hráč',
      why: 'Ověřuj vždycky odtud, odkud chodí hráči. Že to jde z balanceru, neznamená, že to jde zvenku.',
      command: `exit\ncurl http://${PLAY}`, parts: [['exit', 'zpátky na notebook'], [`http://${PLAY}`, 'stejné jméno jako na začátku']],
      check: (S) => seen(S, 'notebook', 'Tady web-01.'), shows: ['Tady web-01.'], done: 'přes balancer odpověděl web-01',
      result: 'Ptal ses pořád stejné adresy, a přitom odpověděl web-01. Ty jsi mluvil jen s balancerem, on se zeptal webu a odpověď ti předal.',
      link: ['nginx: jednoduchý proxy server', docs('beginners_guide', 'proxy')],
    },
    {
      id: 'sam', title: 'Teď sám: druhé jméno za stejnými dveřmi', begin: (S) => plant(S, L1, L1),
      why: `Na serveru web-02 se rozjel chat pro hráče, na vnitřní adrese \`${ip(2)}\` a taky na portu 8080. Jméno \`${CHAT}\` už vede na lb-01. Zařiď, aby na něj odpovídal web-02 a hra zůstala, kde je.`,
      goals: [
        { text: `Na ${CHAT} odpovídá web-02.`, check: (S) => same(tally(S, 3, CHAT), { 'web-02': 3 }) },
        { text: `Na ${PLAY} pořád odpovídá web-01.`, check: (S) => same(tally(S, 3), { 'web-01': 3 }) },
        LIVE,
      ],
      help: [
        ['ssh lb-01', 'Zpátky na balancer.'], [`sudo nano ${FILE}`, `Pod první blok server přidej druhý, s jiným jménem a jinou adresou. V souboru má být:\n${L1}\n${site([`proxy_pass http://${ip(2)}:8080`], CHAT)}`],
        [LOAD, 'Kontrola a načtení. `&&` pustí druhý příkaz, jen když ten první dopadl dobře.'], [`curl http://${CHAT}`, 'Ozve se web-02.'], [`curl http://${PLAY}`, 'A tady dál web-01.'],
      ],
      result: 'Jeden nginx na jednom portu obslouží víc webů. Podle jména v požadavku vybere správný blok `server`. Kdyby se jméno nehodilo k žádnému, vezme ten první.',
      link: ['nginx: jak se hledá správný server', docs('http/request_processing')],
      advice(S) {
        const [chat, play] = [tally(S, 1, CHAT), tally(S, 1)];
        if (!play['web-01']) return `Na \`${PLAY}\` už neodpovídá web-01. Původní blok \`server\` má zůstat, jak byl, nový patří až pod něj.`;
        return !knows(S, CHAT) ? `Pro \`${CHAT}\` nginx nemá vlastní blok, a tak použil první, který našel. Přidej druhý blok \`server\` se \`server_name ${CHAT};\`.` : chat['web-02'] ? null : unserved(S, CHAT) ?? `Pro \`${CHAT}\` už blok máš, ale web-02 z něj neodpověděl. Zkontroluj adresu \`${ip(2)}\` a port 8080, za ním už nic nepatří.`;
      },
    },
  ],
  summary: ['Balancer přijme požadavek hráče a předá ho serveru za sebou. Hráči znají jen jeho adresu.', '`proxy_pass` říká, kam požadavek poslat. `server_name` vybírá, kterého webu se to týká.', 'Po každé změně `sudo nginx -t` a teprve potom `sudo systemctl reload nginx`.'],
};
/** Co by na jméno odpovědělo nastavení, které je teď v souborech, kdyby se načetlo. */
function probeDraft(S, name) {
  const W = { ...S, hosts: structuredClone(S.hosts) };
  return draft(lb(W)).error ? {} : (launch(W, lb(W)), probe(W, 'notebook', name)[0]);
}

// ---------------------------------------------------------------- lekce 2

const PAIR = pool({ 1: '', 2: '' });
const TYPO = PAIR.replace(`${ip(2)}:8080;`, `${ip(2)}:8080`);
const TRIO = pool({ 1: '', 2: '', 3: '' });
const MAPA_BAD = site(['proxy_pas http://krypta'], MAPA);
const PAIRED = { 'web-01': 1, 'web-02': 1 };
const THREE = { ...PAIRED, 'web-03': 1 };
const halves = (S) => !skewed(S, PAIRED);
const uneven = (S) => (halves(S) ? 'Nginx už běží správně. Ještě si nech nastavení zkontrolovat: `sudo nginx -t`.' : `${skewed(S, PAIRED)} Ve skupině mají být \`${ip(1)}:8080\` a \`${ip(2)}:8080\`, každý jednou a bez dalších voleb.`);
const l2 = {
  id: 'skupina-serveru', title: 'Skupina serverů', about: 'Blok upstream, střídání popořadě, nginx -t a co udělá reload s chybou v souboru.',
  setup: 'web-01 nestíhá. Vedle něj už běží web-02 se stejnou hrou, jen na něj zatím nikdo nechodí. Oba servery dáš do jedné skupiny a balancer mezi ně hráče rozdělí.',
  world: (seed) => world(seed, L1, { webs: 3 }),
  steps: [
    { ...LOGIN, why: 'Skupina se zakládá v nastavení balanceru, tak se na něj přihlas.', result: 'Jsi na lb-01. Nastavení hry je pořád ve stejném souboru jako minule.', link: ['nginx: rozdělování provozu', docs('http/load_balancing')] },
    {
      id: 'skupina', title: 'Udělej ze dvou serverů skupinu', on: 'lb-01', loose: true,
      why: 'Blok `upstream` pojmenuje skupinu serverů. `proxy_pass` potom místo jedné adresy ukáže na její jméno. Skupina se tu jmenuje `krypta`, ale může se jmenovat jakkoliv.',
      command: `sudo nano ${FILE}`, file: [FILE, PAIR], parts: [['upstream krypta { }', 'skupina se jménem krypta, stojí mimo blok server'], [`server ${ip(1)}:8080;`, 'jeden server ze skupiny; tohle slovo má uvnitř upstream jiný význam než venku'], ['proxy_pass http://krypta;', 'posílej do skupiny; port je u serverů, sem nepatří']],
      check: (S) => group(S, draft(lb(S))).length >= 2 && [1, 2].every((n) => member(S, n, draft(lb(S)))?.port === 8080), shows: [], done: 'v souboru je skupina krypta s oběma servery',
      result: 'Nastavení na disku je hotové. Schválně ho ještě nenačítej.',
      link: ['nginx: upstream', upstream('upstream')],
      advice(S) {
        const { error } = draft(lb(S));
        if (error) return meaning(error);
        const pass = pooled(draft(lb(S)), PLAY);
        return pass?.direct ? '`proxy_pass` pořád ukazuje na jeden server. Napiš tam jméno skupiny: `proxy_pass http://krypta;`.' : `Ve skupině mají být \`${ip(1)}:8080\` a \`${ip(2)}:8080\`, každý na vlastním řádku se slovem \`server\`.`;
      },
    },
    {
      id: 'soubor-neni-vse', title: 'Zkus, jestli už to platí', on: 'lb-01', loose: true,
      why: 'Tohle plete každého: soubor je změněný, ale nginx ho čte jen při startu a při `reload`. Smyčka `for` pošle čtyři požadavky za sebou.',
      command: loop(4), parts: [['for i in 1 2 3 4; do … done', 'zopakuj příkaz čtyřikrát'], ['-s', 'potichu, bez průběhu stahování']],
      check: (S) => seen(S, 'lb-01', 'Tady web-01.'), shows: ['Tady web-01.\nTady web-01.\nTady web-01.\nTady web-01.'], done: 'víš, že běží ještě staré nastavení',
      result: 'Čtyřikrát web-01. Nginx pořád jede podle toho, co načetl naposledy. Až bude někdy „změna v souboru nic nedělat“, začni touhle otázkou.',
      link: RELOAD_LINK,
    },
    {
      id: 'zkus-a-nacti', title: 'Zkontroluj a načti', on: 'lb-01',
      why: 'Kontrola a načtení patří k sobě, tak je napiš na jeden řádek. `&&` pustí druhý příkaz, jen když první uspěl.',
      command: LOAD, parts: [['sudo nginx -t', 'kontrola nastavení na disku'], ['&&', 'pokračuj, jen když to dopadlo dobře'], ['sudo systemctl reload nginx', 'načtení za běhu']],
      check: (S) => settled(S) && halves(S), shows: ['test is successful'], done: 'nginx běží se skupinou', advice: uneven,
      result: 'Tenhle řádek si zapamatuj, budeš ho psát po každé změně.',
      link: RELOAD_LINK,
    },
    {
      id: 'stridani', title: 'Sleduj střídání', on: 'lb-01',
      why: 'Bez dalšího nastavení nginx servery střídá popořadě. Anglicky se tomu říká round robin.',
      command: loop(4), parts: [['curl -s', 'stejný dotaz jako předtím, jen čtyřikrát']],
      check: (S) => seen(S, 'lb-01', 'Tady web-01.', 'Tady web-02.'), shows: ['Tady web-01.', 'Tady web-02.'], done: 'odpověděly oba servery',
      result: 'web-01, web-02 a zase od začátku. Tenhle nginx má jeden pracovní proces, `worker_processes 1`. V provozu jich bývá tolik, kolik má stroj jader, a každý si počítá pořadí sám, takže střídání nevypadá takhle pravidelně. Sjednotí to direktiva `zone`.',
      link: ['nginx: způsoby rozdělování', docs('http/load_balancing', 'nginx_load_balancing_methods')],
    },
    {
      id: 'schvalna-chyba', title: 'Udělej schválně chybu', on: 'lb-01', loose: true,
      why: 'Nejčastější chyba v nginxu je zapomenutý středník. Vyzkoušej si ji teď, když o nic nejde. V editoru smaž středník za druhým serverem.',
      command: `sudo nano ${FILE}`, file: [FILE, TYPO], parts: [[`server ${ip(2)}:8080`, 'řádek, kterému teď chybí středník']],
      check: (S) => Boolean(draft(lb(S)).error), shows: [], done: 'v souboru je chyba, nginx ji zatím nečetl',
      result: 'Uloženo. Hra jede dál, protože nginx má v paměti předchozí nastavení.',
      link: ['nginx: jak je soubor postavený', docs('beginners_guide', 'conf_structure')],
      advice: () => 'Soubor je pořád v pořádku. Smaž v něm středník za druhým serverem a ulož ho.',
    },
    {
      id: 'co-rekne-kontrola', title: 'Přečti si, co kontrola našla', on: 'lb-01', loose: true,
      why: 'Hláška říká soubor i řádek. Řádek je ale místo, kde si nginx chyby všiml, ne kde vznikla.',
      command: 'sudo nginx -t', parts: [['-t', 'zkontroluj nastavení na disku']],
      check: (S) => Boolean(draft(lb(S)).error) && tested(S, 'failed'), shows: ['unexpected "}"', 'krypta.conf:4', 'test failed'], done: 'viděl jsi, jak nginx chybu hlásí',
      result: 'Nginx se zastavil na řádku 4 u závorky `}`. Tu nečekal, protože předchozí příkaz ještě neskončil. Středník chybí o řádek výš. Když ti řádek z hlášky připadá v pořádku, podívej se nad něj.',
      link: ['nginx: volby příkazové řádky', docs('switches')],
      advice: (S) => (draft(lb(S)).error ? null : 'Soubor je teď bez chyby. Smaž v něm znovu středník za druhým serverem, ať je na co koukat.'),
    },
    {
      id: 'reload-s-chybou', title: 'Načti chybu schválně', on: 'lb-01', loose: true,
      why: 'Co se stane, když kontrolu vynecháš? Zkus nastavení načíst a hned potom se zeptej hry.',
      command: `sudo systemctl reload nginx\ncurl http://${PLAY}`, parts: [['reload', 'nginx si nastavení nejdřív sám zkontroluje'], ['curl', 'ověří, jestli hra pořád odpovídá']],
      check: (S) => refusedReload(S) && given(S, 'lb-01').length > 0 && seen(S, 'lb-01', 'Tady web-0'), shows: ['Tady web-0'], done: 'načtení selhalo a hra jede dál',
      result: '`Job for nginx.service failed`: nové nastavení nginx odmítl a nechal běžet staré, takže hráči nic nepoznali. S `restart` by to dopadlo hůř: nginx by se vypnul a s chybou už nenaběhl.',
      link: RELOAD_LINK,
      advice(S) {
        if (!running(lb(S), 'nginx')) return `Nginx teď neběží a s chybou v souboru nenaběhne. Oprav ho v \`${FILE}\` a pusť \`sudo systemctl start nginx\`. Přesně proto se používá \`reload\` a ne \`restart\`. Potom chybu udělej znovu, nebo otevři lekci od začátku.`;
        if (!draft(lb(S)).error) return 'Soubor je teď bez chyby, takže se načetl. Smaž v něm znovu středník za druhým serverem a zkus to ještě jednou.';
        return refusedReload(S) ? 'Načtení selhalo, jak mělo. Ještě se zeptej hry, jestli jede.' : 'Chyba v souboru je. Teď zkus nastavení načíst bez kontroly, jen `sudo systemctl reload nginx`.';
      },
    },
    {
      id: 'oprava', title: 'Chybu oprav', on: 'lb-01',
      why: 'Vrať středník za druhý server a celé to zkontroluj a načti. Nerozbitý soubor nech po sobě vždycky: jinak nginx nenaběhne po příštím restartu stroje, klidně až za měsíc.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, PAIR], parts: [['sudo nano', 'otevři soubor a vrať středník'], [LOAD, 'kontrola a načtení na jednom řádku']],
      check: (S) => settled(S) && halves(S) && tested(S, 'is successful'), advice: uneven, shows: ['test is successful'], done: 'soubor je v pořádku a nginx s ním běží',
      result: 'Soubor a běžící nginx jsou zase zajedno.',
      link: ['nginx: volby příkazové řádky', docs('switches')],
    },
    {
      id: 'sam', title: 'Teď sám: třetí server a cizí překlep', begin: (S) => plant(S, PAIR, PAIR, { [MAPA_FILE]: MAPA_BAD }),
      why: `Přibyl server web-03 s adresou \`${ip(3)}\`, hra na něm běží na portu 8080. Kolega mezitím přidal soubor \`${MAPA_FILE}\` pro jméno \`${MAPA}\`, které má jít do stejné skupiny. Načíst se mu to prý nepovedlo a šel domů.`,
      goals: [
        { text: `Na ${PLAY} se rovnoměrně střídají web-01, web-02 a web-03.`, check: (S) => !skewed(S, THREE) },
        { text: `Nginx zná i jméno ${MAPA} a posílá ho do stejné skupiny jako hru.`, check: (S) => knows(S, MAPA) && pooled(loaded(lb(S)), MAPA)?.name === pooled(loaded(lb(S)), PLAY)?.name && !skewed(S, THREE, MAPA) },
        LIVE,
      ],
      help: [
        ['sudo nginx -t', 'Na lb-01. Řekne, ve kterém souboru a na kterém řádku je chyba.'], [`sudo nano ${MAPA_FILE}`, `V \`proxy_pass\` chybí jedno s. V souboru má být:\n${site(['proxy_pass http://krypta'], MAPA)}`],
        [`sudo nano ${FILE}`, `Do skupiny přidej třetí server. V souboru má být:\n${TRIO}`], [LOAD, 'Kontrola a načtení.'], [loop(6), 'Každý web dvakrát.'],
      ],
      result: 'Nginx čte všechny soubory dohromady, takže chyba v jednom zablokuje načtení i těm ostatním. `nginx -t` ti řekne, ve kterém je.',
      link: ['nginx: server ve skupině', upstream('server')],
      advice(S) {
        if (!member(S, 3)) return `Ve skupině ještě není web-03. Přidej ho do \`${FILE}\` stejně jako ty dva předchozí.`;
        const wrong = skewed(S, THREE);
        if (wrong) return `${wrong} Každý server má být ve skupině jednou, na portu 8080 a bez dalších voleb.`;
        if (!knows(S, MAPA)) return `Hra jede správně. Jméno \`${MAPA}\` ale nginx nemá v žádném \`server_name\`, a tak ho bere jako první web, který najde. Patří mu blok \`server\` v \`${MAPA_FILE}\`.`;
        return `Hra jede správně. \`${MAPA}\` má jít do stejné skupiny, tedy \`proxy_pass http://${pooled(loaded(lb(S)), PLAY).name};\`.`;
      },
    },
  ],
  summary: ['`upstream` je pojmenovaná skupina serverů a `proxy_pass http://jméno` do ní posílá. Nginx je střídá popořadě.', 'Změna v souboru platí až po `reload`. Když je v něm chyba, nginx zůstane u starého nastavení, ale `restart` by ho shodil.', 'Číslo řádku v chybě je místo, kde si nginx něčeho všiml. Chybějící středník bývá o řádek výš.'],
};

// ---------------------------------------------------------------- lekce 3

const TRIES = pool({ 1: 'max_fails=2 fail_timeout=30s', 2: 'max_fails=2 fail_timeout=30s' });
const WRONG = pool({ 1: '', 2: '', 3: '' }, { ports: { 1: 8081 } }).replace(`${ip(3)}:`, '10.0.0.31:');
/** Poslední dva řádky, kterými si balancer stěžoval na web-0`n`. */
const complaints = (S, n) => (lb(S).fs[LOGS.error]?.c ?? '').split('\n').filter((line) => line.includes('(111: Connection refused)') && line.includes(`${ip(n)}:8080`)).slice(-2);
const refused = (S, n) => log(S).split('\n').filter((line) => line.includes('(111: Connection refused)') && line.includes(`${ip(n)}:8080`)).length;
const l3 = {
  id: 'kdyz-server-spadne', title: 'Když server spadne', about: 'Co udělá nginx s mrtvým serverem, max_fails a fail_timeout, chyba 502 a kde ji hledat v logu.',
  setup: 'Skupina má dva servery. Jeden teď schválně vypneš a budeš se dívat, co uvidí hráč a co balancer. V okně 1 budeš na notebooku jako hráč, v okně 2 na lb-01 jako správce.',
  world: (seed) => world(seed, PAIR, { webs: 3 }),
  steps: [
    {
      id: 'vypni', title: 'Vypni jeden web', on: 'notebook', window: 1,
      why: 'Spadlou hru zahraješ tak, že její službu na web-01 zastavíš. Stroj poběží dál, jen na portu 8080 nikdo nebude poslouchat.',
      command: service(1, 'stop'), parts: [['ssh web-01', 'přihlas se, pusť jeden příkaz a zase se odhlas'], ['sudo systemctl stop krypta-web', 'zastav službu s webem hry']],
      check: (S) => !running(web(S, 1), 'web'), shows: [], done: 'web-01 neběží',
      result: 'Polovina skupiny je pryč. Balancer to ještě neví, nikdo mu nic neřekl.',
      link: ['systemctl(1): příkazy', 'https://manpages.ubuntu.com/manpages/noble/man1/systemctl.1.html#commands'],
    },
    {
      id: 'nikdo-nic', title: 'Dívej se očima hráče', on: 'notebook', window: 1,
      why: 'Střídání by teď mělo každého druhého hráče poslat na mrtvý server. Podívej se, jestli to opravdu udělá.',
      command: loop(4), parts: [['for i in 1 2 3 4; do … done', 'čtyři požadavky za sebou']],
      check: (S) => !running(web(S, 1), 'web') && seen(S, 'notebook', 'Tady web-02.') && (lb(S).fs[LOGS.error]?.c ?? '').includes(`${ip(1)}:8080`), shows: ['Tady web-02.\nTady web-02.\nTady web-02.\nTady web-02.'], done: 'odpovídá jen web-02 a žádná chyba',
      result: 'Čtyři odpovědi a žádná chyba. Nginx to na web-01 zkusil, spojení mu odmítl, a tak ten samý požadavek hned předal web-02. Hráč nic nepoznal. Zapsal si to ale do logu.',
      link: ['nginx: proxy_next_upstream', proxy('proxy_next_upstream')],
      advice: (S) => (running(web(S, 1), 'web') ? `web-01 zase běží. Zastav ho: \`${service(1, 'stop')}\`.` : null),
    },
    {
      id: 'log', title: 'Najdi to v logu', on: null, window: 2,
      why: `Nginx píše dva logy. V \`${LOGS.access}\` je každý požadavek, v \`${LOGS.error}\` to, co se nepovedlo. Přihlas se v druhém okně na balancer a podívej se na poslední řádek chyb.`,
      command: `ssh lb-01\n${LOG}`, parts: [['ssh lb-01', 'druhé okno je teď správce'], ['sudo', 'obyčejný uživatel log číst nesmí'], ['tail -n 1', 'poslední řádek souboru']],
      check: (S) => refused(S, 1) > 0, shows: ['connect() failed (111: Connection refused)', `http://${ip(1)}:8080/`], done: 'víš, jak vypadá odmítnuté spojení',
      result: `Čti ho od prostředka. \`connect() failed (111: Connection refused)\`: stroj žije, ale na portu nikdo neposlouchá. \`client\` je hráč, \`request\` co chtěl a \`upstream\` server, na kterém to selhalo, tady \`${ip(1)}:8080\`.`,
      link: ['nginx: error_log', docs('ngx_core_module', 'error_log')],
      advice: (S) => (here(S) === 'lb-01' && log(S) && refused(S, 1) === 0 && (lb(S).fs[LOGS.error]?.c ?? '').includes(`${ip(1)}:8080`) ? `Řádek o \`${ip(1)}\` v logu je, jen není poslední. Najdi ho: \`sudo grep ${ip(1)} ${LOGS.error}\`.` : null),
    },
    {
      id: 'kolik-pokusu', title: 'Nastav, kolik chyb je moc', on: 'lb-01', window: 2,
      why: 'Mrtvý server nginx nezkouší pořád dokola. Po `max_fails` chybách během doby `fail_timeout` mu dá pauzu, která trvá zase `fail_timeout`. Bez nastavení stačí jedna chyba a pauza je 10 vteřin. Na zkoušku dej oběma dvě chyby a 30 vteřin.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, TRIES], parts: [['max_fails=2', 'kolik neúspěšných pokusů server vyřadí'], ['fail_timeout=30s', 'za jak dlouho se pokusy počítají a jak dlouho trvá pauza']],
      check: (S) => settled(S) && [1, 2].every((n) => member(S, n)?.port === 8080 && member(S, n).max_fails === 2 && member(S, n).fail_timeout === 30), shows: ['test is successful'], done: 'nginx běží s max_fails=2 a fail_timeout=30s',
      result: 'Pauza je kompromis. Krátká znamená, že nginx mrtvý server zkouší často. Dlouhá zase, že na opravený server hráči čekají. Obyčejný nginx se ptá jen skutečnými požadavky hráčů, pravidelné zkoušky zdraví má až placená verze.',
      link: ['nginx: max_fails', upstream('max_fails')],
      advice: () => 'Oba servery ve skupině mají mít port 8080 a za ním `max_fails=2 fail_timeout=30s`, před středníkem a bez mezer kolem rovnítka.',
    },
    {
      id: 'dva-pokusy', title: 'Spočítej pokusy', on: 'lb-01', window: 2,
      why: 'Po `reload` začíná počítání chyb znovu. Pošli šest požadavků a podívej se, kolikrát to nginx na web-01 zkusil, než ho nechal být.',
      command: `${loop(6)}\nsudo tail -n 2 ${LOGS.error}`, parts: [['for i in 1 2 3 4 5 6; do … done', 'šest požadavků'], ['tail -n 2', 'poslední dva řádky logu']],
      check: (S) => complaints(S, 1).length === 2 && complaints(S, 1).every((line) => log(S).includes(line)) && lb(S).lb.peers[pooled(loaded(lb(S)), PLAY)?.name]?.some(({ fails }) => fails >= 2), shows: [(S, output) => (output.match(/Connection refused/g) ?? []).length === 2], done: 'v logu jsou dva pokusy o web-01',
      result: 'Šest požadavků, ale jen dva pokusy. Číslo za hvězdičkou je číslo spojení, takže vidíš, že to byly dva různé požadavky. Potom nginx web-01 na 30 vteřin vynechal. Až pauza skončí, zkusí ho znovu.',
      link: ['nginx: fail_timeout', upstream('fail_timeout')],
      advice: (S) => (running(web(S, 1), 'web') ? 'web-01 teď běží, takže není co počítat. Zastav ho z notebooku: `ssh web-01 sudo systemctl stop krypta-web`.' : 'Pošli těch šest požadavků a potom si vypiš konec logu.'),
    },
    {
      id: 'oba-dole', title: 'Vypni i druhý', on: 'notebook', window: 1,
      why: 'Teď to nejhorší: dole jsou oba. Balancer pořád běží, ale nemá komu požadavek předat. `curl -i` ukáže i hlavičky odpovědi.',
      command: `${service(2, 'stop')}\ncurl -i http://${PLAY}`, parts: [['ssh web-02 …', 'zastav web i na web-02'], ['-i', 'vypiš i hlavičky odpovědi']],
      check: (S) => ![1, 2].some((n) => running(web(S, n), 'web')) && seen(S, 'notebook', '502 Bad Gateway'), shows: ['HTTP/1.1 502 Bad Gateway', 'Server: nginx'], done: 'hráč dostal 502 Bad Gateway',
      result: '502 Bad Gateway neznamená, že je rozbitý balancer. Je to jeho omluva: já běžím, ale k serveru za mnou jsem se nedostal, nebo mi odpověděl nesmyslem. Poznáš to i podle hlavičky `Server: nginx`. Kdyby neběžel ani balancer, `curl` by napsal, že se nepřipojil.',
      link: ['RFC 9110: 502 Bad Gateway', 'https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6.3'],
      advice(S) {
        const up = [1, 2].find((n) => running(web(S, n), 'web'));
        return up ? `web-0${up} pořád běží, takže hra jede. Zastav ho: \`${service(up, 'stop')}\`.` : null;
      },
    },
    {
      id: 'nikdo-nezbyl', title: 'Přečti si druhou hlášku', on: 'lb-01', window: 2,
      why: 'Pošli pár požadavků do prázdna. Odpovědi zahoď, zajímá tě jen, co o nich balancer napíše, když už mají pauzu oba servery.',
      command: `${loop(4, '-s -o /dev/null')}\n${LOG}`, parts: [['-o /dev/null', 'odpověď nevypisuj, zahoď ji'], ['tail -n 1', 'poslední řádek logu']],
      check: (S) => log(S).includes('no live upstreams'), shows: ['no live upstreams while connecting to upstream'], done: 'znáš obě hlášky, které stojí za 502',
      result: '`no live upstreams`: všechny servery mají pauzu, takže to nginx na žádný ani nezkusil. Proč ji dostaly, na tomhle řádku není. Hledej výš řádky `connect() failed`, ty říkají příčinu i konkrétní server.',
      link: ['nginx: jak se hlídá zdraví serverů', docs('http/load_balancing', 'nginx_load_balancing_health_checks')],
      advice: (S) => ([1, 2].some((n) => running(web(S, n), 'web')) ? 'Některý web zase běží. Tahle hláška se objeví, až když jsou dole oba.' : null),
    },
    {
      id: 'zpet', title: 'Pusť weby a počkej na pauzu', on: 'notebook', window: 1,
      why: 'Webům stačí start. Jenže balancer má u obou ještě pauzu a do té doby se jich nezeptá. Proto po opravě někdy vidíš 502 ještě půl minuty.',
      command: `${service(1, 'start')}\n${service(2, 'start')}\nsleep 30\ncurl http://${PLAY}`, parts: [['systemctl start', 'pusť službu'], ['sleep 30', 'počkej, až vyprší `fail_timeout`'], ['curl', 'zeptej se jako hráč']],
      check: (S) => [1, 2].every((n) => running(web(S, n), 'web')) && seen(S, 'notebook', 'Tady web-0'), shows: ['Tady web-0'], done: 'hra zase odpovídá',
      result: 'Balancer si serverů všiml sám, nemusel jsi v něm nic měnit. Kdybys nechtěl čekat, pauzy zruší i `reload`, protože nové procesy začínají počítat od nuly.',
      link: ['nginx: fail_timeout', upstream('fail_timeout')],
      advice: (S) => { const down = [1, 2].find((n) => !running(web(S, n), 'web')); return down ? `web-0${down} ještě neběží: \`${service(down, 'start')}\`.` : seen(S, 'notebook', '502') ? 'Servery už běží, jen balancer u nich ještě má pauzu. Dej `sleep 30` a zkus to znovu.' : null; },
    },
    {
      id: 'sam', title: 'Teď sám: samé 502',
      begin(S) {
        const said = plant(S, TRIES, WRONG);
        stopSite(S, web(S, 2));
        return said;
      },
      why: `Je sobota ráno a \`${PLAY}\` vrací všem 502. Do skupiny měl v noci přibýt web-03 s adresou \`${ip(3)}\`. Kolega přitom měnil nastavení balanceru a něco dělal i na serverech. Na všech třech má hra běžet na portu 8080. Zjisti, co je špatně, a dej to do pořádku.`,
      goals: [
        { text: 'Na hru se rovnoměrně střídají web-01, web-02 a web-03 a nikdo nedostane chybu.', check: (S) => !skewed(S, THREE) },
        { text: 'Služba krypta-web běží na všech třech serverech.', check: (S) => [1, 2, 3].every((n) => running(web(S, n), 'web')) },
        LIVE,
      ],
      help: [
        [`ssh lb-01 'curl -s http://${PLAY} > /dev/null; sudo grep failed ${LOGS.error} | tail -n 3'`, 'V prvním okně. Poslední tři neúspěšná spojení. Dokud jsi nic neopravil, je tam každý server jednou: u web-01 je port 8081, web-02 odmítá spojení a 10.0.0.31 v síti není.'],
        [service(2, 'start'), 'V prvním okně. Na web-02 služba neběží.'],
        [`sudo nano ${FILE}`, `V druhém okně na lb-01. Oprav port u web-01 a adresu u web-03. V souboru má být:\n${TRIO}`], [LOAD, 'V druhém okně. Kontrola a načtení, zároveň zruší pauzy.'], [loop(6), 'V druhém okně. Každý web dvakrát.'],
      ],
      result: 'Za jednou chybou 502 byly tři různé příčiny a každou prozradil log: `111: Connection refused` znamená, že tam nikdo neposlouchá, tedy zastavená služba nebo špatný port. `113: No route to host` znamená, že na téhle adrese žádný stroj neběží.',
      link: ['nginx: jak se hlídá zdraví serverů', docs('http/load_balancing', 'nginx_load_balancing_health_checks')],
      advice(S) {
        const lines = [1, 2, 3].map((n) => ({ n, on: running(web(S, n), 'web'), at: member(S, n) }));
        const stopped = lines.find(({ on, at }) => !on && at?.port === 8080);
        if (stopped) return `Balancer má web-0${stopped.n} nastavený správně, ale ten spojení odmítá. Podívej se z notebooku přímo na něj: \`ssh web-0${stopped.n} systemctl status krypta-web\`. Když služba stojí, pusť ji.`;
        const wrong = lines.find(({ at }) => at && at.port !== 8080);
        if (wrong) return `Ve skupině je web-0${wrong.n} s portem ${wrong.at.port}. Na jakém portu opravdu poslouchá, ukáže \`ssh web-0${wrong.n} ss -tln\`.`;
        const lost = lines.find(({ at }) => !at);
        if (lost) return `Ve skupině není adresa \`${ip(lost.n)}\`, na které je web-0${lost.n}. Porovnej ji s tím, co je v \`${FILE}\` a v logu.`;
        const uneven = skewed(S, THREE);
        return uneven && `${uneven} Zkontroluj, jestli má každý server ve skupině jen jeden řádek a žádné zvláštní volby.`;
      },
    },
  ],
  summary: ['Když server spojení odmítne, nginx předá požadavek dalšímu. Po `max_fails` chybách ho na `fail_timeout` vynechá.', '502 posílá balancer: on běží, ale na server za ním se nedostal. Příčina je v `/var/log/nginx/error.log`.', '`111: Connection refused` je zastavená služba nebo špatný port, `113: No route to host` špatná adresa nebo vypnutý stroj. `no live upstreams` znamená, že nezbyl nikdo.'],
};

// ---------------------------------------------------------------- lekce 4

const RESTING = pool({ 1: 'down', 2: '', 3: '' });
const WEIGHTS = pool({ 1: '', 2: 'weight=2', 3: 'backup' });
const DOUBLE = { 'web-01': 2, 'web-03': 1 };
const FOUR = pool({ 1: 'weight=2', 2: 'down', 3: '', 4: 'backup' });
const l4 = {
  id: 'udrzba-bez-vypadku', title: 'Údržba bez výpadku', about: 'Jak server ohlášeně odstavit přes down, rozdělit provoz přes weight a mít zálohu přes backup.',
  setup: 'Všechny servery potřebují aktualizaci a restart. Hráči o tom nemají vědět. Okno 1 je zase notebook, okno 2 balancer.',
  world: (seed) => world(seed, TRIO, { webs: 4 }),
  steps: [
    { ...LOGIN, window: 2, why: 'Odstavuje se na balanceru, ne na webu. Přihlas se na něj v druhém okně a nech ho tam otevřený.', result: 'Druhé okno je správce na lb-01, první zůstává hráč na notebooku.', link: ['nginx: volby serveru ve skupině', upstream('server')] },
    {
      id: 'odstav', title: 'Odstav server dopředu', on: 'lb-01', window: 2,
      why: 'Kdybys web-01 prostě vypnul, nginx by na to přišel až na něčím požadavku. Navíc by se přerušily požadavky, které web-01 zrovna vyřizuje. Volba `down` ho vyřadí předem: nové požadavky na něj nejdou a rozdělané doběhnou.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, RESTING], parts: [[`server ${ip(1)}:8080 down;`, 'server ve skupině zůstává, jen na něj nic neposílej'], [LOAD, 'kontrola a načtení']],
      check: (S) => settled(S) && resting(S, 1) && ['web-02', 'web-03'].every((name) => tally(S, 6)[name]), shows: ['test is successful'], done: 'na web-01 už žádný požadavek nejde',
      result: 'Řádek by šel i smazat, ale takhle je vidět, že web-01 existuje a jen odpočívá. Vrátíš ho smazáním jednoho slova.',
      link: ['nginx: down', upstream('down')],
      advice: (S) => (!resting(S, 1) ? `Balancer s web-01 pořád počítá. Na konec jeho řádku, před středník, patří \`down\`.` : 'Odstavený má být jen web-01, web-02 a web-03 mají hráče obsluhovat dál.'),
    },
    {
      id: 'restart', title: 'Restartuj ho za provozu', on: 'notebook', window: 1,
      why: 'Teď si s web-01 můžeš dělat, co chceš. Restartuj celý stroj a podívej se, kdo hráče obsluhuje.',
      command: `ssh web-01 sudo reboot\n${loop(4)}`, parts: [['sudo reboot', 'restartuje celý server; spojení se tím přeruší, to je v pořádku'], ['for i in 1 2 3 4; do … done', 'čtyři hráči, kteří přišli po něm']],
      check: (S) => Boolean(web(S, 1).booted) && resting(S, 1) && [2, 3].every((n) => given(S, 'notebook').some(({ by }) => by === `web-0${n}`)) && seen(S, 'notebook', 'Tady web-02.', 'Tady web-03.'), shows: ['Tady web-02.', 'Tady web-03.'], done: 'web-01 se restartoval a hráče obsluhují web-02 a web-03',
      result: 'Hráče obsluhují web-02 a web-03. Na odstavený web-01 balancer nikoho neposílá, takže jeho restart nikdo nepoznal a v `error.log` kvůli němu nepřibyl ani řádek. Ve hře příkaz počká, až stroj naběhne. Ve skutečnosti se terminál vrátí hned a web chybí ještě půl minuty nebo déle. Takhle po jednom obejdeš všechny servery: odstavit, opravit, vrátit.',
      link: ['nginx: down', upstream('down')],
      advice: (S) => (!resting(S, 1) ? `Balancer s web-01 zase počítá, takže na něj posílá hráče. Na lb-01 vrať v \`${FILE}\` na konec jeho řádku \`down\` a nginx načti: \`${LOAD}\`.` : web(S, 1).booted ? 'Restart proběhl. Ještě se čtyřikrát zeptej hry.' : null),
    },
    {
      id: 'vahy', title: 'Dej silnějšímu víc a jeden si nech bokem', on: 'lb-01', window: 2,
      why: 'web-01 je zpátky. web-02 mezitím dostal dvakrát silnější stroj, tak ať dělá dvakrát víc. A web-03 bude záloha pro případ, že spadnou oba.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, WEIGHTS], parts: [['weight=2', 'dvojnásobný podíl; kdo váhu napsanou nemá, má 1'], ['backup', 'dostane požadavek, jen když neodpovídá žádný z ostatních']],
      check: (S) => settled(S) && !skewed(S, { 'web-01': 1, 'web-02': 2 }) && same(tally(without(S, 1, 2), 2), { 'web-03': 2 }), shows: ['test is successful'], done: 'web-02 má dvojnásobný podíl a web-03 je záloha',
      result: 'Váhy jsou poměr, ne procenta. S váhami 1 a 2 připadnou z každých tří požadavků dva na web-02.',
      link: ['nginx: weight', upstream('weight')],
      advice: (S) => `web-01 má být bez voleb, web-02 s \`weight=2\` a web-03 s \`backup\`. ${skewed(S, { 'web-01': 1, 'web-02': 2 }) ?? notSpare(S, 3) ?? ''}`.trim(),
    },
    {
      id: 'pomer', title: 'Spočítej podíly', on: 'notebook', window: 1,
      why: 'Šest požadavků by se mělo rozdělit na dva a čtyři. Všimni si i pořadí.',
      command: loop(6), parts: [['for i in 1 2 3 4 5 6; do … done', 'šest požadavků']],
      check: (S) => seen(S, 'notebook', 'Tady web-01.', 'Tady web-02.'), shows: [(S, output) => (output.match(/web-02/g) ?? []).length === 4 && (output.match(/web-01/g) ?? []).length === 2], done: 'web-02 odpověděl dvakrát častěji',
      result: 'web-02 čtyřikrát, web-01 dvakrát a web-03 ani jednou. Nginx požadavky prokládá, takže silnější server nedostává dva hned za sebou, když nemusí.',
      link: ['nginx: rozdělování podle vah', docs('http/load_balancing', 'nginx_weighted_load_balancing')],
    },
    {
      id: 'zaloha', title: 'Ověř, že záloha naskočí', on: 'notebook', window: 1,
      why: 'Záloha, kterou nikdo nezkusil, není záloha. Vypni oba hlavní weby a zeptej se hry.',
      command: `${service(1, 'stop')}\n${service(2, 'stop')}\ncurl http://${PLAY}`, parts: [['systemctl stop', 'zastav web na web-01 a pak na web-02'], ['curl', 'co teď uvidí hráč']],
      check: (S) => ![1, 2].some((n) => running(web(S, n), 'web')) && seen(S, 'notebook', 'Tady web-03.'), shows: ['Tady web-03.'], done: 'místo obou hlavních odpověděl web-03',
      result: 'Hra jede ze zálohy. Až se hlavní weby vrátí, nginx se po `fail_timeout` vrátí k nim a zálohu zase nechá být. Pamatuj na to, že jeden záložní server musí unést všechny hráče, jinak spadne taky.',
      link: ['nginx: backup', upstream('backup')],
      advice(S) {
        const up = [1, 2].find((n) => running(web(S, n), 'web'));
        return up ? `web-0${up} ještě běží, takže záloha nemá důvod naskočit. Zastav ho: \`${service(up, 'stop')}\`.` : `Oba hlavní weby stojí. Teď se zeptej hry: \`curl http://${PLAY}\`.`;
      },
    },
    {
      id: 'sam', title: 'Teď sám: disk, který dosluhuje', begin: (S) => plant(S, WEIGHTS, TRIO),
      why: `web-02 hlásí, že mu odchází disk, a technik ho jde vyměnit. Kurz ti pustil všechny weby a skupina je zase bez voleb. web-01 je dvakrát silnější než web-03. A přibyl server web-04 s adresou \`${ip(4)}\` a hrou na portu 8080, který má být jen záloha.`,
      goals: [
        { text: 'Na web-02 nejde žádný požadavek a služba krypta-web je na něm zastavená.', check: (S) => !running(web(S, 2), 'web') && resting(S, 2) },
        { text: 'web-01 dostává přesně dvakrát víc požadavků než web-03 a nikdo nedostane chybu.', check: (S) => !skewed(S, DOUBLE) },
        { text: 'web-04 odpovídá, jen když nejede ani web-01, ani web-03.', check: (S) => ['web-01', 'web-03'].every((name, i) => !tally(without(S, i ? 3 : 1), 4)['web-04']) && same(tally(without(S, 1, 3), 4), { 'web-04': 4 }) },
        LIVE,
      ],
      help: [
        [`sudo nano ${FILE}`, `V druhém okně na lb-01. V souboru má být:\n${FOUR}`], [LOAD, 'V druhém okně. Nejdřív odstavit na balanceru.'], [service(2, 'stop'), 'V prvním okně. Teprve potom zastavit web.'], [loop(9), 'V prvním okně. Šestkrát web-01, třikrát web-03.'],
      ],
      result: 'Pořadí je to podstatné: nejdřív odstavit na balanceru, potom vypnout. Při návratu naopak: nejdřív pustit a ověřit web, potom ho vrátit do skupiny.',
      link: ['nginx: volby serveru ve skupině', upstream('server')],
      advice(S) {
        const two = group(S).some((one) => one.ip === ip(2) && !one.down);
        if (two) return running(web(S, 2), 'web') ? 'Balancer pořád smí poslat hráče na web-02. Odstav ho nejdřív tam, teprve potom zastav jeho službu.' : 'Služba na web-02 stojí, ale balancer na něj pořád smí poslat hráče. Odstav ho ve skupině.';
        if (running(web(S, 2), 'web')) return `Na web-02 už nikdo nechodí. Teď na něm můžeš bezpečně zastavit web: \`${service(2, 'stop')}\`.`;
        const stopped = [1, 3, 4].find((n) => !running(web(S, n), 'web'));
        if (stopped) return `Na web-0${stopped} web neběží. Vypnutý má být jen web-02: \`${service(stopped, 'start')}\`.`;
        const spare = notSpare(S, 4);
        if (spare) return spare;
        const wrong = skewed(S, DOUBLE);
        return wrong && `${wrong} web-01 má dostávat přesně dvakrát víc než web-03 a nikdo jiný nic.`;
      },
    },
  ],
  summary: ['Údržba: `down` a `reload`, oprava, zkouška, vrátit. Hráči nic nepoznají a v logu nepřibude chyba.', '`weight` je poměr mezi servery. Kdo ho nemá, má 1.', '`backup` naskočí, až když nejde žádný z ostatních. Vyzkoušej ho dřív, než ho budeš potřebovat.'],
};

// ---------------------------------------------------------------- lekce 5

const NAMED = pool({ 1: '', 2: '' }, { more: HEADERS });
const HASHED = pool({ 1: '', 2: '' }, { first: ['ip_hash'], more: HEADERS });
const LEAST = pool({ 1: '', 2: '' }, { first: ['least_conn'], more: HEADERS });
const FINAL_BAD = pool({ 1: '', 2: '', 3: '' }, { first: ['ip_hash'], ports: { 2: 8081 } });
const FINAL = pool({ 1: '', 2: '', 3: 'backup' }, { more: HEADERS });
/** Co by web za balancerem viděl z požadavku: { Host, X-Real-IP, X-Forwarded-For }. */
const view = (S, from, headers = {}) => Object.fromEntries([...(probe(S, from, PLAY, { path: '/kdo', headers })[0].body ?? '').matchAll(/^([\w-]+): (.*)$/gm)].map(([, name, value]) => [name, value]));
const LIE = '192.0.2.99';
/** Připisuje balancer adresu hráče za to, co v X-Forwarded-For přišlo? */
const chained = (S) => view(S, 'notebook')['X-Forwarded-For'] === ME && view(S, 'notebook', { 'x-forwarded-for': LIE })['X-Forwarded-For'] === `${LIE}, ${ME}`;
const real = (S) => [['notebook', ME], ['venku-01', OUTSIDE]].every(([from, address]) => [{}, { 'x-forwarded-for': LIE }].every((sent) => { const got = view(S, from, sent); return got['X-Real-IP'] === address && got.Host === PLAY; }));
/** Rada ke kroku, který mění jen způsob výběru: chybí ten, nebo se cestou pokazilo něco jiného? */
const method = (S, name, how) => (pooled(loaded(lb(S)), PLAY)?.method !== name ? how : real(S) ? 'Způsob výběru je správně, ale ve skupině mají být web-01 a web-02 na portu 8080, bez dalších voleb. Porovnej soubor s ukázkou v kroku.' : 'Způsob výběru je správně, ale z bloku `location /` zmizely hlavičky, nebo je v nich překlep. Porovnej soubor s ukázkou v kroku.');
const l5 = {
  id: 'skutecna-adresa', title: 'Kdo se ptá a kdo hlídá dveře', about: 'Skutečná adresa hráče v hlavičkách, ip_hash a least_conn, a proč je balancer sám slabé místo.',
  setup: 'Za balancerem běží dva weby. Stránka `/kdo` na nich vypíše, co web o požadavku ví. K tomu máš server venku-01 u jiného poskytovatele, ze kterého se hra zkouší zvenku. Okno 1 je notebook, okno 2 balancer.',
  world: (seed) => world(seed, PAIR, { webs: 3, outside: true }),
  steps: [
    {
      id: 'kdo-se-pta', title: 'Zeptej se webu, kdo se ptá', on: 'notebook', window: 1,
      why: `Tvůj notebook je na internetu vidět pod adresou \`${ME}\`. Web by ji potřeboval znát, třeba aby zablokoval podvodníka.`,
      command: `curl http://${PLAY}/kdo`, parts: [['/kdo', 'stránka, která vypíše, odkud a s jakými hlavičkami požadavek přišel']],
      check: (S) => seen(S, 'notebook', 'Spojení otevřel: 10.0.0.5'), shows: ['Spojení otevřel: 10.0.0.5', 'Host: krypta', 'X-Real-IP: -'], done: 'web vidí balancer, ne tebe',
      result: 'Spojení na web otevřel balancer, takže web vidí jeho adresu `10.0.0.5`. A to u všech hráčů. Kdyby ji zablokoval, odřízne celou hru. Ani jméno nesedí: v `Host` je místo jména hry název skupiny.',
      link: ['nginx: proxy_set_header', proxy('proxy_set_header')],
    },
    { ...LOGIN, window: 2, why: 'Adresu hráče zná jen balancer, protože k němu se hráč připojil. Přihlas se na něj v druhém okně.', result: 'Jsi na lb-01. Teď ho naučíš, ať webům řekne, kdo se ptá.', link: ['nginx: proměnné', docs('http/ngx_http_core_module', 'variables')] },
    {
      id: 'hlavicky', title: 'Pošli webu, co má vědět', on: 'lb-01', window: 2,
      why: 'Balancer adresu hráče zná, tak ji webu přidá do hlaviček požadavku. Slova s dolarem jsou proměnné, nginx za ně dosadí hodnotu pro každý požadavek zvlášť. Pozor na jedno: jakmile je `proxy_set_header` v `location`, ty z vyšších bloků tam přestanou platit.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, NAMED], parts: [['Host $host', 'jméno, na které se hráč ptal'], ['X-Real-IP $remote_addr', 'adresa toho, kdo se připojil k balanceru'], ['X-Forwarded-For $proxy_add_x_forwarded_for', 'seznam adres po cestě; nginx na konec připíše tu, kterou sám vidí']],
      check: (S) => settled(S) && real(S) && chained(S), shows: ['test is successful'], done: 'balancer posílá webu jméno i adresu hráče',
      result: 'Web teď dostane tři informace, které předtím neměl. Jen je musí číst, a to z hlaviček, ne ze spojení.',
      link: ['nginx: proxy_set_header', proxy('proxy_set_header')],
      advice(S) {
        const now = view(S, 'notebook');
        const missing = [['Host', PLAY, 'proxy_set_header Host $host;'], ['X-Real-IP', ME, 'proxy_set_header X-Real-IP $remote_addr;'], ['X-Forwarded-For', ME, 'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;']].find(([name, value]) => now[name] !== value || (name === 'X-Forwarded-For' && !chained(S)));
        return missing ? `K webu zatím nedorazí správná hlavička \`${missing[0]}\`. V bloku \`location /\` má být \`${missing[2]}\`` : null;
      },
    },
    {
      id: 'uz-to-vi', title: 'Ověř, co web vidí teď', on: 'notebook', window: 1,
      why: 'Stejný dotaz jako na začátku.',
      command: `curl http://${PLAY}/kdo`, parts: [['/kdo', 'stejná stránka jako předtím']],
      check: (S) => seen(S, 'notebook', `X-Real-IP: ${ME}`), shows: [`Host: ${PLAY}`, `X-Real-IP: ${ME}`, `X-Forwarded-For: ${ME}`], done: 'web zná tvoji skutečnou adresu',
      result: 'Spojení pořád otevírá `10.0.0.5`, to se nezmění. Skutečná adresa je v hlavičkách a sedí i jméno.',
      link: ['nginx: proměnná $remote_addr', docs('http/ngx_http_core_module', 'var_remote_addr')],
    },
    {
      id: 'podvrh', title: 'Zkus si adresu vymyslet', on: 'notebook', window: 1,
      why: 'Hlavičky může poslat každý, i hráč. Tvař se, že jsi někdo jiný.',
      command: `curl -H 'X-Forwarded-For: ${LIE}' http://${PLAY}/kdo`, parts: [['-H', 'přidej k požadavku vlastní hlavičku'], [LIE, 'cizí adresa, kterou sis vymyslel']],
      check: (S) => seen(S, 'notebook', `X-Forwarded-For: ${LIE}, ${ME}`), shows: [`X-Forwarded-For: ${LIE}, ${ME}`, `X-Real-IP: ${ME}`], done: 'vymyšlená adresa došla až k webu',
      result: 'Tvoje lež je v seznamu první a skutečná adresa až za ní. Web smí věřit jen té poslední, kterou připsal tvůj vlastní balancer. `X-Real-IP` nginx přepsal celou, takže v ní lež není.',
      link: ['MDN: bezpečnost X-Forwarded-For', 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For#security_and_privacy_concerns'],
    },
    {
      id: 'stejny-server', title: 'Drž hráče u jednoho serveru', on: 'lb-01', window: 2,
      why: 'Některé weby si přihlášení pamatují jen u sebe. Při střídání by hráče druhý server neznal a každým kliknutím by se odhlásil. `ip_hash` vybírá server podle adresy hráče, takže stejná adresa chodí pořád na stejný.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, HASHED], parts: [['ip_hash;', 'první řádek ve skupině; z adresy hráče se spočítá, kam patří']],
      check: (S) => settled(S) && real(S) && pooled(loaded(lb(S)), PLAY)?.method === 'ip_hash' && tally(S, 3)['web-01'] === 3 && tally(S, 3, PLAY, 'venku-01')['web-02'] === 3, shows: ['test is successful'], done: 'skupina vybírá podle adresy hráče',
      result: 'Místo střídání teď rozhoduje adresa. Zálohu přes `backup` s `ip_hash` nginx nepodporuje. Když je `ip_hash` ve skupině první jako tady, takové nastavení rovnou odmítne.',
      link: ['nginx: ip_hash', upstream('ip_hash')],
      advice: (S) => method(S, 'ip_hash', 'Do bloku `upstream krypta` patří na první řádek `ip_hash;`.'),
    },
    {
      id: 'dva-hraci', title: 'Porovnej dva hráče', on: 'notebook', window: 1,
      why: 'Zeptej se třikrát z notebooku a třikrát z venku-01, který je v jiné síti.',
      command: `${loop(3)}\nssh venku-01 '${loop(3)}'`, parts: [[loop(3), 'tři požadavky od tebe'], ['ssh venku-01 \'…\'', `totéž ze serveru s adresou ${OUTSIDE}`]],
      check: (S) => seen(S, 'notebook', 'Tady web-01.') && seen(S, 'venku-01', 'Tady web-02.') && pooled(loaded(lb(S)), PLAY)?.method === 'ip_hash', shows: ['Tady web-02.\nTady web-02.\nTady web-02.'], done: 'každý z vás má svůj server',
      result: 'Ty jsi vždycky na web-01, venku-01 na web-02. U IPv4 se počítá jen z prvních tří čísel adresy, takže celá firma nebo škola skončí na jednom serveru. A kdo přejde z wifi na mobilní data, změní adresu a může skončit jinde. Lepší je mít přihlášení mimo weby, třeba ve společné databázi.',
      link: ['nginx: stálé spojení přes ip_hash', docs('http/load_balancing', 'nginx_load_balancing_with_ip_hash')],
      advice: (S) => (seen(S, 'notebook', 'Tady web-01.') && !seen(S, 'venku-01', 'Tady') ? 'Tvoje tři odpovědi už máš. Ještě totéž z venku-01.' : null),
    },
    {
      id: 'nejmin-prace', title: 'Posílej tam, kde je nejmíň práce', on: 'lb-01', window: 2,
      why: 'Střídání počítá požadavky, ne jak dlouho trvají. Když jeden hráč chce něco pomalého, server je zaměstnaný a stejně dostane další. `least_conn` vybírá server, který má zrovna nejmíň otevřených spojení.',
      command: `sudo nano ${FILE}\n${LOAD}`, file: [FILE, LEAST], parts: [['least_conn;', 'nahradí řádek s ip_hash; platí jen jeden způsob výběru']],
      check: (S) => settled(S) && real(S) && pooled(loaded(lb(S)), PLAY)?.method === 'least_conn' && halves(S), shows: ['test is successful'], done: 'skupina vybírá podle otevřených spojení',
      result: 'Když jsou na tom servery stejně, `least_conn` je dál střídá.',
      link: ['nginx: least_conn', upstream('least_conn')],
      advice: (S) => method(S, 'least_conn', 'V bloku `upstream krypta` nahraď řádek `ip_hash;` řádkem `least_conn;`.'),
    },
    {
      id: 'pomaly', title: 'Zaměstnej jeden server', on: 'notebook', window: 1,
      why: 'Stránka `/zebricek` se počítá 40 vteřin. Pusť ji na pozadí a hned pošli čtyři obyčejné požadavky.',
      command: `curl -s http://${PLAY}/zebricek > /dev/null &\n${loop(4)}`, parts: [['> /dev/null', 'odpověď zahoď'], ['&', 'nech příkaz běžet na pozadí a vrať mi terminál; skutečný Bash k tomu vypíše ještě číslo úlohy'], [loop(4), 'čtyři rychlé požadavky, dokud ten pomalý běží']],
      check: (S) => pooled(loaded(lb(S)), PLAY)?.method === 'least_conn' && dodged(S) >= 4 && seen(S, 'notebook', 'Tady web-0'), shows: [(S, output) => new Set(output.match(/web-0\d/g)).size === 1 && (output.match(/web-0\d/g) ?? []).length === 4], done: 'rychlé požadavky se zaměstnanému serveru vyhnuly',
      result: 'Všechny čtyři vyřídil jeden server, protože druhý počítal žebříček. Obyčejné střídání by na něj poslalo dva z nich.',
      link: ['nginx: nejmíň spojení', docs('http/load_balancing', 'nginx_load_balancing_with_least_connected')],
      advice(S) {
        if (busy(S) > 1) return 'Žebříček teď počítají oba servery, takže se není komu vyhýbat. Počkej, až to dodělají: `sleep 40`. Potom pusť znovu oba řádky, každý jednou.';
        return busy(S) ? `Žebříček se počítá. Teď, dokud běží, pošli čtyři rychlé požadavky: \`${loop(4)}\`.` : 'Pomalý požadavek teď neběží. Nejdřív pusť první řádek, na konci s `&`, a hned po něm druhý.';
      },
    },
    {
      id: 'slabe-misto', title: 'Vypni balancer', on: 'notebook', window: 1,
      why: 'Weby jsou dva, takže jeden může spadnout. Balancer je ale jeden. Zkus, co udělá jeho výpadek.',
      command: `ssh lb-01 sudo systemctl stop nginx\ncurl http://${PLAY}`, parts: [['systemctl stop nginx', 'zastav balancer'], ['curl', 'zkus se dostat do hry']],
      check: (S) => !running(lb(S), 'nginx') && seen(S, 'notebook', 'curl: (7)'), shows: ['curl: (7) Failed to connect'], done: 'bez balanceru se do hry nedostane nikdo',
      result: 'Oba weby běží, a přitom je hra pryč. Tomu se říká jediný bod selhání (single point of failure). V provozu se proto dávají balancery dva a sdílejí jednu adresu: když první přestane odpovídat, převezme ji druhý. Dělá to třeba program keepalived, nebo si balancer pronajmeš hotový od poskytovatele.',
      link: ['RFC 9568: VRRP, sdílená adresa', 'https://www.rfc-editor.org/rfc/rfc9568.html#section-1'],
      loose: 'off', advice: (S) => (running(lb(S), 'nginx') ? 'Nginx na lb-01 pořád běží. Zastav ho: `ssh lb-01 sudo systemctl stop nginx`.' : null),
    },
    {
      id: 'zase-jede', title: 'Pusť ho zpátky', on: 'notebook', window: 1,
      why: 'Každá minuta bez balanceru je minuta bez hry.',
      command: `ssh lb-01 sudo systemctl start nginx\ncurl http://${PLAY}`, parts: [['systemctl start nginx', 'pusť balancer'], ['curl', 'ověř, že hra odpovídá']],
      check: (S) => settled(S) && seen(S, 'notebook', 'Tady web-0'), shows: ['Tady web-0'], done: 'hra zase odpovídá',
      result: 'Všimni si, že chyba vypadala jinak než 502. Když neběží web, omluví se za něj balancer. Když neběží balancer, nemá se kdo ozvat.',
      link: ['systemctl(1): příkazy', 'https://manpages.ubuntu.com/manpages/noble/man1/systemctl.1.html#commands'],
    },
    {
      id: 'sam', title: 'Teď sám: turnaj začíná za hodinu',
      begin(S) {
        const said = plant(S, LEAST, FINAL_BAD);
        stopSite(S, web(S, 1));
        return said;
      },
      why: `Kolega připravoval balancer na turnaj a nestihl to. web-01 je po údržbě, web-02 dostal ve skupině špatný port a web-03 (\`${ip(3)}\`) má být jen záloha. Hra běží všude na portu 8080. Pořadatelé navíc chtějí vidět skutečné adresy hráčů.`,
      goals: [
        { text: 'web-01 a web-02 se o hráče rovnoměrně střídají a nikdo nedostane chybu.', check: halves },
        { text: 'web-03 odpovídá, jen když nejede ani web-01, ani web-02.', check: (S) => [1, 2].every((n) => !tally(without(S, n), 4)['web-03']) && same(tally(without(S, 1, 2), 4), { 'web-03': 4 }) },
        { text: `Weby dostanou v X-Real-IP skutečnou adresu hráče a v Host jméno ${PLAY}.`, check: real },
        LIVE,
      ],
      help: [
        [service(1, 'start'), 'V prvním okně. Služba na web-01 po údržbě neběžela.'], [`sudo nano ${FILE}`, `V druhém okně na lb-01. ip_hash musí pryč, protože hráče nestřídá a zálohu neumí. V souboru má být:\n${FINAL}`],
        [LOAD, 'V druhém okně. Kontrola a načtení.'], [`curl http://${PLAY}/kdo`, 'V prvním okně. Vidíš svoji adresu a jméno hry.'], [loop(6), 'V prvním okně. Třikrát web-01, třikrát web-02.'],
      ],
      result: 'Umíš rozdělit provoz, vypnout server tak, že si toho nikdo nevšimne, poznat z logu, co stojí za 502, a předat webu, kdo se ptá. Víc od balanceru většina her nepotřebuje.',
      link: ['nginx: rozdělování provozu', docs('http/load_balancing')],
      advice(S) {
        const stopped = [1, 2, 3].find((n) => !running(web(S, n), 'web'));
        if (stopped) return `Na web-0${stopped} hra neběží. Podívej se z notebooku na něj: \`ssh web-0${stopped} systemctl status krypta-web\`. Když služba stojí, pusť ji.`;
        const wrong = [1, 2, 3].map((n) => member(S, n)).find((one) => one && one.port !== 8080);
        if (wrong) return `Server \`${wrong.ip}\` je ve skupině s portem ${wrong.port}, hra ale běží na 8080.`;
        if (pooled(loaded(lb(S)), PLAY)?.method === 'ip_hash') return '`ip_hash` posílá stejného hráče pořád na stejný server, takže se weby nestřídají. A zálohu s ním nginx neumí.';
        const spare = notSpare(S, 3);
        if (spare) return spare;
        const uneven = skewed(S, PAIRED);
        if (uneven) return `${uneven} web-01 a web-02 mají dostávat stejně a nikdo jiný nic.`;
        const now = view(S, 'notebook');
        return now.Host !== PLAY ? `Web dostává v \`Host\` hodnotu \`${now.Host}\` místo jména hry. Patří tam \`$host\`.` : real(S) ? null : 'Web pořád nezná skutečnou adresu hráče. Chybí mu hlavička `X-Real-IP` s proměnnou `$remote_addr`.';
      },
    },
  ],
  summary: ['Web za balancerem vidí jako odesílatele balancer. Skutečnou adresu dostane jen v hlavičce, kterou mu nastavíš.', '`X-Forwarded-For` může začínat lží od hráče. Věř jen tomu, co připsal tvůj balancer.', '`ip_hash` drží hráče u jednoho serveru, `least_conn` posílá tam, kde je nejmíň otevřených spojení.', 'Jeden balancer je jediný bod selhání. V provozu patří vedle něj druhý.'],
};

// ---------------------------------------------------------------- téma

const OTHER = 'balancer v téhle lekci dělá nginx';
export const LOAD_BALANCER_COURSE = {
  id: 'load-balancers', name: 'Load balancery', title: 'Load balancer bez výpadku', skill: 'load-balancers', advice, errors: ERRORS,
  about: 'Jak rozdělit hráče mezi víc serverů, jeden z nich vypnout bez výpadku a poznat, proč balancer vrací 502.',
  overview: 'Balancer, weby i hráči jsou simulovaní. Žádný požadavek z hry neodejde do internetu a na skutečný nginx na tvém počítači nesahá.', pretend: 'Servery i nginx jsou jen jako, nikam se nic neposílá.',
  lessons: [l1, l2, l3, l4, l5], services, whole,
  commands: {
    curl: { help: 'pošle požadavek a vypíše odpověď; -i i hlavičky, -s potichu', run: curl },
    nginx: { help: 'sudo nginx -t zkontroluje nastavení, -T ho vypíše celé', on: (host) => host === 'lb-01', run: nginx },
    ss: { help: 'kdo na jakém portu poslouchá: ss -tln', run: ss },
    sudo: { help: 'spustí příkaz jako správce', run: sudo },
    reboot: { help: 'restartuje celý server: sudo reboot', on: (host) => host !== 'notebook', run: reboot },
  },
  missing: { haproxy: OTHER, traefik: OTHER, caddy: OTHER, apache2ctl: OTHER, a2ensite: OTHER, wget: 'stránky tu stahuje `curl`', ab: 'na zkoušku stačí smyčka s `curl`', wrk: 'na zkoušku stačí smyčka s `curl`', certbot: 'https v tomhle tématu není', openssl: 'https v tomhle tématu není', keepalived: 'druhý balancer v téhle lekci není' },
  sources: [
    ['nginx: rozdělování provozu', docs('http/load_balancing')], ['nginx: skupiny serverů (upstream)', upstream('')], ['nginx: proxy_pass a hlavičky', proxy('')], ['nginx: příručka pro začátečníky', docs('beginners_guide')], ['nginx: řízení běžícího programu', docs('control')],
    ['nginx: jak se hledá správný server', docs('http/request_processing')], ['nginx: volby příkazové řádky', docs('switches')], ['RFC 9110: 502 Bad Gateway', 'https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6.3'],
    ['MDN: X-Forwarded-For', 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For'], ['RFC 9568: VRRP', 'https://www.rfc-editor.org/rfc/rfc9568.html'], ['curl(1)', CURL], ['systemctl(1)', 'https://manpages.ubuntu.com/manpages/noble/man1/systemctl.1.html'],
  ],
};
