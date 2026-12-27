import * as game from '../src/engine/game.js';
import { MISSIONS } from '../src/content/missions.js';

/** Provede jednu akci z řešení tak, jak by ji udělal hráč. */
export function act(S, action) {
  if (action.keys) return game.interrupt(S);
  if (action.say) return game.answer(S, action.say);
  if (action.edit) {
    game.run(S, action.cmd);
    if (S.mode?.type !== 'editor') throw new Error(`${action.cmd} neotevřel editor: ${tail(S)}`);
    const error = game.saveFile(S, action.text);
    if (error) throw new Error(error);
    return game.closeEditor(S);
  }
  return game.run(S, action.cmd);
}

/** Id rozdělaného kroku, mimo rozehranou misi její fáze. */
export const step = (S) => game.currentStep(S)?.id ?? S.stage;

export const tail = (S, count = 6) => S.term.slice(-count).map((row) => row.s).join('');

/** Projde krok řešením z pátého stupně nápovědy. */
export function solve(S) {
  const step = game.currentStep(S);
  for (const action of step.solution(S)) {
    if (game.currentStep(S) !== step) break;
    act(S, action);
  }
  return step;
}

/** Dohraje misi do konce. */
export function finish(S, id) {
  while (S.mission !== id) {
    if (S.stage === 'done') game.nextMission(S);
    else playMission(S);
  }
  if (S.stage !== 'done') playMission(S);
}

function playMission(S) {
  if (S.stage === 'intro') game.startMission(S);
  for (let i = 0; i < 20 && game.currentStep(S); i += 1) solve(S);
  if (S.stage !== 'done') throw new Error(`mise ${S.mission} neskončila, stojí na kroku ${game.currentStep(S)?.id}`);
}

/** Začátek mise `id`, předchozí mise jsou dohrané. */
export function startOf(id, seed = 1) {
  const S = game.newGame(seed);
  const index = MISSIONS.findIndex((mission) => mission.id === id);
  if (index) {
    finish(S, MISSIONS[index - 1].id);
    game.nextMission(S);
  }
  game.startMission(S);
  return S;
}

/** Spustí příkaz a vrátí jen jeho výstup. */
export function output(S, command) {
  S.term = [];
  game.run(S, command);
  return S.term.filter((row) => row.k !== 'cmd').map((row) => row.s).join('');
}

/** Pošle řádky za sebou a vrátí všechno, co vypsaly. */
export const run = (S, ...lines) => lines.map((line) => output(S, line)).join('');

/** Dojde na krok `stepId` v aktuální misi. */
export function reach(S, stepId) {
  for (let i = 0; i < 20 && game.currentStep(S)?.id !== stepId; i += 1) solve(S);
  return S;
}

/** Krok mise s terminálem zpátky na notebooku. */
export function at(mission, id) {
  const S = id ? reach(startOf(mission), id) : startOf(mission);
  while (S.shell.length > 1) {
    if (S.mode) game.interrupt(S);
    output(S, 'exit');
  }
  return S;
}
