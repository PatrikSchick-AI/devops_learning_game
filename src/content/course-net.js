// Kurz Sítě: čtyři lekce o tom, jakou má stroj adresu, kudy se k němu jde a co dokáže ping. Svět, odkazy a rady sdílí s kurzem TCP/IP.
// Výpisy odpovídají Ubuntu 24.04, adresy jsou z rozsahů pro dokumentaci a z vnitřních sítí (RFC 5737 a RFC 1918).
import * as vfs from '../engine/fs.js';
import { HOME, addServer, allow, clientConfig, emptyWorld, entry, giveKey, know } from '../engine/courseworld.js';
import { newBlob, saveKey } from '../engine/sshkeys.js';
import { remember, windowsOf } from '../engine/openssh.js';
import { BACKUP, GATE, PUBLIC_HOME, addDaemon, callers, cardOf, confText, inNet, lookup, opens, plan, rulesFor, startLan, stopDaemon, trip, wired } from '../engine/lan.js';
import { LAN, ruleText } from '../engine/lan-cli.js';
import { isIPv4 as isIp } from '../engine/net.js';

// ---------------------------------------------------------------- odkazy

export const rfc = (number, section) => `https://www.rfc-editor.org/rfc/rfc${number}.html${section ? `#section-${section}` : ''}`;
export const ubuntu = (page, section, anchor) => `https://manpages.ubuntu.com/manpages/noble/man${section}/${page}.${section}.html${anchor ? `#${anchor}` : ''}`;
const DOCS = 'https://ubuntu.com/server/docs';
export const FIREWALL = `${DOCS}/how-to/security/firewalls/`;
const NETWORKS = `${DOCS}/explanation/networking/configuring-networks/`;
const ADDR_LINK = ['ip-address(8): výpis adres', ubuntu('ip-address', 8, 'ip_address_show_-_look_at_protocol_addresses')];
const PING_LINK = ['ping(8)', ubuntu('ping', 8, 'description')];
const ROUTE_LINK = ['ip-route(8)', ubuntu('ip-route', 8, 'description')];

// ---------------------------------------------------------------- svět

export const IP = { 'vps-01': '203.0.113.11', 'vps-02': '203.0.113.12' };
export const INNER = { 'vps-01': '10.0.0.11', 'vps-02': '10.0.0.12' };
const SHOP = '203.0.113.80';
const PRINTER = '192.168.1.30';
export const DB = { name: 'postgres', about: 'Databáze' };
export const GAME = { name: 'krypta-server', about: 'Server hry', body: 'Krypta Online, server běží.' };
const PLAYED = { ...GAME, set: { bind: '0.0.0.0', port: 8080 } };

/** Notebook doma za routerem a dva servery se dvěma kartami. Klíč i zkratky pro ssh jsou hotové, ty jsou z kurzu SSH. `fill` doplní, co na serverech běží. */
export function netWorld(seed, fill = () => {}) {
  const S = emptyWorld(seed);
  const key = giveKey(S, 'id_ed25519');
  for (const [name, ip] of Object.entries(IP)) {
    addServer(S, name, Number(ip.split('.')[3]));
    know(S, name);
    allow(S, name, key);
  }
  clientConfig(S, Object.entries(IP).map(([name, ip]) => entry(name, ip, 'deploy', '~/.ssh/id_ed25519')).join('\n'));
  // Z vps-01 vede na vps-02 i cesta vnitřní sítí, s vlastním klíčem.
  const { fs } = S.hosts['vps-01'];
  const inner = { blob: newBlob(`${seed} vnitrni`), comment: 'deploy@vps-01', lock: '' };
  saveKey(fs, '/home/deploy/.ssh/id_ed25519', inner, 'deploy');
  allow(S, 'vps-02', inner);
  fs['/home/deploy/.ssh/config'] = vfs.file(entry('vps-02', INNER['vps-02'], 'deploy', '~/.ssh/id_ed25519'), 'deploy', 0o600);
  remember(fs, '/home/deploy/.ssh/known_hosts', INNER['vps-02'], S.hosts['vps-02'].hostKey, 'deploy');
  startLan(S);
  fill(S, (name, unit, more) => addDaemon(S, S.hosts[name], unit, more));
  return S;
}
const WEB = (name) => ({ name: 'nginx', about: 'Web', body: `Tady ${name}. Přišel jsi z adresy {ip}.`, set: { bind: '0.0.0.0', port: 80 } });
export const webs = (add) => { for (const name of Object.keys(IP)) add(name, 'web', WEB(name)); };

// ---------------------------------------------------------------- čtení světa

/** Viděl hráč ve výpisu na stroji `host` všechny kousky? */
export const saw = (S, key, ...pieces) => pieces.every((piece) => (S.facts[key] ?? '').includes(piece));
export const got = (S, host, address) => S.facts[`web:${host}:${address}`] ?? '';
export const caller = (S, host, unit) => callers(S).find((one) => one.host.name === host && one.name === S.hosts[host].daemons[unit].name) ?? null;
/** Je služba, která sama někam volá, spojená s programem `name`? */
export const joined = (S, host, unit, name) => { const one = caller(S, host, unit); return one?.state === 'open' && one.socket?.name === name; };
/** Dojde paket z `from` na adresu a odpověď zpátky, a to vnitřní sítí? */
const inside = (S, from, ip) => { const path = trip(S, S.hosts[from], ip); return !path.fail && path.dev === 'eth1'; };
const addrs = (S, host, name) => cardOf(S.hosts[host], name).addrs;
/** Adresa v síti `net` tak, jak ji hráč na kartě má, a jestli k ní patří /24. */
const placed = (S, host, name, ip) => addrs(S, host, name).some((one) => one.ip === ip && one.len === 24);
/** Adresa, která na kartách serveru nemá co dělat: jiná než jeho dvě a než `fine` na vnitřní kartě. */
function extra(S, host, fine = null) {
  const own = { eth0: [IP[host]], eth1: [INNER[host], fine] };
  return S.hosts[host].net.cards.flatMap(({ name, addrs: all }) => all.filter(({ ip, len }) => len !== 24 || !own[name].includes(ip)).map(({ ip, len }) => ({ name, ip: `${ip}/${len}` })))[0] ?? null;
}
const spare = (S, host, fine) => { const one = extra(S, host, fine); return one ? `Na \`${one.name}\` je navíc adresa ${one.ip}. Smaž ji: \`sudo ip addr del ${one.ip} dev ${one.name}\`.` : null; };
/** Hodnoty všech řádků `klíč = hodnota`. Program si z víc stejných vezme poslední. */
function values(S, host, path, key) {
  const { fs } = S.hosts[host];
  return (vfs.readable(fs, path, 'nobody') ? vfs.textAt(fs, path) ?? '' : '').split('\n').map((line) => /^\s*(\w+)\s*=\s*(\S+)\s*$/.exec(line.replace(/#.*/, ''))).filter((row) => row?.[1] === key).map((row) => row[2]);
}
export const setting = (S, host, path, key) => values(S, host, path, key).at(-1) ?? null;
/** Klíč, který je v souboru víckrát a pokaždé s jinou hodnotou, nejspíš proto, že hráč nový řádek přidal a starý nechal. */
const twice = (S, host, path, key) => (new Set(values(S, host, path, key)).size > 1 ? `V souboru \`${path}\` je řádek \`${key}\` víckrát a platí ten poslední, \`${key} = ${setting(S, host, path, key)}\`. Nech tam jen ten správný.` : null);
/** Co je se službou špatně právě teď: chyba, se kterou se nespustí, chybějící start nebo chybějící restart po úpravě souboru. */
export function service(S, name, unit) {
  const one = S.hosts[name].daemons[unit];
  const { error, ...wish } = plan(S, S.hosts[name], unit);
  const why = /in use$/.test(error) ? ' Ten port už drží jiný program, ukáže ho `sudo ss -tlnp`.' : /Cannot assign/.test(error) ? ' Takovou adresu tenhle stroj nemá, jeho adresy vypíše `ip -br addr`.' : '';
  if (error) return `Služba \`${unit}\` na ${name} ${one.active ? 'běží ještě podle starého nastavení. S tím, co je v souboru teď, se nespustí' : 'neběží'}: \`${error}\`.${why}`;
  if (!one.active) return `Služba \`${unit}\` na ${name} neběží. Spusť ji: \`sudo systemctl start ${unit}\`.`;
  return Object.keys(wish).some((key) => JSON.stringify(wish[key]) !== JSON.stringify(one[key])) ? `Soubor \`${one.conf}\` na ${name} je změněný, ale \`${unit}\` běží s původním nastavením. Restartuj ho: \`sudo systemctl restart ${unit}\`.`
    : ['cil', 'bind', 'port'].map((key) => twice(S, name, one.conf, key)).find(Boolean) ?? null;
}

// ---------------------------------------------------------------- rady

const RETRY = (S, wrong) => (S.course.backup && !wrong(S.course.backup) ? '„Začít úkol znovu“' : '„Od začátku“');
const broken = (S) => { const text = vfs.textAt(S.hosts.notebook.fs, `${HOME}/.ssh/config`) ?? ''; return !Object.values(IP).every((ip) => text.includes(ip)) || !S.hosts.notebook.fs[`${HOME}/.ssh/id_ed25519`]; };
/** Pustí server někoho přes SSH, když mají ostatní stroje síť v pořádku? Tu si hráč na nich umí spravit, na tenhle by se nedostal. */
function lets(S, name) {
  const T = { ...S, hosts: Object.fromEntries(Object.entries(S.hosts).map(([one, host]) => [one, one === name ? host : { ...host, net: wired(host) }])) };
  return opens(T, 'notebook', IP[name], 22) || (name === 'vps-02' && opens(T, 'vps-01', INNER[name], 22));
}
/** Server, na který se hráč už odnikud nepřihlásí. */
const lost = (S) => Object.keys(IP).find((name) => !windowsOf(S).some(({ shell }) => shell.some(({ host }) => host === name)) && !lets(S, name)) ?? null;
/** Server, na kterém hráč ještě je, ale firewall už by nové přihlášení nepustil. */
const shut = (S) => Object.keys(IP).find((name) => S.hosts[name].fire.on && !trip(S, S.hosts.notebook, IP[name]).fail && !opens(S, 'notebook', IP[name], 22)) ?? null;
/** Čím si hráč právě zavírá cestu zpátky. Platí i ve chvíli, kdy krok zrovna splnil. */
export function warning(S) {
  const gone = lost(S);
  if (gone && !(S.course.backup && lost(S.course.backup) === gone)) return `Na ${gone} už se odnikud nepřihlásíš, změna sítě nebo firewallu ti vzala cestu. Ve skutečnosti by pomohla jen konzole u poskytovatele, tady to vrátí tlačítko ${RETRY(S, lost)}.`;
  const name = shut(S);
  if (!name || gone) return null;
  const [rule] = rulesFor(S.hosts[name], PUBLIC_HOME, IP[name], 22);
  return `Firewall na ${name} teď z notebooku nepustí žádné nové přihlášení přes SSH. Dokud jsi na ${name} připojený, ${rule ? `smaž pravidlo, které ho zakazuje, \`sudo ufw delete ${ruleText(rule)}\`, a pak ho povol: ` : 'povol ho: '}\`sudo ufw allow 22/tcp\`.`;
}
/** Server, který si vzal adresu toho druhého. Odpovídá pak sám sobě a na druhý se nikdo nedostane. */
function doubled(S) {
  for (const [host, other] of [['vps-01', 'vps-02'], ['vps-02', 'vps-01']]) {
    for (const { name, addrs: all } of S.hosts[host].net.cards) {
      const one = all.find(({ ip }) => [IP[other], INNER[other]].includes(ip));
      if (one) return `Adresa ${one.ip} patří ${other}, ale má ji i ${host}, takže tam odpovídá sám sobě. Smaž ji na ${host}: \`sudo ip addr del ${one.ip}/${one.len} dev ${name}\`.`;
    }
  }
  return null;
}
/** Řádky kroku a stroj, na kterém má který běžet. Začíná se na `on` nebo `from`, mění ho `ssh` a `exit` mezi nimi. */
function rowsOf({ command, on, from }) {
  let at = on ?? from ?? null;
  return (command ?? '').split('\n').map((row) => {
    const to = /^ssh (vps-\d+)$/.exec(row)?.[1] ?? (row === 'exit' ? 'notebook' : null);
    const one = { row, host: at, moves: Boolean(to) };
    at = to ?? at;
    return one;
  });
}
/** Cesta zpátky na stroj, přes který se hráč přihlásil. Z vps-02 může vést přes vps-01, a pak je potřeba víc než jedno `exit`. */
function back({ shell }, host) {
  const steps = shell.length - 1 - shell.findLastIndex((one) => one.host === host);
  return `Příkazem \`exit\` se${steps > 1 ? ` nadvakrát` : ''} vrať na ${host}`;
}
/** Jak se z místa, kde hráč je, dostane na `host`. Na vps-02 někdy vede cesta jen z vps-01. */
export function way(S, host) {
  const here = S.shell.at(-1).host;
  if (S.shell.some((one) => one.host === host)) return `${back(S, host)}.`;
  const inner = host === 'vps-02' && !opens(S, 'notebook', IP[host], 22) && opens(S, 'vps-01', INNER[host], 22);
  if (inner) return here === 'vps-01' ? 'Odtud se tam dostaneš přes `ssh vps-02`.' : 'Zvenku to teď nejde, přihlas se na vps-01 a tam napiš `ssh vps-02`.';
  return here === 'notebook' ? `Nejdřív se přihlas: \`ssh ${host}\`.` : `${back(S, 'notebook')} a tam napiš \`ssh ${host}\`.`;
}
const place = (host) => (host === 'notebook' ? 'notebooku' : host);
/** Rada posílá hráče na příkaz, který patří na jiný stroj. Kroky s `on` to říkají samy. */
function onHost(S, step, said) {
  const here = S.shell.at(-1).host;
  if (!said || step.on || /`(ssh|exit)/.test(said)) return said;
  const host = (/`sudo /.test(said) && /\bna (vps-\d+)/i.exec(said)?.[1]) || rowsOf(step).find((one) => !one.moves && one.host && one.host !== here && said.includes(`\`${one.row}\``))?.host;
  return !host || host === here ? said : `${said} Patří to na ${host}, teď jsi na ${place(here)}. ${way(S, host)}`;
}
/** Hráč napsal řádek kroku, ale na jiném stroji nebo bez `sudo`, vynechal některý před ním, nebo nezměnil soubor, který k němu patří. */
function slip(S, step) {
  const rows = rowsOf(step);
  const typed = S.history.at(-1)?.trim();
  const at = rows.findLastIndex(({ row }) => [typed, `sudo ${typed}`].includes(row));
  if (at < 0 || rows[at].moves) return null;
  const { host } = rows[at];
  const here = S.shell.at(-1).host;
  if (host && host !== here) {
    return `Tohle proběhlo na ${place(here)}, patří to na ${host}. ${way(S, host)}`;
  }
  if (rows[at].row !== typed) return `Chybí \`sudo\`. Bez něj příkaz nesmí nic měnit a nevidí cizí programy. Celý je \`${rows[at].row}\`.`;
  const skipped = rows.slice(0, at).find((one) => !one.moves && !S.lan.typed.rows.includes(`${one.host ?? here} ${one.row}`));
  if (skipped) return `Krok má víc příkazů a tenhle jsi ještě nepustil: \`${skipped.row}\`.${(skipped.host ?? here) === here ? '' : ` Patří na ${skipped.host}, teď jsi na ${place(here)}. ${way(S, skipped.host)}`}`;
  const [path, text] = step.file ?? [];
  const wrong = path && text.split('\n').find((row) => { const [, key, value] = /^(\w+) = (\S+)$/.exec(row) ?? []; return key && setting(S, host ?? here, path, key) !== value; });
  return wrong ? `V souboru \`${path}\` ještě není řádek \`${wrong}\`. Otevři ho a uprav.` : null;
}
/** Po příkazu ještě před vyhodnocením kroku. Když kurz ví, co přesně chybí, nesmí po druhém pokusu tvrdit, že se rozbilo něco kolem. */
export const after = (lessons) => (S, held) => {
  LAN.after(S, held);
  const step = lessons.find(({ id }) => id === S.course.lesson)?.steps[S.course.step];
  // Co hráč v tomhle kroku napsal a na kterém stroji. Řádek napsaný jinde za splněný neplatí.
  if (S.lan.typed.step !== step?.id) S.lan.typed = { step: step?.id ?? '', rows: [] };
  S.lan.typed.rows = [...S.lan.typed.rows, `${S.shell.at(-1).host} ${S.history.at(-1)?.trim()}`].slice(-50);
  if (step?.command && (doubled(S) ?? slip(S, step) ?? step.advice?.(S, ''))) S.course.missed ??= {};
};
/** Výpis `ss` bez volby, na které krok stojí: jména služeb místo čísel portů, nebo chybějící programy. */
function ssHint(step, output) {
  const asked = /^(?:sudo )?ss (-\w+)/m.exec(step.command ?? '')?.[1];
  if (!asked || !/^(State|Recv-Q) /m.test(output)) return null;
  const [name] = /:(ssh|http-alt|http|postgresql)(?=\s)/.exec(output)?.slice(1) ?? [];
  if (name) return `Místo čísel portů vypsal \`ss\` jména služeb, třeba \`${name}\`. Čísla ukáže volba \`-n\`.`;
  return asked.includes('p') && !output.includes('users:((') && /^(LISTEN|ESTAB|\d)/m.test(output) ? 'Porty vidíš, programy ne. Ukáže je volba `-p` a u cizích procesů chce `sudo`.' : null;
}
/** `ip route add` na síť, která v tabulce už je. Přepsat původní řádek by hráče odřízlo, takže nejspíš jen spletl síť. */
function present(S, output) {
  const to = /RTNETLINK answers: File exists/.test(output) && /\bip r\w* a\w* (\S+)/.exec(S.history.at(-1) ?? '')?.[1];
  const row = to && wired(S.hosts[S.shell.at(-1).host]).routes.find((one) => one.to === to);
  return row && S.hosts[S.shell.at(-1).host].net.routes.some((one) => one.to === to && one.via === row.via) ? `Řádek pro \`${to}\` už v tabulce je a patří tam${row.via ? `, vede přes ${row.via}` : ''}. Nech ho být a zkontroluj síť, kterou jsi napsal za \`add\`.` : null;
}
export function advice(S, step, output) {
  const here = S.shell.at(-1).host;
  const name = /Could not resolve hostname (\S+?):/.exec(output)?.[1];
  if (name && !IP[name] && !broken(S)) return `Jméno \`${name}\` SSH nezná, nejspíš je v něm překlep. Přihlásit se dá na \`vps-01\` a \`vps-02\`.`;
  if (IP[name] && here !== 'notebook' && !warning(S)) return name === here ? `Na ${name} už jsi, píše se to na začátku řádku.` : `Teď jsi na ${here} a odtud se \`ssh ${name}\` nepřihlásíš. ${way(S, name)}`;
  if (/password: $/.test(S.mode?.prompt ?? '')) return 'Server chce heslo, protože pro tohle přihlášení nemáš klíč, a heslo tu žádné není. Zruš to Ctrl+C a přihlas se z notebooku zkratkou, `ssh vps-01` nebo `ssh vps-02`.';
  if (broken(S) && /Could not resolve hostname|Permission denied \(publickey|Bad (owner|configuration)/.test(output)) return `Klíč nebo zkratky v \`~/.ssh\` na notebooku nejsou jako na začátku a bez nich se na servery nedostaneš. Vrátí je tlačítko ${RETRY(S, broken)}.`;
  const away = /ssh: connect to host (\S+) port 22: Connection timed out/.exec(output)?.[1];
  if (away === IP['vps-02'] && lets(S, 'vps-02')) return opens(S, 'vps-01', INNER['vps-02'], 22) ? 'Zvenku se na vps-02 teď nedostaneš, vnitřní sítí ano. Přihlas se na vps-01 a tam napiš `ssh vps-02`.' : 'Na vps-02 teď nevede cesta zvenku ani z vps-01. Začni na vps-01 a podívej se, jakou má na `eth1` adresu.';
  return warning(S) ?? doubled(S) ?? ssHint(step, output) ?? onHost(S, step, step.advice?.(S, output)) ?? slip(S, step) ?? present(S, output);
}
/** Co znamenají hlášky síťových nástrojů. První shoda platí. */
export const ERRORS = [
  [/^ +Active: (?:in)?active/m, null], // výpis služby, která běží nebo ji někdo zastavil, může mít v logu i chyby, které už neplatí
  [/client_loop: send disconnect/, 'Změnou sítě sis přerušil spojení, kterým jsi na serveru byl. Zkus se přihlásit znovu, na vps-02 vede i cesta přes vps-01.'],
  [/RTNETLINK answers: Operation not permitted|need to be root to run|don't have permission to perform/, 'Tohle smí jen správce. Dej na začátek příkazu `sudo`.'],
  [/RTNETLINK answers: File exists/, 'Cesta do téhle sítě už v tabulce je. Přepíše ji `replace` místo `add`.'],
  [/RTNETLINK answers: No such process/, 'Takový řádek v tabulce cest není, takže není co smazat. Podívej se do `ip route`.'],
  [/RTNETLINK answers: Network is unreachable|(?:connect|port \d+)(?: \(tcp\) failed)?: Network is unreachable/, 'V tabulce cest není pro tuhle adresu žádný řádek a chybí i výchozí brána. Podívej se do `ip route`.'],
  [/RTNETLINK answers: No such device/, 'Chybí, kudy: za síť napiš `via` a adresu směrovače.'],
  [/Nexthop has invalid gateway/, 'Směrovač za `via` musí být ve stejné síti jako karta, kterou se k němu má jít. Zkontroluj jeho adresu, a jestli jsi napsal i `dev`, tak jméno karty.'],
  [/Address already assigned/, 'Tuhle adresu už karta má.'],
  [/ipv4: Address not found/, 'Takovou adresu karta nemá. Napiš ji přesně jako v `ip -br addr`, i s lomítkem.'],
  [/"dev" argument is required/, 'Chybí, na kterou kartu. Přidej `dev` a její jméno.'],
  [/(?:Cannot find device|Device) "(\S+)"/, (match) => `Karta \`${match[1]}\` tu není. Jména karet vypíše \`ip -br addr\`.`],
  [/Invalid prefix for given prefix length/, 'Před lomítkem má být adresa celé sítě, ne jednoho stroje. U /24 končí nulou.'],
  [/any valid prefix is expected rather than "(.*?)"/, (match) => (match[1] ? `\`${match[1]}\` není adresa, jakou \`ip\` čeká. Má čtyři čísla od 0 do 255 a za lomítkem nejvýš 32.` : 'V příkazu chybí adresa.')],
  [/is unknown, try "ip/, 'Tomuhle slovu `ip` nerozumí, nejspíš překlep.'],
  [/: Address already in use\s*$/, 'Na tomhle portu už poslouchá jiný program. Který, ukáže `sudo ss -tlnp`.'],
  [/Job for (\S+)\.service failed/, (match) => `Služba se nespustila. Proč, řekne \`systemctl status ${match[1]}\`.`],
  [/Failed to \w+ (\S+)\.service: .*(?:authentication|Access denied)/i, 'Služby smí spouštět jen správce. Dej na začátek příkazu `sudo`.'],
  [/ss: wrong state name/, 'Takový stav `ss` nezná. Bere jen celá jména: `established`, `listening`, `syn-sent`, `time-wait`, `close-wait`.'],
  [/Must specify 'tcp' or 'udp'/, 'Víc portů v jednom pravidle chce i protokol, třeba `allow 80,8080/tcp`.'],
  [/ERROR: (?:Invalid syntax|Bad port|Port ranges|Bad source address|Wrong number|Need 'to'|Unsupported protocol)|Could not find a profile/, 'Tomuhle pravidlu `ufw` nerozumí. Pro všechny má tvar `allow 80/tcp`, jen pro jednu síť `allow from 10.0.0.0/24 to any port 80 proto tcp`.'],
  [/Could not delete non-existent rule$/m, 'Takové pravidlo tu není. Musí být napsané stejně jako v `sudo ufw status`.'],
  [/ssh: connect to host \S+ port \d+: Connection timed out/, 'Nikdo neodpověděl. Buď je v adrese překlep, nebo na server vede jiná cesta, nebo spojení zahazuje firewall.'],
  [/No route to host|Destination Host Unreachable/, 'Neozval se ten, komu měl stroj paket předat. Když je adresa v jeho síti, cíl je vypnutý nebo má jinou adresu. Když je mimo ni a hlásí to stroj, na kterém jsi, neodpovídá směrovač. Který to je, ukáže `ip route get` s tou adresou.'],
  [/curl: \(28\)/, 'Nikdo neodpověděl. Buď tam nevede cesta, nebo spojení cestou někdo zahazuje.'],
  [/curl: \((?:1|52)\)/, 'Spojení se navázalo, ale na tomhle portu není web, takže si s ním `curl` nerozumí. Jestli je port otevřený, zjistíš přes `nc -zv`.'],
  [/curl: \(3\) .*Port number|nc: port number/, 'Port je číslo od 1 do 65535. V adrese stojí za dvojtečkou, u `nc` za mezerou.'],
  [/curl: \(35\)/, 'Na tomhle portu se mluví http, ne https. Napiš adresu s `http://`.'],
  [/curl: option (\S+): (?:expected|requires)/, (match) => `Za \`${match[1]}\` patří počet vteřin, třeba 3.`],
  [/nc: timeout (?:invalid|too small)/, 'Za `-w` patří počet vteřin, celé číslo, třeba 3.'],
  [/curl: \(7\)/, 'Spojení se nenavázalo. Buď stroj port odmítl, nejspíš protože na něm nikdo neposlouchá, nebo k němu nevede cesta. Přesný důvod řekne `nc -zv`, adresa a port za mezeru.'],
  [/(\S+): Name or service not known|Could not resolve host: (\S+)/, 'Tohle jméno tu nikdo nezná. Lekce o sítích používají adresy, zkratky z ~/.ssh/config zná jen SSH.'],
];

// ---------------------------------------------------------------- lekce

const l1 = {
  id: 'adresa-a-sit', title: 'Adresa a síť', about: 'Karty, adresy, co znamená /24 a jak stroj najde souseda.',
  setup: 'Sedíš doma u notebooku. Doma máš router a síťovou tiskárnu, ve vzdálené serverovně dva servery, vps-01 a vps-02. Než se pustíš do serverů, podívej se, jak je připojený tvůj vlastní stroj.',
  world: (seed) => netWorld(seed, (_, add) => webs(add)),
  steps: [
    {
      id: 'karty', title: 'Jaké mám adresy', on: 'notebook',
      why: 'Do sítě je stroj připojený síťovou kartou a na kartě má IP adresu. Podle ní ho ostatní najdou. Když něco nejde, začni tím, co máš u sebe.',
      command: 'ip -br addr', parts: [['ip', 'nástroj na síť v Linuxu'], ['-br', 'stručně, jedna karta na řádek (brief)'], ['addr', 'vypiš adresy']],
      check: (S) => saw(S, 'addr:notebook', '192.168.1.20/24'), shows: ['lo ', '192.168.1.20/24', 'fe80:'], done: 'znáš svoji adresu',
      result: '`eth0` je tvoje karta a má adresu 192.168.1.20. Na skutečném počítači se může jmenovat jinak, třeba `enp3s0` nebo `wlan0`. `lo` je smyčka: přes 127.0.0.1 mluví stroj sám se sebou. Adresy s dvojtečkami jsou IPv6, ty teď nech být.',
      link: ADDR_LINK,
    },
    {
      id: 'maska', title: 'Co znamená /24', on: 'notebook',
      why: 'Za adresou je lomítko a číslo. Říká, jak velká je síť, do které karta patří. Podívej se na jednu kartu podrobně.',
      command: 'ip addr show eth0', parts: [['show', 'ukaž'], ['eth0', 'jen tuhle kartu']],
      check: (S) => saw(S, 'addr:notebook', 'inet 192.168.1.20/24 brd 192.168.1.255'), shows: ['link/ether', 'brd 192.168.1.255'], done: 'víš, kdo je s tebou v síti',
      result: 'IPv4 adresa má 32 bitů, každé ze čtyř čísel osm. `/24` znamená, že prvních 24 bitů, tedy první tři čísla, určuje síť a poslední číslo stroj v ní. Do tvojí sítě patří 192.168.1.0 až 192.168.1.255. První adresa označuje síť samotnou a poslední (`brd`) znamená „všichni v síti“, takže na stroje zbývá 254. `link/ether` je MAC adresa, tedy adresa samotné karty.',
      link: ['RFC 4632: zápis s lomítkem', rfc(4632, '3.1')], advice: (S) => (/-br/.test(S.history.at(-1) ?? '') ? 'Stručný výpis celý řádek neukáže. Pusť to bez `-br`.' : null),
    },
    {
      id: 'soused', title: 'Zeptej se souseda', on: 'notebook',
      why: `Tiskárna má adresu ${PRINTER}. První tři čísla má stejná jako ty, takže jste ve stejné síti a mluvíte spolu přímo. Zkus, jestli odpoví.`,
      command: `ping -c 2 ${PRINTER}`, parts: [['ping', 'pošle dotaz „jsi tam?“ a čeká na odpověď'], ['-c 2', 'dva dotazy a dost (count)'], [PRINTER, 'koho se ptáš']],
      check: (S) => saw(S, `ping:${PRINTER}:notebook`, ' 0% packet loss'), shows: [/\b2 received/, ' 0% packet loss', ' time='], done: 'tiskárna odpovídá',
      result: 'Dva dotazy odešly, dvě odpovědi přišly, ztráta 0 %. `time` je doba tam a zpátky, v domácí síti zlomek milisekundy.',
      link: PING_LINK,
    },
    {
      id: 'sousede', title: 'Jak ho notebook našel', on: 'notebook',
      why: 'Po drátě se neposílá na IP adresu, ale na MAC adresu karty. Notebook si ji musel nejdřív zjistit. Koho už zná, má v tabulce sousedů.',
      command: 'ip neigh', parts: [['neigh', 'sousedé (neighbours) ve stejné síti']],
      check: (S) => saw(S, 'neigh:notebook', `${PRINTER} dev eth0 lladdr`), shows: [`${PRINTER} dev eth0 lladdr`], done: 'vidíš, čí je která karta',
      result: 'Notebook se zeptal celé sítě „kdo má 192.168.1.30?“ a tiskárna odpověděla svojí MAC adresou, tou za `lladdr`. Tomuhle dotazu se říká ARP. `REACHABLE` je ověřený před chvílí, `STALE` chvíli nepoužitý a `FAILED` ten, kdo se neozval.',
      link: ['ip-neighbour(8): stavy sousedů', ubuntu('ip-neighbour', 8, 'reachable')], advice: (S) => (S.facts['neigh:notebook'] === undefined || saw(S, 'neigh:notebook', PRINTER) ? null : `V tabulce je jen ten, s kým notebook mluvil. Pusť nejdřív \`ping -c 2 ${PRINTER}\`.`),
    },
    {
      id: 'dve-karty', title: 'Server se dvěma sítěmi', on: null,
      why: 'Teď server. Stroj může mít karet víc a každá vede do jiné sítě.',
      command: 'ssh vps-01\nip -br addr', parts: [['ssh vps-01', 'přihlásí tě, klíč i zkratku už máš'], ['ip -br addr', 'totéž co doma, jen o stroji, na kterém jsi']],
      check: (S) => saw(S, 'addr:vps-01', '203.0.113.11/24', '10.0.0.11/24'), shows: ['203.0.113.11/24', '10.0.0.11/24'], done: 'víš, že vps-01 je ve dvou sítích',
      result: '`eth0` s adresou 203.0.113.11 vede do internetu, přes ni jsi přišel. `eth1` s adresou 10.0.0.11 vede do vnitřní sítě serverovny, kde je i vps-02. K čemu dvě sítě jsou, je v další lekci.',
      link: ADDR_LINK, advice: (S) => (S.shell.at(-1).host === 'notebook' && saw(S, 'addr:notebook') ? 'Tohle je pořád notebook. Nejdřív se přihlas: `ssh vps-01`.' : null),
    },
    {
      id: 'pridat', title: 'Přidej kartě adresu', on: 'vps-01',
      why: 'Karta může mít adres víc. Zkus jednu přidat, za chvíli ji zase smažeš.',
      command: 'sudo ip addr add 10.0.0.77/24 dev eth1\nip -br addr', parts: [['sudo', 'měnit síť smí jen správce'], ['add 10.0.0.77/24', 'nová adresa i s velikostí sítě'], ['dev eth1', 'na kterou kartu (device)']],
      check: (S) => saw(S, 'addr:vps-01', '10.0.0.77/24') && placed(S, 'vps-01', 'eth1', '10.0.0.77') && !placed(S, 'vps-01', 'eth0', '10.0.0.77'), shows: ['10.0.0.11/24 10.0.0.77/24'], done: 'karta má dvě adresy',
      result: 'Změna platí hned, žádný restart. Bez `/24` by nová adresa dostala `/32`, tedy síť, ve které je úplně sama. Kdyby na kartě nebyla ještě ta první, stroj by neznal cestu ani k sousedům. A pozor: co nastavíš přes `ip`, zmizí s restartem stroje. Natrvalo to na Ubuntu patří do souborů v `/etc/netplan`.',
      link: ['Ubuntu Server: dočasná adresa', `${NETWORKS}#temporary-ip-address-assignment`],
      advice: (S) => (addrs(S, 'vps-01', 'eth1').some(({ ip, len }) => ip === '10.0.0.77' && len !== 24) ? 'Adresa má u sebe špatnou velikost sítě. Smaž ji tak, jak ji vypisuje `ip -br addr`, a přidej ji s `/24`.' : placed(S, 'vps-01', 'eth0', '10.0.0.77') ? 'Přidal jsi ji na `eth0`, patří na `eth1`. Smaž ji, `sudo ip addr del 10.0.0.77/24 dev eth0`, a přidej znovu.' : spare(S, 'vps-01', '10.0.0.77') ?? (placed(S, 'vps-01', 'eth1', '10.0.0.77') ? 'Adresa je přidaná. Podívej se na ni: `ip -br addr`.' : null)),
    },
    {
      id: 'odebrat', title: 'A zase ji smaž', on: 'vps-01',
      why: 'Adresu, kterou nikdo nepotřebuje, na kartě nenechávej. Dávej pozor, kterou mažeš: kdybys smazal tu, přes kterou jsi připojený, odřízneš se od serveru.',
      command: 'sudo ip addr del 10.0.0.77/24 dev eth1\nip -br addr', parts: [['del 10.0.0.77/24', 'smaž přesně tuhle adresu'], ['dev eth1', 'z téhle karty']],
      check: (S) => saw(S, 'addr:vps-01', `${INNER['vps-01']}/24`) && placed(S, 'vps-01', 'eth1', INNER['vps-01']) && !extra(S, 'vps-01'), shows: [(S, output) => !output.includes('10.0.0.77')], done: 'na kartě je zase jen původní adresa',
      result: 'Zůstala jen 10.0.0.11. Celé tři příkazy, vypsat, přidat a smazat, ti na adresy stačí.',
      link: ['ip-address(8): smazání adresy', ubuntu('ip-address', 8, 'ip_address_delete_-_delete_protocol_address')],
      advice: (S) => (placed(S, 'vps-01', 'eth1', INNER['vps-01']) ? spare(S, 'vps-01', '10.0.0.77') ?? (extra(S, 'vps-01') ? null : 'Smazaná je. Přesvědč se: `ip -br addr`.') : 'Smazal jsi i původní adresu 10.0.0.11. Vrať ji: `sudo ip addr add 10.0.0.11/24 dev eth1`.'),
    },
    {
      id: 'sam', title: 'Teď sám: server v cizí síti',
      begin(S) {
        cardOf(S.hosts['vps-02'], 'eth1').addrs = [{ ip: '10.0.1.12', len: 24, set: true }];
        return 'Kolega mezitím zapojil vps-02 do vnitřní sítě.';
      },
      why: `Vnitřní síť serverovny je 10.0.0.0/24 a vps-02 v ní má mít adresu ${INNER['vps-02']}. Kolega ji nastavoval ručně a vps-01 na něj teď vnitřní sítí nedosáhne. Přes internet se na oba servery přihlásíš normálně.`,
      goals: [
        { text: `vps-01 a vps-02 na sebe dosáhnou vnitřní sítí, vps-02 má adresu ${INNER['vps-02']}.`, check: (S) => placed(S, 'vps-02', 'eth1', INNER['vps-02']) && inside(S, 'vps-01', INNER['vps-02']) },
        { text: 'Na vnitřní kartě vps-02 nezbyla žádná jiná adresa.', check: (S) => addrs(S, 'vps-02', 'eth1').map(({ ip }) => ip).join() === INNER['vps-02'] },
      ],
      help: [
        ['exit', 'Zpátky na notebook.'], ['ssh vps-02', 'Přes internet se tam dostaneš.'], ['ip -br addr', 'Na eth1 je 10.0.1.12/24. To je síť 10.0.1, ne 10.0.0.'],
        ['sudo ip addr add 10.0.0.12/24 dev eth1', 'Přidej správnou adresu i s /24.'], ['sudo ip addr del 10.0.1.12/24 dev eth1', 'Smaž chybnou.'], ['exit', 'A zkouška z druhé strany.'], ['ssh vps-01', ''], [`ping -c 2 ${INNER['vps-02']}`, 'vps-02 odpovídá.'],
      ],
      result: 'Stačilo jedno číslo a dva servery vedle sebe se neviděly. Adresa i lomítko musí sedět na obou stranách.',
      link: ['ip-address(8): přidání adresy', ubuntu('ip-address', 8, 'ip_address_add_-_add_new_protocol_address.')],
      advice(S) {
        const mine = addrs(S, 'vps-02', 'eth1');
        if (mine.some(({ ip, len }) => ip === INNER['vps-02'] && len !== 24)) return 'Adresa 10.0.0.12 na vps-02 má u sebe špatnou velikost sítě. Smaž ji tak, jak ji vypisuje `ip -br addr`, a přidej ji s `/24`.';
        const stray = addrs(S, 'vps-02', 'eth0').find(({ ip }) => ip === INNER['vps-02']);
        if (stray) return `Vnitřní adresu jsi dal na \`eth0\` na vps-02, to je karta do internetu. Patří na \`eth1\`, odtud ji smaž: \`sudo ip addr del ${stray.ip}/${stray.len} dev eth0\`.`;
        return addrs(S, 'vps-01', 'eth1').some(({ ip }) => ip === INNER['vps-01']) ? null : 'vps-01 přišel o svoji vnitřní adresu 10.0.0.11/24. Vrať mu ji.';
      },
    },
  ],
  summary: ['`ip -br addr` ukáže karty a adresy stroje, `lo` a 127.0.0.1 je stroj sám.', '/24 znamená, že první tři čísla určují síť. Kdo je má stejná, je soused a mluví se s ním přímo.', '`ip addr add` a `del` platí hned, ale jen do restartu.'],
};

const KUBA = `${HOME}/kuba.conf`;
const STATS = '/etc/krypta/statistiky.conf';
const RANK = '/etc/krypta/zebricek.conf';
const target = (unit, about, cil) => confText(unit, about, { cil });
const l2 = {
  id: 'vnitrni-a-verejne', title: 'Vnitřní a veřejné adresy', about: 'Proč tě server vidí pod jinou adresou, co je NAT a kterou adresu komu dát.',
  setup: 'Oba servery mají dvě adresy a tvůj notebook jednu, která začíná 192.168. Dneska zjistíš, proč nejsou všechny adresy stejně dobré a proč se na některou z internetu nikdo nedostane.',
  world: (seed) => netWorld(seed, (_, add) => {
    webs(add);
    add('vps-01', 'hra', PLAYED);
    add('vps-02', 'databaze', { ...DB, set: { bind: INNER['vps-02'], port: 5432 } });
    add('vps-01', 'statistiky', { about: 'Statistiky hráčů', conf: STATS, calls: true, set: { cil: `${IP['vps-02']}:5432` } });
  }),
  steps: [
    {
      id: 'verejna', title: 'Kdo jsem pro server', on: 'notebook',
      why: 'Web na vps-01 vypíše, z jaké adresy jsi přišel. Porovnej ji s tou, kterou má tvoje karta.',
      command: `ip -br addr\ncurl http://${IP['vps-01']}`, parts: [['curl', 'stáhne stránku a vypíše ji'], [IP['vps-01'], 'veřejná adresa vps-01']],
      check: (S) => saw(S, 'addr:notebook', '192.168.1.20') && got(S, 'notebook', IP['vps-01']).includes(PUBLIC_HOME), shows: [PUBLIC_HOME], done: 'znáš obě svoje adresy',
      result: `Karta má 192.168.1.20, ale server vidí ${PUBLIC_HOME}. To je adresa tvého domácího routeru. Router v odchozích paketech přepíše tvoji adresu na svoji, zapamatuje si, kdo se ptal, a odpověď ti předá. Říká se tomu překlad adres, NAT. Celá domácnost tak vystačí s jednou veřejnou adresou.`,
      link: ['RFC 3022: jak překlad adres funguje', rfc(3022, '2.2')], advice: (S) => { const page = got(S, 'notebook', IP['vps-01']); return !page ? null : page.includes(PUBLIC_HOME) ? 'Stránku máš, ještě si vypiš svoji adresu: `ip -br addr`.' : `Tahle odpověď tvoji adresu neobsahuje. Vypíše ji stránka webu: \`curl http://${IP['vps-01']}\`.`; },
    },
    {
      id: 'vyhrazene', title: 'Adresy, které v internetu nejsou', on: null,
      why: `Doma jsi mluvil s tiskárnou na ${PRINTER}. Zkus totéž z vps-01.`,
      command: `ssh vps-01\ncurl --connect-timeout 3 http://${PRINTER}`, parts: [['--connect-timeout 3', 'když se spojení do tří vteřin nenaváže, vzdej to'], [PRINTER, 'tvoje tiskárna doma']],
      check: (S) => saw(S, `curl:vps-01:${PRINTER}:80`, '(28)'), shows: ['curl: (28)', 'Timeout was reached'], done: 'víš, že na vnitřní adresu se z internetu nikdo nedostane',
      result: 'Nikdo neodpověděl. Adresy 10.0.0.0/8, 172.16.0.0/12 a 192.168.0.0/16 jsou vyhrazené pro vnitřní sítě. Stejnou adresu jako tvoje tiskárna mají zařízení v tisících jiných domácností, takže v internetu k nim cesta nevede a být nemůže.',
      link: ['RFC 1918: vyhrazené rozsahy', rfc(1918, '3')], advice: (S) => (S.facts[`curl:notebook:${PRINTER}:80`] || got(S, 'notebook', PRINTER) ? 'Z notebooku se na tiskárnu dostaneš. Zkus to z vps-01.' : null),
    },
    {
      id: 'uvnitr', title: 'Uvnitř serverovny', on: 'vps-01',
      why: 'I servery mají vnitřní adresy, a mezi sebou je používat můžou. Oba jsou totiž ve stejné vnitřní síti 10.0.0.0/24.',
      command: `curl http://${INNER['vps-02']}`, parts: [[INNER['vps-02'], 'vnitřní adresa vps-02']],
      check: (S) => got(S, 'vps-01', INNER['vps-02']).includes(INNER['vps-01']), shows: [INNER['vps-01']], done: 'servery spolu mluví vnitřní sítí',
      result: `vps-02 vidí 10.0.0.11, tedy opravdovou adresu vps-01. Nikdo ji cestou nepřepsal, protože paket vnitřní síť neopustil. Databáze a další věci, které nemá vidět celý svět, patří právě sem.`,
      link: ['RFC 1918: k čemu vnitřní adresy jsou', rfc(1918, '2')],
    },
    {
      id: 'zvenku', title: 'Totéž zvenku', on: null,
      why: 'A teď se zeptej na stejnou adresu z notebooku.',
      command: `exit\ncurl --connect-timeout 3 http://${INNER['vps-02']}`, parts: [['exit', 'zpátky na notebook'], [INNER['vps-02'], 'pořád vnitřní adresa vps-02']],
      check: (S) => saw(S, `curl:notebook:${INNER['vps-02']}:80`, '(28)'), shows: ['curl: (28)'], done: 'víš, odkud vnitřní adresa funguje a odkud ne',
      result: `Ticho. vps-02 má dvě adresy a kterou použít, záleží na tom, odkud jdeš: ze serverů ${INNER['vps-02']}, odjinud ${IP['vps-02']}.`,
      link: ['RFC 1918: vyhrazené rozsahy', rfc(1918, '3')],
    },
    {
      id: 'nastaveni', title: 'Adresa v nastavení', on: null,
      why: `Na vps-01 běží program na statistiky, který si má číst data z databáze na vps-02. Databáze poslouchá jen ve vnitřní síti, ale v nastavení je veřejná adresa. Přepiš ji a službu restartuj, nastavení si čte jen při startu.`,
      command: `ssh vps-01\nsudo nano ${STATS}\nsudo systemctl restart statistiky\nsystemctl status statistiky`, parts: [['sudo nano', 'editor, soubor patří správci'], ['restart statistiky', 'zastaví program a pustí ho znovu'], ['status', 'běží? a co naposledy hlásil']],
      then: ['V editoru změň adresu tak, aby soubor vypadal jako níž, ulož ho a zavři.'], file: [STATS, target('statistiky', 'Statistiky hráčů', `${INNER['vps-02']}:5432`)],
      check: (S) => caller(S, 'vps-01', 'statistiky')?.state === 'open' && saw(S, 'unit:vps-01', `hlídám ${INNER['vps-02']}:5432`), shows: ['active (running)', `${INNER['vps-02']}:5432`], done: 'statistiky čtou z databáze vnitřní sítí',
      result: 'Za dvojtečkou je port, 5432 používá databáze PostgreSQL. O portech je kurz TCP/IP. Soubor sám o sobě nic nezmění, nová adresa platí až po restartu.',
      link: ['systemctl(1)', ubuntu('systemctl', 1, 'commands')],
      advice: (S) => service(S, 'vps-01', 'statistiky') ?? (joined(S, 'vps-01', 'statistiky', DB.name) ? 'Program už běží s novou adresou. Podívej se na něj: `systemctl status statistiky`.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: komu kterou adresu',
      begin(S) {
        addDaemon(S, S.hosts['vps-01'], 'zebricek', { about: 'Žebříček hráčů', conf: RANK, calls: true, set: { cil: '127.0.0.1:5432' } });
        S.hosts.notebook.fs[KUBA] = vfs.file(`# Nastavení hry pro Kubu, pošli mu ho mailem\nserver = ${INNER['vps-01']}:8080\n`, 'dev');
        return 'Na vps-01 přibyla služba zebricek a na notebooku soubor kuba.conf.';
      },
      why: `Na vps-01 běží nová služba \`zebricek\`, která má číst databázi na vps-02. Programátor nechal v \`${RANK}\` adresu, která mu fungovala u něj na počítači. A kamarád Kuba si chce doma zahrát na vps-01, hra běží na portu 8080. Soubor \`~/kuba.conf\` pro něj máš na notebooku připravený, jen s adresou, která u něj fungovat nebude.`,
      goals: [
        { text: 'Služba zebricek na vps-01 je připojená k databázi na vps-02.', check: (S) => joined(S, 'vps-01', 'zebricek', DB.name) },
        { text: 'V souboru kuba.conf na notebooku je adresa, na které se ke hře připojí kdokoli z internetu.', check: (S) => values(S, 'notebook', KUBA, 'server').join() === `${IP['vps-01']}:8080` },
      ],
      help: [
        [`cat ${RANK}`, 'Na vps-01, z notebooku tam vede `ssh vps-01`. Míří na 127.0.0.1, tedy na vps-01 samotný, a tam databáze není.'], [`sudo nano ${RANK}`, `Adresa vps-02 ve vnitřní síti. V souboru má být:\n${target('zebricek', 'Žebříček hráčů', `${INNER['vps-02']}:5432`)}`],
        ['sudo systemctl restart zebricek', 'Teprve teď si novou adresu přečte.'], ['exit', 'Zpátky na notebook.'], ['nano ~/kuba.conf', `Kuba není v serverovně, takže veřejná adresa. V souboru má být:\n# Nastavení hry pro Kubu, pošli mu ho mailem\nserver = ${IP['vps-01']}:8080`], [`curl http://${IP['vps-01']}:8080`, 'Zkouška zvenku: hra odpovídá.'],
      ],
      result: '127.0.0.1 je pokaždé jiný stroj, vždycky ten, na kterém program běží. Vnitřní adresa platí v serverovně a veřejná odkudkoli. Špatná adresa v nastavení je jedna z nejčastějších chyb vůbec.',
      link: ['RFC 1918: vyhrazené rozsahy', rfc(1918, '3')],
      advice(S) {
        const trouble = service(S, 'vps-01', 'zebricek');
        if (trouble && plan(S, S.hosts['vps-01'], 'zebricek').error) return trouble;
        const cil = setting(S, 'vps-01', RANK, 'cil');
        if (cil?.startsWith(IP['vps-02'])) return 'Databáze na veřejné adrese neposlouchá. Servery spolu mluví vnitřní sítí.';
        if (cil?.startsWith(`${INNER['vps-02']}:`) && !cil.endsWith(':5432')) return 'Adresa databáze je správně, ale za dvojtečkou má být její port 5432.';
        if (trouble) return trouble;
        if (values(S, 'notebook', KUBA, 'server').length > 1) return 'V souboru `~/kuba.conf` je řádek `server` víckrát, takže Kuba neví, který platí. Nech tam jen ten správný.';
        const server = setting(S, 'notebook', KUBA, 'server') ?? '';
        const [ip] = server.split(':');
        if (isIp(ip) && ip === IP['vps-02']) return 'Hra pro Kubu běží na vps-01, tohle je adresa vps-02.';
        if (ip === IP['vps-01'] && !server.endsWith(':8080')) return 'Adresa pro Kubu je správně, ještě k ní za dvojtečku patří port 8080.';
        return isIp(ip) && inNet(ip, '192.168.0.0', 16) ? 'Adresa 192.168… platí jen u tebe doma, Kuba je v jiné síti.' : null;
      },
    },
  ],
  summary: ['10.0.0.0/8, 172.16.0.0/12 a 192.168.0.0/16 jsou vnitřní adresy. Z internetu na ně nevede cesta.', 'Domácí router přepisuje adresu odesílatele na svoji veřejnou. Je to NAT a server pak vidí router, ne tebe.', 'Mezi servery používej vnitřní adresy, pro ostatní veřejnou. 127.0.0.1 je vždycky ten stroj, na kterém program běží.'],
};

const BACKUPS = '10.0.50.0/24';
const viaInner = (S, name) => inside(S, name, BACKUP);
const gateOf = (S, name) => lookup(S.hosts[name], '198.51.100.7')?.via ?? null;
/** Co je špatně na cestách serveru `name`, nebo null. Rozhoduje řádek, který opravdu vyhrává. */
function pathTrouble(S, name) {
  const { routes } = S.hosts[name].net;
  const gate = gateOf(S, name);
  const fix = `Oprav to: \`sudo ip route replace default via ${GATE.pub}\`.`;
  if (gate !== GATE.pub) return `${!routes.some(({ to }) => to === 'default') ? `${name} nemá výchozí bránu, takže neví, kudy odpovídat do internetu.` : !gate ? `Výchozí cesta na ${name} nemá bránu, takže stroj hledá celý internet rovnou na drátě.` : gate === GATE.priv ? `Výchozí brána na ${name} je vnitřní směrovač a ten do internetu nevede.` : `Výchozí brána na ${name} je ${gate}. Má být ${GATE.pub}.`} ${fix}`;
  if (viaInner(S, name)) return null;
  const add = `\`sudo ip route replace ${BACKUPS} via ${GATE.priv}\``;
  const best = lookup(S.hosts[name], BACKUP); // null: k zálohám nevede vůbec nic, ani výchozí cesta
  const slim = [best, ...routes].find((one) => one && one.to !== 'default' && !one.link && Number(one.to.split('/')[1]) > 24 && inNet(one.to.split('/')[0], BACKUP, 24));
  if (slim) return `Řádek \`${slim.to.replace('/32', '')}\` v tabulce cest na ${name} platí jen pro ${slim.to.endsWith('/32') ? 'jediný stroj' : 'kousek sítě'}. Smaž ho, \`sudo ip route del ${slim.to.replace('/32', '')}\`, a přidej celou síť: ${add}.`;
  return !best || best.to === 'default' || best.link || best.via === GATE.priv ? null : `Cesta k zálohám vede na ${name} přes ${best.via ?? 'kartu přímo'}, ale pustí tě k nim jen vnitřní směrovač ${GATE.priv}. Správně je ${add}.`;
}
const l3 = {
  id: 'cesta-ven', title: 'Cesta ven', about: 'Tabulka cest, výchozí brána, tracepath a jak přidat cestu do další sítě.',
  setup: 'Se sousedem mluvíš přímo. Jenže server je na druhém konci města a mezi vámi je několik směrovačů. Dneska uvidíš, jak se stroj rozhoduje, komu paket předá.',
  world: (seed) => netWorld(seed, (_, add) => webs(add)),
  steps: [
    {
      id: 'tabulka', title: 'Tabulka cest', on: 'notebook',
      why: 'Každý stroj má tabulku, podle které posílá pakety. Není to mapa internetu, jen seznam: do téhle sítě tudy, do ostatních tamtudy.',
      command: 'ip route', parts: [['route', 'cesty (routes)']],
      check: (S) => saw(S, 'route:notebook', `default via ${GATE.home}`), shows: [`default via ${GATE.home}`, '192.168.1.0/24 dev eth0'], done: 'znáš svoji výchozí bránu',
      result: `\`192.168.1.0/24 dev eth0\`: do vlastní sítě rovnou kartou. \`default via ${GATE.home}\`: všechno ostatní předej téhle adrese. To je výchozí brána, u tebe doma router. Kam dál, je jeho starost.`,
      link: ROUTE_LINK,
    },
    {
      id: 'kudy', title: 'Kudy půjde tenhle paket', on: 'notebook',
      why: 'Nemusíš tabulku luštit. Zeptej se přímo na jednu adresu, jednou na souseda a jednou na server.',
      command: `ip route get ${PRINTER}\nip route get ${IP['vps-01']}`, parts: [['get', 'kterou cestu bys použil?'], [PRINTER, 'tiskárna ve stejné síti'], [IP['vps-01'], 'server v internetu']],
      check: (S) => saw(S, `get:${PRINTER}:notebook`, 'dev eth0') && saw(S, `get:${IP['vps-01']}:notebook`, `via ${GATE.home}`), shows: [`${IP['vps-01']} via ${GATE.home}`], done: 'umíš zjistit cestu k jedné adrese',
      result: 'K tiskárně jde paket rovnou, u serveru je `via`, tedy přes bránu. Když na adresu sedí řádků víc, vyhraje ten nejpřesnější, s největším číslem za lomítkem. `default` je vlastně /0, takže přijde na řadu, až když nesedí nic jiného.',
      link: ['ip-route(8): ip route get', ubuntu('ip-route', 8, 'ip~7')], advice: (S) => (S.facts[`get:${PRINTER}:notebook`] && !S.facts[`get:${IP['vps-01']}:notebook`] ? `Cestu k sousedovi máš, chybí ještě cesta k serveru: \`ip route get ${IP['vps-01']}\`.` : null),
    },
    {
      id: 'skoky', title: 'Všechny směrovače po cestě', on: 'notebook',
      why: 'Router předá paket dalšímu směrovači a ten zase dalšímu. `tracepath` je vypíše jeden po druhém.',
      command: `tracepath -n ${IP['vps-01']}`, parts: [['tracepath', 'vystopuj cestu'], ['-n', 'jen adresy, nehledej k nim jména'], [IP['vps-01'], 'cíl']],
      check: (S) => saw(S, `trace:${IP['vps-01']}:notebook`, 'reached'), shows: [GATE.home, 'reached', 'hops 4'], done: 'vidíš cestu až k serveru',
      result: `První je tvůj router, pak poskytovatel, vstup do serverovny a nakonec cíl, \`reached\`. Řádek s prvním směrovačem bývá ve výpisu dvakrát. Funguje to přes životnost paketu (TTL): každý směrovač ji sníží o jedničku, a komu dojde na nulu, ten to ohlásí zpátky. \`tracepath\` posílá pakety s životností 1, 2, 3 a tak najde všechny.`,
      link: ['tracepath(8): jak číst výpis', ubuntu('tracepath', 8, 'output')],
    },
    {
      id: 'server', title: 'Jak to má server', on: null,
      why: 'Server se dvěma kartami má v tabulce víc řádků.',
      command: 'ssh vps-01\nip route', parts: [['ip route', 'tabulka stroje, na kterém jsi']],
      check: (S) => saw(S, 'route:vps-01', `default via ${GATE.pub}`, '10.0.0.0/24 dev eth1'), shows: [`default via ${GATE.pub}`, '10.0.0.0/24 dev eth1'], done: 'víš, co jde na serveru kterou kartou',
      result: `Do vnitřní sítě 10.0.0.0/24 kartou \`eth1\`, k veřejným sousedům kartou \`eth0\` a všechno ostatní přes bránu ${GATE.pub}. Výchozí brána je jen jedna. Kdyby chyběla, server by neuměl odpovědět nikomu mimo svoje sítě, tedy ani tobě.`,
      link: ROUTE_LINK,
    },
    {
      id: 'bloudi', title: 'Paket, který bloudí', on: 'vps-01',
      why: `Zálohy jsou na stroji ${BACKUP}. Do sítě ${BACKUPS} vede vnitřní směrovač ${GATE.priv}, jenže vps-01 o ní nemá v tabulce ani řádek. Kudy paket pošle?`,
      command: `tracepath -n -m 5 ${BACKUP}`, parts: [['-m 5', 'nejvýš pět skoků, ať nečekáš na třicet'], [BACKUP, 'stroj se zálohami']],
      check: (S) => saw(S, `trace:${BACKUP}:vps-01`, GATE.pub, 'no reply'), shows: [GATE.pub, 'no reply'], done: 'víš, kam se paket ztratil',
      result: `Šel přes výchozí bránu ${GATE.pub} do internetu a tam o síti 10.x nikdo neví. \`no reply\` samo o sobě ještě neznamená chybu, některé směrovače jen neodpovídají. Tady je ale vidět, že paket odešel úplně jinudy, než měl.`,
      link: ['tracepath(8): co znamenají řádky', ubuntu('tracepath', 8, 'output')],
    },
    {
      id: 'pridat-cestu', title: 'Ukaž mu cestu', on: 'vps-01',
      why: 'Přidej do tabulky řádek: do téhle sítě přes tenhle směrovač.',
      command: `sudo ip route add ${BACKUPS} via ${GATE.priv}\ncurl http://${BACKUP}`, parts: [['add', 'přidej cestu'], [BACKUPS, 'do celé téhle sítě'], [`via ${GATE.priv}`, 'přes tenhle směrovač, musí být soused']],
      check: (S) => viaInner(S, 'vps-01') && got(S, 'vps-01', BACKUP) !== '', shows: ['Zálohy'], done: 'vps-01 dosáhne na zálohy',
      result: 'Nový řádek je přesnější než `default`, takže má přednost. Když už cesta do sítě existuje, `add` odmítne s `File exists`. Přepíše ji `ip route replace` se stejným zápisem, a to i u výchozí brány: `ip route replace default via adresa`. Trvale se cesty zapisují do netplanu, stejně jako adresy.',
      link: ['netplan: cesty', ubuntu('netplan', 5, 'Routing')],
      advice: (S) => pathTrouble(S, 'vps-01') ?? (viaInner(S, 'vps-01') ? `Cesta je přidaná. Vyzkoušej ji: \`curl http://${BACKUP}\`.` : null),
    },
    {
      id: 'sam', title: 'Teď sám: server, který neodpovídá',
      begin(S) {
        S.hosts['vps-02'].net.routes = [{ to: 'default', via: '203.0.113.254', dev: 'eth0', proto: 'static' }];
        return 'Na vps-02 někdo v noci měnil síť.';
      },
      why: `Web na vps-02 (\`http://${IP['vps-02']}\`) z notebooku neodpovídá a nejde se tam ani přihlásit. Stroj přitom běží a z vps-01 na něj vnitřní sítí dosáhneš, \`ssh vps-02\` tam funguje. Brána do internetu je v serverovně ${GATE.pub}. A když už tam budeš, vps-02 má taky dosáhnout na zálohy ${BACKUP} přes vnitřní směrovač ${GATE.priv}.`,
      goals: [
        { text: 'Web na vps-02 odpovídá z notebooku.', check: (S) => opens(S, 'notebook', IP['vps-02'], 80) },
        { text: `vps-02 dosáhne na zálohy ${BACKUP} vnitřní sítí.`, check: (S) => viaInner(S, 'vps-02') && opens(S, 'vps-02', BACKUP, 80) },
      ],
      help: [
        ['ssh vps-02', 'Z vps-01, kde jsi. Z notebooku to teď nejde, tam se nejdřív přihlas na vps-01.'], ['ip route', 'Výchozí brána je 203.0.113.254 a na té adrese nikdo není.'], [`sudo ip route replace default via ${GATE.pub}`, 'Přepiš ji na správnou.'],
        [`sudo ip route add ${BACKUPS} via ${GATE.priv}`, 'A cesta k zálohám.'], [`curl http://${BACKUP}`, 'Zálohy odpovídají.'], ['exit', 'Zpátky na vps-01.'], ['exit', 'Zpátky na notebook.'], [`curl http://${IP['vps-02']}`, 'Web odpovídá i zvenku.'],
      ],
      result: 'Dotaz na server celou dobu docházel. Nedocházela odpověď, protože server ji předával bráně, která neexistuje. Cesta musí fungovat oběma směry.',
      link: ['ip-route(8)', ubuntu('ip-route', 8, 'examples')],
      advice: (S) => (JSON.stringify(S.hosts['vps-02'].net.routes) === JSON.stringify(S.course.backup?.hosts['vps-02'].net.routes) ? null : pathTrouble(S, 'vps-02')),
    },
  ],
  summary: ['`ip route` je tabulka cest: do vlastní sítě přímo, do ostatních přes výchozí bránu.', '`ip route get adresa` řekne, kudy půjde jeden konkrétní paket, a `tracepath -n` vypíše směrovače po cestě.', 'Cesta musí vést tam i zpátky. Server bez správné brány dotaz dostane, ale odpověď nedoručí.'],
};

const l4 = {
  id: 'co-ping-nedokazuje', title: 'Ping a co nedokazuje', about: 'Čtyři různé konce jednoho dotazu a závěrečná oprava celé sítě.',
  setup: '„Pingni to“ je první rada, kterou dostaneš, když něco nejde. Dobrá rada, jen musíš vědět, co odpověď znamená a co ne.',
  world: (seed) => netWorld(seed, (_, add) => { webs(add); add('vps-02', 'hra', { ...PLAYED, run: false }); }),
  steps: [
    {
      id: 'odpovida', title: 'Přečti si celou odpověď', on: 'notebook',
      why: 'Ping pošle malý paket s prosbou o odpověď a změří, jak dlouho to trvalo.',
      command: `ping -c 3 ${IP['vps-01']}`, parts: [['-c 3', 'tři dotazy'], [IP['vps-01'], 'vps-01 z internetu']],
      check: (S) => saw(S, `ping:${IP['vps-01']}:notebook`, 'ttl=61', ' 0% packet loss'), shows: ['ttl=61', ' 0% packet loss', 'rtt min/avg/max'], done: 'umíš přečíst výpis pingu',
      result: '`time` je cesta tam a zpátky, tady kolem 12 ms. `ttl=61` je zbylá životnost odpovědi: Linux začíná na 64 a každý ze tří směrovačů po cestě jednu ubral. Nejdůležitější je `packet loss`: nula znamená, že se neztratilo nic.',
      link: ['ping(8): životnost paketu', ubuntu('ping', 8, 'ttl-details')],
    },
    {
      id: 'mlci', title: 'Stroj, který mlčí', on: 'notebook',
      why: `V serverovně je i obchod s kostýmy do hry, ${SHOP}. Pingni ho.`,
      command: `ping -c 2 ${SHOP}`, parts: [[SHOP, 'server obchodu']],
      check: (S) => saw(S, `ping:${SHOP}:notebook`, '100% packet loss'), shows: ['0 received', '100% packet loss'], done: 'ping nedostal žádnou odpověď',
      result: 'Ztráta 100 %. Vypadá to, že obchod nejede. Než to někomu napíšeš, zkus, co doopravdy potřebuješ: otevřít jeho web.',
      link: PING_LINK,
    },
    {
      id: 'mlci-a-jede', title: 'A přitom běží', on: 'notebook',
      why: 'Zeptej se na totéž co zákazník.',
      command: `curl http://${SHOP}`, parts: [['curl', 'opravdu si řekne o stránku']],
      check: (S) => got(S, 'notebook', SHOP) !== '', shows: ['Obchod má otevřeno'], done: 'web obchodu funguje',
      result: 'Obchod funguje. Jeho správce jen zakázal odpovídat na ping, a dělá to spousta firem. Když ping mlčí, nedokazuje to, že stroj nejede.',
      link: ['icmp(7): vypnutá odpověď na ping', ubuntu('icmp', 7, 'icmp_echo_ignore_all')],
    },
    {
      id: 'odpovida-a-nejede', title: 'Odpovídá, a hra nejede', on: 'notebook',
      why: 'A teď naopak. Hráči hlásí, že na vps-02 nejde hra na portu 8080.',
      command: `ping -c 2 ${IP['vps-02']}\ncurl http://${IP['vps-02']}:8080`, parts: [[':8080', 'port hry, za dvojtečkou']],
      check: (S) => saw(S, `ping:${IP['vps-02']}:notebook`, ' 0% packet loss') && saw(S, `curl:notebook:${IP['vps-02']}:8080`, '(7)'), shows: ["Couldn't connect to server"], done: 'víš, že stroj žije, ale hra ne',
      result: 'Ping v pořádku, hra nic. Na ping odpovídá jádro systému, žádný program k tomu běžet nemusí. Ping tedy dokazuje jen to, že stroj běží a vede k němu cesta tam i zpátky. O hře neříká nic.',
      link: ['curl: kódy chyb', 'https://curl.se/libcurl/c/libcurl-errors.html#CURLECOULDNTCONNECT'], advice: (S) => (S.facts[`ping:${IP['vps-02']}:notebook`] && !S.facts[`curl:notebook:${IP['vps-02']}:8080`] ? 'Stroj odpovídá. Teď zkus samotnou hru přes `curl`, i s portem 8080.' : null),
    },
    {
      id: 'spustit', title: 'Pusť ji', on: null,
      why: 'Stroj žije, cesta vede, takže hledej na serveru samotném. Podívej se na službu a spusť ji.',
      command: 'ssh vps-02\nsystemctl status hra\nsudo systemctl start hra', parts: [['status hra', 'běží služba hra?'], ['start hra', 'spusť ji']],
      check: (S) => opens(S, 'notebook', IP['vps-02'], 8080) && saw(S, 'unit:vps-02', 'hra.service'), done: 'hra běží a zvenku se k ní dá připojit',
      result: 'U `systemctl status` se dívej na řádek `Active`: `inactive (dead)` je služba, která neběží, `active (running)` ta, která běží. Hra neběžela, proto stroj port 8080 odmítal. Teď už by i `curl` zvenku dostal odpověď.',
      link: ['systemctl(1)', ubuntu('systemctl', 1, 'commands')],
    },
    {
      id: 'soused-neni', title: 'Čtvrtý konec: nikdo tam není', on: null,
      why: 'Ještě jedna odpověď, kterou často uvidíš. Zeptej se doma na adresu, kterou nikdo nemá.',
      command: 'exit\nping -c 2 192.168.1.77', parts: [['192.168.1.77', 'adresa v domácí síti, nikomu nepatří']],
      check: (S) => saw(S, 'ping:192.168.1.77:notebook', 'From 192.168.1.20', 'Destination Host Unreachable'), shows: ['From 192.168.1.20', 'Destination Host Unreachable'], done: 'poznáš, že ve vlastní síti nikdo takový není',
      result: 'Všimni si, kdo to hlásí: `From 192.168.1.20` jsi ty sám. Notebook se v síti zeptal, kdo adresu má, a nikdo se neozval. Stejně to vypadá, když neodpovídá tvoje výchozí brána. Když je chyba až dál po cestě, hlásí ji některý směrovač, nebo častěji nikdo nic.',
      link: ['ip-neighbour(8): soused, který se neozval', ubuntu('ip-neighbour', 8, 'failed')],
    },
    {
      id: 'sam', title: 'Teď sám: pondělí po údržbě',
      begin(S) {
        const [one, two] = [S.hosts['vps-01'], S.hosts['vps-02']];
        stopDaemon(S, one, 'web');
        cardOf(one, 'eth1').addrs = [{ ip: '10.0.10.11', len: 24, set: true }];
        one.net.routes = one.net.routes.filter(({ to }) => to === 'default');
        two.net.routes = [];
        return 'Přes víkend proběhla v serverovně údržba a po ní nejde skoro nic.';
      },
      why: `Hráči píšou, že nejde web na vps-01 ani hra na vps-02, a zálohy z vps-01 neodešly. Tohle má platit: vnitřní síť 10.0.0.0/24, vps-01 v ní má ${INNER['vps-01']} a vps-02 ${INNER['vps-02']}. Brána do internetu je pro oba ${GATE.pub}. K zálohám ${BACKUP} vede cesta přes vnitřní směrovač ${GATE.priv}, je to síť ${BACKUPS}.`,
      goals: [
        { text: `Web http://${IP['vps-01']} odpovídá z notebooku.`, check: (S) => opens(S, 'notebook', IP['vps-01'], 80) },
        { text: `Hra http://${IP['vps-02']}:8080 odpovídá z notebooku.`, check: (S) => opens(S, 'notebook', IP['vps-02'], 8080) },
        { text: `vps-01 má vnitřní adresu ${INNER['vps-01']} a dosáhne vnitřní sítí na vps-02 i na zálohy ${BACKUP}.`, check: (S) => placed(S, 'vps-01', 'eth1', INNER['vps-01']) && inside(S, 'vps-01', INNER['vps-02']) && viaInner(S, 'vps-01') },
      ],
      help: [
        ['ssh vps-01', 'Z notebooku. Na ping odpovídá, takže stroj žije. Jestli pustí i přes SSH, uvidíš hned.'], ['sudo systemctl start web', 'Web jen neběžel.'], ['ip -br addr', 'Na eth1 je 10.0.10.11/24, má tam být 10.0.0.11/24.'], ['sudo ip addr add 10.0.0.11/24 dev eth1', 'Správná adresa.'], ['sudo ip addr del 10.0.10.11/24 dev eth1', 'Chybná pryč.'],
        [`sudo ip route add ${BACKUPS} via ${GATE.priv}`, 'Cesta k zálohám. Bez správné adresy na eth1 by nešla přidat.'], ['ssh vps-02', 'Z vps-01, vnitřní sítí. Zvenku vps-02 neodpovídá.'], ['ip route', 'Chybí výchozí brána.'], [`sudo ip route add default via ${GATE.pub}`, 'Teď umí odpovědět i ven.'],
        ['exit', 'Na vps-01.'], ['exit', 'Na notebook.'], [`curl http://${IP['vps-02']}:8080`, 'Hra odpovídá.'],
      ],
      result: 'Služba, adresa, cesta a brána: čtyři různé chyby a každá vypadala zvenku podobně. Šel jsi od toho, kam dosáhneš, k tomu, kam ne. Tak se síť opravuje i doopravdy.',
      link: ['Ubuntu Server: nastavení sítě', NETWORKS],
      advice(S, output) {
        if (/ssh: connect to host 10\.0\.0\.12 .*(timed out|No route)/.test(output)) return 'Vnitřní sítí se na vps-02 nedostaneš. Podívej se tady na vps-01, jakou má na `eth1` adresu.';
        const mine = addrs(S, 'vps-01', 'eth1');
        if (mine.some(({ ip, len }) => ip === INNER['vps-01'] && len !== 24)) return 'Adresa 10.0.0.11 na vps-01 má u sebe špatnou velikost sítě. Smaž ji tak, jak ji vypisuje `ip -br addr`, a přidej ji s `/24`.';
        if (!placed(S, 'vps-02', 'eth1', INNER['vps-02'])) return 'vps-02 přišel o vnitřní adresu 10.0.0.12/24 na `eth1`. Tu měl správně, vrať ji.';
        if (inside(S, 'vps-01', INNER['vps-02']) && !placed(S, 'vps-01', 'eth1', INNER['vps-01'])) return `Vnitřní síť už vps-01 vidí, ale pod jinou adresou, než má mít. Na \`eth1\` mu patří ${INNER['vps-01']}/24.`;
        const touched = (name) => S.hosts[name].net.routes.length && pathTrouble(S, name);
        return touched('vps-01') || touched('vps-02') || null;
      },
    },
  ],
  summary: ['Ping, který projde, dokazuje, že stroj žije a cesta vede tam i zpátky. Že běží program, nedokazuje.', 'Ping, který neprojde, nedokazuje nic. Zkus to, co opravdu potřebuješ, třeba `curl`.', '`Destination Host Unreachable` od vlastní adresy znamená, že ve tvé síti takový stroj není, nebo neodpovídá tvoje brána.'],
};

// ---------------------------------------------------------------- téma

export const NET_COURSE = {
  ...LAN, after: after([l1, l2, l3, l4]), id: 'networking', name: 'Sítě', title: 'Sítě od adresy po bránu', skill: 'networking', advice, warning, errors: ERRORS,
  about: 'Jakou má stroj adresu, kudy se k němu jde a co dělat, když neodpovídá.',
  overview: 'Domácí síť, servery i směrovače jsou simulované. Hra se skutečné sítě tvého počítače nedotkne.', pretend: 'Servery i celá síť jsou jen jako, nastavení tvého počítače se nezmění.',
  lessons: [l1, l2, l3, l4],
  sources: [
    ['ip(8)', ubuntu('ip', 8)], ['ip-address(8)', ubuntu('ip-address', 8)], ['ip-route(8)', ubuntu('ip-route', 8)], ['ip-neighbour(8)', ubuntu('ip-neighbour', 8)], ['ping(8)', ubuntu('ping', 8)], ['tracepath(8)', ubuntu('tracepath', 8)],
    ['Ubuntu Server: nastavení sítě', NETWORKS], ['netplan(5)', ubuntu('netplan', 5)], ['RFC 1918: vnitřní adresy', rfc(1918)], ['RFC 4632: sítě a lomítko', rfc(4632)], ['RFC 3022: překlad adres', rfc(3022)], ['RFC 5737: adresy pro příklady', rfc(5737)],
  ],
};
