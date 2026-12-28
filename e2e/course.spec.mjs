// Kurz v prohlížeči: hráč čte jen to, co je na stránce, a píše na klávesnici.
import { createPlayer } from '../test/kurz-hrac.mjs';
import { COURSES } from '../src/content/courses.js';
import { startOf } from '../test/helpers.mjs';
import { expect, openWith, state, test } from './helpers.mjs';

const LESSONS = COURSES[0].lessons;
const openCourse = (page) => page.getByRole('navigation', { name: 'Části hry' }).getByRole('button', { name: 'Kurz' }).click();
const panel = (page) => page.getByRole('region', { name: 'Kurz', exact: true });

/** Panel kurzu přečtený ze stránky. Co na ní není, hráč neví. */
const read = (page) => page.evaluate(() => {
  const box = document.querySelector('.course');
  const text = (root, query) => root?.querySelector(query)?.innerText.trim() ?? '';
  const all = (root, query) => [...(root?.querySelectorAll(query) ?? [])];
  const step = box.querySelector('.lesson-step');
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

test('všech devět lekcí jde projít jen podle textu na stránce a rozehraná hra zůstane, jak byla', async ({ page }) => {
  test.setTimeout(240_000);
  await openWith(page, startOf('m2'));
  const before = await page.evaluate(() => localStorage.getItem('production-save'));
  await openCourse(page);
  await expect(page.locator('.lessons > li')).toHaveCount(9);
  await page.getByRole('button', { name: 'Začít', exact: true }).click();
  const player = createPlayer(screenOf(page));
  for (const [index, lesson] of LESSONS.entries()) {
    await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(lesson.title);
    const seen = await player.lesson();
    expect(seen.map(({ title }) => title)).toEqual(lesson.steps.map(({ title }) => title));
    await expect(panel(page).getByRole('heading', { name: `Lekce ${index + 1} je hotová` })).toBeVisible();
    if (index < 8) await panel(page).getByRole('button', { name: `Lekce ${index + 2}: ${LESSONS[index + 1].title}` }).click();
  }
  await panel(page).getByRole('button', { name: 'Přehled lekcí' }).last().click();
  await expect(page.getByRole('button', { name: 'Projít znovu' })).toHaveCount(9);
  expect(await page.evaluate(() => localStorage.getItem('production-save'))).toBe(before);
  await page.reload();
  await expect(page.locator('#term-input')).toBeFocused();
  expect((await state(page)).stars.m1.done).toBe(true);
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
  const docs = page.locator('.all-docs a');
  await expect(docs).toHaveCount(COURSES[0].sources.length);
  await page.getByRole('button', { name: 'Začít', exact: true }).click();
  for (const link of [panel(page).getByRole('link').first()]) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAttribute('href', LESSONS[0].steps[0].link[1]);
  }
});

for (const [width, height] of [[390, 800], [1024, 768], [1440, 900], [2560, 1440], [5120, 1440]]) {
  test(`kurz se vejde na obrazovku ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openCourse(page);
    await page.getByRole('button', { name: 'Začít', exact: true }).click();
    await screenOf(page).type('cat poznamky.txt');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const [terminal, course] = await Promise.all([page.getByRole('region', { name: 'Terminál kurzu' }).boundingBox(), panel(page).boundingBox()]);
    if (width > 1040) expect(terminal.x + terminal.width).toBeLessThanOrEqual(course.x);
    else expect(course.x).toBeGreaterThanOrEqual(0);
  });
}
