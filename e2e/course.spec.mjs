// Kurz v prohlížeči: hráč čte jen to, co je na stránce, a píše na klávesnici.
import { createPlayer } from '../test/kurz-hrac.mjs';
import { COURSES } from '../src/engine/course.js';
import { SKILLS } from '../src/content/skills.js';
import { startOf } from '../test/helpers.mjs';
import { expect, openWith, state, test } from './helpers.mjs';

const SSH = COURSES.find(({ id }) => id === 'ssh');

const openCourse = (page) => page.getByRole('navigation', { name: 'Části hry' }).getByRole('button', { name: 'Kurz' }).click();
const openTopic = (page, { title }) => page.getByRole('button', { name: `Otevřít téma ${title}` }).click();
const panel = (page) => page.getByRole('region', { name: 'Kurz', exact: true });

/** Panel kurzu přečtený ze stránky. Co na ní není, hráč neví. */
const read = (page) => page.evaluate(() => {
  const box = document.querySelector('.course');
  const text = (root, query) => root?.querySelector(query)?.innerText.trim() ?? '';
  const all = (root, query) => [...(root?.querySelectorAll(query) ?? [])];
  const step = box.querySelector('.lesson-step');
  if (box.scrollWidth > box.clientWidth) throw new Error(`krok „${text(step, 'h3')}“ je širší než panel, text vpravo není vidět`);
  const finished = Boolean(step.querySelector('.summary'));
  const help = all(step, '.howto-steps li').map((item) => ({ code: text(item, 'code'), text: [text(item, 'p'), text(item, 'pre')].filter(Boolean).join('\n') }));
  const elsewhere = text(step, '.nudge');
  return {
    finished, advice: text(step, '.trouble'), lesson: { id: text(box, 'h2'), setup: box.querySelector('.setup')?.textContent ?? '' },
    step: finished ? null : {
      id: text(step, 'h3'), title: text(step, 'h3'), why: text(step, 'h3 + p'), command: text(step, '.command') || null,
      parts: all(step, '.parts dt').map((dt) => ({ code: dt.innerText, text: dt.nextElementSibling.innerText })), then: all(step, '.then li').map((li) => li.innerText),
      file: step.querySelector('.file') ? { path: text(step, '.file code'), text: step.querySelector('.file pre').textContent } : null,
      goals: all(step, '.goals li').map((li) => ({ text: li.innerText, met: li.classList.contains('on') })), help: help.length ? help : null,
      window: Number(/patří do okna (\d)/.exec(elsewhere)?.[1]) || null,
    },
  };
});

function screenOf(page) {
  const input = page.locator('#kurz-input');
  return {
    view: () => read(page), term: () => page.locator('.course-desk .term-log').innerText(),
    asking: () => page.evaluate(() => {
      const line = document.querySelector('.course-desk .term-line');
      const prompt = line.querySelector('label').textContent;
      return !prompt || line.querySelector('.who') ? null : { prompt, secret: line.classList.contains('hidden-text') };
    }),
    editing: async () => {
      const area = page.locator('dialog.editor[open] textarea');
      return await area.count() ? { content: await area.inputValue() } : null;
    },
    async type(text) {
      await expect(input).toBeFocused();
      await page.keyboard.insertText(text);
      await page.keyboard.press('Enter');
    },
    async save(text) {
      await page.keyboard.press('Control+a');
      await page.keyboard.insertText(text);
      await page.keyboard.press('Control+s');
      await expect(page.locator('dialog.editor[open]').getByRole('status')).toHaveText('Uloženo.');
      await page.keyboard.press('Escape');
    },
    window: (n) => page.getByRole('button', { name: new RegExp(`^okno ${n}:`) }).click(),
    async help() {
      await page.getByRole('button', { name: 'Ukaž mi postup' }).click();
      await input.focus();
    },
  };
}

for (const topic of COURSES) {
  test(`${topic.title}: všechny lekce jdou projít jen podle textu na stránce a rozehraná hra zůstane, jak byla`, async ({ page }) => {
    test.setTimeout(240_000);
    const { lessons } = topic;
    await openWith(page, startOf('m2'));
    const before = await page.evaluate(() => localStorage.getItem('production-save'));
    await openCourse(page);
    await expect(page.locator('.lessons > li')).toHaveCount(COURSES.length);
    await openTopic(page, topic);
    await expect(page.getByRole('heading', { level: 1 }).last()).toHaveText(topic.title);
    await expect(page.locator('.lessons > li')).toHaveCount(lessons.length);
    await page.getByRole('button', { name: 'Začít', exact: true }).click();
    const player = createPlayer(screenOf(page));
    for (const [index, lesson] of lessons.entries()) {
      await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(lesson.title);
      const seen = await player.lesson();
      expect(seen.map(({ title }) => title)).toEqual(lesson.steps.map(({ title }) => title));
      await expect(panel(page).getByRole('heading', { name: `Lekce ${index + 1} je hotová` })).toBeVisible();
      if (lessons[index + 1]) await panel(page).getByRole('button', { name: `Lekce ${index + 2}: ${lessons[index + 1].title}` }).click();
    }
    await panel(page).getByRole('button', { name: 'Přehled lekcí' }).last().click();
    await expect(page.getByRole('button', { name: 'Projít znovu' })).toHaveCount(lessons.length);
    await page.getByRole('button', { name: 'Výběr témat' }).click();
    await expect(page.locator('.lessons > li').filter({ hasText: topic.title })).toContainText(`Hotové lekce: ${lessons.length} z ${lessons.length}.`);
    expect(await page.evaluate(() => localStorage.getItem('production-save'))).toBe(before);
    await page.reload();
    await expect(page.locator('#term-input')).toBeFocused();
    expect((await state(page)).stars.m1.done).toBe(true);
  });
}

test('strom dovedností vede rovnou na dané téma a rozdělaná lekce jiného tématu se nezahodí omylem', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Nejdřív se naučit SSH' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'SSH do hloubky' })).toBeVisible();
  await page.getByRole('button', { name: 'Začít', exact: true }).click();
  await screenOf(page).type('cat poznamky.txt');
  for (const { title, skill } of COURSES) {
    await page.getByRole('navigation', { name: 'Části hry' }).getByRole('button', { name: 'Strom' }).click();
    await page.getByRole('button', { name: new RegExp(`^${SKILLS.find(({ id }) => id === skill).name}`) }).first().click();
    await page.getByRole('button', { name: 'Projít krok za krokem' }).click();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Výběr témat' }).click();
  await expect(page.locator('.lessons > .now')).toContainText('Rozdělaná je 1: První přihlášení');
  await openTopic(page, COURSES.at(-1));
  if (COURSES.length > 1) {
    await page.getByRole('button', { name: 'Začít', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Zahodí se rozdělaná lekce 1 z tématu SSH do hloubky. Opravdu?' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Výběr témat' }).click();
  await openTopic(page, SSH);
  await page.getByRole('button', { name: 'Pokračovat' }).click();
  await expect(panel(page).getByText('Krok 2 z 9')).toBeVisible();
});

test('heslo není vidět, chyba se vysvětlí sama a rozdělaná lekce přežije obnovení stránky', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Nejdřív se naučit SSH' }).click();
  await page.getByRole('button', { name: 'Začít', exact: true }).click();
  const screen = screenOf(page);
  for (const text of ['cat poznamky.txt', 'ssh deploy@203.0.113.11', 'yes']) await screen.type(text);
  await page.keyboard.insertText('spatne-heslo');
  await expect(page.locator('#kurz-input')).toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('status')).toContainText('Heslo účtu nesedělo');
  await expect(panel(page).getByRole('status')).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('spatne-heslo');
  await page.reload();
  await openCourse(page);
  await expect(panel(page).getByRole('heading', { level: 3, name: 'Přihlas se heslem' })).toBeVisible();
  await screen.type('vlak-mlha-42');
  await expect(page.getByRole('region', { name: 'Terminál kurzu' })).toContainText('terminál: vps-01');

  // Rozdělanou lekci nezahodí jedno neopatrné kliknutí.
  await panel(page).getByRole('button', { name: 'Od začátku' }).click();
  await expect(panel(page).getByText('Krok 5 z 9')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Rozdělaná lekce se zahodí. Opravdu?' }).click();
  await expect(panel(page).getByText('Krok 1 z 9')).toBeVisible();

  // Rozepsané heslo se nesmí odkrýt, když dotaz zmizí jinak než odpovědí.
  for (const text of ['cat poznamky.txt', 'ssh deploy@203.0.113.11', 'yes']) await screen.type(text);
  await page.keyboard.insertText('rozepsane-heslo');
  await panel(page).getByRole('button', { name: 'Od začátku' }).click();
  await expect(page.locator('#kurz-input')).toHaveValue('rozepsane-heslo');
  await panel(page).getByRole('button', { name: 'Rozdělaná lekce se zahodí. Opravdu?' }).click();
  await expect(page.locator('#kurz-input')).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('#kurz-input')).toHaveValue('');
});

test('dokumentace je v kroku i v přehledu a otevírá se mimo hru', async ({ page }) => {
  await page.goto('/');
  await openCourse(page);
  await openTopic(page, SSH);
  const docs = page.locator('.all-docs a');
  await expect(docs).toHaveCount(SSH.sources.length);
  await page.getByRole('button', { name: 'Začít', exact: true }).click();
  for (const link of [panel(page).getByRole('link').first()]) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAttribute('href', SSH.lessons[0].steps[0].link[1]);
  }
});

for (const [width, height] of [[390, 800], [1024, 768], [1440, 900], [2560, 1440], [5120, 1440]]) {
  test(`kurz se vejde na obrazovku ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openCourse(page);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(await fits(), 'výběr témat').toBe(true);
    await openTopic(page, COURSES.at(-1));
    expect(await fits(), 'přehled lekcí').toBe(true);
    await page.getByRole('button', { name: 'Výběr témat' }).click();
    await openTopic(page, SSH);
    await page.getByRole('button', { name: 'Začít', exact: true }).click();
    await screenOf(page).type('cat poznamky.txt');
    expect(await fits()).toBe(true);
    const [terminal, course] = await Promise.all([page.getByRole('region', { name: 'Terminál kurzu' }).boundingBox(), panel(page).boundingBox()]);
    if (width > 1040) expect(terminal.x + terminal.width).toBeLessThanOrEqual(course.x);
    else expect(course.x).toBeGreaterThanOrEqual(0);
  });
}
