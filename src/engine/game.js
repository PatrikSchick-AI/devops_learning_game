// Herní smyčka nad simulací: spouští řádky terminálu, hlídá úkoly, hvězdy a dovednosti a ukládá postup.
import * as vfs from './fs.js';
import { makeContext, remember, runText } from './shell.js';
import { COMMANDS, changed } from './commands.js';
import { enter, trust } from './net.js';
import { stopProcess } from './services.js';
import { growLogs, sleepNight } from './night.js';
import { GB, appOf, gameHosts, newWorld } from './world.js';
import { remoteVersion } from './git.js';
import { MISSIONS } from '../content/missions.js';
import { SKILLS } from '../content/skills.js';

const TERM_LIMIT = 400;
export const SAVE_VERSION = 1;

export const missionOf = (S, id = S.mission) => MISSIONS.find((m) => m.id === id);
export const currentStep = (S) => (S.stage === 'run' ? missionOf(S)?.steps.find((step) => !S.steps[`${S.mission}.${step.id}`]) ?? null : null);

export const newGame = (seed) => {
  const S = newWorld(seed);
  S.mode = null;
  return S;
};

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

function contextFor(S, frame, seen = () => {}) {
  const ctx = makeContext(S, {
    host: frame.host, user: frame.user, cwd: frame.cwd, sid: frame.sid, tty: true, env: frame.env,
    emit: (kind, text) => {
      if (!text) return;
      seen(text);
      print(S, kind, text);
    },
  });
  ctx.last = frame.last ?? 0;
  return ctx;
}

const running = (S) => new Map(gameHosts(S).map((h) => [h.name, appOf(h)?.pid]));

/** Otevřený režim po příkazu: program na popředí, dotaz na otisk klíče nebo editor. */
function settle(S, mode) {
  if (mode?.type === 'clear') S.term = [];
  S.mode = ['app', 'hostkey', 'editor'].includes(mode?.type) ? mode : null;
}

/** Spustí jeden řádek terminálu. */
export function run(S, input) {
  if (S.mode) return [];
  const frame = S.shell.at(-1);
  const line = input.replaceAll('!!', S.history.at(-1) ?? '').trim();
  S.term.push({ k: 'cmd', s: input, p: prompt(S) });
  if (!line) return [];
  S.history.push(line);
  if (S.history.length > 200) S.history.shift();
  S.clock += 8;
  if (frame.host !== 'notebook') S.work += 1;
  if (S.facts.diskEater) growLogs(S, 0.03 * GB);
  let text = '';
  const ctx = contextFor(S, frame, (part) => { text += part; });
  const before = running(S);
  runText(ctx, line);
  frame.cwd = ctx.cwd;
  frame.last = ctx.last;
  const { OLDPWD, HOME, USER, SHELL, PATH, ...own } = ctx.env;
  frame.env = { ...own, ...(OLDPWD ? { OLDPWD } : {}) };
  void [HOME, USER, SHELL, PATH];
  settle(S, ctx.mode);
  if (/(SIGHUP|SIGINT|SIGTERM) received|FATAL/.test(text)) S.facts.seenDeath = true;
  if (frame.host === 'notebook') noteScript(S, line, before);
  return progress(S);
}

/** Skript ze souboru, který sám aktualizoval víc serverů, se počítá jako nasazení skriptem. */
function noteScript(S, line, before) {
  const word = line.split(/\s+/).find((w) => !w.startsWith('-') && !['bash', 'sh', 'time'].includes(w)) ?? '';
  const node = S.hosts.notebook.fs[vfs.resolve(S.shell[0].cwd, word, '/home/dev')];
  if (node?.t !== 'f' || !/\bfor\b/.test(node.c) || !/\bssh\b/.test(node.c)) return;
  const hosts = gameHosts(S);
  const restarted = hosts.filter((h) => appOf(h) && appOf(h).pid !== before.get(h.name)).length;
  if (restarted > 1 && hosts.every((h) => appOf(h)?.ver === remoteVersion(S))) S.facts.scriptDeploy = true;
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
    return [];
  }
  const host = S.hosts[mode.host];
  trust(S, host);
  print(S, 'err', `Warning: Permanently added '${host.ip}' (ED25519) to the list of known hosts.\n`);
  const ctx = contextFor(S, S.shell.at(-1));
  enter(ctx, host, { user: mode.user }, mode.command);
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
  const ctx = contextFor(S, { ...S.shell.at(-1), user: mode.user });
  try {
    vfs.write(ctx.fs, mode.path, content.endsWith('\n') || !content ? content : `${content}\n`, mode.user);
  } catch (error) {
    if (!(error instanceof vfs.FsError)) throw error;
    return `Error writing ${mode.path}: ${error.message}`;
  }
  Object.assign(mode, { content, isNew: false });
  remember(ctx, mode.path);
  changed(ctx, mode.path);
  return null;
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
    options = Object.keys(COMMANDS).filter((n) => n.length > 1 && (!COMMANDS[n].on || COMMANDS[n].on(frame.host))).map((n) => `${n} `);
  } else if (/^(ssh|ping)$/.test(before)) options = Object.keys(S.hosts).filter((n) => n !== 'notebook').map((n) => `${n} `);
  else if (/^(sudo )?systemctl\s+\S+$/.test(before) && Object.keys(host.units).length) options = [...Object.keys(host.units).map((n) => n.replace('.service', '')), ...(host.nginx ? ['nginx'] : [])];
  else {
    const slash = word.lastIndexOf('/') + 1;
    const folder = vfs.resolve(frame.cwd, word.slice(0, slash) || '.', `/home/${frame.user}`);
    options = vfs.children(host.fs, folder)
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
  S.money -= option.cost;
  S.choices[step.id] = [...(S.choices[step.id] ?? []), option.id];
  option.apply(S);
  messages(S, option.discord);
  return { result: option.result, events: progress(S) };
}

export function takeHint(S, stepId) {
  const key = `${S.mission}.${stepId}`;
  S.hints[key] = Math.min(5, (S.hints[key] ?? 0) + 1);
}

/** Vyhodnotí stav světa. Vrací, co se právě povedlo, aby to rozhraní mohlo oslavit. */
export function progress(S) {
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

export function goToSleep(S) {
  if (!canSleep(S)) return null;
  const report = sleepNight(S);
  if (report.manual) {
    say(S, 'Pepa69', report.availability < 90 ? 'Ty vole, já byl u posledního bosse. Zas to celou noc nejelo.' : 'V noci to chvíli blblo, jen říkám.');
  } else say(S, 'MamaVolalaKObedu', 'Celá noc bez jedinýho výpadku. Komu mám poděkovat?');
  if (!report.manual && S.stars.boss?.done) S.achievements.obsolete = true;
  S.term.push({ k: 'note', s: `Dobré ráno, den ${S.day}. SSH spojení z včerejška už nežijí.\n` });
  return { report, events: progress(S) };
}

// ---------------------------------------------------------------- ukládání

export const serialize = (S) => JSON.stringify(S);

/** Načte uložený stav. Cizí nebo poškozená data vrátí null a hra začne znovu. */
export function restore(text) {
  try {
    const S = JSON.parse(text);
    if (S?.v !== SAVE_VERSION || !S.hosts?.notebook?.fs || !Array.isArray(S.shell) || !S.shell.length) return null;
    if (!S.shell.every((frame) => S.hosts[frame.host]) || !Array.isArray(S.term) || !Array.isArray(S.discord)) return null;
    if (!missionOf(S) || !['intro', 'run', 'done', 'free'].includes(S.stage)) return null;
    if (S.mode?.type === 'editor') S.mode = null; // rozepsaný text se neukládá
    return S;
  } catch {
    return null;
  }
}
