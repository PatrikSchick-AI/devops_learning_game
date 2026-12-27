// Panel mise: zadání, kroky, volby a pětistupňová nápověda. A úvodní obrazovka mise.
import { h, number, rich } from './dom.js';
import * as game from '../engine/game.js';
import { MISSIONS, trouble } from '../content/missions.js';
import { SKILLS } from '../content/skills.js';

export const LEVELS = ['Kde hledat', 'Princip', 'Nástroj', 'Příkaz', 'Celé řešení'];

export const stars = (got, big = false) => h('span', { class: `stars ${big ? 'big' : ''}`, role: 'img', 'aria-label': `${got.filter(Boolean).length} ze 3 hvězd` },
  got.map((yes) => h('i', { class: yes ? 'on' : '' }, yes ? '★' : '☆')));

const actionView = (S, action, insert) => {
  const done = action.cmd && S.history.slice(-14).includes(action.cmd);
  const label = action.cmd ?? action.say ?? action.keys;
  return h('li', { class: done ? 'done' : '' },
    h('div', { class: 'solution-line' },
      h('code', {}, label === '^C' ? 'Ctrl+C' : label),
      action.cmd || action.say ? h('button', { type: 'button', class: 'mini', 'data-key': `ins-${label}`, 'aria-label': `Vložit do terminálu: ${label}`, onclick: () => insert(label) }, 'Vložit') : null),
    h('p', {}, action.why),
    action.edit ? h('details', {}, h('summary', {}, 'Obsah souboru (v editoru ho vložíš tlačítkem)'), h('pre', {}, action.text)) : null);
};

function hints(S, step, { insert, act }) {
  const level = S.hints[`${S.mission}.${step.id}`] ?? 0;
  return h('div', { class: 'hints' },
    level ? h('ol', { class: 'hint-list' }, step.hints.slice(0, level).map((text, i) => h('li', {}, h('b', {}, LEVELS[i]), h('p', {}, rich(text)))),
      level === 5 ? h('li', {}, h('b', {}, LEVELS[4]), h('ol', { class: 'solution' }, step.solution(S).map((action) => actionView(S, action, insert)))) : null) : null,
    level < 5 ? h('button', { type: 'button', class: 'secondary', 'data-key': 'hint', onclick: () => act(() => { game.takeHint(S, step.id); return []; }) },
      level ? `Další nápověda (${level}/5)` : 'Poraď mi, Bohouši') : null);
}

function choices(S, step, { act }) {
  const taken = S.choices[step.id] ?? [];
  return h('ol', { class: 'choices' }, step.options.map((option, i) => h('li', {},
    h('button', { type: 'button', class: 'choice', 'data-key': `pick-${option.id}`, disabled: taken.includes(option.id) || S.money < option.cost, onclick: () => act(() => game.choose(S, option.id).events) },
      h('strong', {}, `${i + 1}. ${option.name}`), h('span', { class: 'price' }, option.cost ? `$${option.cost}` : 'zadarmo'), h('span', {}, option.text)),
    taken.includes(option.id) ? h('p', { class: 'choice-result' }, option.result) : null)));
}

function stepView(S, mission, step, current, tools) {
  const done = S.steps[`${mission.id}.${step.id}`];
  if (step !== current) {
    return h('li', { class: done ? 'step done' : 'step later' },
      done && step.learned
        ? h('details', {}, h('summary', { 'data-key': `st-${step.id}` }, step.title), h('p', {}, rich(step.learned)))
        : h('span', {}, step.title));
  }
  const nudge = step.nudge?.(S) ?? trouble(S);
  return h('li', { class: 'step now', 'aria-current': 'step' },
    h('h3', {}, step.title), h('p', {}, rich(step.goal)),
    step.options ? choices(S, step, tools) : null,
    nudge ? h('p', { class: 'nudge', role: 'status' }, nudge) : null,
    hints(S, step, tools));
}

export const starList = (S, mission) => h('ul', { class: 'star-list' }, mission.stars.map((star, i) => {
  const got = S.stars[mission.id]?.got[i];
  return h('li', { class: got ? 'on' : '' }, h('i', { 'aria-hidden': 'true' }, got ? '★' : '☆'), h('div', {}, h('b', {}, star.name), h('p', {}, star.text, h('span', { class: 'sr-only' }, got ? ' (získaná)' : ' (zatím ne)'))));
}));

export function missionPanel(S, tools) {
  const mission = game.missionOf(S);
  if (S.stage === 'free') return freePanel(S, tools);
  const current = game.currentStep(S);
  const got = S.stars[mission.id]?.got ?? [false, false, false];
  const last = [...mission.steps].reverse().find((step) => S.steps[`${mission.id}.${step.id}`]);
  const head = h('header', { class: 'mission-head' }, h('span', { class: 'comment acid' }, mission.number === 'BOSS' ? '// boss' : `// mise ${mission.number}`), stars(got), h('h2', {}, mission.title));
  if (S.stage === 'done') {
    const next = MISSIONS[MISSIONS.indexOf(mission) + 1];
    return [head,
      h('p', { class: 'outro' }, mission.outro),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', 'data-key': 'next', 'data-focus': '', onclick: () => tools.next() }, next ? (next.number === 'BOSS' ? 'Jdu na bosse' : `Mise ${next.number}`) : 'Dohráno. Co dál?'),
        h('button', { type: 'button', class: 'secondary', 'data-key': 'sleep-m', onclick: () => tools.sleep() }, 'Nejdřív spát')),
      h('p', { class: 'comment' }, 'V terminálu totéž udělá ', h('code', {}, 'dalsi'), ' a ', h('code', {}, 'spat'), '.'),
      last?.learned ? h('p', { class: 'learned' }, h('b', {}, 'Naposledy: '), rich(last.learned)) : null,
      starList(S, mission),
      mission.learn.length ? h('p', { class: 'comment' }, `Do stromu přibylo: ${mission.learn.map((id) => SKILLS.find((k) => k.id === id).name).join(', ')}.`) : null];
  }
  return [head,
    last?.learned && current ? h('p', { class: 'learned' }, h('b', {}, 'Hotovo: '), rich(last.learned)) : null,
    h('ol', { class: 'steps' }, mission.steps.map((step) => stepView(S, mission, step, current, tools)))];
}

function freePanel(S, tools) {
  const total = Object.values(S.stars).flatMap((state) => state.got).filter(Boolean).length;
  const all = MISSIONS.length * 3;
  return [
    h('header', { class: 'mission-head' }, h('span', { class: 'comment acid' }, '// konec první kapitoly'), h('h2', {}, S.achievements.obsolete ? 'Už tě nepotřebují' : 'Ještě tě potřebují')),
    h('p', {}, S.achievements.obsolete
      ? 'Celá noc, všechny poruchy a ty jsi nehnul prstem. Přesně o tom to celé bylo.'
      : 'Zbývá poslední zkouška: noc se všemi poruchami a bez jediného ručního zásahu. Zkontroluj, že je všechno připravené, a jdi spát.'),
    h('p', { class: 'comment' }, `Hvězdy ${total} z ${all}. V další kapitole čekají kontejnery, Kubernetes, CI/CD, cloud, monitoring a bezpečnost.`),
    MISSIONS.filter((mission) => S.stars[mission.id]?.got.includes(false)).map((mission) => [h('h3', {}, mission.title), starList(S, mission)]),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', 'data-key': 'sleep-m', onclick: () => tools.sleep() }, 'Jdu spát'))];
}

/** Úvod mise přes celou obrazovku. */
export function briefing(S, { start, learn }) {
  const mission = game.missionOf(S);
  const first = mission.id === 'm1';
  return h('section', { class: 'briefing' },
    first ? h('p', { class: 'comment acid' }, '// hra o tom, jak přestat být potřeba') : h('p', { class: 'comment acid' }, mission.number === 'BOSS' ? '// boss' : `// mise ${mission.number}`),
    first ? h('h1', {}, 'Čím víc umíš, ', h('span', { class: 'hl' }, 'tím míň děláš')) : h('h1', {}, mission.number === 'BOSS' ? h('span', { class: 'hl' }, mission.title) : mission.title),
    first ? h('h2', {}, `Mise 01: ${mission.title}`) : null,
    mission.intro.map((text) => h('p', { class: 'lead' }, text)),
    first ? h('ul', { class: 'howto' },
      h('li', {}, 'Všechno děláš v terminálu. Příkazy jsou opravdové, servery za nimi simulované, takže nemůžeš nic rozbít.'),
      h('li', {}, 'Nevíš? Bohouš radí na pět stupňů, od naťuknutí po celé řešení. Nic tě to nestojí.'),
      h('li', {}, 'Hra se ukládá sama do tohohle prohlížeče.')) : null,
    h('h3', {}, 'Za co jsou hvězdy'), starList(S, mission),
    S.money !== 300 ? h('p', { class: 'comment' }, `Na účtu máš $${number(S.money)}.`) : null,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', 'data-key': 'start', 'data-focus': '', onclick: start }, first ? 'Začít' : 'Jdu na to'),
      first ? h('button', { type: 'button', class: 'secondary', 'data-key': 'learn', onclick: learn }, 'Nejdřív se naučit SSH') : null),
    h('p', { class: 'comment' }, 'Nebo napiš do terminálu ', h('code', {}, 'start'), '.'));
}
