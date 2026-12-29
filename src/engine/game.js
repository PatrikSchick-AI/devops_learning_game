// Herní smyčka nad simulací: spouští řádky terminálu, hlídá úkoly, hvězdy a dovednosti a ukládá postup.
import * as vfs from './fs.js';
import { EXPORTED, makeContext, runText } from './shell.js';
import { COMMANDS, commandNames } from './commands.js';
import { enter, syncZone, trust } from './net.js';
import { nginxTest, noteLog, showsDeath, stopProcess } from './services.js';
import { growLogs, hardNight, rollout, sleepNight } from './night.js';
import { GB, SAVE_VERSION, ZONE, gameHosts, newWorld, noteSeen } from './world.js';
import { runsLatest } from './git.js';
import { topicOf } from './topics.js';
import { MISSIONS } from '../content/missions.js';
import { SKILLS } from '../content/skills.js';

const TERM_LIMIT = 400;
const LINE_LIMIT = 4096;

export const missionOf = (S, id = S.mission) => MISSIONS.find((m) => m.id === id);
export const currentStep = (S) => (S.stage === 'run' ? missionOf(S)?.steps.find((step) => !S.steps[`${S.mission}.${step.id}`]) ?? null : null);

export const newGame = newWorld;

export function say(S, who, text) {
  S.discord.push({ who, text, at: S.clock });
  if (S.discord.length > 60) S.discord.splice(0, S.discord.length - 60);
}

export function prompt(S) {
  const frame = S.shell.at(-1);
  const home = `/home/${frame.user}`;
  const place = frame.cwd === home ? '~' : frame.cwd.startsWith(`${home}/`) ? `~${frame.cwd.slice(home.length)}` : frame.cwd;
  return { user: frame.user, host: frame.host, place };
}

function print(S, kind, text) {
  const last = S.term.at(-1);
  if (last && last.k === kind && !last.p && !last.s.endsWith('\n')) last.s += text;
  else S.term.push({ k: kind, s: text });
  if (S.term.length > TERM_LIMIT) S.term.splice(0, S.term.length - TERM_LIMIT);
  let size = S.term.reduce((sum, row) => sum + row.s.length, 0);
  while (size > 2 * vfs.TEXT_LIMIT && S.term.length > 1) size -= S.term.shift().s.length;
}

function contextFor(S, frame, ask = null) {
  const ctx = makeContext(S, {
    ask,
    host: frame.host, user: frame.user, cwd: frame.cwd, sid: frame.sid, tty: true, env: frame.env, exported: frame.exported,
    emit: (kind, text) => {
      if (!text) return;
      if (showsDeath(S, text)) S.facts.seenDeath = true;
      print(S, kind, text);
    },
  });
  ctx.last = frame.last ?? 0;
  return ctx;
}

/** Otevřený režim po příkazu: program na popředí, dotaz na otisk klíče, editor nebo tunel, který drží terminál. */
function settle(S, mode) {
  if (mode?.type === 'clear') S.term = [];
  S.mode = ['app', 'hostkey', 'editor', 'hold'].includes(mode?.type) ? mode : null;
  if (mode?.type !== 'editor') return;
  noteLog(S, S.hosts[mode.host], mode.path);
  noteSeen(S, `read:${mode.host}:${mode.path}`, mode.content);
  if (showsDeath(S, mode.content)) S.facts.seenDeath = true;
}

const gameVerb = (line) => Object.hasOwn(COMMANDS, line.split(/\s+/)[0]) && COMMANDS[line.split(/\s+/)[0]].game;
/** Příkazy hry jdou napsat, i když terminál drží hra na popředí. Přesně tak totiž končí mise 01. */
export const accepts = (S, line) => !S.mode || (S.mode.type === 'app' && gameVerb(line.trim()));

/** Dva vykřičníky znamenají předchozí příkaz, i uvnitř dvojitých uvozovek. V apostrofech a za zpětným lomítkem zůstanou, jak jsou. */
const recall = (input, before) => input.replace(/'[^']*'|\\.|"(?:[^"\\]|\\.)*"|!!/gs, (part) => (/^['\\]/.test(part) ? part : part.replaceAll('!!', () => before)));

/** Řádek bez mezer na krajích. Mezera za zpětným lomítkem patří ke slovu, takže na konci zůstane. */
const trimmed = (text) => {
  const line = text.trimEnd();
  return text.slice(0, line.length + (/(?<!\\)(?:\\\\)*\\$/.test(line) ? 1 : 0)).trimStart();
};

/** Spustí jeden řádek terminálu. `sleep` je, co udělá příkaz spat: v 3D bytě musí postava nejdřív dojít do postele. `ask` se v kurzu zeptá hráče. */
export function run(S, input, sleep = goToSleep, ask = null) {
  if (!accepts(S, input)) return [];
  const frame = S.shell.at(-1);
  const line = trimmed(recall(input, S.history.at(-1) ?? ''));
  if (Math.max(input.length, line.length) > LINE_LIMIT) {
    print(S, 'err', `bash: řádek je moc dlouhý, vejde se ${LINE_LIMIT} znaků\n`);
    frame.last = 1;
    return [];
  }
  if (S.mode) {
    const [verb, arg = ''] = line.split(/\s+/);
    S.term.push({ k: 'ask', s: input });
    return perform(S, { verb, arg }, sleep);
  }
  S.term.push({ k: 'cmd', s: input, p: prompt(S) });
  if (!line) return [];
  S.history.push(line);
  let size = S.history.reduce((sum, item) => sum + item.length, 0);
  while (S.history.length > 200 || size > vfs.TEXT_LIMIT) size -= S.history.shift().length;
  topicOf(S)?.tick?.(S); // než se čas pohne, téma si dopíše, co se stalo do téhle chvíle
  S.clock += 8;
  if (frame.host !== 'notebook' && !S.course) S.work += 1;
  if (S.facts.diskEater) growLogs(S, 0.03 * GB);
  const ctx = contextFor(S, frame, ask);
  try {
    runText(ctx, line);
  } finally { // v kurzu řádek přeruší i otázka: co proběhlo před ní, platí i po Ctrl+C
    frame.cwd = ctx.cwd;
    frame.last = ctx.last;
    const { OLDPWD, HOME, USER, SHELL, PATH, ...own } = ctx.env;
    frame.env = { ...own, ...(OLDPWD ? { OLDPWD } : {}) };
    frame.exported = [...ctx.exported].filter((name) => !EXPORTED.includes(name));
    void [HOME, USER, SHELL, PATH];
  }
  settle(S, ctx.mode);
  if (S.course) return []; // kroky kurzu hlídá course.js
  noteScripts(S, ctx.budget.scripts);
  return [...(ctx.mode?.type === 'game' ? perform(S, ctx.mode, sleep) : []), ...progress(S)];
}

/** Příkazy hry dělají totéž co tlačítka, takže celá hra jde dohrát jen z terminálu. */
function perform(S, { verb, arg }, sleep) {
  const tell = (text) => {
    print(S, 'out', `${text}\n`);
    return [];
  };
  const { stage } = S;
  if (verb === 'start') {
    if (stage === 'intro') return startMission(S);
    return tell({ run: 'Mise už běží. Co je potřeba udělat, píše panel mise.', done: 'Tahle mise je hotová, další otevřeš příkazem dalsi.', free: 'Všechny mise máš hotové. Zbývá spat.' }[stage]);
  }
  if (verb === 'dalsi') {
    if (stage === 'intro') return tell('Tahle mise ještě nezačala, spustíš ji příkazem start.');
    if (stage === 'run') return tell(`Nejdřív dodělej tenhle krok: ${currentStep(S).title}.`);
    if (stage === 'free') return tell('To byla poslední mise první kapitoly. Zbývá spat.');
    const events = nextMission(S);
    tell(S.stage === 'free' ? 'To byla poslední mise první kapitoly.' : `Další mise: „${missionOf(S).title}“. Spustíš ji příkazem start.`);
    return events;
  }
  if (verb === 'spat') {
    const night = sleep(S);
    return night ? night.events : tell('Spát můžeš jít až po první misi. Teď by se nemělo o co starat ani bez tebe.');
  }
  const step = currentStep(S);
  if (!step?.options) return tell('Teď není z čeho vybírat.');
  if (!arg) return tell(`${step.options.map((option, i) => `  ${i + 1}  ${option.name} (${option.cost ? `$${option.cost}` : 'zadarmo'})\n     ${option.text}`).join('\n')}\nVybereš třeba takhle: vyber 1`);
  const option = step.options[Number(arg) - 1];
  if (!option) return tell(`Možnost ${arg} tu není. Napiš vyber a uvidíš všechny.`);
  if (S.choices[step.id]?.includes(option.id)) return tell('Tohle už máš.');
  if (S.money < option.cost) return tell(`Na tohle nemáš. Stojí to $${option.cost} a na účtu je $${S.money}.`);
  const { result, events } = choose(S, option.id);
  tell(result);
  return events;
}

/**
 * Nasazovací skript je ten, po kterém mají všechny servery nejnovější verzi a dokázal by to i s příští.
 * Jestli ano, ukáže zkouška na kopii světa. Jak ho hráč napsal a spustil, na tom nezáleží.
 */
function noteScripts(S, scripts) {
  const servers = gameHosts(S);
  if (S.facts.scriptDeploy || servers.length < 2 || !servers.every((host) => runsLatest(S, host))) return;
  // Zkouška je drahá: zajímá ji jen skript, který obešel všechny servery, a každé spuštění jen jednou.
  const complete = scripts.filter(({ hosts }) => servers.every(({ name }) => hosts.has(name)));
  const distinct = new Map(complete.map(({ cwd, cmd, env }) => [JSON.stringify([cwd, cmd, env]), { cwd, cmd, env }]));
  if ([...distinct.values()].some((script) => rollout(S, script))) S.facts.scriptDeploy = true;
}

export function answer(S, text) {
  const { mode } = S;
  if (mode?.type !== 'hostkey') return [];
  S.term.push({ k: 'ask', s: `${mode.prompt}${text}` });
  const word = text.trim().toLowerCase();
  if (!['yes', 'no'].includes(word)) {
    S.mode = { ...mode, prompt: "Please type 'yes', 'no' or the fingerprint: " };
    return [];
  }
  S.mode = null;
  if (word === 'no') {
    print(S, 'err', 'Host key verification failed.\n');
    S.shell.at(-1).last = 255;
    return [];
  }
  const host = S.hosts[mode.host];
  trust(S, host);
  print(S, 'err', `Warning: Permanently added '${host.ip}' (ED25519) to the list of known hosts.\n`);
  const frame = S.shell.at(-1);
  const ctx = contextFor(S, frame);
  frame.last = enter(ctx, host, { user: mode.user }, mode.command);
  settle(S, ctx.mode);
  return progress(S);
}

/** Ctrl+C. */
export function interrupt(S) {
  const { mode } = S;
  S.mode = null;
  print(S, 'out', '^C\n');
  if (mode?.type === 'app') {
    const host = S.hosts[mode.host];
    const proc = host.procs.find((p) => p.pid === mode.pid);
    if (proc) stopProcess(S, host, proc, 'SIGINT');
  }
  return progress(S);
}

/** Uloží soubor z editoru. Vrací chybu jako nano, nebo null. */
export function saveFile(S, content) {
  const { mode } = S;
  if (mode?.type !== 'editor') return null;
  const text = content.endsWith('\n') || !content ? content : `${content}\n`;
  try {
    vfs.write(S.hosts[mode.host].fs, mode.path, text, mode.user);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return `Error writing ${mode.path}: ${error.message}`;
  }
  Object.assign(mode, { content: text, isNew: false });
  syncZone(S, (note) => print(S, 'out', note));
  return null;
}

/**
 * Přenese otevřený editor do stavu, který mezitím uložilo druhé okno. Vrací { gone } nebo { changed },
 * když soubor už nemá kam uložit nebo ho druhé okno přepsalo. O rozepsaný text se stará editor sám.
 */
export function reopenEditor(S, mode) {
  const host = S.hosts[mode.host];
  if (!host || S.mode) return { gone: true };
  const now = host.fs[mode.path];
  const content = now?.t === 'f' ? now.c : '';
  S.mode = { ...mode, content, isNew: !now };
  return { changed: content !== mode.content };
}

export function closeEditor(S) {
  if (S.mode?.type === 'editor') S.mode = null;
  return progress(S);
}

/** Doplnění tabulátorem. Vrací { line, options }: doplněný řádek a možnosti, když jich je víc. */
export function complete(S, line) {
  const frame = S.shell.at(-1);
  const host = S.hosts[frame.host];
  const at = Math.max(line.lastIndexOf(' '), line.lastIndexOf('|'), line.lastIndexOf(';'), line.lastIndexOf('&'), line.lastIndexOf("'"), line.lastIndexOf('"')) + 1;
  const word = line.slice(at);
  const before = line.slice(0, at).trim().replace(/^sudo\s*/, '');
  let options;
  if ((!before || /[|;&]$/.test(before)) && !word.includes('/')) {
    options = commandNames(S, frame.host).filter((n) => n.length > 1).map((n) => `${n} `);
  } else if (/^(ssh|ping)$/.test(before) && !S.course) options = Object.keys(S.hosts).filter((n) => n !== 'notebook').map((n) => `${n} `);
  else if (/^(sudo )?systemctl\s+\S+$/.test(before) && Object.keys(host.units).length) options = [...Object.keys(host.units).map((n) => n.replace('.service', '')), ...(host.nginx ? ['nginx'] : [])];
  else {
    const slash = word.lastIndexOf('/') + 1;
    const folder = vfs.resolve(frame.cwd, word.slice(0, slash) || '.', `/home/${frame.user}`, { fs: host.fs, user: frame.user });
    const visible = new Set(vfs.walk(host.fs, '/', frame.user).found);
    options = vfs.children(host.fs, folder).filter((n) => visible.has(vfs.resolve(folder, n)))
      .filter((n) => word.slice(slash).startsWith('.') || !n.startsWith('.'))
      .map((n) => word.slice(0, slash) + n + (host.fs[folder === '/' ? `/${n}` : `${folder}/${n}`].t === 'd' ? '/' : ' '));
  }
  options = options.filter((o) => o.startsWith(word)).sort();
  if (!options.length) return { line, options: [] };
  let common = options[0];
  for (const option of options) while (!option.startsWith(common)) common = common.slice(0, -1);
  return { line: line.slice(0, at) + common, options: options.length > 1 ? options.map((o) => o.trim()) : [] };
}

// ---------------------------------------------------------------- postup

const messages = (S, list = []) => list.forEach(([who, text]) => say(S, who, text));

export function startMission(S) {
  const mission = missionOf(S);
  if (!mission || S.stage !== 'intro') return [];
  S.stage = 'run';
  S.stars[mission.id] ??= { got: [false, false, false], done: false };
  mission.start?.(S);
  messages(S, mission.discord);
  return progress(S);
}

export function nextMission(S) {
  if (S.stage !== 'done') return [];
  const next = MISSIONS[MISSIONS.findIndex((m) => m.id === S.mission) + 1];
  if (next) Object.assign(S, { mission: next.id, stage: 'intro' });
  else S.stage = 'free';
  return [];
}

export function choose(S, optionId) {
  const step = currentStep(S);
  const option = step?.options?.find((o) => o.id === optionId);
  if (!option || S.money < option.cost || S.choices[step.id]?.includes(optionId)) return { result: null, events: [] };
  option.apply(S); // platí se až za hotovou věc
  S.money -= option.cost;
  S.choices[step.id] = [...(S.choices[step.id] ?? []), option.id];
  messages(S, option.discord);
  return { result: option.result, events: progress(S) };
}

export function takeHint(S, stepId) {
  const key = `${S.mission}.${stepId}`;
  S.hints[key] = Math.min(5, (S.hints[key] ?? 0) + 1);
}

/** Vyhodnotí stav světa. Vrací, co se právě povedlo, aby to rozhraní mohlo oslavit. */
export function progress(S) {
  if (S.course) return [];
  const events = [];
  for (let step = currentStep(S); step; step = currentStep(S)) {
    if (!step.check(S)) break;
    S.steps[`${S.mission}.${step.id}`] = true;
    events.push({ type: 'step', title: step.title });
    step.after?.(S);
    messages(S, step.discord);
  }
  if (S.stage === 'run' && !currentStep(S)) {
    const mission = missionOf(S);
    S.stage = 'done';
    S.stars[mission.id].done = true;
    mission.finish?.(S);
    messages(S, mission.outroDiscord);
    events.push({ type: 'mission', title: mission.title });
  }
  for (const mission of MISSIONS) {
    const state = S.stars[mission.id];
    if (!state) continue;
    mission.stars.forEach((star, index) => {
      if (state.got[index] || !star.check(S)) return;
      state.got[index] = true;
      events.push({ type: 'star', title: `${mission.title}: ${star.name}` });
    });
  }
  for (const skill of SKILLS) {
    if (!skill.unlock || S.skills[skill.id] || !skill.unlock(S)) continue;
    S.skills[skill.id] = true;
    events.push({ type: 'skill', title: skill.name, id: skill.id });
  }
  return events;
}

export const canSleep = (S) => Boolean(S.stars.m1?.done);

/** Noc bez hráče. Vrací report a události, první z nich ukáže report na obrazovce. */
export function goToSleep(S) {
  if (!canSleep(S)) return null;
  const report = sleepNight(S);
  if (report.manual && !report.outages) say(S, 'Bohouš', 'V noci to jelo. Vyšla ale záplata a na servery ji zatím nikdo nedostal.');
  else if (report.manual) {
    say(S, 'Pepa69', report.availability < 90 ? 'Ty vole, já byl u posledního bosse. Zas to celou noc nejelo.' : 'V noci to chvíli blblo, jen říkám.');
  } else say(S, 'MamaVolalaKObedu', report.outages ? 'V noci to na chvíli spadlo a pak se to samo zvedlo. Komu mám poděkovat?' : 'Celá noc bez jedinýho výpadku. Komu mám poděkovat?');
  if (S.stars.boss?.done && hardNight(report)) S.achievements.obsolete = true;
  S.term.push({ k: 'note', s: `Dobré ráno, den ${S.day}. SSH spojení z včerejška už nežijí.\n` });
  S.term.push({ k: 'note', s: `Noc ${report.day} (${report.slept}): výpadky ${report.outages}, ruční zásahy ${report.manual}. Podrobnosti jsou v Nočních reportech.\n` });
  return { report, events: [{ type: 'night', report }, ...progress(S)] };
}

// ---------------------------------------------------------------- ukládání

export const serialize = (S) => JSON.stringify(S);

/** Postup z první verze hry převede na dnešní podobu, ať o něj hráč aktualizací nepřijde. */
function upgrade(S) {
  const { facts, hosts } = S;
  const { fs } = hosts.notebook;
  for (const { host, path } of Object.values(S.inventory ?? {})) if (hosts[host]?.fs[path]) hosts[host].fs[path].mine = true;
  delete S.inventory;
  S.mode ??= null;
  S.dns.source = vfs.textAt(fs, ZONE);
  // Co se zapisovalo jen číslem nebo bez serveru, dostane jméno.
  if (facts.ansiblePing >= 10) facts.ansiblePing = gameHosts(S).map(({ name }) => name);
  else delete facts.ansiblePing;
  if (facts.seenDisk) facts['disk:vps-03'] = true;
  if (facts.seenLog) facts['log:vps-03'] = true;
  const located = ({ cwd, cmd }) => ({ cwd, cmd, path: cmd.map((word) => vfs.resolve(cwd, word, '/home/dev')).find((path) => /\.ya?ml$/.test(path)) ?? `${cwd}/site.yml` });
  if (facts.playbook) {
    Object.assign(facts.playbook, located(facts.playbook), { repeated: false });
    facts.site = located(facts.nightly ?? facts.playbook);
    facts.ran = [facts.playbook.path];
  }
  if (facts.nightly) facts.nightly = located(facts.nightly);
  S.v = 2;
}

/** Druhá verze poznala log hry jen podle složky logs a ve jménech DNS rozlišovala velikost písmen. */
function upgradeLogs(S) {
  const spoken = /SIG(HUP|INT|TERM) received, koncim|FATAL neočekávaná chyba/;
  for (const host of Object.values(S.hosts)) {
    for (const [path, node] of Object.entries(host.fs)) {
      const written = /^\w{3} \d\d [\d:]{8} (INFO|WARN|FATAL|DEBUG) /m.test(node.c ?? '');
      if (node.t === 'f' && /\/logs\/[^/]+$/.test(path) && (written || path.endsWith('/server.log'))) node.log = node.c.split('\n').findLast((line) => spoken.test(line)) ?? '';
    }
    for (const line of host.journal) if (/^Main process exited, .*signal=SIG/.test(line.text)) line.death = true;
    if (host.nginx && !host.nginx.loaded) {
      // Začátek mise 04 spadl na konfiguraci nginxu a mise se nikdy pořádně nerozběhla. Hráč ji spustí znovu.
      host.nginx.loaded = nginxTest(S, host).conf ?? {};
      S.stage = 'intro';
    }
  }
  const lower = (names) => Object.fromEntries(Object.entries(names).map(([name, value]) => [name.toLowerCase(), value]));
  Object.assign(S.dns, { records: lower(S.dns.records), cache: lower(S.dns.cache) });
  S.v = 3;
}

const kind = (value) => (Array.isArray(value) ? 'array' : typeof value);
/** Má uložený objekt všechno, co má předloha, a stejného druhu? Kde má předloha null, smí být null nebo objekt. */
const sameShape = (model, saved) => kind(saved) === 'object' && saved !== null
  && Object.entries(model).every(([key, value]) => kind(saved[key]) === kind(value) && (saved[key] !== null || value === null));

const isTable = (value, fits) => kind(value) === 'object' && value !== null && Object.values(value).every(fits);
const isText = (value) => typeof value === 'string';
const isCommit = (commit) => isTable(commit, () => true) && isText(commit.hash) && isText(commit.msg) && isTable(commit.files, isText) && (commit.x === undefined || (Array.isArray(commit.x) && commit.x.every(isText)));
/** Historie Gitu: commity mají obsah, složky na ně navazují. Pole, která starší verze neukládala, smí chybět. */
const soundGit = ({ hosts, remote }) => remote.commits.every(isCommit) && isText(remote.commits[0]?.files.VERSION) && Object.values(hosts).every((host) => isTable(host.git, (repo) => isTable(repo, () => true)
  && [repo.base, repo.fetched ?? repo.base].every((wanted) => remote.commits.some(({ hash }) => hash === wanted)) && Array.isArray(repo.ahead) && repo.ahead.every(isCommit)
  && isTable(repo.index, (content) => content === null || isText(content)) && (repo.modes === undefined || isTable(repo.modes, (runs) => typeof runs === 'boolean'))));

/** Servery přibývají po řadě a žádný nemizí. Druhý přijde s výběrem v misi 03 a s ním balancer, po startu mise 04 jich je deset. */
function allServers({ hosts, mission, stage, steps }) {
  const ten = mission === 'boss' || stage === 'free' || (mission === 'm4' && stage !== 'intro');
  const last = ten ? 10 : Math.max(steps['m3.choose'] ? 2 : 1, ...Object.keys(hosts).map((name) => Number(/^vps-(\d+)$/.exec(name)?.[1] ?? 1)));
  const names = Array.from({ length: last }, (_, i) => `vps-${String(i + 1).padStart(2, '0')}`);
  return ['notebook', ...names, ...(last > 1 ? ['lb-01'] : [])].every((name) => hosts[name]);
}

/** Načte uložený stav. Cizí nebo poškozená data vrátí null. */
export function restore(text) {
  let S;
  try {
    S = JSON.parse(text);
    if (S?.v === 1) upgrade(S);
    if (S?.v === 2) upgradeLogs(S);
    const model = newWorld();
    if (S?.v !== SAVE_VERSION || !sameShape(model, S) || !S.shell.length) return null;
    if (!allServers(S) || !Object.entries(S.hosts).every(([name, host]) => sameShape(model.hosts[name] ?? model.hosts['vps-01'], host))) return null;
    if (!soundGit(S)) return null;
    if (!S.term.every(({ k, s }) => typeof k === 'string' && typeof s === 'string')) return null;
    if (!S.shell.every((frame) => S.hosts[frame.host])) return null;
    if (!missionOf(S) || !['intro', 'run', 'done', 'free'].includes(S.stage)) return null;
  } catch {
    return null;
  }
  if (S.mode?.type === 'editor') {
    // Rozepsaný text se neukládá, ale uložený soubor už mohl krok splnit.
    try {
      closeEditor(S);
    } catch (error) {
      console.error(error); // chyba ve vyhodnocení kroku nesmí hráče připravit o celý postup
    }
  }
  return S;
}
