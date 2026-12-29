// Spojuje hru s obrazovkou: stav, ukládání, záložky a překreslování.
import { h, number, swap } from './dom.js';
import * as game from '../engine/game.js';
import { clockText, satisfaction, traffic } from '../engine/world.js';
import { drawMap, mapKey, shapeFor } from './map.js';
import { createTerminal } from './terminal.js';
import { createEditor } from './editor.js';
import { briefing, missionPanel } from './mission.js';
import { createCourse } from './course.js';
import { achievement, advice, inventoryView, reportBody, reportsView, treeView } from './views.js';

const SAVE = 'production-save';
const CHECKPOINT = 'production-checkpoint';
const UNREADABLE = 'production-save-zaloha';
const TABS = [['provoz', 'Provoz'], ['kurz', 'Kurz'], ['strom', 'Strom'], ['inventar', 'Inventář'], ['reporty', 'Noční reporty']];
const PLAIN_TOAST = { step: 'Hotovo', mission: 'Mise splněná', star: 'Hvězda', skill: 'Nová dovednost' };

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } },
  drop(key) { try { localStorage.removeItem(key); } catch { /* bez úložiště není co mazat */ } },
};

const newSeed = () => Math.floor(Math.random() * 1e6) + 1;
const stored = storage.get(SAVE);
let S = game.restore(stored ?? '');
if (!S) {
  S = game.newGame(newSeed());
  if (stored) {
    // Postup, kterému hra nerozumí, by první uložení přepsalo. Zůstane vedle, ať se dá zachránit.
    storage.set(UNREADABLE, stored);
    S.term.push({ k: 'note', s: `Uložený postup nejde načíst, takže hra začíná znovu. Původní zůstal v prohlížeči pod klíčem ${UNREADABLE}.\n` });
  }
}
let view = 'provoz';
let selected = 'linux';
let saved = true;
let lastMap = '';
let lastStep = '';
const narrow = window.matchMedia('(max-width: 760px)');

const $ = (id) => document.getElementById(id);
const toasts = $('toasts');

function toast(event) {
  const node = h('div', { class: `toast t-${event.type}` }, h('b', {}, PLAIN_TOAST[event.type]), h('span', {}, event.title));
  toasts.append(node);
  while (toasts.children.length > 4) toasts.firstChild.remove();
  setTimeout(() => node.remove(), 6000);
}

const place = () => `${S.stage === 'intro'}.${S.mission}`;

/** Každá změna stavu jde tudy: provede ji, uloží, oslaví a překreslí. Nezáleží, jestli přišla z tlačítka, nebo z terminálu. */
function act(change) {
  const typing = terminal.focused();
  const before = place();
  const intro = S.stage === 'intro' && game.serialize(S);
  const events = change() ?? [];
  if (intro && S.stage !== 'intro') storage.set(CHECKPOINT, intro); // sem vrací „Tuhle misi od začátku“
  saved = storage.set(SAVE, game.serialize(S));
  const moved = place() !== before;
  if (moved) view = 'provoz';
  paint();
  if (moved) {
    window.scrollTo({ top: 0 });
    if (typing || S.stage !== 'intro') terminal.focus();
    else $('main').querySelector('[data-focus]')?.focus({ preventScroll: true });
  }
  events.filter(({ type }) => type in PLAIN_TOAST).forEach(toast);
  const night = events.find(({ type }) => type === 'night');
  if (night) showReport(night.report);
}

const terminal = createTerminal({ act, onEditor: () => editor.open(S) });
const editor = createEditor({
  act,
  onClose: () => terminal.focus(),
  solutionFor(path) {
    const step = game.currentStep(S);
    if (!step || S.hints[`${S.mission}.${step.id}`] !== 5) return null;
    return step.solution(S).find((action) => action.edit === path)?.text ?? null;
  },
});

const mapBox = h('div', { class: 'map-box' });
const missionBox = h('section', { class: 'panel mission', 'aria-label': 'Mise' });
const chatLog = h('ol', { class: 'chat', role: 'log', 'aria-label': 'Zprávy na Discordu', tabindex: 0 });
const desk = h('div', { class: 'desk' },
  h('section', { class: 'panel map-panel', 'aria-label': 'Mapa provozu' }, h('header', { class: 'panel-head' }, h('span', { class: 'panel-title' }, 'mapa provozu'), h('span', { class: 'comment' }, 'klikni na server a připrav si přihlášení')), mapBox),
  terminal.root, missionBox,
  h('section', { class: 'panel discord', 'aria-label': 'Discord' }, h('header', { class: 'panel-head' }, h('span', { class: 'panel-title' }, '#krypta-online')), chatLog));

// Úvod mise má terminál taky, aby šla mise spustit příkazem. Je to pořád tentýž terminál, jen se přestěhuje.
const briefingBox = h('div', { class: 'briefing-box' });
const lobby = h('div', { class: 'lobby' }, briefingBox);

const course = createCourse({
  storage, newSeed,
  onSaved(ok) { saved = ok; $('storage').hidden = ok; },
});

const sleep = () => act(() => game.goToSleep(S)?.events);
const tools = {
  act,
  insert: (text) => terminal.insert(text),
  sleep,
  next: () => act(() => game.nextMission(S)),
};

const COLORS = ['acid', 'cyan', 'purple', 'red'];
const chatLine = (message) => h('li', {},
  h('i', { class: `face ${COLORS[[...message.who].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLORS.length]}`, 'aria-hidden': 'true' }, message.who[0]),
  h('div', {}, h('b', {}, message.who), h('time', {}, clockText(message.at)), h('p', {}, message.text)));

function hud() {
  const t = traffic(S);
  const mood = satisfaction(S, t);
  const waiting = t.queue + t.failing;
  const cells = [
    ['Hráči', S.demand ? `${number(t.players)} / ${number(S.demand)}` : '0', waiting > 0],
    ['Spokojenost', S.demand ? `${mood} %` : '–', S.demand && mood < 60],
    ['Odezva', t.reachable ? `${number(t.latency)} ms` : '–', t.latency > 500],
    ['Peníze', `$${number(S.money)}`, S.money < 0],
    ['Ruční práce', `${number(S.work)}×`, false],
    [`Den ${S.day}`, clockText(S.clock), false],
  ];
  $('hud').replaceChildren(...cells.map(([name, value, bad]) => h('div', { class: bad ? 'bad' : '' }, h('dt', {}, name), h('dd', {}, value))));
}

function paintMap() {
  const style = getComputedStyle(mapBox);
  const shape = shapeFor(mapBox.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
  const key = mapKey(S, shape);
  if (key === lastMap) return;
  lastMap = key;
  swap(mapBox, drawMap(S, {
    shape,
    onServer(name) {
      const here = S.shell.at(-1).host;
      if (here !== name) terminal.insert(here === 'notebook' ? `ssh ${name}` : 'exit');
      else terminal.focus();
    },
  }));
}

function paint() {
  hud();
  $('tabs').replaceChildren(...TABS.map(([id, name]) => h('button', { type: 'button', class: `tab ${view === id ? 'on' : ''}`, 'aria-current': view === id ? 'page' : null, onclick: () => show(id) }, name)));
  const sleepy = $('sleep');
  sleepy.disabled = !game.canSleep(S);
  sleepy.title = sleepy.disabled ? 'Odemkne se po první misi' : 'Odsimuluje osm hodin provozu bez tebe';
  $('storage').hidden = saved;
  const main = $('main');
  const { classList } = document.querySelector('.frame');
  classList.toggle('play', view === 'provoz' && S.stage !== 'intro');
  classList.toggle('kurz', view === 'kurz');
  if (view === 'provoz') {
    if (S.stage === 'intro') {
      if (terminal.root.parentNode !== lobby) lobby.append(terminal.root);
      if (!lobby.isConnected) main.replaceChildren(lobby);
      swap(briefingBox, briefing(S, { start: () => act(() => game.startMission(S)), learn: () => openCourse('ssh') }));
      terminal.paint(S);
    } else {
      if (terminal.root.parentNode !== desk) missionBox.before(terminal.root);
      if (!desk.isConnected) {
        main.replaceChildren(desk);
        lastMap = '';
      }
      paintMap();
      swap(missionBox, missionPanel(S, tools));
      const now = `${S.mission}.${S.stage}.${game.currentStep(S)?.id}`;
      if (now !== lastStep) {
        // Nový krok se v panelu ukáže celý. Stránkou se nehýbe, hráč zrovna píše do terminálu.
        const node = missionBox.querySelector('.step.now');
        missionBox.scrollTop = node ? Math.max(0, node.offsetTop - 60) : 0;
        lastStep = now;
      }
      chatLog.replaceChildren(...S.discord.map(chatLine));
      chatLog.scrollTop = chatLog.scrollHeight;
      terminal.paint(S);
    }
  } else if (view === 'kurz') {
    if (!course.root.isConnected) main.replaceChildren(course.root);
  } else if (view === 'strom') swap(main, treeView(S, { selected, openCourse, select: (id) => { selected = id; paint(); if (narrow.matches) document.querySelector('.skill-detail').scrollIntoView({ block: 'nearest' }); } }));
  else if (view === 'inventar') swap(main, inventoryView(S));
  else swap(main, reportsView(S));
}

function show(id) {
  view = id;
  paint();
  $('tabs').querySelector('.on')?.focus({ preventScroll: true });
  if (id === 'kurz') course.show();
  window.scrollTo({ top: 0 });
}

/** Ze stromu a z úvodu mise rovnou na téma. */
function openCourse(topic) {
  course.openTopic(topic);
  show('kurz');
}

function showReport(report) {
  const box = $('report');
  const note = advice(S, report);
  swap(box,
    h('p', { class: 'comment acid' }, `// den ${S.day}, ${clockText(S.clock)}`),
    h('h2', { id: 'report-title', class: 'display' }, report.manual ? 'Dobré ráno. Bohužel.' : 'Dobré ráno'),
    reportBody(report, true),
    note ? h('p', { class: 'learned' }, note) : null,
    S.achievements.obsolete && !report.manual ? achievement() : null,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', 'data-focus': '', autofocus: true, onclick: () => box.close() }, 'Vstávám')));
  box.showModal();
}

// ---------------------------------------------------------------- začít znovu

$('sleep').addEventListener('click', sleep);
/** Začátek mise, kterou má hráč rozehranou. Na úvodní obrazovce další mise není co vracet a ta předchozí musí zůstat. */
function missionStart() {
  const back = S.stage === 'intro' ? null : game.restore(storage.get(CHECKPOINT) ?? '');
  return back?.mission === S.mission ? back : null;
}
$('restart').addEventListener('click', () => {
  $('again-mission').hidden = !missionStart();
  $('again').showModal();
});
function replace(state) {
  S = state;
  view = 'provoz';
  lastMap = '';
  toasts.replaceChildren();
  $('again').close();
  act(() => []);
  $('main').querySelector('[data-focus]')?.focus({ preventScroll: true });
}
$('again-mission').addEventListener('click', () => {
  const back = missionStart();
  if (back) replace(back);
});
$('again-all').addEventListener('click', () => {
  storage.drop(CHECKPOINT);
  replace(game.newGame(newSeed()));
});
$('again-no').addEventListener('click', () => $('again').close());

// Hra otevřená ve dvou oknech: druhé okno převezme postup, místo aby ho starým stavem přepsalo.
// Rozepsaný soubor v editoru zůstane, jen se přepojí na nový stav.
window.addEventListener('storage', (event) => {
  if (event.key === course.SAVE && event.newValue) course.adopt(event.newValue);
  const other = event.key === SAVE && game.restore(event.newValue ?? '');
  if (!other) return;
  const typing = terminal.focused();
  S = other;
  editor.adopt(S);
  paint();
  if (typing) terminal.focus();
});
window.addEventListener('beforeunload', (event) => { if (editor.unsaved() || course.editor.unsaved()) event.preventDefault(); });

document.body.append(editor.root, course.editor.root);
new ResizeObserver(() => { if (mapBox.isConnected) paintMap(); }).observe(mapBox);
paint();
terminal.focus();
