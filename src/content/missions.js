// Mise. Krok je splněný, když sedí stav světa (check), ne když hráč napíše určitý příkaz.
// Pátý stupeň nápovědy (solution) jsou skutečné akce pro terminál. Test je všechny spustí a ověří, že krok splní.
import { APP, CHANGELOG_10, DOMAIN, GAME_NAME, GB, LOG_ROTATE, NEWS_11, NEWS_12, NGINX_CONF, NGINX_DEFAULT, NGINX_MAIN, NIGHT_LOG, PORT, REPO_URL, ZONE, addHost, appFiles, appOf, balancer, balancerBackends, diskFull, gameHosts, hears, resolveName, serves, siteOn, snapshot, sshEntry, traffic } from '../engine/world.js';
import { base, can, children, dir, file, parent, readable, resolve, subtree, textAt } from '../engine/fs.js';
import { appLog, boots, crash, inTime, keepsDeath, logProtected, loosenUnit, nginxTest, parseLogrotate, protectingRule, putAside, reboot, rotationProblem, showsDeath, spare, startsGame, unitFile, unitName } from '../engine/services.js';
import { changes, cloneRepo, remoteHead, remoteVersion, runsLatest, updated } from '../engine/git.js';
import { dropSessions, sshConfig } from '../engine/net.js';
import { hardNight, heals, isQuiet, reaches, settles, survives, trial, updates } from '../engine/night.js';

const SYSTEMD = '/etc/systemd/system';
const NUMBERS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'];
const FLEET = NUMBERS.map((n) => `vps-${n}`);

// ---------------------------------------------------------------- pomocníci

const vps1 = (S) => S.hosts['vps-01'];
/** Kde má hráč hru. Složku si volí sám, takže s ní řešení musí počítat. */
const gameDir = (S, name = 'vps-01') => {
  const host = S.hosts[name];
  return appOf(host)?.cwd ?? Object.keys(host.git)[0] ?? APP;
};
/** Služba hry. Cizí, která do složky hry nemíří, hráči žádné řešení nepřepíše. */
const unitOf = (S, name = 'vps-01') => {
  const units = Object.entries(S.hosts[name].units);
  const own = units.find(([, { gone, def }]) => !gone && `${def.exec} ${def.cwd}`.includes(gameDir(S, name)));
  return appOf(S.hosts[name])?.svc ?? (own ?? units.find(([, { def }]) => !def.exec))?.[0] ?? 'krypta.service';
};
const short = (path) => path.replace(/^\/home\/(deploy|dev)(?=\/|$)/, '~');
/** Cesta do příkazu. Mezera a další zvláštní znaky dostanou zpětné lomítko, takže je to vždycky jeden parametr. Mezera na konci dostane uvozovky, ať ji nic neořízne. */
const typed = (path) => short(path).replace(/[^\p{L}\p{N}_@%+=:,./~-]/gu, (char, at, all) => (char === '\n' || (/\s/.test(char) && at === all.length - 1) ? `'${char}'` : `\\${char}`));
/** Celý příkaz jako jeden parametr, třeba pro ssh. */
const quoted = (line) => `'${line.replaceAll("'", "'\\''")}'`;
/** Příkaz z historie zpátky na řádek terminálu. Slova se zvláštními znaky potřebují uvozovky. */
const lineOf = (words) => words.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : quoted(word))).join(' ');
const bare = (unit) => unit.replace(/\.service$/, '');

/** Najde ssh server podle jména? Hráč si ~/.ssh/config může přepsat a pak po jménu nejde ssh, scp ani Ansible. */
const hasAlias = (S, name) => {
  const { hostname, user } = sshConfig(S, name);
  return hostname === S.hosts[name].ip && user === 'deploy';
};
const nameless = (S) => Object.values(S.hosts).filter(({ role, name }) => role && !hasAlias(S, name)).map(({ name }) => name);
/** Doplní zkratky všech serverů na začátek ~/.ssh/config, protože první nalezená platí. Zbytek souboru nechá být. */
function restoreAliases(S) {
  if (!nameless(S).length) return [];
  const path = '/home/dev/.ssh/config';
  const { fs } = S.hosts.notebook;
  const text = Object.values(S.hosts).filter(({ role }) => role).map(({ name, ip }) => sshEntry(name, ip)).join('').trimStart();
  const rest = textAt(fs, path) ?? '';
  // Volby nad prvním Host platí pro všechny servery. Pod zkratkami by patřily jen té poslední.
  const loose = /^\s*(?!host\b)[a-z]/i.test(rest.split('\n').find((line) => /^\s*[^\s#]/.test(line)) ?? '');
  return [
    ...(fs[path] && !can(fs[path], 'dev', 2) ? [{ cmd: 'sudo chown dev ~/.ssh/config && chmod 600 ~/.ssh/config', why: 'Soubor teď nesmíš měnit. Tohle ho vrátí tobě.' }] : []),
    ...(fs['/home/dev/.ssh'] ? [] : [{ cmd: 'mkdir -p ~/.ssh', why: 'Složka s nastavením ssh chybí.' }]),
    { edit: path, text: `${text}\n${loose ? 'Host *\n' : ''}${rest}`, cmd: 'nano ~/.ssh/config', why: 'Vrátí zkratky serverů. Bez nich je podle jména nenajde ssh, scp ani Ansible.' },
  ];
}

/** Jak se dostat z místa, kde hráč právě je, na daný stroj. */
function go(S, host) {
  const steps = [];
  if (S.mode?.type === 'app') steps.push({ keys: '^C', why: 'Ctrl+C ukončí program, který ti drží terminál.' });
  const here = S.shell.at(-1).host;
  if (here === host) return steps;
  for (const { host: from } of S.shell.slice(1).reverse()) steps.push({ cmd: 'exit', why: `Odhlásí tě ze serveru ${from}.` });
  if (host === 'notebook') return steps;
  steps.push(hasAlias(S, host) ? { cmd: `ssh ${host}`, why: 'Přihlásí tě na server. Adresu a uživatele si vezme z ~/.ssh/config.' }
    : { cmd: `ssh deploy@${S.hosts[host].ip}`, why: 'Přihlásí tě na server. V ~/.ssh/config pro něj teď zkratka není, tak celou adresou.' });
  if (!S.hosts[host].known) steps.push({ say: 'yes', why: 'Server vidíš poprvé, ssh se ptá, jestli mu věříš.' });
  return steps;
}

/** Tentýž svět, jen hráč stojí jinde. Pro řešení, která obcházejí víc strojů. */
const standing = (S, host) => ({ ...S, mode: null, shell: [{ host: 'notebook' }, ...(host === 'notebook' ? [] : [{ host }])] });

/** Hra stažená nebo spuštěná přes sudo patří rootovi. Dokud se to nespraví, deploy v její složce nic nezmění. */
const rootOwned = (S, name) => subtree(S.hosts[name].fs, gameDir(S, name)).some((path) => S.hosts[name].fs[path].o !== 'deploy');
/** Vrátí hru do stavu, ve kterém jde spustit: správný vlastník, původní soubory a právo ke spuštění. */
function takeOver(S, name) {
  const host = S.hosts[name];
  const folder = gameDir(S, name);
  const steps = rootOwned(S, name) ? [{ cmd: `sudo chown -R deploy ${typed(folder)}`, why: 'Složka patří rootovi, protože vznikla přes sudo. Tohle ji vrátí tobě.' }] : [];
  const program = host.fs[`${folder}/krypta-server`];
  if (!host.git[folder] || !host.fs[`${folder}/.git`]) {
    return [
      ...(host.fs[folder] ? [{ cmd: `sudo mv ${typed(folder)} ${typed(folder)}.${S.clock}`, why: 'Téhle složce chybí .git, takže do ní nejde stáhnout nová verze. Odloží ji vedle.' }] : []),
      { cmd: `git clone ${REPO_URL} ${typed(folder)}`, why: 'Stáhne hru znovu i s historií.' },
    ];
  }
  const broken = blocked(S, name).edits || (!program?.bin || !textAt(host.fs, `${folder}/VERSION`)?.trim());
  if (broken) steps.push({ cmd: `git -C ${typed(folder)} restore --staged --worktree .`, why: 'Vrátí soubory hry, které chybí nebo je někdo přepsal.' });
  if (program && !(program.m & 0o100)) steps.push({ cmd: `chmod +x ${typed(folder)}/krypta-server`, why: 'Program hry přišel o právo ke spuštění. Tohle mu ho vrátí.' });
  return steps;
}

/** Nastavení, se kterým hru neuslyší load balancer nebo hráči: jiná adresa, nebo jiný port. */
const deaf = (S, name) => /^\s*(bind\s*=(?!\s*0\.0\.0\.0\s*$)|port\s*=(?!\s*8080\s*$))/m.test(textAt(S.hosts[name].fs, `${gameDir(S, name)}/config.ini`) ?? '');
const openUp = (S, name) => (deaf(S, name) ? [{ cmd: `rm ${typed(gameDir(S, name))}/config.ini`, why: 'Bez vlastního nastavení hra naslouchá na všech adresách a na portu 8080.' }] : []);
/** Hra spuštěná rukou drží port, takže se vedle ní služba nerozběhne. */
const stopManual = (S, name) => {
  const app = appOf(S.hosts[name]);
  return app && !app.svc ? [{ cmd: `${app.user === 'root' ? 'sudo ' : ''}pkill krypta`, why: 'Ukončí ručně spuštěnou hru, aby uvolnila port.' }] : [];
};
/** Proč hru na serveru neslyší hráči, i když běží. */
const wrongPort = (host) => (appOf(host) && appOf(host).port !== PORT ? `Hra na ${host.name} naslouchá na portu ${appOf(host).port}, hráči ale chodí na ${PORT}. Port nastavuje config.ini.` : null);

/** Cesta v souboru služby a v pravidle logrotate: se zvláštním znakem patří do uvozovek. */
const inConfig = (path) => (!/[\s"';{#\\]/.test(path) ? path : path.includes('"') ? `'${path}'` : `"${path}"`);
/** Mezeru na konci řádku systemd zahodí (parse_line v https://github.com/systemd/systemd/blob/main/src/shared/conf-parser.c), proto za ní `/.`. Ověřeno přes systemd-analyze verify, nález N6.4 v LIN-360. */
const unitText = (S, restart, name) => {
  const folder = gameDir(S, name);
  return `[Unit]
Description=Krypta Online
After=network-online.target

[Service]
User=deploy
WorkingDirectory=${folder}${/\s$/.test(folder) ? '/.' : ''}
ExecStart=${inConfig(`${folder}/krypta-server`)}
${restart ? 'Restart=on-failure\n' : ''}
[Install]
WantedBy=multi-user.target
`;
};

/** Služba je zapnutá podle starého popisu, takže se po startu serveru nepustí. */
const wrongTarget = (S, name) => {
  const unit = S.hosts[name].units[unitOf(S, name)];
  return Boolean(unit?.enabled && !boots(unit));
};
/** Běží hra na serveru a dosáhne na ni load balancer? */
const heard = (S, name) => serves(S.hosts[name]) && hears(S.hosts[name], S.hosts[name].priv);
/** Spraví hru na serverech, které neprojdou zkouškou `works`, a dovede hráče na stroj `last`. */
function mend(S, names, last, works = heard) {
  const steps = [];
  let at = S;
  for (const name of names) {
    const host = S.hosts[name];
    if (works(S, name)) continue;
    const unit = unitOf(S, name);
    const text = unitText(S, true, name);
    steps.push(...go(at, name), ...stopManual(S, name), ...takeOver(S, name), ...openUp(S, name),
      ...(host.fs[`${SYSTEMD}/${unit}`]?.c === text ? [] : [{ edit: `${SYSTEMD}/${unit}`, text, cmd: `sudo nano ${SYSTEMD}/${unit}`, why: 'Popis služby, se kterým se hra sama zvedne.' }]),
      ...(host.units[unit]?.raw === text ? [] : [{ cmd: 'sudo systemctl daemon-reload', why: 'Systemd si ho přečte znovu.' }]),
      ...(wrongTarget(S, name) ? [{ cmd: `sudo systemctl reenable ${bare(unit)}`, why: 'Zapne službu znovu, tentokrát podle opraveného popisu.' }] : []),
      { cmd: `sudo systemctl restart ${bare(unit)}`, why: `Na ${name} hra teď neběží správně. Tohle ji zvedne.` });
    at = standing(S, name);
  }
  return [...steps, ...go(at, last)];
}

/** Jednoduché kroky, když hru na serveru opravdu zvednou. Když ne, třeba kvůli rozbitému popisu služby, celá oprava. */
const enough = (S, name, steps) => (serves(trial(S, name, steps.map(({ cmd }) => cmd).join('; ')).hosts[name]) ? steps : mend(standing(S, name), [name], name, () => false));

const list = (names) => (names.length > 4 ? `${names.slice(0, 3).join(', ')} a další ${names.length - 3}` : names.join(', '));
/** Servery s vydanou aktualizací. */
const current = (S) => (updated(S) ? gameHosts(S).filter((h) => runsLatest(S, h)) : []);
/** Ve společném repozitáři není žádná aktualizace, i když ji hráč už jednou vydal. */
const withdrawn = (S) => (updated(S) ? null : `Ve společném repozitáři je zase ${remoteVersion(S) ? `verze ${remoteVersion(S)}` : 'verze bez čísla'}, takže servery nemají co stáhnout. Vydej znovu 1.1.`);
/** Nová verze už na serveru leží, ale běží pořád ta stará. Stahování příště nic nezmění, takže ani handler službu nerestartuje. */
const stale = (S) => gameHosts(S).filter((h) => appOf(h) && !runsLatest(S, h) && textAt(h.fs, `${appOf(h).cwd}/VERSION`)?.trim() === remoteVersion(S)).map((h) => h.name);
const outdated = (S) => gameHosts(S).filter((h) => !runsLatest(S, h)).map((h) => h.name);
const fragile = (S) => gameHosts(S).filter((h) => !survives(S, 'crash', h.name) || !survives(S, 'reboot', h.name)).map((h) => h.name);
/** vps-01 se vzpamatuje z pádu hry i z restartu celého serveru. */
const recovers = (S) => survives(S, 'crash', 'vps-01') && survives(S, 'reboot', 'vps-01');
/** Hra na vps-01 odpovídá na veřejné adrese, na kterou hráče posílá DNS. */
const open = (S) => serves(vps1(S)) && hears(vps1(S), vps1(S).ip);
const everyHost = (S, fault) => gameHosts(S).every((h) => survives(S, fault, h.name));

/** Když hra vůbec neběží, je to důležitější než cokoliv, co krok zrovna učí. */
export function trouble(S) {
  const lost = nameless(S);
  if (lost.length) return `V ~/.ssh/config chybí ${list(lost)}, takže ho podle jména nenajde ssh, scp ani Ansible. Vrať tam blok Host s HostName a User deploy, nebo se přihlas celou adresou: ssh deploy@${S.hosts[lost[0]].ip}.`;
  if (!S.stars.m2?.done) return null;
  const dead = gameHosts(S).filter((h) => h.up && !appOf(h)).map((h) => h.name);
  if (!dead.length || S.mission === 'm3' && dead.includes('vps-02')) return null;
  return `Hra teď neběží na ${list(dead)}. Zjisti proč (systemctl status, journalctl) a zvedni ji.`;
}

/** V první misi si hráč snadno splete, na kterém stroji zrovna píše. */
function onLaptop(S) {
  if (appOf(S.hosts.notebook)) return 'Hra teď běží na tvém notebooku a na ten se hráči z internetu nedostanou. Ukonči ji a spusť ji na vps-01.';
  if (Object.keys(S.hosts.notebook.git).length) return 'Kód máš na notebooku. Potřebuješ ho na vps-01, tam se přihlas a stáhni ho znovu.';
  return null;
}

// ---------------------------------------------------------------- mise 01

const hasGame = (host) => Object.keys(host.git).some((path) => host.fs[`${path}/start.sh`]);

const m1 = {
  id: 'm1', number: '01', title: 'U mě to funguje', learn: ['ssh', 'linux', 'git'],
  intro: [
    'Napsal jsi online RPG Krypta Online. Kámoši ho chtějí hrát, jenže běží jenom na tvém notebooku.',
    'Koupil jsi první server: vps-01, dvacet dolarů měsíčně. Prázdný Linux někde v datacentru, bez monitoru a bez myši.',
    'Přihlašovací údaje máš v poznamky.txt. Dostaň tam hru a spusť ji.',
  ],
  outro: 'Pět lidí hraje na tvém serveru. Hra ale běží v tvém terminálu a drží ho obsazený. To se ti ještě vymstí.',
  discord: [['Pepa69', 'Tak kdy to pustíš? Sedím u toho od šesti.'], ['Bohouš', 'Čau, jsem Bohouš a dvacet let spravuju servery. Když se zasekneš, klikni na nápovědu, poradím.']],
  outroDiscord: [['Pepa69', 'JEDE TO! Jsem tam!'], ['MamaVolalaKObedu', 'Mám nekromanta, kdo jde do krypty?']],
  steps: [
    {
      id: 'login', title: 'Přihlas se na server',
      goal: 'Otevři si terminál na vps-01. Od téhle chvíle příkazy poběží tam, ne u tebe.',
      check: (S) => S.shell.at(-1).host === 'vps-01' || hasGame(vps1(S)),
      nudge: (S) => (S.facts.sshDenied ? `Server tě odmítl, protože ses hlásil jako ${S.facts.sshDenied}. Uživatel na serveru se jmenuje deploy.` : onLaptop(S)),
      hints: [
        'Podívej se do poznamky.txt, co ti poslal poskytovatel. Soubor vypíše příkaz cat.',
        'Server nemá monitor. Ovládá se přes síť šifrovaným spojením, kterému se říká SSH. Místo hesla se prokazuješ klíčem, který už v notebooku máš.',
        'Nástroj se jmenuje ssh a chce vědět, kdo jsi a kam jdeš: ssh uživatel@adresa.',
        '`ssh deploy@203.0.113.11`: deploy je uživatel na serveru, za zavináčem je adresa. Napoprvé se ssh zeptá na otisk klíče serveru, odpovídá se yes.',
      ],
      solution: (S) => go(S, 'vps-01'),
      learned: 'SSH ti dá terminál na cizím stroji. Otisk klíče serveru si notebook uložil do ~/.ssh/known_hosts, a kdyby se někdy změnil, ssh tě varuje.',
    },
    {
      id: 'clone', title: 'Stáhni hru na server',
      goal: `Založ složku ~/apps a stáhni do ní kód z ${REPO_URL}`,
      check: (S) => hasGame(vps1(S)),
      nudge: (S) => onLaptop(S),
      hints: [
        'Hra je uložená v Gitu. Musíš mít kód přímo na serveru, na notebooku je k ničemu.',
        'Git umí stáhnout celý projekt i s historií do nové složky. Říká se tomu klonování.',
        'Složku založí mkdir, přejdeš do ní pomocí cd a projekt stáhne git clone.',
        `\`git clone ${REPO_URL}\` vytvoří složku server tam, kde právě stojíš. Kde stojíš, řekne pwd.`,
      ],
      solution: (S) => [
        ...go(S, 'vps-01'),
        { cmd: 'mkdir -p ~/apps', why: 'Založí složku. S -p nenadává, když už existuje.' },
        { cmd: 'cd ~/apps', why: 'Přejde do ní.' },
        vps1(S).fs[APP] ? { cmd: `git clone ${REPO_URL} hra`, why: 'Složka server už tu je, tak projekt stáhne do nové složky hra.' }
          : { cmd: `git clone ${REPO_URL}`, why: 'Stáhne projekt do nové složky server.' },
      ],
      learned: 'Klon je celá kopie projektu včetně historie. Novou verzi pak jen stáhneš přes git pull a nic ručně nekopíruješ.',
    },
    {
      id: 'start', title: 'Spusť ji',
      goal: 'Rozběhni server hry tak, aby se na něj hráči připojili. Jak se spouští, píše README.',
      check: open,
      nudge: (S) => onLaptop(S) ?? wrongPort(vps1(S)) ?? (appOf(vps1(S)) ? 'Hra běží, ale na veřejné adrese ji hráči neslyší. Podívej se do config.ini, kde má naslouchat.' : null),
      hints: [
        'Přečti si README.md ve složce hry. A když ti systém něco odmítne, přečti si pořádně proč.',
        'Linux u každého souboru hlídá, kdo ho smí číst, měnit a spustit. Stažený skript právo ke spuštění mít nemusí. Uvidíš to v ls -l jako chybějící písmeno x.',
        'Právo přidá chmod. Program z aktuální složky se spouští s ./ na začátku.',
        '`chmod +x start.sh` přidá právo ke spuštění (x jako execute). `./start.sh` ho pustí. Tečka znamená „tahle složka“.',
      ],
      solution: (S) => [
        ...go(S, 'vps-01'),
        ...(appOf(vps1(S)) ? [{ cmd: `${appOf(vps1(S)).user === 'root' ? 'sudo ' : ''}pkill krypta`, why: 'Ukončí hru, která naslouchá špatně.' }] : []),
        ...takeOver(S, 'vps-01'),
        { cmd: `cd ${typed(gameDir(S))}`, why: 'Hra hledá svoje soubory v aktuální složce, proto musíš být v ní.' },
        ...openUp(S, 'vps-01'),
        { cmd: 'chmod +x start.sh', why: 'Dá skriptu právo ke spuštění.' },
        { cmd: './start.sh', why: 'Spustí hru.' },
      ],
      after: (S) => { S.demand = 5; },
      learned: 'Permission denied skoro vždycky znamená práva, ne rozbitý program. ls -l ti je ukáže, chmod je změní.',
    },
  ],
  stars: [
    { name: 'Funguje', text: 'Hra běží na serveru a hráči se připojí.', check: open },
    { name: 'Spolehlivé', text: 'Hra přežije, když zaklapneš notebook a SSH spojení spadne.', check: (S) => survives(S, 'hangup', 'vps-01') },
    { name: 'Samo', text: 'Po restartu serveru naběhne hra bez tebe.', check: (S) => survives(S, 'reboot', 'vps-01') },
  ],
};

// ---------------------------------------------------------------- mise 02

const isService = (S) => Boolean(appOf(vps1(S))?.svc);

const m2 = {
  id: 'm2', number: '02', title: 'Kde je sakra můj server?', learn: ['logs-and-metrics', 'tcp-ip'],
  intro: [
    'Je ráno. Notebook v noci usnul a Discord hoří: hra nejde.',
    'Server žije, platíš ho a na ping odpovídá. Jen na něm něco není, co tam včera bylo.',
    'Zjisti, co se stalo, a zařiď, aby se to neopakovalo.',
  ],
  outro: 'Zaklapneš notebook a hra jede dál. Spadne a sama se zvedne. O ten první problém už se nikdy nemusíš starat.',
  start(S) {
    S.mode = null;
    // Co hráč viděl v první misi, o dnešním výpadku nic neříká.
    for (const key of ['seenDown', 'seenDeath', 'deaths']) delete S.facts[key];
    dropSessions(S);
    if (!survives(S, 'crash', 'vps-01')) crash(S, vps1(S));
    S.facts.noDeath = !keepsDeath(vps1(S)); // hráč log smazal nebo server restartoval už před misí
    S.demand = 10;
    S.term.push({ k: 'note', s: 'client_loop: send disconnect: Broken pipe\nNotebook usnul a spojení na vps-01 spadlo.\n' });
  },
  discord: [['Pepa69', 'Ty vole, já byl u posledního bosse.'], ['MamaVolalaKObedu', 'Mně to píše „server nedostupný“. Vám taky?'], ['Bohouš', 'Nesahej hned na restart. Nejdřív zjisti, co se stalo, jinak to zítra řešíš znova.']],
  outroDiscord: [['Pepa69', 'Dobrý, dal jsem ho. Padla legendární helma.'], ['Bohouš', 'Služba, která se sama zvedne. Teď můžeš jít v klidu spát. Teda skoro.']],
  steps: [
    {
      id: 'look', title: 'Ověř, že hra opravdu neběží',
      goal: 'Přihlas se na vps-01 a podívej se na běžící procesy.',
      check: (S) => Boolean(S.facts.seenDown || appOf(vps1(S))),
      hints: [
        'Server jede, takže problém bude v tom, co na něm běží. Nebo neběží.',
        'Každý spuštěný program je proces a má svoje číslo. Když proces skončí, hra neexistuje, i kdyby na disku ležely všechny soubory.',
        'Procesy vypíše ps aux. Jeden konkrétní najdeš přes grep nebo rovnou pgrep.',
        '`ps aux | grep krypta`: ps vypíše všechno, svislítko pošle výpis do grepu a ten nechá jen řádky se slovem krypta. Skutečný Linux v něm ukáže ještě samotný grep, ten se nepočítá. Když tam nic jiného není, hra neběží.',
      ],
      solution: (S) => [...go(S, 'vps-01'), { cmd: 'ps aux', why: 'Vypíše všechny běžící procesy. krypta-server mezi nimi chybí.' }],
      learned: '„Server jede“ a „aplikace jede“ jsou dvě různé věci. První krok u každého výpadku je zjistit, která z nich neplatí.',
    },
    {
      id: 'why', title: 'Zjisti, co ji zabilo',
      goal: 'Hra si vede deník ve složce logs. Najdi v něm poslední slova.',
      check: (S) => Boolean(S.facts.seenDeath) || isService(S) || S.facts.noDeath === true,
      nudge: (S) => (keepsDeath(vps1(S)) || Object.values(S.hosts).some(({ fs }) => Object.values(fs).some((node) => node.t === 'f' && showsDeath(S, node.c))) ? null
        : 'Log s posledními slovy hry už na serveru není. Vrať se na začátek mise tlačítkem Znovu nahoře, znovu ho najdeš tam.'),
      hints: [
        'Programy si píšou, co dělají. Umírající program obvykle stihne napsat proč.',
        'Takovému deníku se říká log. Nejnovější záznam je vždycky na konci souboru.',
        'Konec souboru ukáže tail. Log hry je v podsložce logs.',
        '`tail -n 20 server.log`: posledních dvacet řádků. Zajímá tě ten úplně poslední. SIGHUP je signál, který systém pošle programům, když terminál, ze kterého jsi je spustil, zmizí.',
      ],
      solution: (S) => [...go(S, 'vps-01'), { cmd: `tail -n 20 ${typed(gameDir(S))}/logs/server.log`, why: 'Ukáže konec logu. SIGHUP = terminál zavěsil a vzal program s sebou.' }],
      learned: 'Program spuštěný v SSH patří tomu přihlášení. Spojení spadne, systém pošle SIGHUP („zavěšeno“) a program skončí. A i když ho odpojíš přes nohup, po pádu ho nikdo nezvedne.',
    },
    {
      id: 'service', title: 'Udělej z hry službu',
      goal: 'Ať hru spouští systém, ne ty. Vytvoř službu pro systemd a spusť ji pod uživatelem deploy.',
      check: (S) => isService(S) && appOf(vps1(S)).user === 'deploy' && open(S),
      nudge(S) {
        const host = vps1(S);
        const app = appOf(host);
        const unit = host.units[unitOf(S)] ?? Object.values(host.units)[0];
        if (wrongPort(host)) return wrongPort(host);
        if (app && !app.svc) return 'Hra běží, ale pořád ručně z terminálu. Port 8080 je tím obsazený, takže ji před spuštěním služby ukonči (pkill krypta).';
        if (app?.svc && app.user !== 'deploy') return `Služba běží pod uživatelem ${app.user}. Kdyby v ní někdo našel díru, má celý server. Přidej do [Service] řádek User=deploy.`;
        if (unit?.failed) return 'Služba se pokusila naběhnout a umřela. Důvod najdeš v systemctl status nebo journalctl -u.';
        if (Object.keys(host.fs).some((p) => p.startsWith(`${SYSTEMD}/`) && unitName(base(p)))) return 'Soubor služby už existuje, teď ho ještě spusť: sudo systemctl start jméno.';
        return null;
      },
      hints: [
        'Potřebuješ, aby hru spouštěl někdo, kdo nikdy neodchází. Ty to nejsi.',
        'Na Linuxu je to systemd. Běží od startu serveru a stará se o služby. Každou službu popisuje malý textový soubor.',
        'Soubor patří do /etc/systemd/system/krypta.service a zapisuje se přes sudo. Řídíš ho příkazem systemctl.',
        'V části [Service] řekneš, kdo ji pouští (User), odkud (WorkingDirectory) a co přesně (ExecStart, celou cestou od lomítka). `sudo systemctl start krypta` ji spustí, `systemctl status krypta` ukáže, jak se má.',
      ],
      solution: (S) => [
        ...go(S, 'vps-01'),
        ...stopManual(S, 'vps-01'),
        ...(isService(S) ? [{ cmd: `sudo systemctl stop ${bare(unitOf(S))}`, why: 'Zastaví službu, která běží pod špatným uživatelem.' }] : []),
        ...takeOver(S, 'vps-01'),
        ...openUp(S, 'vps-01'),
        { edit: `${SYSTEMD}/krypta.service`, text: unitText(S, false), cmd: `sudo nano ${SYSTEMD}/krypta.service`, why: 'Popis služby: kdo, odkud a co spustit.' },
        { cmd: 'sudo systemctl daemon-reload', why: 'Řekne systemd, ať si soubory služeb přečte znovu.' },
        { cmd: 'sudo systemctl start krypta', why: 'Spustí službu.' },
        { cmd: 'systemctl status krypta', why: 'Ověří, že opravdu běží. Start totiž mlčí, i když program hned spadne.' },
      ],
      after: (S) => { delete S.facts['curl:notebook:vps-01']; },
      learned: 'Služba nepatří žádnému terminálu. systemctl start mlčí, i když program hned umře, takže po něm vždycky zkontroluj status.',
    },
    {
      id: 'survive', title: 'Ať se zvedne sama',
      goal: 'Hra musí přežít vlastní pád i restart celého serveru, bez tebe.',
      check: recovers,
      nudge(S) {
        const host = vps1(S);
        const unit = host.units[unitOf(S)];
        const saved = host.fs[`${SYSTEMD}/${unitOf(S)}`];
        if (!isService(S)) return appOf(host) ? 'Hra teď běží ručně, ne jako služba. Drží port, takže ji ukonči (pkill krypta) a spusť službu.' : 'Hra teď neběží jako služba.';
        if (wrongPort(host)) return wrongPort(host);
        if (unit && saved && unit.raw !== saved.c) return 'Soubor služby jsi změnil, ale systemd si pamatuje starou verzi. Chybí sudo systemctl daemon-reload.';
        if (unit?.enabled && !boots(unit)) return `Služba je zapnutá pro ${unit.targets.join(', ')}, takový cíl ale server při startu nemá. Do WantedBy= patří multi-user.target a po opravě znovu daemon-reload a enable.`;
        const crashOk = survives(S, 'crash', 'vps-01');
        const bootOk = survives(S, 'reboot', 'vps-01');
        if (crashOk && !bootOk) return 'Pád už ustojí. Restart serveru ještě ne: služba není zapnutá pro start systému.';
        if (!crashOk && bootOk) return 'Po restartu serveru naběhne. Když ale spadne sama, nikdo ji nezvedne.';
        return null;
      },
      hints: [
        'Jsou to dvě různé situace: spadne hra a spadne server. Každá se řeší jinde.',
        'systemd umí službu po pádu znovu pustit, ale musíš mu to dovolit. A umí ji pustit při startu systému, ale jen když je zapnutá.',
        'Pád řeší volba Restart= v souboru služby. Start se systémem zapíná systemctl enable.',
        '`Restart=on-failure` patří do části [Service]. Po změně souboru vždycky `sudo systemctl daemon-reload`. `sudo systemctl enable krypta` ji zapne pro příští start serveru, teď hned nic nespustí. Naostro to vyzkoušíš přes `sudo reboot`.',
      ],
      solution: (S) => [
        ...go(S, 'vps-01'),
        ...stopManual(S, 'vps-01'),
        ...takeOver(S, 'vps-01'),
        ...openUp(S, 'vps-01'),
        { edit: `${SYSTEMD}/${unitOf(S)}`, text: unitText(S, true), cmd: `sudo nano ${SYSTEMD}/${unitOf(S)}`, why: 'Přibyl řádek Restart=on-failure.' },
        { cmd: 'sudo systemctl daemon-reload', why: 'Bez toho systemd jede podle staré verze souboru.' },
        { cmd: `sudo systemctl restart ${bare(unitOf(S))}`, why: 'Spustí hru podle nového popisu.' },
        { cmd: `sudo systemctl enable ${bare(unitOf(S))}`, why: 'Zapne službu pro start systému.' },
      ],
      learned: 'start = teď hned, enable = při příštím startu serveru. Potřebuješ obojí. Restart=on-failure se postará o pády.',
    },
    {
      id: 'verify', title: 'Ověř to očima hráče',
      goal: `Z notebooku (ne ze serveru) se zeptej hry na adrese http://${GAME_NAME}:8080/health, jak se má.`,
      check: (S) => Boolean(S.facts['curl:notebook:vps-01']),
      nudge: (S) => wrongPort(vps1(S)) ?? (S.shell.at(-1).host !== 'notebook' ? 'Jsi pořád na serveru. Odtud se dostaneš i na věci, které hráč nevidí. Odhlas se příkazem exit.' : null),
      hints: [
        'Zelený status na serveru neříká, že se k hře dostane hráč. Musíš se podívat odjinud.',
        'Hra poslouchá na portu 8080 a na adrese /health odpovídá, jestli je v pořádku. Takové adrese se říká health check.',
        'Webovou adresu z terminálu zavolá curl.',
        `\`curl http://${GAME_NAME}:8080/health\`: jméno serveru, za dvojtečkou port, za lomítkem cesta. Čekáš odpověď se stavem ok.`,
      ],
      solution: (S) => [...mend(S, ['vps-01'], 'notebook'), { cmd: `curl http://${GAME_NAME}:8080/health`, why: 'Zeptá se hry stejnou cestou, jakou jde hráč.' }],
      learned: 'Zkontrolovat to zevnitř nestačí. Teprve odpověď z venku znamená, že to hráčům jede.',
    },
  ],
  stars: [
    { name: 'Funguje', text: 'Hra běží jako služba, ne z terminálu.', check: (S) => isService(S) && serves(vps1(S)) },
    { name: 'Spolehlivé', text: 'Služba se vzpamatuje z pádu i z restartu serveru.', check: recovers },
    { name: 'Samo', text: 'Celý vps-01 zmizí a hráči hrají dál. Na tohle jeden server nestačí.', check: (S) => survives(S, 'down', 'vps-01') },
  ],
};

// ---------------------------------------------------------------- mise 03

const lb = (S) => S.hosts['lb-01'];
const throughBalancer = (S) => {
  const heard = (balancerBackends(S, lb(S)) ?? []).filter(({ host, address, backup }) => !backup && serves(host) && hears(host, address));
  return new Set(heard.map(({ host }) => host.name));
};
/** Smí hráč zónový soubor přepsat? */
const zoneIsMine = (S) => subtree(S.hosts.notebook.fs, parent(ZONE)).every((path) => can(S.hosts.notebook.fs[path], 'dev', 2));
const zoneText = (ip) => `; Zjednodušená zóna. Skutečná má navíc záznam SOA.
$ORIGIN ${DOMAIN}.
$TTL 300
@       IN  NS  ns1.${DOMAIN}.
play    IN  A   ${ip}
`;
/** Adresa, na které hru uslyší load balancer: vnitřní, jen když hra naslouchá výhradně na veřejné, tak ta. */
const innerAddress = (host) => (appOf(host) && !hears(host, host.priv) && hears(host, host.ip) ? host.ip : host.priv);
/** Jméno hry vede jen na load balancer. */
const pointsRight = (S) => S.dns.records[GAME_NAME]?.ip === lb(S).ip && !S.dns.records[GAME_NAME].others;
const pointToBalancer = (S) => [
  ...(S.hosts.notebook.fs['/home/dev/dns'] && !zoneIsMine(S) ? [{ cmd: 'sudo chown -R dev ~/dns && chmod -R u+rwX ~/dns', why: 'Do složky se zónou teď nesmíš psát. Tohle ji vrátí tobě.' }] : []),
  ...(S.dns.records[GAME_NAME]?.ip === '203.0.113.11' && !S.dns.records[GAME_NAME].others && textAt(S.hosts.notebook.fs, ZONE)?.includes('203.0.113.11')
    ? [{ cmd: `sed -i 's/203.0.113.11/${lb(S).ip}/' ~/dns/${DOMAIN}.zone`, why: 'Vymění starou adresu za adresu load balanceru.' }]
    : [...(S.hosts.notebook.fs['/home/dev/dns'] ? [] : [{ cmd: 'mkdir ~/dns', why: 'Složka pro zónový soubor.' }]), { edit: ZONE, text: zoneText(lb(S).ip), cmd: `nano ~/dns/${DOMAIN}.zone`, why: 'Zóna s adresou load balanceru.' }]),
];
const nginxText = (addresses) => `upstream krypta {
${addresses.map((a) => `    server ${a}:8080;\n`).join('')}}

server {
    listen 8080;

    location / {
        proxy_pass http://krypta;
    }
}
`;

/** Víc místa na vps-01. Omezení počtu hráčů se řídí tím, kolik server unese, takže roste s ním. */
function grow(S, by) {
  vps1(S).capacity += by;
  if (S.limit) S.limit = vps1(S).capacity;
}

function buySecondServer(S) {
  const host = snapshot(S, 'vps-01', 'vps-02', 12);
  if (host.fs[gameDir(S)]?.t === 'd') host.fs[`${gameDir(S)}/config.ini`] = file('# Kuba: testoval jsem to jen u sebe\nbind = 127.0.0.1\n', 'deploy');
  reboot(S, host);
  addHost(S, balancer());
}

const GAME_CONF = `${NGINX_CONF}/krypta.conf`;
/** Hra spuštěná na lb-01, která nginxu drží jeho port. */
const blocker = (host) => (appOf(host)?.port === PORT ? appOf(host) : null);
/**
 * Co na lb-01 brání tomu, aby hráče rozděloval krypta.conf s tímhle obsahem: `main` je nevhodný hlavní soubor,
 * `files` ostatní soubory z conf.d, se kterými by nginx nenaběhl nebo by hráče pustil jinam. Rozhoduje jen `nginx -t` na kopii.
 */
function inTheWay(S, text) {
  const host = lb(S);
  const others = children(host.fs, NGINX_CONF).map((name) => `${NGINX_CONF}/${name}`).filter((path) => path.endsWith('.conf') && path !== GAME_CONF && host.fs[path].t === 'f');
  const works = (kept, main) => {
    const fs = { ...host.fs, [GAME_CONF]: file(text), ...(main ? { [NGINX_MAIN]: file(NGINX_DEFAULT) } : {}) };
    for (const path of others) if (!kept.includes(path)) delete fs[path];
    const { conf } = nginxTest(S, { ...host, procs: [], fs });
    return Boolean(conf?.['krypta.conf']?.servers.includes(siteOn({ nginx: { loaded: conf } }, PORT, host.ip)));
  };
  const main = !works([], false);
  const kept = [];
  for (let next; (next = others.find((path) => !kept.includes(path) && works([...kept, path], main)));) kept.push(next);
  return { main, files: others.filter((path) => !kept.includes(path)) };
}

/** Rozdělování hráčů na lb-01 od nuly, ať už tam teď je cokoliv. */
function balancing(S) {
  const host = lb(S);
  const text = nginxText(['vps-01', 'vps-02'].map((name) => innerAddress(S.hosts[name])));
  const { main, files } = inTheWay(S, text);
  const app = blocker(host);
  return [
    ...(app ? [{ cmd: app.svc ? `sudo systemctl disable --now ${bare(app.svc)}` : 'sudo pkill krypta', why: 'Hra tady nemá co dělat a drží port, na kterém má hráče přijímat nginx.' }] : []),
    ...(host.fs[NGINX_CONF] ? [] : [{ cmd: `sudo mkdir -p ${NGINX_CONF}`, why: 'Složka, ze které nginx čte svoje soubory, chybí.' }]),
    ...(main ? [{ edit: NGINX_MAIN, text: NGINX_DEFAULT, cmd: `sudo nano ${NGINX_MAIN}`, why: 'Hlavní soubor nginxu je rozbitý nebo do něj zasahuje. Tohle je jeho původní podoba.' }] : []),
    ...files.map((path) => ({ cmd: `sudo mv ${path} ${spare(host, path)}`, why: 'S tímhle souborem by nginx nenaběhl nebo by hráče poslal jinam. Bez koncovky .conf ho nginx nečte.' })),
    { edit: GAME_CONF, text, cmd: `sudo nano ${GAME_CONF}`, why: 'Skupina dvou serverů a pravidlo, že všechno z portu 8080 jde na ni.' },
    { cmd: 'sudo nginx -t', why: 'Kontrola nanečisto. S chybou by reload neprošel.' },
    host.nginx.active ? { cmd: 'sudo systemctl reload nginx', why: 'Načte nové nastavení a nikoho neodpojí.' }
      : { cmd: 'sudo systemctl restart nginx', why: 'Spustí zastavený nginx s novým nastavením.' },
  ];
}

const m3 = {
  id: 'm3', number: '03', title: 'Gratuluju, jsi slavnej', learn: ['networking', 'load-balancers', 'dns'],
  intro: [
    'Streamer Kolohnát si dal tvoji hru do večerního vysílání. Místo deseti hráčů jich přišlo 850.',
    'Procesor jede na sto procent, odezva vyskočila z 24 ms skoro na dvě vteřiny a před přihlášením stojí fronta.',
    'Jeden server to neutáhne. Vyber, co s tím, a dotáhni to do konce.',
  ],
  outro: 'Provoz se dělí mezi dva servery a výpadek jednoho nikdo nepozná. Jediné místo, které ještě může shodit všechno, je load balancer sám. To je téma pro další kapitolu.',
  start(S) {
    S.demand = 850;
    delete S.facts.seenLoad;
    const { fs } = S.hosts.notebook;
    if (fs['/home/dev/dns']?.t === 'f') putAside(S.hosts.notebook, '/home/dev/dns');
    fs['/home/dev/dns'] ??= dir('dev');
    fs[ZONE] ??= file(zoneText(S.dns.records[GAME_NAME]?.ip ?? '203.0.113.11'), 'dev');
    S.dns.source = fs[ZONE].c;
  },
  discord: [['Kolohnát', 'Chat, tohle je hra roku. Všichni tam!'], ['Pepa69', 'Odkud se vzalo tolik lidí, já se tam nedostanu.'], ['Anonym4412', 'lagguje to jak prase'], ['Bohouš', 'Než něco koupíš, podívej se, co vlastně dochází.']],
  outroDiscord: [['Kolohnát', 'Oprava za běhu, ani mě to nevyhodilo. Respekt.'], ['Anonym4412', 'ok beru zpet']],
  steps: [
    {
      id: 'load', title: 'Zjisti, co serveru dochází',
      goal: 'Podívej se na vps-01, jak moc je zatížený.',
      check: (S) => Boolean(S.facts.seenLoad),
      hints: [
        'Mapa ti ukáže, že je server červený. Proč, to ti řekne jen on sám.',
        'Dojít může procesor, paměť, disk nebo síť. Zatížení procesoru se udává číslem load average: kolik práce běží nebo čeká na procesor. Zdravé je nejvýš tolik, kolik má server jader.',
        'Přehled dá top, samotné číslo uptime. Počet jader řekne nproc.',
        '`uptime` ukáže load average za poslední minutu, pět a patnáct minut. `nproc` řekne, že jádra jsou dvě. Load 3,4 na dvou jádrech znamená, že se práce hromadí.',
      ],
      solution: (S) => [...mend(S, ['vps-01'], 'vps-01'), { cmd: 'uptime', why: 'Load average je vyšší než počet jader.' }, { cmd: 'top', why: 'Všechen výkon bere krypta-server, není to nic cizího.' }],
      learned: 'Zatížení čti vždycky proti počtu jader. Load 3,4 je na dvou jádrech problém a na šestnácti nuda.',
    },
    {
      id: 'choose', title: 'Vyber řešení',
      goal: 'Bohouš ti sepsal čtyři možnosti. Každá něco stojí a každá má následky. Můžeš jich zkusit víc. Vybírá se tlačítkem, nebo v terminálu: `vyber 1` až `vyber 4`.',
      check: (S) => Boolean(S.hosts['vps-02'] && lb(S)),
      nudge: (S) => (S.choices.choose?.length ? 'Trochu to pomohlo, ale fronta tam pořád je a celá hra dál stojí na jednom stroji.' : null),
      options: [
        {
          id: 'bigger', name: 'Koupit výkonnější server', cost: 160, text: 'Stejný server, víc výkonu. Nic nemusíš nastavovat.',
          apply(S) { grow(S, 300); vps1(S).price = 60; },
          result: 'Vejde se o 300 hráčů víc. Fronta se zkrátila, ale pořád tam je a zítra jich přijde ještě víc. A když tenhle jeden drahý stroj spadne, spadne všechno.',
        },
        {
          id: 'tune', name: 'Optimalizovat, co máš', cost: 0, text: 'Zadarmo, stojí to jen tvůj večer.',
          apply(S) { grow(S, 40); S.clock += 3 * 3600; },
          result: 'Tři hodiny práce a server zvládne o čtyřicet hráčů víc. Hezký, ale fronta zůstala.',
        },
        {
          id: 'limit', name: 'Omezit počet hráčů', cost: 0, text: 'Pustíš jen tolik lidí, kolik server unese. Ostatní počkají.',
          apply(S) { S.limit = vps1(S).capacity; },
          result: 'Kdo je uvnitř, hraje plynule. Venku ale stojí fronta a píše ti na Discord, co si o tobě myslí.',
          discord: [['Anonym4412', '„server je plnej“ už půl hodiny. dik.']],
        },
        {
          id: 'second', name: 'Koupit druhý server a rozdělit provoz', cost: 30, text: 'Kopie serveru a před ně load balancer, který bude hráče rozdělovat. Nejvíc práce, ale jde to opakovat.',
          apply: buySecondServer,
          result: 'Máš vps-02 (kopie vps-01) a lb-01 s čerstvým nginxem. Zatím o sobě navzájem nevědí a hráči o nich taky ne.',
          discord: [['Kuba', 'Ahoj, jsem tu novej! Ten vps-02 jsem ti už trochu nastavil, nemáš zač.'], ['Bohouš', 'Ajaj.']],
        },
      ],
      hints: [
        'Zeptej se u každé možnosti: co se stane, až hráčů bude dvakrát tolik? A co když ten server spadne?',
        'Zvětšovat jeden stroj jde jen po strop a pořád je jen jeden. Přidávat další stroje strop nemá a výpadek jednoho neznamená konec.',
        'Aby se hráči dělili mezi víc serverů, musí před nimi stát někdo, kdo je rozděluje: load balancer.',
        'Čtvrtá možnost za 30 dolarů. Ty ostatní nejsou špatně, jen samy o sobě nestačí.',
      ],
      solution: () => [{ cmd: 'vyber 4', why: 'Koupí druhý server a load balancer. Příkaz vyber patří ke hře, ve skutečném Linuxu ho nehledej.' }],
      learned: 'Většímu stroji se říká vertikální škálování, víc strojům horizontální. To druhé ti navíc dá náhradu, když jeden vypadne.',
    },
    {
      id: 'second', title: 'Rozchoď hru na vps-02',
      goal: 'Na vps-02 hra běží, ale zvenku neodpovídá. Zjisti proč a oprav to.',
      check: (S) => serves(S.hosts['vps-02']),
      nudge(S) {
        const app = appOf(S.hosts['vps-02']);
        const broken = S.hosts['vps-02'].units[unitOf(S, 'vps-02')]?.def.problem;
        if (!app && !unitFile(S.hosts['vps-02'], unitOf(S, 'vps-02'))) return 'Na vps-02 hra neběží a chybí tam i soubor služby. Napiš ho znovu jako v misi 02.';
        if (!app) return broken ? `Na vps-02 systemd odmítá soubor služby: ${broken} Napiš ho znovu jako v misi 02.` : 'Na vps-02 teď hra vůbec neběží.';
        if (!app.svc) return 'Hra na vps-02 teď běží ručně, ne jako služba. Drží port 8080, takže ji ukonči (pkill krypta) a spusť službu.';
        if (wrongPort(S.hosts['vps-02'])) return wrongPort(S.hosts['vps-02']);
        const conf = textAt(S.hosts['vps-02'].fs, `${app.cwd}/config.ini`) ?? '';
        return /^\s*bind\s*=\s*(127|localhost)/m.test(conf) ? null : 'Nastavení je opravené, ale běžící hra ho četla při startu. Restartuj službu.';
      },
      hints: [
        'Status je zelený a přesto se tam nikdo nedostane. Zjisti, kde hra poslouchá.',
        'Program poslouchá na konkrétní adrese a portu. Na 127.0.0.1 ho slyší jen server sám. Na 0.0.0.0 ho slyší všichni.',
        'Kdo kde poslouchá, vypíše ss -tlnp. Nastavení hry je v config.ini v její složce.',
        '`ss -tlnp`: t = TCP, l = jen poslouchající, n = čísla místo jmen, p = který program. Uvidíš 127.0.0.1:8080. Oprav řádek bind v config.ini a restartuj službu.',
      ],
      solution: (S) => [
        ...go(S, 'vps-02'),
        { cmd: 'ss -tlnp', why: 'Ukáže, na jaké adrese a portu hra poslouchá. 127.0.0.1 znamená, že jen sama pro sebe.' },
        ...enough(S, 'vps-02', [
          ...stopManual(S, 'vps-02'),
          ...takeOver(S, 'vps-02'),
          /^\s*bind\s*=\s*127\.0\.0\.1\s*$/m.test(textAt(S.hosts['vps-02'].fs, `${gameDir(S, 'vps-02')}/config.ini`) ?? '') && !/^\s*port\s*=/m.test(textAt(S.hosts['vps-02'].fs, `${gameDir(S, 'vps-02')}/config.ini`) ?? '')
            ? { cmd: `sed -i 's/127.0.0.1/0.0.0.0/' ${typed(gameDir(S, 'vps-02'))}/config.ini`, why: 'Přepíše adresu v nastavení.' }
            : { cmd: `echo 'bind = 0.0.0.0' > ${typed(gameDir(S, 'vps-02'))}/config.ini`, why: 'Nastavení s adresou, na které hru uslyší všichni.' },
          { cmd: `sudo systemctl restart ${bare(unitOf(S, 'vps-02'))}`, why: 'Hra čte nastavení jen při startu.' },
        ]),
      ],
      learned: 'Connection refused znamená: na server ses dostal, ale na té adrese a portu nikdo neposlouchá. Timeout znamená, že ses nedostal ani tam.',
    },
    {
      id: 'balancer', title: 'Rozděl hráče mezi oba servery',
      goal: 'Na lb-01 je čistý nginx. Nastav ho, ať přijímá hráče na portu 8080 a posílá je střídavě na vps-01 a vps-02.',
      check: (S) => throughBalancer(S).has('vps-01') && throughBalancer(S).has('vps-02'),
      nudge(S) {
        const host = lb(S);
        const test = nginxTest(S, host);
        if (blocker(host)) return 'Hra teď běží i na lb-01 a drží port 8080, na kterém má hráče přijímat nginx. Ukonči ji tam (pkill krypta).';
        if (!host.nginx.active) return 'nginx teď neběží. Oprav konfiguraci a spusť ho: sudo systemctl restart nginx.';
        if (!test.ok) return 'V konfiguraci nginxu je chyba. sudo nginx -t ti řekne soubor i řádek.';
        if (!Object.keys(test.conf).length) return null;
        if (JSON.stringify(test.conf) !== JSON.stringify(host.nginx.loaded)) return 'Konfigurace je v pořádku, ale nginx jede podle staré. Načti ji: sudo systemctl reload nginx.';
        const seen = throughBalancer(S);
        const [first] = Object.values(test.conf).flatMap(({ servers }) => servers).filter(({ listen }) => listen.some(({ port }) => port === PORT));
        if (first?.status) return `nginx na portu 8080 všem rovnou odpoví ${first.status} a nikoho nepředá dál. Zruš tam return nebo deny.`;
        if (first?.secure) return 'proxy_pass míří na https, hra ale mluví jen http.';
        if (first && !first.listen.some(({ ip }) => ip === '*' || ip === host.ip)) return 'nginx naslouchá na adrese, na kterou se hráč z internetu nedostane. Stačí listen 8080;';
        if (/\bbackup\b/.test(JSON.stringify(test.conf))) return 'Server označený backup dostane hráče, až když ostatní spadnou. Střídat se mají oba.';
        return seen.size === 1 ? `Provoz jde zatím jen na ${[...seen][0]}.` : 'nginx nikoho na port 8080 herních serverů neposílá. Zkontroluj listen, upstream a proxy_pass.';
      },
      hints: [
        'Hráči potřebují jednu adresu, za kterou se schovají oba servery.',
        'nginx umí přijmout spojení a předat ho dál. Skupině serverů, mezi které vybírá, říká upstream. Střídá je popořadě a mrtvý přeskočí.',
        `Konfigurace patří do ${NGINX_CONF}/krypta.conf a zapisuje se přes sudo. Kontroluje ji nginx -t. Servery v datacentru se mezi sebou volají vnitřními adresami 10.0.0.11 a 10.0.0.12.`,
        'Blok `upstream krypta { … }` vyjmenuje servery. Blok `server { … }` řekne, na jakém portu poslouchat (`listen 8080;`) a kam to předat (`proxy_pass http://krypta;`). Pak `sudo nginx -t` a `sudo systemctl reload nginx`.',
      ],
      solution: (S) => [...mend(S, ['vps-01', 'vps-02'], 'lb-01'), ...balancing(S)],
      after(S) {
        if (!S.limit) return;
        delete S.limit;
        S.discord.push({ who: 'Bohouš', text: 'Ten limit hráčů jsem vypnul, už ho nepotřebuješ.', at: S.clock });
      },
      learned: 'Reload načte nastavení bez přerušení. Restart by spojení přerušil, a s chybou v konfiguraci by nginx zůstal ležet.',
    },
    {
      id: 'dns', title: 'Přesměruj hráče na load balancer',
      goal: `Jméno ${GAME_NAME} pořád ukazuje na vps-01. Změň ho v zónovém souboru ~/dns na notebooku na adresu lb-01.`,
      check: pointsRight,
      nudge(S) {
        const record = S.dns.records[GAME_NAME];
        if (S.hosts.notebook.fs[ZONE] && !zoneIsMine(S)) return 'Soubor zóny teď nesmíš měnit, patří někomu jinému. Vrať si ho: sudo chown dev, nebo ho uprav přes sudo nano.';
        if (record?.others) return `Jméno play má teď víc adres: ${[record.ip, ...record.others].join(', ')}. DNS je střídá, takže část hráčů pořád chodí na starou. Starý řádek smaž.`;
        if (!record) return `V zóně chybí záznam play, hráči teď ${GAME_NAME} vůbec nenajdou.`;
        return record.ip.startsWith('10.') ? 'To je vnitřní adresa datacentra. Z internetu na ni nikdo nedosáhne, potřebuješ veřejnou.' : null;
      },
      hints: [
        'Load balancer stojí, ale hráči o něm nevědí. Podle čeho hledají tvoji hru?',
        'Hráč zná jméno. Na adresu ho překládá DNS, takový telefonní seznam internetu. Záznam typu A říká: tohle jméno = tahle IPv4 adresa.',
        `Seznam pro tvoji doménu je soubor ${ZONE.replace('/home/dev', '~')}. Veřejnou adresu lb-01 najdeš na mapě nebo v ~/.ssh/config.`,
        'Na řádku `play IN A 203.0.113.11` přepiš adresu na 203.0.113.5. Po uložení se zóna zveřejní sama.',
      ],
      solution: (S) => [...go(S, 'notebook'), ...pointToBalancer(S)],
      learned: 'Hráči si pamatují jméno, ty měníš adresu za ním. Proto se servery dají vyměnit, aniž by si toho někdo všiml.',
    },
    {
      id: 'ttl', title: 'Počkej, až si toho všimnou hráči',
      goal: 'Zónu jsi změnil, ale provoz jde pořád na vps-01. Zjisti proč a počkej, až se přesune.',
      check: (S) => resolveName(S, GAME_NAME)?.ip === lb(S).ip && pointsRight(S) && traffic(S).queue === 0 && traffic(S).players >= 850,
      nudge(S) {
        const seen = resolveName(S, GAME_NAME);
        if (S.dns.records[GAME_NAME]?.others) return 'V zóně jsou pro play dvě adresy, takže část hráčů chodí pořád na starou. Nech tam jen adresu lb-01.';
        if (!pointsRight(S)) return `Zóna už zase nemíří na load balancer. Záznam play má mít adresu ${lb(S).ip}.`;
        if (seen?.cached && seen.ip !== lb(S).ip) return `Resolvery si starou adresu pamatují ještě ${Math.round(seen.ttl)} vteřin.`;
        return throughBalancer(S).size < 2 ? 'DNS už míří na lb-01, ale za ním teď neběží oba herní servery.' : null;
      },
      hints: [
        'Zeptej se DNS dvakrát: jednou jako hráč a jednou přímo u zdroje. Dostaneš různé odpovědi.',
        'Odpovědi z DNS se po cestě ukládají, aby se nemuselo pořád ptát. Jak dlouho, říká číslo TTL ve vteřinách. Ty ho máš 300.',
        `Ptá se příkaz dig. Dotaz přímo na zdroj pošleš přes @ns1.${DOMAIN}. Čas ve hře posune sleep.`,
        `\`dig ${GAME_NAME}\` ukáže uloženou odpověď a kolik vteřin jí zbývá. \`dig @ns1.${DOMAIN} ${GAME_NAME}\` ukáže novou. Pak \`sleep 300\`.`,
      ],
      solution: (S) => [
        ...(throughBalancer(S).size < 2 ? [...mend(S, ['vps-01', 'vps-02'], 'lb-01'), ...balancing(S), ...go(standing(S, 'lb-01'), 'notebook')] : go(S, 'notebook')),
        ...(pointsRight(S) ? [] : pointToBalancer(S)),
        { cmd: `dig ${GAME_NAME}`, why: 'Stará adresa z paměti a vteřiny, které jí zbývají.' },
        { cmd: `dig @ns1.${DOMAIN} ${GAME_NAME}`, why: 'Přímo u zdroje už je nová.' },
        { cmd: `sleep ${Math.max(300, Math.ceil(resolveName(S, GAME_NAME)?.cached ? resolveName(S, GAME_NAME).ttl : 0))}`, why: 'Počká, až uložené odpovědi vyprší.' },
      ],
      learned: 'Před plánovanou změnou sniž TTL den předem, třeba na 60. Pak se hráči přesunou za minutu místo za hodiny.',
    },
  ],
  stars: [
    { name: 'Funguje', text: '850 hráčů hraje a nikdo nestojí ve frontě.', check: (S) => S.demand >= 850 && traffic(S).queue === 0 && traffic(S).failing === 0 && traffic(S).reachable },
    { name: 'Spolehlivé', text: 'Vypadne kterýkoliv herní server a hra jede dál.', check: (S) => gameHosts(S).length > 1 && everyHost(S, 'down') },
    {
      name: 'Samo', text: 'Vypadne kterýkoliv herní server a nikdo kvůli tomu ani nečeká ve frontě. Dva servery jsou na to málo.',
      check: (S) => gameHosts(S).length > 2 && gameHosts(S).every((h) => {
        h.up = false;
        const { queue, failing, reachable } = traffic(S);
        h.up = true;
        return reachable && !queue && !failing;
      }),
    },
  ],
};

// ---------------------------------------------------------------- mise 04

const CODE = '/home/dev/krypta-server';
const ANSIBLE = '/home/dev/ansible';

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Poskytovatel přidá osm serverů a zapojí je do load balanceru. Soubory hráče jen doplní, nikdy nemaže. */
function growFleet(S) {
  for (let n = 3; n <= 10; n += 1) reboot(S, snapshot(S, 'vps-02', FLEET[n - 1], 10 + n));
  const host = lb(S);
  const { fs, nginx } = host;
  const whole = () => nginxTest(S, host).ok && (balancerBackends(S, { ...host, up: true, nginx: { active: true, loaded: nginxTest(S, host).conf } }) ?? []).length === 10;
  // Skupina serverů, přes kterou teď hra jede, dostane řádky navíc. Leží v conf.d nebo přímo v hlavním souboru.
  const target = siteOn({ nginx: { loaded: nginxTest(S, host).conf ?? {} } }, PORT, host.ip)?.target;
  const path = Object.keys(fs).find((one) => (one === NGINX_MAIN || (parent(one) === NGINX_CONF && one.endsWith('.conf'))) && new RegExp(`\\bupstream\\s+${escaped(target ?? '')}\\s*\\{`).test(textAt(fs, one) ?? ''));
  if (target && path) {
    const before = fs[path].c;
    const added = FLEET.slice(2).map((name) => `    server ${innerAddress(S.hosts[name])}:${PORT};\n`).join('');
    fs[path].c = before.replace(new RegExp(`(\\bupstream\\s+${escaped(target)}\\s*\\{[^}]*?)[ \\t]*\\n?[ \\t]*\\}`), (all, body) => `${body.trimEnd()}\n${added}}`);
    if (!whole()) fs[path].c = before;
  }
  if (!whole()) {
    // Bez funkčního rozdělování by mise nešla hrát. Odloží se jen soubory, které tomu brání, a zůstanou vedle.
    const text = nginxText(FLEET.map((server) => innerAddress(S.hosts[server])));
    const { main, files } = inTheWay(S, text);
    const moved = [...(main ? [NGINX_MAIN] : []), ...files, GAME_CONF].filter((one) => fs[one]).map((one) => base(putAside(host, one)));
    for (const folder of [parent(NGINX_MAIN), NGINX_CONF]) {
      if (fs[folder] && fs[folder].t !== 'd') moved.push(base(putAside(host, folder)));
      fs[folder] ??= dir();
    }
    if (main) fs[NGINX_MAIN] = file(NGINX_DEFAULT);
    fs[GAME_CONF] = file(text);
    const app = blocker(host);
    if (app) {
      if (app.svc) Object.assign(host.units[app.svc], { active: false, enabled: false });
      host.procs = host.procs.filter((proc) => proc !== app);
      S.discord.push({ who: 'Bohouš', text: 'Na lb-01 běžela hra a nginxu držela port 8080. Vypnul jsem ji, tam má být jen load balancer.', at: S.clock });
    }
    if (moved.length) S.discord.push({ who: 'Bohouš', text: `Konfigurace nginxu na lb-01 nešla rozšířit na deset serverů. Dal jsem tam novou (krypta.conf) a tvoje soubory jsem nechal vedle: ${moved.join(', ')}.`, at: S.clock });
  }
  const { ok, conf } = nginxTest(S, host);
  Object.assign(nginx, { active: ok, loaded: conf ?? nginx.loaded ?? {} });
}

/** Stojí v seznamu změn, co je ve verzi 1.1 nového? Samotný nadpis nic neříká. */
const hasNews = (text = '') => text.split(/^## /m).some((part) => {
  const [title, ...items] = part.split('\n');
  return title.trim() === '1.1' && items.some((line) => /\p{L}/u.test(line) && !line.startsWith('#'));
});
/** Verze 1.1 je venku, když ve společném repozitáři sedí číslo i seznam změn. */
const releaseReady = (files) => files.VERSION?.trim() === '1.1' && hasNews(files['CHANGELOG.md']);
const released = (S) => releaseReady(remoteHead(S).files);
/** Klon na notebooku, ze kterého jde hned vydávat: patří hráči a nezaostává za společným repozitářem. */
const usableClone = (S) => S.hosts.notebook.git[CODE]?.base === remoteHead(S).hash && S.hosts.notebook.fs[`${CODE}/.git`]?.o === 'dev';

/** Co v rozpracované složce k verzi 1.1 ještě chybí. */
function missingRelease(S) {
  const { fs } = S.hosts.notebook;
  const files = usableClone(S) ? { VERSION: textAt(fs, `${CODE}/VERSION`), 'CHANGELOG.md': textAt(fs, `${CODE}/CHANGELOG.md`) } : remoteHead(S).files;
  return [
    ...(files.VERSION?.trim() === '1.1' ? [] : [{ cmd: 'echo 1.1 > VERSION', why: 'Číslo nové verze.' }]),
    ...(hasNews(files['CHANGELOG.md']) ? [] : [{ cmd: `printf '${NEWS_11.replaceAll('\n', '\\n')}' >> CHANGELOG.md`, why: 'Připíše do seznamu změn, co je nového.' }]),
  ];
}

/** Verze 1.1 čeká na notebooku. Starší práci ve stejné složce hra odloží vedle, místo aby ji přepsala. */
function prepareRelease(S) {
  const { notebook } = S.hosts;
  const clean = () => {
    const { staged, modified, untracked } = changes(S, notebook, CODE);
    return !notebook.git[CODE].ahead.length && ![...staged, ...modified, ...untracked].length;
  };
  if (!usableClone(S) || !clean()) {
    if (notebook.fs[CODE]) {
      const to = putAside(notebook, CODE);
      S.discord.push({ who: 'Bohouš', text: `Ve složce ~/krypta-server už jsi něco měl. Přesunul jsem to do ${short(to)}, ať o to nepřijdeš.`, at: S.clock });
    }
    notebook.fs[CODE] = dir('dev');
    cloneRepo(S, notebook, CODE, 'dev');
  }
  if (released(S)) return;
  const news = remoteHead(S).files['CHANGELOG.md'] ?? CHANGELOG_10;
  notebook.fs[`${CODE}/VERSION`] = file('1.1\n', 'dev');
  notebook.fs[`${CODE}/CHANGELOG.md`] = file(hasNews(news) ? news : news + NEWS_11, 'dev');
}

/** Vydání verze 1.1 od stavu, ve kterém hráč právě je. */
const releaseSteps = (S) => [
  ...go(S, 'notebook'),
  ...(usableClone(S) ? [] : [
    ...(S.hosts.notebook.fs[CODE] ? [{ cmd: `mv ~/krypta-server ~/krypta-server.${S.clock}`, why: 'Tahle složka zaostává za společným repozitářem. Odloží ji vedle.' }] : []),
    { cmd: `git clone ${REPO_URL} ~/krypta-server`, why: 'Stáhne čerstvou kopii projektu.' },
  ]),
  ...(usableClone(S) && subtree(S.hosts.notebook.fs, CODE).some((path) => ![4, 2].every((right) => can(S.hosts.notebook.fs[path], 'dev', right)))
    ? [{ cmd: 'sudo chown -R dev ~/krypta-server && chmod -R u+rwX ~/krypta-server', why: 'Některé soubory projektu teď nesmíš číst nebo měnit, nejspíš vznikly přes sudo. Tohle je vrátí tobě.' }] : []),
  { cmd: 'cd ~/krypta-server', why: 'Git pracuje se složkou, ve které stojíš.' },
  ...missingRelease(S),
  { cmd: 'git status', why: 'Co se změnilo od posledního uložení.' },
  { cmd: 'git add .', why: 'Vybere všechny změny.' },
  { cmd: 'git commit -m "Oprava bosse, verze 1.1"', why: 'Uloží je do historie s popisem.' },
  { cmd: 'git push', why: 'Pošle je do společného repozitáře.' },
];

/** Co na serveru stojí stažení nové verze v cestě: cizí vlastník nebo ručně přepsané soubory. */
function blocked(S, name) {
  const host = S.hosts[name];
  const path = gameDir(S, name);
  if (!host.git[path] || !host.fs[`${path}/.git`]) return { owner: false, edits: false };
  const { staged, modified } = changes(S, host, path);
  return { owner: host.fs[`${path}/.git`].o !== 'deploy', edits: staged.length + modified.length > 0, ahead: host.git[path].ahead.length > 0 };
}
/** Jeden server odliší složka, jméno služby i to, co mu na něm překáží. */
const updateLine = (S, name) => [
  `cd ${typed(gameDir(S, name))}`, blocked(S, name).owner && 'sudo chown -R deploy .', blocked(S, name).ahead ? 'git reset --hard origin/main' : blocked(S, name).edits && 'git restore --staged --worktree .',
  'git pull', `sudo systemctl restart ${bare(unitOf(S, name))}`,
].filter(Boolean).join(' && ');
/** Stačí na serveru obvyklý příkaz, aby na něm běžela nová verze? */
const updatable = (S, name) => updates(S, name, updateLine(S, name));
/** Servery, na kterých by aktualizace neprošla, a jejich oprava. Hráč při ní vychází z notebooku a vrátí se na něj. */
const sick = (S, names, works = updatable) => names.filter((name) => !works(S, name));
const cure = (S, names) => (names.length ? mend(standing(S, 'notebook'), names, 'notebook', () => false) : []);
/** Proč se na server nová verze nedostane. */
function obstacle(S, names) {
  const [name] = sick(S, names);
  if (!name) return null;
  const host = S.hosts[name];
  const folder = gameDir(S, name);
  const app = appOf(host);
  if (app && !app.svc) return `Hra na ${name} běží ručně, ne jako služba. Drží port, takže se služba nerozběhne. Ukonči ji tam (pkill krypta).`;
  if (deaf(S, name)) return `Na ${name} má hra v config.ini jinou adresu nebo port, než na které ji load balancer hledá.`;
  if (!host.git[folder] || !host.fs[`${folder}/.git`]) return `Na ${name} v ${short(folder)} chybí .git, takže tam nejde stáhnout nová verze. Naklonuj projekt znovu.`;
  if (!(host.fs[`${folder}/krypta-server`]?.m & 0o100)) return `Na ${name} přišel program krypta-server o právo ke spuštění. Vrátí ho chmod +x.`;
  if (host.units[unitOf(S, name)]?.gone || !unitFile(host, unitOf(S, name))) return `Na ${name} chybí soubor služby. Vezmi si ho z jiného serveru nebo ho napiš znovu.`;
  return `Na ${name} obvyklá aktualizace neprojde. Zkus ji tam pustit ručně a přečti si, co odpoví.`;
}
/** Smyčka přes všechny servery. Když se některé liší, dostanou vlastní. */
const deployScript = (S) => {
  const groups = new Map();
  for (const name of FLEET) groups.set(updateLine(S, name), [...(groups.get(updateLine(S, name)) ?? []), name]);
  const loop = (line, names) => (names.length === FLEET.length ? `
for i in {01..10}; do
  server="vps-$i"` : `
for server in ${names.join(' ')}; do`) + `
  echo "== $server"
  ssh -o StrictHostKeyChecking=accept-new "$server" ${quoted(line)}
done
`;
  return `#!/usr/bin/env bash
# Nasadí nejnovější verzi hry na všechny servery.
set -uo pipefail
${[...groups].map(([line, names]) => loop(line, names)).join('')}`;
};

const most = (values) => [...new Set(values)].reduce((best, one) => (values.filter((v) => v === one).length > values.filter((v) => v === best).length ? one : best));
/** Jak vypadá většina serverů: složka hry a jméno služby. Podle ní se playbookem srovnají ostatní. */
const standard = (S) => ({ folder: most(FLEET.map((name) => gameDir(S, name))), unit: most(FLEET.map((name) => unitOf(S, name))) });
/** Služby hry s jiným jménem, než má většina. Dokud běží, drží port a ta správná se nerozběhne. */
const strays = (S) => FLEET.flatMap((name) => Object.entries(S.hosts[name].units)
  .filter(([unit, { active, enabled }]) => unit !== standard(S).unit && (active || enabled) && startsGame(S, S.hosts[name], unit))
  .map(([unit]) => ({ cmd: `ssh ${name} 'sudo systemctl disable --now ${bare(unit)} && sudo rm ${SYSTEMD}/${unit} && sudo systemctl daemon-reload'`, why: `Na ${name} se služba hry jmenuje jinak než všude jinde. Zruší ji a playbook tam založí tu společnou.` })));
const inventoryText = `[krypta]
vps-[01:10]

[krypta:vars]
ansible_user=deploy
`;
/** Cesta v playbooku. YAML by dvojtečku s mezerou nebo křížek četl jinak než jako text. */
const inYaml = (path) => (/[^\p{L}\p{N}_./ -]| $/u.test(path) ? JSON.stringify(path) : path);
const playbookText = (S) => {
  const { folder, unit } = standard(S);
  const edits = FLEET.some((name) => blocked(S, name).edits);
  const owner = FLEET.some((name) => blocked(S, name).owner);
  return `- name: Krypta Online na všech serverech
  hosts: krypta
  become: true

  tasks:
    - name: Kód hry v nejnovější verzi
      ansible.builtin.git:
        repo: ${REPO_URL}
        dest: ${inYaml(folder)}
        version: main${edits ? '\n        force: true' : ''}
      become: ${owner}
      notify: Restartuj hru

${FLEET.some((name) => deaf(S, name)) ? `    - name: Žádné vlastní nastavení, hra naslouchá na všech adresách
      ansible.builtin.file:
        path: ${inYaml(`${folder}/config.ini`)}
        state: absent
      notify: Restartuj hru

` : ''}    - name: Popis služby
      ansible.builtin.copy:
        src: ${unit}
        dest: ${SYSTEMD}/${unit}
        mode: "0644"
      notify: Restartuj hru

    - name: Služba běží a startuje se serverem
      ansible.builtin.systemd:
        name: ${bare(unit)}
        state: started
        enabled: true
        daemon_reload: true

  handlers:
    - name: Restartuj hru
      ansible.builtin.systemd:
        name: ${bare(unit)}
        state: restarted
        daemon_reload: true
`;
};

const RUN_SITE = 'ansible-playbook -i inventory.ini site.yml';
function makeAnsible(S) {
  const { fs } = S.hosts.notebook;
  if (!fs[ANSIBLE]) return [{ cmd: 'mkdir -p ~/ansible', why: 'Všechno kolem Ansiblu na jednom místě.' }];
  if (subtree(fs, ANSIBLE).every((path) => fs[path].o === 'dev' && fs[path].m & 0o200) && fs[ANSIBLE].m & 0o100) return [];
  return [{ cmd: 'sudo chown -R dev ~/ansible && chmod -R 755 ~/ansible', why: 'Do složky teď nesmíš psát, nejspíš vznikla přes sudo. Tohle ji vrátí tobě.' }];
}
/** Poradí si s tímhle serverem playbook sám? Neumí ukončit ručně spuštěnou hru, vrátit složce .git ani znovu zapnout službu se starým cílem. */
const manageable = (S, name) => updatable(S, name) && !wrongTarget(S, name);
function lame(S) {
  const names = FLEET.filter((name) => wrongTarget(S, name));
  return names.length ? `Na ${list(names)} je služba zapnutá podle starého popisu a po startu serveru se nepustí. Ansible vidí, že zapnutá je, a nechá ji být. Pomůže tam sudo systemctl reenable ${bare(unitOf(S, names[0]))}.` : null;
}
const makeInventory = (S) => (textAt(S.hosts.notebook.fs, `${ANSIBLE}/inventory.ini`) === inventoryText ? [] : [{ edit: `${ANSIBLE}/inventory.ini`, text: inventoryText, cmd: 'nano ~/ansible/inventory.ini', why: 'Skupina krypta a v ní deset serverů.' }]);

/** Stáhne soubor ze serveru na notebook. Co smí číst jen root, to scp nevezme. */
const fetch = (S, name, path, to, why) => (readable(S.hosts[name].fs, path, 'deploy') ? { cmd: `scp ${name}:${typed(path)} ${typed(to)}`, why }
  : { cmd: `ssh ${name} ${quoted(`sudo cat ${typed(path)}`)} > ${typed(to)}`, why: `${why} Číst ho smí jen root, proto sudo.` });

/** Celý playbook od nuly. Vzor služby si vezme ze serveru, na kterém opravdu funguje. */
function writePlaybook(S) {
  const { folder, unit } = standard(S);
  const pattern = FLEET.find((name) => S.hosts[name].fs[`${SYSTEMD}/${unit}`] && gameDir(S, name) === folder && survives(S, 'crash', name) && survives(S, 'reboot', name));
  const usual = FLEET.find((name) => gameDir(S, name) === folder);
  return [
    ...go(S, 'notebook'),
    ...restoreAliases(S),
    ...cure(S, sick(S, FLEET, manageable)),
    ...strays(S),
    ...makeAnsible(S),
    pattern ? fetch(S, pattern, `${SYSTEMD}/${unit}`, `~/ansible/${unit}`, 'Vezme si fungující soubor služby jako vzor pro všechny.')
      : { edit: `${ANSIBLE}/${unit}`, text: unitText(S, true, usual), cmd: `nano ~/ansible/${unit}`, why: 'Vzorový popis služby pro všechny servery.' },
    { edit: `${ANSIBLE}/site.yml`, text: playbookText(S), cmd: 'nano ~/ansible/site.yml', why: 'Úlohy popisují stav a handler restartuje jen tam, kde se něco změnilo.' },
    ...makeInventory(S),
    { cmd: 'cd ~/ansible', why: 'Playbook hledá soubory vedle sebe.' },
    ...(stale(S).length ? [{ cmd: `ansible ${stale(S).join(',')} -i inventory.ini -b -m systemd -a "name=${bare(unit)} state=restarted"`, why: 'Tady už nová verze leží, ale běží stará. Playbook by na kódu nic nezměnil, takže by službu nerestartoval.' }] : []),
    { cmd: RUN_SITE, why: 'Pustí ho na všech deset. Žluté changed znamená, že něco opravil.' },
  ];
}

/** Kuba „pomohl“: na dvou serverech vypnul zvedání po pádu a na jednom start se systémem. */
function kubaHelps(S) {
  for (const name of ['vps-07', 'vps-09']) {
    loosenUnit(S.hosts[name], unitOf(S, name), { note: '# Restart= jsem vypnul, dělalo to divný věci. Kuba\n', boot: name === 'vps-09' });
  }
  const { files, x } = remoteHead(S);
  const news = files['CHANGELOG.md'] ?? '';
  S.remote.commits.push({ hash: 'c0ba112', msg: 'Hotfix 1.2: duplikace zlata (Kuba)', files: { ...appFiles('1.2', news), ...files, VERSION: '1.2\n', 'CHANGELOG.md': news + NEWS_12 }, ...(x ? { x } : {}) });
}

/** Umí poslední spuštěný playbook spravit i servery, na které někdo sáhl rukou? Zkouška běží jednou pro každé spuštění. */
function healing(S) {
  const { playbook } = S.facts;
  if (!playbook) return false;
  playbook.heals ??= heals(S, playbook);
  return playbook.heals;
}
const pinged = (S) => FLEET.filter((name) => S.facts.ansiblePing?.includes(name));
const fullRun = (S) => Boolean(S.facts.playbook?.ok) && FLEET.every((name) => S.facts.playbook.hosts.includes(name));
/** Všech deset serverů prošlo playbookem, ustojí pád i restart a playbook je tak umí udržet. */
const guarded = (S) => fullRun(S) && !fragile(S).length && healing(S);
/** A k tomu na nich běží nejnovější verze: servery odpovídají popisu. */
const described = (S) => guarded(S) && !outdated(S).length;

const m4 = {
  id: 'm4', number: '04', title: 'Automatizace jsem já', learn: ['manual-processes', 'bash', 'remote-automation', 'yaml', 'ansible', 'automation'],
  intro: [
    'Hráčů jsou čtyři tisíce a serverů deset. Nové si poskytovatel vyrobil jako kopie vps-02 a rovnou je zapojil do load balanceru.',
    'Máš hotovou verzi 1.1 s opravou bosse. Leží na notebooku ve složce ~/krypta-server a čeká, až ji vydáš.',
    'Deset serverů, deset přihlášení, deset aktualizací. Zatím.',
  ],
  outro: 'Jeden příkaz a deset serverů je v přesně popsaném stavu. Bohouš ti playbook přidal do nočního plánu, takže záplaty už se nasazují samy.',
  start(S) {
    delete S.facts.scriptDeploy; // skript, který obešel dva servery z mise 03, jich deset neobejde
    growFleet(S);
    S.demand = 4000;
    prepareRelease(S);
  },
  discord: [['Kolohnát', 'Čtyři tisíce lidí. ČTYŘI TISÍCE.'], ['Pepa69', 'Boss v kryptě propadl podlahou a já s ním. Opravíš to?'], ['Bohouš', 'Udělej to nejdřív ručně. Vážně. Musíš cítit, proč se to automatizuje.']],
  outroDiscord: [['Bohouš', 'Kdybych měl klobouk, smeknu.'], ['Kuba', 'A co budu teď dělat já?']],
  steps: [
    {
      id: 'release', title: 'Vydej verzi 1.1',
      goal: 'Na notebooku v ~/krypta-server ulož změny do Gitu a pošli je do společného repozitáře. Patří tam nové číslo verze i seznam změn.',
      check: released,
      nudge(S) {
        const repo = S.hosts.notebook.git[CODE];
        const head = remoteHead(S).files;
        if (head.VERSION?.trim() === '1.1') return 'Číslo verze už venku je, ale v CHANGELOG.md chybí, co se ve verzi 1.1 změnilo. Přidej do commitu i ten.';
        if (repo && !repo.ahead.length && head.VERSION?.trim() !== '1.0') return `Venku je verze ${head.VERSION?.trim() || 'bez čísla'}, vydat máš 1.1.`;
        if (repo?.ahead.length) return 'Commit máš, ale jen u sebe. Servery ho uvidí, až ho pošleš přes git push.';
        return repo && Object.keys(repo.index).length ? 'Změny jsou připravené, teď je ulož: git commit -m "co se změnilo".' : null;
      },
      hints: [
        'Servery si kód stahují z Gitu. Dokud tam nová verze není, nemají co stáhnout.',
        'Vydání má tři kroky: vybrat změny, uložit je s popisem a poslat ostatním. Do posledního kroku je máš jen ty.',
        'git status ukáže, co se změnilo. Dál git add, git commit a git push.',
        '`git add .` vybere všechny změny v téhle složce. `git commit -m "zpráva"` je uloží. `git push` je pošle.',
      ],
      solution: releaseSteps,
      learned: 'Commit je jen u tebe, push ho pošle ostatním. A protože je v historii každá verze, dá se kdykoliv vrátit.',
    },
    {
      id: 'manual', title: 'Nasaď ji ručně na tři servery',
      goal: 'Na každém serveru stáhni novou verzi a restartuj službu. Začni třemi.',
      check: (S) => current(S).length >= 3,
      nudge(S) {
        if (withdrawn(S)) return withdrawn(S);
        const waiting = stale(S);
        const stuck = obstacle(S, waiting);
        if (stuck) return stuck;
        if (waiting.length) return `Na ${list(waiting)} je nová verze stažená, ale běží stará. Program v paměti se sám nevymění, restartuj službu.`;
        return current(S).length ? `Hotovo ${current(S).length} ze 3.` : null;
      },
      hints: [
        'Udělej jeden server celý, od přihlášení po kontrolu. Druhý a třetí budou přesně totéž.',
        'Na serveru je klon z mise 01. Stáhnout do něj novou verzi nestačí, běžící program pořád drží v paměti tu starou.',
        'Novou verzi stáhne git pull, program vymění systemctl restart.',
        'ssh umí příkaz jen pustit a hned se vrátit: `ssh vps-01 \'příkazy\'`. Pozor na apostrofy, bez nich by se část za && spustila u tebe.',
      ],
      solution(S) {
        const next = FLEET.filter((name) => !current(S).includes(S.hosts[name])).slice(0, Math.max(0, 3 - current(S).length));
        const ill = sick(S, next);
        return [
          ...(updated(S) ? go(S, 'notebook') : releaseSteps(S)),
          ...restoreAliases(S),
          ...cure(S, ill),
          ...next.flatMap((name) => [
            { cmd: `ssh ${name} ${quoted(updateLine(S, name))}`, why: `Aktualizuje ${name}.` },
            ...(S.hosts[name].known || ill.includes(name) ? [] : [{ say: 'yes', why: 'Nový server, neznámý otisk klíče.' }]),
          ]),
        ];
      },
      learned: 'Tři hotové, sedm zbývá. Příště to bude dvacet. Téhle opakované ruční práci se říká toil a dobré týmy ji cíleně hubí.',
    },
    {
      id: 'script', title: 'Napiš si na to skript',
      goal: 'Dej ty samé příkazy do souboru deploy.sh na notebooku a nech smyčku obejít všech deset serverů.',
      check: (S) => Boolean(S.facts.scriptDeploy) && current(S).length === FLEET.length,
      nudge(S) {
        if (withdrawn(S)) return withdrawn(S);
        const node = Object.entries(S.hosts.notebook.fs).find(([path, n]) => path.endsWith('.sh') && n.t === 'f' && !path.startsWith(CODE))?.[1];
        const unknown = gameHosts(S).filter((h) => !h.known);
        if (!node) return null;
        if (unknown.length && !/StrictHostKeyChecking/.test(node.c)) return `Skript se nemá koho zeptat na otisk klíče u ${list(unknown.map((h) => h.name))}. Přidej ssh volbu -o StrictHostKeyChecking=accept-new.`;
        const stuck = obstacle(S, FLEET);
        if (stuck) return stuck;
        return outdated(S).length ? `Stará verze pořád běží na: ${list(outdated(S))}.` : 'Všude je nová verze. Pusť skript jednou celý, ať vidíš, že to zvládne sám.';
      },
      hints: [
        'Příkaz je pokaždé stejný, mění se jen číslo serveru. To je práce pro počítač.',
        'Skript je soubor s příkazy, které bys jinak psal ručně. Smyčka for zopakuje stejný kus pro každou položku seznamu.',
        'V Bashi: for i in {01..10}; do …; done. Hodnotu vložíš přes $i. Na první řádek patří #!/usr/bin/env bash.',
        'Uvnitř smyčky: `ssh -o StrictHostKeyChecking=accept-new "vps-$i" \'cd … && git pull && sudo systemctl restart krypta\'`. Ta volba přijme klíč nového serveru, ale změněný klíč pořád odmítne.',
      ],
      solution: (S) => [
        ...(updated(S) ? go(S, 'notebook') : releaseSteps(S)),
        ...restoreAliases(S),
        ...cure(S, sick(S, FLEET)),
        { edit: '/home/dev/deploy.sh', text: deployScript(S), cmd: 'nano ~/deploy.sh', why: 'Smyčka přes deset serverů, na každém stejné tři příkazy.' },
        { cmd: 'chmod +x ~/deploy.sh', why: 'Dá skriptu právo ke spuštění.' },
        { cmd: '~/deploy.sh', why: 'A jede to samo.' },
      ],
      after: kubaHelps,
      discord: [['Kuba', 'Čau, vydal jsem hotfix 1.2, šlo duplikovat zlato! A na vps-07 a vps-09 jsem ručně něco poladil, nemáš zač.'], ['Bohouš', 'Ručně. Poladil. Ty vole. Teď máš dva servery jiné než ostatní a skript to nepozná.']],
      learned: 'Skript opakuje kroky. Neví ale, jak má server vypadat, takže když ho někdo rukou změní, nevšimne si toho.',
    },
    {
      id: 'inventory', title: 'Sepiš servery pro Ansible',
      goal: 'Vytvoř inventář se všemi deseti servery a ověř, že na ně Ansible dosáhne (modul ping).',
      check: (S) => pinged(S).length === FLEET.length,
      nudge(S) {
        const unknown = gameHosts(S).filter((h) => !h.known).map((h) => h.name);
        if (unknown.length) return `K ${list(unknown)} ses ještě nikdy nepřipojil, takže jejich klíči nevěříš a Ansible taky ne. Přihlas se tam jednou přes ssh.`;
        const missing = FLEET.filter((name) => !pinged(S).includes(name));
        return S.facts.ansiblePing ? `Poslední ping nedosáhl na ${list(missing)}. V inventáři mají být všechny herní servery od vps-01 po vps-10.` : null;
      },
      hints: [
        'Skript říká, co se má udělat. Teď chceš napsat, jak má server vypadat. Nejdřív ale nástroj musí vědět, kterých serverů se to týká.',
        'Ansible čte seznam serverů z inventáře. Nic se na ně neinstaluje, připojuje se přes SSH jako ty.',
        'Inventář je textový soubor: jméno skupiny v hranatých závorkách a pod ním servery. Rozsah se píše vps-[01:10].',
        '`ansible all -i inventory.ini -m ping`: all = všechny servery, -i = odkud vzít seznam, -m = který modul pustit. Není to síťový ping, zkouší přihlášení.',
      ],
      solution: (S) => [
        ...go(S, 'notebook'),
        ...restoreAliases(S),
        ...makeAnsible(S),
        ...makeInventory(S),
        { cmd: 'ansible all -i ~/ansible/inventory.ini -m ping', why: 'Zkusí se přihlásit na každý z nich.' },
      ],
      learned: 'Inventář je jediné místo, kde je napsané, jaké servery máš. Nový server znamená jeden řádek navíc.',
    },
    {
      id: 'playbook', title: 'Popiš, jak má server vypadat',
      goal: 'Napiš playbook, který na všech deseti serverech zařídí nejnovější kód, správný soubor služby a zapnutou běžící službu. Opraví i to, co rozbil Kuba.',
      check: described,
      nudge(S) {
        if (!S.facts.playbook) return null;
        const stuck = lame(S) ?? obstacle(S, FLEET);
        if (stuck) return stuck;
        if (!S.facts.playbook.ok) return 'Poslední běh skončil chybou. Řádky fatal ve výpisu říkají, který server a proč.';
        if (!fullRun(S)) return `Playbook prošel jen na ${S.facts.playbook.hosts.length} z 10 serverů.`;
        if (stale(S).length) return `Na ${list(stale(S))} nová verze leží, ale běží stará. Některý z předchozích běhů skončil chybou dřív, než došlo na handler, a teď už se kód nemění. Restartuj je jednou naráz: ansible ${stale(S).join(',')} -i inventory.ini -b -m systemd -a "name=${bare(standard(S).unit)} state=restarted".`;
        if (outdated(S).length) return `Hotovo bez chyb, ale stará verze běží na: ${list(outdated(S))}. Když se změní kód, musí se restartovat služba (notify a handler).`;
        if (fragile(S).length) return `Pád nebo restart pořád neustojí: ${list(fragile(S))}. Playbook musí hlídat i soubor služby a enabled.`;
        return healing(S) ? null : 'Servery teď v pořádku jsou, ale playbook je tak neudrží. Musí umět nasadit novou verzi, vrátit soubor služby a zapnout ji, i když je zase někdo rukou rozbije.';
      },
      hints: [
        'Projdi v hlavě, co všechno musí na serveru platit, aby hra jela: kód, popis služby, běžící služba.',
        'Playbook je seznam úloh v YAML. Úloha neříká „udělej“, ale „takhle to má být“. Ansible porovná skutečnost a změní jen to, co nesedí.',
        `Moduly: git (kód), copy (soubor služby) a systemd (spuštěná a zapnutá). Hotový soubor služby si stáhni z vps-01 přes scp. Restart patří do handlers a vyvolá ho notify.`,
        'V YAML rozhoduje odsazení mezerami, tabulátor je chyba. `become: true` spouští úlohy jako root, u gitu ho vypni, protože složka patří uživateli deploy. Nanečisto to zkusíš s --check.',
      ],
      solution: writePlaybook,
      after(S) {
        const { path, cwd, cmd } = S.facts.playbook;
        S.facts.site = { path, cwd, cmd };
      },
      learned: 'Playbook opravil i Kubovy servery, protože porovnává skutečnost s popisem. Skript by přes ně přejel a nic nepoznal.',
    },
    {
      id: 'again', title: 'Pusť ho ještě jednou',
      goal: 'Spusť ten samý playbook znovu. Nemá se změnit vůbec nic.',
      check: (S) => described(S) && S.facts.playbook.repeated && isQuiet(S.facts.playbook),
      nudge(S) {
        const { playbook } = S.facts;
        const stuck = lame(S) ?? obstacle(S, FLEET);
        if (stuck) return stuck;
        if (playbook?.repeated === false && S.facts.ran?.length > 1) return `${base(playbook.path)} běžel poprvé. Pusť znovu ten samý playbook, který servery popisuje.`;
        if (fullRun(S) && !healing(S)) return `${base(playbook.path)} servery nepopisuje. Pusť znovu ten, kterým jsi je v minulém kroku srovnal.`;
        if (playbook?.touched && !playbook.changed) return 'Playbook hlásí changed=0, ale servery při tom změnil nebo restartoval. changed_when: false změnu jen schová, úloha má popisovat stav.';
        return playbook?.changed ? 'Poslední běh něco změnil. Když je to i podruhé, některá úloha pokaždé něco dělá, místo aby popisovala stav. Bývá to modul command nebo shell.' : null;
      },
      hints: [
        'Dobrá automatizace se pozná podle toho, co udělá, když už není co dělat.',
        'Vlastnosti „můžu to pustit stokrát a dopadne to stejně“ se říká idempotence. Díky ní se playbook nemusíš bát.',
        'Pusť stejný příkaz a podívej se na závěrečný souhrn PLAY RECAP.',
        'V PLAY RECAP má být u každého serveru changed=0. Handler se nespustí, protože ho nemá kdo vyvolat, takže se hra ani nerestartuje.',
      ],
      solution(S) {
        const { site } = S.facts;
        const works = site && heals(S, site) && settles(S, site);
        return [
          ...(works ? [...go(S, 'notebook'), ...restoreAliases(S), ...cure(S, sick(S, FLEET, manageable)), ...makeAnsible(S), { cmd: `cd ${typed(site.cwd)}`, why: 'Tam, odkud jsi ho pouštěl.' }] : writePlaybook(S)),
          { cmd: works ? lineOf(site.cmd) : RUN_SITE, why: 'changed=0 na všech deseti.' },
        ];
      },
      after(S) {
        const { path, cwd, cmd } = S.facts.playbook;
        S.facts.nightly = { path, cwd, cmd };
      },
      learned: 'Druhý běh beze změn dokazuje, že servery odpovídají popisu. Takový playbook může běžet každou noc bez dozoru.',
    },
  ],
  stars: [
    { name: 'Funguje', text: 'Na všech deseti serverech běží stejná, nejnovější verze.', check: (S) => gameHosts(S).length === 10 && current(S).length === 10 },
    { name: 'Spolehlivé', text: 'Všech deset serverů hlídá playbook a každý z nich ustojí pád hry i restart.', check: guarded },
    { name: 'Samo', text: 'V noci vyjde záplata a ráno je nasazená, aniž bys vstal.', check: (S) => S.nights.some((n) => n.auto && n.patched) },
  ],
};

// ---------------------------------------------------------------- boss

const EATEN = 'vps-03';
const rotateText = (S, names) => `${[...new Set(names.map((name) => inConfig(`${gameDir(S, name).replace(/[*?[\]\\]/g, '\\$&')}/logs/*.log`)))].join('\n')} {
    su deploy deploy
    daily
    rotate 7
    compress
    missingok
    notifempty
    copytruncate
}
`;
/** Odkud a s jakým inventářem hráč pouští Ansible. Když už jeho inventář na servery nedosáhne, dostane nový. */
function ansibleFrom(S) {
  const { path = `${ANSIBLE}/site.yml`, cwd = ANSIBLE, cmd = RUN_SITE.split(' ') } = S.facts.nightly ?? {};
  const at = cmd.findIndex((word) => /^(-i|--inventory)$/.test(word));
  const inventory = at < 0 ? cmd.filter((word) => /^(-i.|--inventory=)/.test(word)) : cmd.slice(at, at + 2);
  if (!S.hosts.notebook.fs[cwd] || !reaches(S, { cwd, inventory })) {
    return { inventory: ['-i', 'inventory.ini'], cwd: ANSIBLE, play: (name) => `ansible-playbook -i inventory.ini ${name}`, prepare: [...makeAnsible(S), ...makeInventory(S), { cmd: 'cd ~/ansible', why: 'Složka s inventářem a playbooky.' }] };
  }
  const play = (name) => lineOf(cmd.map((word) => (resolve(cwd, word, '/home/dev') === path ? name : word)));
  return { inventory, cwd, play, prepare: [...(cwd === ANSIBLE ? makeAnsible(S) : []), { cmd: `cd ${typed(cwd)}`, why: 'Složka, odkud pouštíš playbooky.' }] };
}
const rightRule = (node) => !node || (node.o === 'root' && !(node.m & 0o022));
/** Hra píše do logu, který hráč nebo pravidlo přejmenovali. Nový si založí až po restartu. */
const renamedLog = (S, name) => {
  const app = appOf(S.hosts[name]);
  return Boolean(app) && !logProtected(S, S.hosts[name]) && app.log !== `${app.cwd}/logs/server.log`;
};
/** Co na serveru brání logrotate, i když je pravidlo napsané dobře: { cmd, why }, nebo null. */
function jammed(S, name) {
  const host = S.hosts[name];
  const { missing, folder } = rotationProblem(host) ?? {};
  if (folder) return { cmd: `sudo mv ${typed(folder)} ${typed(spare(host, folder))}`, why: `Na ${name} leží složka ${folder} přesně tam, kam má logrotate odložit starý log, takže log přeskočí. Přesuň ji jinam.` };
  if (!missing && !renamedLog(S, name)) return null;
  return { cmd: `${appOf(host).svc ? '' : 'sudo pkill krypta; '}sudo systemctl restart ${bare(unitOf(S, name))}`,
    why: `Hra na ${name} píše do logu, který ${missing ? 'už na disku nemá jméno' : `se teď jmenuje ${short(appOf(host).log)}`}, takže ho logrotate nenajde. Po restartu si založí nový.` };
}
const bigLogs = (S) => Object.entries(S.hosts[EATEN].fs).filter(([, node]) => node.size > GB).map(([path]) => path);
/** Disk Eater je po smrti: hra na vps-03 zase obsluhuje hráče a smazaný log už nic nedrží. */
const rescued = (S) => serves(S.hosts[EATEN]) && !S.hosts[EATEN].leaked;

const boss = {
  id: 'boss', number: 'BOSS', title: 'Disk Eater', learn: [],
  intro: [
    'Kuba nechal ve verzi 1.2 zapnutý podrobný log. Hra si píše každý krok každého hráče, na deseti serverech, dnem i nocí.',
    'Na jednom z nich došlo místo. Proces běží, load balancer mu dál posílá hráče a ti dostávají chybu.',
    'Najdi ho, zachraň ho a pak zařiď, aby se to nestalo ani na těch dalších devíti.',
  ],
  outro: 'Disk Eater je mrtvý. Zbývá poslední zkouška: jdi spát a ráno zjisti, jestli tě ještě někdo potřebuje.',
  start(S) {
    S.facts.diskEater = true;
    for (const key of Object.keys(S.facts)) if (/^(disk|log):/.test(key)) delete S.facts[key];
    gameHosts(S).forEach((host, index) => {
      if (!appOf(host)) reboot(S, host);
      const app = appOf(host);
      if (!app) return;
      host.fs[parent(app.log)] ??= dir(app.user);
      host.fs[app.log] ??= file('', app.user);
      for (let n = 0; n < 30; n += 1) appLog(S, host, app, `DEBUG hrac=${1000 + n * 7} krok x=${n * 3} y=${n * 5} hp=100 mana=42`);
      host.fs[app.log].size = Math.round((host.name === EATEN ? 40 : 23 + index * 0.3) * GB);
    });
  },
  discord: [['Kolohnát', 'Každej desátej v chatu píše, že mu to hází chybu 503.'], ['Pepa69', 'Mně se neuložila legendární helma. NEULOŽILA SE.'], ['Kuba', 'Já nic. Já jen přidal log. Podrobnej.'], ['Bohouš', 'Disk Eater. Toho jsem neviděl roky.']],
  outroDiscord: [['Pepa69', 'Helma je zpátky. Mám slzy v očích.'], ['Bohouš', 'Teď zkus to nejtěžší: jít spát.']],
  steps: [
    {
      id: 'find', title: 'Najdi server, kterému došlo místo',
      goal: 'Deset serverů, jeden má plný disk. Zjisti který.',
      check: (S) => Boolean(S.facts[`disk:${EATEN}`] || S.facts[`log:${EATEN}`]) || !diskFull(S.hosts[EATEN]),
      nudge: (S) => (Object.keys(S.facts).some((key) => key.startsWith('log:')) ? 'Velký log má každý server. Hledej ten, kterému už došlo místo.' : null),
      hints: [
        'Mapa ti napoví, který server hází chyby. Nebo se zeptej všech najednou, nástroj na to už máš.',
        'Proces může běžet a přesto nefungovat. Když nemá kam zapsat, vrací chyby.',
        'Obsazení disků ukáže df. Příkaz na všech serverech najednou pustí ansible s volbou -a.',
        '`ansible all -i inventory.ini -a "df -h /"` ve složce s inventářem pustí df na každém serveru. Hledej 100 %.',
      ],
      solution(S) {
        const { inventory, prepare } = ansibleFrom(S);
        return [
          ...go(S, 'notebook'), ...restoreAliases(S), ...prepare,
          { cmd: `${lineOf(['ansible', 'all', ...inventory])} -a "df -h /"`, why: 'Zeptá se všech deseti na volné místo.' },
          ...go(standing(S, 'notebook'), EATEN), { cmd: 'df -h', why: 'Tady je to vidět: 100 %.' },
        ];
      },
      learned: 'Plný disk umí zastavit i program, kterému nic není. df -h patří k prvním příkazům při každém divném výpadku.',
    },
    {
      id: 'eater', title: 'Zjisti, co ten disk žere',
      goal: `Na ${EATEN} najdi soubor, který zabral skoro všechno místo.`,
      // Kdo log rovnou smazal, viníka taky našel. Místo se tím ale ještě nemuselo uvolnit.
      check: (S) => Boolean(S.facts[`log:${EATEN}`] || S.hosts[EATEN].leaked) || !diskFull(S.hosts[EATEN]),
      hints: [
        'df řekne, že je plno. Neřekne čím.',
        'Jdi od velkého k malému: změř složky, vlez do té největší a znovu.',
        'Velikost složek měří du. Seřadí je sort.',
        '`du -h ~ | sort -h`: du změří složky, -h píše velikosti čitelně, sort -h je seřadí, takže největší je dole. Soubory v ní ukáže `ls -lh`.',
      ],
      solution: (S) => [...go(S, EATEN), { cmd: 'du -h ~ | sort -h | tail -n 5', why: 'Pět největších složek.' }, { cmd: `ls -lh ${typed(gameDir(S, EATEN))}/logs`, why: 'A v ní viník.' }],
      learned: 'df = kolik zbývá na celém disku. du = kolik zabírá konkrétní složka. Potřebuješ obojí.',
    },
    {
      id: 'free', title: 'Uvolni místo',
      goal: `Dostaň ${EATEN} zpátky do hry. Hra má log pořád otevřený, na to pozor.`,
      check: rescued,
      nudge(S) {
        const host = S.hosts[EATEN];
        const broken = host.units[unitOf(S, EATEN)]?.def.problem;
        if (!appOf(host) && broken) return `Hra teď neběží a systemd odmítá soubor služby: ${broken} Napiš ho znovu jako v misi 02.`;
        if (host.leaked) return 'Soubor jsi smazal, ale df se nehnulo. Hra ho má pořád otevřený, takže místo drží dál (uvidíš ho v sudo lsof +L1). Pustí ho až po restartu služby.';
        return !appOf(host) ? 'Místo možná je, ale hra teď neběží.' : null;
      },
      hints: [
        'Smazat ten soubor je první nápad každého. Zkus to a pak se podívej na df znovu.',
        'Dokud má program soubor otevřený, systém jeho místo neuvolní, ani když ho smažeš. Zmizí jen jméno.',
        'Otevřený log je lepší vyprázdnit než smazat. Umí to truncate.',
        '`truncate -s 0 server.log` nastaví velikost na nulu a hra píše do stejného souboru dál. Když už jsi ho smazal, pomůže restart služby.',
      ],
      solution(S) {
        const empty = bigLogs(S).map((path) => ({ cmd: `sudo truncate -s 0 ${typed(path)}`, why: 'Vyprázdní log a nesmaže ho.' }));
        return [
          ...go(S, EATEN),
          ...empty,
          ...(rescued(trial(S, EATEN, empty.map(({ cmd }) => cmd).join('; '))) ? [] : enough(S, EATEN, [
            ...stopManual(S, EATEN),
            ...takeOver(S, EATEN),
            ...openUp(S, EATEN),
            { cmd: `sudo systemctl restart ${bare(unitOf(S, EATEN))}`, why: 'Pustí hru znovu. Zavře tím i smazaný soubor a místo po něm se uvolní.' },
          ])),
          { cmd: 'df -h', why: 'Kontrola, že se místo opravdu vrátilo.' },
        ];
      },
      learned: 'Smazaný soubor, který má program otevřený, zabírá místo dál. Proto se živé logy vyprazdňují, ne mažou.',
    },
    {
      id: 'rotate', title: 'Ať se to neopakuje',
      goal: `Nastav na ${EATEN} logrotate, který log hry každý den zabalí a uvolní i místo v otevřeném souboru.`,
      check: (S) => logProtected(S, S.hosts[EATEN]),
      nudge(S) {
        const { fs } = S.hosts[EATEN];
        const jam = jammed(S, EATEN);
        const rules = Object.entries(fs).filter(([path, n]) => path.startsWith(`${LOG_ROTATE}/`) && n.t === 'f' && (n.c.includes('server') || n.c.includes('*.log {')));
        if (!rules.length) return null;
        const [, rule] = rules[0];
        const { entries, error } = parseLogrotate(rule.c);
        if (error) return `Logrotate tomu pravidlu nerozumí, řádek ${error}`;
        if (jam && !renamedLog(S, EATEN)) return jam.why;
        if (rule.o !== 'root') return 'Pravidlo musí patřit uživateli root, jinak ho logrotate přeskočí.';
        if (rule.m & 0o022) return 'Do pravidla smí psát kdokoliv, takže ho logrotate přeskočí. Pomůže sudo chmod 644.';
        if (!entries.some((entry) => inTime(S.hosts[EATEN], entry))) return `Tohle pravidlo log otočí pozdě, za noc v něm přibude ${NIGHT_LOG / GB} GB a disk se zaplní dřív. Dej daily bez velké hranice velikosti.`;
        if (!/copytruncate|postrotate/.test(rule.c)) return 'Pravidlo log přejmenuje, ale hra bude psát do přejmenovaného dál. Přidej copytruncate.';
        if (!/^\s*compress/m.test(rule.c)) return 'Staré logy by zůstaly v plné velikosti a disk by zaplnily stejně. Přidej compress.';
        if (jam) return jam.why;
        return rule.c.includes('postrotate') ? 'Příkaz v postrotate hru nepřiměje otevřít log znovu. Buď ji v něm restartuj, nebo použij copytruncate.' : 'Pravidlo ještě nesedí. Zkontroluj cestu k logu a závorky: sudo logrotate -d soubor.';
      },
      hints: [
        'Vyprázdnil jsi ho teď. Kdo ho vyprázdní zítra?',
        'Na otáčení logů je hotový nástroj, který už na serveru každý den běží. Jen o logu tvé hry neví.',
        `Jmenuje se logrotate a pravidla čte ze složky ${LOG_ROTATE}. Jeden soubor = cesta k logům a ve složených závorkách, co s nimi.`,
        '`daily` = každý den, `rotate 7` = nech sedm starých, `compress` = zabal je, `copytruncate` = zkopíruj a originál vyprázdni, aby hra nemusela nic zavírat. Nanečisto to zkusí `sudo logrotate -d soubor`.',
      ],
      solution: (S) => [
        ...go(S, EATEN),
        ...[jammed(S, EATEN)].filter(Boolean),
        { edit: `${LOG_ROTATE}/krypta`, text: rotateText(S, [EATEN]), cmd: `sudo nano ${LOG_ROTATE}/krypta`, why: 'Pravidlo pro všechny logy hry.' },
        ...(rightRule(S.hosts[EATEN].fs[`${LOG_ROTATE}/krypta`]) ? [] : [{ cmd: `sudo chown root ${LOG_ROTATE}/krypta && sudo chmod 644 ${LOG_ROTATE}/krypta`, why: 'Cizí nebo všem otevřené pravidlo logrotate přeskočí.' }]),
        { cmd: `sudo logrotate -d ${LOG_ROTATE}/krypta`, why: 'Zkouška nanečisto odhalí překlepy.' },
      ],
      learned: 'Log bez rotace je bomba s dlouhým doutnákem. copytruncate může při kopírování ztratit pár řádků, u herního logu to nevadí.',
    },
    {
      id: 'fleet', title: 'A teď na všech deseti',
      goal: 'Ostatních devět serverů má disk taky skoro plný. Rozšiř na ně pravidlo jedním příkazem.',
      check: (S) => gameHosts(S).every((h) => logProtected(S, h) && !diskFull(h)),
      nudge(S) {
        if (trouble(S)) return trouble(S);
        const left = gameHosts(S).filter((h) => !logProtected(S, h)).map((h) => h.name);
        const elsewhere = left.filter((name) => gameDir(S, name) !== gameDir(S, EATEN));
        const jam = left.length < 9 && left.map((name) => jammed(S, name)).find(Boolean);
        if (jam) return jam.why;
        if (elsewhere.length && left.length < 9) return `Na ${list(elsewhere)} leží hra v jiné složce (${short(gameDir(S, elsewhere[0]))}), takže tam pravidlo míří vedle. Jedno pravidlo může mít cest víc.`;
        const foreign = left.filter((name) => Object.entries(S.hosts[name].fs).some(([path, node]) => path.startsWith(`${LOG_ROTATE}/`) && node.t === 'f' && node.o !== 'root'));
        if (foreign.length) return `Na ${list(foreign)} pravidlo nepatří uživateli root, takže ho logrotate přeskočí. Pomůže sudo chown root.`;
        return left.length < 9 ? `Pravidlo ještě chybí na: ${list(left)}.` : null;
      },
      hints: [
        'Jednou jsi to udělal ručně. Podruhé už bys neměl.',
        'Playbook popisuje, jak má server vypadat. Soubor v /etc/logrotate.d k tomu patří stejně jako soubor služby.',
        'Stáhni hotové pravidlo z vps-03 přes scp a rozešli ho modulem copy. Zapisuješ do /etc, takže become: true.',
        'Úloha copy potřebuje src (soubor u tebe), dest (kam na server) a mode "0644". Buď ji přidej do site.yml, nebo si udělej druhý playbook.',
      ],
      solution: (S) => {
        const { cwd, inventory, play, prepare } = ansibleFrom(S);
        const down = gameHosts(S).filter((h) => !appOf(h)).map((h) => h.name);
        const ill = down.filter((one) => !appOf(trial(S, one, `sudo systemctl restart ${bare(unitOf(S))}`).hosts[one]));
        const dead = down.filter((one) => !ill.includes(one));
        const jams = FLEET.map((one) => [one, jammed(S, one)]).filter(([, jam]) => jam);
        const name = protectingRule(S, S.hosts[EATEN]);
        const rule = `${LOG_ROTATE}/${name}`;
        const same = FLEET.every((one) => gameDir(S, one) === gameDir(S, EATEN));
        return [
          ...go(S, 'notebook'), ...restoreAliases(S), ...cure(S, ill),
          ...jams.map(([one, { cmd, why }]) => ({ cmd: `ssh ${one} ${quoted(cmd)}`, why })), ...prepare,
          name && same ? fetch(S, EATEN, rule, 'krypta.logrotate', 'Hotové pravidlo jako vzor.')
            : { edit: `${cwd}/krypta.logrotate`, text: rotateText(S, FLEET), cmd: 'nano krypta.logrotate', why: same ? `Vzorové pravidlo. To na ${EATEN} už neplatí.` : 'Hra neleží všude ve stejné složce, tak pravidlo vyjmenuje všechny.' },
          { edit: `${cwd}/logy.yml`, text: `- name: Logy hry se samy otáčejí
  hosts: all
  become: true

  tasks:
    - name: Pravidlo pro logrotate
      ansible.builtin.copy:
        src: krypta.logrotate
        dest: ${LOG_ROTATE}/krypta
        owner: root
        mode: "0644"
`, cmd: 'nano logy.yml', why: 'Jedna úloha: tenhle soubor má být na každém serveru.' },
          { cmd: play('logy.yml'), why: 'Deset serverů, jeden příkaz.' },
          ...(dead.length ? [{ cmd: `${lineOf(['ansible', dead.join(','), ...inventory])} -b -m systemd -a "name=${bare(unitOf(S))} state=restarted"`, why: `Hra teď neběží na ${list(dead)}. Tohle ji tam zvedne.` }] : []),
        ];
      },
      learned: 'Opravu, kterou uděláš na jednom serveru ručně, zapiš do playbooku. Jinak ji příští server mít nebude.',
    },
  ],
  stars: [
    { name: 'Funguje', text: 'Žádný server nemá plný disk a všichni hráči hrají.', check: (S) => gameHosts(S).every((h) => !diskFull(h)) && traffic(S).failing === 0 && traffic(S).queue === 0 && traffic(S).reachable },
    { name: 'Spolehlivé', text: 'Log hry se na všech deseti serverech otáčí sám.', check: (S) => gameHosts(S).every((h) => logProtected(S, h)) },
    { name: 'Samo', text: 'Celá noc se všemi poruchami a ani jeden ruční zásah.', check: (S) => S.nights.some(hardNight) },
  ],
};

/** Složky hry, které si hráč příkazem chmod zavřel i sám před sebou. */
const shutFolders = (S) => Object.values(S.hosts).flatMap((host) => {
  const user = host.name === 'notebook' ? 'dev' : 'deploy';
  const home = `/home/${user}`;
  const folder = host.name === 'notebook' ? CODE : gameDir(S, host.name);
  if (!folder.startsWith(`${home}/`)) return [];
  const shut = (path) => {
    const node = host.fs[path];
    const needed = node?.t === 'd' ? 0o700 : 0o600;
    return node?.o === user && (node.m & needed) !== needed;
  };
  const way = folder.slice(home.length + 1).split('/').map((_, i, parts) => [home, ...parts.slice(0, i + 1)].join('/'));
  const path = way.find(shut) ?? (subtree(host.fs, folder).some(shut) ? folder : null);
  return path ? [{ host: host.name, path }] : [];
});

/** Do zavřené složky se nedostane žádný krok návodu, takže ji napřed otevře. */
const opened = (solution) => (S) => {
  const shut = shutFolders(S);
  if (!shut.length) return solution(S);
  const open = ({ path }) => ({ cmd: `chmod -R u+rwX ${typed(path)}`, why: 'Tuhle složku sis příkazem chmod zavřel i sám před sebou. Tohle ti ji vrátí.' });
  const here = S.shell.at(-1).host;
  if (shut.every(({ host }) => host === here)) return [...go(S, here), ...shut.map(open), ...solution(S)];
  const home = standing(S, 'notebook');
  return [
    ...go(S, 'notebook'),
    ...shut.flatMap((one) => [...go(home, one.host), open(one), ...(one.host === 'notebook' ? [] : [{ cmd: 'exit', why: `Odhlásí tě ze serveru ${one.host}.` }])]),
    ...solution(home),
  ];
};

export const MISSIONS = [m1, m2, m3, m4, boss];
for (const { steps } of MISSIONS) for (const step of steps) step.solution = opened(step.solution);
