import { test as base, expect } from '@playwright/test';
import * as game from '../src/engine/game.js';

export { expect, game };

/** Každý test hlídá, že stránka mluví jen s místním serverem a nic nehlásí do konzole. */
export const test = base.extend({
  page: async ({ page, context, baseURL }, use) => {
    const foreign = [];
    const errors = [];
    const home = new URL(baseURL).origin;
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (new URL(url).origin === home) return route.continue();
      foreign.push(url);
      return route.abort();
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
    await use(page);
    expect(foreign, 'požadavky mimo místní server').toEqual([]);
    expect(errors, 'chyby v konzoli').toEqual([]);
  },
});

/** Stav hry tak, jak ho má uložený prohlížeč. */
export const state = async (page) => game.restore(await page.evaluate(() => localStorage.getItem('production-save')));

/** Otevře hru s předem připraveným postupem. */
export async function openWith(page, S) {
  await page.goto('/');
  await page.evaluate((save) => localStorage.setItem('production-save', save), game.serialize(S));
  await page.reload();
}

export async function type(page, text) {
  await expect(page.locator('#term-input')).toBeFocused();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

/** Provede akci z řešení jen klávesnicí. */
export async function perform(page, action) {
  if (action.keys) return page.keyboard.press('Control+c');
  if (action.pick) {
    const choice = page.locator(`[data-key="pick-${action.pick}"]`);
    await choice.focus();
    await page.keyboard.press('Enter');
    return page.locator('#term-input').focus();
  }
  await type(page, action.cmd ?? action.say);
  if (!action.edit) return undefined;
  const editor = page.getByRole('dialog', { name: action.edit });
  await expect(editor.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(action.text);
  await page.keyboard.press('Control+s');
  await expect(editor.getByRole('status')).toHaveText('Uloženo.');
  await page.keyboard.press('Escape');
  return expect(editor).toBeHidden();
}

/** Projde aktuální krok řešením z pátého stupně nápovědy. */
export async function solveStep(page) {
  const S = await state(page);
  const step = game.currentStep(S);
  const key = `${S.mission}.${step.id}`;
  for (const action of step.solution(S)) {
    await perform(page, action);
    if ((await state(page)).steps[key]) return key;
  }
  throw new Error(`krok ${key} po celém řešení není splněný`);
}

export async function playMission(page) {
  for (let i = 0; i < 20 && game.currentStep(await state(page)); i += 1) await solveStep(page);
  expect((await state(page)).stage).toBe('done');
}
