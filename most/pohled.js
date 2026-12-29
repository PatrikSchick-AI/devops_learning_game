// Převede stav hry PRODUCTION na data, která kreslí obrazovka počítače v Godotu. Nic v něm nemění.
import * as course from '../src/engine/course.js';
import * as game from '../src/engine/game.js';
import { appOf, clockText, diskPercent, gameHosts, inventory, satisfaction, traffic } from '../src/engine/world.js';
import { MISSIONS, trouble } from '../src/content/missions.js';
import { BRANCHES, SKILLS } from '../src/content/skills.js';
import { serverState } from '../src/ui/map.js';
import { LEVELS } from '../src/ui/mission.js';
import { asks, hintOf, tone } from '../src/ui/terminal.js';
import { advice } from '../src/ui/views.js';

const hvezdy = (S, mission) => mission.stars.map(({ name, text }, i) => ({ nazev: name, text, ma: Boolean(S.stars[mission.id]?.got[i]) }));

const radky = (S) => S.term.map((row) => ({
  druh: row.k, vyzva: row.p ?? null,
  casti: row.k === 'cmd' ? [{ text: row.s, ton: '' }] : row.s.replace(/\n$/, '').split('\n').map((text) => ({ text, ton: tone(text) })),
}));

function terminal(S) {
  const rezim = S.mode?.type ?? null;
  return {
    radky: radky(S), rezim, server: S.shell.at(-1).host, historie: S.history,
    vyzva: rezim ? null : game.prompt(S), otazka: asks(S) ? S.mode.prompt : null,
    tajne: S.mode?.kind === 'secret', rada: hintOf(S),
  };
}

const otevreno = (S) => ({ server: S.mode.host, cesta: S.mode.path, obsah: S.mode.content, novy: Boolean(S.mode.isNew), jen_cist: Boolean(S.mode.readonly) });

function editor(S) {
  if (S.mode?.type !== 'editor') return null;
  const { path, readonly } = S.mode;
  const step = game.currentStep(S);
  const vse = step && !readonly && S.hints[`${S.mission}.${step.id}`] === 5;
  return { ...otevreno(S), reseni: (vse && step.solution(S).find(({ edit }) => edit === path)?.text) || null };
}

function ted(S, step) {
  const stupen = S.hints[`${S.mission}.${step.id}`] ?? 0;
  const vybrano = S.choices[step.id] ?? [];
  const nedavne = S.history.slice(-14);
  return {
    id: step.id, nazev: step.title, cil: step.goal, postrceni: step.nudge?.(S) ?? trouble(S) ?? null, stupen, stupnu: LEVELS.length,
    moznosti: (step.options ?? []).map(({ id, name, text, cost, result }) => ({
      id, nazev: name, text, cena: cost, ma: vybrano.includes(id), jde: !vybrano.includes(id) && S.money >= cost, vysledek: vybrano.includes(id) ? result : null,
    })),
    napovedy: step.hints.slice(0, stupen).map((text, i) => ({ nazev: LEVELS[i], text })),
    reseni: stupen < LEVELS.length ? [] : step.solution(S).map(({ cmd, say, keys, edit, text, why }) => ({
      prikaz: cmd ?? say ?? null, klavesy: keys ? 'Ctrl+C' : null, proc: why, soubor: edit ?? null, obsah: edit ? text : null, hotovo: Boolean(cmd && nedavne.includes(cmd)),
    })),
  };
}

function mise(S) {
  if (S.stage === 'free') {
    return {
      faze: 'free', nazev: S.achievements.obsolete ? 'Už tě nepotřebují' : 'Ještě tě potřebují',
      text: S.achievements.obsolete ? 'Celá noc, všechny poruchy a ty jsi nehnul prstem. Přesně o tom to celé bylo.'
        : 'Zbývá poslední zkouška: noc se všemi poruchami a bez jediného ručního zásahu. Zkontroluj, že je všechno připravené, a jdi spát.',
      hvezd: Object.values(S.stars).flatMap(({ got }) => got).filter(Boolean).length, hvezd_celkem: MISSIONS.length * 3,
      zbyva: MISSIONS.filter(({ id }) => S.stars[id]?.got.includes(false)).map((mission) => ({ nazev: mission.title, hvezdy: hvezdy(S, mission) })),
    };
  }
  const mission = game.missionOf(S);
  const step = game.currentStep(S);
  const hotove = mission.steps.filter(({ id }) => S.steps[`${mission.id}.${id}`]);
  const dalsi = MISSIONS[MISSIONS.indexOf(mission) + 1];
  return {
    faze: S.stage, id: mission.id, cislo: mission.number, nazev: mission.title, uvod: mission.intro, hvezdy: hvezdy(S, mission),
    kroky: mission.steps.map((item) => ({ id: item.id, nazev: item.title, stav: hotove.includes(item) ? 'hotovo' : item === step ? 'ted' : 'potom', naucil: hotove.includes(item) ? item.learned ?? null : null })),
    ted: step ? ted(S, step) : null, naposledy: hotove.at(-1)?.learned ?? null, zaver: S.stage === 'done' ? mission.outro : null,
    dalsi: S.stage !== 'done' ? null : !dalsi ? 'Dohráno. Co dál?' : dalsi.number === 'BOSS' ? 'Jdu na bosse' : `Mise ${dalsi.number}`,
    pribylo: S.stage === 'done' ? mission.learn.map((id) => SKILLS.find((skill) => skill.id === id).name) : [],
  };
}

function sit(S, t) {
  const lb = S.hosts['lb-01'];
  const bezi = lb?.nginx.active;
  return {
    hraci: t.players, ceka: t.queue + t.failing, poptavka: S.demand, vstup: t.entry ?? null,
    servery: [
      ...(lb ? [{ jmeno: lb.name, druh: 'lb', stav: bezi ? 'ok' : 'down', popis: !bezi ? 'nginx neběží' : t.entry === 'lb-01' ? 'rozděluje' : 'zatím bez hráčů', cpu: 0, disk: diskPercent(lb), ip: lb.ip, vnitrni: lb.priv, provoz: Boolean(t.entry === 'lb-01' && t.reachable) }] : []),
      ...gameHosts(S).map((host) => {
        const { cls, text } = serverState(host, t);
        const load = t.load[host.name] ?? 0;
        return { jmeno: host.name, druh: 'app', stav: cls, popis: text, verze: appOf(host)?.ver ?? null, cpu: load, disk: diskPercent(host), ip: host.ip, vnitrni: host.priv, provoz: load > 0 && (t.entry === host.name || (t.entry === 'lb-01' && t.backends.includes(host.name))) };
      }),
    ],
  };
}

/** Všechno, co je na obrazovce počítače vidět pořád. */
export function pohled(S) {
  const t = traffic(S);
  return {
    den: S.day, hodiny: clockText(S.clock), penize: S.money, prace: S.work, spokojenost: S.demand ? satisfaction(S, t) : null, odezva: t.reachable ? Math.round(t.latency) : null,
    muze_spat: game.canSleep(S), hotove: MISSIONS.filter(({ id }) => S.stars[id]?.done).map(({ title }) => title), terminal: terminal(S), editor: editor(S), mise: mise(S), sit: sit(S, t),
    zpravy: S.discord.map(({ who, text, at }) => ({ kdo: who, text, cas: clockText(at) })),
  };
}

const odkaz = (link) => link && { nazev: link.title, adresa: link.url };
const STAV_LEKCE = { now: 'ted', done: 'hotovo', new: 'nova' };
const STAV_KROKU = { now: 'ted', done: 'hotovo', later: 'potom' };

/** Kurz krok za krokem: přehled lekcí, výklad ke kroku a jeho vlastní terminál. Texty jsou stejné jako na webu. */
export function pohledKurzu(S) {
  const v = course.view(S);
  const { step } = v;
  return {
    temata: v.topics.map((t) => ({ id: t.id, nazev: t.title, popis: t.about, hotovo: t.done, celkem: t.total, rozdelana: t.now && { cislo: t.now.number, nazev: t.now.title } })),
    tema: v.topic, nazev: v.course, uvod: v.overview, otevreno: v.opened, zacato: S.course.step > 0 && !v.finished, hotova: v.finished, s_postupem: v.helped, rada: v.advice,
    lekce: v.lessons.map((l) => ({ id: l.id, cislo: l.number, nazev: l.title, popis: l.about, stav: STAV_LEKCE[l.state], dalsi: l.ahead, s_postupem: l.helped })),
    zdroje: v.sources.map(odkaz),
    ted: { id: v.lesson.id, tema: v.topics.find(({ id }) => id === v.lesson.topic).title, cislo: v.lesson.number, nazev: v.lesson.title, pripraveno: v.lesson.setup, shrnuti: v.lesson.summary },
    dalsi: v.next && { id: v.next.id, cislo: v.next.number, nazev: v.next.title },
    kroky: v.steps.map((k) => ({ nazev: k.title, stav: STAV_KROKU[k.state], vysledek: k.result, odkaz: odkaz(k.link) })),
    prave: v.just.map((k) => ({ nazev: k.title, vysledek: k.result, odkaz: odkaz(k.link) })),
    krok: step && {
      id: step.id, nazev: step.title, proc: step.why, prikaz: step.command, casti: step.parts.map(({ code, text }) => ({ kod: code, text })), potom: step.then,
      soubor: step.file && { cesta: step.file.path, text: step.file.text }, ukoly: step.goals.map(({ text, met }) => ({ text, ma: met })),
      postup: step.help && step.help.map(({ code, text }) => ({ kod: code, text })), okno: step.window, jinde: step.elsewhere, hotovo_az: step.done, odkaz: odkaz(step.link),
    },
    okna: v.windows.map((o) => ({ server: o.host, aktivni: o.active, tunel: o.busy === 'tunel', drzi: o.busy })),
    terminal: terminal(S), editor: S.mode?.type === 'editor' ? { ...otevreno(S), reseni: course.wantedText(S, S.mode.path), vloz: 'Vložit obsah z kroku' } : null,
  };
}

/** Záložky, které se otevírají zřídka, takže se neposílají s každým příkazem. */
export const zalozky = {
  strom: (S) => ({
    vetve: BRANCHES.map(({ id, name, gain }) => ({ id, nazev: name, prinos: gain })),
    dovednosti: SKILLS.map((k) => ({
      id: k.id, vetev: k.branch, nazev: k.name, stav: S.skills[k.id] ? 'ma' : k.unlock ? 'zamceno' : 'priste', kurz: course.COURSES.find(({ skill }) => skill === k.id)?.id ?? null, jak: k.how ?? null, co: k.what, pozor: k.pitfall ?? null,
      prikazy: (k.commands ?? []).map(([prikaz, dela]) => ({ prikaz, dela })), zdroje: k.sources.map(({ title, url }) => ({ nazev: title, adresa: url })),
    })),
  }),
  inventar: (S) => ({ soubory: inventory(S).map(({ host, hosts, path, name, content }) => ({ nazev: name, server: host, dalsi: hosts.slice(1), cesta: path, obsah: content })) }),
  reporty: (S) => ({
    vrchol: Boolean(S.achievements.obsolete), noci: [...S.nights].reverse(),
    mise: MISSIONS.filter(({ id }) => S.stars[id]).map((mission) => ({ nazev: mission.title, hvezdy: hvezdy(S, mission) })),
  }),
};

export const rada = (S, report) => advice(S, report);
