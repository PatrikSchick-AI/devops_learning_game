// Kurz Linux: sedm lekcí od „kde to jsem“ po vlastní službu v systemd. Odehrává se na serveru, který hráč zdědil po kolegovi.
// Výpisy v textech odpovídají Ubuntu 24.04, adresy jsou z rozsahu pro dokumentaci (RFC 5737).
import * as vfs from '../engine/fs.js';
import { GROUP, PASSWD, groupOf, groupsOf, userOf, users } from '../engine/accounts.js';
import { addServer, allow, clientConfig, emptyWorld, entry, giveKey, know } from '../engine/courseworld.js';
import { addProcess, commands, homeOf, inStep, isLock, program, services, tick, whole } from '../engine/linux.js';
import { boots, parseUnit, putAside, reboot, systemctl } from '../engine/services.js';
import { makeContext, runText } from '../engine/shell.js';
import { START_CLOCK, rehearsal } from '../engine/world.js';

// ---------------------------------------------------------------- odkazy

const ubuntu = (page, section, anchor) => `https://manpages.ubuntu.com/manpages/noble/man${section}/${page}.${section}.html${anchor ? `#${anchor}` : ''}`;
const bash = (page, anchor) => `https://www.gnu.org/software/bash/manual/html_node/${page}.html#${anchor}`;
const coreutils = (page, anchor) => `https://www.gnu.org/software/coreutils/manual/html_node/${page}.html#${anchor}`;

// ---------------------------------------------------------------- svět

const NAME = 'vps-01';
const HOME = '/home/deploy';
const APP = '/srv/krypta';
const CONFIG = `${APP}/config.ini`;
const LOG = `${APP}/logs/server.log`;
const MAPS = `${APP}/mapy`;
const UNITS = '/etc/systemd/system';
const time = (day, hour, minute = 0) => Date.UTC(2027, 0, day, hour, minute) / 1000;

const settings = (port) => `# Nastavení serveru Krypta Online\nport = ${port}\nmax_hracu = 64\nmapa = katakomby\n`;
const CHATTER = ['INFO hráč mira vstoupil do hry', 'INFO uloženo 12 postav', 'INFO hráč bubak odešel ze hry', 'INFO boss v katakombách poražen', 'INFO hráč error404 vstoupil do hry'];
/** Log jednoho dne, řádek každých jedenáct minut od dvou odpoledne. `special` jsou řádky, které mají něco říct. */
const log = (day, special) => Array.from({ length: 30 }, (_, i) => `${new Date((time(day, 14) + i * 661) * 1000).toISOString().slice(0, 19).replace('T', ' ')} ${special[i] ?? CHATTER[i % CHATTER.length]}\n`).join('');
const TODAY = log(8, { 0: 'INFO poslouchám na 0.0.0.0:8080', 9: 'ERROR nejde načíst mapu hrbitov.map', 14: 'WARN odezva 240 ms', 21: 'ERROR nejde načíst mapu hrbitov.map', 26: 'WARN odezva 310 ms' });
const YESTERDAY = log(7, { 0: 'INFO poslouchám na 0.0.0.0:8080', 6: 'ERROR spojení s databází spadlo', 7: 'ERROR postavy se neuložily', 13: 'WARN odezva 512 ms', 18: 'ERROR spojení s databází spadlo', 25: 'ERROR nejde načíst mapu drak.map' });
const rowsOf = (text, word) => text.split('\n').filter((line) => line.includes(` ${word} `));

const PASSWD_ROWS = `root:x:0:0:root:/root:/bin/bash
daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin
www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin
nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin
systemd-resolve:x:991:991:systemd Resolver:/:/usr/sbin/nologin
messagebus:x:101:101::/nonexistent:/usr/sbin/nologin
syslog:x:102:102::/nonexistent:/usr/sbin/nologin
sshd:x:105:65534::/run/sshd:/usr/sbin/nologin
deploy:x:1000:1000::/home/deploy:/bin/bash
`;
const GROUP_ROWS = `root:x:0:
daemon:x:1:
adm:x:4:syslog,deploy
sudo:x:27:deploy
www-data:x:33:
shadow:x:42:
users:x:100:
nogroup:x:65534:
systemd-resolve:x:991:
messagebus:x:101:
syslog:x:102:
deploy:x:1000:
`;
const SHADOW_ROWS = `root:*:20454:0:99999:7:::
daemon:*:20454:0:99999:7:::
www-data:*:20454:0:99999:7:::
nobody:*:20454:0:99999:7:::
systemd-resolve:!*:20454::::::
messagebus:!:20454::::::
syslog:!:20454::::::
sshd:!:20454::::::
deploy:!:20458:0:99999:7:::
`;
const HANDOVER = `Předání serveru vps-01

Hra je ve /srv/krypta: nastavení v config.ini, mapy ve složce mapy, logy ve složce logs.
Zbytek najdeš. Hodně štěstí.
Kuba
`;
const PROGRAM = '(program pro počítač, ne pro lidi)\n';

/** Soubory hry. Klíč je cesta, hodnota [text, práva, čas změny]. */
const GAME = {
  [CONFIG]: [settings(8080), 0o644, time(4, 9, 12)], [`${APP}/krypta-server`]: [PROGRAM, 0o755, time(2, 11)], [`${APP}/cenik.txt`]: ['meč = 120\nštít = 80\nlektvar = 15\n', 0o644, time(3, 16, 40)],
  [LOG]: [TODAY, 0o644, time(8, 19, 19)], [`${LOG}.1`]: [YESTERDAY, 0o644, time(7, 19, 19)], [`${APP}/logs/nahled.tmp`]: ['rozdělaný náhled\n', 0o644, time(8, 3)],
  [`${MAPS}/katakomby.map`]: ['######\n#..k.#\n######\n', 0o644, time(2, 11)], [`${MAPS}/hrbitov.map`]: ['######\n#.h..#\n######\n', 0o644, time(2, 11)],
  [`${MAPS}/archiv/2025/duchove.ini`]: ['rychlost = 3\n', 0o644, time(2, 11)], [`${MAPS}/archiv/2025/bazina.map`]: ['######\n#~~~~#\n######\n', 0o644, time(2, 11)], [`${MAPS}/archiv/2026/drak.map`]: ['######\n#..D.#\n######\n', 0o644, time(2, 11)],
};

/** Zapíše soubor i se složkami nad ním. Co by mu stálo v cestě, odloží vedle: cokoli na jeho místě, nebo soubor místo složky nad ním. */
function put(S, path, [text, mode = 0o644, at = time(5, 10)], user = 'deploy') {
  const { fs } = S.hosts[NAME];
  for (const key of Object.keys(fs)) if (key === path || (fs[key]?.t === 'f' && path.startsWith(`${key}/`))) putAside(S.hosts[NAME], key);
  for (let up = vfs.parent(path), missing = []; ; up = vfs.parent(up)) {
    if (!fs[up]) missing.push(up);
    else {
      for (const folder of missing.reverse()) fs[folder] = { ...vfs.dir(user), at };
      break;
    }
  }
  fs[path] = { ...vfs.file(text, user, mode), at };
  if (text === PROGRAM) fs[path].bin = 'server';
}

/** Uvolní cestu pro nový úkol: co na ní hráč má, zůstane vedle i se svým vlastníkem a právy. */
const clear = (S, path) => S.hosts[NAME].fs[path] && putAside(S.hosts[NAME], path);

/** Notebook a jeden server. Obě okna jsou na něm rovnou přihlášená, přihlašování patří do kurzu SSH. */
function world(seed, { files = {}, more = () => {} } = {}) {
  const S = emptyWorld(seed);
  const key = giveKey(S, 'id_ed25519');
  const host = addServer(S, NAME, 11);
  know(S, NAME);
  allow(S, NAME, key);
  clientConfig(S, entry(NAME, host.ip, 'deploy', '~/.ssh/id_ed25519'));
  host.booted = time(5, 6, 12);
  for (const name of ['boot', 'dev', 'media', 'mnt', 'opt', 'proc', 'run', 'srv', 'sys']) host.fs[`/${name}`] = vfs.dir();
  Object.assign(host.fs, homeOf('deploy'));
  host.fs['/tmp'].m = 0o1777; // zapisuje tam každý, mazat smí jen vlastník
  for (const node of Object.values(host.fs)) node.at ??= time(2, 10, 30);
  for (const [path, text, mode] of [[PASSWD, PASSWD_ROWS, 0o644], [GROUP, GROUP_ROWS, 0o644], ['/etc/shadow', SHADOW_ROWS, 0o640]]) put(S, path, [text, mode, time(4, 8, 5)], 'root');
  host.fs['/etc/shadow'].g = 'shadow';
  put(S, `${HOME}/predani.txt`, [HANDOVER]);
  put(S, '/var/log/krypta/pad.log', ['2027-01-06 02:14:55 FATAL došla paměť\n', 0o644, time(6, 2, 14)], 'root');
  put(S, '/var/log/dpkg.log', ['2027-01-04 08:05:12 status installed nano:amd64 7.2-2ubuntu0.1\n', 0o644, time(4, 8, 5)], 'root');
  for (const [path, file] of Object.entries({ ...GAME, ...files })) put(S, path, file);
  [S.shell, S.course.windows[1].shell].forEach((shell, index) => shell.push({ host: NAME, user: 'deploy', cwd: HOME, sid: 2 + index, at: time(8, 19, 48 + index) }));
  S.nextSid = Math.max(S.nextSid ?? 0, 3);
  more(S);
  return S;
}

// ---------------------------------------------------------------- čtení světa

const vps = (S) => S.hosts[NAME];
const nodeAt = (S, path) => vps(S).fs[path] ?? null;
const textOf = (S, path) => vfs.textAt(vps(S).fs, path) ?? '';
/** Co hráči opravdu vypsal příkaz `name`. */
const saw = (S, name, ...pieces) => pieces.every((piece) => (piece instanceof RegExp ? piece.test(S.facts[`${name}:${NAME}`] ?? '') : (S.facts[`${name}:${NAME}`] ?? '').includes(piece)));
/** Totéž, ale jen v tomhle kroku. Tím se pozná, že si hráč výsledek ověřil, až když ho měl. I prázdný výpis je výpis. */
function now(S, name, piece, path = '') {
  const text = S.facts[inStep(S, `${name}:${NAME}${path && `:${path}`}`)];
  return text !== undefined && new RegExp(piece, 'm').test(text);
}
const read = (S, path, ...pieces) => pieces.every((piece) => (S.facts[`read:${NAME}:${path}`] ?? '').includes(piece));
/** Zkusil to hráč pod `nobody` a server ho nepustil přesně na tuhle cestu? */
const shutOut = (S, path) => Boolean(S.facts[`as:nobody:${NAME}:${path}`]);
const listed = (S, path, ...pieces) => pieces.every((piece) => (piece instanceof RegExp ? piece.test(S.facts[`ls:${NAME}:${path}`] ?? '') : (S.facts[`ls:${NAME}:${path}`] ?? '').includes(piece)));
/** Kde stojí okno 0 nebo 1. Na notebooku se nepočítá. */
function standsIn(S, window = S.course.window) {
  const { host, cwd } = (window === S.course.window ? S : S.course.windows[window]).shell.at(-1);
  return host === NAME ? cwd : null;
}
/** Dostane se uživatel až k souboru a smí s ním tohle: číst (4), měnit (2), spustit nebo vstoupit (1)? Kdo na serveru nemá účet, nesmí nic. */
function may(S, user, path, bit) {
  const { fs } = vps(S);
  if (user !== 'root' && !userOf(fs, user)) return false;
  try {
    const node = vfs.named(fs, path, path, user);
    return Boolean(node) && vfs.can(node, user, bit, fs);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return false;
  }
}
const modeOf = (S, path) => (nodeAt(S, path)?.m ?? 0) & 0o777;
const member = (S, user, group) => Boolean(userOf(vps(S).fs, user)) && groupsOf(vps(S).fs, user).some(({ name }) => name === group);
const procOf = (S, path) => vps(S).procs.find(({ cmd }) => cmd === path) ?? null;
const unitOf = (S, name) => vps(S).units[`${name}.service`] ?? null;
const running = (S, name) => Boolean(unitOf(S, name)?.active) && vps(S).procs.some(({ svc }) => svc === `${name}.service`);
const last = (S) => S.history.at(-1) ?? '';

const wayBack = (S, wrong) => (S.course.backup && !wrong(S.course.backup) ? 'Vrať se tlačítkem „Začít úkol znovu“.' : 'Vrať se tlačítkem „Od začátku“.');
/** Soubory se jménem `name` kdekoli pod složkou. */
const named = (S, name, folder) => Object.keys(vps(S).fs).filter((path) => vfs.base(path) === name && path.startsWith(`${folder}/`) && nodeAt(S, path).t === 'f');
/** Složka nad `path`, do které `user` nevidí nebo nesmí vstoupit. */
const shut = (S, path, user = 'deploy', bits = [1, 4]) => Object.keys(vps(S).fs).filter((up) => up === '/' || path.startsWith(`${up}/`)).sort().find((up) => bits.some((bit) => !vfs.can(nodeAt(S, up), user, bit, vps(S).fs)));
/** Co krok potřebuje a na serveru chybí, už to není ono nebo se k tomu hráč nedostane. Potřeba je cesta k souboru, cesta ke složce s lomítkem na konci, [cesta, text, který v souboru musí být], nebo { name, folder } pro soubor, který smí ležet kdekoli pod složkou. */
function lost(S, need) {
  const [file, text] = need.name ? [named(S, need.name, need.folder).find((one) => !shut(S, one)) ?? named(S, need.name, need.folder)[0] ?? `${need.folder}/${need.name}`] : [need].flat();
  const path = file.replace(/\/$/, '');
  const node = nodeAt(S, path);
  if (!node) return need.name ? `\`${need.name}\` už pod \`${need.folder}\` není` : `\`${path}\` už na serveru není`;
  if (node.t !== (path === file ? 'f' : 'd')) return `\`${path}\` má být ${path === file ? 'soubor' : 'složka'} a už není`;
  if (text !== undefined && textOf(S, path) !== text) return `\`${path}\` už není, jak byl,`;
  return null;
}
/** Cesta tak, aby ji shell vzal jako jedno slovo. */
const quoted = (path) => (/[^\w./~-]/.test(path) ? `'${path.replaceAll("'", "'\\''")}'` : path);
/** Kam cesta od `/` opravdu vede, když po ní jde `user`: bez `/./` a `//`, a přes `..` jen ze složky, která existuje. */
const real = (S, path, user = 'deploy') => vfs.resolve('/', path, '/', { fs: vps(S).fs, user });
/** Totéž zkráceně. V uvozovkách by vlnovka neplatila, tam zůstane celá cesta. */
const short = (path) => quoted(path).replace(/^\/home\/deploy(?=\/)/, '~');
/** Příkaz, který uklidí věc z cesty a nic přitom nepřepíše ani nesmaže. */
const moveAway = (S, path, sudo = '') => `${sudo}mv ${short(path)} ${short(vfs.spare(vps(S).fs, path))}`;
const setAside = (...args) => `\`${moveAway(...args)}\``;
/** Jak dostat zpátky všechna práva ke složce, která má být hráčova. */
const regain = (S, path) => `${nodeAt(S, path).o === 'deploy' ? '' : `\`sudo chown deploy ${path}\` a `}\`chmod u+rwx ${path}\``;
/** Práva složky samotné jsou v pořádku, jen k ní cizí účet neprojde, třeba když se `chmod` spustil o složku výš. */
function barred(S, user, path) {
  const up = shut(S, path, user, [1]);
  return up ? `Účet \`${user}\` se k \`${path}\` ani nedostane, nesmí projít přes \`${up}\`. Průchod vrátí \`${nodeAt(S, up).o === 'deploy' ? '' : 'sudo '}chmod a+x ${up}\`.` : null;
}
/** Odmítnutí patří účtu ze `sudo -u`, ne hráči. Často je to přesně to, co si chtěl ověřit. */
function refused(S, output) {
  const [, user] = /Permission denied/.test(output) ? /\bsudo -u (\w+)/.exec(last(S)) ?? [] : [];
  return user ? `Odmítnutý je účet \`${user}\`, ne ty. Jestli tam nemá smět, máš to ověřené. Jestli má, podívej se přes \`ls -ld\` na práva souboru i složek nad ním.` : null;
}
/** Příkaz se zastavil o věc, která má být hráčova a patří rootovi: vznikla se `sudo` navíc. */
function rooted(S, output) {
  const path = /(\/(?:home\/deploy|srv\/krypta)\/[^'\s]+)'?(?::| nesmíš psát).*/.exec(output)?.[1];
  const [mine] = path && /Permission denied|Operation not permitted|nesmíš psát/.test(output) ? Object.keys(vps(S).fs).filter((up) => `${path}/`.startsWith(`${up}/`) && ![HOME, APP].includes(up) && /^\/(home\/deploy|srv\/krypta)\//.test(up) && nodeAt(S, up).o === 'root').sort() : [];
  return mine ? `\`${short(mine)}\` patří účtu \`root\`, nejspíš kvůli \`sudo\` navíc. Vezmi si to zpátky: \`sudo chown -R deploy ${short(mine)}\`.` : null;
}
const locked = (folder) => `Do složky \`${folder}\` teď nevidíš nebo nesmíš, a tahle lekce to potřebuje. Vrátí to \`sudo chmod +rx ${quoted(folder)}\`.`;
function gone(S, needs, as) {
  const all = (one) => needs.map((need) => lost(one, need)).find(Boolean);
  if (all(S)) return `${all(S)} a tahle lekce ho potřebuje. ${wayBack(S, all)}`.replace(/(složka a už není a tahle lekce) ho/, '$1 ji');
  const theirs = (path) => as && userOf(vps(S).fs, as) && !shut(S, path, as, [1]); // zavřené před hráčem, ale otevřené účtu, kterému to má patřit
  const closed = needs.map((need) => (need.name ? named(S, need.name, need.folder)[0] : [need].flat()[0])).filter((path) => !theirs(path)).map((path) => shut(S, path)).find(Boolean);
  if (closed) return locked(closed);
  const secret = needs.find((need) => Array.isArray(need) && !theirs(need[0]) && !may(S, 'deploy', need[0], 4));
  return secret ? `Soubor \`${secret[0]}\` teď nepřečteš, a tahle lekce ho potřebuje. Právo \`r\` ti vrátí \`sudo chmod +r ${secret[0]}\`.` : null;
}
/** Proč hráč nemůže uložit soubor `name` ve své domovské složce, i když by měl. */
function unwritable(S, name) {
  const node = nodeAt(S, `${HOME}/${name}`);
  const closed = shut(S, `${HOME}/${name}`);
  if (closed) return locked(closed);
  if (node?.t === 'd') return `\`~/${name}\` je složka, výsledek patří do souboru. Přejmenuj ji: ${setAside(S, `${HOME}/${name}`)}.`;
  const [path, there] = node ? [`~/${name}`, node] : ['~', nodeAt(S, HOME)];
  if (may(S, 'deploy', node ? `${HOME}/${name}` : HOME, 2) && (!node || may(S, 'deploy', `${HOME}/${name}`, 4))) return null;
  return there.o === 'deploy' ? `Do \`${path}\` nesmíš psát, chybí ti právo. Vrátí ho \`chmod u+rw ${path}\`.` : `Do \`${path}\` nesmíš psát, patří účtu \`${there.o}\`. Vezmi si ho zpátky: \`sudo chown deploy ${path}\`.`;
}
/** Ostatní: všechny účty kromě roota a těch vyjmenovaných, takže i ty, které se k souboru dostanou přes skupinu. */
const others = (S, ...known) => [...new Set(['nobody', ...users(vps(S).fs).map(({ name }) => name)])].filter((user) => !['root', ...known].includes(user));
const stranger = (S, path, bits, ...known) => others(S, ...known).find((user) => bits.some((bit) => may(S, user, path, bit)));
/** Server po vypnutí a zapnutí, zkouší se na kopii. */
function rebooted(S) {
  const copy = rehearsal(S);
  reboot(copy, vps(copy));
  return copy;
}
/** Rozběhla by se služba, kdyby ji hráč teď znovu pustil? Taky na kopii. */
function revives(S, name) {
  const copy = rehearsal(S);
  systemctl(makeContext(copy, { host: NAME, user: 'root', cwd: '/', emit() {}, muted: true }), ['restart', name]);
  return running(copy, name);
}
/** Zapnutá po startu, a to v cíli, který server opravdu dosáhne. */
const enabled = (S, name) => unitOf(S, name)?.enabled === true && boots(unitOf(S, name));

// ---------------------------------------------------------------- chyby

const ERRORS = [
  [/bash: (\S+): Permission denied/, ([, path]) => (/^\/(?!srv|home\/deploy)/.test(path) ? `\`${path}\` jako deploy nespustíš ani nezměníš. Jestli ho chceš přečíst, patří před cestu \`cat\`.` : `Na \`${path}\` nemáš právo. Program ke spuštění potřebuje \`x\`, soubor k zápisu \`w\`. Co tam je teď, ukáže \`ls -l\`.`)],
  [/cannot (?:create directory|create regular file|touch) ['‘](\/[^/'’]+)\/?['’]: Permission denied/, ([, path]) => `Cesta \`${path}\` začíná rovnou v kořeni \`/\` a tam jako deploy nic nezaložíš. Do domovské složky vede \`~${path}\`.`],
  [/sudo: (\S*\/\S*): command not found/, ([, path]) => `\`${path}\` přes \`sudo\` spustit nejde: buď na téhle cestě není, nebo mu chybí právo \`x\`. Které to je, ukáže \`ls -l\`.`],
  [/sudo: "(\w+)" is a shell built-in/, ([, name]) => `\`${name}\` není program, umí ho jen sám shell, takže přes \`sudo\` ho pustit nejde.`],
  [/cp: -r not specified/, 'Složku `cp` sám od sebe nekopíruje. Přidej `-r`, vezme ji i s obsahem.'],
  [/rm: cannot remove '(.+?)': Is a directory/, ([, path]) => `\`${path}\` je složka. Smaže ji \`rm -r\`, ale i se vším uvnitř, tak se nejdřív podívej dovnitř.`],
  [/cp: cannot overwrite non-directory '(.+?)' with directory/, ([, path]) => `Na místě, kam má složka přijít, leží soubor \`${path}\`. Přejmenuj ho přes \`mv\` a zkopíruj složku znovu.`],
  [/Directory not empty/, '`rmdir` maže jen prázdné složky. S obsahem to umí `rm -r`.'],
  [/mkdir: .*File exists/, 'Tohle jméno už je obsazené a nic se nestalo. Jestli je to složka, máš hotovo a s `-p` by si `mkdir` ani nestěžoval. Soubor nejdřív přejmenuj.'],
  [/mkdir: .*No such file or directory/, 'Chybí i složka nad ní. Celou cestu naráz založí `mkdir -p`.'],
  [/invalid mode/, 'Tomuhle zápisu práv `chmod` nerozumí. Číslo má tři číslice od 0 do 7, slovní zápis vypadá jako `u+x` nebo `o-r`.'],
  [/invalid (user|group): ‘(.+?)’/, ([, kind, name]) => `${kind === 'user' ? 'Účet' : 'Účet nebo skupinu'} z \`${name}\` server nezná. Podívej se do ${kind === 'user' ? '/etc/passwd' : '/etc/group'}, jestli to není překlep.`],
  [/kill: \((\d+)\)(?: -|:) No such process/, ([, pid]) => `Proces ${pid} už neběží, nebo je v čísle překlep. Aktuální čísla ukáže \`ps aux\`.`],
  [/arguments must be process or job IDs/, '`kill` chce číslo procesu, ne jméno. Číslo najde `pgrep -a jméno`.'],
  [/changing (?:ownership|group) of/, 'Vlastníka mění jen správce, i když je soubor tvůj. Skupinu smíš změnit sám, ale jen na takovou, ve které jsi. Dej před příkaz `sudo`.'],
  [/simulátor: řádku „(.+?)“ v \S+ nerozumí/, ([, row]) => `Řádek \`${row}\` simulátor přeskočil, zbytek souboru platí. V lekci ho nepotřebuješ.`],
  [/jestli to myslíš vážně/, 'Do toho souboru nesmíš psát, tak by se tě `rm` i `mv` nejdřív zeptaly. Když to opravdu chceš, přidej `-f`.'],
  [/Operation not permitted/, 'Tohle patří někomu jinému, takže s tím hýbat nesmíš. Správce může, od toho je `sudo`. Nejdřív si ale rozmysli, jestli to opravdu chceš.'],
  [/cannot lock \/etc\/(passwd|group)/, 'Účty a skupiny smí měnit jen správce. Dej před příkaz `sudo`.'],
  [/(user|group) '(.+?)' already exists/, ([, kind, name]) => `${kind === 'user' ? 'Účet' : 'Skupina'} \`${name}\` už existuje. Znovu ${kind === 'user' ? 'ho' : 'ji'} zakládat nemusíš.`],
  [/usermod: user '(.+?)' does not exist/, ([, name]) => `Účet \`${name}\` tu není. Jestli je to skupina, máš to přehozené: za \`-aG\` patří nejdřív skupina, potom účet. Jinak je to překlep, nebo účet teprve založ.`],
  [/useradd: group (\S+) exists/, ([, name]) => `Skupina \`${name}\` už existuje a účet by si chtěl založit stejnojmennou. Jestli do ní chceš někoho přidat, je to \`sudo usermod -aG ${name} jméno\`. Jestli opravdu chceš takový účet, přidej \`-g ${name}\`.`],
  [/(group|user) '(.+?)' does not exist|no such user/, ([, kind, name]) => `${name ? `${kind === 'user' ? 'Účet' : 'Skupinu'} \`${name}\`` : 'Takový účet'} server nezná. Je to překlep, nebo ${kind === 'group' ? 'ji' : 'ho'} musíš nejdřív založit.`],
  [/Interactive authentication required/, 'Služby smí ovládat jen správce. Dej před `systemctl` ještě `sudo`. Na `status` ho nepotřebuješ. Skutečný server by se místo téhle hlášky zeptal na heslo.'],
  [/not meant to be enabled/, 'Po startu serveru jde zapnout jen služba, která říká kdy. Chybí jí sekce `[Install]` s řádkem `WantedBy=multi-user.target`.'],
  [/has a bad unit file setting/, 'V souboru služby je chyba, takže ji systemd ani nezkusil spustit. Nejčastěji chybí `ExecStart=`, nebo cesta v něm nezačíná lomítkem. Důvod je v `systemctl status`.'],
  [/changed on disk/, 'Soubor služby je jiný než ten, který má systemd v paměti. Načte ho `sudo systemctl daemon-reload`.'],
  [/(?:Unit (?:file )?|No files found for )(\S+?)(?: (?:not found|not loaded|could not be found|does not exist)|\.\n|\.$)/, ([, name]) => `Službu \`${name}\` systemd nezná. Soubor vlastní služby patří do \`${UNITS}\` a musí se jmenovat přesně takhle.`],
  [/port (\d+): Address already in use/, ([, port]) => `Port ${port} už drží jiný proces. Dokud neskončí, další se na něj nedostane. Který to je, ukáže \`sudo ss -tlnp\`.`],
  [/status=217\/USER/, 'Účet z řádku `User=` na serveru není. Založ ho, nebo oprav jméno.'],
  [/status=203\/EXEC/, 'Program z `ExecStart=` nejde spustit: není na té cestě, účet služby ho spustit nesmí, nebo skriptu chybí první řádek `#!/bin/bash`.'],
  [/status=200\/CHDIR/, 'Složka z `WorkingDirectory=` neexistuje, nebo do ní účet služby nesmí.'],
];

// ---------------------------------------------------------------- 1. kde jsem

const DRAGON = `${MAPS}/archiv/2026`;
const CRASH = '/var/log/krypta';
const [DRAK, PAD] = [{ name: 'drak.map', folder: MAPS }, { name: 'pad.log', folder: '/var/log' }];
/** Stojí okno ve složce, kde ten soubor opravdu leží? */
const beside = (S, window, { name, folder }) => named(S, name, folder).some((path) => vfs.parent(path) === standsIn(S, window));
const l1 = {
  id: 'kde-jsem', title: 'Kde jsem a co tu je', about: 'Kdo jsi, v jaké složce stojíš, co v ní je a jak se dostat jinam.',
  setup: `Kuba se staral o server hry Krypta Online, odešel a zbyl po něm jeden soubor s poznámkami. Server ${NAME} je teď tvůj. Obě okna terminálu jsou na něm přihlášená. Kdyby ses odhlásil, vrátí tě \`ssh ${NAME}\`.`,
  world: (seed) => world(seed),
  steps: [
    {
      id: 'kdo', title: 'Zjisti, kdo jsi a na jakém stroji', on: NAME,
      why: 'V terminálu nic neblikne na obrazovce, když jsi na špatném stroji. Než cokoli uděláš, ověř si, kdo jsi a kde.',
      command: 'whoami\nhostname', parts: [['whoami', 'jméno účtu, pod kterým pracuješ'], ['hostname', 'jméno stroje']],
      check: (S) => saw(S, 'whoami', 'deploy') && saw(S, 'hostname', NAME), shows: [NAME], done: 'víš, že jsi deploy na vps-01',
      result: `Jsi účet deploy na stroji ${NAME}. Totéž máš celou dobu před očima: \`deploy@${NAME}:~$\` je účet, stroj a složka.`,
      link: ['whoami(1)', ubuntu('whoami', 1, 'description')],
    },
    {
      id: 'pwd', title: 'Zjisti, ve které složce stojíš', on: NAME,
      why: 'Terminál vždycky stojí v nějaké složce a příkazy bez cesty pracují v ní. Po přihlášení je to tvoje domovská složka.',
      command: 'pwd', from: HOME, parts: [['pwd', 'print working directory: vypíše složku, ve které stojíš']],
      check: (S) => saw(S, 'pwd', /^\/home\/deploy$/m), shows: [/^\/home\/deploy$/m], done: 'znáš svou domovskou složku',
      result: 'Tohle je úplná cesta: začíná lomítkem a popisuje místo od úplného začátku. Domovská složka se zkráceně píše `~`, proto ji vidíš i před dolarem.',
      link: ['pwd(1)', ubuntu('pwd', 1, 'description')],
    },
    {
      id: 'ls', title: 'Rozhlédni se', on: NAME,
      why: 'Okno se soubory tu není. Co ve složce leží, si musíš nechat vypsat.',
      command: 'ls', from: HOME, parts: [['ls', 'list: vypíše jména ve složce, bez cesty v té, kde stojíš']],
      needs: [`${HOME}/predani.txt`], check: (S) => listed(S, HOME, 'predani.txt'), shows: ['predani.txt'], done: 'vidíš, co je v domovské složce',
      result: 'Jediný soubor: vzkaz od Kuby. Tedy jediný, který `ls` ukáže sám od sebe.',
      link: ['ls(1)', ubuntu('ls', 1, 'description')],
    },
    {
      id: 'skryte', title: 'Ukaž i skryté soubory', on: NAME,
      why: 'Jména začínající tečkou `ls` schovává. Většinou je v nich nastavení. Volbami za pomlčkou říkáš příkazu, co má udělat jinak.',
      command: 'ls -la', from: HOME, parts: [['-l', 'long: každý soubor na vlastní řádek a s podrobnostmi'], ['-a', 'all: i jména začínající tečkou'], ['-la', 'krátké volby jdou spojit za jednu pomlčku']],
      check: (S) => listed(S, HOME, '.bashrc', /^drwx/m), shows: ['.bashrc', 'total'], done: 'vidíš i skryté soubory',
      result: 'Písmeno `d` na začátku řádku je složka, pomlčka je soubor. `.` je složka, ve které stojíš, a `..` ta nad ní. Zbytek řádku rozebereš v lekci o právech.',
      link: ['ls(1): volba -a', ubuntu('ls', 1, 'a')],
      advice: (S) => (/^\s*ls\b/.test(last(S)) ? 'Potřebuješ obě volby naráz a domovskou složku: `ls -la ~`.' : null),
    },
    {
      id: 'uplna', title: 'Přejdi do složky hry úplnou cestou', on: NAME,
      why: 'Kuba píše, že hra je ve `/srv/krypta`. Úplná cesta funguje odkudkoli, protože začíná v kořeni, tedy u samotného `/`.',
      command: `cd ${APP}\nls`, parts: [['cd', 'change directory: přejde do složky'], [APP, 'od kořene do `srv` a v ní do `krypta`']],
      check: (S) => standsIn(S) === APP && listed(S, APP, 'mapy'), shows: ['config.ini', 'mapy'], done: `stojíš v ${APP}`,
      result: '`cd` většinou nic nevypíše, když se povede. Že jsi jinde, poznáš z cesty před dolarem. Bez výpisu končí v Linuxu většina příkazů, které dopadly dobře.',
      link: ['Bash: cd', bash('Bourne-Shell-Builtins', 'index-cd')],
    },
    {
      id: 'relativni', title: 'Popojdi relativní cestou', on: NAME,
      why: 'Cesta bez lomítka na začátku je relativní: počítá se od složky, ve které stojíš. Je kratší, ale odjinud vede jinam.',
      command: 'cd logs\npwd', from: APP, stands: `${APP}/logs`, parts: [['logs', 'složka logs v té, kde právě stojíš'], ['pwd', 'ověření, kam tě to dovedlo']],
      needs: [`${APP}/logs/`], check: (S) => standsIn(S) === `${APP}/logs` && saw(S, 'pwd', `${APP}/logs`), shows: [`${APP}/logs`], done: `stojíš v ${APP}/logs`,
      result: `\`cd logs\` a \`cd ${APP}/logs\` tě z \`${APP}\` dovedou na stejné místo. Klávesa Tab jména doplňuje, takže je nemusíš psát celá.`,
      link: ['path_resolution(7): kde cesta začíná', ubuntu('path_resolution', 7, 'Step_1:_start_of_the_resolution_process')],
      advice: (S) => (standsIn(S) !== `${APP}/logs` && /No such file/.test(S.term.at(-1)?.s ?? '') ? standsIn(S) === APP ? `Stojíš správně, v \`${APP}\`. Napiš \`cd logs\` bez lomítka na začátku, s ním by se složka hledala hned pod kořenem.` : `Relativní cesta funguje jen z té správné složky. Teď stojíš v \`${standsIn(S)}\`. Začni od \`cd ${APP}\`.` : null),
    },
    {
      id: 'nahoru', title: 'Vrať se o patro výš a vedle', on: NAME,
      why: 'Dvě tečky znamenají složku nad tebou. Jdou použít i uprostřed cesty, takže do sousední složky přejdeš naráz.',
      command: 'cd ../mapy\nls', from: `${APP}/logs`, stands: MAPS, parts: [['..', 'složka o patro výš, tady `/srv/krypta`'], ['../mapy', 'nahoru a hned do `mapy`']],
      check: (S) => standsIn(S) === MAPS && listed(S, MAPS, 'archiv'), shows: ['katakomby.map', 'archiv'], done: `stojíš v ${MAPS}`,
      result: 'Mapy mají příponu, `archiv` ne, nejspíš je to složka. Přípona je v Linuxu jen část jména, jistotu dá až `ls -l`.',
      link: ['path_resolution(7): . a ..', ubuntu('path_resolution', 7, '._and_..')],
    },
    {
      id: 'koren', title: 'Prohlédni si celý server shora', on: NAME,
      why: 'Žádné disky C a D tu nejsou. Všechno visí pod jedním kořenem `/` a na většině serverů mají složky stejný význam.',
      command: 'ls /', parts: [['/', 'kořen, nejvyšší složka']],
      check: (S) => listed(S, '/', 'srv', 'etc'), shows: ['etc', 'srv', 'var'], done: 'vidíš složky v kořeni',
      result: '`/etc` je nastavení systému, `/home` domovské složky lidí, `/srv` data služeb, `/var/log` logy a `/tmp` dočasné věci. Skutečný server jich má o pár víc, třeba `/bin` a `/lib`.',
      link: ['file-hierarchy(7): co kam patří', ubuntu('file-hierarchy', 7, 'general-structure')],
    },
    {
      id: 'domu', title: 'Vrať se domů', on: NAME,
      why: 'Když se ztratíš, domů vede nejkratší cesta: `cd` bez ničeho.',
      command: 'cd\npwd', parts: [['cd', 'bez cesty vede do domovské složky, stejně jako `cd ~`']],
      check: (S) => standsIn(S) === HOME, seen: (S) => now(S, 'pwd', '^/home/deploy$'), shows: [/^\/home\/deploy$/m], done: 'jsi zpátky doma',
      result: 'Ještě se hodí `cd -`, vrátí tě do složky, kde jsi stál naposledy.',
      link: ['Bash: co znamená ~', bash('Tilde-Expansion', 'Tilde-Expansion')],
    },
    {
      id: 'okno', title: 'Postav druhé okno jinam', on: NAME, window: 2,
      why: 'Každé okno terminálu má vlastní složku. Díky tomu můžeš v jednom pracovat a v druhém sledovat logy.',
      command: 'cd /var/log\nls', parts: [['/var/log', 'sem zapisuje systém a spousta programů']],
      check: (S) => standsIn(S, 1) === '/var/log', seen: (S) => listed(S, '/var/log', 'krypta'), shows: ['krypta'], done: 'druhé okno stojí ve /var/log',
      result: 'První okno stojí pořád tam, kde stálo. Přechod v jednom okně druhým nehne.',
      link: ['path_resolution(7): kde cesta začíná', ubuntu('path_resolution', 7, 'Step_1:_start_of_the_resolution_process')],
    },
    {
      id: 'sam', title: 'Teď sám: postav okna k práci',
      needs: [DRAK, PAD],
      why: 'Drak prý padá skrz podlahu a hra předevčírem spadla. Připrav si obě okna: v jednom budeš mít mapu, v druhém záznam o pádu.',
      goals: [
        { text: `První okno stojí ve složce, kde leží \`drak.map\`. Je někde pod \`${MAPS}\`.`, check: (S) => beside(S, 0, DRAK) },
        { text: 'Druhé okno stojí ve složce, kde leží `pad.log`. Je někde pod `/var/log`.', check: (S) => beside(S, 1, PAD) },
      ],
      help: [
        [`cd ${MAPS}/archiv`, 'V prvním okně. V mapách samotných drak není, zbývá archiv.'], ['ls', 'Dvě složky podle roku.'], ['cd 2026', 'Relativně o kousek dál.'], ['ls', 'Tady je drak.map.'],
        ['cd /var/log/krypta', 'V druhém okně.'], ['ls', 'A tady pad.log.'],
      ],
      result: 'Obojí jde najít jen přes `ls` a `cd`. Že se dá hledat i jedním příkazem, uvidíš v další lekci.',
      link: ['file-hierarchy(7): co je ve /var', ubuntu('file-hierarchy', 7, 'persistent-variable-system-data')],
      advice: (S) => (beside(S, 0, PAD) && beside(S, 1, DRAK) ? 'Obě složky máš správně, jen prohozené: mapa patří do prvního okna, záznam o pádu do druhého.'
        : [0, 1].some((window) => standsIn(S, window) === null) ? `${standsIn(S, 0) === null ? 'První' : 'Druhé'} okno je odhlášené a stojí na notebooku. Napiš v něm \`ssh ${NAME}\`.`
          : named(S, 'drak.map', MAPS).some((path) => vfs.parent(path) === DRAGON) ? null : `Mapu jsi cestou přesunul, teď leží v \`${vfs.parent(named(S, 'drak.map', MAPS)[0])}\`.`),
    },
  ],
  summary: ['`pwd` řekne, kde jsi, `ls` co tam je a `cd` tě přesune.', 'Cesta od lomítka je úplná a platí odkudkoli. Bez lomítka se počítá od složky, kde stojíš.', '`~` je domov, `.` tahle složka, `..` ta nad ní.'],
};

// ---------------------------------------------------------------- 2. čtení a hledání

const GHOSTS = { name: 'duchove.ini', folder: '/srv' };
const isGhosts = (S, path) => /^\/.*[^/.]$/.test(path) && named(S, GHOSTS.name, GHOSTS.folder).includes(real(S, path));
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
/** Řádky z logu bez toho, co před ně připíše `grep -n` nebo `grep -H`. */
const plain = (text) => lines(text).map((line) => line.replace(/^(?:\/[^:]*:)?(?:\d+:)?(?=2027-)/, ''));
const FAILURES = rowsOf(YESTERDAY, 'ERROR');
/** Ve výsledném souboru je i něco, co z logu není. To si tam dal hráč, takže se nepřepisuje. */
function foreignRows(S, name) {
  const path = `${HOME}/${name}`;
  if (plain(textOf(S, path)).every((row) => lines(TODAY + YESTERDAY).includes(row))) return null;
  return `V \`${short(path)}\` je i něco jiného než řádky z logu. \`>\` by to přepsalo, tak si to nejdřív ukliď stranou: ${setAside(S, path)}.`;
}
const sameRows = (text, wanted) => { const rows = plain(text); return rows.length === wanted.length && wanted.every((row) => rows.includes(row)); };
const l2 = {
  id: 'cteni', title: 'Čtení a hledání', about: 'Přečíst soubor, vybrat z logu to podstatné a najít věc, o které nevíš, kde je.',
  setup: `Hráči si stěžují, že občas nejde načíst mapa. Odpověď bude v logu a v nastavení hry ve \`${APP}\`. Jen je potřeba ji tam najít.`,
  world: (seed) => world(seed),
  steps: [
    {
      id: 'cat', title: 'Přečti nastavení hry', on: NAME,
      why: 'Krátký soubor si nech vypsat celý. `cat` ho jen ukáže, nic v něm nezmění.',
      command: `cat ${CONFIG}`, parts: [['cat', 'vypíše obsah souboru'], [CONFIG, 'úplná cesta, takže je jedno, kde stojíš']],
      needs: [[CONFIG, settings(8080)]], check: (S) => read(S, CONFIG, 'port = 8080', 'mapa = katakomby'), shows: ['port = 8080'], done: 'znáš nastavení hry',
      result: 'Hra poslouchá na portu 8080. Řádek s `#` je komentář pro lidi, program ho přeskočí.',
      link: ['cat(1)', ubuntu('cat', 1, 'description')],
    },
    {
      id: 'tail', title: 'Podívej se na konec logu', on: NAME,
      why: 'Do logu se připisuje na konec, takže to nejnovější je dole. Celý ho číst nemusíš.',
      command: `tail -n 5 ${LOG}`, parts: [['tail', 'konec souboru, `head` je naopak začátek'], ['-n 5', 'posledních pět řádků, bez volby deset']],
      check: (S) => read(S, LOG, ...lines(TODAY).slice(-2)), shows: ['WARN odezva 310 ms'], done: 'vidíš poslední řádky logu',
      result: 'Každý řádek má čas, závažnost a zprávu. Čas a zprávu najdeš skoro v každém logu, závažnost jen v některém.',
      link: ['tail(1): -n', ubuntu('tail', 1, 'n')],
    },
    {
      id: 'less', title: 'Projdi log od začátku', on: NAME,
      why: 'Na delší soubor je `less`. Ukazuje ho po stránkách: mezerník listuje dál, `/slovo` hledá a `q` ho zavře. Simulátor listovat neumí, takže tu vypíše všechno naráz.',
      command: `less ${LOG}`, parts: [['less', 'prohlížeč textu po stránkách, soubor nezmění']],
      check: (S) => read(S, LOG, lines(TODAY)[0], lines(TODAY)[9], lines(TODAY)[21]), shows: ['poslouchám na 0.0.0.0:8080', 'ERROR'], done: 'prošel jsi celý log',
      result: 'Chyba tam je, ale mezi třiceti řádky se ztrácí. Skutečný log jich mívá statisíce. Kdybys na serveru v `less` uvízl, pomůže `q`.',
      link: ['less(1): ovládání', ubuntu('less', 1, 'commands')],
    },
    {
      id: 'grep', title: 'Vyber z logu jen chyby', on: NAME,
      why: '`grep` propustí jen řádky, ve kterých je hledaný text. Na velikosti písmen záleží.',
      command: `grep ERROR ${LOG}`, parts: [['ERROR', 'co hledáš'], [LOG, 'kde']],
      check: (S) => saw(S, 'grep', ...rowsOf(TODAY, 'ERROR')), shows: ['ERROR nejde načíst mapu hrbitov.map'], done: 'máš z logu jen chyby',
      result: 'Dvakrát totéž: nejde načíst `hrbitov.map`. Kdybys přidal `-i`, chytil bys i hráče s přezdívkou error404, protože `-i` velikost písmen přehlíží.',
      link: ['grep(1): co s čím porovnává', ubuntu('grep', 1, 'Matching_Control')],
    },
    {
      id: 'grep-r', title: 'Najdi, kde všude je port', on: NAME,
      why: 'Víš, co hledáš, ale ne ve kterém souboru. `grep` umí projít celou složku.',
      command: `grep -rn 8080 ${APP}`, parts: [['-r', 'recursive: i všechny složky uvnitř'], ['-n', 'přidá číslo řádku'], [APP, 'složka, kterou má projít']],
      needs: [[CONFIG, settings(8080)]], check: (S) => saw(S, 'grep', /(^|\/)config\.ini:2:port = 8080$/m), shows: ['config.ini:2:port = 8080', 'server.log:1:'], done: 'víš, ve kterém souboru a na kterém řádku port je',
      result: 'Před dvojtečkou je soubor, za ní číslo řádku a pak jeho text. Port se nastavuje v `config.ini` na druhém řádku, v logách je jen zapsaný.',
      link: ['grep(1): -r', ubuntu('grep', 1, 'r')],
    },
    {
      id: 'find', title: 'Najdi soubory podle jména', on: NAME,
      why: '`grep` hledá uvnitř souborů, `find` hledá soubory samotné. Projde složku i všechno pod ní.',
      command: `find ${APP} -name '*.map'`, parts: [[APP, 'odkud hledat'], ['-name', 'podle jména'], ["'*.map'", 'hvězdička je cokoli; apostrofy ji ochrání, aby ji nerozbalil shell dřív, než se dostane k `find`']],
      needs: [`${DRAGON}/drak.map`, `${MAPS}/hrbitov.map`], check: (S) => saw(S, 'find', /(^|\/)drak\.map$/m, /(^|\/)hrbitov\.map$/m), shows: ['drak.map'], done: 'našel jsi všechny mapy',
      result: 'Vypsal úplné cesty, takže je můžeš rovnou zkopírovat do dalšího příkazu. `hrbitov.map` existuje, takže problém bude jinde než v chybějícím souboru.',
      link: ['find(1): podmínky hledání', ubuntu('find', 1, 'Tests')],
    },
    {
      id: 'man', title: 'Zeptej se manuálu', on: NAME,
      why: 'Volby si nikdo nepamatuje všechny. Skoro každý příkaz má vlastní stránku v manuálu, na skutečném serveru anglicky a v `less`, takže ji zavřeš klávesou `q`.',
      command: 'man grep', parts: [['man', 'manuál'], ['grep', 'příkaz, který tě zajímá']],
      check: (S) => saw(S, 'man', 'print lines that match patterns'), shows: ['NAME', 'SYNOPSIS'], done: 'umíš otevřít manuál',
      result: 'NAME říká, k čemu příkaz je, SYNOPSIS jak ho napsat. Co je v hranatých závorkách, můžeš vynechat, tři tečky znamenají klidně víckrát. Tady je jen výtah, celou stránku máš v odkazu.',
      link: ['man(1): jak číst zápis příkazu', ubuntu('man', 1, 'description')],
    },
    {
      id: 'presmeruj', title: 'Ulož si výsledek do souboru', on: NAME,
      why: 'Výpis nemusí skončit na obrazovce. Znak `>` ho pošle do souboru. Pozor, když soubor existuje, bez ptaní ho přepíše.',
      command: `grep WARN ${LOG} > ~/varovani.txt\ncat ~/varovani.txt`, parts: [['>', 'výstup zapíše do souboru, starý obsah zmizí'], ['>>', 'totéž, ale připíše na konec'], ['~/varovani.txt', 'soubor v domovské složce']],
      needs: [[LOG, TODAY]], check: (S) => sameRows(textOf(S, `${HOME}/varovani.txt`), rowsOf(TODAY, 'WARN')), seen: (S) => now(S, 'cat', 'WARN'), shows: ['WARN odezva 240 ms'], done: 'varování jsou uložená v souboru',
      result: 'První příkaz nevypsal nic, protože všechno šlo do souboru. Druhý ukázal, že tam opravdu je.',
      link: ['Bash: přesměrování výstupu', bash('Redirections', 'Redirecting-Output')],
      advice: (S) => (nodeAt(S, `${HOME}/varovani.txt`) ? foreignRows(S, 'varovani.txt') ?? `V \`~/varovani.txt\` nejsou právě ta dvě varování z dnešního logu. Pusť první řádek znovu, \`>\` soubor přepíše.` : null),
    },
    {
      id: 'sam', title: 'Teď sám: podklady pro opravu',
      needs: [[`${LOG}.1`, YESTERDAY], GHOSTS],
      why: `Programátor chce dvě věci: chyby ze včerejška a místo, kde leží nastavení duchů. Včerejší log je vedle dnešního a jmenuje se \`server.log.1\`.`,
      goals: [
        { text: 'V `~/chyby.txt` jsou všechny řádky ERROR ze včerejšího logu a nic jiného.', check: (S) => sameRows(textOf(S, `${HOME}/chyby.txt`), FAILURES) },
        { text: 'V `~/kde.txt` je úplná cesta k souboru `duchove.ini` a nic jiného. Je někde ve `/srv`.', check: (S) => { const rows = lines(textOf(S, `${HOME}/kde.txt`)); return rows.length === 1 && isGhosts(S, rows[0]); } },
      ],
      help: [
        [`grep ERROR ${LOG}.1 > ~/chyby.txt`, 'Vybere chyby a rovnou je uloží.'], ['cat ~/chyby.txt', 'Mají být čtyři.'],
        ['find /srv -name duchove.ini > ~/kde.txt', 'Hledat můžeš od /srv, projde se všechno pod ním.'], ['cat ~/kde.txt', 'Jedna úplná cesta.'],
      ],
      result: 'Čtyři chyby a jedna cesta. Včerejší pád databáze by sis v celém logu hledal o dost dýl.',
      link: ['find(1): -name', ubuntu('find', 1, 'Tests')],
      advice(S, output) {
        const stuck = ['chyby.txt', 'kde.txt'].map((name) => unwritable(S, name)).find(Boolean);
        if (stuck) return stuck;
        const errors = nodeAt(S, `${HOME}/chyby.txt`) && plain(textOf(S, `${HOME}/chyby.txt`));
        if (/simulátor:|Permission denied/.test(output)) return null;
        if (errors && !sameRows(errors.join('\n'), FAILURES)) {
          if (foreignRows(S, 'chyby.txt')) return foreignRows(S, 'chyby.txt');
          if (!errors.length) return '`~/chyby.txt` je prázdný. Buď `grep` nic nenašel, nebo se spletl soubor.';
          if (errors.some((row) => row.startsWith('2027-01-08'))) return 'V `~/chyby.txt` jsou řádky z dneška. Včerejší log je `server.log.1`.';
          if (errors.some((row) => !FAILURES.includes(row))) return 'V `~/chyby.txt` jsou i řádky, které chyba nejsou. Hledej přesně `ERROR` velkými písmeny, bez `-i`, a soubor přepiš přes `>`.';
          return errors.length > FAILURES.length ? 'Chyby jsou v `~/chyby.txt` víckrát, nejspíš kvůli `>>`. Jedno `>` soubor přepíše.' : 'V `~/chyby.txt` část chyb chybí. Včera byly čtyři.';
        }
        const where = nodeAt(S, `${HOME}/kde.txt`) && lines(textOf(S, `${HOME}/kde.txt`)).join('\n');
        if (where?.includes('\n') && where.split('\n').every((row) => isGhosts(S, row))) return '`duchove.ini` je teď na serveru víckrát, takže `find` vypsal víc cest. Do `~/kde.txt` patří jedna: přidej za `find` ještě `| head -n 1`, nebo svoji kopii smaž.';
        if (where !== null && !this.goals[1].check(S)) return where.startsWith('/') && !where.includes('\n') && where.endsWith('/duchove.ini') ? 'Na cestě z `~/kde.txt` žádný `duchove.ini` neleží. Najdi ho znovu.' : where.includes('duchove.ini') ? 'V `~/kde.txt` má být jen jedna úplná cesta, tedy od lomítka. `find` ji vypíše, když i jemu zadáš, odkud hledat, úplnou cestou.' : '`~/kde.txt` cestu k `duchove.ini` neobsahuje. Zkontroluj, co `find` vypíše bez přesměrování.';
        return null;
      },
    },
  ],
  summary: ['`cat` vypíše všechno, `head` a `tail` kraje, `less` listuje a zavře se klávesou `q`.', '`grep` hledá uvnitř souborů, `find` soubory samotné.', '`>` soubor přepíše, `>>` připíše na konec.', 'Když nevíš, zeptej se `man`.'],
};

// ---------------------------------------------------------------- 3. soubory a složky

const TRIAL = `${HOME}/pokus`;
const SPARE = `${HOME}/pokus-zaloha`;
const LOADS = `${HOME}/stahovani`;
const LOADED = { 'drak.map': '######\n#.DD.#\n######\n', 'labyrint.map': '######\n#.#.##\n######\n', 'config.ini': 'port = 7777\n', 'sleva na mece.txt': 'Tento týden meče za polovic.\n' };
const holds = (S, folder, names = Object.keys(LOADED)) => names.every((name) => textOf(S, `${folder}/${name}`) === LOADED[name]);
/** Úplná kopie smí ležet v ~/zaloha i v kterékoli složce pod ní. */
const stored = (S) => Object.keys(vps(S).fs).find((path) => `${path}/`.startsWith(`${HOME}/zaloha/`) && holds(S, path));
const saved = (S) => Boolean(stored(S));
/** Po překlepu v novém jméně krok svůj soubor nenajde, i když nikam nezmizel. */
function misnamed(S) {
  if (nodeAt(S, `${TRIAL}/config.ini`) || nodeAt(S, `${TRIAL}/test.ini`)) return null;
  const path = Object.keys(vps(S).fs).find((one) => one.startsWith(`${HOME}/`) && !one.startsWith(`${SPARE}/`) && !one.includes('_stary') && nodeAt(S, one).t === 'f' && portIn(S, one) === '8081');
  return path ? `Soubor se teď jmenuje \`${short(path)}\`. Dej mu jméno, se kterým krok počítá: \`mv ${short(path)} ~/pokus/test.ini\`.` : null;
}
/** Co ze `stahovani` odešlo dřív, než to bylo v záloze, a kde to leží teď. */
const strayed = (S) => (saved(S) || nodeAt(S, LOADS)?.t !== 'd' ? [] : Object.keys(LOADED).filter((name) => textOf(S, `${LOADS}/${name}`) !== LOADED[name])
  .flatMap((name) => { const path = Object.keys(vps(S).fs).find((one) => one.startsWith(`${HOME}/`) && textOf(S, one) === LOADED[name] && may(S, 'deploy', one, 4)); return path ? [[short(path), name]] : []; })); // i pod jiným jménem
/** Mapy, které zůstaly jen v záloze, třeba po `mv` bez cíle na konci. */
const onlySpare = (S) => (saved(S) ? WANTED.filter((name) => ![LOADS, `${HOME}/mapy`].some((folder) => holds(S, folder, [name]))) : []);
const fromSpare = (S) => `cp ${onlySpare(S).map((name) => short(`${stored(S)}/${name}`)).join(' ')} ~/mapy/`;
const bringBack = (S) => (strayed(S).every(([path, name]) => vfs.base(path) === name) ? `cp ${strayed(S).map(([path]) => path).join(' ')} ~/stahovani/` : strayed(S).map(([path, name]) => `cp ${path} ~/stahovani/${name}`).join(' && '));
const WANTED = ['drak.map', 'labyrint.map'];
/** Co má hráč v ~/mapy vlastního pod jménem mapy ze stahovani. Přesun by to přepsal. */
const foreignMaps = (S) => WANTED.map((name) => `${HOME}/mapy/${name}`).filter((path) => nodeAt(S, path) && textOf(S, path) !== LOADED[vfs.base(path)]);
const portIn = (S, path) => /^\s*port\s*=\s*(\d+)\s*$/m.exec(textOf(S, path))?.[1];
const l3 = {
  id: 'soubory', title: 'Vytvořit, přesunout, smazat', about: 'Založit složku, udělat kopii, upravit ji, přejmenovat a smazat. A proč tu není koš.',
  setup: 'Chceš si zkusit jiné nastavení hry, ale ne na ostrém souboru. Uděláš si kopii doma a budeš pracovat na ní.',
  world: (seed) => world(seed, { files: Object.fromEntries(Object.entries(LOADED).map(([name, text]) => [`${LOADS}/${name}`, [text, 0o664, time(6, 15, 20)]])) }),
  steps: [
    {
      id: 'mkdir', title: 'Založ si složku na pokusy', on: NAME,
      why: 'Pokusy drž zvlášť, ať se nepletou s ostrými soubory. S volbou `-p` založíš i víc složek pod sebou naráz.',
      command: 'mkdir -p ~/pokus/2027\nls ~/pokus', parts: [['mkdir', 'make directory: založí složku'], ['-p', 'založí i chybějící složky po cestě a nevadí jí, když už existují']],
      check: (S) => nodeAt(S, `${TRIAL}/2027`)?.t === 'd', seen: (S) => listed(S, TRIAL, '2027'), shows: ['2027'], done: 'máš složku ~/pokus a v ní 2027',
      result: 'Bez `-p` by `mkdir` skončil chybou, protože `pokus` ještě neexistoval.',
      link: ['mkdir(1): -p', ubuntu('mkdir', 1, 'p')],
    },
    {
      id: 'cp', title: 'Zkopíruj nastavení hry', on: NAME,
      why: '`cp` nechá původní soubor být a vedle vytvoří druhý. První je vždycky odkud, poslední kam.',
      command: `cp ${CONFIG} ~/pokus/\nls ~/pokus`, parts: [['cp', 'copy: kopíruje'], [CONFIG, 'odkud'], ['~/pokus/', 'kam; je to složka, takže jméno souboru zůstane']],
      needs: [CONFIG], check: (S) => portIn(S, `${TRIAL}/config.ini`) !== undefined, seen: (S) => listed(S, TRIAL, 'config.ini'), shows: ['config.ini'], done: 'v ~/pokus je kopie nastavení',
      result: 'Kopie žije vlastním životem. Co v ní změníš, na hru nesáhne.',
      link: ['cp(1)', coreutils('cp-invocation', 'cp-invocation')],
    },
    {
      id: 'nano', title: 'Uprav kopii v editoru', on: NAME,
      why: '`nano` je jednoduchý editor přímo v terminálu. Zkratky má napsané dole, `^` znamená Ctrl: Ctrl+O uloží, Ctrl+X zavře. Skutečné `nano` se při ukládání ještě zeptá na jméno souboru, to potvrdíš Enterem.',
      command: 'nano ~/pokus/config.ini', parts: [['nano', 'otevře soubor k úpravám, neexistující založí']],
      then: ['Změň port na 8081, soubor ulož a zavři. Celý má vypadat takhle:'], file: ['~/pokus/config.ini', settings(8081)],
      check: (S) => !S.mode && portIn(S, `${TRIAL}/config.ini`) === '8081', done: 'kopie má port 8081',
      result: 'Změna je v souboru, protože jsi ji uložil. `cat ~/pokus/config.ini` to potvrdí. Hra čte svůj vlastní soubor, takže o kopii neví.',
      link: ['nano(1): úpravy', ubuntu('nano', 1, 'editing')],
      advice: (S) => (nodeAt(S, TRIAL)?.t === 'f' ? `\`~/pokus\` je soubor, ne složka. Přejmenuj ho: ${setAside(S, TRIAL)}, potom \`mkdir ~/pokus\` a \`cp ${CONFIG} ~/pokus/\`.` : !nodeAt(S, `${TRIAL}/config.ini`) ? `Kopie nastavení v \`~/pokus\` není. Uděláš ji znovu: \`mkdir -p ~/pokus\` a \`cp ${CONFIG} ~/pokus/\`.` : unwritable(S, 'pokus/config.ini') ? unwritable(S, 'pokus/config.ini') : portIn(S, CONFIG) === '8081' ? `Přepsal jsi ostré nastavení hry, ne kopii. Vrať v něm port na 8080: \`nano ${CONFIG}\`. Potom uprav kopii v \`~/pokus\`.` : /^\s*nano/.test(last(S)) ? `V \`~/pokus/config.ini\` je port pořád ${portIn(S, `${TRIAL}/config.ini`) ?? 'nečitelný'}. Otevři ho znovu, změň ho na 8081 a nezapomeň uložit.` : null),
    },
    {
      id: 'cp-r', title: 'Zazálohuj celou složku', on: NAME,
      why: 'Než začneš přesouvat a mazat, udělej kopii. Samotné `cp` složku nevezme, pomůže třeba `-r`.',
      command: 'cp -r ~/pokus ~/pokus-zaloha\nls ~/pokus-zaloha', parts: [['-r', 'recursive: i se vším uvnitř'], ['~/pokus-zaloha', 'ještě neexistuje, takže tak se kopie bude jmenovat']],
      check: (S) => [SPARE, TRIAL].every((folder) => portIn(S, `${folder}/config.ini`) === '8081'), seen: (S) => listed(S, SPARE, 'config.ini'), shows: ['config.ini'], done: 'máš zálohu složky',
      result: 'Kdyby `pokus-zaloha` už existovala, kopie by skončila uvnitř ní jako `pokus-zaloha/pokus`. Na to se chytne každý, takže se po kopírování vždycky podívej.',
      link: ['cp(1): -r', coreutils('cp-invocation', 'cp-invocation')],
      advice: (S) => (portIn(S, `${SPARE}/pokus/config.ini`) ? `Záloha už existovala, takže se kopie uložila dovnitř ní. Co v ní bylo předtím, si nech stranou: ${setAside(S, SPARE)}, a zkopíruj složku znovu.` : portIn(S, `${SPARE}/config.ini`) === '8081' && !nodeAt(S, TRIAL) ? 'Složku jsi přejmenoval, takže je pořád jen jedna. Udělej z ní kopii zpátky: `cp -r ~/pokus-zaloha ~/pokus`.' : null),
    },
    {
      id: 'mv', title: 'Přejmenuj soubor', on: NAME,
      why: 'Zvláštní příkaz na přejmenování nepotřebuješ. Je to přesun na jiné jméno, a ten dělá `mv`.',
      command: 'mv ~/pokus/config.ini ~/pokus/test.ini\nls ~/pokus', parts: [['mv', 'move: přesune, nebo přejmenuje'], ['~/pokus/test.ini', 'nové jméno; kdyby to byla složka, soubor by se přesunul do ní']],
      check: (S) => portIn(S, `${TRIAL}/test.ini`) === '8081' && !nodeAt(S, `${TRIAL}/config.ini`), seen: (S) => listed(S, TRIAL, 'test.ini'), shows: ['test.ini'], done: 'soubor se jmenuje test.ini',
      result: 'Na rozdíl od `cp` je soubor pořád jeden. Pozor, když cíl existuje, `mv` ho přepíše. Zeptá se jen u souboru, do kterého nesmíš psát.',
      link: ['mv(1)', ubuntu('mv', 1, 'description')],
      advice: (S) => (nodeAt(S, `${TRIAL}/test.ini`) && nodeAt(S, `${TRIAL}/config.ini`) ? (textOf(S, `${TRIAL}/test.ini`) === textOf(S, `${TRIAL}/config.ini`) ? 'Soubory jsou teď dva a stejné, nejspíš jsi kopíroval. Pusť `mv` z kroku, `test.ini` se přepíše.' : `\`~/pokus/test.ini\` už existuje, je v něm něco jiného a \`mv\` by ho přepsal. Ukliď ho stranou: ${setAside(S, `${TRIAL}/test.ini`)}, a potom přejmenuj \`config.ini\`.`) : misnamed(S)),
    },
    {
      id: 'rm', title: 'Smaž soubor', on: NAME,
      why: 'Koš tu není. `rm` soubor smaže hned a zpátky ho nedostaneš. Proto se nejdřív podívej, co mažeš, a pak teprve maž.',
      command: 'rm ~/pokus/test.ini\nls ~/pokus', parts: [['rm', 'remove: smaže natrvalo'], ['~/pokus/test.ini', 'přesně jeden soubor']],
      check: (S) => nodeAt(S, TRIAL) && !nodeAt(S, `${TRIAL}/test.ini`), seen: (S) => now(S, 'ls', '', TRIAL), shows: ['2027'], done: 'test.ini je pryč',
      result: 'Žádné „opravdu smazat?“, to přijde jen u souboru, do kterého nesmíš psát. Nejhorší kombinace je `rm` a hvězdička na špatném místě, takže vzor si vždycky nejdřív zkus přes `ls`.',
      link: ['rm(1)', ubuntu('rm', 1, 'description')],
      advice: (S, output) => (/pokus\/?': Is a directory/.test(output) ? 'Tohle je složka a ta má zůstat. Smaž jen soubor v ní: `rm ~/pokus/test.ini`.' : null),
    },
    {
      id: 'obnova', title: 'Vrať ho ze zálohy', on: NAME,
      why: 'Koš nahrazuje jen kopie, kterou sis udělal předem. Naštěstí ji máš.',
      command: 'cp ~/pokus-zaloha/config.ini ~/pokus/\ncat ~/pokus/config.ini', parts: [['~/pokus-zaloha/config.ini', 'odkud: záloha'], ['~/pokus/', 'kam: zpátky']],
      check: (S) => portIn(S, `${TRIAL}/config.ini`) === '8081', seen: (S) => now(S, 'cat', '^\\s*port\\s*=\\s*8081'), shows: ['port = 8081'], done: 'soubor je zpátky i s tvou úpravou',
      result: 'Vrátil se ve stavu, v jakém byl při zálohování. Proto se zálohuje těsně před zásahem, ne loni.',
      link: ['cp(1)', coreutils('cp-invocation', 'cp-invocation')],
      advice: (S) => (!nodeAt(S, `${SPARE}/config.ini`) ? 'Záloha chybí, takže není odkud soubor vrátit. Přesně takhle vypadá mazání bez kopie. Lekci vrátí tlačítko „Od začátku“.' : null),
    },
    {
      id: 'rm-r', title: 'Smaž celou složku', on: NAME,
      why: 'Zálohu už nepotřebuješ. Na složku samotné `rm` nestačí a `rmdir` bere jen prázdné. `rm -r` smaže složku i se vším uvnitř.',
      command: 'ls ~/pokus-zaloha\nrm -r ~/pokus-zaloha', parts: [['ls', 'nejdřív se podívej, co smažeš'], ['-r', 'i s obsahem']],
      needs: Object.entries(LOADED).map(([name, text]) => [`${LOADS}/${name}`, text]), check: (S) => !nodeAt(S, SPARE) && nodeAt(S, TRIAL), done: 'záloha je pryč',
      result: 'Na internetu uvidíš `rm -rf`. S `-f` se `rm` na nic nezeptá a chybějící soubor přejde mlčky. Kam nemáš právo, tam ani tak nic nesmaže, jenže pod `sudo` máš právo všude. Nepiš ho ze zvyku a cestu si před Enterem přečti dvakrát.',
      link: ['rm(1): -r', ubuntu('rm', 1, 'r')],
      advice: (S) => (!nodeAt(S, TRIAL) && !nodeAt(S, SPARE) ? 'Pryč je `~/pokus` i záloha, takže není odkud brát. Lekci vrátí tlačítko „Od začátku“.' : !nodeAt(S, TRIAL) ? 'Smazal jsi `~/pokus`, ne zálohu. Dokud ji máš, zkopíruj ji zpátky: `cp -r ~/pokus-zaloha ~/pokus`.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: ukliď po Kubovi',
      why: 'V domovské složce je `stahovani` a v ní nepořádek. Nejdřív záloha, potom třídění, nakonec mazání. V tomhle pořadí, koš tu není.',
      goals: [
        { text: 'V `~/zaloha` je kopie všeho, co bylo ve `stahovani`.', check: saved },
        { text: 'Obě mapy ze `stahovani` jsou ve složce `~/mapy`.', check: (S) => holds(S, `${HOME}/mapy`, WANTED) },
        { text: 'Složka `~/stahovani` už neexistuje.', check: (S) => nodeAt(S, LOADS)?.t !== 'd' },
      ],
      help: [
        ['ls -l ~/stahovani', 'Podívej se, co tam je.'], ['cp -r ~/stahovani ~/zaloha', 'Záloha jako první.'], ['mkdir ~/mapy', 'Kam mapy přijdou.'],
        ['mv ~/stahovani/drak.map ~/stahovani/labyrint.map ~/mapy/', 'Poslední je kam, všechno před tím odkud.'], ['ls ~/zaloha ~/mapy', 'Kontrola, než začneš mazat.'], ['rm -r ~/stahovani', 'Zbytek už máš v záloze.'],
      ],
      folder: `${HOME}/mapy`,
      rows(S) {
        const closed = Object.keys(LOADED).map((name) => `${LOADS}/${name}`).filter((path) => nodeAt(S, path)?.t === 'f' && !may(S, 'deploy', path, 4));
        return [...closed.map((path) => [`sudo chmod a+r ${short(path)}`, 'Co nesmíš číst, to by cp vynechalo.']), ...(strayed(S).length ? [[bringBack(S), 'Do zálohy patří i to, co už jsi přesunul.']] : []), ...(nodeAt(S, `${HOME}/zaloha`)?.t === 'f' ? [[moveAway(S, `${HOME}/zaloha`), 'Na jménu zálohy leží soubor, má to být složka.']] : []),
          ...this.help.flatMap((row) => (row[0].startsWith('mv ') && onlySpare(S).length ? [[fromSpare(S), 'Ve stahovani už nejsou, v záloze zůstaly.'], ...WANTED.filter((name) => holds(S, LOADS, [name])).map((name) => [`mv ~/stahovani/${name} ~/mapy/`, 'A co zbylo, to přesuň.'])] : [row]))];
      },
      result: 'Záloha, přesun, kontrola a až potom mazání. Tohle pořadí ti jednou zachrání večer.',
      link: ['rm(1)', ubuntu('rm', 1, 'description')],
      advice(S) {
        const back = () => wayBack(S, (one) => !holds(one, LOADS));
        const there = nodeAt(S, LOADS)?.t === 'd';
        const left = Object.keys(LOADED).find((name) => textOf(S, `${LOADS}/${name}`) !== LOADED[name]);
        const closed = [LOADS, `${HOME}/zaloha`, `${HOME}/mapy`].find((path) => nodeAt(S, path)?.t === 'd' && [1, 2, 4].some((bit) => !may(S, 'deploy', path, bit)));
        if (closed) return `Ke složce \`${closed}\` ti chybí práva, takže s jejím obsahem nic neuděláš. Vrátí je ${regain(S, closed)}.`;
        const spare = stored(S);
        const from = there ? LOADS : spare;
        const secret = Object.keys(LOADED).find((name) => nodeAt(S, `${from}/${name}`) && !may(S, 'deploy', `${from}/${name}`, 4));
        if (secret) return `Soubor \`${secret}\` v \`${from}\` nesmíš číst, takže ho \`cp\` nezkopíruje. Vrátí to \`sudo chmod a+r ${quoted(from)}/*\`.`;
        if (!there && !saved(S)) return `Složka \`stahovani\` je pryč a v \`~/zaloha\` není všechno, co v ní bylo. ${back()}`;
        if (nodeAt(S, `${HOME}/mapy`)?.t === 'f') {
          const map = Object.keys(LOADED).find((name) => LOADED[name] === textOf(S, `${HOME}/mapy`) && !nodeAt(S, `${LOADS}/${name}`));
          return `\`~/mapy\` je soubor, ne složka: cíl neexistoval, takže se mapa uložila pod tímhle jménem. ${map && there ? `Vrať ji: \`mv ~/mapy ${short(`${LOADS}/${map}`)}\`` : `Ukliď ho stranou: ${setAside(S, `${HOME}/mapy`)}`}, a složku nejdřív založ přes \`mkdir ~/mapy\`.`;
        }
        const [foreign] = foreignMaps(S);
        if (foreign) return `\`${short(foreign)}\` není ta mapa, která byla ve \`stahovani\`. Ukliď ji stranou: ${setAside(S, foreign)}.`;
        if (onlySpare(S).length) return `Mapy v \`~/mapy\` nejsou, ale v záloze zůstaly. Zkopíruj je odtud: \`mkdir -p ~/mapy\` a \`${fromSpare(S)}\`.`;
        if (nodeAt(S, `${HOME}/zaloha`)?.t === 'f') return `Do \`~/zaloha\` nic neuložíš: je to soubor, ne složka. Přejmenuj ho: ${setAside(S, `${HOME}/zaloha`)}.`;
        if (strayed(S).length) return `Záloha má přijít před přesunem a ve \`stahovani\` už není všechno. Vrať tam kopie: \`${bringBack(S)}\`. Potom teprve zálohuj.`;
        if (left && !saved(S)) return `V \`stahovani\` už není \`${left}\` tak, jak byl, a v \`~/zaloha\` chybí taky. Zálohuje se před přesunem. Jestli ho máš jinde, vrať ho zpátky. ${back()}`;
        return null;
      },
    },
  ],
  summary: ['`mkdir -p` zakládá, `cp -r` kopíruje i složky, `mv` přesouvá i přejmenovává.', '`cp` a `mv` přepíšou existující cíl, u tvých souborů bez ptaní.', '`rm` maže natrvalo. Jediný koš je záloha, kterou uděláš předem.'],
};

// ---------------------------------------------------------------- 4. práva

const SCRIPT = `${HOME}/uklid.sh`;
const SWEEP = '#!/bin/bash\n# Smaže dočasné soubory hry.\nrm -f /srv/krypta/logs/*.tmp\necho "uklizeno"\n';
const PRICES = `${APP}/cenik.txt`;
const SECRET = `${APP}/tajne`;
const CUP = '/srv/turnaj';
const DRAW = `${CUP}/losovani.sh`;
const TABLE = `${CUP}/tabulka.txt`;
const JURY = `${CUP}/rozhodci`;
const STAT = "stat -c '%a %A %U %G %n'";
const l4 = {
  id: 'prava', title: 'Práva', about: 'Kdo smí soubor číst, měnit a spustit, jak to změnit a proč 777 není oprava.',
  setup: 'Kuba nechal v domovské složce skript na úklid, který nejde spustit, a nastavení hry si může přečíst kdokoli. Obojí je věc práv.',
  world: (seed) => world(seed, {
    files: { [SCRIPT]: [SWEEP, 0o644, time(4, 9)] },
    more(S) {
      put(S, DRAW, ['#!/bin/bash\necho "Dnes hraje mira proti bubákovi."\n', 0o644]);
      put(S, TABLE, ['mira 3\nbubak 2\n', 0o600]);
      put(S, `${JURY}/hlasy.txt`, ['mira: 2 hlasy\n', 0o644]);
      vps(S).fs[CUP].m = 0o700;
    },
  }),
  steps: [
    {
      id: 'ls-l', title: 'Přečti práva', on: NAME,
      why: 'Každý soubor má vlastníka, skupinu a tři trojice práv: pro vlastníka, pro skupinu a pro všechny ostatní.',
      command: `ls -l ${APP}`, parts: [['-l', 'podrobný výpis'], [APP, 'složka hry']],
      check: (S) => listed(S, APP, /^-rw-r--r--.*config\.ini$/m), shows: ['-rw-r--r--', 'drwxr-xr-x'], done: 'vidíš práva souborů hry',
      result: '`-rw-r--r--` čti takhle: první znak je druh, `rw-` smí vlastník, `r--` skupina a `r--` ostatní. `r` je číst, `w` měnit, `x` spustit. Dál na řádku je vlastník `deploy` a skupina `deploy`.',
      link: ['Práva souboru v coreutils', coreutils('Mode-Structure', 'Structure-of-File-Mode-Bits')],
    },
    {
      id: 'stat', title: 'Přečti práva jako číslo', on: NAME,
      why: 'Stejná práva se píšou i číslem. `r` je 4, `w` je 2 a `x` je 1. Každá trojice se sečte na jednu číslici.',
      command: `${STAT} ${CONFIG}`, parts: [['stat', 'podrobnosti o souboru'], ['-c', 'vypiš jen tohle'], ['%a %A', 'práva číslem a písmeny'], ['%U %G %n', 'vlastník, skupina, jméno']],
      check: (S) => saw(S, 'stat', /\b644\b.*config\.ini/), shows: ['644 -rw-r--r--'], done: 'umíš práva přečíst číslem',
      result: '644 je `rw-` (4+2), `r--` (4) a `r--` (4). Běžný soubor má 644, složka a program 755. Na tvém účtu vzniká nový soubor jako 664, protože Ubuntu dá zápis i tvojí vlastní skupině.',
      link: ['Práva číslem', coreutils('Numeric-Modes', 'Numeric-Modes')],
    },
    {
      id: 'spust', stderr: true, title: 'Zkus spustit skript', on: NAME,
      why: 'Skript je obyčejný text s příkazy. Aby šel spustit rovnou jménem, musí mít právo `x`. Tečka a lomítko říkají: vezmi ho z téhle složky.',
      command: 'cd ~\n./uklid.sh', parts: [['./', 'tahle složka; bez ní by bash hledal jen mezi nainstalovanými programy']],
      check: (S) => modeOf(S, SCRIPT) & 0o100 || (/uklid\.sh/.test(last(S)) && S.shell.at(-1).last === 126), shows: ['./uklid.sh: Permission denied'], done: 'víš, že skript nejde spustit',
      result: '`Permission denied` neznamená, že je skript rozbitý. Jen mu chybí `x`.',
      link: ['Bash: návratový kód 126', bash('Exit-Status', 'Exit-Status')],
    },
    {
      id: 'x', title: 'Přidej právo ke spuštění', on: NAME, spends: [`${APP}/logs/nahled.tmp`],
      why: 'Přidej jen to, co chybí, a jen tomu, kdo to potřebuje. Tady vlastníkovi právo spustit.',
      command: 'chmod u+x uklid.sh\n./uklid.sh', from: HOME, parts: [['chmod', 'změní práva'], ['u', 'user: vlastník; `g` je skupina, `o` ostatní, `a` všichni'], ['+x', 'přidej spuštění; `-x` by ho vzalo']],
      needs: [[SCRIPT, SWEEP]], check: (S) => modeOf(S, SCRIPT) & 0o100 && !nodeAt(S, `${APP}/logs/nahled.tmp`), shows: ['uklizeno'], done: 'skript běží',
      result: 'Skript proběhl a smazal dočasné soubory. Než příště spustíš cizí skript, nejdřív si ho přečti přes `cat`.',
      link: ['Práva písmeny', coreutils('Symbolic-Modes', 'Symbolic-Modes')],
      advice: (S) => (modeOf(S, SCRIPT) & 0o100 && !(modeOf(S, SCRIPT) & 0o400) ? 'Skript má `x`, ale přišel o `r`. Bash ho musí i přečíst: `chmod u+r ~/uklid.sh`.' : modeOf(S, SCRIPT) & 0o100 ? 'Právo už skript má, teď ho ještě spusť: `~/uklid.sh`.' : null),
    },
    {
      id: '640', title: 'Zavři nastavení před ostatními', on: NAME,
      why: 'V nastavení bývají hesla, takže do něj cizí účty nemají co koukat. Číslem nastavíš všechny tři trojice naráz.',
      command: `chmod 640 ${CONFIG}\n${STAT} ${CONFIG}`, parts: [['6', 'vlastník čte a mění'], ['4', 'skupina jen čte'], ['0', 'ostatní nic']],
      check: (S) => modeOf(S, CONFIG) === 0o640, seen: (S) => now(S, 'stat', '640'), shows: ['640 -rw-r-----'], done: 'config.ini má práva 640',
      result: 'Písmena mění jen to, co napíšeš, číslo přepíše všechno. Proto si před číslem rozmysli každou číslici.',
      link: ['chmod(1)', ubuntu('chmod', 1, 'description')],
    },
    {
      id: 'nobody', stderr: true, title: 'Ověř to cizíma očima', on: NAME,
      why: 'Ty jsi vlastník, takže na sobě změnu nepoznáš. Server má účet `nobody`, který nikomu a ničemu nepatří. Pusť příkaz pod ním.',
      command: `sudo -u nobody cat ${CONFIG}`, parts: [['sudo -u nobody', 'následující příkaz pusť jako nobody'], ['cat', 'zkus si soubor přečíst']],
      needs: [CONFIG], check: (S) => modeOf(S, CONFIG) === 0o640 && shutOut(S, CONFIG), shows: ['Permission denied'], done: 'cizí účet se do nastavení nedostane',
      result: 'Tohle odmítnutí je správně. `nobody` není vlastník ani ve skupině `deploy`, takže pro něj platí poslední nula.',
      link: ['sudo(8): -u', ubuntu('sudo', 8, 'u')],
      advice: (S, output) => (/config\.ini: (?:Permission|No such)/.test(output) && modeOf(S, CONFIG) === 0o640 ? `Tohle nebylo nastavení hry, příkaz hledal jinde. Napiš celou cestu: \`sudo -u nobody cat ${CONFIG}\`.` : modeOf(S, CONFIG) !== 0o640 ? `\`config.ini\` už nemá práva 640, takže zkouška nic neukáže. Vrať je: \`chmod 640 ${CONFIG}\`.` : null),
    },
    {
      id: 'slozka', stderr: true, title: 'Zavři celou složku', on: NAME,
      why: 'U složky znamenají práva něco jiného. `r` dovolí vypsat jména, `w` přidávat a mazat soubory a `x` do ní vůbec vstoupit.',
      command: `mkdir -p ${SECRET}\nchmod 700 ${SECRET}\nsudo -u nobody ls ${SECRET}`, parts: [['700', 'vlastník všechno, ostatní nic'], ['sudo -u nobody ls', 'zkouška cizíma očima']],
      check: (S) => modeOf(S, SECRET) === 0o700 && shutOut(S, SECRET), shows: ['cannot open directory'], done: 'do složky tajne nikdo cizí nesmí',
      result: 'Bez `x` na složce se nikdo kromě roota nedostane ani k souboru uvnitř, i kdyby ten sám měl 777. A naopak: jestli soubor smíš smazat, rozhoduje `w` na složce, ne na souboru. V `/tmp` navíc každý maže jen svoje.',
      link: ['path_resolution(7): práva cestou', ubuntu('path_resolution', 7, 'Permissions')],
      advice: (S) => barred(S, 'nobody', SECRET),
    },
    {
      id: '777', title: 'Podívej se, co udělá 777', on: NAME, spends: [PRICES],
      why: 'Na internetu najdeš radu „dej tomu 777 a pojede to“. Vyzkoušej si na ceníku ve hře, co to znamená.',
      command: `chmod 777 ${PRICES}\necho 'meč = 0' | sudo -u nobody tee ${PRICES}\ncat ${PRICES}`, parts: [['777', 'všichni smí všechno'], ['|', 'pošle výstup prvního příkazu do druhého'], ['tee', 'zapíše do souboru, co dostane']],
      check: (S) => textOf(S, PRICES).trim() === 'meč = 0' && saw(S, 'as:nobody', 'meč = 0'), shows: ['meč = 0'], done: 'cizí účet přepsal ceník',
      result: 'Účet, který k ničemu nemá mít přístup, právě rozdává meče zadarmo. Stejně by to udělal kdokoli, kdo se dostane do jakéhokoli programu na serveru.',
      link: ['Práva číslem', coreutils('Numeric-Modes', 'Numeric-Modes')],
    },
    {
      id: '644', title: 'Vrať práva na rozumnou hodnotu', on: NAME,
      why: 'Ceník si číst smí kdokoli, měnit ho máš jen ty. Spouštět ho nepotřebuje nikdo.',
      command: `chmod 644 ${PRICES}\nls -l ${PRICES}`, parts: [['644', 'vlastník čte a mění, ostatní jen čtou']],
      needs: [PRICES], check: (S) => modeOf(S, PRICES) === 0o644, seen: (S) => now(S, 'ls', '^-rw-r--r--'), shows: ['-rw-r--r--'], done: 'ceník má zase 644',
      result: 'Práva jsou zpátky, obsah ne. Ten by zachránila jen záloha. Když něco nefunguje, hledej, které jedno právo a komu chybí.',
      link: ['chmod(1)', ubuntu('chmod', 1, 'description')],
    },
    {
      id: 'sam', title: 'Teď sám: turnajová složka',
      needs: [DRAW, TABLE, `${JURY}/`],
      why: `Ve \`${CUP}\` je turnaj a práva nesedí na nic. Vlastník jsi všude ty. Jestli to ostatním funguje, zkoušej přes \`sudo -u nobody\`.`,
      goals: [
        { text: `\`${DRAW}\` můžeš spustit. Ostatní ho nesmí spustit, změnit ani přečíst.`, check: (S) => nodeAt(S, DRAW)?.t === 'f' && may(S, 'deploy', DRAW, 1) && may(S, 'deploy', DRAW, 4) && !stranger(S, DRAW, [1, 2, 4], 'deploy') },
        { text: `\`${TABLE}\` si přečte kdokoli, změnit ji smíš jen ty.`, check: (S) => nodeAt(S, TABLE)?.t === 'f' && others(S, 'deploy').every((user) => may(S, user, TABLE, 4)) && ![TABLE, CUP].some((path) => stranger(S, path, [2], 'deploy')) && [2, 4].every((bit) => may(S, 'deploy', TABLE, bit)) },
        { text: `Složka \`${JURY}\` je sama pro ostatní zavřená, ty do ní smíš.`, check: (S) => may(S, 'deploy', JURY, 1) && may(S, 'deploy', JURY, 4) && nodeAt(S, JURY)?.t === 'd' && !others(S, 'deploy').some((user) => [1, 2, 4].some((bit) => vfs.can(nodeAt(S, JURY), user, bit, vps(S).fs))) },
      ],
      help: [
        [`ls -la ${CUP}`, 'Kdo má co teď. Všimni si řádku s tečkou: do celé složky smíš jen ty.'], [`chmod 755 ${CUP}`, 'Aby se ostatní dostali k tabulce, musí smět do složky nad ní.'],
        [`chmod 700 ${DRAW}`, 'Spustit, číst i měnit smí jen vlastník.'], [`chmod 644 ${TABLE}`, 'Číst všichni, měnit jen vlastník.'], [`chmod 700 ${JURY}`, 'Složka jen pro tebe.'],
        [`sudo -u nobody cat ${TABLE}`, 'Zkouška cizíma očima: tohle má projít.'], [`sudo -u nobody ls ${JURY}`, 'A tohle ne.'],
      ],
      result: 'Každý soubor má přesně to, co potřebuje. Na tabulku nestačila práva souboru samotného, musela se otevřít i cesta k ní.',
      link: ['path_resolution(7): práva cestou', ubuntu('path_resolution', 7, 'Permissions')],
      advice(S) {
        const foreign = [CUP, DRAW, TABLE, JURY].find((path) => nodeAt(S, path).o !== 'deploy');
        if (foreign) return `\`${foreign}\` teď patří účtu \`${nodeAt(S, foreign).o}\`, a vlastník má svoje práva vždycky. Vezmi si ho zpátky: \`sudo chown deploy ${foreign}\`.`;
        if (vfs.can(nodeAt(S, TABLE), 'nobody', 4, vps(S).fs) && !may(S, 'nobody', TABLE, 4)) return `Tabulka sama čtení ostatním dovoluje, ale nedostanou se k ní: složka \`${CUP}\` je pro ně zavřená. Ke vstupu potřebují \`x\` na ní.`;
        if (may(S, 'deploy', CUP, 1) && !may(S, 'deploy', TABLE, 4)) return `\`${TABLE}\` teď nepřečteš ani ty. Tvoje je první trojice práv a čtení v ní chybí: \`chmod u+r ${TABLE}\`.`;
        if (may(S, 'nobody', CUP, 2)) return `Do \`${CUP}\` teď smí zapisovat kdokoli, takže ti tabulku klidně smaže a dá tam svoji. Ostatním tam \`w\` nech být.`;
        if (!may(S, 'deploy', CUP, 1)) return `Zavřel sis \`${CUP}\` i sám sobě. Vlastník potřebuje \`rwx\`, tedy sedmičku na začátku.`;
        const path = [DRAW, JURY].find((one) => stranger(S, one, [1, 2, 4], 'deploy') && !(modeOf(S, one) & 0o007));
        if (path) return `K \`${path}\` se pořád dostane účet \`${stranger(S, path, [1, 2, 4], 'deploy')}\`, protože je ve skupině \`${groupOf(vps(S).fs, nodeAt(S, path))}\`. Skupina tu nemá mít nic.`;
        return null;
      },
    },
  ],
  summary: ['Tři trojice: vlastník, skupina, ostatní. V každé `r` = 4, `w` = 2, `x` = 1.', 'Písmena (`u+x`) mění jen to, co napíšeš, číslo (`640`) nastaví všechno.', 'U složky je `x` vstup a `w` mazání souborů uvnitř.', '777 není oprava. Najdi to jedno právo, které chybí.'],
};

// ---------------------------------------------------------------- 5. uživatelé a skupiny

const ART = `${APP}/grafika`;
/** Účet bez vlastní domovské složky: buď žádná není, nebo tu byla dřív a patří někomu jinému. */
function homeless(S, name) {
  const { home } = userOf(vps(S).fs, name);
  const path = home.startsWith('/') ? real(S, home, name) : home;
  const node = nodeAt(S, path);
  if (node?.t === 'd' && node.o === name) {
    if ([1, 2, 4].every((bit) => may(S, name, path, bit))) return null;
    const closed = shut(S, path, name, [1]);
    return `Účet \`${name}\` se do své domovské složky nedostane, chybí mu práva na \`${closed ?? path}\`. Vrátí je \`sudo chmod ${closed ? 'a+x' : 'u+rwx'} ${closed ?? path}\`.`;
  }
  if (path !== `/home/${name}`) return `Podle \`${PASSWD}\` má \`${name}\` domov v \`${path || '(nic)'}\`, jenže to není jeho složka. Vrať mu na ten řádek \`/home/${name}\`: \`sudo nano ${PASSWD}\`.`;
  if (node?.t === 'f') return `\`${path}\` je soubor, domov musí být složka. Ukliď ho stranou a založ ji: ${setAside(S, path, 'sudo ')} a \`sudo mkdir ${path}\`.`;
  if (!node) return `Účet \`${name}\` nemá domovskou složku, tu zakládá jen \`-m\`. Doplníš ji ručně: \`sudo mkdir ${path}\` a \`sudo chown ${name}: ${path}\`.`;
  return `Domovská složka \`${path}\` patří účtu \`${node.o}\`. Předej ji: \`sudo chown ${name}: ${path}\`.`;
}
const l5 = {
  id: 'uzivatele', title: 'Uživatelé, skupiny a sudo', about: 'Založit kolegyni účet, dát jí přístup přes skupinu a používat správce, jen když je potřeba.',
  setup: `Jana bude kreslit mapy. Potřebuje na serveru vlastní účet a smět zapisovat do \`${MAPS}\`, ale nic víc.`,
  world: (seed) => world(seed),
  steps: [
    {
      id: 'id', title: 'Zjisti, co jsi zač', on: NAME,
      why: 'Účet má pro systém číslo, `uid`, a patří do skupin. Přes skupiny se rozdávají práva víc lidem naráz.',
      command: 'id', parts: [['id', 'číslo účtu, hlavní skupina a všechny skupiny']],
      check: (S) => saw(S, 'id', 'uid=1000(deploy)', '27(sudo)'), shows: ['uid=1000(deploy)'], done: 'znáš své skupiny',
      result: 'Skupina `sudo` ti dovoluje dělat věci jako správce, `adm` číst systémové logy. Obě ti dal ten, kdo server zakládal.',
      link: ['id(1)', ubuntu('id', 1, 'description')],
    },
    {
      id: 'passwd', title: 'Najdi se v seznamu účtů', on: NAME,
      why: 'Účty jsou obyčejný textový soubor. Jeden řádek je jeden účet a pole v něm odděluje dvojtečka.',
      command: `cat ${PASSWD}`, parts: [[PASSWD, 'seznam účtů; hesla v něm navzdory jménu nejsou']],
      check: (S) => read(S, PASSWD, 'deploy:x:1000:1000::/home/deploy:/bin/bash') || saw(S, 'grep', 'deploy:x:1000'), shows: ['deploy:x:1000'], done: 'víš, kde jsou účty zapsané',
      result: 'Jméno, `x` místo hesla, uid, číslo hlavní skupiny, poznámka, domovská složka a shell. Účty s `/usr/sbin/nologin` patří programům a přihlásit se na ně nejde.',
      link: ['passwd(5): význam polí', ubuntu('passwd', 5, 'description')],
    },
    {
      id: 'sudo', stderr: true, title: 'Půjč si práva správce', on: NAME,
      why: 'Otisky hesel jsou zvlášť v `/etc/shadow` a ty na něj nesmíš. Správce se jmenuje `root` a smí všechno. `sudo` pod ním pustí jeden příkaz.',
      command: 'cat /etc/shadow\nsudo head -n 1 /etc/shadow', parts: [['sudo', 'tenhle jeden příkaz pusť jako root'], ['head -n 1', 'jen první řádek']],
      check: (S) => read(S, '/etc/shadow', 'root:*:'), shows: [/^root:\*:/m], done: 'přečetl jsi soubor jen pro správce',
      result: 'Bez `sudo` ti ho server neukáže a skončíš na `Permission denied`, se `sudo` ano. Hvězdička znamená, že na roota se heslem přihlásit nejde. Tady se `sudo` na nic neptalo, jinde chce tvoje heslo.',
      link: ['sudo(8)', ubuntu('sudo', 8, 'description')],
    },
    {
      id: 'useradd', title: 'Založ Janě účet', on: NAME,
      why: 'Každý člověk má mít vlastní účet. Sdílený nejde nikomu vzít a nepoznáš, kdo co udělal.',
      command: 'sudo useradd -m -s /bin/bash jana\nid jana', parts: [['useradd', 'založí účet a stejnojmennou skupinu'], ['-m', 'i s domovskou složkou'], ['-s /bin/bash', 'shell, který dostane po přihlášení'], ['jana', 'jméno účtu']],
      check: (S) => userOf(vps(S).fs, 'jana')?.shell === '/bin/bash' && !homeless(S, 'jana'), seen: (S) => now(S, 'id', '^(?!id:|groups:).*\\bjana\\b'), shows: ['uid=1001(jana)'], done: 'Jana má účet i domovskou složku',
      result: 'Účet zatím nemá heslo ani klíč, takže se na něj nikdo nepřihlásí. Na Ubuntu potkáš i `adduser`, ten dělá totéž a na podrobnosti se ptá.',
      link: ['useradd(8): volby', ubuntu('useradd', 8, 'options')],
      advice(S) {
        const jana = userOf(vps(S).fs, 'jana');
        if (!jana) return null;
        return homeless(S, 'jana') ?? (jana.shell !== '/bin/bash' ? 'Účet `jana` už je, ale má jiný shell. Opraví ho `sudo usermod -s /bin/bash jana`.' : null);
      },
    },
    {
      id: 'skupina', title: 'Založ skupinu a dej do ní Janu', on: NAME,
      why: 'Práva dáš skupině, ne Janě. Až přijde další grafik, jen ho do skupiny přidáš a na souborech nic neměníš.',
      command: 'sudo groupadd mapy\nsudo usermod -aG mapy jana\nid jana', parts: [['groupadd', 'založí skupinu'], ['usermod', 'změní existující účet'], ['-aG mapy', 'append: přidej skupinu k těm, které už má']],
      check: (S) => member(S, 'jana', 'mapy'), seen: (S) => now(S, 'id', '^(?!id:|groups:).*\\bmapy\\b'), shows: [/groups=.*\(mapy\)/], done: 'Jana je ve skupině mapy',
      result: 'Na `-a` nezapomeň. Samotné `-G` nastaví přesně to, co napíšeš, takže účtu kromě hlavní skupiny všechny ostatní vezme. Kdo je zrovna přihlášený, dostane novou skupinu až po dalším přihlášení.',
      link: ['usermod(8): -a a -G', ubuntu('usermod', 8, 'options')],
    },
    {
      id: 'chown', title: 'Předej složku skupině', on: NAME,
      why: 'Složka s mapami teď patří tobě a tvojí skupině. Vlastník můžeš zůstat, skupinu změň.',
      command: `sudo chown deploy:mapy ${MAPS}\nls -ld ${MAPS}`, parts: [['chown', 'change owner: změní vlastníka a skupinu'], ['deploy:mapy', 'vlastník, dvojtečka, skupina'], ['-d', 'ukaž složku samotnou, ne její obsah']],
      check: (S) => nodeAt(S, MAPS)?.o === 'deploy' && nodeAt(S, MAPS)?.g === 'mapy', seen: (S) => now(S, 'ls', 'deploy +mapy'), shows: [/^drwxr-xr-x .*deploy +mapy/m], done: 'složka patří skupině mapy',
      result: 'Práva jsou pořád `drwxr-xr-x`, takže skupina smí číst a vstoupit, ale nic nepřidá. Samotnou skupinu mění i `chgrp`.',
      link: ['chown(1)', ubuntu('chown', 1, 'description')],
      advice: (S) => (nodeAt(S, MAPS).o !== 'deploy' ? `Vlastník složky je teď \`${nodeAt(S, MAPS).o}\`. Má zůstat \`deploy\`, příkaz z kroku to srovná.` : null),
    },
    {
      id: 'g-w', title: 'Dovol skupině zápis', on: NAME,
      why: 'Skupině chybí jedno jediné právo, `w`. Na složce znamená přidávat a mazat soubory.',
      command: `chmod g+w ${MAPS}\nls -ld ${MAPS}`, parts: [['g', 'group: skupina'], ['+w', 'přidej zápis']],
      check: (S) => nodeAt(S, MAPS)?.g === 'mapy' && (modeOf(S, MAPS) & 0o070) === 0o070 && !(modeOf(S, MAPS) & 0o002), seen: (S) => now(S, 'ls', `^${vfs.modeText(nodeAt(S, MAPS))}`), shows: ['drwxrwxr-x'], done: 'skupina mapy smí do složky zapisovat',
      result: '`sudo` tu nebylo potřeba, protože práva svých souborů měníš jako vlastník. Používej ho, jen když to bez něj nejde.',
      link: ['Práva písmeny', coreutils('Symbolic-Modes', 'Symbolic-Modes')],
      advice: (S) => (modeOf(S, MAPS) & 0o002 ? `Zápis teď mají i ostatní. Vezmi jim ho: \`chmod o-w ${MAPS}\`.` : nodeAt(S, MAPS)?.g === 'mapy' && (modeOf(S, MAPS) & 0o070) !== 0o070 && modeOf(S, MAPS) !== 0o755 ? `Skupina teď nemá u složky všechna tři práva. Vrátí jí je \`chmod g+rwx ${MAPS}\`.` : null),
    },
    {
      id: 'zkouska', title: 'Vyzkoušej to jako Jana', on: NAME,
      why: 'Než jí napíšeš, že má hotovo, zkus si to jejím účtem.',
      command: `sudo -u jana touch ${MAPS}/jeskyne.map\nls -l ${MAPS}`, parts: [['sudo -u jana', 'pusť příkaz jako jana'], ['touch', 'založí prázdný soubor']],
      needs: [`${MAPS}/`], check: (S) => nodeAt(S, `${MAPS}/jeskyne.map`)?.o === 'jana', seen: (S) => now(S, 'ls', 'jeskyne', MAPS), shows: [/jana +jana .*jeskyne\.map/], done: 'Jana přidala mapu',
      result: 'Soubor patří Janě a její skupině. Kdybyste si měli mapy navzájem i přepisovat, musela by skupina `mapy` patřit i k souborům a mít u nich `w`.',
      link: ['sudo(8): -u', ubuntu('sudo', 8, 'u')],
      advice: (S) => barred(S, 'jana', MAPS) ?? (!may(S, 'jana', MAPS, 2) ? 'Jana do složky zapisovat nesmí. Zkontroluj přes `id jana`, že je ve skupině `mapy`, a přes `ls -ld`, že ta skupina má u složky `rwx`.' : nodeAt(S, `${MAPS}/jeskyne.map`) ? `Soubor už tam je, ale nepatří Janě. Ukliď ho stranou přes ${setAside(S, `${MAPS}/jeskyne.map`, 'sudo ')} a založ ho znovu přes \`sudo -u jana\`.` : null),
    },
    {
      id: 'sam', title: 'Teď sám: přibyl Petr', needs: [`${APP}/`],
      why: 'Nastoupil Petr a s Janou budou kreslit postavičky. Potřebuje účet, společnou skupinu a složku, do které nikdo cizí nevidí.',
      goals: [
        { text: 'Účet `petr` má shell `/bin/bash` a vlastní domovskou složku.', check: (S) => { const petr = userOf(vps(S).fs, 'petr'); return petr?.shell === '/bin/bash' && !homeless(S, 'petr'); } },
        { text: 'Petr i Jana jsou ve skupině `grafici`. Jana přitom zůstala i v `mapy`.', check: (S) => member(S, 'petr', 'grafici') && member(S, 'jana', 'grafici') && member(S, 'jana', 'mapy') },
        { text: `Do složky \`${ART}\` smí oba přidávat soubory a ostatní do ní nesmí vůbec.`, check: (S) => nodeAt(S, ART)?.t === 'd' && ['petr', 'jana'].every((user) => [1, 2].every((bit) => may(S, user, ART, bit))) && !stranger(S, ART, [1, 2, 4], 'deploy', 'petr', 'jana') },
      ],
      help: [
        ['sudo useradd -m -s /bin/bash petr', 'Účet s domovem a shellem.'], ['sudo groupadd grafici', 'Společná skupina.'], ['sudo usermod -aG grafici petr', 'Petr do skupiny.'], ['sudo usermod -aG grafici jana', 'Jana taky, s -a, ať nepřijde o mapy.'],
        [`mkdir ${ART}`, 'Složka vznikne pod tebou.'], [`sudo chown deploy:grafici ${ART}`, 'Skupinu změň na grafici.'], [`chmod 770 ${ART}`, 'Vlastník a skupina všechno, ostatní nic.'], [`sudo -u petr touch ${ART}/skritek.png`, 'Zkouška Petrovým účtem.'],
      ],
      folder: ART,
      result: 'Když práva visí na skupině, stačí dalšímu kolegovi jeden `usermod -aG`. A odebírá se stejně snadno.',
      link: ['groupadd(8)', ubuntu('groupadd', 8, 'description')],
      advice(S) {
        const { fs } = vps(S);
        const petr = userOf(fs, 'petr');
        if (!userOf(fs, 'jana')) return `Účet \`jana\` na serveru není. ${wayBack(S, (one) => !userOf(vps(one).fs, 'jana'))}`;
        if (!member(S, 'jana', 'mapy')) return 'Jana přišla o skupinu `mapy`, nejspíš kvůli `-G` bez `-a`. Vrať ji tam: `sudo usermod -aG mapy jana`.';
        if (userOf(fs, 'grafici')) return `\`grafici\` je teď účet, protože \`useradd\` zakládá účty. Skupinu zakládá \`groupadd\`. Smazat účet simulátor neumí. ${wayBack(S, (one) => userOf(vps(one).fs, 'grafici'))}`;
        if (petr && homeless(S, 'petr')) return homeless(S, 'petr');
        if (petr && petr.shell !== '/bin/bash') return `Petr má shell \`${petr.shell}\`. Změní ho \`sudo usermod -s /bin/bash petr\`.`;
        if (!nodeAt(S, ART) && !may(S, 'deploy', APP, 2)) return `Do \`${APP}\` teď nesmíš psát, takže v ní složku nezaložíš. Práva ti vrátí ${regain(S, APP)}.`;
        if (nodeAt(S, ART)?.t === 'f') return `\`${ART}\` je soubor, má to být složka. Ukliď ho stranou a založ ji: ${setAside(S, ART, 'sudo ')} a \`mkdir ${ART}\`.`;
        if (modeOf(S, ART) & 0o007) return `Do \`${ART}\` pořád smí i ostatní. Poslední číslice práv má být nula.${nodeAt(S, ART)?.o === 'root' ? ' Složka patří účtu `root`, takže práva jí změní jen `sudo chmod`.' : ''}`;
        const guest = nodeAt(S, ART) && stranger(S, ART, [1, 2, 4], 'deploy', 'petr', 'jana');
        if (guest) return `Do \`${ART}\` se dostane i účet \`${guest}\`, protože je ve skupině \`${groupOf(fs, nodeAt(S, ART))}\`. Odebere ho \`sudo gpasswd -d ${guest} ${groupOf(fs, nodeAt(S, ART))}\`.`;
        if (nodeAt(S, ART) && barred(S, 'petr', ART)) return barred(S, 'petr', ART);
        if (nodeAt(S, ART) && member(S, 'petr', 'grafici') && !may(S, 'petr', ART, 2)) return `Petr do \`${ART}\` zapisovat nesmí. Podívej se přes \`ls -ld\`, které skupině složka patří a jestli má \`w\` a \`x\`.`;
        return null;
      },
    },
  ],
  summary: ['Účty jsou v `/etc/passwd`, skupiny v `/etc/group`. Každý člověk má mít vlastní účet.', 'Práva dávej skupině. Do skupiny přidává `usermod -aG`, bez `-a` účet přijde o ostatní doplňkové.', '`sudo` půjčí práva správce na jeden příkaz, `sudo -u` pustí příkaz pod jiným účtem.'],
};

// ---------------------------------------------------------------- 6. procesy

const SERVER = `${APP}/krypta-server`;
const THUMBS = `${APP}/nahledy`;
const COPIER = `${APP}/kopirka`;
const [THUMBS_PID, COPIER_PID] = [2214, 2231];
const LOCK = (path) => `${path}.lock`;
const RESULTS = '/srv/turnaj/vysledky.txt';
const SCORE = 'mira 3\nbubak 2\nfinále: mira\n';
const [HUNGRY, SCORER, STUBBORN] = [`${APP}/preklad-map`, '/srv/turnaj/pocitadlo', `${APP}/odesilac`];
/** Zámky programů z lekce. Co si ve složce hry nazve `.lock` sám hráč, je jeho a kurz na to nesahá. */
const locks = (S) => [THUMBS, COPIER, HUNGRY, STUBBORN].map(LOCK).filter((path) => nodeAt(S, path));
/** Jak dostat opuštěný zámek pryč. Co na jeho místě nezaložil program, je hráčova věc, a ta se jen uklidí stranou. */
const sudoIn = (S, folder) => (!nodeAt(S, folder) || [1, 2].every((bit) => vfs.can(nodeAt(S, folder), 'deploy', bit, vps(S).fs)) ? '' : 'sudo ');
/** Cizí věc na místě zámku. Tu žádný ukázaný příkaz nesmí smazat. */
const replaced = (S, path) => Boolean(nodeAt(S, path)) && !isLock(vps(S).fs, path);
function unlock(S, path) {
  const sudo = sudoIn(S, APP);
  if (replaced(S, path)) return `Na místě zámku je teď ${nodeAt(S, path).t === 'd' ? 'složka' : 'soubor, který takhle program nenechal'}. Nemaž to, ukliď to stranou: ${setAside(S, path, sudo)}. Mazat zámek pak už nemusíš.`;
  return `Smaž ho: \`${sudo}rm ${vfs.can(nodeAt(S, path), 'deploy', 2, vps(S).fs) ? '' : '-f '}${path}\`.`;
}
/** Program, který si při startu založil zámek. */
function start(S, path, extra = {}) {
  if (textOf(S, path) !== PROGRAM) put(S, path, [PROGRAM, 0o755]);
  if (extra.lock) {
    put(S, extra.lock, ['', 0o644, S.clock - 5400]);
    nodeAt(S, extra.lock).by = path;
  }
  addProcess(S, vps(S), { user: 'deploy', cmd: path, started: S.clock - 5400, ...extra });
}
const l6 = {
  id: 'procesy', title: 'Procesy a signály', about: 'Co na serveru běží, co ho brzdí a jak program ukončit, aby po sobě stihl uklidit.',
  setup: `Hra se seká. Na serveru běží něco, co bere procesor, a možná i něco, co se zaseklo. Programy hry jsou v \`${APP}\`.`,
  world: (seed) => world(seed, {
    more(S) {
      start(S, SERVER, { pid: 1188, cpu: 2.1, port: 8080, started: vps(S).booted + 20 });
      start(S, THUMBS, { pid: THUMBS_PID, cpu: 96.4, lock: LOCK(THUMBS) });
      start(S, COPIER, { pid: COPIER_PID, cpu: 0, lock: LOCK(COPIER), deaf: true });
      vps(S).nextPid = 2300;
    },
  }),
  steps: [
    {
      id: 'ps', title: 'Podívej se na své procesy', on: NAME,
      why: 'Každý spuštěný program je proces a má číslo, `PID`. Samotné `ps` ukáže jen ty z tvého terminálu.',
      command: 'ps', parts: [['ps', 'process status: snímek toho, co právě běží']],
      check: (S) => saw(S, 'ps', 'PID TTY', 'bash'), shows: ['bash'], done: 'vidíš procesy svého terminálu',
      result: '`bash` je shell, do kterého píšeš, a `ps` je ten příkaz sám. Když skončí, jeho číslo zmizí.',
      link: ['ps(1)', ubuntu('ps', 1, 'description')],
    },
    {
      id: 'aux', title: 'Najdi, co žere procesor', on: NAME,
      why: 'Zajímají tě všechny procesy, seřazené od nejnáročnějšího. Procesor je tu průměr od spuštění procesu. Kolik si bere právě teď, ukazuje `top`, ten ale simulátor neumí.',
      command: 'ps aux --sort=-%cpu | head -n 5', parts: [['aux', 'všechny procesy všech účtů i s jejich zátěží'], ['--sort=-%cpu', 'podle procesoru, minus znamená od největšího'], ['| head -n 5', 'z výpisu jen prvních pět řádků']],
      check: (S) => saw(S, 'ps', /^deploy +2214 +9\d\.\d.*nahledy$/m), shows: ['%CPU', 'nahledy'], done: 'víš, že procesor bere program nahledy',
      result: `Sloupec \`%CPU\` ukazuje u \`nahledy\` přes devadesát procent jednoho jádra. \`USER\` je účet, pod kterým běží, \`PID\` číslo a \`COMMAND\` příkaz.`,
      link: ['ps(1): volby výstupu', ubuntu('ps', 1, 'output-modifiers')],
      advice: (S) => (procOf(S, THUMBS) ? null : `Proces \`nahledy\` už neběží, takže ho ve výpisu neuvidíš. ${wayBack(S, (one) => !procOf(one, THUMBS))}`),
    },
    {
      id: 'pgrep', title: 'Zjisti jeho číslo a zámek', on: NAME,
      why: 'Když jméno znáš, číslo ti rovnou řekne `pgrep`. V návodech potkáš `ps aux | grep jméno`, na skutečném serveru v něm ale uvidíš i ten `grep`. Program si taky založil zámek, soubor, kterým říká „už běžím“.',
      command: `pgrep -a nahledy\nls ${APP}/*.lock`, parts: [['pgrep', 'najde procesy podle jména'], ['-a', 'k číslu přidá celý příkaz'], ['*.lock', 'všechny zámky ve složce hry']],
      check: (S) => saw(S, 'pgrep', `${THUMBS_PID} ${THUMBS}`), seen: (S) => !nodeAt(S, LOCK(THUMBS)) || now(S, 'ls', 'nahledy.lock'), shows: ['nahledy.lock', 'kopirka.lock'], done: `víš, že nahledy má číslo ${THUMBS_PID}`,
      result: 'Zámky jsou dva, každý patří jednomu programu. Hlídej, co se s nimi stane, až programy skončí.',
      link: ['pgrep(1)', ubuntu('pgrep', 1, 'description')],
    },
    {
      id: 'term', title: 'Požádej ho, ať skončí', on: NAME,
      why: '`kill` posílá procesu signál. Bez volby je to `TERM`, zdvořilá žádost: program, který s ní počítá, si stihne uložit data a uklidit po sobě.',
      command: `kill ${THUMBS_PID}\nls ${APP}/*.lock`, parts: [['kill', 'pošle signál, výchozí je TERM'], [String(THUMBS_PID), 'číslo procesu, u tebe na serveru bude jiné']],
      check: (S) => !procOf(S, THUMBS) && !nodeAt(S, LOCK(THUMBS)), seen: (S) => !nodeAt(S, LOCK(COPIER)) || now(S, 'ls', 'kopirka.lock'), shows: ['kopirka.lock', (S, output) => !output.includes('nahledy.lock')], done: 'nahledy skončil a uklidil si zámek',
      result: '`kill` nic nevypsal, takže signál odešel. Program skončil sám a svůj zámek po sobě smazal. Zůstal jen ten druhý.',
      link: ['signal(7): standardní signály', ubuntu('signal', 7, 'Standard_signals')],
      advice: (S) => (!procOf(S, THUMBS) && nodeAt(S, LOCK(THUMBS)) ? `Proces nestihl uklidit, takže po něm zbyl zámek. ${unlock(S, LOCK(THUMBS))}` : null),
    },
    {
      id: 'hluchy', title: 'Zkus totéž na zaseknutém', on: NAME,
      why: 'Druhý program, `kopirka`, visí a nic nedělá. I u něj začni slušně a potom ověř, jestli opravdu skončil.',
      command: `kill ${COPIER_PID}\npgrep -a kopirka`, parts: [['kill', 'žádost o ukončení'], ['pgrep', 'ověření, jestli ještě běží']],
      check: (S) => !procOf(S, COPIER) || (procOf(S, COPIER).asked === true && (now(S, 'pgrep', `^${COPIER_PID}`) || now(S, 'ps', `${COPIER_PID} .*kopirka$`))), shows: [`${COPIER_PID} ${COPIER}`], done: 'víš, že na TERM nereaguje',
      result: 'Pořád běží. `TERM` může program zachytit nebo ignorovat, ať už schválně, nebo proto, že se zasekl. Chvíli počkej, některé programy ukládají i minutu.',
      link: ['signal(7): co signál udělá', ubuntu('signal', 7, 'Signal_dispositions')],
    },
    {
      id: 'kill9', title: 'Ukonči ho natvrdo', on: NAME,
      why: '`KILL` program ani neuvidí, ukončí ho rovnou jádro. Odmítnout ho nejde, ale nic se neuloží a neuklidí. Je to poslední možnost, ne první.',
      command: `kill -KILL ${COPIER_PID}\nls ${APP}/*.lock`, parts: [['-KILL', 'totéž co `-9`'], [String(COPIER_PID), 'číslo zaseknutého procesu']],
      check: (S) => !procOf(S, COPIER), seen: (S) => !nodeAt(S, LOCK(COPIER)) || now(S, 'ls', 'kopirka.lock'), shows: ['kopirka.lock'], done: 'kopirka neběží',
      result: 'Proces je pryč, ale jeho zámek zůstal. Kdybys teď `kopirka` pustil znovu, myslela by si, že už běží.',
      link: ['signal(7): standardní signály', ubuntu('signal', 7, 'Standard_signals')],
    },
    {
      id: 'zamek', title: 'Ukliď po něm', on: NAME,
      why: 'Co by po sobě uklidil program, musíš teď ty. Nejdřív ověř, že opravdu neběží, zámek běžícího programu se nemaže.',
      command: `pgrep kopirka\nrm ${LOCK(COPIER)}`, parts: [['pgrep kopirka', 'nic nevypíše, když neběží'], ['rm', 'smaže opuštěný zámek']],
      check: (S) => !procOf(S, COPIER) && !nodeAt(S, LOCK(COPIER)), done: 'zámek je pryč',
      advice: (S) => (replaced(S, LOCK(COPIER)) ? unlock(S, LOCK(COPIER)) : null),
      result: 'Po každém `KILL` se ptej, co po programu zůstalo: zámek, rozepsaný soubor, nedokončený zápis do databáze.',
      link: ['pgrep(1): návratový kód', ubuntu('pgrep', 1, 'exit-status')],
    },
    {
      id: 'cizi', stderr: true, title: 'Sáhni na cizí proces', on: NAME,
      why: 'Signál smíš poslat jen vlastním procesům. Proces 772 je `cron`, plánovač úloh, a běží pod rootem.',
      command: 'kill 772', parts: [['772', 'číslo procesu, který ti nepatří']],
      check: (S) => saw(S, 'kill', '(772) - Operation not permitted'), shows: ['Operation not permitted'], done: 'víš, že cizí proces neukončíš',
      result: 'Se `sudo` by to prošlo, a proto se před ním dvakrát podívej, na co míříš. Programy systému navíc spravuje systemd, k tomu se dostaneš v další lekci.',
      link: ['kill(2): komu smíš signál poslat', ubuntu('kill', 2, 'description')],
      advice: () => null,
    },
    {
      id: 'sam', title: 'Teď sám: tři programy, tři konce',
      why: 'Server se zase seká a za chvíli začíná turnaj. Hra musí běžet dál, zbytek ukliď.',
      needs: [`${APP}/`, `${CUP}/`],
      begin(S) {
        clear(S, CUP); // počítadlo si složku založí samo a musí do ní mít jak uložit výsledky
        start(S, HUNGRY, { pid: 2417, cpu: 93.8, lock: LOCK(HUNGRY) });
        start(S, SCORER, { pid: 2433, cpu: 0.4, saves: [RESULTS, SCORE] });
        start(S, STUBBORN, { pid: 2458, cpu: 0, lock: LOCK(STUBBORN), deaf: true });
        vps(S).nextPid = Math.max(vps(S).nextPid, 2500);
        return 'Na serveru mezitím přibyly tři programy.';
      },
      goals: [
        { text: 'Program, který teď bere nejvíc procesoru, neběží.', check: (S) => !procOf(S, HUNGRY) },
        { text: `Program \`pocitadlo\` neběží a výsledky, které má v paměti, jsou v \`${RESULTS}\`.`, check: (S) => !procOf(S, SCORER) && textOf(S, RESULTS) === SCORE },
        { text: `Zaseknutý \`odesilac\` neběží a v \`${APP}\` po něm ani po jiném ukončeném programu nezbyl zámek.`, check: (S) => !procOf(S, STUBBORN) && !locks(S).length },
        { text: 'Hra, tedy `krypta-server`, pořád běží.', check: (S) => Boolean(procOf(S, SERVER)) },
      ],
      help: [
        ['ps aux --sort=-%cpu | head -n 5', 'Nahoře je preklad-map.'], ['pkill preklad-map', 'TERM podle jména, hledat číslo nemusíš.'], ['pkill pocitadlo', 'Taky TERM. S KILL by výsledky neuložilo.'], [`cat ${RESULTS}`, 'Výsledky se uložily.'],
        ['pkill odesilac', 'Slušně jako první.'], ['pgrep -a odesilac', 'Pořád běží.'], ['pkill -KILL odesilac', 'Takže natvrdo.'], [`rm ${LOCK(STUBBORN)}`, 'A zámek po něm.'],
      ],
      rows(S) {
        const own = locks(S).filter((path) => replaced(S, path));
        const left = locks(S).filter((path) => path !== LOCK(STUBBORN) && !own.includes(path) && !procOf(S, path.slice(0, -5)));
        return [...own.map((path) => [moveAway(S, path, sudoIn(S, APP)), 'Tohle není zámek po programu, ale tvoje věc. Jen ji ukliď stranou.']), ...this.help, ...left.map((path) => [`rm ${path}`, 'I tenhle zámek překáží.'])];
      },
      result: 'Nejdřív `TERM`, ověřit, a teprve potom `KILL` a úklid. Kdybys začal devítkou, turnaj by neměl výsledky.',
      link: ['signal(7): standardní signály', ubuntu('signal', 7, 'Standard_signals')],
      advice(S) {
        if (!procOf(S, SERVER)) return `Ukončil jsi i samotnou hru. ${wayBack(S, (one) => !procOf(one, SERVER))}`;
        if (!procOf(S, SCORER) && textOf(S, RESULTS) !== SCORE) return `\`pocitadlo\` skončilo a výsledky ne a ne najít: buď dostalo \`KILL\` a nestihlo je uložit, nebo jsi soubor potom změnil. ${wayBack(S, (one) => !procOf(one, SCORER))}`;
        const left = locks(S).find((path) => !procOf(S, path.slice(0, -5)));
        if (left) return `Program k zámku \`${left}\` už neběží, takže zámek jen překáží. ${unlock(S, left)}`;
        if (procOf(S, STUBBORN)?.asked) return '`odesilac` žádost o ukončení ignoruje. Slušně už to nepůjde.';
        return null;
      },
    },
  ],
  summary: ['`ps aux` ukáže všechno, co běží, `pgrep -a` najde číslo podle jména.', '`kill` pošle `TERM`: program se ukončí sám, a když to umí, uklidí po sobě.', '`kill -KILL` ukončí program hned a bez úklidu. Až když `TERM` nepomohl.'],
};

// ---------------------------------------------------------------- 7. služby

const unitText = (about, { user = 'deploy', folder, exec }) => `[Unit]\nDescription=${about}\n\n[Service]\nUser=${user}\nWorkingDirectory=${folder}\nExecStart=${exec}\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n`;
const TEST = '/srv/krypta-test';
const TEST_UNIT = `${UNITS}/krypta-test.service`;
const TEST_TEXT = unitText('Krypta Online, zkušební server', { folder: TEST, exec: SERVER });
/** Řekne soubor systemd totéž co ukázka? Na mezerách, uvozovkách, pořadí ani popisu nezáleží, na chybějícím nadpisu sekce ano. */
function asShown(text) {
  const { problem, user, cwd, exec, restart, wanted } = parseUnit(text);
  return !problem && user === 'deploy' && cwd === TEST && exec.replace(/^(["'])(.*)\1$/, '$2') === SERVER && ['on-failure', 'always'].includes(restart) && wanted.includes('multi-user.target');
}
const CUP_APP = `${CUP}/turnaj-server`;
const CUP_CONFIG = `${CUP}/config.ini`;
const CUP_UNIT = `${UNITS}/turnaj.service`;
const tournament = (S) => vps(S).procs.find(({ svc }) => svc === 'turnaj.service');
/** Turnajový server běží jako služba pod svým účtem, na svém portu a se svým nastavením, které čte ze složky, ve které stojí. */
function hosts(S) {
  const { cmd, cwd, user, port } = tournament(S) ?? {};
  return cmd === CUP_APP && cwd === CUP && user === 'turnaj' && port === 9000;
}
/** Služba běží podle toho, co je teď v jejím souboru, takže přežije i restart. */
const current = (S, name) => running(S, name) && unitOf(S, name).raw === textOf(S, `${UNITS}/${name}.service`);
const l7 = {
  id: 'sluzby', title: 'Služby v systemd', about: 'Spustit hru tak, aby běžela i po odhlášení, po pádu a po restartu serveru. A napsat vlastní službu.',
  setup: `Hra zatím neběží. Kuba pro ni připravil službu, jen ji nikdo nezapnul. Vedle ní má přibýt zkušební server ve složce \`${TEST}\`.`,
  world: (seed) => world(seed, {
    more(S) {
      put(S, `${UNITS}/krypta.service`, [unitText('Krypta Online', { folder: APP, exec: SERVER })], 'root');
      put(S, `${TEST}/config.ini`, [settings(8090), 0o600]);
      Object.assign(nodeAt(S, `${TEST}/config.ini`), { o: 'root' });
    },
  }),
  steps: [
    {
      id: 'status', title: 'Zeptej se, jak je na tom hra', on: NAME,
      why: 'O programy, které mají běžet pořád, se na Ubuntu stará `systemd`. Každý z nich je služba a ovládáš ji přes `systemctl`.',
      command: 'systemctl status krypta', parts: [['systemctl', 'ovládání systemd'], ['status', 'stav a poslední řádky logu'], ['krypta', 'jméno služby, koncovku `.service` si doplní']],
      check: (S) => saw(S, 'systemctl', 'krypta.service - Krypta Online', 'Loaded:'), shows: ['inactive (dead)', 'disabled'], done: 'víš, že hra neběží',
      result: '`Loaded` říká, odkud se služba načetla a jestli se spouští po startu: `disabled`, takže ne. `Active: inactive (dead)` znamená, že neběží ani teď.',
      link: ['systemctl(1)', ubuntu('systemctl', 1, 'Unit_Commands_(Introspection_and_Modification)')],
    },
    {
      id: 'start', title: 'Spusť ji', on: NAME,
      why: 'Služby běží na pozadí a nezáleží na tom, jestli jsi přihlášený. Ovládat je smí jen správce, na stav se podívá kdokoli.',
      command: 'sudo systemctl start krypta\nsystemctl status krypta', parts: [['start', 'spusť teď'], ['status', '`start` nic nevypíše, tak si to ověř']],
      needs: [[SERVER, PROGRAM], CONFIG, `${UNITS}/krypta.service`], check: (S) => running(S, 'krypta'), seen: (S) => now(S, 'systemctl', 'active \\(running\\)'), shows: ['active (running)', 'Main PID'], done: 'hra běží',
      result: '`active (running)`, číslo procesu a dole poslední řádky logu. Program sám píše, že poslouchá na portu 8080.',
      link: ['systemctl(1): start', ubuntu('systemctl', 1, 'Unit_Commands_(Introspection_and_Modification)')],
    },
    {
      id: 'enable', stderr: true, title: 'Zapni ji i po startu serveru', on: NAME,
      why: '`start` platí jen do vypnutí serveru. Aby hra naběhla sama, musíš ji ještě zapnout. Jsou to dvě různé věci a plete se to každému.',
      command: 'sudo systemctl enable krypta\nsystemctl is-enabled krypta', parts: [['enable', 'spouštěj po startu serveru; teď hned nedělá nic'], ['is-enabled', 'je zapnutá?']],
      check: (S) => enabled(S, 'krypta'), seen: (S) => now(S, 'systemctl', '^enabled$'), shows: [/^enabled$/m], done: 'hra naběhne i po restartu serveru',
      result: 'Zapnutí je jen odkaz ve složce `multi-user.target.wants`. Podle něj systemd při startu pozná, co má spustit. Simulátor ten odkaz v `ls` neukáže. Opakem je `disable`.',
      link: ['systemctl(1): enable', ubuntu('systemctl', 1, 'Unit_File_Commands')],
    },
    {
      id: 'cat', title: 'Podívej se, z čeho služba je', on: NAME,
      why: 'Služba je jeden textový soubor. Než napíšeš vlastní, přečti si ten Kubův.',
      command: 'systemctl cat krypta', parts: [['cat', 'vypíše soubor služby i s cestou k němu']],
      check: (S) => saw(S, 'systemctl', `ExecStart=${SERVER}`, 'WantedBy=multi-user.target') || read(S, `${UNITS}/krypta.service`, `ExecStart=${SERVER}`), shows: ['ExecStart=', 'User=deploy'], done: 'znáš obsah souboru služby',
      result: '`User` je účet, pod kterým program běží, `WorkingDirectory` složka, ve které stojí, `ExecStart` úplná cesta k programu a `Restart=on-failure` ho po pádu zvedne. `WantedBy` říká, kam ho zařadí `enable`.',
      link: ['systemd.service(5): volby', ubuntu('systemd.service', 5, 'options')],
    },
    {
      id: 'jednotka', title: 'Napiš vlastní službu', on: NAME, needs: [`${UNITS}/`],
      why: `Zkušební server použije stejný program, jen v jiné složce s jiným nastavením. Vlastní služby patří do \`${UNITS}\`, kam smí zapisovat jen root.`,
      command: `sudo nano ${TEST_UNIT}`, parts: [['sudo nano', 'editor s právy správce'], ['krypta-test.service', 'jméno souboru je jméno služby']],
      then: ['Vlož do souboru tohle, ulož ho a zavři:'], file: [TEST_UNIT, TEST_TEXT],
      check: (S) => !S.mode && asShown(textOf(S, TEST_UNIT)), done: 'soubor služby je na místě',
      result: 'Soubor je na disku, ale nic se ještě nespustilo. Teď službu načteš a zapneš.',
      link: ['systemd.exec(5): User=', ubuntu('systemd.exec', 5, 'user-group-identity')],
      advice: (S) => (S.mode || !nodeAt(S, TEST_UNIT) ? null : `Soubor \`krypta-test.service\` je na místě, ale něco v něm chybí nebo je jinak než v ukázce. Otevři ho znovu přes \`sudo nano ${TEST_UNIT}\`.`),
    },
    {
      id: 'zapni', stderr: true, title: 'Načti ji a zapni', on: NAME,
      why: 'Po změně souboru služby patří `daemon-reload`. U úplně nové není nutný, ale je to dobrý zvyk. Volba `--now` u `enable` službu rovnou i spustí.',
      command: 'sudo systemctl daemon-reload\nsudo systemctl enable --now krypta-test\nsystemctl status krypta-test', parts: [['daemon-reload', 'znovu načti soubory služeb'], ['enable --now', 'zapni po startu a spusť hned'], ['status', 'protože „spuštěno“ ještě neznamená „běží“']],
      check: (S) => enabled(S, 'krypta-test') && (unitOf(S, 'krypta-test').failed || running(S, 'krypta-test')), seen: (S) => now(S, 'systemctl', 'failed \\(Result|active \\(running\\)'), shows: ['failed (Result: exit-code)', 'status=1/FAILURE', 'Start request repeated too quickly'], done: 'víš, že služba spadla',
      result: '`enable --now` si nestěžoval, a přesto služba neběží. Program skončil s chybou, systemd ho zkusil zvednout, a když to pětkrát nevyšlo, vzdal to. Proto se po spuštění vždycky díváš na `status`.',
      link: ['systemctl(1): enable --now', ubuntu('systemctl', 1, 'Unit_File_Commands')],
    },
    {
      id: 'log', title: 'Zjisti proč', on: NAME,
      why: '`status` ukazuje jen poslední řádky a ty jsou o restartování. Celý zápis služby má `journalctl`, a v něm i to, co řekl sám program.',
      command: 'journalctl -u krypta-test -n 20', parts: [['journalctl', 'čte logy, které sbírá systemd'], ['-u krypta-test', 'jen tahle služba'], ['-n 20', 'posledních dvacet řádků']],
      check: (S) => running(S, 'krypta-test') || saw(S, 'journalctl', `${TEST}/config.ini: Permission denied`), shows: ['config.ini: Permission denied'], done: 'znáš příčinu pádu',
      result: 'Program běží jako `deploy` a svoje nastavení nesmí přečíst. Hledej v logu první řádek, který nenapsal systemd, ale program sám.',
      link: ['journalctl(1): filtrování', ubuntu('journalctl', 1, 'filtering-options')],
    },
    {
      id: 'oprava', title: 'Oprav práva a zkus to znovu', on: NAME,
      why: 'Soubor patří rootovi a nikdo jiný do něj nesmí. Nedávej mu 777, předej ho účtu, pod kterým služba běží.',
      command: `sudo chown deploy:deploy ${TEST}/config.ini\nsudo systemctl restart krypta-test\nsystemctl status krypta-test`, parts: [['chown deploy:deploy', 'nový vlastník i skupina'], ['restart', 'zastav a spusť; po změně nastavení ho potřebuje i běžící služba']],
      needs: [`${TEST}/config.ini`], check: (S) => running(S, 'krypta-test') && running(S, 'krypta'), seen: (S) => now(S, 'systemctl', 'active \\(running\\)'), shows: ['active (running)', '8090'], done: 'zkušební server běží vedle ostrého',
      result: 'Běží oba, každý na svém portu. Postup je pokaždé stejný: `status`, `journalctl`, najít příčinu, opravit ji a restartovat.',
      link: ['systemctl(1): restart', ubuntu('systemctl', 1, 'Unit_Commands_(Introspection_and_Modification)')],
      advice: (S) => (running(S, 'krypta-test') && !running(S, 'krypta') ? 'Zkušební server běží, ale ostrá hra ne. Spusť ji: `sudo systemctl start krypta`.' : unitOf(S, 'krypta-test')?.failed && revives(S, 'krypta-test') ? 'Příčina pádu je pryč, ale systemd to sám znovu nezkusí. Pusť službu: `sudo systemctl restart krypta-test`.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: turnaj jako služba',
      as: 'turnaj', needs: [[CUP_APP, PROGRAM], CUP_CONFIG, [SERVER, PROGRAM], CONFIG, `${UNITS}/`],
      why: `Turnajový server ve \`${CUP}\` pustil Kuba ručně z terminálu a v jeho nastavení je heslo rozhodčích, které si přečte kdokoli. Udělej z něj pořádnou službu. Využiješ věci ze všech sedmi lekcí.`,
      begin(S) {
        clear(S, CUP);
        put(S, CUP_CONFIG, ['port = 9000\nheslo_rozhodcich = tajne\n', 0o644]);
        put(S, CUP_APP, [PROGRAM, 0o755]);
        addProcess(S, vps(S), { pid: vps(S).nextPid + 40, user: 'deploy', cmd: CUP_APP, cpu: 0.3, started: S.clock - 86400, port: 9000 });
        vps(S).nextPid += 60;
        return `Turnajový server běží ručně spuštěný z ${CUP} a drží port 9000.`;
      },
      goals: [
        { text: `Služba \`turnaj\` spouští \`${CUP_APP}\` na portu 9000 pod vlastním účtem \`turnaj\` a naběhne i po startu serveru.`, check: (S) => hosts(S) && hosts(rebooted(S)) },
        { text: `\`${CUP_CONFIG}\` smí číst jen účet \`turnaj\` a root.`, check: (S) => may(S, 'turnaj', CUP_CONFIG, 4) && nodeAt(S, CUP_CONFIG).t === 'f' && !stranger(S, CUP_CONFIG, [4], 'turnaj') },
        { text: 'Starý ručně spuštěný proces už neběží.', check: (S) => !vps(S).procs.some(({ cmd, svc }) => cmd === CUP_APP && !svc) },
        { text: 'Služba `krypta` pořád běží.', check: (S) => running(S, 'krypta') },
      ],
      help: [
        ['sudo useradd -r -s /usr/sbin/nologin turnaj', 'Účet jen pro službu, přihlásit se na něj nejde. Domov nepotřebuje.'], [`sudo chown turnaj:turnaj ${CUP_CONFIG}`, 'Nastavení patří službě.'], [`sudo chmod 600 ${CUP_CONFIG}`, 'A nikdo jiný ho nečte.'],
        ['pkill turnaj-server', 'Starý proces drží port 9000, musí pryč jako první.'], [`sudo nano ${CUP_UNIT}`, `Obsah:\n${unitText('Turnajový server', { user: 'turnaj', folder: CUP, exec: CUP_APP })}`],
        ['sudo systemctl daemon-reload', 'U nové služby není nutný, po každé další změně ano.'], ['sudo systemctl enable --now turnaj', 'Zapnout a rovnou spustit.'], ['systemctl status turnaj', 'Má být active (running).'],
      ],
      result: 'Vlastní účet, zavřené nastavení a start spolu se serverem. Takhle má na serveru běžet všechno, co má běžet pořád. Jestli ji systemd zvedne i po pádu, říká `Restart=`: s `on-failure` nebo `always` ano, bez něj by zůstala ležet.',
      link: ['systemd.service(5): příklady', ubuntu('systemd.service', 5, 'examples')],
      advice(S, output) {
        const unit = unitOf(S, 'turnaj');
        const proc = tournament(S);
        if (!running(S, 'krypta')) return revives(S, 'krypta') ? 'Ostrá hra teď neběží. Vrátí ji `sudo systemctl start krypta`.' : `Ostrá hra neběží a samotný \`start\` ji nevrátí. Důvod je v \`journalctl -u krypta -n 20\`. Když ho neopravíš: ${wayBack(S, (one) => !running(one, 'krypta'))}`;
        if (nodeAt(S, CUP_UNIT)?.t === 'd') return `\`${CUP_UNIT}\` je složka, má to být soubor. Ukliď ji stranou: ${setAside(S, CUP_UNIT, 'sudo ')}.`;
        if (portIn(S, CUP_CONFIG) !== '9000') return `V \`${CUP_CONFIG}\` už není \`port = 9000\`, takže turnaj neposlouchá, kde má. ${wayBack(S, (one) => portIn(one, CUP_CONFIG) !== '9000')}`;
        if (!unit) return null;
        if (!nodeAt(S, CUP_UNIT)) return `Soubor \`${CUP_UNIT}\` je pryč. Službu z něj systemd čte, takže ho napiš znovu: \`sudo nano ${CUP_UNIT}\`.`;
        if (unit.raw !== textOf(S, CUP_UNIT)) return 'Systemd pořád jede podle staré verze souboru služby. Načti ho a službu spusť znovu: `sudo systemctl daemon-reload` a `sudo systemctl restart turnaj`.';
        if (unit.def.problem) return `Systemd soubor služby nevzal: \`${unit.def.problem}\` Zkontroluj nadpisy \`[Unit]\`, \`[Service]\` a \`[Install]\` a řádek \`ExecStart=\`, potom \`daemon-reload\` a restart.`;
        if (unit.def.user !== 'turnaj') return `Služba má běžet jako \`turnaj\`, teď je v ní účet \`${unit.def.user}\`. Změň \`User=\`, načti soubor přes \`daemon-reload\` a službu restartuj.`;
        if (proc && proc.user !== 'turnaj') return `V souboru už je účet správně, ale služba pořád běží jako \`${proc.user}\`. Změnu vezme až nový start: \`sudo systemctl restart turnaj\`.`;
        if (unit.failed && !userOf(vps(S).fs, 'turnaj')) return 'Účet `turnaj` na serveru není, takže pod ním systemd nic nespustí. Založ ho. Kdyby skupina `turnaj` už byla, patří k `useradd` ještě `-g turnaj`.';
        if (unit.failed && !may(S, 'turnaj', CUP, 1)) return `Účet \`turnaj\` nesmí do složky \`${CUP}\`, takže se nedostane ani k programu, ani k nastavení. Ke vstupu potřebuje \`x\`, třeba \`sudo chmod o+x ${CUP}\`.`;
        if (unit.failed && !may(S, 'turnaj', CUP_APP, 1)) return `Účet \`turnaj\` nesmí spustit \`${CUP_APP}\`, chybí mu na něm \`x\`. Přidá ho \`sudo chmod +x ${CUP_APP}\`, potom službu restartuj.`;
        if (unit.failed && !may(S, 'turnaj', CUP_CONFIG, 4)) return `Účet \`turnaj\` nesmí přečíst \`${CUP_CONFIG}\`, takže program hned skončí. Komu soubor patří, ukáže \`ls -l\`.`;
        if (unit.failed && unit.def.cwd !== CUP) return `Turnaj čte \`config.ini\` ze složky, ve které stojí, a to je teď \`${unit.def.cwd}\`. Do \`WorkingDirectory=\` patří \`${CUP}\`, potom \`daemon-reload\` a restart.`;
        if (unit.failed && vps(S).procs.some(({ port, svc }) => port === 9000 && svc !== 'turnaj.service')) return 'Port 9000 pořád drží ručně spuštěný proces, takže se na něj služba nedostane. Nejdřív ukonči ten.';
        if (unit.failed && revives(S, 'turnaj')) return 'Příčina pádu je pryč, ale systemd to sám znovu nezkusí. Pusť službu: `sudo systemctl restart turnaj`.';
        if (unit.failed) return /journalctl|status/.test(last(S)) || output.includes('Permission denied') ? null : 'Služba spadla. Důvod je v `journalctl -u turnaj -n 20`: napsal ho program sám, nebo je v řádku se `status=`.';
        if (proc && proc.cmd !== CUP_APP) return `Služba spouští \`${proc.cmd}\`, turnajový server je ale \`${CUP_APP}\`. Oprav \`ExecStart=\`, načti soubor přes \`daemon-reload\` a službu restartuj.`;
        if (proc && proc.cwd !== CUP) return `Turnaj čte \`config.ini\` ze složky, ve které stojí, a to je teď \`${proc.cwd}\`. Do \`WorkingDirectory=\` patří \`${CUP}\`, potom \`daemon-reload\` a restart.`;
        if (running(S, 'turnaj') && !unit.enabled) return 'Služba běží, ale po restartu serveru by nenaběhla.';
        if (running(S, 'turnaj') && !enabled(S, 'turnaj')) return 'Služba je zapnutá v cíli, kterého server při startu nedosáhne. Do `WantedBy=` patří `multi-user.target`, potom `sudo systemctl enable turnaj`.';
        const rival = hosts(S) && vps(rebooted(S)).procs.find(({ svc, port }) => port === 9000 && svc !== 'turnaj.service');
        if (rival) return `Po startu serveru by port 9000 sebrala služba \`${rival.svc}\`, protože taky spouští turnaj. Oprav její soubor, nebo ji vypni přes \`sudo systemctl disable ${rival.svc}\`.`;
        if (hosts(S) && !hosts(rebooted(S))) return 'Služba teď běží, ale po dalším startu by už nenaběhla. Pusť `sudo systemctl restart turnaj` a podívej se do `status`.';
        const reader = hosts(S) && stranger(S, CUP_CONFIG, [4], 'turnaj');
        if (reader) return `Heslo v \`${CUP_CONFIG}\` si pořád přečte i \`${reader}\`. Číst ho má jen vlastník, a tím má být \`turnaj\`.`;
        return null;
      },
    },
  ],
  summary: ['`start` spustí teď, `enable` po startu serveru, `enable --now` obojí.', 'Vlastní služba je soubor v `/etc/systemd/system`. Po změně patří `daemon-reload` a `restart`.', 'Když neběží: `systemctl status`, potom `journalctl -u jméno`.', 'Služba má mít vlastní účet a číst jen to, co potřebuje.'],
};

// ---------------------------------------------------------------- téma

/** Svět po příkazu, zkoušeném na kopii. Každý soubor v ní má značku, odkud pochází. */
function tried(S, line) {
  const copy = rehearsal(S);
  copy.course = structuredClone({ ...S.course, backup: null });
  for (const [path, node] of Object.entries(vps(copy).fs)) node.from = path;
  runText(makeContext(copy, { host: NAME, user: 'deploy', cwd: S.shell.at(-1).cwd, emit() {}, muted: true }), line);
  return copy;
}
/** Soubory, o které by hráč příkazem přišel: přepsaly se, nebo zmizely a stejný nikde jinde není. Nepočítají se zámky po programech, účty a soubory hry, které má krok zničit (`spends`). */
function endangered(S, after, { spends = [] }) {
  const [{ fs }, next] = [vps(S), vps(after).fs];
  const left = Object.values(next).filter(({ t }) => t === 'f');
  return Object.keys(fs).filter((path) => {
    const { t, c, o, m } = fs[path];
    const same = (node) => node.c === c && node.o === o && node.m === m;
    if (t !== 'f' || [PASSWD, GROUP, '/etc/shadow'].includes(path) || isLock(fs, path) || left.some((node) => node.from === path && node.c.startsWith(c))) return false;
    if (spends.includes(path)) return c !== GAME[path][0] && !left.some((node) => node.c === c);
    return next[path] ? !same(next[path]) : c === '' || !left.some(same);
  });
}
/** Příkaz, který soubor schová dřív, než ho řádek změní, nebo null. Místo `rm` se jen přejmenuje, a co musí zůstat i na svém místě, to se zkopíruje. */
function rescue(S, line, text, next, step) {
  const edited = /^(?:sudo )?nano (\S+)$/.exec(line)?.[1].replace(/^~/, HOME);
  const [, from, to] = (/^cp -r (\S+) (\S+)$/.exec(line) ?? []).map((path) => path.replace(/^~/, HOME));
  const inner = to && (nodeAt(S, to)?.t === 'd' ? `${to}/${vfs.base(from)}` : to); // `cp -r` do složky, která už je, kopíruje dovnitř
  const ours = edited && nodeAt(S, edited)?.t === 'f' && lines(textOf(S, edited)).some((row) => !lines(text).includes(row));
  const alone = ours && !Object.entries(vps(S).fs).some(([path, { c }]) => path !== edited && c === textOf(S, edited));
  const folder = step.folder && nodeAt(S, step.folder)?.t === 'f' && line === `mkdir ${short(step.folder)}` ? step.folder : null;
  const path = (alone && edited) || folder || endangered(S, next, step)[0];
  if (!path) return null;
  const whole = inner && path.startsWith(`${inner}/`) ? inner : path;
  const sudo = sudoIn(S, vfs.parent(whole));
  return path === edited || step.spends?.includes(path) ? `${sudo}cp ${short(path)} ${short(vfs.spare(vps(S).fs, path))}` : moveAway(S, whole, sudo);
}
/** Ukázané řádky [příkaz, vysvětlení] tak, aby hráče nepřipravily o nic, co si na jejich cestu uložil. Každý se nejdřív zkusí na kopii světa. */
function careful(S, rows, step) {
  let world = S;
  return rows.map(([line, text = '']) => {
    const doomed = /^rm (?:-\w+ )?(\S+)$/.exec(line)?.[1].replace(/^~/, HOME);
    const saves = [];
    let next = tried(world, line);
    for (let save; (save = rescue(world, line, text, next, step)) && !saves.includes(save);) {
      if (doomed) {
        const aside = moveAway(world, doomed, sudoIn(world, vfs.parent(doomed)));
        world = tried(world, aside);
        return [aside, 'Je v tom i něco, co nikde jinde nemáš, takže to nemaž a jen přejmenuj.'];
      }
      saves.push(save);
      world = tried(world, save);
      next = tried(world, line);
    }
    world = next;
    return saves.length ? [[...saves, line].join(' && '), `V cestě máš vlastní soubor: ${saves[0].replace(/^sudo /, '').slice(0, 2)} ho nejdřív uklidí stranou a && pustí zbytek, jen když se to povede. ${text}`] : [line, text];
  });
}
/** Postup jen po řádek, na který je ještě brzo: zničil by teď hned jediný exemplář, nebo maže složku, i když ostatní cíle neplatí. Kdo vynechal zálohu, nesmí pod ní najít `rm`, jako by ji měl. */
function ready(S, rows, step) {
  const early = step.goals.filter(({ check }) => !check(S)).length > 1;
  const shown = careful(S, rows, step);
  for (const [at, [line]] of shown.entries()) {
    const after = tried(S, line);
    const only = endangered(S, after, step).find((path) => textOf(S, path) && !Object.values(vps(after).fs).some(({ c }) => c === textOf(S, path)));
    if (at && (only || (early && rows[at][0].startsWith('rm -r ')))) {
      const why = only ? `až bude bezpečné: teď by zničilo ${short(only)}, a to nikde jinde nemáš` : 'až bude hotové všechno před ním';
      return shown.slice(0, at).map(([code, text], n) => [code, n === at - 1 ? `${text} Pokračování se ukáže, ${why}.` : text]);
    }
  }
  return shown;
}
/** Příkazy v radě projdou stejnou zkouškou jako ukázané, každý ve světě po těch před ním. Editor sám nic nezničí, tam jde jen o to, jestli do něj má přijít ukázka. */
function guarded(S, step, text) {
  if (!text || S.shell.at(-1).host !== NAME) return text;
  const rows = [...text.matchAll(/`([^`]+)`/g)].map(([, line]) => [line, step.file?.[1] ?? step.help?.find(([code]) => code === line)?.[1]]);
  const shown = careful(S, rows.map(([line, sample]) => (/^(?:sudo )?nano /.test(line) && !sample ? ['true'] : [line, sample])), step);
  const safe = text.replace(/`[^`]+`/g, (whole) => { const [line] = shown.shift(); return line === 'true' ? whole : `\`${line}\``; });
  return safe === text ? text : `${safe} ${safe.includes(' && ') ? 'Část před `&&` napřed uklidí tvůj soubor, o který bys jinak přišel.' : 'Je v tom i něco, co nikde jinde nemáš, takže se to jen přejmenuje.'}`;
}
/** Napsal hráč v tomhle kroku, co krok ukazuje? Jinou cestou mohl uvidět nebo způsobit něco jiného, než co popisuje výklad. Krok smí platit i dřív než po posledním řádku. */
function followed(S, step) {
  const flat = (line) => line.trim().replace(/\s+/g, ' ').replace(/["']/g, '').replace(/ ?(?:&&|;) ?/g, '; ');
  const typed = `; ${String(S.course.typed ?? '').split('\n').filter((line) => step.stderr || !line.startsWith('! ')).map((line) => flat(line.replace(/^! /, ''))).join('; ')}; `; // kde příkaz nemá nic hlásit, tam řádek s hláškou neplatí
  const rows = step.command.split('\n').map((row) => `; ${flat(row)}; `);
  const end = rows.findLastIndex((row) => typed.endsWith(row));
  return end >= 0 && rows.slice(0, end).every((row) => typed.includes(row));
}
/** Co krok ukáže místo svého příkazu nebo postupu, když by hráč přišel o něco vlastního. */
function instead(S, step) {
  if (S.shell.at(-1).host !== NAME || (step.goals && !S.course.helped)) return null;
  if (step.goals) return { help: ready(S, step.rows?.(S) ?? step.help, step) };
  const command = careful(S, step.command.split('\n').map((line) => [line, step.file?.[1]]), step).map(([line]) => line).join('\n');
  const by = /^(?:sudo )?(mv|cp) /m.exec(command)?.[1];
  return command === step.command ? null : { command, parts: [[by, `${by === 'cp' ? 'schová kopii tvého souboru' : 'uklidí stranou tvůj soubor'}, o který bys jinak přišel`], ...(command.includes(' && ') ? [['&&', 'zbytek pustí, jen když se to povede']] : []), ...step.parts] };
}

/** Krok se `seen` platí, až když se hráč na výsledek i podíval. */
const checked = (lesson) => ({ ...lesson, steps: lesson.steps.map((step) => ({
  ...step, stands: step.stands ?? step.from, ...(step.command && { shows: [...(step.shows ?? []), (S) => followed(S, step)] }),
  ...(step.seen && { state: step.check, check: (S) => step.check(S) && step.seen(S) }),
  advice: (S, output) => (S.mode ? null : guarded(S, step, (step.seen && step.check(S) ? null : step.advice?.(S, output)) ?? refused(S, output) ?? rooted(S, output))), // v editoru se teprve píše a co už platí, to rada neopravuje
  instead: (S) => instead(S, step),
})) });
/** Nejdřív to, bez čeho se lekce dokončit nedá, i kdyby to chybělo až v některém z dalších kroků. Potom změna, která už platí a hráč si ji jen neověřil. */
function advice(S, step, output) {
  const refused = S.shell.at(-1).host !== NAME && (/'s password: $/.test(S.mode?.prompt ?? '') || /Permission denied \(publickey|Could not resolve hostname vps-01\b|Bad (?:owner|configuration)/.test(output));
  if (refused) return `Přihlášení na \`${NAME}\` se cestou rozbilo, klíč nebo nastavení SSH už nejsou jako na začátku, a heslo k účtu nemáš. Vrať se tlačítkem „Od začátku“.`;
  if (S.mode) return null;
  const ahead = LINUX_COURSE.lessons.find(({ id }) => id === S.course.lesson).steps.slice(S.course.step).filter((one) => one === step || !one.begin);
  const helpless = (one) => !member(one, 'deploy', 'sudo') || !userOf(vps(one).fs, 'deploy');
  if (helpless(S)) return `Účet \`deploy\` už není v \`${PASSWD}\` nebo ve skupině \`sudo\`, takže si správce nepůjčíš a zpátky to neopravíš. ${wayBack(S, helpless)}`;
  if (step.goals && S.shell.at(-1).host !== NAME && step.id === 'sam' && S.course.lesson !== 'kde-jsem') return `Tohle okno je odhlášené a stojí na notebooku. Na server tě vrátí \`ssh ${NAME}\`.`;
  const missing = gone(S, [`${HOME}/`, ...(step.from ? [`${step.from}/`] : []), ...ahead.flatMap(({ needs = [] }) => needs)], step.as);
  if (missing) return missing;
  const there = standsIn(S);
  if (step.from && there && there !== step.from && there !== step.stands && step.command.split('\n').includes(last(S).trim())) return `Příkaz je dobře, jen stojíš ve složce \`${there}\` a krok vychází z \`${step.from}\`. Dostaneš se tam přes \`cd ${step.from}\`.`;
  return step.state?.(S) && S.shell.at(-1).last === 0 ? `Tohle máš. Ještě si ověř, jak to dopadlo: \`${step.command.split('\n').at(-1)}\`.` : null;
}
const LATER = 'v lekcích není potřeba';
export const LINUX_COURSE = {
  id: 'linux', name: 'Linux', title: 'Linux na serveru', skill: 'linux', errors: ERRORS, logs: true,
  about: 'Vyznat se na serveru: najít a upravit soubor, rozumět právům, ukončit proces a rozjet službu.',
  overview: 'Server je simulovaný a jen tvůj. Ve hře na něm nic nerozbiješ, každá lekce začíná s čistým.', pretend: 'Server je jen jako, na skutečné soubory hra nesahá.',
  lessons: [l1, l2, l3, l4, l5, l6, l7].map(checked), advice: (S, step, output) => guarded(S, step, advice(S, step, output)), services, whole, commands, program, tick,
  missing: {
    addgroup: 'skupinu založí `sudo groupadd jméno`', adduser: 'účet založí `sudo useradd -m -s /bin/bash jméno`, do skupiny ho přidá `sudo usermod -aG skupina jméno`', userdel: 'mazání účtů simulátor neumí', deluser: 'mazání účtů simulátor neumí', groupdel: 'mazání skupin simulátor neumí',
    passwd: 'hesla účtů lekce nemění', su: 'pod jiným účtem pustí příkaz `sudo -u jméno příkaz`', ln: `odkazy ${LATER}`, umask: `výchozí práva ${LATER}`, file: 'druh souboru ukáže první znak v `ls -l`', which: `hledání programů ${LATER}`,
    apt: 'instalace programů do tohohle tématu nepatří', getent: 'účty a skupiny jsou v `/etc/passwd` a `/etc/group`', pidof: 'číslo procesu najde `pgrep jméno`', pstree: 'procesy ukáže `ps -ef`, rodič je ve sloupci PPID', locate: 'soubory hledá `find`', getfacl: `podrobnější práva ${LATER}`, setfacl: `podrobnější práva ${LATER}`, chsh: 'shell změní `sudo usermod -s`',
    ...Object.fromEntries(['diff', 'tar', 'gzip', 'zip', 'unzip', 'tree', 'realpath', 'readlink', 'whereis', 'fuser', 'dmesg', 'nl', 'xargs', 'watch', 'jobs', 'fg', 'bg', 'renice', 'last', 'who', 'w', 'lsblk', 'mount', 'install', 'shred', 'chattr', 'visudo', 'newgrp', 'groupmod', 'chage', 'loginctl', 'hostnamectl', 'timedatectl', 'crontab', 'wget', 'alias'].map((name) => [name, LATER])), nice: `priority procesů ${LATER}`, vim: 'soubory tu upravuje `nano`', vi: 'soubory tu upravuje `nano`',
  },
  sources: [
    ['file-hierarchy(7): co kam patří', ubuntu('file-hierarchy', 7)], ['path_resolution(7): cesty a práva', ubuntu('path_resolution', 7)], ['GNU coreutils: příkazy na soubory', 'https://www.gnu.org/software/coreutils/manual/html_node/index.html'], ['Bash: referenční příručka', 'https://www.gnu.org/software/bash/manual/html_node/index.html'],
    ['Ubuntu Server: správa uživatelů', 'https://documentation.ubuntu.com/server/how-to/security/user-management/'], ['passwd(5)', ubuntu('passwd', 5)], ['group(5)', ubuntu('group', 5)], ['sudo(8)', ubuntu('sudo', 8)],
    ['ps(1)', ubuntu('ps', 1)], ['signal(7)', ubuntu('signal', 7)], ['systemctl(1)', ubuntu('systemctl', 1)], ['systemd.service(5)', ubuntu('systemd.service', 5)], ['journalctl(1)', ubuntu('journalctl', 1)],
  ],
};
