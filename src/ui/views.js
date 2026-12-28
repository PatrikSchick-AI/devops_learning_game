// Strom dovedností, inventář a noční reporty.
import { h, number, s } from './dom.js';
import { BRANCHES, SKILLS } from '../content/skills.js';
import { MISSIONS } from '../content/missions.js';
import { COURSES } from '../engine/course.js';
import { inventory } from '../engine/world.js';
import { starList, stars } from './mission.js';

const RINGS = [[25, 27], [37, 38], [46, 46]]; // poloosy elipsy v procentech plochy, prstence od středu
const at = (angle, ring) => {
  const [rx, ry] = RINGS[ring];
  return { x: 50 + Math.cos(angle) * rx, y: 50 + Math.sin(angle) * ry };
};

/** Místa pro větev: nejvýš dvě témata na prstenec, ať se popisky nepřekrývají. */
function places(index, count) {
  const angle = -Math.PI / 2 + (index / BRANCHES.length) * Math.PI * 2;
  const fan = count === 5 ? 0.26 : 0.2;
  const plan = { 2: [[0, 0], [2, 0]], 3: [[0, 0], [2, -fan], [2, fan]], 4: [[0, 0], [1, -fan], [1, fan], [2, 0]], 5: [[0, 0], [1, -fan], [1, fan], [2, -fan * 1.15], [2, fan * 1.15]] }[count];
  return plan.map(([ring, shift]) => at(angle + shift, ring));
}

export function treeView(S, { selected, select, openCourse }) {
  const skill = SKILLS.find((k) => k.id === selected) ?? SKILLS[0];
  const have = SKILLS.filter((k) => S.skills[k.id]).length;
  const lines = [];
  const branches = BRANCHES.map((branch, index) => {
    const skills = SKILLS.filter((k) => k.branch === branch.id);
    const spots = places(index, skills.length);
    spots.forEach((spot, i) => {
      const from = i === 0 ? { x: 50, y: 50 } : spots[i <= 2 ? 0 : i - 2] ?? spots[0];
      const target = skills.length === 4 && i === 3 ? spots[1] : from;
      const lit = S.skills[skills[i].id];
      lines.push(s('line', { x1: target.x, y1: target.y, x2: spot.x, y2: spot.y, class: lit ? 'lit' : '' }));
    });
    return h('section', { class: 'branch' },
      h('h3', {}, branch.name, h('small', {}, branch.gain)),
      skills.map((k, i) => {
        const state = S.skills[k.id] ? 'on' : k.unlock ? 'off' : 'next';
        const words = { on: 'odemčeno', off: 'zamčeno', next: 'další kapitola' }[state];
        return h('button', {
          type: 'button', class: `skill ${state}`, 'aria-pressed': String(k === skill), 'data-key': `skill-${k.id}`,
          style: { '--x': `${spots[i].x}%`, '--y': `${spots[i].y}%` }, onclick: () => select(k.id),
        }, h('i', { 'aria-hidden': 'true' }, { on: '✓', off: '·', next: '…' }[state]), h('span', {}, k.name, h('span', { class: 'sr-only' }, `, ${words}`)));
      }));
  });
  return h('div', { class: 'view tree-view' },
    h('header', { class: 'view-head' }, h('h1', {}, 'Strom ', h('span', { class: 'hl' }, 'dovedností')),
      h('p', { class: 'lead' }, `Odemčeno ${have} z ${SKILLS.length}. Téma se rozsvítí, teprve když ho ve hře opravdu použiješ.`)),
    h('div', { class: 'tree-layout' },
      h('div', { class: 'tree' },
        s('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'tree-lines' }, lines),
        h('div', { class: 'tree-core', 'aria-hidden': 'true' }, 'PRODUCTION'), branches),
      detail(S, skill, openCourse)));
}

function detail(S, skill, openCourse) {
  const open = S.skills[skill.id];
  const topic = COURSES.find((course) => course.skill === skill.id);
  return h('aside', { class: 'panel skill-detail', 'aria-live': 'polite' },
    h('p', { class: 'comment acid' }, `// ${BRANCHES.find((b) => b.id === skill.branch).name}`),
    h('h2', {}, skill.name),
    !skill.unlock ? h('p', { class: 'badge' }, 'Další kapitola') : open ? h('p', { class: 'badge on' }, 'Odemčeno') : h('p', { class: 'badge' }, 'Zamčeno'),
    skill.unlock && !open ? h('p', {}, h('b', {}, 'Jak ji odemknout: '), skill.how) : null,
    h('p', {}, skill.what),
    skill.pitfall ? h('p', { class: 'learned' }, h('b', {}, 'Na co si dát pozor: '), skill.pitfall) : null,
    skill.commands?.length ? h('dl', { class: 'commands' }, skill.commands.map(([cmd, does]) => [h('dt', {}, h('code', {}, cmd)), h('dd', {}, does)])) : null,
    openCourse && topic ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', 'data-key': 'course', onclick: () => openCourse(topic.id) }, 'Projít krok za krokem')) : null,
    h('h3', {}, 'Zdroje'),
    h('ul', { class: 'sources' }, skill.sources.map(({ title, url }) => h('li', {}, h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, title)))));
}

export function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function inventoryView(S) {
  const files = inventory(S);
  return h('div', { class: 'view' },
    h('header', { class: 'view-head' }, h('h1', {}, 'Inventář'),
      h('p', { class: 'lead' }, files.length ? 'Soubory, které jsi napsal. Jsou opravdové, po úpravě adres je použiješ i na skutečném serveru.' : 'Zatím prázdný. Jakmile v editoru napíšeš první soubor, objeví se tady a půjde stáhnout.')),
    h('ul', { class: 'inventory' }, files.map(({ host, hosts, path, name, content }) => h('li', { class: 'panel' },
      h('div', { class: 'inventory-head' }, h('h2', {}, name), h('p', { class: 'comment' }, `${host}:${path}${hosts.length > 1 ? `, stejný i na ${hosts.slice(1).join(', ')}` : ''}`),
        h('button', { type: 'button', class: 'secondary', 'data-key': `dl-${host}:${path}`, 'aria-label': `Stáhnout ${name} (${host}:${path})`, onclick: () => download(name, content) }, 'Stáhnout')),
      h('details', {}, h('summary', {}, 'Ukázat obsah'), h('pre', {}, content))))));
}

export function reportBody(report, slow = false) {
  const rows = [
    ['Zpracované požadavky', number(report.requests)], ['Výpadky', number(report.outages)], ['Vyřešilo se samo', number(report.auto)],
    ['Ztracená data', report.lost ? `${number(report.lost)} MB` : '0'], ['Dostupnost', `${report.availability.toLocaleString('cs-CZ', { maximumFractionDigits: report.availability > 99 ? 3 : 1 })} %`],
    ['Nutné ruční zásahy', number(report.manual)], [report.profit < 0 ? 'Ztráta' : 'Zisk', `$${number(Math.abs(report.profit))}`],
  ];
  return [
    h('ol', { class: `night ${slow ? 'slow' : ''}` }, report.events.map((event) => h('li', { class: event.ok ? 'ok' : 'bad' },
      h('time', {}, event.time), h('div', {}, h('b', {}, event.title), h('p', {}, event.text, event.ok && event.by ? h('span', { class: 'by' }, ` Díky: ${event.by}.`) : null))))),
    h('table', { class: 'report' }, h('caption', { class: 'sr-only' }, `Report po noci ${report.day}`), h('tbody', {}, rows.map(([name, value], i) => h('tr', { class: i === 5 ? (report.manual ? 'bad' : 'ok') : '' }, h('th', { scope: 'row' }, name), h('td', {}, value))))),
  ];
}

const LESSON = { m1: 'mise 01', m2: 'mise 02', m3: 'mise 03', m4: 'mise 04', boss: 'boss Disk Eater' };

export function advice(S, report) {
  if (!report.manual && report.outages) return 'V noci něco spadlo, ale zvedlo se to bez tebe. O tom je automatizace.';
  if (!report.manual) return S.stars.boss?.done ? 'Nikdo tě nebudil. Celou noc.' : 'Klidná noc. S každou další misí ale přibude něco, co se může pokazit.';
  const id = report.events.find((event) => !event.ok)?.learn;
  if (!id) return null;
  return S.stars[id]?.done ? `Tohle už umíš vyřešit, vrať se k tomu, co učila ${LESSON[id]}.` : `Tohle vyřeší ${LESSON[id]}.`;
}

export function reportsView(S) {
  const nights = [...S.nights].reverse();
  return h('div', { class: 'view' },
    h('header', { class: 'view-head' }, h('h1', {}, 'Noční reporty'),
      h('p', { class: 'lead' }, nights.length ? 'Co se dělo, zatímco jsi spal. Cíl je nula ručních zásahů.' : 'Ještě jsi nespal. Tlačítko „Jdu spát“ se odemkne po první misi.')),
    S.achievements.obsolete ? achievement() : null,
    h('section', { class: 'mission-stars' }, MISSIONS.filter((m) => S.stars[m.id]).map((m) => h('details', { class: 'panel' }, h('summary', {}, h('span', {}, m.title), stars(S.stars[m.id].got)), starList(S, m)))),
    nights.map((report, i) => h('details', { class: 'panel report-card', open: i === 0 },
      h('summary', {}, h('span', {}, `Noc po dni ${report.day}`), h('span', { class: report.manual ? 'bad' : 'ok' }, report.manual ? `ruční zásahy: ${report.manual}` : 'bez zásahu')), reportBody(report))));
}

export const achievement = () => h('p', { class: 'achievement' }, h('b', {}, 'Achievement: '), 'Udělal jsem sám sebe zbytečným');
