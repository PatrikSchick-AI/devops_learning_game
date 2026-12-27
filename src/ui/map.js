// Mapa infrastruktury: hráči, load balancer a servery, mezi nimi pakety podle skutečného provozu.
import { calm, number, s } from './dom.js';
import { appOf, diskFull, diskPercent, gameHosts, listensOutside, traffic } from '../engine/world.js';

const CELL = { w: 106, h: 82, gap: 10 };

/**
 * Rozmístění podle místa, které mapa opravdu má. Text se nikdy nezmenšuje, místo toho se prvky přeskládají:
 * široká (vedle sebe), střední (hráči nad load balancerem) a úzká (všechno pod sebou, servery ve dvou sloupcích).
 */
export const shapeFor = (width) => (width >= 880 ? 'wide' : width >= 740 ? 'medium' : 'narrow');

function layout(count, balanced, shape) {
  if (shape === 'narrow') {
    const width = 320;
    const box = { x: 82, w: 156, h: 82 };
    const top = balanced ? 236 : 118;
    const spots = Array.from({ length: count }, (_, i) => (count === 1
      ? { x: box.x, y: top, w: box.w }
      : { x: i % 2 ? 174 : 0, y: top + Math.floor(i / 2) * (CELL.h + 12), w: 146 }));
    return { width, height: top + Math.ceil(count / 2) * (CELL.h + 12) - 12, players: { ...box, y: 0 }, lb: { ...box, y: 118 }, spots, shape };
  }
  const medium = shape === 'medium';
  const alone = count === 1;
  const left = medium ? 176 : 346;
  const spots = Array.from({ length: count }, (_, i) => (alone
    ? { x: medium ? 400 : 480, y: 5, w: 170 }
    : { x: left + Math.floor(i / 2) * (CELL.w + CELL.gap), y: i % 2 ? 136 : 0, w: CELL.w }));
  return {
    width: medium ? 750 : 916, height: alone ? 92 : 218, spots, shape,
    players: { x: 0, y: alone || medium ? 0 : 64, w: 144, h: 92 },
    lb: medium ? { x: 0, y: 136, w: 144, h: 82 } : { x: 184, y: 69, w: 126, h: 82 },
  };
}

const middle = (box) => ({ x: box.x + box.w / 2, y: box.y + (box.h ?? CELL.h) / 2 });

function route(from, to, place) {
  const a = middle(from);
  const b = middle(to);
  const below = from.y + (from.h ?? CELL.h);
  if (Math.abs(a.x - b.x) < 2) return `M${a.x} ${below}V${to.y}`;
  if (to === place.lb) return `M${from.x + from.w} ${a.y}H${to.x}`;
  // Úzká mapa: kmen vede středem mezi sloupci a odbočuje do serverů ze strany.
  if (place.shape === 'narrow') return `M${a.x} ${below}V${b.y}H${b.x < a.x ? to.x + to.w : to.x}`;
  const start = from.x + from.w;
  // Ve střední mapě stojí load balancer ve stejné řadě jako servery, dráty proto vedou středem, ne skrz ně.
  if (Math.abs(a.y - b.y) < 2 && place.spots.length === 1) return `M${start} ${a.y}H${to.x}`;
  const trunk = 109;
  return `M${start} ${a.y}${a.y === trunk ? '' : `H${start + 16}V${trunk}`}H${b.x}V${b.y < trunk ? to.y + CELL.h : to.y}`;
}

/** Hráči jdou podle DNS rovnou na server a load balancer obcházejí. */
function detour(from, to, place) {
  const y = to.y + CELL.h / 2;
  if (place.shape === 'narrow') return to.x < from.x ? `M${from.x} ${from.y + 41}H${to.x + to.w / 2}V${to.y}` : `M${from.x + from.w} ${from.y + 41}H${to.x + to.w / 2}V${to.y}`;
  if (y > from.y && y < from.y + from.h) return `M${from.x + from.w} ${y}H${to.x}`;
  return `M${from.x + from.w / 2} ${y < from.y ? from.y : from.y + from.h}V${y}H${to.x}`;
}

const text = (x, y, value, cls = '') => s('text', { x, y, class: cls }, value);
const bar = (x, y, w, share, cls) => [
  s('rect', { x, y, width: w, height: 6, class: 'bar' }),
  s('rect', { x, y, width: Math.max(0, Math.min(1, share)) * w, height: 6, class: `bar-fill ${cls}` }),
];

export function serverState(host, t) {
  const app = appOf(host);
  if (!host.up) return { cls: 'down', text: 'server nejede' };
  if (!app) return { cls: 'down', text: 'hra neběží' };
  if (!listensOutside(host)) return { cls: 'down', text: 'zvenku mlčí' };
  if (diskFull(host)) return { cls: 'bad', text: 'plný disk' };
  if ((t.load[host.name] ?? 0) > 1) return { cls: 'bad', text: 'přetížený' };
  return { cls: 'ok', text: `běží ${app.ver}` };
}

export function drawMap(S, { shape, onServer }) {
  const t = traffic(S);
  const hosts = gameHosts(S);
  const lb = S.hosts['lb-01'];
  const place = layout(hosts.length, Boolean(lb), shape);
  const lines = [];
  const packets = [];
  const boxes = [];
  const connect = (path, live, weight) => {
    lines.push(s('path', { d: path, class: `wire ${live ? 'live' : ''}` }));
    if (!live || calm()) return;
    const count = Math.max(1, Math.min(5, Math.round(weight * 5)));
    const time = 1.4 + (1 - Math.min(1, weight)) * 2.2;
    for (let i = 0; i < count; i += 1) {
      packets.push(s('rect', { x: -4, y: -4, width: 8, height: 8, class: `packet ${weight > 1 ? 'hot' : ''}` },
        s('animateMotion', { path, dur: `${time}s`, begin: `${(-i * time) / count}s`, repeatCount: 'indefinite' })));
    }
  };

  const waiting = t.queue + t.failing;
  const { players } = place;
  boxes.push(s('g', { class: `node ${waiting ? 'bad' : 'ok'}` },
    s('rect', { x: players.x, y: players.y, width: players.w, height: players.h, class: 'box' }),
    text(players.x + 12, players.y + 24, 'HRÁČI', 'label'),
    text(players.x + 12, players.y + 54, number(t.players), 'big'),
    text(players.x + 12, players.y + 74, waiting ? `${number(waiting)} se nedostane` : S.demand ? 'všichni hrají' : 'zatím nikdo', waiting ? 'warn' : 'small')));

  const box = (host, spot, state, rows) => {
    const label = `${host.name}, ${state.text}. Připravit přihlášení přes SSH.`;
    const open = () => onServer(host.name);
    boxes.push(s('g', {
      class: `node server ${state.cls}`, role: 'button', tabindex: 0, 'aria-label': label, 'data-key': `map-${host.name}`,
      onclick: open, onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } },
    },
    s('title', {}, `${host.name} · veřejná ${host.ip} · vnitřní ${host.priv}`),
    s('rect', { x: spot.x, y: spot.y, width: spot.w, height: CELL.h, class: 'box' }),
    text(spot.x + 10, spot.y + 20, host.name, 'name'), rows));
  };
  if (lb) {
    const state = lb.nginx.active ? { cls: 'ok', text: 'rozděluje' } : { cls: 'down', text: 'nginx neběží' };
    const used = t.entry === 'lb-01';
    box(lb, place.lb, state, [
      text(place.lb.x + 10, place.lb.y + 40, 'load balancer', 'small'),
      text(place.lb.x + 10, place.lb.y + 60, used ? state.text : 'zatím bez hráčů', used && state.cls === 'ok' ? 'small' : 'warn'),
    ]);
    connect(route(players, place.lb, place), used && t.reachable, Math.min(1, t.players / 4000 + 0.3));
  }
  hosts.forEach((host, index) => {
    const spot = place.spots[index];
    const state = serverState(host, t);
    const load = t.load[host.name] ?? 0;
    const x = spot.x + 10;
    const width = spot.w - 20;
    const disk = diskPercent(host);
    box(host, spot, state, [
      text(x, spot.y + 38, state.text, state.cls === 'ok' ? 'small' : 'warn'),
      text(x, spot.y + 57, 'CPU', 'tiny'), ...bar(x + 32, spot.y + 50, width - 32, load, load > 0.95 ? 'hot' : ''),
      text(x, spot.y + 73, 'disk', 'tiny'), ...bar(x + 32, spot.y + 66, width - 32, disk / 100, disk > 85 ? 'hot' : ''),
    ]);
    const direct = t.entry === host.name;
    const viaLb = Boolean(lb) && t.entry === 'lb-01' && t.backends.includes(host.name);
    const live = load > 0 && (direct || viaLb);
    connect(route(lb ? place.lb : players, spot, place), live && !(lb && direct), load);
    if (lb && direct) connect(detour(players, spot, place), live, load);
  });
  return s('svg', { viewBox: `-2 -2 ${place.width + 4} ${place.height + 4}`, class: `map ${shape}`, role: 'group', 'aria-label': 'Mapa infrastruktury' }, lines, packets, boxes);
}

/** Mapa se překreslí, jen když se na ní něco změní. Jinak by pakety po každém příkazu poskočily. */
export function mapKey(S, shape) {
  const t = traffic(S);
  return JSON.stringify([shape, calm(), t, Object.values(S.hosts).map((h) => [h.name, h.up, h.nginx?.active, diskPercent(h), serverState(h, t).text])]);
}
