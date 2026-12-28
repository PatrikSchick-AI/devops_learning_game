// Kurz SSH: devět lekcí. Krok má vysvětlení, příkaz s rozpisem, výklad výstupu a odkaz do manuálu přesně k věci.
// Hotový je podle stavu světa, ne podle opsaného textu. Úkol „Teď sám“ má jen podmínky a příkazy ukáže, až když si o ně hráč řekne.
import * as vfs from '../engine/fs.js';
import { HOME, SSH, addGitHub, addServer, allow, clientConfig, emptyWorld, entry, giveKey, know, newHostKey, note, runAgent } from '../engine/courseworld.js';
import { agentOf, harmless, rehearse, remember, settings, tunnels, windowsOf } from '../engine/openssh.js';
import { quoted } from '../engine/parse.js';
import { fingerprint, knownHosts, newBlob, parsePrivate, parsePublic, secret } from '../engine/sshkeys.js';
import { acceptsKey, authorized, keysFile, looseModes, methods, readConfig } from '../engine/sshd.js';

// ---------------------------------------------------------------- odkazy

const man = (page, anchor) => `https://man.openbsd.org/${page}${anchor ? `#${anchor}` : ''}`;
const GITHUB = 'https://docs.github.com/en/authentication';
const GITHUB_PRINTS = `${GITHUB}/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints`;
const COPY_ID = 'https://manpages.debian.org/bookworm/openssh-client/ssh-copy-id.1.en.html';

// ---------------------------------------------------------------- čtení světa

const KEY = `${SSH}/id_ed25519`;
const GIT_KEY = `${SSH}/id_github`;
const PASS = 'modra-ponozka';
const GIT_PASS = 'zelena-rukavice';
const IP = { 'vps-01': '203.0.113.11', 'vps-02': '203.0.113.12', 'vps-03': '203.0.113.13' };
const KNOWN = `${SSH}/known_hosts`;
const CONFIG = `${SSH}/config`;

const disk = (S) => S.hosts.notebook.fs;
const text = (S, name, path) => vfs.textAt(S.hosts[name].fs, path) ?? '';
const keyAt = (S, path) => parsePrivate(text(S, 'notebook', path));
const publicAt = (S, path) => parsePublic(text(S, 'notebook', `${path}.pub`));
/** Všechny soukromé klíče na notebooku: [{ path, blob, comment, lock }]. */
const keys = (S) => Object.keys(disk(S)).flatMap((path) => {
  const key = keyAt(S, path);
  return key ? [{ path, ...key }] : [];
});
const here = (S) => S.shell.at(-1).host;
const lessonNow = (S) => SSH_COURSE.lessons.find(({ id }) => id === S.course.lesson);
const saw = (S, fact) => S.facts[fact];
/** Vypsal si hráč tohle všechno? Fakta z výpisů drží jen řádky, které opravdu došly na obrazovku. */
const read = (S, fact, ...texts) => texts.length > 0 && texts.every((text) => text && saw(S, fact)?.includes(text));
/** Viděl hráč práva téhle položky? Stačí jakýkoliv výpis `ls -l`, klidně po částech. */
const sawMode = (S, name, path) => (saw(S, `mode:${name}:${path}`) ?? '').split('\n').some((row) => /^[dl-][rwxsStT-]{9}\s/.test(row) && ['.', '..', vfs.base(path)].includes(vfs.base(row.replace(/\/$/, '').split(/\s+/).at(-1))));
/** Vypsal si hráč otisk tohohle klíče, ze souboru nebo z agenta? */
const sawPrint = (S, blob) => Boolean(blob) && read(S, `print:${blob}`, fingerprint(blob));
/** Co se stalo až od začátku tohohle kroku. */
const since = (S, list) => S.course[list].filter(({ n }) => n > S.course.mark);
/** Účet, pod kterým se hráč hlásí. Co server řekne jinému uživateli, o hráčových klíčích nic neříká. */
const account = (host) => (host === 'github.com' ? 'git' : 'deploy');
/** Přihlášení z notebooku. Co se děje mezi dvěma servery, o notebooku a jeho klíčích nic neříká. */
const mine = (S, list, host) => since(S, list).filter((one) => one.host === host && one.from === 'notebook' && one.user === account(host));
const login = (S, host, fits = () => true) => mine(S, 'logins', host).some(fits);
/** Viděl hráč varování, že se klíč serveru změnil? */
const warned = (S, name) => read(S, `changed:${name}`, 'IDENTIFICATION', 'CHANGED');
/** Odmítnutí, ve kterém server nechtěl přesně tyhle klíče a nechce je ani teď. */
const refused = (S, host, fits = () => true) => mine(S, 'refusals', host).some((one) => one.blobs.every((blob) => !opens(S, host, blob)) && fits(one));
const remembers = (S, name, blob, file = KNOWN) => knownHosts(text(S, 'notebook', file)).some((one) => one.names.includes(IP[name] ?? name) && one.blob === blob);
const knows = (S, name) => remembers(S, name, S.hosts[name].hostKey);
const opens = (S, name, blob) => acceptsKey(S.hosts[name], account(name), blob);
/** Přihlásil by hráče příkaz `call` zrovna tímhle klíčem? Každé okno může mít jiného agenta a jinou složku, `cwd` složku určí. */
const passes = (S, name, blob, call, cwd) => windowsOf(S).some(({ shell: [frame] }) => {
  const way = rehearse(S, cwd ? { ...frame, cwd } : frame, call, blob);
  return way?.host.name === name && way.user === account(name) && way.blob === blob;
});
/** Přihlášení klíčem, které by prošlo i teď: server klíč pořád bere a stejný příkaz ze stejné složky ho pořád použije. */
const keyed = (S, name) => ({ how, blob, call, cwd }) => how !== 'password' && opens(S, name, blob) && passes(S, name, blob, call, cwd);
/** Odhlásil se hráč z tohohle serveru až v tomhle kroku? Druhé okno na něm klidně zůstane. Kdo odešel dřív, na serveru už není vůbec. */
const left = (S, name) => saw(S, `left:${name}`) > S.course.mark || !opened(S, name);
const opened = (S, name) => windowsOf(S).filter(({ shell }) => shell.some(({ host }) => host === name)).length;
/** Přihlásil se hráč v tomhle kroku a je na serveru? Příkaz na dálku ani -N terminál neotevřou a začátek řádku se s nimi nezmění. */
const inside = (S, name, fits = () => true) => opened(S, name) > 0 && login(S, name, (one) => one.shell && fits(one));
/** Okno, které je ještě někam připojené: shellem na serveru, nebo spojením, které jen drží tunel. */
const busyWindow = (S) => windowsOf(S).findIndex(({ shell, mode }) => mode?.type === 'hold' || shell.some(({ host }) => host !== 'notebook'));
/** Přihlášení, u kterého hráč napsal jen jméno a všechno ostatní doplnil config. */
const byName = (name) => ({ target, extra }) => target === name && !extra;
/** Notebook, jak ho vidí `ssh` spuštěné v tomhle okně. */
const notebook = (S, { cwd, env = {}, exported = [] } = S.shell[0]) => ({ S, fs: disk(S), user: 'dev', home: HOME, host: 'notebook', cwd, env, exported: new Set(exported) });
/** Klíče, které agent právě drží v tomhle okně. Null, když žádný agent neběží. */
const held = (S) => agentOf(notebook(S))?.keys ?? null;
/** Co z ~/.ssh/config platí pro daný cíl. */
const clientFor = (S, name) => settings(notebook(S), name, { options: {}, identities: [] });
/** Přihlásilo by teď samotné `ssh name` na ten server jedním z klíčů? Stačí v jednom okně. */
const leads = (S, name, own) => own.some(({ blob }) => passes(S, name, blob, { target: name }));
/** Vede zkratka na správný server a uživatele? */
const pointsTo = (S, name) => { const { conf } = clientFor(S, name); return conf?.hostname === IP[name] && conf.user === 'deploy'; };
const usesOnly = (S, name, path) => {
  const { conf } = clientFor(S, name);
  return conf?.identityfile[0] === path && conf.identitiesonly?.toLowerCase() === 'yes';
};
/** Nové přihlášení klíčem, které přišlo až po načtení zamčeného nastavení. */
const afterLock = (S, name) => { const { conf, loadedAt = Infinity } = S.hosts[name].sshd; return hardened(conf) && login(S, name, (one) => keyed(S, name)(one) && one.n > loadedAt); };
/** Na heslo se umí zeptat dva způsoby a zamčeno je, až když jsou vypnuté oba. */
const noPassword = (conf) => conf.passwordauthentication === 'no' && conf.kbdinteractiveauthentication === 'no';
const hardened = (conf) => noPassword(conf) && conf.permitrootlogin === 'no';
/** Klíč, jaký byl na začátku úkolu. */
const before = (S, path) => parsePrivate(vfs.textAt(S.course.backup?.hosts.notebook.fs ?? {}, path) ?? '')?.blob;
/** Klíč, který na téhle cestě ležel, když úkol začal. Přejmenování souboru z něj jiný klíč neudělá. */
const original = (S, path) => before(S, path) ?? keyAt(S, path)?.blob;
/** Kde všude na notebooku teď leží. Jméno souboru si hráč mohl změnit a kopií může mít víc, takže stačí, když jde použít kterákoliv. */
const placesOf = (S, path) => keys(S).filter(({ blob }) => blob === original(S, path)).map((one) => one.path).sort((a, b) => (b === path) - (a === path));
/** Příkaz, který řekne o jediný klíč, takže na nastavení zkratek nezáleží. */
const onlyKey = (name, path) => ({ target: `${account(name)}@${IP[name] ?? name}`, options: { identitiesonly: 'yes' }, identities: [path] });
/** Otevře klíč z téhle cesty server i teď? Nestačí, že ho server zná: `ssh` ho musí taky umět použít. */
const works = (S, path, name) => opens(S, name, original(S, path)) && placesOf(S, path).some((place) => passes(S, name, original(S, path), onlyKey(name, place)));
/** Server klíč zná a na disku pořád je, ale `ssh` ho nepoužije. */
function unusable(S, path, name) {
  const [place] = placesOf(S, path);
  if (!place || !opens(S, name, original(S, path)) || works(S, path, name)) return null;
  const { o, m } = disk(S)[place];
  const [why, fix] = o !== 'dev' ? ['patří jinému uživateli', 'sudo chown dev'] : !(m & 0o400) ? ['nesmíš číst ani ty', 'chmod 600'] : m & 0o077 ? ['může číst i někdo jiný', 'chmod 600'] : [];
  if (why) return repair(S, `Klíč \`${tilde(place)}\` ${why}, takže ho \`ssh\` nepoužije.`, ['Vrať mu práva', `${fix} ${tilde(place)}`]);
  return `Klíč \`${tilde(place)}\` ${name} pořád zná, ale \`ssh\` se s ním teď nepřihlásí. Proč, ti řekne samo: \`ssh -i ${tilde(place)} ${account(name)}@${IP[name] ?? name}\`.`;
}
// Co musí platit, aby seděl výklad ke kroku. Výpis je od příkazu, který krok dokončil.
const SILENT = (S, output) => !output.trim();
const NO_PASSWORD = /^(?![^]*password: )/i;
const NO_QUESTION = /^(?![^]*(passphrase for|password: |\(yes\/no))/i;
const ON_SERVER = (S) => here(S) === 'vps-01' && S.shell.at(-1).user === 'deploy';
/** Je na obrazovce celý řádek veřejného klíče, jak leží v souboru, a patří k soukromému? */
const wholePublic = (S, output) => Boolean(publicAt(S, KEY)) && publicAt(S, KEY).blob === keyAt(S, KEY)?.blob && output.includes(text(S, 'notebook', `${KEY}.pub`).trim());
/** Cesta tak, jak se píše do příkazu: s vlnovkou, a když je ve jméně mezera nebo jiný zvláštní znak, v uvozovkách. */
function tilde(path) {
  if (path === HOME) return '~';
  return path.startsWith(`${HOME}/`) ? `~/${quoted(path.slice(HOME.length + 1))}` : quoted(path);
}
const lastCommand = (S) => S.history.at(-1) ?? '';
/** Klíč, který na začátku úkolu ještě na notebooku nebyl. */
const fresh = (S, key) => Boolean(key) && !Object.values(S.course.backup?.hosts.notebook.fs ?? {}).some((node) => node.t === 'f' && parsePrivate(node.c)?.blob === key.blob);
const intact = (S, path) => Boolean(before(S, path)) && keyAt(S, path)?.blob === before(S, path) && publicAt(S, path)?.blob === before(S, path);

// ---------------------------------------------------------------- společné rady

const passOf = (key) => [PASS, GIT_PASS].find((one) => secret(one) === key?.lock);
/** Kterým klíčem se na server jde a proč ho ssh nepoužilo. */
function rightKey(S, name) {
  const fits = (world) => keys(world).find(({ path, blob }) => vfs.parent(path) === SSH && opens(world, name, blob)); // ztracený klíč v ~/zaloha se neradí
  const none = (world) => !fits(world);
  if (none(S)) return `Klíč, který server zná, už na notebooku není. ${wayBack(S, none)}`;
  const { path, lock } = fits(S);
  if (disk(S)[path].m & 0o077) return `Klíč \`${tilde(path)}\` ale může číst i někdo jiný, proto ho \`ssh\` nepoužilo. Vrať mu práva: \`chmod 600 ${tilde(path)}\`.`;
  const pass = passOf({ lock });
  return `Otevře ho klíč \`${tilde(path)}\`${pass ? `, heslo k němu je \`${pass}\`` : lock ? ' a heslo, které sis k němu zvolil sám' : ''}.`;
}
const PASSWORDS = { 'vps-01': 'vlak-mlha-42', 'vps-02': 'pes-okno-17', 'vps-03': 'most-sova-88' };
/** Hráč právě spletl heslo. Rada musí vědět, kdo se ptal a na co, jinak by tvrdila, že správné je přesně to, co hráč napsal. */
function slip(S, step) {
  const { kind, host, path, user } = S.course.missed ?? {};
  const asks = S.mode?.type === 'ask';
  if (kind === 'key') {
    // Vlastní heslo ke klíči kurz neprozradí, zná z něj jen otisk.
    const right = passOf(parsePrivate(text(S, host, path)));
    const which = right ? `Správné je u klíče \`${tilde(path)}\` heslo \`${right}\`.` : 'Platí to, které sis u klíče zvolil sám, ne to z textu kurzu. Jestli si ho nepamatuješ, vrátí lekci tlačítko „Od začátku“.';
    const next = !asks ? 'Pusť příkaz znovu.' : /password: $/i.test(S.mode.prompt) ? '`ssh` to s klíčem po třech pokusech vzdalo a teď se ptá na heslo účtu. Zruš to přes Ctrl+C a pusť příkaz znovu.' : 'Napiš ho znovu.';
    return `Heslo ke klíči nesedělo. ${which} Při psaní se neukazuje, takže překlep nepoznáš. ${next}`;
  }
  if (kind !== 'account') return null;
  const stop = asks ? 'Zruš to přes Ctrl+C a napiš' : 'Napiš';
  const known = S.hosts[host].accounts.deploy === secret(PASSWORDS[host]);
  if (user === 'deploy' && !known) return `Účet deploy na ${host} žádné heslo nemá, dovnitř se tam jde jen klíčem. ${rightKey(S, host)}${asks ? ' Dotaz zrušíš přes Ctrl+C.' : ''}`;
  if (step.to && host !== step.to) return `Heslo účtu nesedělo. Ptá se na něj ${host}, ale teď potřebuješ ${step.to}. ${stop} adresu \`${IP[step.to]}\`.`;
  if (user !== 'deploy') return `Heslo účtu nesedělo, protože se hlásíš jako \`${user}\`. Tvůj účet na serveru je \`deploy\`. ${stop} ho před adresu: \`deploy@${IP[host]}\`.`;
  return `Heslo účtu nesedělo. Správné je \`${PASSWORDS[host]}\`. Terminál ho při psaní neukazuje, ani hvězdičky. Po třech špatných pokusech to \`ssh\` vzdá a pustíš příkaz znovu.`;
}

/** Dostane se hráč na server ještě nějak? Oknem, které na něm má, klíčem z disku nebo z agenta, nebo heslem účtu. */
function reachable(S, name) {
  const host = S.hosts[name];
  const own = [...keys(S), ...Object.values(S.course.agents).flatMap((agent) => agent.keys)];
  return opened(S, name) > 0 || (host.sshd.active && (own.some(({ blob }) => opens(S, name, blob)) || (host.accounts.deploy !== null && methods(host).some((way) => way !== 'publickey'))));
}
/** Server, na který se hráč už nijak nedostane. Lekci pak nejde dohrát a musí se to dozvědět hned. */
const lost = (S) => Object.keys(S.hosts).find((name) => S.hosts[name].role === 'course' && !reachable(S, name));
/** Tlačítko, které slepou uličku opravdu spraví. Úkol znovu nepomůže, když byla `wrong` už na jeho začátku. */
const wayBack = (S, wrong) => (S.course.backup && !wrong(S.course.backup) ? 'Vrať se tlačítkem „Začít úkol znovu“.' : 'Vrať se tlačítkem „Od začátku“.');

/** Server, který notebook znal nebo na kterém hráč v téhle lekci už byl, a teď se na něj ssh ptá znovu. Kde se to hráč teprve učí, mluví krok sám. */
function forgotten(S) {
  if (S.mode?.kind !== 'host' || ['prvni-prihlaseni', 'zmeneny-klic'].includes(S.course.lesson)) return null;
  const name = S.mode.about?.host;
  const start = lessonNow(S).world(S.seed);
  const been = knows(start, name) || [...S.course.logins, ...S.course.refusals].some((one) => one.host === name && one.from === 'notebook');
  return been ? `Záznam o ${name} v known_hosts není, takže se \`ssh\` ptá jako při první návštěvě. Pravý otisk je \`${fingerprint(S.hosts[name].hostKey)}\`. Jestli sedí, napiš \`yes\`.` : null;
}
/** Soubory v ~/.ssh, které mají v tomhle kroku na notebooku být: co dala lekce a co hráč vyrobil v hotových krocích (`makes`). */
function expected(S) {
  const { world, steps } = lessonNow(S);
  const given = vfs.children(disk(world(S.seed)), SSH).map((name) => `${SSH}/${name}`);
  return [...given, ...steps.slice(0, S.course.step).flatMap(({ makes = [] }) => makes)].filter((path) => path !== KNOWN);
}
/**
 * Rada, která na notebooku něco přesouvá nebo otevírá: co se stalo a kroky `[co říct, příkaz, …]`. Dřív než ji hráč uvidí, zkusí se nanečisto.
 * Když některý příkaz neprojde nebo by něco zmizelo, a nepomůže ani otevřít ~/.ssh, zbývá tlačítko.
 */
function repair(S, what, ...steps) {
  const open = ['Do složky `~/.ssh` teď nejde zapisovat, tak ji otevři', 'chmod 700 ~/.ssh'];
  const way = [steps, [open, ...steps]].find((some) => harmless(S, some.flatMap(([, ...commands]) => commands)));
  if (!way) return `${what} Příkazem to tady nespravíš. Vrať se tlačítkem „Od začátku“.`;
  return [what, ...way.map(([say, ...commands]) => `${say}: ${commands.map((command) => `\`${command}\``).join(' a ')}.`)].join(' ');
}
/** Příkaz, kterým hráč uhne s tím, co na téhle cestě má. */
const makeRoom = (S, path) => `mv ${tilde(path)} ${tilde(vfs.spare(disk(S), path))}`;
/** Krok, který otevře zavřené složky na cestě k souboru. Do poslední se musí dát zapisovat, ostatními stačí projít. */
function openUp(S, place) {
  const way = [];
  for (let at = vfs.parent(place); at !== '/'; at = vfs.parent(at)) way.unshift(at);
  const shut = way.filter((at, i) => { const need = i === way.length - 1 ? 0o300 : 0o100; return at !== SSH && disk(S)[at]?.o === 'dev' && (disk(S)[at].m & need) !== need; });
  return shut.length ? [[shut.length > 1 ? 'Složky na cestě jsou zavřené, tak je otevři' : `Složka \`${tilde(shut[0])}\` je zavřená, tak ji otevři`, ...shut.map((at) => `chmod 700 ${tilde(at)}`)]] : [];
}
/** Krok, který uvolní místa pro to, co na ně patří. */
const clear = (S, ...paths) => { const taken = paths.filter((path) => disk(S)[path]); return taken.length ? [['Přejmenuj to, co je na jeho místě teď', ...taken.map((path) => makeRoom(S, path))]] : []; };
/** Soubory s tím, co v ~/.ssh chybí. Poznají se podle obsahu, jméno mohl hráč změnit. */
const elsewhere = (S, path, ours) => Object.keys(disk(S)).filter((at) => at !== path && /^\/(home\/dev|tmp)\//.test(at) && disk(S)[at].t === 'f' && ours(at));
/** Vrací se kopie: může to být záloha, kterou si hráč schoval schválně. */
const bringBack = (S, what, place, path) => repair(S, `${what} Najdeš to v \`${tilde(place)}\`.`, ...openUp(S, place), ...clear(S, path), ['Zkopíruj to zpátky', `cp ${tilde(place)} ${tilde(path)}`]);
/** Dotaz, tunel nebo editor, který hráč musí opustit, než napíše příkaz z rady. */
const pause = (S) => (S.mode ? `${S.mode.type === 'ask' ? 'Dotaz zruš' : S.mode.type === 'hold' ? 'Spojení ukonči' : 'Editor zavři'} přes ${S.mode.type === 'editor' ? 'Ctrl+X' : 'Ctrl+C'}. ` : '');
const noShortcuts = (world) => !/^\s*Host\s/im.test(text(world, 'notebook', CONFIG));
/** Kolik zkratek config má. Bez serveru z kurzu se nepočítá žádná: není to config z kurzu, ale jen soubor toho jména. */
const entries = (S, path) => (/^\s*HostName\s+203\.0\.113\./im.test(disk(S)[path].c) ? disk(S)[path].c.match(/^\s*Host\s/gim)?.length ?? 0 : 0);
/** Zkratky, se kterými kurz počítá, v ~/.ssh/config nejsou. */
function lostShortcuts(S) {
  if (!noShortcuts(S)) return null;
  const what = 'V `~/.ssh/config` na notebooku už nejsou zkratky, se kterými kurz počítá.';
  const [place] = elsewhere(S, CONFIG, (path) => entries(S, path)).sort((a, b) => entries(S, b) - entries(S, a));
  return place ? bringBack(S, what, place, CONFIG) : `${what} ${wayBack(S, noShortcuts)}`;
}
/** Klíč, který lekce potřebuje, na svém místě není. Když je na notebooku jinde, stačí ho přesunout, jinak pomůže jen tlačítko. */
function lostKey(S, path) {
  const given = keyAt(lessonNow(S).world(S.seed), path)?.blob;
  // Kopie druhého klíče na tomhle místě znamená, že ho hráč přepsal. Nový klíč ne, s tím se dá pokračovat.
  const twin = (world) => { const [one, other] = [path, path === KEY ? GIT_KEY : KEY].map((at) => keyAt(world, at)?.blob); return one === other && one !== given && (path === GIT_KEY || Boolean(given)); };
  if (keyAt(S, path) && !twin(S)) return null;
  // Klíč, který si hráč vyrobil sám, prozradí jeho veřejná polovina, začátek úkolu nebo GitHub, a když nic z toho není, tak jméno.
  const away = keys(S).filter((one) => ![KEY, GIT_KEY].includes(one.path));
  const added = path === GIT_KEY ? S.hosts['github.com']?.keys ?? [] : [];
  const blob = given ?? publicAt(S, path)?.blob ?? before(S, path) ?? (added.find((one) => away.some((key) => key.blob === one.blob)) ?? added[0])?.blob;
  const place = (away.find((one) => one.blob === blob) ?? (blob ? null : away.find((one) => vfs.base(one.path) === vfs.base(path))))?.path;
  if (place) {
    const folder = vfs.parent(place);
    const from = (one) => `${folder}/${vfs.base(one)}`;
    // Vrací se jen to, co do ~/.ssh patří a chybí tam. Cizí soubory zůstanou, kde jsou, a cizí config taky.
    const strays = [...new Set([path, `${path}.pub`, ...expected(S), KNOWN, `${KNOWN}.old`])].filter((one) => !disk(S)[one] && disk(S)[from(one)]?.t === 'f' && (one !== CONFIG || entries(S, from(one))));
    if (!disk(S)[SSH] && folder.startsWith(`${HOME}/`) && vfs.children(disk(S), folder).every((name) => strays.includes(`${SSH}/${name}`))) return repair(S, `Složka \`~/.ssh\` leží teď v \`${tilde(folder)}\`.`, ['Vrať ji', `mv ${tilde(folder)} ~/.ssh`]);
    const steps = openUp(S, place);
    if (!disk(S)[SSH]) steps.push(['Složka `~/.ssh` chybí, tak ji vyrob', 'mkdir ~/.ssh', 'chmod 700 ~/.ssh']);
    if (strays.length > 1 && strays.includes(path)) return repair(S, `Soubory ze složky \`~/.ssh\` leží teď v \`${tilde(folder)}\`.`, ...steps, ['Vrať je', `mv ${strays.map((one) => tilde(from(one))).join(' ')} ~/.ssh/`]);
    return repair(S, `Klíč \`${tilde(path)}\` leží teď v \`${tilde(place)}\`, ale kurz s ním počítá na původním místě.`, ...steps, ...clear(S, path), ['Vrať ho', `mv ${tilde(place)} ${tilde(path)}`]);
  }
  // Přejmenovaný celý pár, který ještě nikdo nezná: ví se o něm jen to, že vznikl v téhle lekci.
  if (!blob && misplaced(S, path)) return misplaced(S, path);
  return `Klíč \`${tilde(path)}\` na notebooku už není nebo ho nejde poznat, nejspíš sis ho smazal nebo přepsal. ${wayBack(S, (world) => !keyAt(world, path) || twin(world))}`;
}
/** Co si hráč v ~/.ssh na notebooku zavřel, přepsal nebo odklidil, a příkaz, který to vrátí. `writes` znamená, že se tam má i zapisovat. */
function wrecked(S, step, output, writes) {
  const fs = disk(S);
  const files = expected(S);
  if (!fs[SSH]) return files.length ? lostKey(S, KEY) : /No such file/.test(output) ? repair(S, 'Složka `~/.ssh` na notebooku není.', ['Vyrob ji', 'mkdir ~/.ssh', 'chmod 700 ~/.ssh']) : null;
  if (fs[SSH].t !== 'd') return `Místo složky \`~/.ssh\` je na notebooku soubor. ${wayBack(S, (world) => disk(world)[SSH]?.t !== 'd')}`;
  const there = [SSH, KNOWN, ...files, ...(step.makes ?? [])].filter((path) => fs[path]);
  const edits = /^\s*nano\b.*\.ssh/.test(lastCommand(S));
  const makes = (writes && !fs[KNOWN]) || (edits && !fs[CONFIG]) || /Saving key|Unable to save|mkstemp|Could not create/.test(output);
  const need = { [SSH]: makes ? 7 : 5, [KNOWN]: writes ? 6 : 4, [CONFIG]: edits ? 6 : 4 };
  const foreign = there.filter((path) => fs[path].o !== 'dev');
  const shut = there.filter((path) => ((fs[path].m >> 6) & (need[path] ?? 4)) !== (need[path] ?? 4));
  const names = (paths) => paths.map((path) => `\`${tilde(path)}\``).join(' a ');
  const what = writes ? 'Notebook si klíč serveru nemůže zapsat do `~/.ssh/known_hosts`' : 'K souborům ve složce `~/.ssh` se teď nedostaneš ty ani `ssh`';
  if (foreign.length) return repair(S, `${what}: jinému uživateli patří ${names(foreign)}.`, ['Vrať si to', `sudo chown dev ${foreign.map(tilde).join(' ')}`]);
  if (shut.length) return repair(S, `${what}: zavřená práva má ${names(shut)}.`, ['Vrať je', ...shut.map((path) => `chmod ${path === SSH ? 700 : 600} ${tilde(path)}`)]);
  const folder = there.find((path) => path !== SSH && fs[path].t === 'd');
  if (folder) return repair(S, `Na místě souboru \`${tilde(folder)}\` je složka.`, ['Přejmenuj ji', makeRoom(S, folder)]);
  // V úkolu si hráč klíče pojmenuje a uklidí, jak chce, takže tam se hlídá jen to, na co narazil příkaz.
  for (const path of [KEY, GIT_KEY].filter((one) => files.includes(one) && (!step.goals || output.includes(one)))) {
    const trouble = lostKey(S, path) ?? noPublic(S, path);
    if (trouble) return trouble;
  }
  return files.includes(CONFIG) && (!step.goals || /Could not resolve|Bad configuration/.test(output)) ? lostShortcuts(S) : null;
}
/** Kdy se na soubory v ~/.ssh dívat: příkaz na ně narazil, ssh se ptá na něco, na co nemuselo, nebo správný příkaz nic nezměnil. */
function sealed(S, step, output) {
  const unsaved = Object.keys(IP).some((name) => S.hosts[name] && login(S, name) && !knows(S, name));
  const writes = S.mode?.kind === 'host' || unsaved || output.includes('Failed to add the host');
  const hit = S.mode ? /password: $/.test(S.mode.prompt ?? '') || /not accessible/.test(output) : here(S) === 'notebook' && (/^\s*nano\b.*\.ssh/.test(lastCommand(S)) || /denied|directory|invalid format|not accessible|Could not resolve|Bad configuration|mkstemp|No identities|not a public key|Unable to save/i.test(output));
  if (!writes && !hit && !(S.course.tries && !S.mode)) return null;
  const said = wrecked(S, step, output, writes);
  return said && `${S.mode ? pause(S) : here(S) !== 'notebook' && !said.includes('tlačítkem') ? 'Nejdřív se odhlas přes `exit`, je to potíž na notebooku. ' : ''}${said}`;
}
/** Seznam klíčů na serveru je zavřený i pro server samotný, nebo na jeho místě leží něco jiného. */
function shutList(S, name) {
  const { fs } = S.hosts[name];
  const file = keysFile('deploy');
  const odd = (world) => { const at = world.hosts[name].fs; return (at[vfs.parent(file)]?.t ?? 'd') !== 'd' || at[file]?.t === 'd'; };
  if (odd(S)) return `Na ${name} není \`.ssh\` složka, nebo v ní není \`authorized_keys\` soubor, takže klíče nemá kam zapsat. ${wayBack(S, odd)}`;
  if (!fs[file] || vfs.readable(fs, file, 'deploy')) return null;
  return `Na ${name} je seznam klíčů zavřený tak, že si ho nepřečte ani server. Přihlas se tam heslem a vrať práva: \`chmod 700 ~/.ssh\` a \`chmod 600 ~/.ssh/authorized_keys\`.`;
}
/** Server hráčův klíč nemá, takže se jím nejde přihlásit, ať se příkaz opakuje kolikrát chce. */
const notThere = (S, name) => {
  const mine = keyAt(S, KEY)?.blob;
  return shutList(S, name) ?? (mine && !authorized(S.hosts[name], 'deploy').some(({ blob }) => blob === mine) ? `Klíč z notebooku ${name} v seznamu nemá, protože se jeden z nich mezitím změnil. ${here(S) === 'notebook' ? 'Nahraj' : 'Odhlas se přes \`exit\` a nahraj'} ho z notebooku znovu: \`ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@${IP[name]}\`.` : null);
};

/** Hráč se hlásí jako někdo jiný, nejčastěji zapomněl napsat uživatele. Klíč ani heslo mu pak nepomůžou. */
function stranger(S, output) {
  const [, name, address] = /^([\w-]+)@([\w.-]+): Permission denied/m.exec(output) ?? [];
  const user = S.mode?.about?.user ?? (S.mode ? null : name);
  const host = S.mode?.about?.host ?? Object.keys(S.hosts).find((one) => one === address || S.hosts[one].ip === address);
  if (!user || !host || user === account(host) || here(S) !== 'notebook') return null;
  if (user === 'root' && ['zabezpeceni', 'ztraceny-notebook'].includes(S.course.lesson)) return null; // tam si hráč zkouší, že root neprojde
  return `Hlásíš se jako \`${user}\`, ale ${host === 'github.com' ? 'na GitHub se chodí jako `git`' : 'tvůj účet na serveru je `deploy`'}.${user === 'dev' ? ' Když uživatele nenapíšeš, vezme `ssh` jméno z notebooku.' : ''} ${S.mode ? 'Zruš to přes Ctrl+C a napiš' : 'Napiš'} \`${account(host)}@${IP[host] ?? host}\`.`;
}

/** Rady, které platí v každém kroku a mají přednost před jeho vlastní. */
function advice(S, step, output) {
  const name = lost(S);
  if (name) return `Na ${name} už se nedostaneš: ${S.hosts[name].sshd.active ? 'žádný tvůj klíč ho neotevře, heslem to nejde' : 'služba ssh tam po restartu s chybou neběží'} a nikde na něm nejsi přihlášený. ${wayBack(S, lost)}`;
  const from = S.shell.findLast(({ host }) => host !== here(S))?.host;
  const detour = from && from !== 'notebook' ? `Na ${here(S)} ses přihlásil z ${from}, ne z notebooku. Notebook o tom spojení nic neví a klíč serveru si nezapsal. Vrať se přes \`exit\` až na \`dev@notebook\` a přihlas se odtamtud.` : null;
  const alias = here(S) !== 'notebook' && /Could not resolve hostname (vps-\d+)/.exec(output)?.[1];
  if (alias) return `Zkratku \`${alias}\` má v ~/.ssh/config jen notebook a ty jsi na ${here(S)}. Odhlas se přes \`exit\` a zkus to odtamtud.`;
  return detour ?? blocked(S, step, output) ?? sealed(S, step, output) ?? slip(S, step) ?? stranger(S, output) ?? forgotten(S);
}

/** Přihlášení prošlo, ale terminál na serveru se neotevřel. */
const noShell = (S, name) => {
  const last = since(S, 'logins').findLast(({ host, target }) => host === name && target);
  return last && !last.shell && here(S) !== name ? 'Přihlášení prošlo, ale na serveru nejsi. Za cílem byl ještě příkaz, nebo volba `-N`, a pak se terminál na serveru neotevře. Pusť `ssh` jen s cílem.' : null;
};
/** Klíč server odmítl a teď chce heslo účtu. Tím je dokázáno, co krok chtěl. */
const keyRefused = (S, name) => (/password: $/i.test(S.mode?.prompt ?? '') && refused(S, name) ? 'Server klíč odmítl, proto se teď ptá na heslo účtu. Víc vědět nepotřebuješ, dotaz zruš přes Ctrl+C.' : null);
/** Klíč vyrobený v téhle lekci na jiné cestě, než kde s ním kurz počítá. Kdo na dotaz po cestě napíše jen jméno, dostane ho tam, kde zrovna stojí. */
function misplaced(S, path) {
  if (keyAt(S, path)) return null;
  const known = [...keys(lessonNow(S).world(S.seed)), ...keys(S).filter((one) => [KEY, GIT_KEY].includes(one.path))].map(({ blob }) => blob);
  const key = keys(S).find((one) => !known.includes(one.blob) && (!S.course.backup || fresh(S, one)));
  if (!key) return null;
  const halves = ['', '.pub'].filter((end) => disk(S)[key.path + end]);
  return repair(S, `Nový klíč leží v \`${tilde(key.path)}\`, ale patří do \`${tilde(path)}\`.${vfs.parent(key.path) === SSH ? '' : ' Nejspíš v cestě chyběla složka.'}`,
    ...openUp(S, key.path), ...clear(S, ...halves.map((end) => path + end)), [halves.length > 1 ? 'Přesuň obě poloviny' : 'Přesuň ho', ...(vfs.base(key.path) === vfs.base(path) ? [`mv ${halves.map((end) => tilde(key.path + end)).join(' ')} ~/.ssh/`] : halves.map((end) => `mv ${tilde(key.path + end)} ${tilde(path + end)}`))]);
}
/** Soukromý klíč na místě je, ale jeho veřejná polovina ne. */
function noPublic(S, path) {
  if (!keyAt(S, path) || publicAt(S, path)?.blob === keyAt(S, path).blob) return null;
  const pub = `${path}.pub`;
  const node = disk(S)[pub];
  const steps = [];
  if (disk(S)[path].m & 0o077) steps.push(['Soukromý klíč může číst i někdo jiný, takže mu nejdřív vrať práva', `chmod 600 ${tilde(path)}`]);
  const other = node && (node.t === 'd' || node.c.trim() || !vfs.can(node, 'dev', 2));
  if (other) steps.push([`Přejmenuj ${node.t === 'd' ? 'ji' : 'ho'}`, makeRoom(S, pub)]);
  return repair(S, other ? `Na místě veřejného klíče je ${node.t === 'd' ? 'složka' : 'soubor, který k soukromému nepatří'}.` : 'Soukromý klíč máš, ale jeho veřejná polovina chybí.',
    ...steps, [other ? 'Správnou polovinu pak vyrob ze soukromého klíče' : 'Vyrob ji znovu ze soukromého klíče', `ssh-keygen -y -f ${tilde(path)} > ${tilde(pub)}`]);
}
/** Příkaz narazil na soubor nebo složku, které jsou v cestě nebo mají špatná práva. */
function blocked(S, step, output) {
  const cwd = S.shell.at(-1).cwd;
  if (here(S) !== 'notebook') return null;
  const old = /unlink (.+): Is a directory/.exec(output)?.[1];
  if (old && disk(S)[old]) return repair(S, `Na místě zálohy \`${tilde(old)}\` je složka, takže se soubor nezměnil.`, ['Přejmenuj ji', makeRoom(S, old)]) + ' Pak pusť příkaz znovu.';
  const loose = /Permissions \d+ for '(.+)' are too open/.exec(output)?.[1];
  if (loose && keyAt(S, vfs.resolve(cwd, loose))) return pause(S) + repair(S, 'Soukromý klíč může číst i někdo jiný, takže ho `ssh` odmítlo použít.', ['Vrať mu práva', `chmod 600 ${tilde(vfs.resolve(cwd, loose))}`]);
  // Na dotaz po cestě se vlnovka nerozbalí, takže rada musí dát cestu celou.
  const again = `Pusť příkaz znovu a jako cestu napiš \`${step.makes?.[0] ?? `${SSH}/novy_klic`}\`.`;
  const [, name, why] = /Saving key "(.+)" failed: (Is a directory|Permission denied)/.exec(output) ?? [];
  const into = name && vfs.resolve(cwd, name);
  if (why === 'Is a directory' && !step.makes?.includes(into)) return `Cesta \`${name}\` je složka, ale klíč je soubor a potřebuje jméno. ${again}`;
  if (why === 'Permission denied' && disk(S)[into]) return repair(S, `Do souboru \`${tilde(into)}\` nesmíš psát, takže se nezměnil.`, ['Vrať si ho', disk(S)[into].o === 'dev' ? `chmod 600 ${tilde(into)}` : `sudo chown dev ${tilde(into)}`]);
  if (why === 'Permission denied' && vfs.parent(into) !== SSH) return openUp(S, into).length ? repair(S, `Klíč se do \`${tilde(into)}\` neuložil.`, ...openUp(S, into)) + ' Pak pusť příkaz znovu.' : `Do složky \`${vfs.parent(into)}\` nesmíš zapisovat, klíče patří do tvé \`~/.ssh\`. ${again}`;
  const [, taken] = /^(.+) already exists\.$/m.exec(output) ?? [];
  const path = taken && vfs.resolve(cwd, taken);
  if (!path || !disk(S)[path] || !step.makes?.includes(path) || keyAt(S, path)?.lock) return null;
  const aside = vfs.spare(disk(S), path, ['', '.pub']);
  // Veřejná polovina první: na soukromou se ssh-keygen ptá, veřejnou by přepsal bez řeči, kdyby hráč pustil příkaz už po prvním přejmenování.
  return repair(S, `Na místě \`${tilde(path)}\` už něco máš a přepsáním bys o to přišel napořád.${S.mode ? ' Na dotaz odpověz `n`.' : ''}`, ['Přejmenuj to', ...['.pub', ''].filter((end) => disk(S)[path + end]).map((end) => `mv ${tilde(path + end)} ${tilde(aside + end)}`)]) + ' Pak pusť příkaz znovu.';
}
/** Hráč u scp právě zapomněl dvojtečku. */
const noColon = (S, name) => (new RegExp(`^\\s*scp\\s.*\\s${name}\\s*$`).test(lastCommand(S)) ? `Zapomněl jsi dvojtečku za jménem serveru, takže vznikla kopie jménem ${name} u tebe na notebooku. Správně je \`${name}:\` a za ní cesta.` : null);

/** Co brání tomu, aby nastavení sshd platilo, a z výpisů to není vidět. */
function sshdTrouble(S, name) {
  const host = S.hosts[name];
  const { conf } = readConfig(host);
  if (!host.sshd.active) return 'Služba ssh neběží: restart ji s chybou v nastavení zastavil. Spojení na serveru ještě máš, tak ho nezavírej, soubor oprav a pusť `sudo systemctl restart ssh`.';
  if (hardened(conf)) return null;
  // Vadí jen soubor s nastavením, který měl platit a kvůli jménu neplatí. Vedle vlastního souboru .conf je to záloha a ta je v pořádku.
  const folder = vfs.parent(DROP);
  const files = vfs.children(host.fs, folder);
  const named = (file) => `${file.split('.')[0]}.conf`;
  const own = files.some((file) => file.endsWith('.conf') && `${folder}/${file}` !== CLOUD);
  const skipped = files.find((file) => !/^\.|\.conf$/.test(file) && !files.includes(named(file)) && /^\s*(Password|KbdInteractive|PermitRoot)\S*\s+no\b/im.test(vfs.textAt(host.fs, `${folder}/${file}`) ?? ''));
  if (skipped && !own) return `Soubor \`${skipped}\` server přeskakuje, ze složky \`sshd_config.d\` načítá jen soubory s koncovkou \`.conf\`. Přejmenuj ho: \`sudo mv ${quoted(`${folder}/${skipped}`)} ${quoted(`${folder}/${named(skipped)}`)}\`.`;
  return conf.passwordauthentication === 'no' && !noPassword(conf) ? SIDE_DOOR : null;
}

/** Uhne s tím, co má hráč na místě, které potřebuje úkol, ať je to soubor nebo složka s obsahem. Nic nepřepíše a vrátí nové jméno. */
function setAside(S, path, ends = ['']) {
  const there = ends.filter((end) => disk(S)[path + end]);
  if (!there.length) return null;
  const aside = vfs.spare(disk(S), path, ends);
  for (const end of there) vfs.move(disk(S), path + end, aside + end, 'root');
  return aside;
}

/**
 * Vrátí servery do stavu ze začátku lekce, i se záznamem v known_hosts. Kdo si úkol připravil cestou, by v něm jinak neměl co dělat,
 * a kdo si něco smazal dřív, by ho neměl jak splnit.
 */
function asAtStart(S, lesson, ...names) {
  const start = lesson.world(S.seed);
  const rows = (world, name, wanted) => text(world, 'notebook', KNOWN).split('\n').filter((line) => line && Boolean(knownHosts(line)[0]?.names.includes(IP[name])) === wanted);
  const look = (world, name) => JSON.stringify([world.hosts[name].fs, world.hosts[name].sshd.active, world.hosts[name].sshd.conf, rows(world, name, true)]);
  const changed = names.filter((name) => look(S, name) !== look(start, name));
  // Kde má být složka .ssh a soubor known_hosts, tam může mít hráč něco jiného. O obsah nepřijde.
  const moved = changed.length ? [[SSH, 'd'], [KNOWN, 'f']].filter(([path, type]) => disk(S)[path] && disk(S)[path].t !== type).map(([path]) => ` Co jsi měl místo \`${tilde(path)}\`, je teď v \`${tilde(setAside(S, path))}\`.`) : [];
  for (const name of changed) {
    S.hosts[name] = start.hosts[name];
    const kept = rows(S, name, false);
    kept.splice(Math.max(0, text(start, 'notebook', KNOWN).split('\n').indexOf(rows(start, name, true)[0])), 0, ...rows(start, name, true));
    disk(S)[SSH] ??= vfs.dir('dev', 0o700);
    disk(S)[KNOWN] = vfs.file(kept.map((line) => `${line}\n`).join(''), 'dev', 0o644);
  }
  // Poznámky a soubory, se kterými úkol počítá, když je hráč cestou smazal.
  for (const [path, file] of Object.entries(disk(start))) if (vfs.parent(path) === HOME && file.t !== 'd') disk(S)[path] ??= file;
  return changed.length ? `Kurz vrátil ${changed.join(' a ')} do stavu ze začátku lekce, i se záznamem v known_hosts. Další krok s ním počítá.${moved.join('')}` : null;
}

// ---------------------------------------------------------------- lekce 1

const L1_PASSWORD = { 'vps-01': PASSWORDS['vps-01'], 'vps-02': PASSWORDS['vps-02'] };
const l1 = {
  id: 'prvni-prihlaseni', title: 'První přihlášení', about: 'Klient a server, port 22, otisk serveru a soubor known_hosts.',
  setup: 'Sedíš u svého notebooku. Pronajal sis server vps-01 a od poskytovatele máš v souboru poznamky.txt jeho adresu, uživatele, heslo a otisk.',
  world(seed) {
    const S = emptyWorld(seed);
    for (const [name, password] of Object.entries(L1_PASSWORD)) addServer(S, name, Number(IP[name].slice(-2)), { passwords: { deploy: password } });
    note(S, 'poznamky.txt', `Údaje z administrace u poskytovatele\n\n${Object.keys(L1_PASSWORD).map((name) => `${name}\n  adresa:   ${IP[name]}\n  uživatel: deploy\n  heslo:    ${L1_PASSWORD[name]}\n  otisk:    ${fingerprint(S.hosts[name].hostKey)}\n`).join('\n')}`);
    return S;
  },
  steps: [
    {
      id: 'udaje', title: 'Zjisti, kam se připojuješ', on: 'notebook',
      why: 'SSH (Secure Shell) je šifrované spojení na cizí počítač, po kterém k tobě chodí jeho terminál. Program `ssh` na tvém notebooku je klient, na druhé straně poslouchá server jménem `sshd`, normálně na portu 22. Potřebuješ znát adresu stroje a jméno uživatele, za kterého se tam přihlásíš.',
      command: 'cat poznamky.txt', parts: [['cat', 'vypíše obsah souboru'], ['poznamky.txt', 'soubor s údaji od poskytovatele, leží v tvé domovské složce']],
      check: (S) => read(S, `read:notebook:${HOME}/poznamky.txt`, IP['vps-01'], L1_PASSWORD['vps-01'], fingerprint(S.hosts['vps-01'].hostKey)), shows: ['adresa:', 'uživatel:', 'heslo:', 'otisk:'], done: 'máš na obrazovce adresu, heslo i otisk serveru vps-01',
      result: 'U každého serveru jsou čtyři věci. Adresa říká kam, uživatel za koho a heslo je tvůj důkaz, že jsi to ty. Otisk je důkaz obráceným směrem: podle něj za chvíli poznáš, že mluvíš opravdu se svým serverem.',
      link: ['RFC 4251: jak je SSH postavené', 'https://www.rfc-editor.org/rfc/rfc4251.html'],
    },
    {
      id: 'zavolej', title: 'Zavolej server', on: 'notebook',
      why: 'Cíl se píše jako uživatel, zavináč a adresa. Port psát nemusíš, 22 je výchozí. Než se tě kdokoliv zeptá na heslo, prokáže se nejdřív server svým klíčem a `ssh` ti ukáže jeho otisk.',
      command: `ssh deploy@${IP['vps-01']}`, parts: [['ssh', 'klient, který spojení naváže'], ['deploy', 'uživatel na serveru, ne ten tvůj na notebooku'], [IP['vps-01'], 'adresa serveru z poznámek']],
      check: (S) => (S.mode?.kind === 'host' && S.mode.about?.host === 'vps-01' && S.mode.about.user === 'deploy') || knows(S, 'vps-01'), shows: ["can't be established", 'ED25519 key fingerprint is:'], done: 'server odpověděl a `ssh` se ptá, jestli mu věříš',
      result: '`The authenticity of host … can\'t be established` není chyba. Jen říká, že s tímhle serverem mluvíš poprvé a `ssh` nemá jeho klíč s čím porovnat. Řádek `ED25519 key fingerprint is:` je otisk, tedy krátký součet z klíče, kterým se server prokázal.',
      link: ['ssh(1): ověřování klíče serveru', man('ssh', 'VERIFYING_HOST_KEYS')],
      advice: (S, output) => (/timed out/.test(output) ? `Na téhle adrese nikdo neodpovídá, nejspíš překlep. Má tam být \`${IP['vps-01']}\`.` : S.mode?.kind === 'host' ? `Ozval se jiný server, než chce tenhle krok. Zruš to přes Ctrl+C a zavolej \`deploy@${IP['vps-01']}\`.` : null),
    },
    {
      id: 'otisk', title: 'Porovnej otisk a potvrď ho', on: 'notebook',
      why: 'Tohle je jediná chvíle, kdy si server ověřuješ ručně. Porovnej otisk v terminálu s tím z poznámek: ten přišel jinou cestou, takže by ho útočník uprostřed musel podvrhnout i tam. Když sedí, napiš `yes`. Kdybys odpověděl naslepo, mohl bys za chvíli poslat heslo někomu cizímu.',
      command: 'yes', parts: [['yes', 'ano, otisk sedí; klíč serveru si zapamatuj']],
      then: ['Místo `yes` můžeš do dotazu vložit rovnou celý otisk z poznámek. `ssh` ho porovná za tebe a pustí tě dál, jen když sedí.'],
      check: (S) => knows(S, 'vps-01'), shows: ['Permanently added', /deploy@\S+ password: $/], done: 'notebook si klíč serveru vps-01 zapamatoval',
      result: '`Permanently added` znamená, že si notebook klíč serveru uložil. Příště ho porovná sám a už se ptát nebude. Hned potom se server zeptal na heslo účtu deploy.',
      link: ['ssh_config(5): StrictHostKeyChecking', man('ssh_config', 'StrictHostKeyChecking')],
      advice: (S, output) => (/Host key verification failed/.test(output) ? `Odpověděl jsi, že serveru nevěříš, takže \`ssh\` skončilo a nic neposlalo. Pusť znovu \`ssh deploy@${IP['vps-01']}\`, porovnej otisk s poznámkami a potvrď ho.` : S.mode ? null : `Dotaz už na obrazovce není. Vyvoláš ho znovu příkazem \`ssh deploy@${IP['vps-01']}\`.`),
    },
    {
      id: 'heslo', title: 'Přihlas se heslem', to: 'vps-01',
      why: 'Teď se prokazuješ ty. Heslo z poznámek napiš a potvrď Enterem. Při psaní se neukáže nic, ani hvězdičky, aby kolemjdoucí neviděl ani jeho délku. Putuje už zašifrovaným spojením.',
      command: L1_PASSWORD['vps-01'], parts: [[L1_PASSWORD['vps-01'], 'heslo uživatele deploy na vps-01, najdeš ho v poznámkách']],
      check: (S) => opened(S, 'vps-01') > 0, shows: [ON_SERVER], done: 'jsi přihlášený na vps-01',
      result: 'Změnil se začátek řádku: místo `dev@notebook` tam je `deploy@vps-01`. Všechno, co teď napíšeš, se děje na serveru. Na tenhle začátek se dívej vždycky, než pustíš něco nebezpečného.',
      link: ['ssh(1): způsoby přihlášení', man('ssh', 'AUTHENTICATION')],
      advice: (S) => noShell(S, 'vps-01') ?? (S.mode ? null : `Dotaz na heslo zmizel. Pusť znovu \`ssh deploy@${IP['vps-01']}\`.`),
    },
    {
      id: 'zdroj', title: 'Podívej se, odkud se otisk bere', on: 'vps-01',
      why: 'Každý server má vlastní pár klíčů ve složce `/etc/ssh`, vyrobí se při instalaci. Otisk je součet z jeho veřejné části, takže si ho můžeš spočítat přímo na serveru. Přesně tohle dělá poskytovatel, když ti otisk ukazuje v administraci.',
      command: 'ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub', parts: [['ssh-keygen', 'nástroj na klíče, umí je i vypsat'], ['-l', 'ukaž otisk, nic nevyráběj'], ['-f', 'z tohohle souboru'], ['/etc/ssh/ssh_host_ed25519_key.pub', 'veřejný klíč serveru']],
      check: (S) => ['.pub', ''].some((end) => read(S, `print:vps-01:/etc/ssh/ssh_host_ed25519_key${end}`, fingerprint(S.hosts['vps-01'].hostKey))), shows: ['256 SHA256:', ' root@vps-01 (ED25519)'], done: 'vypsal sis otisk klíče serveru přímo na serveru',
      result: 'Je to ten samý otisk, který jsi před chvílí potvrzoval. Číslo 256 je velikost klíče v bitech, `SHA256:` způsob výpočtu, `root@vps-01` jen poznámka a `ED25519` druh klíče.',
      link: ['ssh-keygen(1): volba -l', man('ssh-keygen', 'l')],
      advice: (S, output) => (/not a public key file|Permission denied/.test(output) ? 'Potřebuješ soubor s koncovkou `.pub`. Ten bez ní je soukromý klíč serveru a přečte ho jen root.' : null),
    },
    {
      id: 'odhlas', title: 'Odhlas se',
      why: 'Spojení se ukončuje stejně jako každý shell. Zavřít okno by fungovalo taky, ale takhle vidíš, že ses vrátil na svůj notebook.',
      command: 'exit', parts: [['exit', 'ukončí shell na serveru a s ním i spojení; stejně funguje Ctrl+D']],
      check: (S) => here(S) === 'notebook' && left(S, 'vps-01') && !S.mode, shows: [`Connection to ${IP['vps-01']} closed`], done: 'začátek řádku je zase dev@notebook',
      result: '`Connection to 203.0.113.11 closed` potvrzuje, že spojení skončilo. Server běží dál, jen na něm už nejsi.',
      link: ['ssh(1): kdy spojení končí', man('ssh', 'AUTHENTICATION')],
    },
    {
      id: 'known-hosts', title: 'Najdi, kam si notebook server zapsal', on: 'notebook',
      why: 'Klíče serverů, kterým jsi řekl `yes`, leží v souboru `~/.ssh/known_hosts` na tvém notebooku. Je to obyčejný text, na každém řádku jeden klíč serveru. Skutečný server jich mívá víc druhů, takže po přihlášení může mít i tři řádky. Vlnovka `~` je zkratka pro tvoji domovskou složku.',
      command: 'cat ~/.ssh/known_hosts', parts: [['~/.ssh', 'složka, kde má SSH všechno, co patří tobě'], ['known_hosts', 'seznam serverů, které už znáš']],
      check: (S) => read(S, `read:notebook:${SSH}/known_hosts`, S.hosts['vps-01'].hostKey), shows: [/^203\.0\.113\.11 ssh-ed25519 /m], done: 'vidíš v known_hosts řádek serveru vps-01',
      result: 'Řádek má tři části: adresu serveru, druh klíče a celý jeho veřejný klíč. Není tajný. Debian a Ubuntu tady adresu často schovávají, pak řádek začíná `|1|` a jméno v něm nepřečteš. Funguje to stejně.',
      link: ['sshd(8): formát known_hosts', man('sshd', 'SSH_KNOWN_HOSTS_FILE_FORMAT')],
      advice: (S) => (knows(S, 'vps-01') ? null : `Záznam o vps-01 v souboru už není. Zapíše se znovu při přihlášení: \`ssh deploy@${IP['vps-01']}\`, potvrď otisk, napiš heslo a vrať se přes \`exit\`.`),
    },
    {
      id: 'podruhe', title: 'Přihlas se podruhé', on: 'notebook', to: 'vps-01',
      why: 'Vyzkoušej, co se změnilo. Notebook teď klíč serveru zná, takže ho porovná sám. Kdyby neseděl, spojení by odmítl a hlasitě se ozval. To uvidíš v lekci 6.',
      command: `ssh deploy@${IP['vps-01']}`, parts: [['ssh', 'stejný příkaz jako poprvé'], [`deploy@${IP['vps-01']}`, 'stejný uživatel a server']],
      then: [`Heslo je pořád \`${L1_PASSWORD['vps-01']}\`.`],
      check: (S) => inside(S, 'vps-01', ({ added }) => !added), shows: ["'s password: "], done: 'jsi zase na vps-01 a na otisk se nikdo neptal',
      result: 'Dotaz na otisk zmizel, zůstalo jen heslo. Toho se zbavíš v další lekci, až budeš mít vlastní klíč.',
      link: ['ssh_config(5): UserKnownHostsFile', man('ssh_config', 'UserKnownHostsFile')],
      advice: (S) => noShell(S, 'vps-01') ?? (inside(S, 'vps-01') ? 'Dovnitř ses dostal, ale notebook klíč serveru neznal a teprve teď si ho zapsal. Odhlas se přes `exit` a přihlas se ještě jednou, dotaz na otisk už nepřijde.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: druhý server', to: 'vps-02', begin: (S) => asAtStart(S, l1, 'vps-02'),
      why: 'Přikoupil sis vps-02. Údaje k němu jsou ve stejných poznámkách. Přihlas se na něj poprvé tak, jak se to má dělat, a pak se vrať na notebook.',
      goals: [
        { text: 'Notebook zná klíč serveru vps-02.', check: (S) => knows(S, 'vps-02') },
        { text: 'Přihlásil ses na vps-02 jako deploy.', check: (S) => login(S, 'vps-02', ({ user }) => user === 'deploy') },
        { text: 'Jsi zpátky na notebooku a žádné spojení nezůstalo otevřené.', check: (S) => busyWindow(S) < 0 && login(S, 'vps-02') },
      ],
      help: [['exit', 'Jestli jsi ještě na vps-01, nejdřív se odhlas.'], ['cat poznamky.txt', 'Najdi adresu, heslo a otisk serveru vps-02.'], [`ssh deploy@${IP['vps-02']}`, 'Porovnej otisk s poznámkami a odpověz yes.'], [L1_PASSWORD['vps-02'], 'Heslo k účtu deploy na vps-02.'], ['exit', 'Zpátky na notebook.']],
      shows: [(S) => knows(S, 'vps-01')],
      result: 'Druhý server má jiný klíč, a tedy i jiný otisk. V known_hosts teď máš klíče obou serverů a každý hlídá ten svůj.',
      link: ['ssh(1): ověřování klíče serveru', man('ssh', 'VERIFYING_HOST_KEYS')],
      advice: (S) => (login(S, 'vps-02') && !S.mode?.prompt && busyWindow(S) >= 0 ? `V okně ${busyWindow(S) + 1} je spojení pořád otevřené. Shell na serveru ukončíš přes \`exit\`, spojení, které jen drží okno, přes Ctrl+C.` : null),
    },
  ],
  summary: ['Server se prokazuje první, svým klíčem. Ty ho ověříš jednou podle otisku získaného jinou cestou.', 'Ověřené servery si notebook pamatuje v ~/.ssh/known_hosts.', 'Začátek řádku v terminálu říká, na kterém stroji právě jsi.'],
};

// ---------------------------------------------------------------- lekce 2

const l2 = {
  id: 'vlastni-klice', title: 'Vlastní klíče', about: 'ssh-keygen, soukromý a veřejný soubor, heslo ke klíči a otisk.',
  setup: 'Jsi na notebooku. Server vps-01 už znáš, ale svůj vlastní klíč ještě nemáš. V téhle lekci na žádný server nejdeš.',
  world(seed) {
    const S = emptyWorld(seed);
    addServer(S, 'vps-01', 11, { passwords: { deploy: L1_PASSWORD['vps-01'] } });
    know(S, 'vps-01');
    return S;
  },
  steps: [
    {
      id: 'prazdno', title: 'Podívej se, co v ~/.ssh máš', on: 'notebook',
      why: 'Heslo se dá uhodnout, odpozorovat nebo omylem poslat jinam. Klíč ne: server dostane jen jeho veřejnou polovinu a ty mu pokaždé dokážeš, že máš tu soukromou, aniž bys ji poslal. Nejdřív zkontroluj, jestli už nějaký klíč nemáš, ať si ho nepřepíšeš.',
      command: 'ls -la ~/.ssh', parts: [['ls', 'vypíše obsah složky'], ['-l', 'i s právy a vlastníkem'], ['-a', 'i skryté soubory, které začínají tečkou'], ['~/.ssh', 'složka pro SSH v tvém domově']],
      check: (S) => { const seen = saw(S, `ls:notebook:${SSH}`); const names = vfs.children(disk(S), SSH); return seen !== undefined && (!names.length || names.some((name) => seen.includes(name))); }, shows: [/ known_hosts$/m, /^drwx------ .* \.$/m, (S) => vfs.children(disk(S), SSH).join() === 'known_hosts'], done: 'vypsal sis obsah ~/.ssh',
      result: 'Je tu jen `known_hosts`, tedy seznam známých serverů. Klíč bys poznal podle dvojice souborů, třeba `id_ed25519` a `id_ed25519.pub`. Složka má práva `drwx------`: smíš do ní jenom ty.',
      link: ['ssh(1): soubory, které používá', man('ssh', 'FILES')],
    },
    {
      id: 'vyrob', makes: [KEY, `${KEY}.pub`], title: 'Vyrob si pár klíčů', on: 'notebook',
      why: 'Klíče vznikají vždycky v páru. Ed25519 je krátký, rychlý a běžně podporovaný druh. Heslo ke klíči zašifruje soukromý soubor na disku, takže zloději notebooku bude k ničemu. Není to heslo k serveru a nikam se neposílá.',
      command: 'ssh-keygen -t ed25519 -C "dev@notebook"', parts: [['ssh-keygen', 'vyrobí nový pár klíčů'], ['-t ed25519', 'druh klíče'], ['-C "dev@notebook"', 'poznámka, podle které klíč poznáš na serveru']],
      then: ['Na cestu odpověz jen Enterem. Uloží se do `~/.ssh/id_ed25519`, kde ho `ssh` hledá samo.', `Jako heslo ke klíči napiš dvakrát \`${PASS}\`. Neuvidíš ho. Je jen pro tenhle kurz, svoje skutečné sem nepiš.`],
      check: (S) => Boolean(keyAt(S, KEY)?.lock) && publicAt(S, KEY)?.blob === keyAt(S, KEY).blob, shows: ['has been saved in', 'randomart image'], done: 'v ~/.ssh je klíč id_ed25519 chráněný heslem',
      result: 'První dvě cesty jsou soukromý a veřejný soubor. Pod nimi je otisk nového klíče a obrázek zvaný randomart: ten samý otisk nakreslený tak, aby sis všiml rozdílu pouhým okem. Novější návody, třeba ten od GitHubu, doporučují místo Ed25519 druh ECDSA P-384. Postup je stejný, jen se soubor jmenuje `id_ecdsa`.',
      link: ['ssh-keygen(1): volba -t', man('ssh-keygen', 't')],
      advice(S, output) {
        if (/do not match/.test(output)) return `Hesla se lišila, takže se \`ssh-keygen\` ptá znovu. Napiš dvakrát \`${PASS}\`.`;
        if (keyAt(S, KEY)?.lock) return noPublic(S, KEY);
        if (keyAt(S, KEY)) return `Klíč máš, ale bez hesla: kdo zkopíruje soubor, má tvůj přístup. Heslo mu dodáš příkazem \`ssh-keygen -p -f ~/.ssh/id_ed25519\`.`;
        return misplaced(S, KEY);
      },
    },
    {
      id: 'prava', title: 'Prohlédni si oba soubory', on: 'notebook',
      why: 'Jeden soubor je tajný a druhý můžeš rozdávat. Poznáš je podle koncovky i podle práv. `ssh` si práva u soukromého klíče hlídá a klíč, který si může přečíst někdo další, odmítne použít.',
      command: 'ls -l ~/.ssh', parts: [['ls -l', 'soubory i s právy'], ['~/.ssh', 'složka, kam se pár uložil']],
      check: (S) => [KEY, `${KEY}.pub`].every((path) => sawMode(S, 'notebook', path)), shows: [/^-rw------- .*\bid_ed25519$/m, /^-rw-r--r-- .*\bid_ed25519\.pub$/m], done: 'vidíš oba soubory i s právy',
      advice: (S) => (/^\s*ls\b/.test(lastCommand(S)) ? `Ještě nevidíš práva ${[KEY, `${KEY}.pub`].filter((path) => !sawMode(S, 'notebook', path)).map((path) => `\`${vfs.base(path)}\``).join(' ani ')}. Ukáže je \`ls -l\`.` : null),
      result: '`id_ed25519` má `-rw-------`, tedy 600: čteš a píšeš jen ty. Je soukromý a z notebooku nikdy neodchází. `id_ed25519.pub` má `-rw-r--r--`, tedy 644: přečte ho kdokoliv a vůbec to nevadí.',
      link: ['ssh-keygen(1): soubory s klíči', man('ssh-keygen', 'FILES')],
    },
    {
      id: 'verejny', title: 'Přečti veřejný klíč', on: 'notebook',
      why: 'Tenhle jediný řádek budeš dávat na servery a na GitHub. Kdykoliv po tobě někdo chce „SSH klíč“, myslí tím obsah souboru `.pub`. Ten druhý nesmí chtít nikdo.',
      command: 'cat ~/.ssh/id_ed25519.pub', parts: [['cat', 'vypíše soubor'], ['id_ed25519.pub', 'veřejná polovina klíče, pozor na koncovku']],
      check: (S) => read(S, `read:notebook:${KEY}.pub`, publicAt(S, KEY)?.blob), shows: [/^ssh-ed25519 \S+ \S+/m], done: 'vypsal sis veřejný klíč',
      result: 'Tři části oddělené mezerou: druh klíče, klíč samotný a tvoje poznámka z `-C`. Poznámka na přihlášení nemá vliv, ale za rok ti řekne, čí ten řádek na serveru je. V simulátoru je klíč na pohled vymyšlený.',
      link: ['sshd(8): jak vypadá řádek s klíčem', man('sshd', 'AUTHORIZED_KEYS_FILE_FORMAT')],
      advice: (S, output) => (/VYMYŠLENÝ SOUKROMÝ/.test(output) ? 'To je soukromý klíč. Skutečný si na obrazovku nikdy nevypisuj, stačí sdílená obrazovka a je pryč. Potřebuješ soubor s koncovkou `.pub`.' : null),
    },
    {
      id: 'otisk', title: 'Zjisti otisk svého klíče', on: 'notebook',
      why: 'Celý klíč nikdo neporovnává, na to je otisk. Uvidíš ho v logu serveru, v nastavení GitHubu i ve výpisu `ssh -v`. Podle něj poznáš, o kterém klíči je řeč.',
      command: 'ssh-keygen -lf ~/.ssh/id_ed25519.pub', parts: [['-l', 'ukaž otisk'], ['-f', 'z tohohle souboru'], ['~/.ssh/id_ed25519.pub', 'tvůj veřejný klíč']],
      check: (S) => sawPrint(S, publicAt(S, KEY)?.blob), shows: ['256 SHA256:'], done: 'vypsal sis otisk svého klíče',
      result: '`ssh-keygen -lf` jsi v minulé lekci pustil na klíč serveru. Otisky fungují oběma směry: podle jednoho poznáš server ty, podle druhého server pozná tebe.',
      link: ['ssh-keygen(1): volba -l', man('ssh-keygen', 'l')],
    },
    {
      id: 'odvod', title: 'Vyrob veřejný klíč ze soukromého', on: 'notebook',
      why: 'Veřejná polovina jde ze soukromé kdykoliv spočítat, obráceně to nejde. Proto se smí veřejný klíč válet kdekoliv. A proto když smažeš `.pub`, nic se neděje, ale ztracený soukromý klíč už nikdo nevrátí.',
      command: 'ssh-keygen -y -f ~/.ssh/id_ed25519', parts: [['-y', 'přečti soukromý klíč a vypiš k němu veřejný'], ['-f ~/.ssh/id_ed25519', 'tentokrát soukromý soubor, bez .pub']],
      then: [`Zeptá se na heslo, které sis ke klíči zvolil. Podle kurzu to bylo \`${PASS}\`.`],
      check: (S) => Boolean(keyAt(S, KEY)) && saw(S, `derived:${keyAt(S, KEY).blob}`), shows: [wholePublic, (S) => Boolean(keyAt(S, KEY).lock)], done: 'ze soukromého klíče ses dostal k veřejnému',
      result: 'Vyšel přesně ten řádek, který máš v `.pub`. Zároveň sis ověřil, že heslo ke klíči znáš: bez něj by soukromý soubor nešel přečíst. Změníš ho přes `ssh-keygen -p -f soubor` a klíč přitom zůstane stejný.',
      link: ['ssh-keygen(1): volba -y', man('ssh-keygen', 'y')],
    },
    {
      id: 'sam', makes: [GIT_KEY, `${GIT_KEY}.pub`], title: 'Teď sám: druhý klíč',
      // Kdo si klíč toho jména vyrobil už cestou, má úkol napůl hotový dřív, než ho uvidí.
      begin(S) {
        const aside = setAside(S, GIT_KEY, ['', '.pub']);
        return aside && `Soubor ~/.ssh/id_github už jsi měl. Úkol chce nový klíč, takže ho kurz přejmenoval na ${vfs.base(aside)}.`;
      },
      why: 'Pro GitHub chceš samostatný klíč, ať jde jeden zrušit bez druhého. Vyrob ho do souboru `~/.ssh/id_github`, dej mu poznámku `dev@github` a heslo podle sebe. První klíč přitom nesmí utrpět.',
      goals: [
        { text: 'V ~/.ssh/id_github je nový klíč s poznámkou dev@github a vedle něj jeho veřejná polovina.', check: (S) => fresh(S, keyAt(S, GIT_KEY)) && keyAt(S, GIT_KEY).comment === 'dev@github' && publicAt(S, GIT_KEY)?.blob === keyAt(S, GIT_KEY).blob },
        { text: 'Nový klíč je chráněný heslem.', check: (S) => fresh(S, keyAt(S, GIT_KEY)) && Boolean(keyAt(S, GIT_KEY).lock) },
        { text: 'Vypsal sis jeho otisk ze souboru nebo z agenta.', check: (S) => fresh(S, keyAt(S, GIT_KEY)) && sawPrint(S, keyAt(S, GIT_KEY).blob) },
        { text: 'Původní klíč id_ed25519 zůstal, jak byl.', check: (S) => intact(S, KEY) },
      ],
      help: [['ssh-keygen -t ed25519 -f ~/.ssh/id_github -C "dev@github"', `Volba -f určí soubor, takže se na cestu neptá. Heslo napiš dvakrát, třeba ${GIT_PASS}.`], ['ssh-keygen -lf ~/.ssh/id_github.pub', 'Otisk nového klíče.']],
      result: 'Máš dva nezávislé páry a každý má vlastní otisk. Klíč tedy není jeden na všechno: můžeš jich mít, kolik potřebuješ.',
      link: ['ssh-keygen(1): volba -f', man('ssh-keygen', 'f')],
      advice(S) {
        const key = keyAt(S, GIT_KEY);
        const own = keyAt(S, KEY)?.blob;
        if (own && own === before(S, KEY) && noPublic(S, KEY)) return noPublic(S, KEY);
        if (!intact(S, KEY)) return 'Původní klíč id_ed25519 je pryč nebo přepsaný. V simulátoru to spraví tlačítko „Začít úkol znovu“, doopravdy by tě čekalo nahrávání nového klíče na všechny servery.';
        if (misplaced(S, GIT_KEY)) return misplaced(S, GIT_KEY);
        if (key && !fresh(S, key)) return 'Tenhle klíč už jsi měl před úkolem. Vyrob si nový, ať vidíš celý postup sám.';
        if (noPublic(S, GIT_KEY)) return noPublic(S, GIT_KEY);
        if (key && !key.lock) return 'Klíč je bez hesla. Dodáš ho příkazem `ssh-keygen -p` a cestou k souboru za `-f`.';
        return key && key.comment !== 'dev@github' ? `Klíč má poznámku „${key.comment}“. Vyrob ho znovu a poznámku dej za \`-C\`.` : null;
      },
    },
  ],
  summary: ['Soukromý klíč zůstává na tvém stroji, veřejný (.pub) rozdáváš.', 'Heslo ke klíči chrání soubor na disku. K serveru se neposílá.', 'Klíčů můžeš mít kolik chceš, každý má vlastní soubor, poznámku a otisk.'],
};

// ---------------------------------------------------------------- lekce 3

const L3_PASSWORD = L1_PASSWORD;
const DEPLOY_SSH = '/home/deploy/.ssh';
const l3 = {
  id: 'klic-na-server', title: 'Klíč na serveru', about: 'ssh-copy-id, authorized_keys, práva 700 a 600 a hledání chyby přes ssh -v.',
  setup: `Máš klíč ~/.ssh/id_ed25519 s heslem ${PASS}. Na vps-01 se zatím hlásíš heslem ${L3_PASSWORD['vps-01']} a klíč tam ještě není.`,
  world(seed) {
    const S = emptyWorld(seed);
    for (const [name, password] of Object.entries(L3_PASSWORD)) {
      addServer(S, name, Number(IP[name].slice(-2)), { passwords: { deploy: password } });
      know(S, name);
    }
    giveKey(S, 'id_ed25519', { passphrase: PASS });
    allow(S, 'vps-02');
    S.hosts['vps-02'].fs['/home/deploy/.ssh'].m = 0o775;
    S.hosts['vps-02'].fs['/home/deploy/.ssh/authorized_keys'].m = 0o666;
    note(S, 'poznamky.txt', `${Object.keys(L3_PASSWORD).map((name) => `${name}\n  adresa:   ${IP[name]}\n  uživatel: deploy\n  heslo:    ${L3_PASSWORD[name]}\n`).join('\n')}\nKlíč ~/.ssh/id_ed25519 má heslo ${PASS}\n`);
    return S;
  },
  steps: [
    {
      id: 'nahraj', title: 'Nahraj veřejný klíč na server', on: 'notebook', to: 'vps-01',
      why: 'Server tě pustí s klíčem, jen když má jeho veřejnou polovinu ve svém seznamu. `ssh-copy-id` se přihlásí postaru heslem, a řádek z `.pub` do seznamu připíše. Když složka nebo soubor ještě nejsou, založí je se správnými právy; u těch, co už existují, práva nemění. Soukromý klíč zůstává u tebe.',
      command: `ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@${IP['vps-01']}`, parts: [['ssh-copy-id', 'přidá klíč na server'], ['-i ~/.ssh/id_ed25519.pub', 'který klíč; vždycky ten veřejný'], [`deploy@${IP['vps-01']}`, 'komu na serveru ho dát']],
      then: [`Zeptá se na heslo účtu deploy na serveru: \`${L3_PASSWORD['vps-01']}\`. Je to naposled.`],
      check: (S) => authorized(S.hosts['vps-01'], 'deploy').some(({ blob }) => blob === publicAt(S, KEY)?.blob), shows: ['INFO:', 'Number of key(s) added: 1'], done: 'server vps-01 má tvůj veřejný klíč v seznamu',
      result: '`Number of key(s) added: 1` znamená, že na server přibyl jeden řádek. Ty předchozí věty s INFO popisují, že si příkaz nejdřív ověřil, jestli tam klíč už není.',
      link: ['ssh-copy-id(1)', COPY_ID],
      advice: (S) => shutList(S, 'vps-01'),
    },
    {
      id: 'klicem', title: 'Přihlas se klíčem', on: 'notebook', to: 'vps-01',
      why: 'Stejný příkaz jako vždycky. `ssh` samo nabídne klíč z výchozího místa, server ho najde v seznamu a nechá si dokázat, že máš i soukromou polovinu. Aby ji notebook mohl použít, zeptá se tě na heslo ke klíči.',
      command: `ssh deploy@${IP['vps-01']}`, parts: [['ssh', 'klíč id_ed25519 najde samo'], [`deploy@${IP['vps-01']}`, 'uživatel a server']],
      then: [`Dotaz teď zní \`Enter passphrase for key\`. Chce heslo ke klíči \`${PASS}\`, ne heslo k serveru.`],
      check: (S) => login(S, 'vps-01', keyed(S, 'vps-01')) && here(S) === 'vps-01', shows: ['Enter passphrase for key', NO_PASSWORD], done: 'jsi na vps-01 a pustil tě tam klíč',
      result: 'Heslo účtu po tobě nikdo nechtěl. Na heslo ke klíči se zeptal tvůj vlastní notebook, na server neodešlo. Dvě hesla, dvě různé věci.',
      link: ['ssh(1): přihlášení klíčem', man('ssh', 'AUTHENTICATION')],
      advice: (S) => notThere(S, 'vps-01') ?? (login(S, 'vps-01', ({ how }) => how === 'password') ? 'Přihlásil ses heslem k serveru, ne klíčem. Odhlas se přes `exit`, zkus to znovu a na dotaz `Enter passphrase for key` odpověz heslem ke klíči.' : null),
    },
    {
      id: 'seznam', title: 'Najdi svůj klíč na serveru', on: 'vps-01',
      why: 'Seznam povolených klíčů je `~/.ssh/authorized_keys` v domově uživatele na serveru. Co řádek, to jeden klíč, který smí dovnitř jako deploy. Nic složitějšího za tím není a šlo by to upravit i ručně.',
      command: 'cat ~/.ssh/authorized_keys', parts: [['~/.ssh', 'tentokrát složka na serveru, domov uživatele deploy'], ['authorized_keys', 'veřejné klíče, které tenhle uživatel pustí dovnitř']],
      check: (S) => read(S, 'read:vps-01:/home/deploy/.ssh/authorized_keys', publicAt(S, KEY)?.blob), shows: [/ dev@notebook$/m, wholePublic], done: 'vidíš svůj klíč v authorized_keys na serveru',
      result: 'Je to přesně řádek z tvého `id_ed25519.pub`, i s poznámkou `dev@notebook`. Kdo má k němu soukromou polovinu, smí dovnitř. Smazat řádek znamená přístup odebrat.',
      link: ['sshd(8): formát authorized_keys', man('sshd', 'AUTHORIZED_KEYS_FILE_FORMAT')],
    },
    {
      id: 'prava', title: 'Zkontroluj práva', on: 'vps-01',
      why: 'Kdo by mohl do `authorized_keys` připsat řádek, pustil by dovnitř sám sebe. Proto si `sshd` před každým přihlášením klíčem zkontroluje, že soubor, složku `.ssh` ani domov nemůže přepsat nikdo jiný. Jak to vypadá, když je to v pořádku?',
      command: 'ls -la ~/.ssh', parts: [['ls -la', 'i skryté položky a jejich práva'], ['~/.ssh', 'řádek s jednou tečkou je složka sama']],
      check: (S) => [DEPLOY_SSH, `${DEPLOY_SSH}/authorized_keys`].every((path) => sawMode(S, 'vps-01', path)), shows: [/^drwx------ .* \.$/m, /^-rw------- .*\bauthorized_keys$/m], done: 'vidíš práva složky .ssh a souboru authorized_keys',
      advice: (S) => (!/^\s*ls\b/.test(lastCommand(S)) ? null : !sawMode(S, 'vps-01', DEPLOY_SSH) ? 'Ještě nevidíš práva složky samotné. Volba `-a` přidá řádek s tečkou, to je ona, a `-l` ukáže práva.' : 'Práva složky už znáš, ještě chybí soubor `authorized_keys` v ní.'),
      result: 'Řádek s jednou tečkou je složka sama: `drwx------` je 700, dovnitř smí jen vlastník. `authorized_keys` má `-rw-------`, tedy 600. Tyhle dvě hodnoty si pamatuj, takhle je `ssh-copy-id` založil.',
      link: ['sshd_config(5): StrictModes', man('sshd_config', 'StrictModes')],
    },
    {
      id: 'rozbij', title: 'Schválně práva rozbij', on: 'vps-01',
      why: 'Tuhle chybu jednou uvidíš naostro, tak ať ji poznáš. Povol zápis do složky úplně všem. Přesně to dělají rady typu „dej tam 777 a uvidíš“.',
      command: 'chmod 777 ~/.ssh', parts: [['chmod', 'změní práva'], ['777', 'čtení, zápis i vstup pro vlastníka, skupinu i všechny ostatní'], ['~/.ssh', 'složka s klíči']],
      check: (S) => Boolean(S.hosts['vps-01'].fs[DEPLOY_SSH]?.m & 0o002), shows: [SILENT, ON_SERVER], done: 'do složky .ssh na serveru smí zapisovat kdokoliv',
      advice: (S) => (looseModes(S.hosts['vps-01'], 'deploy') ? 'Práva jsi změnil jinde. Tenhle krok chce zápis pro všechny přímo u složky `~/.ssh`.' : null),
      result: 'Příkaz nic nevypsal, takže prošel. Klíč v souboru pořád je a zatím se zdánlivě nic nestalo. Spojení, které máš otevřené, běží dál: práva se kontrolují jen při přihlášení.',
      link: ['chmod(1)', 'https://man7.org/linux/man-pages/man1/chmod.1.html'],
    },
    {
      id: 'ven', title: 'Odhlas se',
      why: 'Aby ses mohl znovu přihlásit, musíš nejdřív ven. Na skutečném serveru by sis tady radši nechal otevřené druhé okno, protože si zrovna zamykáš dveře. Tady máš v záloze heslo.',
      command: 'exit', parts: [['exit', 'zpátky na notebook']],
      check: (S) => here(S) === 'notebook' && left(S, 'vps-01') && !S.mode, done: 'jsi na notebooku',
      result: 'Teď jsi v situaci člověka, kterému „to včera ještě fungovalo“.',
      link: ['ssh(1): kdy spojení končí', man('ssh', 'AUTHENTICATION')],
    },
    {
      id: 'vypis', title: 'Zjisti, proč tě klíč nepouští', on: 'notebook',
      begin: (S) => { delete S.facts['offered:vps-01:deploy']; }, // výpis z doby, kdy klíč na serveru ještě nebyl, tuhle chybu neukázal
      why: 'Obyčejné `ssh` by se jen zeptalo na heslo a ty bys nevěděl proč. S `-v` vypíše každý krok, který dělá. Hledej řádky `Offering public key` a co na ně server odpověděl.',
      command: `ssh -v deploy@${IP['vps-01']}`, parts: [['-v', 'verbose, vypisuj, co se děje; -vvv ještě víc'], [`deploy@${IP['vps-01']}`, 'stejný cíl jako předtím']],
      check: (S) => looseModes(S.hosts['vps-01'], 'deploy') && read(S, 'offered:vps-01:deploy', 'Offering'), shows: ['Offering public key', 'Authentications that can continue', /password: $/], done: 've výpisu je vidět, že server tvůj klíč odmítl',
      result: '`Offering public key` říká, že notebook klíč nabídl. Kdyby ho server vzal, přišlo by `Server accepts key`. Místo toho je tam jen `Authentications that can continue`, tedy „tenhle ne, zkus něco jiného“, a skončilo to u hesla. Klient tak chybu nemá. Proč ho server odmítl, ví jen server.',
      link: ['ssh(1): volba -v', man('ssh', 'v')],
      advice: (S) => shutList(S, 'vps-01'),
    },
    {
      id: 'heslem', title: 'Dostaň se dovnitř heslem', to: 'vps-01',
      why: 'Dokud nejsi přihlášený, server důvod neprozradí, aby nepomáhal útočníkům. Potřebuješ se tedy dostat dovnitř jinak a zjistit ho tam. Tentokrát tě zachrání heslo účtu.',
      command: L3_PASSWORD['vps-01'], parts: [[L3_PASSWORD['vps-01'], 'heslo uživatele deploy na vps-01, odpověď na dotaz v terminálu']],
      check: (S) => inside(S, 'vps-01', ({ how }) => how === 'password'), shows: ['using "password"', 'Ignored authorized keys'], done: 'jsi na vps-01, tentokrát přes heslo',
      result: 'Ve výpisu z `-v` řádek `Authenticated to … using "password"` potvrzuje, čím ses dovnitř dostal. A hned pod ním ti server konečně řekl, co mu vadí: `Ignored authorized keys`, soubor s klíči přeskočil. Bez hesla by ses to takhle nedozvěděl, pak zbývá jen log.',
      link: ['ssh_config(5): PreferredAuthentications', man('ssh_config', 'PreferredAuthentications')],
      advice: (S) => shutList(S, 'vps-01') ?? noShell(S, 'vps-01') ?? (S.mode ? null : `Dotaz na heslo zmizel, pusť znovu \`ssh -v deploy@${IP['vps-01']}\`.`),
    },
    {
      id: 'log', title: 'Přečti si důvod v logu serveru', on: 'vps-01',
      why: 'Všechno, co `sshd` o přihlášeních ví, píše do logu. Na serverech se systemd ho čteš přes `journalctl`. Potřebuješ `sudo`, protože logy ostatních programů obyčejný uživatel nevidí.',
      command: 'sudo journalctl -u ssh -n 5', parts: [['sudo', 'spusť jako root'], ['journalctl', 'čte systémový log'], ['-u ssh', 'jen služba ssh; na Fedoře a RHEL se jmenuje sshd'], ['-n 5', 'posledních pět řádků']],
      check: (S) => /bad ownership or modes/.test(saw(S, 'journal:vps-01') ?? ''), shows: ['Authentication refused: bad ownership or modes for directory /home/deploy/.ssh'], done: 'v logu vidíš důvod odmítnutí',
      result: '`Authentication refused: bad ownership or modes for directory /home/deploy/.ssh` je celá příčina i s cestou. Klíč je v pořádku, jen `sshd` nevěří složce, do které může psát kdokoliv.',
      link: ['journalctl(1)', 'https://man7.org/linux/man-pages/man1/journalctl.1.html'],
      advice: (S, output) => (/currently not seeing messages/.test(output) ? 'Bez `sudo` ti systém logy ssh neukáže. Napiš ho na začátek příkazu.' : saw(S, 'journal:vps-01') !== undefined ? 'V tomhle výpisu odmítnutí není. Přidej víc řádků, třeba `-n 20`.' : null),
    },
    {
      id: 'oprav', title: 'Vrať správná práva', on: 'vps-01',
      why: 'Stačí odebrat zápis všem kromě vlastníka. U `.ssh` se používá 700, u `authorized_keys` 600. Služba se restartovat nemusí, práva si kontroluje při každém přihlášení znovu.',
      command: 'chmod 700 ~/.ssh', parts: [['chmod 700', 'všechno pro vlastníka, nic pro ostatní'], ['~/.ssh', 'složka, na kterou si log stěžoval']],
      check: (S) => !looseModes(S.hosts['vps-01'], 'deploy'), shows: [SILENT], done: 'do .ssh zase může zapisovat jen vlastník',
      result: 'Zase ticho, zase dobře. Jestli to pomohlo, se dozvíš jedině novým přihlášením.',
      link: ['sshd(8): soubory a práva', man('sshd', 'FILES')],
      advice(S) {
        const loose = looseModes(S.hosts['vps-01'], 'deploy');
        return loose && !loose.path.endsWith('/.ssh') ? `Špatná práva má ještě \`${loose.path}\`.` : null;
      },
    },
    {
      id: 'over', title: 'Ověř, že klíč zase platí',
      why: 'Oprava bez ověření je jen domněnka. Odhlas se a přihlas znovu.',
      command: `exit\nssh deploy@${IP['vps-01']}`, parts: [['exit', 'zpátky na notebook'], [`ssh deploy@${IP['vps-01']}`, 'nové přihlášení, rozhoduje se od začátku']],
      then: [`Heslo ke klíči je \`${PASS}\`.`],
      check: (S) => login(S, 'vps-01', keyed(S, 'vps-01')), shows: ['Enter passphrase for key', NO_PASSWORD], done: 'na vps-01 tě znovu pustil klíč',
      result: 'Dotaz na heslo ke klíči znamená, že server klíč přijal. Kdyby ho odmítl, ptal by se rovnou na heslo účtu. Podle toho, na co se tě `ssh` ptá, poznáš, kde jsi.',
      link: ['ssh(1): přihlášení klíčem', man('ssh', 'AUTHENTICATION')],
      advice: (S) => notThere(S, 'vps-01'),
    },
    {
      id: 'sam', title: 'Teď sám: server po někom jiném', to: 'vps-02', begin: (S) => asAtStart(S, l3, 'vps-02'),
      why: `Na vps-02 tě má pouštět stejný klíč id_ed25519. Server ale předtím spravoval někdo jiný a něco po něm zbylo. Adresa je ${IP['vps-02']}, heslo účtu deploy ${L3_PASSWORD['vps-02']}.`,
      goals: [
        { text: 'Server vps-02 má tvůj veřejný klíč v seznamu.', check: (S) => authorized(S.hosts['vps-02'], 'deploy').some(({ blob }) => keys(S).some((key) => key.blob === blob)) },
        { text: 'Složku .ssh ani authorized_keys na vps-02 nemůže přepsat nikdo jiný.', check: (S) => !looseModes(S.hosts['vps-02'], 'deploy') },
        { text: 'Přihlásil ses na vps-02 klíčem.', check: (S) => login(S, 'vps-02', keyed(S, 'vps-02')) },
      ],
      help: [['exit', 'Všechno začíná na notebooku.'], [`ssh-copy-id -i ~/.ssh/id_ed25519.pub deploy@${IP['vps-02']}`, `Heslo účtu je ${L3_PASSWORD['vps-02']}.`], [`ssh deploy@${IP['vps-02']}`, 'Klíč na serveru je, ale stejně se ptá na heslo účtu. Přihlas se jím.'], ['sudo journalctl -u ssh -n 10', 'Log řekne, čemu sshd nevěří.'], ['chmod 700 ~/.ssh', 'Nejdřív složka…'], ['chmod 600 ~/.ssh/authorized_keys', '…a potom soubor.'], ['exit', 'A znovu ven.'], [`ssh deploy@${IP['vps-02']}`, `Teď se ptá na heslo ke klíči: ${PASS}.`]],
      result: 'Klíč v seznamu nestačí, musí mu být i odkud věřit. Když tě server s klíčem nepouští, projdi vždycky stejné pořadí: `ssh -v` na klientovi, pak log na serveru.',
      link: ['sshd_config(5): StrictModes', man('sshd_config', 'StrictModes')],
    },
  ],
  summary: ['Povolené klíče jsou v ~/.ssh/authorized_keys na serveru, jeden na řádku.', 'Složka .ssh má mít 700, authorized_keys 600. Když do nich nebo do domovské složky může psát někdo jiný, sshd klíč ignoruje.', 'Když klíč nefunguje: nejdřív ssh -v u sebe, pak journalctl -u ssh na serveru.'],
};

// ---------------------------------------------------------------- lekce 4

const GITHUB_ENTRY = `Host github.com
    User git
    IdentityFile ~/.ssh/id_github
    IdentitiesOnly yes
`;
const l4 = {
  id: 'vic-klicu', title: 'Víc klíčů', about: 'Jeden klíč na servery, druhý na GitHub. ~/.ssh/config, IdentityFile, IdentitiesOnly a ssh -i.',
  setup: `Klíč id_ed25519 (heslo ${PASS}) otevírá vps-01. Na GitHubu máš účet krypta-dev, ale zatím k němu žádný klíč. Heslo účtu deploy na vps-02 je ${L1_PASSWORD['vps-02']}.`,
  world(seed) {
    const S = emptyWorld(seed);
    addServer(S, 'vps-01', 11);
    addServer(S, 'vps-02', 12, { passwords: { deploy: L1_PASSWORD['vps-02'] } });
    addGitHub(S);
    know(S, 'vps-01');
    know(S, 'vps-02');
    allow(S, 'vps-01', giveKey(S, 'id_ed25519', { passphrase: PASS }));
    note(S, 'poznamky.txt', `vps-01  ${IP['vps-01']}  uživatel deploy, klíč id_ed25519 (heslo ke klíči ${PASS})\nvps-02  ${IP['vps-02']}  uživatel deploy, heslo ${L1_PASSWORD['vps-02']}, klíč tam zatím není\n`);
    return S;
  },
  steps: [
    {
      id: 'druhy', makes: [GIT_KEY, `${GIT_KEY}.pub`], title: 'Vyrob druhý klíč', on: 'notebook',
      why: 'Jeden klíč na všechno je pohodlný, dokud ho nemusíš zrušit. Pak ho měníš všude najednou. Když má každé místo svůj, zrušíš jeden a zbytek jede dál. Navíc nikde nevzniká jeden klíč, který otevírá úplně všechno.',
      command: 'ssh-keygen -t ed25519 -f ~/.ssh/id_github -C "dev@github"', parts: [['-f ~/.ssh/id_github', 'ulož ho sem, ať nepřepíše ten první'], ['-C "dev@github"', 'poznámka, k čemu klíč je']],
      then: [`Heslo ke klíči napiš dvakrát: \`${GIT_PASS}\`.`],
      check: (S) => Boolean(keyAt(S, GIT_KEY)) && publicAt(S, GIT_KEY)?.blob === keyAt(S, GIT_KEY).blob && keyAt(S, GIT_KEY).blob !== keyAt(S, KEY)?.blob, shows: [(S) => Boolean(keyAt(S, KEY))], done: 'v ~/.ssh je druhý pár, id_github a id_github.pub',
      result: 'Vedle `id_ed25519` teď leží `id_github` s vlastním otiskem. Jméno souboru je na tobě. Má to ale háček: klíče s vlastním jménem `ssh` samo nezkouší.',
      link: ['ssh-keygen(1): volba -f', man('ssh-keygen', 'f')],
      advice: (S, output) => (/do not match/.test(output) ? `Hesla se lišila. Napiš dvakrát \`${GIT_PASS}\`.` : misplaced(S, GIT_KEY) ?? noPublic(S, GIT_KEY)),
    },
    {
      id: 'github', title: 'Dej veřejný klíč GitHubu', on: 'notebook',
      why: 'GitHub je z pohledu SSH jen další server, seznam povolených klíčů má ale ve svém nastavení. V prohlížeči je to Settings → SSH and GPG keys → New SSH key. Tady to uděláš z terminálu nástrojem `gh`, který dělá totéž.',
      command: 'gh ssh-key add ~/.ssh/id_github.pub --title notebook', parts: [['gh ssh-key add', 'přidá klíč k tvému účtu na GitHubu'], ['~/.ssh/id_github.pub', 'veřejný soubor nového klíče'], ['--title notebook', 'jméno, pod kterým klíč v nastavení uvidíš']],
      check: (S) => opens(S, 'github.com', keyAt(S, GIT_KEY)?.blob) && !opens(S, 'github.com', keyAt(S, KEY)?.blob), shows: ['Public key added to your account'], done: 'tvůj účet na GitHubu zná klíč id_github a klíč k serverům ne',
      result: '`Public key added to your account` a máš hotovo. Doopravdy se `gh` nejdřív přihlašuje přes `gh auth login` a na správu klíčů si říká o zvláštní oprávnění.',
      link: ['GitHub: přidání klíče k účtu', `${GITHUB}/connecting-to-github-with-ssh/adding-a-new-ssh-key-to-your-github-account`],
      advice: (S) => gitHubHasServerKey(S) ?? (S.hosts['github.com'].keys.length ? 'GitHub dostal jiný klíč, než měl. Přidej ještě `~/.ssh/id_github.pub`.' : null),
    },
    {
      id: 'odmitnuti', title: 'Zkus se na GitHub připojit', on: 'notebook',
      why: 'Na GitHubu se všichni hlásí jako uživatel `git`, kdo jsi doopravdy, pozná podle klíče. Spojení je nové, takže se nejdřív ukáže otisk. GitHub ty svoje zveřejňuje v dokumentaci, odkaz máš pod krokem. A pak se připrav na odmítnutí.',
      command: 'ssh -T git@github.com', parts: [['-T', 'nechci terminál, jen zkusit přihlášení'], ['git@github.com', 'na GitHubu vždycky uživatel git']],
      then: ['Otisk má být `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`. Sedí? Tak `yes`.'],
      check: (S) => refused(S, 'github.com', ({ blobs }) => blobs.includes(keyAt(S, KEY)?.blob)), shows: ['Permission denied (publickey)', (S) => opens(S, 'github.com', keyAt(S, GIT_KEY)?.blob)], done: 'GitHub klíč id_ed25519 odmítl',
      result: '`Permission denied (publickey)`. Klíč na GitHubu přitom je. Jenže `ssh` samo zkouší jen soubory s výchozími jmény, takže nabídlo `id_ed25519`, a ten GitHub nezná. O `id_github` mu nikdo neřekl.',
      link: ['GitHub: zveřejněné otisky', GITHUB_PRINTS],
      advice(S, output) {
        if (/verification failed/.test(output)) return 'Spojení jsi odmítl. Pusť příkaz znovu, porovnej otisk a odpověz `yes`.';
        if (gitHubHasServerKey(S)) return gitHubHasServerKey(S);
        if (!login(S, 'github.com')) return null;
        return clientFor(S, 'github.com').conf?.identityfile.length ? repair(S, 'GitHub tě pustil, protože už máš klíč id_github v `~/.ssh/config`. Tady máš vidět, co udělá `ssh` bez něj.', ['Odlož config stranou a zkus to znovu', makeRoom(S, CONFIG)])
          : 'GitHub tě pustil, protože jsi mu klíč ukázal sám volbou `-i`. Tady máš vidět, co udělá `ssh` bez ní, takže příkaz pusť přesně tak, jak je v kroku.';
      },
    },
    {
      id: 'volba-i', title: 'Ukaž mu správný klíč', on: 'notebook',
      why: 'Volbou `-i` řekneš, kterým klíčem se máš prokázat. Ukazuje se na soukromý soubor, protože tím se prokazuješ. Je to nejrychlejší způsob, jak vyzkoušet jeden konkrétní klíč.',
      command: 'ssh -i ~/.ssh/id_github -T git@github.com', parts: [['-i ~/.ssh/id_github', 'identita: soukromý klíč, bez .pub'], ['-T git@github.com', 'zbytek je stejný']],
      then: [`Zeptá se na heslo, které sis k tomuhle klíči zvolil. Podle kurzu to bylo \`${GIT_PASS}\`.`],
      check: (S) => login(S, 'github.com', ({ blob }) => blob === keyAt(S, GIT_KEY)?.blob), shows: ['Hi krypta-dev!'], done: 'GitHub tě poznal podle klíče id_github',
      result: '`Hi krypta-dev!` znamená, že tě GitHub poznal, a to jenom podle klíče. Terminál ti nedá, proto hned skončí. Teď by na tom šel stavět `git clone` přes SSH.',
      link: ['GitHub: vyzkoušení spojení', `${GITHUB}/connecting-to-github-with-ssh/testing-your-ssh-connection`],
      advice: (S, output) => (/Permissions \d+ for '\S+\.pub'/.test(output) ? 'Za `-i` jsi dal soubor `.pub`. Patří tam soukromý klíč, tedy cesta bez koncovky.' : null),
    },
    {
      id: 'config', makes: [CONFIG], title: 'Zapiš si, který klíč kam patří', on: 'notebook',
      why: 'Psát `-i` pokaždé nechceš. Do souboru `~/.ssh/config` si ke každému cíli napíšeš adresu, uživatele a klíč. `IdentitiesOnly yes` říká „nabízej jen tenhle klíč“. Bez něj by `ssh` zkoušelo i další a server po několika špatných pokusech (výchozí limit je 6) zavěsí.',
      command: 'nano ~/.ssh/config', parts: [['nano', 'jednoduchý editor v terminálu'], ['~/.ssh/config', 'nastavení klienta SSH, jen pro tebe'], ['Host', 'jméno, které budeš psát za ssh'], ['HostName', 'skutečná adresa'], ['IdentityFile', 'kterým klíčem se prokázat']],
      then: ['Vepiš obsah, který vidíš níž, ulož ho a editor zavři.'], file: ['~/.ssh/config', `${entry('vps-01', IP['vps-01'], 'deploy', '~/.ssh/id_ed25519')}\n${GITHUB_ENTRY}`],
      check: (S) => usesOnly(S, 'vps-01', KEY) && pointsTo(S, 'vps-01') && usesOnly(S, 'github.com', GIT_KEY), done: 'config má pro vps-01 i github.com správný klíč a IdentitiesOnly',
      result: 'Soubor se prostě uložil, nikdo ho neověřil. `Host` je jen přezdívka, kterou si vymyslíš, skutečná adresa je `HostName`. Odsazení je pro oči, `ssh` ho nepotřebuje.',
      link: ['ssh_config(5): IdentitiesOnly', man('ssh_config', 'IdentitiesOnly')],
      advice(S) {
        if (!disk(S)[CONFIG]) return null;
        const { error } = clientFor(S, 'vps-01');
        if (error) return `V souboru je chyba, \`ssh\` by ho odmítlo celý: \`${error.split('\n')[0]}\`.`;
        if (!pointsTo(S, 'vps-01')) return `U \`Host vps-01\` má být \`HostName ${IP['vps-01']}\` a \`User deploy\`.`;
        if (!usesOnly(S, 'vps-01', KEY)) return 'U `Host vps-01` má být `IdentityFile ~/.ssh/id_ed25519` a `IdentitiesOnly yes`.';
        return 'U `Host github.com` má být `IdentityFile ~/.ssh/id_github` a `IdentitiesOnly yes`.';
      },
    },
    {
      id: 'zkratka', title: 'Přihlas se zkratkou', on: 'notebook',
      why: 'Adresu ani uživatele už psát nemusíš, `ssh` si je najde podle jména za `Host`. Stejnou zkratku berou i další programy, které na SSH stojí, třeba `scp`, `git` nebo Ansible.',
      command: 'ssh vps-01', parts: [['vps-01', 'jméno z řádku Host v ~/.ssh/config']],
      then: [`Ptá se na heslo ke klíči id_ed25519: \`${PASS}\`.`],
      check: (S) => inside(S, 'vps-01', (one) => byName('vps-01')(one) && one.how !== 'password'), shows: [/passphrase for key '.*id_ed25519'/], done: 'jsi na vps-01 a stačilo k tomu jedno slovo',
      result: 'V dotazu stálo `id_ed25519`, takže `ssh` sáhlo po správném klíči. Uživatele i adresu doplnilo z configu.',
      link: ['ssh_config(5): Host', man('ssh_config', 'Host')],
      advice: (S) => noShell(S, 'vps-01') ?? (login(S, 'vps-01', ({ shell }) => shell) ? 'Na server ses dostal, ale adresu, uživatele nebo klíč jsi napsal sám. Teď to má doplnit config: odhlas se přes `exit` a napiš jen `ssh vps-01`.' : null),
    },
    {
      id: 'spravny', title: 'A teď GitHub bez -i',
      why: 'Stejný příkaz, který ti před chvílí GitHub odmítl. Tentokrát má `ssh` v configu napsáno, kterým klíčem se tam prokázat. Přesně tohle potřebuje i `git push`, ten totiž volbu `-i` nemá.',
      command: 'exit\nssh -T git@github.com', parts: [['exit', 'zpátky na notebook'], ['ssh -T git@github.com', 'beze změny, rozhodne config']],
      then: [`Teď chce heslo ke klíči id_github. Podle kurzu to bylo \`${GIT_PASS}\`.`],
      check: (S) => login(S, 'github.com', ({ blob, from, extra }) => blob === keyAt(S, GIT_KEY)?.blob && from === 'notebook' && !extra), shows: [/passphrase for key '.*id_github'/], done: 'GitHub tě poznal bez volby -i',
      result: 'Dva cíle, dva klíče a ani jednou jsi nemusel vybírat. V dotazu na heslo je vidět, že tentokrát jde o `id_github`.',
      link: ['ssh_config(5): IdentityFile', man('ssh_config', 'IdentityFile')],
    },
    {
      id: 'dukaz', title: 'Dokaž, že klíč otevírá jen to svoje', on: 'notebook',
      why: 'Zkus na vps-01 klíč od GitHubu. Schválně piš adresu a ne zkratku, ať se nepoužije config s tím správným. `PreferredAuthentications=publickey` povolí jen klíče, takže se `ssh` nepřepne na heslo účtu. Kdyby server klíč znal, zeptá se tě `ssh` na heslo k němu.',
      command: `ssh -i ~/.ssh/id_github -o PreferredAuthentications=publickey deploy@${IP['vps-01']}`, parts: [['-i ~/.ssh/id_github', 'klíč, který tam nemá co dělat'], ['-o PreferredAuthentications=publickey', 'přihlašuj se jen klíčem, na heslo účtu se neptej'], [`deploy@${IP['vps-01']}`, 'adresa napřímo, mimo config']],
      check: (S) => refused(S, 'vps-01', ({ blobs }) => blobs.length === 1 && blobs[0] === keyAt(S, GIT_KEY)?.blob), shows: ['Permission denied', NO_QUESTION, (S) => authorized(S.hosts['vps-01'], 'deploy').map(({ blob }) => blob).join() === keyAt(S, KEY)?.blob], done: 'vps-01 klíč od GitHubu odmítl',
      result: '`Permission denied` hned, bez dotazu na heslo ke klíči, je tady dobrá zpráva: server o tenhle klíč nestojí. V seznamu má jen `id_ed25519`. Kdyby ti někdo ukradl klíč od GitHubu, na server se s ním nedostane.',
      link: ['ssh_config(5): PreferredAuthentications', man('ssh_config', 'PreferredAuthentications')],
      advice: (S) => keyRefused(S, 'vps-01') ?? strayAdvice(S, 'vps-01'),
    },
    {
      id: 'sam', title: 'Teď sám: třetí klíč jen pro vps-02', to: 'vps-02', begin: (S) => asAtStart(S, l4, 'vps-02'),
      why: `Na vps-02 chceš klíč, který nebude otevírat nic jiného, a zkratku \`ssh vps-02\`. Adresa je ${IP['vps-02']} a na server se zatím dostaneš heslem ${L1_PASSWORD['vps-02']}. Jméno souboru i heslo ke klíči si vymysli.`,
      goals: [
        { text: 'Máš třetí klíč a vps-02 ho pustí dovnitř.', check: (S) => thirdKeys(S).length > 0 },
        { text: 'Nový klíč neotevře vps-01 ani GitHub.', check: (S) => ownKeys(S).length > 0 },
        { text: 'Klíč id_ed25519 dál otevírá jen vps-01 a klíč id_github jen GitHub.', check: (S) => works(S, KEY, 'vps-01') && works(S, GIT_KEY, 'github.com') && strayKeys(S).length === 0 },
        { text: 'Příkaz ssh vps-02 tě přihlásí tímhle klíčem.', check: (S) => login(S, 'vps-02', (one) => byName('vps-02')(one) && leads(S, 'vps-02', ownKeys(S).filter(({ blob }) => blob === one.blob))) },
      ],
      help: [['ssh-keygen -t ed25519 -f ~/.ssh/id_vps02 -C "dev@vps-02"', 'Heslo ke klíči si vymysli a zapamatuj.'], [`ssh-copy-id -i ~/.ssh/id_vps02.pub deploy@${IP['vps-02']}`, `Heslo účtu je ${L1_PASSWORD['vps-02']}.`], ['nano ~/.ssh/config', `Na konec přidej:\n${entry('vps-02', IP['vps-02'], 'deploy', '~/.ssh/id_vps02')}`], ['ssh vps-02', 'Zeptá se na heslo k novému klíči.']],
      result: 'Tři klíče, tři cíle a config, který ví, co kam patří. Každý jde zrušit samostatně.',
      link: ['ssh_config(5)', man('ssh_config')],
      advice(S, output) {
        const stray = gitHubHasServerKey(S) ?? strayAdvice(S);
        if (stray) return stray;
        const stuck = unusable(S, KEY, 'vps-01') ?? unusable(S, GIT_KEY, 'github.com');
        if (stuck) return stuck;
        const gone = [KEY, GIT_KEY].find((path) => !placesOf(S, path).length);
        if (gone) return lostKey(S, gone) ?? `Klíč ${vfs.base(gone)} na notebooku už není. ${wayBack(S, (world) => !keyAt(world, gone))}`;
        if (!works(S, KEY, 'vps-01')) return `Klíč id_ed25519 už vps-01 neotevře, nejspíš sis ho přepsal novým. ${wayBack(S, (world) => !works(world, KEY, 'vps-01'))}`;
        if (!works(S, GIT_KEY, 'github.com')) return 'Klíč id_github už GitHub nezná. Vrať mu ho příkazem `gh ssh-key add ~/.ssh/id_github.pub`.';
        const { error } = clientFor(S, 'vps-02');
        if (error) return `V \`~/.ssh/config\` je chyba: \`${error.split('\n')[0]}\`.`;
        return shortcut(S, 'vps-02', ownKeys(S));
      },
    },
  ],
  summary: ['Na každé místo vlastní klíč: jde zrušit jeden a zbytek funguje dál.', 'ssh samo zkouší jen klíče s výchozími jmény. O ostatních mu řekne -i nebo IdentityFile v ~/.ssh/config.', 'IdentitiesOnly yes zaručí, že se nabídne jen ten klíč, který jsi napsal.'],
};
/** Klíče z lekce na místech, kam nepatří: [{ path, name }]. */
const strayKeys = (S) => [[KEY, 'github.com'], [KEY, 'vps-02'], [GIT_KEY, 'vps-01'], [GIT_KEY, 'vps-02']].flatMap(([path, name]) => (opens(S, name, original(S, path)) ? [{ path, name }] : []));
/** Rada ke klíči, který se dostal na server navíc. */
function strayAdvice(S, server = null) {
  const stray = strayKeys(S).find(({ name }) => (server ? name === server : name !== 'github.com'));
  return stray ? `Na ${stray.name} se dostal i klíč \`${tilde(stray.path)}\`. Smaž jeho řádek z \`~/.ssh/authorized_keys\` na serveru.` : null;
}
/** Klíč na server funguje, ale samotné `ssh jméno` ještě ne, nebo už ne. */
function shortcut(S, name, own) {
  if (!own.length || !login(S, name, (one) => own.some(({ blob }) => blob === one.blob))) return null;
  if (!leads(S, name, own)) return `Klíč funguje, ale samotné \`ssh ${name}\` ho nepoužije. Teď ho zapiš do \`~/.ssh/config\`: HostName, User a IdentityFile, ať to jde bez dalších voleb.`;
  return login(S, name, byName(name)) ? null : `V configu to máš. Zkus se ještě přihlásit samotným \`ssh ${name}\`.`;
}
const gitHubHasServerKey = (S) => (opens(S, 'github.com', keyAt(S, KEY)?.blob) ? 'GitHub zná i klíč id_ed25519, a ten má otevírat jen vps-01. Najdi jeho číslo přes `gh ssh-key list` a smaž ho: `gh ssh-key delete` a to číslo.' : null);
/** Klíče navíc, které hráč v lekci vyrobil a které otevírají vps-02. Může jich být víc a stačí, když sedí jeden. */
function thirdKeys(S) {
  const old = [KEY, GIT_KEY].map((path) => original(S, path));
  return keys(S).filter(({ blob }) => !old.includes(blob) && opens(S, 'vps-02', blob));
}
/** Z nich ty, které neotevřou nic jiného. */
const ownKeys = (S) => thirdKeys(S).filter(({ blob }) => !opens(S, 'vps-01', blob) && !opens(S, 'github.com', blob));

// ---------------------------------------------------------------- lekce 5

const serverEntries = (names, file = '~/.ssh/id_ed25519') => names.map((name) => entry(name, IP[name], 'deploy', file)).join('\n');
const agentKey = (S) => held(S)?.find(({ blob }) => blob === original(S, KEY));
const agentHasGitHub = (S) => Boolean(held(S)?.some(({ blob }) => blob !== original(S, KEY) && (blob === original(S, GIT_KEY) || opens(S, 'github.com', blob))));
const l5 = {
  id: 'agent', title: 'ssh-agent', about: 'Heslo ke klíči napíšeš jednou, ne při každém přihlášení.',
  setup: `Klíč id_ed25519 (heslo ${PASS}) otevírá vps-01 i vps-02, klíč id_github (heslo ${GIT_PASS}) GitHub. Zkratky v ~/.ssh/config už fungují.`,
  world(seed) {
    const S = emptyWorld(seed);
    const key = giveKey(S, 'id_ed25519', { passphrase: PASS });
    const git = giveKey(S, 'id_github', { passphrase: GIT_PASS, comment: 'dev@github' });
    addServer(S, 'vps-01', 11);
    addServer(S, 'vps-02', 12);
    addGitHub(S);
    for (const name of ['vps-01', 'vps-02', 'github.com']) know(S, name);
    allow(S, 'vps-01', key);
    allow(S, 'vps-02', key);
    allow(S, 'github.com', git);
    clientConfig(S, `${serverEntries(['vps-01', 'vps-02'])}\n${GITHUB_ENTRY}`);
    return S;
  },
  steps: [
    {
      id: 'otrava', title: 'Změř si, jak to otravuje', on: 'notebook',
      why: 'Když za cíl napíšeš příkaz, `ssh` ho na serveru spustí, vypíše výsledek a vrátí se. Terminál se neotevře. Takhle se servery ovládají ze skriptů. Jenže klíč má heslo, takže se `ssh` zeptá pokaždé.',
      command: 'ssh vps-01 uptime', parts: [['vps-01', 'zkratka z ~/.ssh/config'], ['uptime', 'příkaz, který se spustí na serveru: jak dlouho běží']],
      then: [`Heslo ke klíči: \`${PASS}\`.`],
      check: (S) => login(S, 'vps-01', ({ command, code }) => Boolean(command) && code === 0), shows: ['Enter passphrase for key', (S, output) => login(S, 'vps-01', ({ code, said }) => code === 0 && said !== '' && output.includes(said))], done: 'příkaz proběhl na serveru a ty jsi pořád na notebooku',
      result: 'Výpis přišel ze serveru, u `uptime` je to doba, jak dlouho běží. Začátek řádku je ale pořád `dev@notebook`. Na každé takové spojení padne jedno heslo. Při deseti serverech bys přestal heslo ke klíči používat, a to je přesně špatně.',
      link: ['ssh(1): spuštění příkazu na serveru', man('ssh', 'DESCRIPTION')],
    },
    {
      id: 'spust', title: 'Spusť agenta', on: 'notebook',
      why: 'Agent je program, který drží odemčené klíče v paměti a podepisuje jimi místo tebe. Při startu vypíše dvě proměnné, podle kterých ho ostatní programy najdou. `eval` ten výpis rovnou provede, takže platí v tomhle terminálu.',
      command: 'eval "$(ssh-agent -s)"', parts: [['ssh-agent -s', 'spustí agenta a vypíše, jak ho najít'], ['$( … )', 'vezmi výstup příkazu uvnitř'], ['eval', 'a spusť ho, jako bys ho napsal sám']],
      check: (S) => held(S) !== null, shows: ['Agent pid'], done: 'tenhle terminál ví, kde agent běží',
      result: '`Agent pid` je číslo běžícího procesu. Proměnná `SSH_AUTH_SOCK` teď ukazuje na jeho soket. Platí jen v tomhle okně, druhé o agentovi neví. Na desktopu s Linuxem nebo na macOS většinou běží agent už od přihlášení a tenhle krok odpadá.',
      link: ['ssh-agent(1)', man('ssh-agent', 'DESCRIPTION')],
      advice: (S, output) => (/SSH_AUTH_SOCK=/.test(output) ? 'Agent běží, ale proměnné se jen vypsaly, takže o něm terminál neví. Pusť ho celý i s `eval` a uvozovkami.' : null),
    },
    {
      id: 'pridej', title: 'Dej mu klíč', on: 'notebook',
      why: 'Agent je zatím prázdný. `ssh-add` přečte soukromý soubor, zeptá se na heslo a odemčený klíč předá agentovi. Na disku zůstává klíč pořád zašifrovaný.',
      command: 'ssh-add ~/.ssh/id_ed25519', parts: [['ssh-add', 'přidá klíč do agenta'], ['~/.ssh/id_ed25519', 'který; bez cesty zkusí všechny s výchozími jmény']],
      then: [`Heslo ke klíči: \`${PASS}\`. Teď naposled.`],
      check: (S) => Boolean(agentKey(S)), shows: ['Identity added'], done: 'agent drží klíč id_ed25519',
      result: '`Identity added` a za ním cesta s poznámkou klíče. Od téhle chvíle se `ssh` ptá agenta místo tebe.',
      link: ['ssh-add(1)', man('ssh-add', 'DESCRIPTION')],
    },
    {
      id: 'vypis', title: 'Zkontroluj, co agent drží', on: 'notebook',
      why: 'Agentovi můžeš dát klíčů víc a snadno zapomeneš které. Výpis ukazuje otisky, stejné, jaké znáš z `ssh-keygen -lf`.',
      command: 'ssh-add -l', parts: [['-l', 'vypiš otisky klíčů, které agent drží']],
      check: (S) => Boolean(held(S)?.some(({ blob }) => read(S, 'agent', fingerprint(blob)))), shows: [/^256 SHA256:/m], done: 'vidíš otisk klíče v agentovi',
      result: 'Jeden řádek, jeden klíč. Samotný soukromý klíč z agenta nikdo nedostane, umí jím jen podepisovat. Pozor na opačnou stranu: kdo má na tom stroji roota nebo pustí program pod tvým účtem, může si agentem nechat podepsat přihlášení taky.',
      link: ['ssh-add(1): volba -l', man('ssh-add', 'l')],
      advice: (S, output) => (/^ssh-ed25519 /m.test(output) ? 'Tohle jsou celé veřejné klíče, tak je vypisuje velké `-L`. Otisky ukáže malé: `ssh-add -l`.' : null),
    },
    {
      id: 'ticho', title: 'Přihlas se bez hesla', on: 'notebook',
      why: 'Stejný příkaz jako na začátku lekce. Klíč má pořád heslo, jen ho už nemusíš psát ty.',
      command: 'ssh vps-01 uptime', parts: [['ssh vps-01 uptime', 'beze změny, klíč teď podepíše agent']],
      check: (S) => login(S, 'vps-01', ({ how, command, code }) => how === 'agent' && (!command || code === 0)), shows: [NO_QUESTION], done: 'příkaz na vps-01 proběhl a na nic se neptal',
      result: 'Ani jeden dotaz. Zkus si to klidně třikrát po sobě nebo na vps-02. Agent slouží všem příkazům v tomhle okně, i `scp` nebo `git`.',
      link: ['ssh(1): SSH_AUTH_SOCK', man('ssh', 'SSH_AUTH_SOCK')],
      advice: (S) => (login(S, 'vps-01', ({ how }) => how !== 'agent') ? 'Dovnitř ses dostal, ale `ssh` chtělo heslo, takže klíč v agentovi není. Přidej ho: `ssh-add ~/.ssh/id_ed25519`.' : null),
    },
    {
      id: 'cas', title: 'Půjč klíč jen na hodinu', on: 'notebook',
      why: 'Odemčený klíč v agentovi je pohodlí i riziko: kdo si sedne k tvému odemčenému notebooku, má ho taky. Volbou `-t` určíš, za jak dlouho ho má agent sám zapomenout.',
      command: 'ssh-add -t 3600 ~/.ssh/id_ed25519', parts: [['-t 3600', 'platnost ve vteřinách; jde psát i 1h'], ['~/.ssh/id_ed25519', 'přidá se znovu, tentokrát s koncem platnosti']],
      then: [`Heslo ke klíči: \`${PASS}\`.`],
      check: (S) => Boolean(agentKey(S)?.life), shows: ['Lifetime set to'], done: 'klíč v agentovi má omezenou platnost',
      result: '`Lifetime set to` říká, jak dlouho klíč v agentovi vydrží. Potom z něj sám zmizí a `ssh` se na heslo zase zeptá. Soubor na disku se nemění.',
      link: ['ssh-add(1): volba -t', man('ssh-add', 't')],
    },
    {
      id: 'zapomen', title: 'Nech agenta zapomenout', on: 'notebook',
      why: 'Odcházíš od počítače, půjčuješ ho, nebo jen chceš mít jistotu. Jedním příkazem agent zahodí všechny klíče.',
      command: 'ssh-add -D', parts: [['-D', 'smaž z agenta všechny klíče; malé -d smaže jeden']],
      check: (S) => saw(S, 'agentCleared') && held(S)?.length === 0, shows: ['All identities removed', (S) => Boolean(keyAt(S, KEY))], done: 'agent nedrží žádný klíč',
      result: '`All identities removed` platí jen pro paměť agenta. Soubory v `~/.ssh` zůstaly, kdykoliv je přidáš znovu.',
      link: ['ssh-add(1): volba -D', man('ssh-add', 'D')],
    },
    {
      id: 'sam', title: 'Teď sám: jen co potřebuješ',
      why: 'Čeká tě práce na serverech. Klíč k nim chceš mít v agentovi, ale nejdýl na hodinu. Klíč od GitHubu dnes nepotřebuješ, takže v agentovi nemá co dělat. Nakonec se bez hesla přihlas na vps-02.',
      goals: [
        { text: 'Agent drží klíč id_ed25519 s platností nejvýš jednu hodinu.', check: (S) => { const key = agentKey(S); return Boolean(key?.life) && key.life <= 3600; } },
        { text: 'Klíč id_github v agentovi není.', check: (S) => held(S) !== null && !agentHasGitHub(S) },
        { text: 'Na vps-02 ses přihlásil přes agenta.', check: (S) => login(S, 'vps-02', (one) => one.how === 'agent' && keyed(S, 'vps-02')(one)) },
      ],
      help: [['ssh-add -t 1h ~/.ssh/id_ed25519', `Heslo ke klíči je ${PASS}. Bez cesty by ssh-add zkusil všechny klíče s výchozími jmény.`], ['ssh-add -l', 'Kontrola, že tam je jen jeden klíč.'], ['ssh vps-02 uptime', 'Na nic se nezeptá.']],
      result: 'Klíč má na disku heslo, ty ho píšeš jednou za hodinu a agent drží jen to, co zrovna potřebuješ.',
      link: ['ssh_config(5): AddKeysToAgent', man('ssh_config', 'AddKeysToAgent')],
      advice(S, output) {
        if (held(S) === null) return 'V tomhle okně agent neběží. Buď ho spusť, nebo se vrať do okna, kde ho máš.';
        if (agentHasGitHub(S)) return 'V agentovi je i klíč od GitHubu. Jeden klíč vyhodíš přes `ssh-add -d` a cestu k němu.';
        const key = agentKey(S);
        return key && !(key.life <= 3600) ? 'Klíč je v agentovi bez omezení nebo na moc dlouho. Přidej ho znovu s volbou `-t`.' : null;
      },
    },
  ],
  summary: ['Klíč má mít heslo a agent se stará, abys ho nepsal pořád dokola.', 'ssh-add přidá, -l vypíše, -t omezí platnost, -D všechno zapomene.', 'S volbou AddKeysToAgent yes v ~/.ssh/config si ssh přidá klíč do agenta samo, když ho poprvé odemkneš.'],
};

// ---------------------------------------------------------------- lekce 6

const oldHostKey = (S, name) => newBlob(`server ${name} pred zmenou ${S.seed}`);
const l6 = {
  id: 'zmeneny-klic', title: 'Změněný klíč serveru', about: 'REMOTE HOST IDENTIFICATION HAS CHANGED: kdy je to v pořádku a kdy průšvih.',
  setup: 'Klíč máš v agentovi, takže se tě na heslo nikdo ptát nebude. V domovské složce leží zprava.txt od poskytovatele. Zkratky vps-01 až vps-03 jsou v ~/.ssh/config.',
  world(seed) {
    const S = emptyWorld(seed);
    const key = giveKey(S, 'id_ed25519', { passphrase: PASS });
    for (const name of Object.keys(IP)) {
      addServer(S, name, Number(IP[name].slice(-2)));
      allow(S, name, key);
      know(S, name, oldHostKey(S, name));
      newHostKey(S.hosts[name], newBlob(`server ${name} po zmene ${S.seed}`));
    }
    clientConfig(S, serverEntries(Object.keys(IP)));
    runAgent(S, key);
    note(S, 'zprava.txt', `Od: podpora poskytovatele (zobrazeno v administraci po přihlášení)\n\nDnes v noci jsme kvůli vadnému disku přeinstalovali dva tvoje servery.\nData i povolené klíče jsme vrátili ze zálohy, servery ale mají nové vlastní klíče.\n\nNové otisky ED25519:\n  vps-01  ${fingerprint(S.hosts['vps-01'].hostKey)}\n  vps-02  ${fingerprint(S.hosts['vps-02'].hostKey)}\n\nOstatních serverů se výměna netýká.\n`);
    return S;
  },
  steps: [
    {
      id: 'poplach', title: 'Vyvolej poplach', on: 'notebook',
      why: 'Notebook má v `known_hosts` uložený klíč serveru z minula. Když se server prokáže jiným, `ssh` spojení odmítne ještě dřív, než cokoliv pošle. Zkus se přihlásit a hlášku si v klidu přečti celou.',
      command: 'ssh vps-01', parts: [['vps-01', 'zkratka z ~/.ssh/config']],
      check: (S) => warned(S, 'vps-01'), shows: ['REMOTE HOST IDENTIFICATION HAS CHANGED', /Offending .*known_hosts:1\b/], done: 'vidíš varování o změněném klíči',
      result: 'Hláška říká dvě možnosti: buď se někdo vložil mezi vás, nebo se klíč serveru opravdu změnil. Která to je, `ssh` neví. Na konci je řádek `Offending … known_hosts:1`, tedy soubor a číslo řádku se starým klíčem.',
      link: ['ssh(1): ověřování klíče serveru', man('ssh', 'VERIFYING_HOST_KEYS')],
      advice: (S) => (remembers(S, 'vps-01', oldHostKey(S, 'vps-01')) ? null : 'Starý záznam jsi smazal dřív, než se poplach stihl ozvat, takže tě teď `ssh` bere, jako bys volal poprvé. Vrať se tlačítkem „Od začátku“ a začni přihlášením.'),
    },
    {
      id: 'proc', title: 'Zjisti, proč se klíč změnil', on: 'notebook',
      why: 'Klíč se poctivě mění jen z pár důvodů: někdo server přeinstaloval, vyměnil mu klíče, nebo adresu dostal jiný stroj. Vždycky o tom někdo ví. Nehledej potvrzení v tom samém spojení, zeptej se jinudy: správce, administrace, telefon.',
      command: 'cat zprava.txt', parts: [['cat zprava.txt', 'zpráva od poskytovatele, přišla mimo SSH']],
      check: (S) => read(S, `read:notebook:${HOME}/zprava.txt`, fingerprint(S.hosts['vps-01'].hostKey)), shows: ['přeinstalovali'], done: 'přečetl sis zprávu od poskytovatele',
      result: 'Přeinstalace vysvětluje, proč se klíč změnil. Porovnej otisk u vps-01 ve zprávě s tím, který ti ukázalo varování. Sedí, takže je to opravdu tvůj server. Kdyby žádná zpráva nebyla, tady bys skončil a volal správci.',
      link: ['RFC 4251: útok s podvrženým serverem', 'https://www.rfc-editor.org/rfc/rfc4251.html#section-9.3.4'],
    },
    {
      id: 'stary', title: 'Podívej se, co si notebook pamatuje', on: 'notebook', begin: (S) => asAtStart(S, l6, 'vps-01'),
      why: 'Než něco smažeš, ověř si, co mažeš. `ssh-keygen` umí v `known_hosts` hledat podle adresy, a to i když jsou v něm jména schovaná. Hledá se skutečná adresa, zkratka z configu v souboru není.',
      command: `ssh-keygen -l -F ${IP['vps-01']}`, parts: [['-F', 'najdi v known_hosts tenhle server'], ['-l', 'a ukaž jen otisk, ne celý klíč'], [IP['vps-01'], 'adresa, pod kterou je zapsaný']],
      check: (S) => read(S, `found:${IP['vps-01']}`, fingerprint(oldHostKey(S, 'vps-01'))), shows: ['found: line 1', 'SHA256:'], done: 'našel sis uložený klíč serveru vps-01',
      result: 'Tohle je otisk starého klíče. Je jiný než ten ve zprávě, a proto poplach. Řádek `found: line 1` sedí s číslem řádku z varování.',
      link: ['ssh-keygen(1): volba -F', man('ssh-keygen', 'F')],
      advice(S, output) {
        const old = oldHostKey(S, 'vps-01');
        const [place] = elsewhere(S, KNOWN, (path) => remembers(S, 'vps-01', old, path));
        if (place && ![KNOWN, `${KNOWN}.old`].some((path) => remembers(S, 'vps-01', old, path))) return bringBack(S, 'V `~/.ssh/known_hosts` starý záznam není.', place, KNOWN);
        if (!remembers(S, 'vps-01', old)) return remembers(S, 'vps-01', old, `${KNOWN}.old`) ? `Starý záznam už jsi smazal. Zůstal ale v záloze, takže hledej v ní: \`ssh-keygen -l -F ${IP['vps-01']} -f ~/.ssh/known_hosts.old\`.` : 'Starý záznam už jsi smazal i ze zálohy. Vrať se tlačítkem „Od začátku“.';
        if (!/^\s*ssh-keygen\b.*-F/.test(lastCommand(S))) return null;
        return output ? 'Záznam jsi našel, ale otisk v něm není. Přidej volbu `-l`, ať ho máš s čím porovnat.' : `Pod zkratkou v souboru nic není. Hledej adresu \`${IP['vps-01']}\`.`;
      },
    },
    {
      id: 'zapomen', title: 'Zapomeň starý klíč', on: 'notebook',
      why: 'Teď víš, že je změna v pořádku, takže starý záznam může pryč. Maž jen ten jeden. Rada „smaž celý known_hosts“ tě připraví o ověření všech ostatních serverů.',
      command: `ssh-keygen -R ${IP['vps-01']}`, parts: [['-R', 'odstraň z known_hosts záznamy tohohle serveru'], [IP['vps-01'], 'jeho adresa']],
      check: (S) => !remembers(S, 'vps-01', oldHostKey(S, 'vps-01')), shows: ['known_hosts updated', 'known_hosts.old'], done: 'starý klíč serveru vps-01 v known_hosts není',
      result: '`known_hosts updated` a pod tím cesta k záloze `known_hosts.old`, kdyby ses spletl. Záznamy ostatních serverů příkaz nechal být.',
      link: ['ssh-keygen(1): volba -R', man('ssh-keygen', 'R')],
      advice: (S, output) => (/not found in/.test(output) ? `Tenhle server v souboru není. Potřebuješ adresu \`${IP['vps-01']}\`, ne zkratku.` : null),
    },
    {
      id: 'novy', title: 'Přijmi nový klíč', on: 'notebook',
      why: 'Pro notebook je to zase neznámý server, takže se zeptá jako poprvé. Odpověz až po porovnání s otiskem ze zprávy. Nejjistější je celý otisk ze zprávy do dotazu vložit, porovná se sám.',
      command: 'ssh vps-01', parts: [['ssh vps-01', 'nové první přihlášení']],
      then: ['Když otisk sedí se zprávou, odpověz `yes`.'],
      check: (S) => knows(S, 'vps-01') && inside(S, 'vps-01'), done: 'jsi na vps-01 a notebook zná jeho nový klíč',
      result: 'Jsi uvnitř a v `known_hosts` je nový klíč. Všimni si pořadí: nejdřív důvod, potom otisk a teprve nakonec mazání.',
      link: ['ssh_config(5): StrictHostKeyChecking', man('ssh_config', 'StrictHostKeyChecking')],
      advice: (S, output) => (/HAS CHANGED/.test(output) ? `Starý klíč serveru je v known_hosts zpátky. Odeber ho znovu: \`ssh-keygen -R ${IP['vps-01']}\`.` : /verification failed/.test(output) ? 'Nový klíč jsi odmítl. Pusť `ssh vps-01` znovu a porovnej otisk se zprávou.' : noShell(S, 'vps-01')),
    },
    {
      id: 'sam', title: 'Teď sám: dva servery, dva konce', begin: (S) => asAtStart(S, l6, 'vps-02', 'vps-03'),
      why: 'Přihlas se na vps-02 a zkus i vps-03. Oba budou křičet stejně. Rozhodni u každého podle zprávy od poskytovatele, jestli novému klíči věřit.',
      goals: [
        { text: 'Viděl jsi, co se stane při připojení na vps-02 i vps-03.', check: (S) => (warned(S, 'vps-02') || knows(S, 'vps-02')) && warned(S, 'vps-03') },
        { text: 'Server, u kterého je změna vysvětlená, zase používáš.', check: (S) => knows(S, 'vps-02') && login(S, 'vps-02') },
        { text: 'U serveru, kde vysvětlení chybí, zůstal v known_hosts původní klíč.', check: (S) => warned(S, 'vps-03') && !knows(S, 'vps-03') && remembers(S, 'vps-03', oldHostKey(S, 'vps-03')) },
      ],
      help: [['exit', 'Zpátky na notebook.'], ['ssh vps-02', 'Varování. Zpráva o vps-02 mluví a otisk sedí.'], [`ssh-keygen -R ${IP['vps-02']}`, 'Starý klíč pryč.'], ['ssh vps-02', 'Porovnej otisk se zprávou a odpověz yes.'], ['exit', 'Zpátky na notebook.'], ['ssh vps-03', 'Stejné varování, ale zpráva říká, že se vps-03 výměna netýká. Tady se nic nemaže a volá se poskytovateli.']],
      result: 'Dvě stejné hlášky a dvě opačná rozhodnutí. U vps-03 nikdo změnu neohlásil, takže správná reakce je nepřihlašovat se a zeptat se poskytovatele.',
      link: ['ssh(1): ověřování klíče serveru', man('ssh', 'VERIFYING_HOST_KEYS')],
      advice: (S) => (knows(S, 'vps-03') ? 'U vps-03 jsi přijal klíč, o kterém nikdo nic neřekl. Přesně na tohle útočník čeká. Vrať se přes „Začít úkol znovu“.' : remembers(S, 'vps-03', oldHostKey(S, 'vps-03')) ? null : `Smazal jsi záznam o vps-03, i když jeho změnu nikdo nevysvětlil. ${remembers(S, 'vps-03', oldHostKey(S, 'vps-03'), `${KNOWN}.old`) ? 'Původní soubor je v `~/.ssh/known_hosts.old`, nebo začni úkol znovu.' : 'Začni úkol znovu.'}`),
    },
  ],
  summary: ['Varování o změněném klíči znamená stop. Nejdřív zjisti důvod jinou cestou.', 'Když je vysvětlené a otisk sedí, smaž jen ten jeden záznam přes ssh-keygen -R.', 'Bez vysvětlení se nepřihlašuj a nic nemaž.'],
};

// ---------------------------------------------------------------- lekce 7

const DROP = '/etc/ssh/sshd_config.d/10-zabezpeceni.conf';
const CLOUD = '/etc/ssh/sshd_config.d/50-cloud-init.conf';
const HARDEN = 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n';
const SIDE_DOOR = '`PasswordAuthentication no` nestačí, dokud je zapnuté `KbdInteractiveAuthentication`: server se na heslo zeptá druhou cestou. Dej na `no` obojí.';
const SSHD_WORDS = ['passwordauthentication', 'permitrootlogin'];
const sawValue = (S, word) => new RegExp(`^${word} \\S`, 'm').test(saw(S, 'sshd-T:vps-01') ?? '');
/** Co z výpisu `sshd -T` hráči ještě chybí: celý řádek, nebo jen jeho hodnota, kterou zahodil filtr. */
function sshdRow(S) {
  const word = SSHD_WORDS.find((one) => !sawValue(S, one));
  if (!saw(S, 'sshd-T:vps-01') || !word) return null;
  return read(S, 'sshd-T:vps-01', word) ? `U \`${word}\` vidíš jen jméno, hodnotu ti filtr zahodil. Nech si vypsat celé řádky.` : `Ještě ti chybí řádek \`${word}\`.`;
}
const l7 = {
  id: 'zabezpeceni', title: 'Zamkni server', about: 'Zákaz hesla a roota v sshd_config, sshd -t, reload a druhé okno pro jistotu.',
  setup: 'Klíč je v agentovi a otevírá vps-01 i vps-02. Oba servery zatím pouštějí i heslem. Budeš potřebovat obě okna terminálu, přepínají se nahoře nad ním nebo příkazem okno 1 a okno 2.',
  world(seed) {
    const S = emptyWorld(seed);
    const key = giveKey(S, 'id_ed25519', { passphrase: PASS });
    addServer(S, 'vps-01', 11, { passwords: { deploy: L1_PASSWORD['vps-01'], root: 'toor' }, drops: { '50-cloud-init.conf': 'PasswordAuthentication yes\n' } });
    addServer(S, 'vps-02', 12, { passwords: { deploy: L1_PASSWORD['vps-02'], root: 'toor' }, drops: { '10-zabezpeceni.conf': 'PasswordAuthentification no\nPermitRootLogin no\n', '50-cloud-init.conf': 'PasswordAuthentication yes\n' } });
    for (const name of ['vps-01', 'vps-02']) {
      know(S, name);
      allow(S, name, key);
      S.hosts[name].sshd.conf = { ...S.hosts[name].sshd.conf, passwordauthentication: 'yes', permitrootlogin: 'prohibit-password' };
    }
    clientConfig(S, serverEntries(['vps-01', 'vps-02']));
    runAgent(S, key);
    return S;
  },
  steps: [
    {
      id: 'prihlas', title: 'Přihlas se a okno si nech', window: 1,
      why: 'Na veřejné adrese zkouší hesla roboti nepřetržitě. Když je server nebere, nemají co hádat. Jenže když nastavení SSH pokazíš, zamkneš ven i sebe. Proto si tohle spojení nech otevřené až do konce lekce, je to tvoje pojistka.',
      command: 'ssh vps-01', parts: [['ssh vps-01', 'první spojení, které zůstane otevřené']],
      check: (S) => opened(S, 'vps-01') > 0, done: 'jsi na vps-01',
      result: 'Jednou navázané spojení přežije i změnu nastavení a reload služby. Nová pravidla platí až pro další přihlášení.',
      link: ['Ubuntu Server: OpenSSH', 'https://ubuntu.com/server/docs/how-to/security/openssh-server/'],
    },
    {
      id: 'stav', title: 'Zjisti, co platí teď', on: 'vps-01',
      why: 'Nastavení serveru se skládá z několika souborů a výchozích hodnot, takže čtení jednoho z nich lže. `sshd -T` soubory přečte a vypíše výsledek, který z nich opravdu vyjde. Zajímají tě dva řádky: heslo a root.',
      command: 'sudo sshd -T | grep -iE "passwordauth|permitroot"', parts: [['sudo sshd -T', 'vypiš výsledné nastavení serveru; pozor, velké T'], ['|', 'pošli výpis dalšímu příkazu'], ['grep -iE', 'nech jen řádky, které odpovídají; na velikosti písmen nezáleží'], ['"passwordauth|permitroot"', 'jeden, nebo druhý text']],
      check: (S) => SSHD_WORDS.every((word) => sawValue(S, word)), shows: ['passwordauthentication yes', 'permitrootlogin without-password'], done: 'vidíš, co server dělá s heslem a s rootem',
      result: '`passwordauthentication yes`: server bere hesla. `permitrootlogin without-password` je starší jméno pro `prohibit-password` a neznamená „bez hesla dovnitř“: root se heslem nepřihlásí, klíčem ano. Pozor, výpis ukazuje soubory na disku. Služba podle nich pojede, až je načte.',
      link: ['sshd(8): volba -T', man('sshd', 'T')],
      advice: (S, output) => (/no hostkeys available/.test(output) ? 'Bez `sudo` si `sshd` nepřečte klíče serveru. Přidej ho na začátek.' : sshdRow(S)),
    },
    {
      id: 'soubory', title: 'Najdi, kde se to nastavuje', on: 'vps-01',
      why: 'Hlavní soubor je `/etc/ssh/sshd_config`. Na Ubuntu a Debianu si hned na začátku načítá všechno ze složky `sshd_config.d`. Vlastní změny patří tam: aktualizace systému ti je nepřepíše a jedním smazáním je vrátíš.',
      command: 'ls /etc/ssh/sshd_config.d', parts: [['/etc/ssh/sshd_config.d', 'složka s doplňky nastavení, čtou se podle abecedy']],
      check: (S) => read(S, 'ls:vps-01:/etc/ssh/sshd_config.d', '50-cloud-init.conf') || read(S, `read:vps-01:${CLOUD}`, 'PasswordAuthentication'), shows: ['50-cloud-init.conf', (S) => text(S, 'vps-01', CLOUD).includes('PasswordAuthentication yes')], done: 'víš, jaké doplňky na serveru jsou',
      result: 'Leží tu `50-cloud-init.conf`, který při instalaci zapsal poskytovatel, a je v něm `PasswordAuthentication yes`. U `sshd` platí první nalezená hodnota, ne poslední. Tvůj soubor proto musí být v abecedě dřív, třeba s číslem 10.',
      link: ['sshd_config(5): Include', man('sshd_config', 'Include')],
    },
    {
      id: 'zapis', title: 'Zakaž heslo i roota', on: 'vps-01',
      why: 'Tři řádky. První zakáže přihlášení heslem, druhý jeho dvojníka, přes kterého se server umí na heslo zeptat taky, a třetí přihlášení roota úplně. Správce se hlásí za sebe a na práva roota má `sudo`, takže je v logu vidět, kdo to byl.',
      command: `sudo nano ${DROP}`, parts: [['sudo nano', 'soubory v /etc smí měnit jen root'], ['10-zabezpeceni.conf', 'číslo 10 se čte dřív než 50'], ['.conf', 'jiná koncovka by se nenačetla']],
      then: ['Vepiš obsah, který vidíš níž, ulož ho a editor zavři.'], file: [DROP, HARDEN],
      check: (S) => { const { conf, wrong } = readConfig(S.hosts['vps-01']); return !wrong.length && hardened(conf); }, shows: [(S) => !hardened(S.hosts['vps-01'].sshd.conf)], done: 'v souborech je zakázané heslo i root',
      result: 'Soubor je na disku, ale server pořád jede podle starého nastavení. Služba si ho přečte, až jí řekneš.',
      link: ['sshd_config(5): PasswordAuthentication', man('sshd_config', 'PasswordAuthentication')],
      advice(S) {
        const { conf, from, wrong } = readConfig(S.hosts['vps-01']);
        const trouble = sshdTrouble(S, 'vps-01');
        if (trouble) return trouble;
        if (wrong.length) return `V nastavení je chyba: \`${wrong[0]}\`. Otevři soubor znovu a oprav ji.`;
        if (!S.hosts['vps-01'].fs[DROP] && !Object.keys(from).length) return null;
        if (conf.passwordauthentication === 'yes' && conf.permitrootlogin === 'no') return `Heslo je pořád povolené, protože dřív platí hodnota z \`${from.passwordauthentication ?? 'výchozího nastavení'}\`. Tvůj soubor musí být v abecedě před ním a být v něm \`PasswordAuthentication no\`.`;
        return conf.passwordauthentication === 'no' ? 'Heslo je zakázané, ještě chybí `PermitRootLogin no`.' : null;
      },
    },
    {
      id: 'kontrola', title: 'Zkontroluj zápis, než ho pustíš', on: 'vps-01',
      why: 'Překlep v nastavení SSH je drahý: služba s ním po restartu nenaběhne a nikdo se nepřihlásí. `sshd -t` soubory jen přečte a řekne, jestli dávají smysl. Nic nespustí.',
      command: 'sudo sshd -t', parts: [['-t', 'test: zkontroluj nastavení a skonči; malé t']],
      check: (S) => { const seen = saw(S, 'sshd-t:vps-01'); return Boolean(seen) && hardened(seen); }, shows: [SILENT], done: '`sshd -t` prošel nad novým nastavením',
      result: 'Žádný výpis znamená, že je zápis v pořádku. Kdyby v něm byla chyba, dostaneš soubor i číslo řádku. Jestli nastavení dělá to, co chceš, tenhle test nepozná. To zjistíš až přihlášením.',
      link: ['sshd(8): volba -t', man('sshd', 't')],
    },
    {
      id: 'reload', title: 'Načti nové nastavení', on: 'vps-01',
      why: '`reload` řekne běžící službě, ať si nastavení přečte znovu. Na Ubuntu si ho předtím sama otestuje a při chybě nechá běžet to staré. `restart` by službu nejdřív zastavil a s chybou by už nenaběhla.',
      command: 'sudo systemctl reload ssh', parts: [['systemctl', 'ovládá služby systému'], ['reload', 'načti nastavení znovu, bez zastavení'], ['ssh', 'jméno služby na Ubuntu a Debianu; jinde sshd']],
      check: (S) => hardened(S.hosts['vps-01'].sshd.conf), shows: [SILENT, (S) => opened(S, 'vps-01') > 0], done: 'běžící server už hesla ani roota nepouští',
      result: 'Ticho je dobře. Tvoje spojení běží dál, jak jsme si slíbili. Teď ale nevíš, jestli by ses dostal dovnitř znovu, takže tohle okno rozhodně nezavírej.',
      link: ['systemctl(1): reload', 'https://man7.org/linux/man-pages/man1/systemctl.1.html'],
      advice: (S, output) => (/sshd\.service not found/.test(output) ? 'Na Ubuntu se služba jmenuje `ssh`, bez „d“ na konci.' : S.hosts['vps-01'].sshd.active ? null : sshdTrouble(S, 'vps-01')),
    },
    {
      id: 'druhe', title: 'Vyzkoušej to z druhého okna', on: 'notebook', window: 2,
      why: 'Přepni se do druhého okna, tam jsi na notebooku. Nové přihlášení projde celou kontrolou podle nového nastavení. Kdyby neprošlo, máš v prvním okně pořád otevřené dveře a všechno vrátíš.',
      command: 'ssh vps-01', parts: [['ssh vps-01', 'nové spojení, první zůstává otevřené']],
      check: (S) => login(S, 'vps-01', ({ shell, how }) => shell && how !== 'password') && opened(S, 'vps-01') === 2, shows: [(S) => hardened(S.hosts['vps-01'].sshd.conf)], done: 'v obou oknech jsi na vps-01',
      result: 'Klíč funguje i po změně, takže ses venku nezamkl. Teprve teď je bezpečné přemýšlet o zavření prvního okna.',
      link: ['sshd_config(5): PubkeyAuthentication', man('sshd_config', 'PubkeyAuthentication')],
      advice(S) {
        if (noShell(S, 'vps-01')) return noShell(S, 'vps-01');
        const empty = windowsOf(S).findIndex(({ shell }) => !shell.some(({ host }) => host === 'vps-01')) + 1;
        return login(S, 'vps-01') && empty ? `Přihlášení prošlo, ale v okně ${empty} na vps-01 nejsi. Přihlas se i tam, ať máš otevřená obě.` : null;
      },
    },
    {
      id: 'bez-klice', title: 'Ověř, že heslo opravdu neprojde', window: 2,
      why: 'Že klíč funguje, nedokazuje, že heslo nefunguje. Zakaž klientovi klíč a uvidíš, co server nabídne, když mu zbyde jen heslo.',
      command: 'exit\nssh -o PubkeyAuthentication=no vps-01', parts: [['exit', 'v druhém okně zpátky na notebook'], ['-o PubkeyAuthentication=no', 'tentokrát klíč vůbec nenabízej']],
      check: (S) => refused(S, 'vps-01', ({ blobs, offered }) => !blobs.length && offered.join() === 'publickey'), shows: ['Permission denied (publickey)'], done: 'server tě bez klíče odmítl a na heslo se ani nezeptal',
      result: '`Permission denied (publickey)`. V závorce je seznam toho, co server přijímá, a heslo v něm už není. Robot, který zkouší hesla, končí tady.',
      link: ['ssh_config(5): PubkeyAuthentication', man('ssh_config', 'PubkeyAuthentication')],
    },
    {
      id: 'sam', title: 'Teď sám: rozdělaná práce', begin: (S) => asAtStart(S, l7, 'vps-02'),
      why: 'Na vps-02 se o totéž někdo pokoušel před tebou a nechal to napůl. Server pořád bere hesla. Zjisti proč, oprav to a ověř novým přihlášením. Sudo máš, heslo nepotřebuješ.',
      goals: [
        { text: 'Běžící server vps-02 nepřijímá heslo.', check: (S) => S.hosts['vps-02'].sshd.active && noPassword(S.hosts['vps-02'].sshd.conf) },
        { text: 'Root se na vps-02 nepřihlásí vůbec.', check: (S) => S.hosts['vps-02'].sshd.conf.permitrootlogin === 'no' },
        { text: 'Po změně ses na vps-02 znovu přihlásil klíčem.', check: (S) => S.hosts['vps-02'].sshd.active && afterLock(S, 'vps-02') },
      ],
      help: [['ssh vps-02', 'V druhém okně, jsi tam na notebooku. Tohle spojení si nech otevřené.'], ['sudo sshd -t', 'Řekne soubor, řádek i špatné slovo: Authentification místo Authentication.'], [`sudo nano ${DROP}`, `Oprav ho, má v něm být:\n${HARDEN}`], ['sudo sshd -t', 'Teď už bez výpisu.'], ['sudo systemctl reload ssh', 'Načti opravené nastavení.'], ['exit', 'V prvním okně, to je ještě na vps-01.'], ['ssh vps-02', 'Pořád tam: nové přihlášení po změně, zatímco to staré drží druhé okno.']],
      result: 'Kvůli překlepu v jednom slově se nové nastavení nikdy nenačetlo. Server dál jel podle starého a bral hesla, i když si všichni mysleli, že ne, a při nejbližším restartu by `sshd` vůbec nenaběhl. Proto se zabezpečení ověřuje zvenku, ne pohledem do souboru.',
      link: ['sshd_config(5): PermitRootLogin', man('sshd_config', 'PermitRootLogin')],
      advice(S) {
        const host = S.hosts['vps-02'];
        const { conf, from, wrong } = readConfig(host);
        if (host.sshd.active && !wrong.length && hardened(conf) && !hardened(host.sshd.conf)) return 'V souborech už to je správně, běžící služba o tom ale ještě neví.';
        if (sshdTrouble(S, 'vps-02')) return sshdTrouble(S, 'vps-02');
        return !wrong.length && conf.passwordauthentication === 'yes' ? `Zápis je v pořádku, ale heslo povoluje \`${from.passwordauthentication ?? 'výchozí hodnota'}\` a platí první nalezená hodnota.` : null;
      },
    },
  ],
  summary: ['Heslo i roota zakazuješ ve vlastním souboru v sshd_config.d. Platí první nalezená hodnota.', 'Pořadí: sshd -t, reload, nové přihlášení z druhého okna. První spojení zavírej až nakonec.', 'Zabezpečení ověřuj zvenku: zkus se přihlásit tak, jak by to nemělo jít.'],
};

// ---------------------------------------------------------------- lekce 8

const PAGE = 'Statistiky hry: 128 hráčů online, 0 chyb.';
const panelCode = (S) => `KRYPTA-${String((S.seed * 7919) % 9000 + 1000)}`;
const withLine = (S, name, wanted) => Object.entries(S.hosts[name].fs).some(([path, node]) => node.t === 'f' && /^\/(home|tmp)\//.test(path) && node.c.includes(wanted));
const l8 = {
  id: 'kopie-a-tunely', title: 'Kopírování a tunely', about: 'scp tam i zpět a ssh -L ke službě, která zvenku není vidět.',
  setup: 'Klíč je v agentovi, zkratky vps-01 a vps-02 fungují. Na vps-01 běží stránka se statistikami na portu 3000 a na vps-02 panel na portu 9000. Zvenku ani jedno vidět není. V domovské složce máš uvitani.txt.',
  world(seed) {
    const S = emptyWorld(seed);
    const key = giveKey(S, 'id_ed25519', { passphrase: PASS });
    addServer(S, 'vps-01', 11, { web: [{ port: 3000, bind: '127.0.0.1', name: 'statistiky', body: PAGE }], files: { '/home/deploy/zaloha.sql': '-- záloha databáze hry\nINSERT INTO hraci VALUES (\'Pepa69\', 42);\n' } });
    addServer(S, 'vps-02', 12, { web: [{ port: 9000, bind: '127.0.0.1', name: 'panel', body: `Panel správce. Kód pro dnešek: ${panelCode(S)}` }] });
    for (const name of ['vps-01', 'vps-02']) {
      know(S, name);
      allow(S, name, key);
    }
    clientConfig(S, serverEntries(['vps-01', 'vps-02']));
    note(S, 'uvitani.txt', 'Vítej v Kryptě. Boss je dole, zlato taky.\n');
    runAgent(S, key);
    return S;
  },
  steps: [
    {
      id: 'tam', title: 'Pošli soubor na server', on: 'notebook',
      why: '`scp` kopíruje soubory přes SSH, takže používá stejné klíče, zkratky i `known_hosts`. Píše se jako `cp`: odkud a kam. Vzdálená strana má před cestou jméno serveru a dvojtečku.',
      command: 'scp uvitani.txt vps-01:/tmp/', parts: [['scp', 'kopie přes SSH'], ['uvitani.txt', 'odkud: soubor na notebooku'], ['vps-01:', 'dvojtečka znamená „na tomhle serveru“'], ['/tmp/', 'kam na serveru; samotná dvojtečka by byla domovská složka']],
      check: (S) => withLine(S, 'vps-01', text(S, 'notebook', `${HOME}/uvitani.txt`) || 'Vítej v Kryptě'), shows: ['100%'], done: 'uvitani.txt leží i na vps-01',
      result: 'Řádek ukazuje jméno, kolik procent je přenesených, velikost, rychlost a čas. Nic se nespouštělo ani neotvíralo, soubor je prostě tam.',
      link: ['scp(1)', man('scp', 'DESCRIPTION')],
      advice: (S) => noColon(S, 'vps-01'),
    },
    {
      id: 'zpet', title: 'Stáhni zálohu k sobě', on: 'notebook',
      why: 'Opačný směr je stejný příkaz, jen je server na prvním místě. Příkaz pouštíš pořád z notebooku. Kdybys ho pustil na serveru, hledal by tvůj notebook, a ten zvenku vidět není.',
      command: 'scp vps-01:zaloha.sql .', parts: [['vps-01:zaloha.sql', 'odkud: domovská složka uživatele deploy na serveru'], ['.', 'kam: složka, ve které právě jsi']],
      check: (S) => Object.values(disk(S)).some((node) => node.t === 'f' && node.c.includes('záloha databáze hry')), done: 'zaloha.sql je na tvém notebooku',
      result: 'Cesta bez lomítka na začátku se počítá od domovské složky na serveru. Tečka znamená tady. Na celé složky existuje `-r` a na opakované kopie bude lepší `rsync`, který posílá jen rozdíly.',
      link: ['scp(1): volba -r', man('scp', 'r')],
      advice: (S, output) => (/No such file/.test(output) ? 'Soubor leží přímo v domovské složce uživatele deploy, takže za dvojtečkou stačí `zaloha.sql`.' : null),
    },
    {
      id: 'porty', title: 'Najdi službu, která není vidět', on: 'notebook',
      why: 'Na vps-01 běží stránka se statistikami. Podívej se, na jaké adrese poslouchá. Přihlašovat se kvůli tomu nemusíš, příkaz pustíš na dálku.',
      command: 'ssh vps-01 ss -tln', parts: [['ssh vps-01', 'na serveru spusť…'], ['ss', '…výpis síťových spojení'], ['-t', 'jen TCP'], ['-l', 'jen ty, kdo poslouchají'], ['-n', 'porty jako čísla']],
      check: (S) => read(S, 'ss:vps-01', '127.0.0.1:3000'), shows: ['0.0.0.0:22', '127.0.0.1:3000'], done: 'vidíš, kdo na vps-01 poslouchá',
      result: 'Všimni si adres. `0.0.0.0:22` je SSH a poslouchá všem. `127.0.0.1:3000` je stránka se statistikami a poslouchá jen sama sobě: na adresu 127.0.0.1 se dostane jen program na tomtéž stroji. Tak to má u vnitřních služeb být.',
      link: ['ss(8)', 'https://man7.org/linux/man-pages/man8/ss.8.html'],
    },
    {
      id: 'zvenku', title: 'Zkus to zvenku', on: 'notebook',
      why: 'Ať máš jistotu, že se k ní z notebooku napřímo nedostaneš.',
      command: `curl http://${IP['vps-01']}:3000`, parts: [['curl', 'stáhne stránku a vypíše ji'], [`${IP['vps-01']}:3000`, 'adresa serveru a port služby']],
      check: (S) => read(S, 'refused:notebook:vps-01:3000', 'connect'), done: 'přímé spojení na port 3000 skončilo odmítnutím',
      advice: (S, output) => (/^\s*curl\b/.test(lastCommand(S)) && here(S) === 'notebook' && !output ? 'Příkaz nic nevypsal, takže nevíš, jak to dopadlo. Chybu schovala volba `-s` nebo přesměrování, pusť ho bez nich.' : null),
      result: 'Spojení server odmítl: na jeho veřejné adrese port 3000 nikdo neobsluhuje. Otevírat ho do světa nechceš. Potřebuješ si k němu udělat soukromou cestu.',
      link: ['curl: manuál', 'https://curl.se/docs/manpage.html'],
    },
    {
      id: 'tunel', title: 'Otevři tunel', on: 'notebook', window: 1,
      why: 'Volba `-L` otevře port na tvém notebooku a všechno, co na něj přijde, pošle šifrovaným spojením na server. Ten to teprve předá dál. Ta druhá adresa se tedy počítá z pohledu serveru: `localhost` je tam vps-01, ne ty.',
      command: 'ssh -L 8080:localhost:3000 vps-01', parts: [['-L', 'local forward, přesměrování z mého portu'], ['8080', 'port na tvém notebooku, vyber si volný'], ['localhost:3000', 'kam to má server předat, viděno z něj'], ['vps-01', 'přes který server tunel vede']],
      check: (S) => tunnels(S).some(({ client, host, toPort }) => client === 'notebook' && host === 'vps-01' && toPort === 3000), shows: ['Welcome to Ubuntu'], done: 'z notebooku vede tunel na port 3000 serveru vps-01',
      result: 'Vypadá to jako obyčejné přihlášení a taky to jedno je. Tunel žije, dokud je tohle spojení otevřené. S volbou `-N` navíc by se terminál na serveru vůbec neotevřel a spojení by drželo jen tunel.',
      link: ['ssh(1): volba -L', man('ssh', 'L')],
      advice: (S, output) => (/Address already in use/.test(output) ? 'Tenhle port už na notebooku něco drží. Nejspíš máš tunel otevřený v druhém okně. Zavři ho, nebo vyber jiné číslo.' : null),
    },
    {
      id: 'skrz', title: 'Podívej se skrz', on: 'notebook', window: 2,
      why: 'První okno drží tunel, takže zkoušej z druhého. Ptáš se sám sebe, na svém portu 8080. Úplně stejně bys tu adresu otevřel v prohlížeči.',
      command: 'curl http://localhost:8080', parts: [['localhost', 'tvůj notebook'], ['8080', 'začátek tunelu']],
      check: (S) => saw(S, 'tunnel:vps-01:3000'), shows: [PAGE], done: 'stránka se statistikami odpověděla přes tunel',
      result: 'Odpověděla stránka, která na internetu není. Server ji nemusel nikomu otevřít a cestou je všechno zašifrované. Takhle se chodí na databáze, administrace a monitoring.',
      link: ['ssh(1): TCP forwarding', man('ssh', 'TCP_FORWARDING')],
      advice: (S, output) => (/refused|Failed to connect/.test(output) ? 'Na tomhle portu tunel nezačíná. Musí být otevřený v prvním okně a číslo musí sedět s tím prvním za `-L`.' : /wrong version number/.test(output) ? 'Tunel funguje, ale stránka na jeho konci mluví obyčejným http. Napiš `http://` místo `https://`. Šifrování cestou obstará SSH.' : null),
    },
    {
      id: 'zavri', title: 'Zavři tunel', window: 1,
      why: 'Otevřený tunel je otevřená cesta dovnitř. Až ji nepotřebuješ, zavři ji. Stačí ukončit spojení, které ho drží, tedy to v prvním okně.',
      command: 'exit', parts: [['exit', 'konec spojení i tunelu; tunel s -N ukončíš přes Ctrl+C']],
      check: (S) => !tunnels(S).length, done: 'žádný tunel není otevřený',
      result: 'Port 8080 na notebooku je zase volný. Druhé okno by teď dostalo odmítnuté spojení. Když ti `exit` někdy zůstane viset, drží tunel otevřená stránka v prohlížeči: zavři ji, nebo dej Ctrl+C.',
      link: ['ssh_config(5): LocalForward', man('ssh_config', 'LocalForward')],
    },
    {
      id: 'sam', title: 'Teď sám: kód z panelu',
      why: 'Na vps-02 poslouchá na portu 9000 panel správce, zvenku nedostupný. Podívej se na něj z notebooku přes tunel, kód, který ukazuje, ulož do souboru `kod.txt` a ten nahraj na vps-02 do domovské složky. Pak po sobě ukliď.',
      goals: [
        { text: 'Panel na vps-02 ti odpověděl přes tunel.', check: (S) => saw(S, 'tunnel:vps-02:9000') > S.course.mark },
        { text: 'V domovské složce na vps-02 je kod.txt se správným kódem.', check: (S) => text(S, 'vps-02', '/home/deploy/kod.txt').includes(panelCode(S)) },
        { text: 'Tunel je zavřený.', check: (S) => saw(S, 'tunnel:vps-02:9000') > S.course.mark && !tunnels(S).length },
      ],
      help: [['ssh -L 9000:localhost:9000 vps-02', 'V prvním okně. Drží tunel.'], ['curl http://localhost:9000 > kod.txt', 'V druhém okně. Šipka uloží výpis do souboru.'], ['scp kod.txt vps-02:', 'Dvojtečka na konci je domovská složka na serveru.'], ['exit', 'V prvním okně, tunel se zavře.']],
      result: 'Dostal ses ke službě, kterou internet nevidí, a nemusel jsi kvůli tomu nic otevírat.',
      link: ['ssh(1): TCP forwarding', man('ssh', 'TCP_FORWARDING')],
      advice: (S) => noColon(S, 'vps-02'),
    },
  ],
  summary: ['scp odkud kam, vzdálená strana má tvar server:cesta. Pouští se vždycky z notebooku.', 'ssh -L můj-port:adresa-viděná-ze-serveru:port udělá soukromou cestu ke službě, která není na internetu.', 'Tunel žije stejně dlouho jako spojení, které ho otevřelo.'],
};

// ---------------------------------------------------------------- lekce 9

const OLD = `${HOME}/zaloha/stary_klic`;
const L9_PASSWORD = PASSWORDS['vps-03'];
const l9 = {
  id: 'ztraceny-notebook', title: 'Ztracený notebook', about: 'Jak odebrat klíč ze serverů i z GitHubu. A zkouška z celého tématu.',
  setup: 'Starý notebook zůstal ve vlaku i s klíčem. Sedíš u nového, jeho klíč id_ed25519 máš v agentovi a servery ho už znají. Kopii starého klíče máš v ~/zaloha, abys mohl vyzkoušet, že přestal platit.',
  world(seed) {
    const S = emptyWorld(seed);
    const old = giveKey(S, 'stary_klic', { comment: 'dev@stary-notebook', folder: `${HOME}/zaloha` });
    const key = giveKey(S, 'id_ed25519', { comment: 'dev@novy-notebook', passphrase: PASS });
    for (const name of ['vps-01', 'vps-02']) {
      addServer(S, name, Number(IP[name].slice(-2)));
      know(S, name);
      allow(S, name, old, key);
    }
    addServer(S, 'vps-03', 13, { passwords: { deploy: L9_PASSWORD, root: 'toor' }, drops: { '50-cloud-init.conf': 'PasswordAuthentication yes\n' } });
    addGitHub(S);
    know(S, 'github.com');
    allow(S, 'github.com', old, key);
    clientConfig(S, `${serverEntries(['vps-01', 'vps-02'])}\n${GITHUB_ENTRY.replace('id_github', 'id_ed25519')}`);
    note(S, 'poznamky.txt', `Nový server od poskytovatele\n\nvps-03\n  adresa:   ${IP['vps-03']}\n  uživatel: deploy\n  heslo:    ${L9_PASSWORD}\n  otisk:    ${fingerprint(S.hosts['vps-03'].hostKey)}\n`);
    note(S, 'uvitani.txt', 'Vítej v Kryptě. Boss je dole, zlato taky.\n');
    runAgent(S, key);
    return S;
  },
  steps: [
    {
      id: 'kdo', title: 'Zjisti, kdo má na server klíč', on: 'notebook',
      why: 'Starý klíč nezrušíš na dálku a změna jeho hesla nepomůže, kopie na ztraceném disku má pořád to původní. Spolehlivě pomůže smazat jeho veřejnou polovinu všude, kde ji máš. Začni tím, co na serveru je.',
      command: 'ssh vps-01 cat .ssh/authorized_keys', parts: [['ssh vps-01', 'na serveru spusť…'], ['cat .ssh/authorized_keys', '…výpis povolených klíčů; cesta se počítá od domovské složky']],
      check: (S) => read(S, 'read:vps-01:/home/deploy/.ssh/authorized_keys', ...authorized(S.hosts['vps-01'], 'deploy').map(({ blob }) => blob)) || printsAll(S, 'vps-01'), shows: ['dev@stary-notebook', 'dev@novy-notebook', (S) => authorized(S.hosts['vps-01'], 'deploy').length === 2], done: 'vidíš, které klíče vps-01 pouští',
      result: 'Dva řádky, dva klíče. Poznáš je podle poznámky na konci: `dev@stary-notebook` je ten ztracený, `dev@novy-notebook` tenhle. Teď se vyplatilo, že má klíč poznámku a že nejsou všude bez popisu.',
      link: ['sshd(8): formát authorized_keys', man('sshd', 'AUTHORIZED_KEYS_FILE_FORMAT')],
    },
    {
      id: 'otisky', title: 'Ověř si to otiskem', on: 'notebook',
      why: 'Poznámku může mít kdokoliv jakoukoliv, spolehlivý je až otisk. Vypiš otisky všech klíčů v seznamu. Kdybys znal jen otisk ztraceného klíče, třeba z logu, našel bys ho právě takhle.',
      command: 'ssh vps-01 ssh-keygen -lf .ssh/authorized_keys', parts: [['ssh-keygen -l', 'vypiš otisky'], ['-f .ssh/authorized_keys', 'umí i soubor, kde je klíčů víc']],
      check: (S) => printsAll(S, 'vps-01'), shows: [(S, output) => output.match(/^256 SHA256:/gm)?.length === authorized(S.hosts['vps-01'], 'deploy').length], done: 'máš otisky všech povolených klíčů',
      result: 'Každý řádek patří jednomu klíči ve stejném pořadí jako v souboru. Otisk svého nového klíče si můžeš porovnat přes `ssh-add -l`.',
      link: ['ssh-keygen(1): volba -l', man('ssh-keygen', 'l')],
    },
    {
      id: 'dovnitr', title: 'Přihlas se na server', on: 'notebook',
      why: 'Budeš upravovat soubor, který rozhoduje, jestli se sem ještě někdy dostaneš. Proto se na server přihlas a spojení si nech, dokud změnu neověříš.',
      command: 'ssh vps-01', parts: [['ssh vps-01', 'novým klíčem z agenta']],
      check: (S) => opened(S, 'vps-01') > 0, shows: [ON_SERVER], done: 'jsi na vps-01',
      result: 'Jsi na serveru. Řádek nového klíče `dev@novy-notebook` za chvíli nesmíš smazat, jinak by ses sem příště nedostal.',
      link: ['ssh(1): přihlášení klíčem', man('ssh', 'AUTHENTICATION')],
    },
    {
      id: 'smaz', title: 'Smaž starý klíč', on: 'vps-01',
      why: 'V editoru smaž celý řádek, který končí `dev@stary-notebook`. Ten s `dev@novy-notebook` nech být. Služba se nerestartuje, seznam se čte při každém přihlášení.',
      command: 'nano ~/.ssh/authorized_keys', parts: [['nano', 'editor'], ['~/.ssh/authorized_keys', 'seznam klíčů, které smí dovnitř jako deploy']],
      then: ['Smaž řádek `dev@stary-notebook`, ulož soubor a zavři editor.'],
      check: (S) => !opens(S, 'vps-01', oldBlob(S)) && opens(S, 'vps-01', keyAt(S, KEY)?.blob), done: 'v seznamu na vps-01 zůstal jen nový klíč',
      result: 'Ztracený klíč na tenhle server už nepustí. Pozor na jednu věc: spojení, které by s ním měl někdo otevřené z dřívějška, tímhle neskončí. To se musí ukončit zvlášť.',
      link: ['sshd_config(5): AuthorizedKeysFile', man('sshd_config', 'AuthorizedKeysFile')],
      advice: (S) => shutOut(S, 'vps-01'),
    },
    {
      id: 'zkouska', title: 'Vyzkoušej ztracený klíč',
      why: 'Buď na chvíli zlodějem. Kopii starého klíče máš v záloze, takže s ním zkus dovnitř. `IdentitiesOnly=yes` je tu důležité: bez něj by `ssh` nabídlo i nový klíč z agenta, ten by prošel a ty by sis myslel, že starý pořád platí. A jen s `PreferredAuthentications=publickey` se `ssh` nepřepne na heslo účtu.',
      command: `exit\nssh -i ~/zaloha/stary_klic -o IdentitiesOnly=yes -o PreferredAuthentications=publickey deploy@${IP['vps-01']}`, parts: [['exit', 'zpátky na notebook'], ['-i ~/zaloha/stary_klic', 'kopie ztraceného klíče'], ['-o IdentitiesOnly=yes', 'nenabízej nic z agenta'], ['-o PreferredAuthentications=publickey', 'jen klíčem, ne heslem účtu']],
      check: (S) => refused(S, 'vps-01', ({ blobs }) => blobs.length === 1 && blobs[0] === oldBlob(S)), shows: ['Permission denied', NO_QUESTION], done: 'server starý klíč odmítl',
      result: '`Permission denied`: klíč je k ničemu. Kdyby se `ssh` místo toho ptalo na heslo ke klíči, server by ho pořád znal. U kolegy, který odešel, jeho klíč mít nebudeš, tam zkontroluj, že jeho otisk v seznamu není.',
      link: ['ssh_config(5): IdentitiesOnly', man('ssh_config', 'IdentitiesOnly')],
      advice: (S) => keyRefused(S, 'vps-01') ?? (login(S, 'vps-01') ? 'Server tě pustil. Buď se použil nový klíč z agenta (chybí `-o IdentitiesOnly=yes`), nebo starý v seznamu pořád je.' : null),
    },
    {
      id: 'seznam-gh', title: 'Nezapomeň na GitHub', on: 'notebook',
      why: 'Servery nejsou jediné místo, kde klíč leží. Kdo má starý klíč, může pořád stahovat i nahrávat tvůj kód. V prohlížeči je to Settings → SSH and GPG keys.',
      command: 'gh ssh-key list', parts: [['gh ssh-key list', 'vypíše klíče u tvého účtu na GitHubu']],
      check: (S) => S.hosts['github.com'].keys.some(({ id }) => read(S, 'gh', String(id))), shows: [/^dev@\S+ +\d{6,}/m], done: 'vidíš klíče u účtu na GitHubu',
      result: 'V prvním sloupci je název, ve druhém číslo klíče. To číslo potřebuješ, když ho chceš smazat.',
      link: ['GitHub: kontrola klíčů', `${GITHUB}/keeping-your-account-and-data-secure/reviewing-your-ssh-keys`],
    },
    {
      id: 'smaz-gh', title: 'Smaž ho i tam', on: 'notebook',
      why: 'Maže se podle čísla, ne podle názvu. Zkontroluj, že patří řádku `dev@stary-notebook`.',
      command: 'gh ssh-key delete 118203300 --yes', parts: [['delete', 'odeber klíč z účtu'], ['118203300', 'číslo ze sloupce ID u starého notebooku'], ['--yes', 'neptej se, vím, co dělám']],
      check: (S) => !opens(S, 'github.com', oldBlob(S)) && opens(S, 'github.com', keyAt(S, KEY)?.blob), done: 'na GitHubu zůstal jen nový klíč',
      result: 'Starý klíč je pryč i z GitHubu. Doopravdy projdi všechna místa: další servery, GitLab, nasazovací nástroje. Pomůže vést si seznam, kde který klíč leží.',
      link: ['gh ssh-key delete', 'https://cli.github.com/manual/gh_ssh-key_delete'],
      advice: (S) => (!opens(S, 'github.com', keyAt(S, KEY)?.blob) ? 'Smazal jsi nový klíč místo starého. Vrať ho příkazem `gh ssh-key add ~/.ssh/id_ed25519.pub --title novy-notebook` a smaž ten druhý.' : null),
    },
    {
      id: 'sam', title: 'Teď sám: všechno dohromady', to: 'vps-03', begin: (S) => asAtStart(S, l9, 'vps-02', 'vps-03'),
      why: 'Závěrečná zkouška. Starý klíč pořád otevírá vps-02. A k tomu ti přišel nový server vps-03, údaje jsou v `poznamky.txt`. Připrav ho od prvního přihlášení až po zamčení. Pořadí je na tobě, jen si rozmysli, co se musí stát, než zakážeš hesla.',
      goals: [
        { text: 'Starý klíč neotevře vps-02, nový ano.', check: (S) => !opens(S, 'vps-02', oldBlob(S)) && works(S, KEY, 'vps-02') },
        { text: 'Notebook zná vps-03 a jeho otisk sedí s poznámkami.', check: (S) => knows(S, 'vps-03') },
        { text: 'Pro vps-03 máš nový klíč s heslem a ten neotevírá nic jiného.', check: (S) => newKeys(S).length > 0 },
        { text: 'Příkaz ssh vps-03 tě přihlásí tímhle klíčem.', check: (S) => login(S, 'vps-03', (one) => byName('vps-03')(one) && leads(S, 'vps-03', newKeys(S).filter(({ blob }) => blob === one.blob))) },
        { text: 'vps-03 nepřijímá heslo a root se nepřihlásí vůbec.', check: (S) => S.hosts['vps-03'].sshd.active && hardened(S.hosts['vps-03'].sshd.conf) },
        { text: 'Po zamčení ses na vps-03 dostal novým spojením.', check: (S) => afterLock(S, 'vps-03') },
        { text: 'Soubor uvitani.txt je na vps-03 v domovské složce.', check: (S) => text(S, 'vps-03', '/home/deploy/uvitani.txt').includes('Vítej v Kryptě') },
      ],
      help: [
        ['ssh vps-02', 'Nejdřív uklidit starý klíč.'], ['nano ~/.ssh/authorized_keys', 'Smaž řádek dev@stary-notebook, ulož a zavři.'], ['exit', 'Zpátky na notebook.'],
        ['cat poznamky.txt', 'Adresa, heslo a otisk nového serveru.'],
        ['ssh-keygen -t ed25519 -f ~/.ssh/id_vps03 -C "dev@vps-03"', 'Nový klíč jen pro vps-03, heslo si vymysli.'],
        [`ssh-copy-id -i ~/.ssh/id_vps03.pub deploy@${IP['vps-03']}`, `Porovnej otisk s poznámkami, odpověz yes a dej heslo účtu ${L9_PASSWORD}.`],
        ['nano ~/.ssh/config', `Na konec přidej:\n${entry('vps-03', IP['vps-03'], 'deploy', '~/.ssh/id_vps03')}`],
        ['scp uvitani.txt vps-03:', 'Dvojtečka na konci je domovská složka.'], ['ssh vps-03', 'Přihlášení novým klíčem. Tohle spojení si nech otevřené.'],
        [`sudo nano ${DROP}`, `Obsah:\n${HARDEN}`], ['sudo sshd -t', 'Kontrola zápisu.'], ['sudo systemctl reload ssh', 'Načtení.'], ['ssh vps-03', 'V druhém okně: nové spojení po zamčení. Kdyby neprošlo, opravíš to z prvního.'],
      ],
      result: 'Umíš si vyrobit klíč, dostat ho na server, poznat server podle otisku, zamknout ho a klíč zase odebrat. To je SSH, jak se používá v práci.',
      link: ['OpenSSH: manuály', 'https://www.openssh.org/manual.html'],
      advice(S, output) {
        const host = S.hosts['vps-03'];
        if (shutOut(S, 'vps-02')) return shutOut(S, 'vps-02');
        if (hardened(host.sshd.conf) && !authorized(host, 'deploy').length) return 'Zakázal jsi heslo dřív, než měl server tvůj klíč. Spojení na vps-03 nezavírej a klíč do `~/.ssh/authorized_keys` doplň ručně.';
        if (sshdTrouble(S, 'vps-03')) return sshdTrouble(S, 'vps-03');
        const { error } = clientFor(S, 'vps-03');
        if (error) return `V \`~/.ssh/config\` je chyba: \`${error.split('\n')[0]}\`.`;
        return shortcut(S, 'vps-03', newKeys(S));
      },
    },
  ],
  summary: ['Ztracený klíč se neruší, odebírá se: ze všech authorized_keys i z GitHubu.', 'Odebrání ověř pokusem s IdentitiesOnly=yes a PreferredAuthentications=publickey. Když se ssh zeptá na heslo ke klíči, server ho pořád zná.', 'Než zakážeš hesla, měj ověřené přihlášení klíčem a otevřené druhé spojení.'],
};
/** Vypsal si hráč otisky všech klíčů, které server deploye pouští? */
const printsAll = (S, name) => read(S, `print:${name}:/home/deploy/.ssh/authorized_keys`, ...authorized(S.hosts[name], 'deploy').map(({ blob }) => fingerprint(blob)));
/** Proč server nebere klíč z nového notebooku: práva, přepsaný klíč, nebo smazaný řádek. Null, když ho bere. */
function shutOut(S, name) {
  const mine = keyAt(S, KEY)?.blob;
  if (opens(S, name, mine)) return null;
  const loose = looseModes(S.hosts[name], 'deploy');
  if (loose) return `Na ${name} teď žádný klíč neplatí, protože \`${loose.path}\` může přepsat i někdo jiný. Vrať práva: \`.ssh\` má mít 700 a \`authorized_keys\` 600.`;
  const rows = authorized(S.hosts[name], 'deploy');
  if (rows.some(({ blob }) => blob === mine)) return null;
  if (rows.some(({ comment }) => comment === 'dev@novy-notebook')) return `Klíč id_ed25519 na notebooku už není ten, který ${name} zná, nejspíš sis ho přepsal novým. ${wayBack(S, (world) => !opens(world, name, keyAt(world, KEY)?.blob))}`;
  const door = opened(S, name) ? 'Spojení, které tam máš, nezavírej' : `Dovnitř se ještě dostaneš tím starým, \`ssh -i ~/zaloha/stary_klic deploy@${IP[name]}\``;
  return `V seznamu na ${name} chybí tvůj nový klíč. ${door} a vrať do \`~/.ssh/authorized_keys\` obsah \`~/.ssh/id_ed25519.pub\` z notebooku. Vypíšeš si ho v druhém okně.`;
}
/** Klíč ze ztraceného notebooku. Pozná se i potom, co hráč zálohu smaže: vznikl v lekci jako první. */
const oldBlob = (S) => newBlob(`${S.seed} 1`);
function newKeys(S) {
  const old = [oldBlob(S), original(S, KEY)];
  return keys(S).filter(({ blob, lock }) => lock && !old.includes(blob) && opens(S, 'vps-03', blob) && !['vps-01', 'vps-02', 'github.com'].some((name) => opens(S, name, blob)));
}

export const SSH_COURSE = {
  id: 'ssh', name: 'SSH', title: 'SSH do hloubky', skill: 'ssh', advice, warning: stranger,
  about: 'Klíče místo hesel, zkratky, agent, tunely a server, na který se cizí nedostane. Tím začíná práce s každým serverem.',
  overview: 'Servery i klíče jsou simulované, na tvůj skutečný ~/.ssh hra nesahá.', pretend: 'Servery i klíče jsou jen jako, ke skutečným se nic nedostane.',
  lessons: [l1, l2, l3, l4, l5, l6, l7, l8, l9],
  sources: [
    ['OpenSSH: všechny manuály', 'https://www.openssh.org/manual.html'], ['ssh(1): klient', man('ssh')], ['ssh_config(5): nastavení klienta', man('ssh_config')], ['ssh-keygen(1): klíče', man('ssh-keygen')],
    ['ssh-copy-id(1): klíč na server', COPY_ID], ['ssh-agent(1): agent', man('ssh-agent')], ['ssh-add(1): klíče v agentovi', man('ssh-add')], ['sshd(8): server', man('sshd')], ['sshd_config(5): nastavení serveru', man('sshd_config')],
    ['scp(1): kopírování', man('scp')], ['Ubuntu Server: OpenSSH', 'https://ubuntu.com/server/docs/how-to/security/openssh-server/'], ['GitHub: připojení přes SSH', `${GITHUB}/connecting-to-github-with-ssh`], ['RFC 4251: architektura SSH', 'https://www.rfc-editor.org/rfc/rfc4251.html'],
  ],
};
