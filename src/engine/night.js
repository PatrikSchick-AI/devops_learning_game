// „Jdu spát“: osm hodin provozu bez zásahu. Stejné poruchy používají i hvězdy misí jako zkoušku nanečisto.
import { GB, NIGHT_LOG, appOf, clockText, diskFull, gameHosts, hears, rehearsal, serves, traffic } from './world.js';
import { crash, logProtected, loosenUnit, reboot } from './services.js';
import { makeContext, runText, runWords } from './shell.js';
import { dropSessions } from './net.js';
import { newer, publishNext, runsLatest } from './git.js';

const NIGHT = 480;
export const [MORNING, BEDTIME] = [6 * 3600, 22 * 3600];

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Zkouška na kopii světa: provede poruchu a řekne, jestli to hráči ustáli. */
export function survives(S, fault, name) {
  const copy = rehearsal(S);
  const host = copy.hosts[name];
  if (!host || !serves(host)) return false;
  if (fault === 'hangup') dropSessions(copy);
  if (fault === 'crash') crash(copy, host);
  if (fault === 'reboot') reboot(copy, host);
  if (fault === 'down') {
    host.up = false;
    return traffic(copy).reachable;
  }
  return serves(host);
}

/**
 * Zkouška nasazení: na kopii světa vyjde nová verze a pustí se zadaný příkaz.
 * Vrací kopii, když pak novou verzi mají všechny herní servery, jinak null.
 */
/** Kopie světa, ve které deploy na serveru spustil tenhle řádek. */
export function trial(S, name, line, prepare = () => {}) {
  const copy = rehearsal(S);
  prepare(copy);
  runText(makeContext(copy, { host: name, user: 'deploy', cwd: '/home/deploy', stdin: '', emit: () => {} }), line);
  return copy;
}

/** Zkouška na kopii světa: dostane tenhle příkaz na server příští verzi a poběží pak jako služba, na kterou dosáhne load balancer? */
export function updates(S, name, line) {
  const copy = trial(S, name, line, (world) => publishNext(world, 'Zkouška'));
  const host = copy.hosts[name];
  return serves(host) && Boolean(appOf(host).svc) && hears(host, host.priv) && runsLatest(copy, host);
}

export function rollout(S, { cwd, cmd, env }, prepare = () => {}) {
  const copy = rehearsal(S);
  prepare(copy);
  publishNext(copy, 'Zkouška');
  runWords(makeContext(copy, { host: 'notebook', user: 'dev', cwd, env, exported: Object.keys(env ?? {}), emit: () => {} }), cmd);
  return gameHosts(copy).every((host) => runsLatest(copy, host)) ? copy : null;
}

/** Dosáhne Ansible s tímhle inventářem na všechny herní servery? */
export function reaches(S, { cwd, inventory }) {
  const copy = rehearsal(S);
  delete copy.facts.ansiblePing;
  runWords(makeContext(copy, { host: 'notebook', user: 'dev', cwd, emit: () => {} }), ['ansible', 'all', ...inventory, '-m', 'ping']);
  return gameHosts(copy).every(({ name }) => copy.facts.ansiblePing?.includes(name));
}

/** Vrátí playbook do pořádku servery, na kterých někdo rukou vypnul zvedání po pádu i start se systémem? */
export function heals(S, playbook) {
  const copy = rollout(S, playbook, (world) => {
    for (const host of gameHosts(world)) for (const name of Object.keys(host.units)) loosenUnit(host, name, { boot: true });
  });
  return Boolean(copy) && gameHosts(copy).every(({ name }) => survives(copy, 'crash', name) && survives(copy, 'reboot', name));
}

/** Nechá playbook hotové servery opravdu na pokoji? Druhý běh po sobě nesmí nic změnit ani restartovat. */
export function settles(S, { cwd, cmd }) {
  const copy = rehearsal(S);
  for (let run = 0; run < 2; run += 1) runWords(makeContext(copy, { host: 'notebook', user: 'dev', cwd, emit: () => {} }), cmd);
  return isQuiet(copy.facts.playbook);
}
/** Skončil běh playbooku bez jediné změny? Co o sobě úlohy hlásí, se dá přepsat přes changed_when, proto rozhodují i servery. */
export const isQuiet = (playbook) => Boolean(playbook?.ok) && playbook.changed === 0 && !playbook.touched;

const debugLog = (host) => Boolean(appOf(host)) && newer(appOf(host).ver, '1.1');

/** Verze 1.2 píše ladicí log. Přidá do něj zadané množství dat, pokud ho nic nehlídá. */
export function growLogs(S, bytes) {
  for (const host of gameHosts(S)) {
    if (!debugLog(host)) continue;
    const node = host.fs[appOf(host).log];
    if (node?.t === 'f' && logProtected(S, host)) node.size = Math.round(Math.min(node.size ?? 0, 0.3 * GB));
    else if (node?.t === 'f') node.size = Math.round(Math.min((node.size ?? 0) + bytes, host.disk * GB));
    else host.leaked = Math.round(Math.min((host.leaked ?? 0) + bytes, host.disk * GB));
  }
}

const EVENTS = {
  spojeni(S) {
    const before = gameHosts(S).filter(serves);
    dropSessions(S);
    const down = before.filter((host) => !serves(host));
    return {
      title: 'Notebook usnul, SSH spojení spadlo', manual: down.length ? 1 : 0, learn: 'm2', fixed: () => down.every(serves),
      text: down.length ? 'Hra visela na tvém přihlášení a skončila s ním.' : 'Nikdo si ničeho nevšiml.', by: 'hra nevisí na tvém přihlášení',
    };
  },
  pad(S, host) {
    const ok = crash(S, host);
    return {
      title: `Proces hry na ${host.name} spadl`, manual: ok ? 0 : 1, learn: 'm2', fixed: () => serves(host),
      text: ok ? 'Za vteřinu běžel znovu.' : 'A zůstal ležet, protože ho neměl kdo zvednout.', by: 'systemd (Restart=)',
    };
  },
  restart(S, host) {
    reboot(S, host);
    const ok = serves(host);
    return {
      title: `Poskytovatel restartoval ${host.name}`, manual: ok ? 0 : 1, learn: 'm2', fixed: () => serves(host), raises: 'start systému',
      text: ok ? 'Služba naběhla se systémem.' : 'Server naběhl, hra ne.', by: 'systemd (enable)',
    };
  },
  spicka(S) {
    const peak = () => traffic({ ...S, demand: Math.round(S.demand * 1.15) });
    const enough = ({ queue, failing, reachable }) => queue === 0 && failing === 0 && reachable;
    const t = peak();
    const ok = enough(t);
    return {
      title: 'Večerní špička', manual: ok ? 0 : 1, learn: 'm3', fixed: () => enough(peak()),
      text: ok ? `${t.players.toLocaleString('cs')} hráčů naráz a nikdo nečekal.` : t.reachable ? `Do hry se nevešlo ${(t.queue + t.failing).toLocaleString('cs')} hráčů.` : 'Hra stála, nebylo co zatížit.', by: 'kapacita navíc',
    };
  },
  vypadek(S, host) {
    const before = traffic(S).reachable;
    host.up = false;
    const during = traffic(S).reachable;
    host.up = true;
    reboot(S, host);
    const back = serves(host);
    return {
      title: `${host.name} na 40 minut zmizel ze sítě`, manual: (during || !before) && back ? 0 : 1, learn: 'm3', gap: during ? 0 : 40, fixed: () => (during || !before) && serves(host), raises: 'start systému',
      text: !before ? 'Hráči se do hry nedostali už předtím, takže si toho nikdo nevšiml.' : during ? (back ? 'Provoz převzaly ostatní servery a pak se vrátil do party.' : 'Provoz převzaly ostatní servery, ale hra na něm už nenaběhla.') : 'Jiný server, který by hru převzal, nebyl.', by: 'load balancer',
    };
  },
  zaplata(S) {
    const hosts = gameHosts(S);
    if (S.facts.nightly) {
      const served = hosts.filter(serves);
      const before = traffic(S);
      const version = publishNext(S, 'Bezpečnostní záplata');
      // Playbook se v noci opravdu spustí, takže rozbitý playbook nebo inventář ráno poznáš.
      const { cwd, cmd } = S.facts.nightly;
      let said = '';
      const ctx = makeContext(S, { host: 'notebook', user: 'dev', cwd, emit: (kind, text) => { said += text; } });
      runWords(ctx, cmd);
      const left = hosts.filter((h) => !runsLatest(S, h));
      const broken = served.filter((h) => !left.includes(h) && !serves(h)); // záplatu mají, ale hra na nich po ní nejede
      const after = traffic(S);
      const missing = after.reachable ? after.queue + after.failing : after.demand;
      const down = before.reachable && (!after.reachable || missing > before.queue + before.failing); // hráči jsou na tom hůř než před ním
      const names = (list) => list.map((h) => h.name).join(', ');
      const reason = /(?:ERROR\]: |FAILED! => |UNREACHABLE! => )(.*)/.exec(said)?.[1];
      return {
        title: `Vyšla bezpečnostní záplata ${version}`, manual: left.length + broken.length || Number(down), playable: !down, patched: !left.length && !broken.length && !down, learn: 'm4', by: 'Ansible', raises: 'noční playbook',
        text: [
          left.length ? `Noční playbook ji nedostal na ${names(left)}.${reason ? ` Hlásil: ${reason}` : ''}` : `Noční playbook ji nasadil na všech ${hosts.length} serverů.`,
          broken.length && `Hra po něm ale nejede na ${names(broken)}.`,
          down && `Od té chvíle se do hry nedostane ${missing.toLocaleString('cs')} hráčů.`,
        ].filter(Boolean).join(' '),
      };
    }
    const byScript = Boolean(S.facts.scriptDeploy);
    return {
      title: 'Vyšla bezpečnostní záplata', playable: true, manual: byScript ? 1 : hosts.length, learn: 'm4',
      text: byScript ? 'Skript na nasazení máš, ale někdo ho musí pustit.' : `Čeká na tebe ${hosts.length} přihlášení a ${hosts.length} aktualizací.`, by: 'Ansible',
    };
  },
  disk(S) {
    const noisy = gameHosts(S).filter(debugLog);
    const unguarded = noisy.filter((host) => !logProtected(S, host));
    growLogs(S, NIGHT_LOG);
    const full = gameHosts(S).filter(diskFull);
    const names = (hosts) => hosts.map((host) => host.name).join(', ');
    const result = { title: 'Ladicí log rostl celou noc', manual: full.length, learn: 'boss', lost: full.length * 35 };
    if (full.length) return { ...result, text: `Plný disk: ${names(full)}. Postup hráčů se neměl kam uložit.` };
    if (!noisy.length) return { ...result, title: 'Ladicí log dnes nikdo nepsal', text: 'Verze, která teď běží, ho nemá, nebo hra nikde neběžela.' };
    if (unguarded.length) return { ...result, text: `Tuhle noc se ještě vešel. Účinné pravidlo logrotate ale chybí na: ${names(unguarded)}.` };
    return { ...result, text: 'Logrotate ho na každém serveru zabalil a místo uvolnil.', by: 'logrotate' };
  },
};

/** Noc, ve které přišly všechny poruchy, co hra umí, a nikdo kvůli nim nemusel vstávat. */
export const hardNight = ({ manual, kinds }) => !manual && Object.keys(EVENTS).every((kind) => kinds.includes(kind));

/** Které poruchy dnes v noci přijdou. S postupem hrou jich přibývá. */
function plan(S) {
  const next = random(S.seed * 7919 + S.day);
  const done = (id) => Boolean(S.stars[id]?.done);
  const kinds = ['spojeni', 'spicka', 'pad', 'restart'];
  if (done('m3')) kinds.push('vypadek');
  if (done('m4')) kinds.push('zaplata');
  if (S.facts.diskEater) kinds.push('disk');
  const step = Math.floor((NIGHT - 60) / kinds.length);
  return kinds.map((kind, index) => ({ kind, at: 20 + index * step + Math.floor(next() * (step - 45)), roll: next() }));
}

export function sleepNight(S) {
  const start = traffic(S);
  const report = { day: S.day, kinds: [], events: [], requests: 0, outages: 0, auto: 0, manual: 0, lost: 0, served: 0 };
  let minutes = 0;
  let downtime = 0;
  let since = null; // minuta, od které se do hry nikdo nedostal
  const waiting = []; // poruchy, které zatím nikdo nenapravil: { entry, fixed }
  const add = (entry, manual, fixed) => {
    report.events.push(entry);
    report.manual += manual;
    if (manual && fixed) waiting.push({ entry, manual, fixed });
  };
  /** Co v noci zvedla automatizace, to ráno nečeká na tebe. */
  const recovered = (who) => {
    for (const item of waiting.filter(({ fixed }) => fixed())) {
      waiting.splice(waiting.indexOf(item), 1);
      Object.assign(item.entry, { ok: true, by: who, text: `${item.entry.text} V ${clockText(S.clock)} to napravil ${who}.` });
      report.manual -= item.manual;
    }
  };
  const pass = (until) => {
    const t = traffic(S);
    const span = until - minutes;
    report.served += t.players * span;
    if (!t.reachable) {
      downtime += span;
      since ??= minutes;
    }
    minutes = until;
  };
  // Usneš ve 22:00. Když už je víc, tak hned, a po půlnoci na další večer nečekáš.
  const now = S.clock % 86400;
  if (now >= MORNING && now < BEDTIME) S.clock += BEDTIME - now;
  const slept = S.clock;
  if (!start.reachable) {
    report.outages += 1;
    add({ time: clockText(slept), title: 'Šel jsi spát se hrou, která neběží', text: 'Hráči stáli před zavřenými dveřmi.', ok: false, outage: true, learn: 'm2' }, 1, () => traffic(S).reachable);
  }
  for (const { kind, at, roll } of plan(S)) {
    pass(at);
    S.clock = slept + at * 60;
    const running = gameHosts(S).filter(serves);
    const host = running[Math.floor(roll * running.length)];
    // Co už leží, to nemůže spadnout podruhé.
    if (!host && ['pad', 'restart', 'vypadek'].includes(kind)) continue;
    const result = EVENTS[kind](S, host);
    report.kinds.push(kind);
    if (result.patched) report.patched = true;
    if (result.gap) {
      downtime += result.gap;
      minutes += result.gap;
    }
    if (result.raises) recovered(result.raises);
    report.lost += result.lost ?? 0;
    const outage = Boolean(result.manual) && !result.playable; // nenasazená záplata je práce, ne výpadek
    if (!result.manual) report.auto += 1;
    if (outage) report.outages += 1;
    add({ time: clockText(S.clock), title: result.title, text: result.text, ok: !result.manual, outage, by: result.by, learn: result.learn },
      result.manual, result.fixed);
  }
  pass(NIGHT);
  // Ať hru zastavilo cokoli, noc s výpadkem se nesmí tvářit jako klidná.
  if (since !== null && !report.outages) {
    report.outages = 1;
    add({ time: clockText(slept + since * 60), title: 'Hra přestala být dostupná', text: 'Hráči stáli před zavřenými dveřmi.', ok: false, outage: true, learn: 'm3' }, 1);
  }
  for (const { entry } of waiting) entry.text += ' Ráno to pořád čekalo na tebe.';
  const rent = Object.values(S.hosts).reduce((sum, h) => sum + (h.price ?? 0), 0) / 30;
  const played = report.served / 60;
  Object.assign(report, {
    requests: Math.round(report.served * 9), served: undefined,
    availability: Math.max(0, Math.round((1 - downtime / NIGHT) * 100000) / 1000),
    profit: Math.round(played * 0.05 - rent),
  });
  delete report.served;
  S.money += report.profit;
  S.clock = slept + NIGHT * 60;
  report.slept = `${clockText(slept)} až ${clockText(S.clock)}`;
  S.day += 1;
  S.mode = null;
  S.shell = [S.shell[0]];
  S.nights = [...S.nights, report].slice(-14);
  return report;
}
