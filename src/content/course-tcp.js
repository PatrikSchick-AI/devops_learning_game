// Kurz TCP/IP: čtyři lekce o portech, navázání spojení, firewallu a stavech spojení. Svět, rady a příkazy má společné s kurzem Sítě.
// Výpisy odpovídají Ubuntu 24.04 (ss z iproute2 6.1, tcpdump 4.99.4, curl 8.5, ufw 0.36.2).
import { windowsOf } from '../engine/openssh.js';
import { PUBLIC_HOME, addDaemon, confText, dial, opens, ruleOf, rulesFor, startDaemon, strangers } from '../engine/lan.js';
import { LAN, ruleText, sockets } from '../engine/lan-cli.js';
import { DB, ERRORS, FIREWALL, GAME, INNER, IP, advice, after, caller, got, joined, netWorld, rfc, saw, service, setting, ubuntu, warning, way, webs } from './course-net.js';

const SS_LINK = ['ss(8)', ubuntu('ss', 8, 'options')];
const DUMP_LINK = ['tcpdump(8): jak číst výpis', ubuntu('tcpdump', 8, 'output-format')];
const HANDSHAKE = ['RFC 9293: navázání spojení', rfc(9293, '3.5')];
const HOME_IP = PUBLIC_HOME;

const conf = (unit, about, bind, port) => confText(unit, about, { bind, port });
const file = (unit) => `/etc/krypta/${unit}.conf`;
const STATE = { name: 'krypta-stav', about: 'Stav serveru', body: 'Hráčů: 42, zátěž: 0.3' };
const CHAT = { name: 'krypta-chat', about: 'Chat', body: 'Chat běží.' };
const served = (one, unit, bind, port) => ({ ...one, conf: file(unit), set: { bind, port } });
/** Odpovídá na adrese a portu z daného stroje právě tenhle program? */
const reaches = (S, from, ip, port, name, as) => { const one = dial(S, S.hosts[from], ip, port, as); return one.state === 'open' && one.socket?.name === name; };
/** Veřejné adresy, ze kterých může volat někdo cizí nebo hráč. Vlastní servery mezi ně nepatří. */
const outside = (S, host) => strangers(S.hosts[host]).filter((ip) => !Object.values(IP).includes(ip));
/** Je program vidět z internetu? `toAll` každému, `leaks` aspoň někomu. */
const toAll = (S, host, port, name) => outside(S, host).every((as) => reaches(S, 'notebook', IP[host], port, name, as));
const leaks = (S, host, port) => outside(S, host).some((as) => opens(S, 'notebook', IP[host], port, as));
/** Databáze je vidět z druhého serveru vnitřní sítí a z internetu ne. */
const dbInside = (S, host, from) => reaches(S, from, INNER[host], 5432, DB.name) && !leaks(S, host, 5432);
/** Pravidla, která sednou na spojení na port: od hráče, od druhého serveru vnitřní sítí a po jednom seznamu pro každého z internetu. */
const forMe = (S, host, port) => rulesFor(S.hosts[host], HOME_IP, IP[host], port);
const forInner = (S, host, port) => rulesFor(S.hosts[host], INNER[Object.keys(IP).find((name) => name !== host)], INNER[host], port);
const forAll = (S, host, port) => outside(S, host).map((src) => rulesFor(S.hosts[host], src, IP[host], port));
/** Jak má pravidlo pro port vypadat: databáze a stav jen pro vnitřní síť, zbytek pro všechny. */
const RIGHT = (port) => ([5432, 9100].includes(port) ? `\`sudo ufw allow from 10.0.0.0/24 to any port ${port} proto tcp\`` : `\`sudo ufw allow ${port}/tcp\``);
const lets = ([rule]) => rule?.action === 'allow';
/** Povolení, které na port pouští někoho z internetu, nebo null. */
const wide = (S, host, port) => forAll(S, host, port).find(lets)?.[0] ?? null;
/** Zákaz, který rozhoduje dřív než povolení. Databázi a stav mají číst servery, SSH hráč, zbytek kdokoli. */
const blocked = (S, host, ...ports) => {
  for (const port of ports) {
    const lists = port === 22 ? [forMe(S, host, port)] : [5432, 9100].includes(port) ? [forInner(S, host, port)] : forAll(S, host, port);
    const [rule] = lists.find((list) => list.length && !lets(list)) ?? [];
    if (rule) return `Pravidlo \`${ruleText(rule)}\` na ${host} zavírá port ${port}. Platí první, které sedí, takže povolení pod ním nepomůže. Smaž ho: \`sudo ufw delete ${ruleText(rule)}\`. Co není povolené, zahodí firewall i bez něj.`;
  }
  return null;
};
/** Port, na který se z internetu dostane jen někdo, třeba hráč. */
const partly = (S, host, ...ports) => { const port = ports.find((one) => { const all = forAll(S, host, one); return all.some(lets) && !all.every(lets); }); return port ? `Na port ${port} na ${host} pouští firewall jen někoho z internetu. Má být pro všechny, takže pravidlo napiš bez omezení odesílatele: ${RIGHT(port)}.` : null; };
/** Povolí port všem, pro IPv4 i IPv6. */
const openPort = (S, host, port, proto = 'tcp') => S.hosts[host].fire.rules.push(...[false, true].map((v6) => ruleOf(port, { proto, v6 })));
const unguarded = (S, ...hosts) => { const name = hosts.find((one) => !S.hosts[one].fire.on); return name ? `Firewall na ${name} je vypnutý, takže pouští všechno a všem. ${lets(forMe(S, name, 22)) ? 'Zapni ho' : 'Povol nejdřív SSH, `sudo ufw allow 22/tcp`, a pak ho zapni'}: \`sudo ufw enable\`.` : null; };
/** Povolení portu, které ve skutečnosti nepustí nikoho, nejspíš překlep. */
function useless(S, host, ...ports) {
  const other = Object.keys(IP).find((name) => name !== host);
  for (const port of ports) {
    const good = [forInner(S, host, port), forMe(S, host, port), ...forAll(S, host, port)].flat();
    const rule = S.hosts[host].fire.rules.find((one) => !one.v6 && one.action === 'allow' && one.port?.split(',').includes(String(port)) && !good.includes(one));
    if (rule) return `Pravidlo \`${ruleText(rule)}\` na ${host} nepustí nikoho, kdo se má dostat na port ${port}. ${[5432, 9100].includes(port) ? `Volá ${other} z adresy ${INNER[other]}, přes TCP` : 'Má to být TCP a odkudkoli'}. Smaž ho, \`sudo ufw delete ${ruleText(rule)}\`, a napiš ho znovu: ${RIGHT(port)}.`;
  }
  return null;
}
/** Pravidlo, které na port jen pro servery pouští i internet. S `hint` = false mlčí o tom, které tam bylo od začátku. */
function tooWide(S, host, port, hint = true) {
  const one = wide(S, host, port);
  const bad = forAll(S, host, port).flat();
  const own = forInner(S, host, port).some((rule) => rule.action === 'allow' && !bad.includes(rule));
  if (!one || !(hint || own || one.from)) return null;
  return `Pravidlo \`${ruleText(one)}\` na ${host} pouští na port ${port} i internet. Smaž ho: \`sudo ufw delete ${ruleText(one)}\`. ${own ? 'Pravidlo jen pro vnitřní síť už máš.' : `Potom povol jen vnitřní síť: ${RIGHT(port)}.`}`;
}

const l1 = {
  id: 'port-a-program', title: 'Port a program', about: 'Kdo na serveru poslouchá, na jaké adrese a proč se k němu zvenku někdy nedostaneš.',
  setup: 'Adresa dovede paket ke stroji. Na jednom stroji ale běží programů víc: web, hra, databáze, SSH. Který z nich má paket dostat, určuje port, číslo od 1 do 65535.',
  world: (seed) => netWorld(seed, (_, add) => {
    webs(add);
    add('vps-01', 'hra', served(GAME, 'hra', '0.0.0.0', 8080));
    add('vps-01', 'stav', served(STATE, 'stav', '127.0.0.1', 9100));
    add('vps-01', 'chat', { ...served(CHAT, 'chat', '0.0.0.0', 8080), run: false });
  }),
  steps: [
    {
      id: 'dva-porty', title: 'Jedna adresa, dva programy', on: 'notebook',
      why: 'Web poslouchá na portu 80 a hra na 8080. Adresa je stejná, liší se jen číslo za dvojtečkou.',
      command: `curl http://${IP['vps-01']}:80\ncurl http://${IP['vps-01']}:8080`, parts: [[':80', 'port webu; u http:// se dá vynechat, je to výchozí port'], [':8080', 'port hry']],
      check: (S) => got(S, 'notebook', IP['vps-01']).includes('Tady vps-01') && got(S, 'notebook', IP['vps-01']).includes('Krypta'), shows: ['Krypta Online'], done: 'dostal jsi odpověď od dvou různých programů',
      result: 'Dvakrát stejný stroj, pokaždé odpověděl jiný program. Některá čísla jsou zavedená: 22 je SSH, 80 a 443 web, 5432 PostgreSQL. Je to jen dohoda, program může poslouchat na kterémkoli volném.',
      link: ['RFC 6335: rozdělení portů', rfc(6335, '6')],
    },
    {
      id: 'kdo-posloucha', title: 'Kdo na serveru poslouchá', on: null,
      why: 'Na serveru zjistíš všechny otevřené porty najednou, i s programy, které je drží.',
      command: 'ssh vps-01\nsudo ss -tlnp', parts: [['ss', 'vypíše spojení a porty (sockets)'], ['-t', 'jen TCP'], ['-l', 'jen ty, kdo čekají na spojení (listening)'], ['-n', 'čísla portů, ne jména'], ['-p', 'i program; u cizích procesů chce sudo']],
      check: (S) => saw(S, 'ss:vps-01', '0.0.0.0:8080', '"krypta-server"', '127.0.0.1:9100'), shows: ['Local Address:Port', '"krypta-server"', '127.0.0.1:9100', '127.0.0.53', '127.0.0.54', '0.0.0.0:22', '[::]:22'], done: 'víš, který program drží který port',
      result: 'Důležitý je sloupec Local Address:Port. `0.0.0.0:8080` znamená „port 8080 na všech adresách tohohle stroje“. `127.0.0.1:9100` znamená „jen na smyčce“. Port 53 na 127.0.0.53 a 127.0.0.54 patří systému, překládá jména. `[::]:22` je totéž co 0.0.0.0 pro IPv6.',
      link: SS_LINK,
    },
    {
      id: 'smycka', title: 'Na serveru odpovídá', on: 'vps-01',
      why: 'Na portu 9100 je služba se stavem serveru. Zeptej se jí rovnou tady.',
      command: 'curl http://127.0.0.1:9100', parts: [['127.0.0.1', 'tenhle stroj sám']],
      check: (S) => ['127.0.0.1', 'localhost'].some((name) => got(S, 'vps-01', name).includes('Hráčů')), shows: ['Hráčů: 42'], done: 'služba běží a odpovídá',
      result: 'Funguje. Kdo zkouší jen tohle, řekne „u mě to jede“ a jde domů.',
      link: ['ip(7): adresa smyčky', ubuntu('ip', 7, 'INADDR_LOOPBACK')],
    },
    {
      id: 'zvenku-ne', title: 'Zvenku ne', on: null,
      why: 'Teď totéž z notebooku, na veřejnou adresu.',
      command: `exit\ncurl http://${IP['vps-01']}:9100`, parts: [['exit', 'zpátky na notebook'], [':9100', 'stejný port, jiná adresa']],
      check: (S) => saw(S, `curl:notebook:${IP['vps-01']}:9100`, '(7)'), shows: ["Couldn't connect to server"], done: 'víš, že běžící program ještě neznamená dostupný program',
      result: 'Program běží, ale poslouchá jen na 127.0.0.1. Na veřejné adrese port 9100 nikdo nedrží, takže stroj spojení odmítl. U věcí, které mají zůstat uvnitř, je to správně. U hry by to byla chyba.',
      link: ['ip(7): na jaké adrese program poslouchá', ubuntu('ip', 7, 'Address_format')],
    },
    {
      id: 'prenastav', title: 'Změň, kde poslouchá', on: null,
      why: 'Stav serveru chceš sledovat z domova. Na které adrese program poslouchá, má každý ve svém nastavení, často pod slovem `bind` nebo `listen`.',
      command: `ssh vps-01\nsudo nano ${file('stav')}\nsudo systemctl restart stav\nsudo ss -tlnp`, parts: [['bind = 0.0.0.0', 'poslouchej na všech adresách'], ['restart stav', 'nastavení si program čte při startu']],
      then: ['V editoru změň `bind` tak, aby soubor vypadal jako níž, ulož ho a zavři.'], file: [file('stav'), conf('stav', STATE.about, '0.0.0.0', 9100)],
      check: (S) => reaches(S, 'notebook', IP['vps-01'], 9100, STATE.name) && saw(S, 'ss:vps-01', `${S.hosts['vps-01'].daemons.stav.bind}:9100`), shows: ['0.0.0.0:9100'], done: 'stav je vidět i zvenku',
      result: 'Ve výpisu je teď `0.0.0.0:9100`. Místo nul může být i jedna konkrétní adresa stroje, třeba vnitřní 10.0.0.11. Pak port vidí jen vnitřní síť.',
      link: SS_LINK, advice: (S) => service(S, 'vps-01', 'stav') ?? (reaches(S, 'notebook', IP['vps-01'], 9100, STATE.name) ? 'Nastavené to máš. Podívej se na porty: `sudo ss -tlnp`.' : null),
    },
    {
      id: 'obsazeno', title: 'Obsazený port', on: 'vps-01',
      why: 'Na jedné adrese a portu může poslouchat jen jeden program. Zkus spustit chat a přečti si, proč to nejde.',
      command: 'sudo systemctl start chat\nsystemctl status chat', parts: [['start chat', 'spusť službu chat'], ['status chat', 'jak dopadla a co hlásila']],
      check: (S) => saw(S, 'unit:vps-01', 'Address already in use'), shows: ['Address already in use'], done: 'víš, jak vypadá obsazený port',
      result: '`bind 0.0.0.0:8080: Address already in use`: port 8080 už drží hra. Buď zastavíš tu, nebo dáš chatu v nastavení jiné číslo. Kdo port drží, řekne `sudo ss -tlnp`.',
      link: ['ip(7): EADDRINUSE', ubuntu('ip', 7, 'EADDRINUSE')], advice: (S) => (['chat', 'hra'].some((unit) => S.hosts['vps-01'].daemons[unit].active === (unit === 'chat')) ? `Port 8080 teď nedrží hra, takže obsazený nebude. Vrať to: ${S.hosts['vps-01'].daemons.chat.active ? '`sudo systemctl stop chat`, pak ' : ''}\`sudo systemctl start hra\`, a zkus spustit chat znovu.` : saw(S, 'unit:vps-01', 'chat') ? null : /Job for chat/.test(S.term.slice(-3).map(({ s }) => s).join('')) ? 'Spustit nešel, přesně jak má. Proč, řekne `systemctl status chat`.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: tři služby na vps-02',
      begin(S) {
        const host = S.hosts['vps-02'];
        addDaemon(S, host, 'hra', served(GAME, 'hra', '127.0.0.1', 8080));
        addDaemon(S, host, 'databaze', served(DB, 'databaze', '0.0.0.0', 5432));
        addDaemon(S, host, 'chat', served(CHAT, 'chat', '0.0.0.0', 8080));
        return 'Na vps-02 někdo nainstaloval hru, databázi a chat.';
      },
      why: `Hra na vps-02 zvenku neodpovídá, databáze je naopak vidět z celého internetu a chat vůbec neběží. Nastavení mají v \`/etc/krypta\`. Chatu dej jiný volný port, je jedno který. Databázi má číst jen vps-01, vnitřní sítí, kde má vps-02 adresu ${INNER['vps-02']}.`,
      goals: [
        { text: 'Hra na vps-02 odpovídá z notebooku na portu 8080.', check: (S) => reaches(S, 'notebook', IP['vps-02'], 8080, GAME.name) },
        { text: 'Databáze na portu 5432 odpovídá vps-01 vnitřní sítí a z internetu ne.', check: (S) => dbInside(S, 'vps-02', 'vps-01') },
        { text: 'Chat běží na vlastním portu a z notebooku odpovídá.', check: (S) => { const { active, port } = S.hosts['vps-02'].daemons.chat; return active && reaches(S, 'notebook', IP['vps-02'], port, CHAT.name); } },
      ],
      help: [
        ['exit', 'Z vps-01 zpátky na notebook.'], ['ssh vps-02', ''], ['sudo ss -tlnp', 'Hra je na 127.0.0.1, databáze na 0.0.0.0, chat nikde.'],
        [`sudo nano ${file('hra')}`, `Všechny adresy. V souboru má být:\n${conf('hra', GAME.about, '0.0.0.0', 8080)}`], ['sudo systemctl restart hra', ''], [`sudo nano ${file('databaze')}`, `Jen vnitřní adresa. V souboru má být:\n${conf('databaze', DB.about, INNER['vps-02'], 5432)}`], ['sudo systemctl restart databaze', ''],
        [`sudo nano ${file('chat')}`, `Port 8080 drží hra, vezmi třeba 8081. V souboru má být:\n${conf('chat', CHAT.about, '0.0.0.0', 8081)}`], ['sudo systemctl start chat', ''], ['sudo ss -tlnp', 'Tři programy, tři porty, každý na správné adrese.'],
      ],
      result: '0.0.0.0 pro svět, vnitřní adresa pro servery mezi sebou, 127.0.0.1 pro stroj samotný. Databáze na 0.0.0.0 je přesně to, co najdou roboti během pár hodin.',
      link: SS_LINK,
      advice(S) {
        for (const unit of ['hra', 'databaze', 'chat']) {
          const { active, bind } = S.hosts['vps-02'].daemons[unit];
          const given = unit === 'chat' && !active && setting(S, 'vps-02', file(unit), 'port') === '8080'; // tak ho hráč dostal a proč neběží, má zjistit sám
          const trouble = given ? null : service(S, 'vps-02', unit);
          if (trouble) return trouble;
          if (unit === 'databaze' && active && bind === '127.0.0.1') return 'Databáze teď poslouchá jen na smyčce, takže na ni nedosáhne ani vps-01. Dej jí vnitřní adresu vps-02.';
        }
        return null;
      },
    },
  ],
  summary: ['Port určuje, který program na stroji paket dostane.', '`sudo ss -tlnp` ukáže, kdo poslouchá. 127.0.0.1 je jen pro stroj sám, 0.0.0.0 pro všechny jeho adresy.', '„Address already in use“ znamená, že port už drží jiný program.'],
};

const dumped = (S, ...pieces) => saw(S, 'dump:vps-01', ...pieces);
const capture = (S) => { const mode = windowsOf(S).map((one) => one.mode).find((one) => one?.capture); return mode ? { ...mode.capture, host: mode.host, second: (S.course.window === 1 ? S : S.course.windows[1]).mode === mode } : null; };
/** Proč puštěný `tcpdump` neuvidí celé spojení z notebooku na port, nebo null. */
function deaf(S, port) {
  const { dev, filter, host, second } = capture(S);
  if (second) return '`tcpdump` drží druhé okno, a z toho budeš volat. Ukonči ho Ctrl+C a pusť ho v prvním.';
  if (host !== 'vps-01') return `\`tcpdump\` běží na ${host === 'notebook' ? 'notebooku' : host}, patří na vps-01. Ukonči ho Ctrl+C${host === 'notebook' ? '' : ', příkazem \`exit\` se vrať na notebook'} a přihlas se tam přes \`ssh vps-01\`.`;
  if (dev !== 'eth0') return `\`tcpdump\` poslouchá na \`${dev}\`, jenže z internetu se na server chodí přes \`eth0\`. Ukonči ho Ctrl+C a pusť znovu s \`-i eth0\`.`;
  return filter.proto === 'icmp' || filter.port.some(([side, one]) => side !== 'any' || one !== String(port)) ? `Filtr za \`tcpdump\` spojení na port ${port} nechytí celé. Ukonči ho Ctrl+C a pusť znovu s \`tcp port ${port}\`.` : null;
}
/** Totéž pro krok, který chce chytit právě `count` paketů, aby odposlech potom sám skončil. */
const aim = (port, count) => (S) => { const one = capture(S); return !one ? null : deaf(S, port) ?? (one.count === count ? null : `${one.count === null ? 'Bez `-c` `tcpdump` sám neskončí a okno bude držet dál' : `Máš tam \`-c ${one.count}\`, ale další krok počítá s tím, že paketů bude ${count}`}. Ukonči ho Ctrl+C a pusť znovu s \`-c ${count}\`.`); };
const listens = (S, port, count) => (capture(S) ? !aim(port, count)(S) : dumped(S, `> ${IP['vps-01']}.${port}:`) && S.facts['dump:vps-01'].split('Flags').length > count);
/** Zachytil první terminál právě tolik paketů, kolik výklad počítá? */
const caught = (count) => (S) => S.facts['dump:vps-01'].trim().split('\n').length === count;
const LISTENING = (S, output) => output.includes('listening on eth0');
/** Kolik paketů kroku ještě chybí a proč. */
const quiet = (count, port) => (S) => (capture(S) ? deaf(S, port) : `V prvním okně už \`tcpdump\` neběží a to, co krok čeká, nezachytil. ${S.course.window === 0 ? 'Pusť ho' : 'Přepni se tam a pusť ho'} znovu: \`${DUMP(count, port)}\`.`);
const DUMP = (n, port) => `sudo tcpdump -n -i eth0 -c ${n} tcp port ${port}`;
const l2 = {
  id: 'podani-ruky', title: 'Podání ruky', about: 'Co se pošle, než se spojení naváže. SYN, SYN-ACK a ACK ve výpisu tcpdump.',
  setup: 'Než si dva programy řeknou první slovo, musí se jejich stroje domluvit. Na to stačí tři pakety. Dneska je uvidíš na vlastní oči: v jednom okně budeš poslouchat na serveru, ze druhého budeš volat.',
  world: (seed) => netWorld(seed, (_, add) => { webs(add); add('vps-01', 'stav', served(STATE, 'stav', INNER['vps-01'], 9100)); }),
  steps: [
    {
      id: 'odposlech', title: 'Poslouchej na serveru', on: null, window: 1,
      why: '`tcpdump` ukazuje pakety, které projdou kartou. Bez filtru by jich byly tisíce, hlavně tvoje vlastní SSH, takže si řekneš jen o port 80 a jen o první tři.',
      command: `ssh vps-01\n${DUMP(3, 80)}`, parts: [['sudo', 'odposlouchávat kartu smí jen správce'], ['-n', 'čísla místo jmen'], ['-i eth0', 'na téhle kartě (interface)'], ['-c 3', 'po třech paketech skonči'], ['tcp port 80', 'filtr: jen TCP a jen port 80']],
      check: (S) => listens(S, 80, 3), advice: aim(80, 3), shows: [LISTENING], done: 'tcpdump čeká na pakety',
      result: 'Okno teď drží `tcpdump` a čeká. Další příkaz proto patří do druhého okna, přepneš se nad terminálem.',
      link: ['pcap-filter(7): co chytat', ubuntu('pcap-filter', 7, 'port')],
    },
    {
      id: 'tri-pakety', title: 'Zavolej z druhého okna', on: 'notebook', window: 2,
      why: 'Otevři web a vrať se do prvního okna. Budou v něm tři řádky.',
      command: `curl http://${IP['vps-01']}`, parts: [['curl', 'naváže spojení na port 80 a řekne si o stránku']],
      check: (S) => dumped(S, 'Flags [S],', 'Flags [S.],', 'Flags [.],'), shows: [caught(3), (S) => dumped(S, `${HOME_IP}.`, `> ${IP['vps-01']}.80: Flags [S],`)], done: 'zachytil jsi podání ruky',
      result: `V prvním okně jsou tři řádky, čti je takhle: kdo > komu a za \`Flags\` proč. \`[S]\` je SYN: „chci se spojit“. \`[S.]\` je SYN-ACK, tečka je ACK: „slyším tě a chci taky“. \`[.]\` je ACK: „platí“. Teprve teď je spojení navázané. U volajícího je za adresou náhodné vysoké číslo, jeho vlastní port, podle kterého se odpověď vrátí správnému programu. Zbytek řádku teď řešit nemusíš.`,
      link: HANDSHAKE, advice: quiet(3, 80),
    },
    {
      id: 'cely-hovor', title: 'Celý rozhovor', on: 'vps-01', window: 1,
      why: 'Tři pakety byl jen začátek. Pusť `tcpdump` znovu a nech ho chytit všech deset.',
      command: DUMP(10, 80), parts: [['-c 10', 'tolik paketů má jedna malá stránka i se začátkem a koncem']],
      check: (S) => listens(S, 80, 10), advice: aim(80, 10), shows: [LISTENING], done: 'tcpdump zase čeká',
      result: '`listening on eth0` znamená, že odposlech běží a čeká, až půjde kolem spojení na port 80. Po deseti paketech skončí sám a vypíše, kolik jich zachytil. Volat zase budeš z druhého okna.',
      link: ['tcpdump(8): volby', ubuntu('tcpdump', 8, 'options')],
    },
    {
      id: 'data-a-konec', title: 'Data a rozloučení', on: 'notebook', window: 2,
      why: 'Zavolej ještě jednou a podívej se do prvního okna, co přišlo po podání ruky.',
      command: `curl http://${IP['vps-01']}`, parts: [['curl', 'stejná stránka jako před chvílí']],
      check: (S) => dumped(S, 'HTTP: GET / HTTP/1.1', 'HTTP/1.1 200 OK', 'Flags [F.]'), shows: [(S) => dumped(S, 'Flags [P.]')], done: 'viděl jsi spojení od začátku do konce',
      result: 'Po podání ruky jdou data, `[P.]`: tvoje otázka `GET /` a odpověď `200 OK`. Číslo za `length` je počet bajtů. Každá strana potvrzuje, co dostala, a co se ztratí, to se pošle znovu. Nakonec obě strany pošlou `[F.]`, FIN: „už nic nepošlu“.',
      link: ['RFC 9293: konec spojení', rfc(9293, '3.6')], advice: quiet(10, 80),
    },
    {
      id: 'zavreny-port', title: 'Co když tam nikdo není', on: 'vps-01', window: 1,
      why: 'Na portu 8099 nikdo neposlouchá. Podívej se, co server udělá, když na něj někdo zavolá.',
      command: DUMP(2, 8099), parts: [['port 8099', 'port, který nikdo nedrží']],
      check: (S) => listens(S, 8099, 2), advice: aim(8099, 2), shows: [LISTENING], done: 'tcpdump čeká na portu 8099',
      result: '`tcpdump` poslouchá na kartě, ne na portu, takže mu nevadí, že tam žádný program není.',
      link: ['pcap-filter(7): co chytat', ubuntu('pcap-filter', 7, 'port')],
    },
    {
      id: 'reset', title: 'Odmítnutí', on: 'notebook', window: 2,
      why: 'Zavolej na něj z druhého okna.',
      command: `curl http://${IP['vps-01']}:8099`, parts: [[':8099', 'port bez programu']],
      check: (S) => dumped(S, '.8099', 'Flags [S],', 'Flags [R.],'), shows: [caught(2), "Couldn't connect to server"], done: 'víš, jak vypadá odmítnuté spojení',
      result: 'V prvním okně jsou jen dva řádky: `[S]` a hned `[R.]`, RST: „tady nikdo není, konec“. Odpověděl sám systém, protože žádný program na portu 8099 nečeká. `curl` proto skončil hned.',
      link: ['RFC 9293: odmítnuté spojení', rfc(9293, '3.5.2')], advice: quiet(2, 8099),
    },
    {
      id: 'sam', title: 'Teď sám: kdo to klepe',
      begin(S) {
        addDaemon(S, S.hosts['vps-02'], 'hlidac', { about: 'Hlídač serverů', conf: file('hlidac'), calls: true, set: { cil: `${INNER['vps-01']}:9000` } });
        return 'Na vps-02 začal běžet hlídač, který každou chvíli volá na vps-01.';
      },
      why: `Hlídač na vps-02 má vnitřní sítí, tedy přes kartu \`eth1\`, číst stav z vps-01 od programu \`krypta-stav\`, a nedaří se mu to. Zjisti, na který port hlídač klepe a na kterém \`krypta-stav\` opravdu poslouchá. Pak hlídače oprav, nastavení má v \`${file('hlidac')}\`. Stav nesmí být vidět z internetu.`,
      goals: [
        { text: 'Hlídač na vps-02 je spojený s programem krypta-stav na vps-01.', check: (S) => joined(S, 'vps-02', 'hlidac', STATE.name) },
        { text: 'krypta-stav z internetu dál neodpovídá.', check: (S) => { const { active, port } = S.hosts['vps-01'].daemons.stav; return active && !leaks(S, 'vps-01', port); } },
      ],
      help: [
        ['sudo tcpdump -n -i eth1 -c 2 tcp', `V prvním okně, na vps-01. Hlídač volá z ${INNER['vps-02']} na port 9000 a dostává \`[R.]\`, odmítnutí.`], ['sudo ss -tlnp', 'V prvním okně. krypta-stav poslouchá na portu 9100.'],
        ['ssh vps-02', 'V druhém okně.'], [`sudo nano ${file('hlidac')}`, `V druhém okně. V souboru má být:\n${confText('hlidac', 'Hlídač serverů', { cil: `${INNER['vps-01']}:9100` })}`], ['sudo systemctl restart hlidac', 'V druhém okně.'],
        ['ss -tan', 'V druhém okně. Přibylo spojení ESTAB na port 9100.'],
      ],
      result: '`tcpdump` ti řekl, co přes síť opravdu jde, ať si v nastavení píše kdo chce co chce. Až budou dva lidi tvrdit opak, pusť ho.',
      link: DUMP_LINK,
      advice: (S) => service(S, 'vps-02', 'hlidac') ?? (caller(S, 'vps-02', 'hlidac')?.state === 'timeout' ? `Hlídači teď neodpovídá vůbec nikdo. Volá na ${Object.values(S.hosts['vps-02'].daemons.hlidac.target).join(':')}, stav je na ${INNER['vps-01']}.` : service(S, 'vps-01', 'stav')),
    },
  ],
  summary: ['Spojení začíná třemi pakety: SYN `[S]`, SYN-ACK `[S.]` a ACK `[.]`.', 'Na zavřený port odpoví systém `[R.]`, tedy odmítnutím.', '`sudo tcpdump -n -i eth0 port 80` ukáže, co přes kartu opravdu jde. Bez filtru uvidíš hlavně vlastní SSH.'],
};

const ONLY_SSH = (S, host) => { Object.assign(S.hosts[host].fire, { on: true, rules: [] }); openPort(S, host, 22); };
const l3 = {
  id: 'odmitnuti-a-ticho', title: 'Odmítnutí a ticho', about: 'Connection refused proti timeoutu, firewall ufw a pravidla podle odesílatele.',
  setup: 'Když se nejde připojit, chyba není jen „nejde to“. Podle toho, jestli tě stroj odmítne, nebo mlčí, poznáš, kde hledat.',
  world: (seed) => netWorld(seed, (S, add) => {
    webs(add);
    add('vps-02', 'hra', served(GAME, 'hra', '0.0.0.0', 8080));
    add('vps-02', 'databaze', served(DB, 'databaze', INNER['vps-02'], 5432));
    ONLY_SSH(S, 'vps-02');
  }),
  steps: [
    {
      id: 'refused', title: 'Odmítnutí', on: 'notebook',
      why: 'Port 8099 na vps-01 nikdo nedrží. Zkus ho dvěma nástroji. `curl` ti řekne číslo chyby, `nc` přesný důvod.',
      command: `curl http://${IP['vps-01']}:8099\nnc -zv ${IP['vps-01']} 8099`, parts: [['nc', 'netcat, naváže spojení na libovolný port'], ['-z', 'jen zkus spojení, nic neposílej'], ['-v', 'řekni, jak to dopadlo'], ['8099', 'port, píše se za mezeru']],
      check: (S) => saw(S, `curl:notebook:${IP['vps-01']}:8099`, '(7)') && saw(S, `nc:notebook:${IP['vps-01']}:8099`, 'Connection refused'), shows: ['Connection refused'], done: 'poznáš odmítnuté spojení',
      result: 'Všimni si času u `curl`: chyba přišla hned, za pár milisekund. `Connection refused` znamená, že stroj žije, cesta vede a spojení ti výslovně odmítl. Skoro vždycky proto, že na tomhle portu nikdo neposlouchá. Hledej program: neběží, má jiný port nebo poslouchá jen na 127.0.0.1. Vzácněji odmítá firewall, když má pravidlo `reject`.',
      link: ['RFC 9293: odmítnuté spojení', rfc(9293, '3.5.2')],
    },
    {
      id: 'timeout', title: 'Ticho', on: 'notebook',
      why: 'Na vps-02 má na portu 8080 běžet hra. Zkus totéž tam.',
      command: `curl --connect-timeout 3 http://${IP['vps-02']}:8080\nnc -zv -w 3 ${IP['vps-02']} 8080`, parts: [['--connect-timeout 3', 'nečekej na spojení déle než tři vteřiny'], ['-w 3', 'totéž pro nc (wait)']],
      check: (S) => saw(S, `curl:notebook:${IP['vps-02']}:8080`, '(28)') && saw(S, `nc:notebook:${IP['vps-02']}:8080`, 'timed out'), shows: ['timed out'], done: 'poznáš rozdíl mezi odmítnutím a tichem',
      result: 'Tentokrát nikdo neřekl nic. Bez omezení času by `curl` čekal přes dvě minuty. Ticho znamená, že se pakety cestou ztrácejí: stroj neběží, nevede k němu cesta, nebo spojení někdo mlčky zahazuje. Obvykle firewall.',
      link: ['curl: kódy chyb', 'https://curl.se/libcurl/c/libcurl-errors.html#CURLEOPERATIONTIMEDOUT'],
    },
    {
      id: 'program-bezi', title: 'Program za to nemůže', on: null,
      why: 'Než začneš podezírat firewall, vyluč program.',
      command: 'ssh vps-02\nsudo ss -tlnp', parts: [['ss -tlnp', 'kdo poslouchá a na jaké adrese']],
      check: (S) => saw(S, 'ss:vps-02', '0.0.0.0:8080'), shows: ['0.0.0.0:8080', '"krypta-server"'], done: 'víš, že hra běží a poslouchá na všech adresách',
      result: 'Hra běží a poslouchá na 0.0.0.0. To, že ses přihlásil přes SSH, navíc dokazuje, že stroj žije a cesta vede. Zbývá firewall.',
      link: SS_LINK,
    },
    {
      id: 'pravidla', title: 'Podívej se do firewallu', on: 'vps-02',
      why: 'Na Ubuntu se firewall ovládá příkazem `ufw`. Vypiš, co pouští.',
      command: 'sudo ufw status verbose', parts: [['ufw', 'jednoduché ovládání firewallu (uncomplicated firewall)'], ['status', 'běží a jaká má pravidla?'], ['verbose', 'i s tím, co se stane s ostatním']],
      check: (S) => saw(S, 'ufw:vps-02', 'Status: active', '22/tcp') && saw(S, 'ufw:vps-02', 'deny (incoming)'), shows: ['Status: active', 'deny (incoming)', '22/tcp (v6)'], done: 'víš, co firewall pouští',
      result: 'Pravidlo je jediné: port 22 odkudkoli. A `Default: deny (incoming)` říká, že všechno ostatní zvenku se zahodí, bez odpovědi. Odtud to ticho. Ping přitom projde, ten `ufw` ve výchozím nastavení pouští. `(v6)` jsou stejná pravidla pro IPv6.',
      link: ['ufw(8): výchozí chování', ubuntu('ufw', 8, 'notes')], advice: (S) => (saw(S, 'ufw:vps-02', 'Status: active') && !saw(S, 'ufw:vps-02', 'deny (incoming)') ? 'Pravidla vidíš. Co se stane s ostatním, ukáže až `verbose`.' : null),
    },
    {
      id: 'povolit', title: 'Pusť hráče dovnitř', on: null, from: 'vps-02',
      why: 'Hra má být pro všechny, takže povol její port odkudkoli.',
      command: `sudo ufw allow 8080/tcp\nexit\ncurl http://${IP['vps-02']}:8080`, parts: [['allow', 'povol'], ['8080/tcp', 'port a protokol']],
      check: (S) => S.hosts['vps-02'].fire.on && toAll(S, 'vps-02', 8080, GAME.name) && got(S, 'notebook', IP['vps-02']).includes('Krypta'), shows: ['Krypta Online'], done: 'hra je zvenku dostupná',
      result: 'Pravidlo platí hned a přežije i restart serveru. Povoluj jen porty, které zvenku opravdu mají být vidět.',
      link: ['Ubuntu Server: otevření portu', `${FIREWALL}#open-or-close-a-port`], advice: (S) => unguarded(S, 'vps-02') ?? (toAll(S, 'vps-02', 8080, GAME.name) ? 'Povolené to je. Teď to zkus z notebooku.' : blocked(S, 'vps-02', 8080) ?? partly(S, 'vps-02', 8080) ?? useless(S, 'vps-02', 8080) ?? (S.shell.at(-1).host === 'notebook' ? 'Na vps-02 port 8080 ještě povolený není. Přihlas se tam, `ssh vps-02`, a pusť `sudo ufw allow 8080/tcp`.' : null)),
    },
    {
      id: 'jen-sousedi', title: 'Povol jen někoho', on: null,
      why: 'Databáze na vps-02 poslouchá ve vnitřní síti, ale firewall k ní nepustí ani vps-01. Povol ji, jenže jen odtamtud.',
      command: 'ssh vps-02\nsudo ufw allow from 10.0.0.0/24 to any port 5432 proto tcp\nsudo ufw status', parts: [['from 10.0.0.0/24', 'jen od strojů z vnitřní sítě'], ['to any port 5432', 'na port databáze, na kterékoli adrese tohohle stroje'], ['proto tcp', 'jen TCP']],
      check: (S) => dbInside(S, 'vps-02', 'vps-01') && !wide(S, 'vps-02', 5432) && saw(S, 'ufw:vps-02', 'Status: active'), shows: ['5432/tcp                   ALLOW       10.0.0.0/24', /^8080\S* +ALLOW +Anywhere/m], done: 'databázi vidí jen vnitřní síť',
      result: 'Na port 5432 se teď dostane jen ten, koho jsi povolil. Koho pravidlo pouští, stojí ve sloupci From: u portů 22 a 8080 je tam `Anywhere`, tedy kdokoli. Pravidla se zkoušejí shora a platí první, které sedí. Nepotřebné smažeš stejným zápisem se slovem `delete`: `sudo ufw delete allow 8080/tcp`.',
      link: ['Ubuntu Server: jen z určitých adres', `${FIREWALL}#allow-access-from-specific-hosts`],
      advice: (S) => unguarded(S, 'vps-02') ?? blocked(S, 'vps-02', 5432) ?? tooWide(S, 'vps-02', 5432) ?? useless(S, 'vps-02', 5432) ?? (dbInside(S, 'vps-02', 'vps-01') ? 'Databázi teď vidí jen ten, kdo má. Zkontroluj si pravidla: `sudo ufw status`.' : null),
    },
    {
      id: 'zapnout', title: 'Zapni ho a nezamkni se', on: null,
      why: 'Na vps-01 je firewall vypnutý. Kdybys ho prostě zapnul, zahodil by i příští přihlášení přes SSH a na server by ses už nedostal. Nejdřív tedy povol SSH, až pak zapínej. Na otázku odpověz `y`.',
      command: 'exit\nssh vps-01\nsudo ufw allow 22/tcp\nsudo ufw enable', parts: [['allow 22/tcp', 'nejdřív pusť dovnitř sebe'], ['enable', 'zapni firewall, i po restartu stroje']],
      check: (S) => S.hosts['vps-01'].fire.on && opens(S, 'notebook', IP['vps-01'], 22), shows: ['Command may disrupt', 'Firewall is active and enabled on system startup'], done: 'firewall na vps-01 běží a SSH prochází',
      result: '`ufw` tě varoval, že může přerušit SSH. Díky pravidlu pro port 22 se to nestalo. Co jsi nepovolil, to firewall zahodí, takže web na vps-01 zvenku neodpoví, dokud nepovolíš i port 80. K tomu se hned dostaneš.',
      link: ['ufw(8): zapnutí na dálku', ubuntu('ufw', 8, 'remote-management')],
      advice(S) {
        const { on, rules } = S.hosts['vps-01'].fire;
        const asked = /Aborted/.test(S.term.slice(-2).map(({ s }) => s).join(''));
        const [rule] = forMe(S, 'vps-01', 22);
        if (on || (!asked && !rules.length)) return null;
        if (rule?.action === 'allow') return asked ? 'Firewall zůstal vypnutý. Pusť příkaz znovu a na otázku odpověz `y`.' : 'SSH je povolené, teď firewall zapni: `sudo ufw enable`.';
        return rule ? `Pravidlo \`${ruleText(rule)}\` ti SSH zakazuje. Než firewall zapneš, smaž ho: \`sudo ufw delete ${ruleText(rule)}\`.` : 'Žádné pravidlo na vps-01 tě zatím nepustí přes SSH, to je TCP na portu 22. Než firewall zapneš, pusť `sudo ufw allow 22/tcp`.';
      },
    },
    {
      id: 'sam', title: 'Teď sám: pravidla pro vps-01',
      begin(S) {
        const host = S.hosts['vps-01'];
        addDaemon(S, host, 'hra', served(GAME, 'hra', '0.0.0.0', 8080));
        addDaemon(S, host, 'databaze', served(DB, 'databaze', '0.0.0.0', 5432));
        openPort(S, 'vps-01', 5432, null);
        return 'Na vps-01 přibyla hra a databáze. Kolega k ní povolil přístup, „aby to jelo“.';
      },
      why: 'Na vps-01 je teď web na portu 80, hra na 8080 a databáze na 5432. Web a hra mají být pro všechny. Databázi má číst jen vps-02 vnitřní sítí 10.0.0.0/24, ale kolega ji otevřel celému světu. Firewall musí zůstat zapnutý a ty se musíš přes SSH pořád dostat dovnitř.',
      goals: [
        { text: 'Web (80) i hra (8080) na vps-01 odpovídají každému z internetu.', check: (S) => toAll(S, 'vps-01', 80, 'nginx') && toAll(S, 'vps-01', 8080, GAME.name) },
        { text: 'Databáze (5432) odpovídá vps-02 vnitřní sítí a z internetu ne.', check: (S) => dbInside(S, 'vps-01', 'vps-02') },
        { text: 'Firewall na vps-01 běží a SSH z notebooku prochází.', check: (S) => S.hosts['vps-01'].fire.on && opens(S, 'notebook', IP['vps-01'], 22) },
      ],
      help: [
        ['sudo ufw status', 'Na vps-01, z notebooku tam vede `ssh vps-01`. Port 5432 je povolený odkudkoli.'], ['sudo ufw allow 80/tcp', 'Web pro všechny.'], ['sudo ufw allow 8080/tcp', 'Hra pro všechny.'], ['sudo ufw delete allow 5432', 'Kolegovo pravidlo pryč, zápis musí sedět s výpisem.'],
        ['sudo ufw allow from 10.0.0.0/24 to any port 5432 proto tcp', 'Databáze jen pro vnitřní síť.'], ['exit', 'Na notebook.'], [`curl http://${IP['vps-01']}:8080`, 'Hra odpovídá.'], [`nc -zv -w 3 ${IP['vps-01']} 5432`, 'Databáze mlčí, přesně jak má.'],
      ],
      result: 'Pravidlo „povolím všechno, aby to jelo“ dělá z databáze veřejnou věc. Teď pouštíš jen to, co má být vidět, a jen těm, kdo to potřebují.',
      link: ['ufw(8): zápis pravidel', ubuntu('ufw', 8, 'rule-syntax')],
      advice(S) {
        const trouble = ['hra', 'databaze'].map((unit) => service(S, 'vps-01', unit)).find(Boolean);
        if (trouble) return trouble;
        if (unguarded(S, 'vps-01')) return unguarded(S, 'vps-01');
        const wrong = blocked(S, 'vps-01', 22, 80, 8080, 5432);
        if (wrong) return wrong;
        const rule = useless(S, 'vps-01', 80, 8080, 5432) ?? (leaks(S, 'vps-01', 5432) ? tooWide(S, 'vps-01', 5432, false) : null) ?? partly(S, 'vps-01', 80, 8080);
        if (rule) return rule;
        if (!lets(forInner(S, 'vps-01', 5432))) return 'K databázi se teď nedostane ani vps-02. Povol ji pro vnitřní síť, zápis znáš z předchozího kroku.';
        return null;
      },
    },
  ],
  summary: ['`Connection refused` přijde hned: stroj žije a spojení odmítl. Nejspíš na portu nikdo není, takže hledej program.', 'Timeout je ticho: pakety se ztrácejí. Hledej cestu nebo firewall.', 'Nejdřív `sudo ufw allow 22/tcp`, až pak `sudo ufw enable`. A povoluj jen to, co má být vidět.'],
};

const stuckOf = (S, host) => sockets(S, S.hosts[host]).filter(({ state }) => state === 'CLOSE-WAIT').length;
/** Byl poslední příkaz výpis spojení právě v tomhle stavu? */
const listed = (state) => (S) => new RegExp(`\\bss [^|]*\\bstate ${state}\\b`, 'i').test(S.history.at(-1) ?? '');
const HANGING = ['192.0.2.41:51026', '192.0.2.77:50304', '192.0.2.120:49822']; // cizí hráči, ne ty
const l4 = {
  id: 'stavy-spojeni', title: 'Stavy spojení', about: 'ESTAB, TIME-WAIT, SYN-SENT a CLOSE-WAIT ve výpisu ss a závěrečná oprava.',
  setup: 'Každé spojení má na obou koncích stav a systém si ho pamatuje. Když se v nich vyznáš, uvidíš, co se děje, i bez `tcpdump`: kdo je připojený, kdo se marně snaží a který program po sobě neuklízí.',
  world: (seed) => netWorld(seed, (S, add) => {
    webs(add);
    add('vps-01', 'hra', { ...served(GAME, 'hra', '0.0.0.0', 8080), stuck: HANGING });
    add('vps-01', 'stav', served(STATE, 'stav', INNER['vps-01'], 9100));
    add('vps-02', 'hlidac', { about: 'Hlídač serverů', conf: file('hlidac'), calls: true, set: { cil: `${INNER['vps-01']}:9100` } });
    ONLY_SSH(S, 'vps-01');
    for (const port of [80, 8080]) openPort(S, 'vps-01', port);
  }),
  steps: [
    {
      id: 'navazane', title: 'Kdo je právě připojený', on: null,
      why: 'Zatím jsi vypisoval jen porty, které čekají. Volba `-a` přidá i spojení, která už běží.',
      command: 'ssh vps-01\nss -tan', parts: [['-t', 'jen TCP'], ['-a', 'všechna, čekající i navázaná (all)'], ['-n', 'čísla místo jmen']],
      check: (S) => saw(S, 'ss:vps-01', 'ESTAB', `${HOME_IP}:`, 'LISTEN'), shows: ['LISTEN', 'ESTAB', `${IP['vps-01']}:22 `, `${HOME_IP}:`, 'CLOSE-WAIT'], done: 'vidíš v seznamu sám sebe',
      result: `\`LISTEN\` čeká na volající. \`ESTAB\` je navázané spojení: \`${IP['vps-01']}:22\` je SSH na serveru a \`${HOME_IP}\` s vysokým portem jsi ty, tedy tvůj router. Řádků \`CLOSE-WAIT\` si zatím nevšímej, k nim se vrátíme.`,
      link: ['RFC 9293: stavy spojení', rfc(9293, '3.3.2')],
    },
    {
      id: 'time-wait', title: 'Spojení, které už skončilo', on: null,
      why: 'Stáhni z notebooku stránku a hned se podívej na jeho spojení.',
      command: `exit\ncurl http://${IP['vps-01']}\nss -tan`, parts: [['curl', 'naváže spojení a po stránce ho zavře'], ['ss -tan', 'tentokrát na notebooku']],
      check: (S) => got(S, 'notebook', IP['vps-01']).includes('Tady vps-01') && / 203\.0\.113\.11:80\b/.test(S.facts['ss:notebook'] ?? ''), shows: [/TIME-WAIT.* 203\.0\.113\.11:80\b/], done: 'víš, co zbyde po zavřeném spojení',
      result: 'Stránka je dávno stažená, a spojení na port 80 je pořád v seznamu jako `TIME-WAIT`. Kdo zavře první, ten si ho ještě minutu pamatuje, kdyby po cestě bloudil opožděný paket. Je to v pořádku a zmizí to samo. Na rušném serveru jich bývají stovky.',
      link: ['RFC 9293: konec spojení', rfc(9293, '3.6')], advice: (S) => (got(S, 'notebook', IP['vps-01']).includes('Tady vps-01') && !S.lan.past.some(({ host, peer, until }) => host === 'notebook' && peer.endsWith(':80') && until > S.clock) ? 'TIME-WAIT vydrží jen minutu. Pusť `curl` znovu a hned po něm `ss -tan`.' : null),
    },
    {
      id: 'syn-sent', title: 'Spojení, které se nemůže navázat', on: null,
      why: 'Hlídač na vps-02 zase nic nečte. Vypiš jen spojení, která teprve čekají na odpověď, i s programem.',
      command: 'ssh vps-02\nsudo ss -tanp state syn-sent', parts: [['state syn-sent', 'jen spojení v tomhle stavu'], ['-p', 'i program, proto sudo']],
      check: (S) => saw(S, 'ss:vps-02', `${INNER['vps-01']}:9100`, '"hlidac"'), shows: [`${INNER['vps-01']}:9100`, '"hlidac"', listed('syn-sent')], done: 'víš, kdo a kam se marně připojuje',
      result: `Program \`hlidac\` poslal SYN na ${INNER['vps-01']}:9100 a odpověď nepřišla. To je stejné ticho jako u timeoutu, jen ho teď vidíš přímo na stroji, který volá: na vps-01 běží firewall a port 9100 v něm povolený není. Kdyby ho vps-01 odmítl, v seznamu by nic nezůstalo.`,
      link: ['ss(8): filtr podle stavu', ubuntu('ss', 8, 'state-filter')],
    },
    {
      id: 'close-wait', title: 'Program, který neuklízí', on: null,
      why: 'A teď ty podezřelé řádky na vps-01.',
      command: 'exit\nssh vps-01\nsudo ss -tanp state close-wait', parts: [['state close-wait', 'druhá strana zavřela, tahle ještě ne']],
      check: (S) => saw(S, 'ss:vps-01', '"krypta-server"', HANGING[0]), shows: ['"krypta-server"', HANGING[0]], done: 'víš, který program neuklízí',
      result: 'Hráči se dávno odpojili, ale `krypta-server` svoji půlku spojení nezavřel. Systém čeká na program, ne na síť, takže tohle samo nezmizí. Program si nechává otevřené i zdroje, a když mu dojdou, přestane brát nové hráče. Je to chyba v programu.',
      link: ['RFC 9293: napůl zavřené spojení', rfc(9293, '3.6.1')],
    },
    {
      id: 'restart', title: 'Uklidíš restartem', on: 'vps-01',
      why: 'Opravit to musí programátor. Ty mezitím můžeš program restartovat, tím se jeho spojení zavřou.',
      command: 'sudo systemctl restart hra\nsudo ss -tanp state close-wait', parts: [['restart hra', 'odpojí i hráče, kteří zrovna hrají']],
      check: (S) => stuckOf(S, 'vps-01') === 0 && S.hosts['vps-01'].daemons.hra.active && /^Recv-Q|ESTAB/m.test(S.facts['ss:vps-01'] ?? ''), shows: [listed('close-wait'), (S, output) => output.trim().split('\n').length === 1], done: 'visící spojení jsou pryč',
      result: 'Zbylo jen záhlaví. Restart ale uklidil následek, ne příčinu. Hlídej, jestli řádky zase nepřibývají, a napiš to programátorovi i s výpisem.',
      link: ['ss(8): příklady', ubuntu('ss', 8, 'usage-examples')], advice: (S) => (stuckOf(S, 'vps-01') === 0 && S.hosts['vps-01'].daemons.hra.active ? 'Restart se povedl. Teď se podívej, co po něm zbylo: `sudo ss -tanp state close-wait`.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: všechno dohromady',
      begin(S) {
        const [one, two] = [S.hosts['vps-01'], S.hosts['vps-02']];
        one.daemons.hra.stuck = [...HANGING];
        addDaemon(S, one, 'statistiky', { about: 'Statistiky hráčů', conf: file('statistiky'), calls: true, set: { cil: `${INNER['vps-02']}:5433` } });
        addDaemon(S, two, 'hra', served(GAME, 'hra', '127.0.0.1', 8080));
        addDaemon(S, two, 'databaze', served(DB, 'databaze', '0.0.0.0', 5432));
        ONLY_SSH(S, 'vps-02');
        openPort(S, 'vps-02', 5432);
        startDaemon(S, two, 'hlidac');
        return 'Na vps-02 přibyla druhá hra a databáze, na vps-01 statistiky. A hra na vps-01 zase neuklízí.';
      },
      why: `Druhá hra na vps-02 má být vidět z internetu na portu 8080. Statistiky na vps-01 mají číst databázi na vps-02 vnitřní sítí a hlídač na vps-02 má vnitřní sítí číst stav z vps-01 (port 9100). Databáze ani stav nesmí být vidět z internetu. A na vps-01 zase přibývají spojení, která hra nezavřela. Nastavení služeb je v \`/etc/krypta\`, firewall běží na obou serverech a má běžet dál.`,
      goals: [
        { text: 'Hra na vps-02 odpovídá na portu 8080 každému z internetu.', check: (S) => toAll(S, 'vps-02', 8080, GAME.name) },
        { text: 'Statistiky jsou spojené s databází na vps-02 a hlídač se stavem na vps-01.', check: (S) => joined(S, 'vps-01', 'statistiky', DB.name) && joined(S, 'vps-02', 'hlidac', STATE.name) },
        { text: 'Databáze ani stav z internetu neodpovídají, firewall na obou serverech běží a SSH prochází.', check: (S) => !leaks(S, 'vps-02', S.hosts['vps-02'].daemons.databaze.port ?? 5432) && !leaks(S, 'vps-01', S.hosts['vps-01'].daemons.stav.port ?? 9100) && Object.keys(IP).every((name) => S.hosts[name].fire.on && opens(S, 'notebook', IP[name], 22)) },
        { text: 'Na vps-01 nezbylo žádné spojení v CLOSE-WAIT a hra tam běží.', check: (S) => stuckOf(S, 'vps-01') === 0 && S.hosts['vps-01'].daemons.hra.active },
      ],
      help: [
        ['sudo systemctl restart hra', 'Na vps-01, z notebooku tam vede `ssh vps-01`. Zavře visící spojení.'], ['sudo ufw allow from 10.0.0.0/24 to any port 9100 proto tcp', 'Pustí hlídače ke stavu.'], [`nc -zv ${INNER['vps-02']} 5433`, 'Statistiky volají na 5433 a nikdo jim neodpovídá.'],
        [`sudo nano ${file('statistiky')}`, `Databáze je na 5432. V souboru má být:\n${confText('statistiky', 'Statistiky hráčů', { cil: `${INNER['vps-02']}:5432` })}`], ['sudo systemctl restart statistiky', ''], ['exit', 'Na notebook.'], ['ssh vps-02', ''], ['sudo ss -tlnp', 'Hra poslouchá jen na 127.0.0.1.'],
        [`sudo nano ${file('hra')}`, `V souboru má být:\n${conf('hra', GAME.about, '0.0.0.0', 8080)}`], ['sudo systemctl restart hra', ''], ['sudo ufw allow 8080/tcp', 'Hra pro všechny.'], ['sudo ufw delete allow 5432/tcp', 'Databáze pro všechny ne.'], ['sudo ufw allow from 10.0.0.0/24 to any port 5432 proto tcp', 'Jen pro vnitřní síť.'],
        ['ss -tan', 'Kromě tvého SSH dvě spojení ESTAB: statistiky k databázi a hlídač ke stavu.'],
      ],
      result: 'Program, port, adresa, firewall a stav spojení. S tímhle najdeš, kde se spojení zaseklo, a poznáš, čí je to chyba.',
      link: ['RFC 9293: stavy spojení', rfc(9293, '3.3.2')],
      advice(S) {
        for (const [host, unit] of [['vps-01', 'hra'], ['vps-01', 'stav'], ['vps-01', 'statistiky'], ['vps-02', 'hra'], ['vps-02', 'databaze'], ['vps-02', 'hlidac']]) { const trouble = service(S, host, unit); if (trouble) return trouble; }
        if (unguarded(S, ...Object.keys(IP))) return unguarded(S, ...Object.keys(IP));
        const wrong = blocked(S, 'vps-01', 22, 80, 8080, 9100) ?? blocked(S, 'vps-02', 22, 8080, 5432);
        if (wrong) return wrong;
        const game = S.hosts['vps-02'].daemons.hra;
        const seen = opens(S, 'notebook', IP['vps-02'], 8080);
        const outside = ['0.0.0.0', IP['vps-02']].includes(game.bind);
        if (!seen && outside && game.port === 8080) return 'Hra na vps-02 už poslouchá i zvenku, ale z notebooku se k ní nedostaneš. Co ještě stojí v cestě?';
        if (!seen && lets(forMe(S, 'vps-02', 8080))) return `Port 8080 na vps-02 je ve firewallu otevřený, ale hra poslouchá jen na ${game.bind}:${game.port}.`;
        const rule = partly(S, 'vps-02', 8080) ?? useless(S, 'vps-02', 8080, 5432) ?? useless(S, 'vps-01', 9100) ?? (leaks(S, 'vps-02', 5432) ? tooWide(S, 'vps-02', 5432, false) : null) ?? (leaks(S, 'vps-01', 9100) ? tooWide(S, 'vps-01', 9100) : null);
        if (rule) return rule;
        const stats = caller(S, 'vps-01', 'statistiky');
        const lost = [stats, caller(S, 'vps-02', 'hlidac')].find((one) => one && one.target.ip !== INNER[one.name === 'statistiky' ? 'vps-02' : 'vps-01']);
        if (lost) return `Služba \`${lost.name}\` volá na ${lost.target.ip}. Takovou adresu ve vnitřní síti ${lost.name === 'statistiky' ? 'vps-02' : 'vps-01'} nemá.`;
        return !stats || stats.state === 'open' ? null : stats.target.port !== 5432 ? `Statistiky volají na port ${stats.target.port}. Poslouchá na něm na vps-02 vůbec někdo?` : stats.state === 'timeout' ? 'Statistikám teď nikdo neodpovídá, vypadá to na firewall na vps-02.' : null;
      },
    },
  ],
  summary: ['`ss -tan` ukáže stav každého spojení. ESTAB je navázané, TIME-WAIT zavřené a za minutu zmizí.', 'SYN-SENT, které nemizí: nikdo neodpovídá, hledej cestu nebo firewall.', 'CLOSE-WAIT, které přibývá: program nezavírá spojení. Restart uklidí následek, opravit se musí program.'],
};

// ---------------------------------------------------------------- téma

export const TCP_COURSE = {
  ...LAN, after: after([l1, l2, l3, l4]), id: 'tcp-ip', name: 'TCP/IP', title: 'TCP/IP od portu po firewall', skill: 'tcp-ip', advice, warning, errors: ERRORS,
  about: 'Kdo na portu poslouchá, jak se spojení naváže a podle které chyby poznáš, kde skončilo.',
  overview: 'Servery, pakety i firewall jsou simulované. Hra neposílá nic do sítě a firewall tvého počítače nechá být.', pretend: 'Servery i pakety jsou jen jako, do skutečné sítě se nic neposílá.',
  lessons: [l1, l2, l3, l4],
  sources: [
    ['RFC 9293: TCP', rfc(9293)], ['RFC 6335: porty', rfc(6335)], ['ss(8)', ubuntu('ss', 8)], ['tcpdump(8)', ubuntu('tcpdump', 8)], ['pcap-filter(7)', ubuntu('pcap-filter', 7)], ['ufw(8)', ubuntu('ufw', 8)], ['Ubuntu Server: firewall', FIREWALL],
    ['nc(1)', ubuntu('nc_openbsd', 1)], ['ip(7)', ubuntu('ip', 7)], ['tcp(7)', ubuntu('tcp', 7)], ['curl: kódy chyb', 'https://curl.se/libcurl/c/libcurl-errors.html'], ['systemctl(1)', ubuntu('systemctl', 1)],
  ],
};
