import { readFile } from 'node:fs/promises';
import { finish, startOf, reach } from '../test/helpers.mjs';
import { MISSIONS } from '../src/content/missions.js';
import { expect, game, openWith, perform, playMission, state, test, type } from './helpers.mjs';

const tab = (page, name) => page.getByRole('navigation', { name: 'Části hry' }).getByRole('button', { name }).click();

test('celá první část jde dohrát klávesnicí: pět misí, dvě noci, strom, inventář', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('tím míň děláš');
  await expect(page.getByRole('button', { name: 'Jdu spát' })).toBeDisabled();
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    if (await page.getByRole('button', { name: 'Začít' }).evaluate((node) => node === document.activeElement)) break;
  }
  await page.keyboard.press('Enter');
  await playMission(page);

  // První noc bez automatizace.
  await page.getByRole('button', { name: 'Nejdřív spát' }).press('Enter');
  const report = page.getByRole('dialog', { name: 'Dobré ráno' });
  await expect(report).toContainText('Notebook usnul, SSH spojení spadlo');
  await expect(report.getByRole('row', { name: /Nutné ruční zásahy/ })).not.toContainText(/zásahy\s*0/);
  await expect(report).toContainText('mise 02');
  await page.keyboard.press('Enter');
  await expect(report).toBeHidden();

  for (const mission of MISSIONS.slice(1)) {
    await page.locator('[data-key="next"]').press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(mission.title);
    await expect(page.getByRole('button', { name: 'Jdu na to' })).toBeFocused();
    await page.keyboard.press('Enter');
    await playMission(page);
    await expect(page.getByRole('region', { name: 'Mise' }).getByRole('heading', { name: mission.title })).toBeVisible();
  }

  // Poslední noc se všemi poruchami.
  await page.getByRole('button', { name: 'Nejdřív spát' }).press('Enter');
  await expect(report.getByRole('row', { name: 'Nutné ruční zásahy 0' })).toBeVisible();
  await expect(report.getByRole('row', { name: 'Dostupnost 100 %' })).toBeVisible();
  await expect(report).toContainText('Udělal jsem sám sebe zbytečným');
  await page.keyboard.press('Enter');

  await tab(page, 'Strom');
  await expect(page.getByText('Odemčeno 14 z 26.')).toBeVisible();
  await expect(page.locator('.skill')).toHaveCount(26);
  await expect(page.getByRole('button', { name: /další kapitola$/ })).toHaveCount(12);
  await tab(page, 'Noční reporty');
  await expect(page.getByRole('img', { name: '3 ze 3 hvězd' })).toHaveCount(5);

  await tab(page, 'Inventář');
  const saved = (await state(page)).inventory;
  for (const name of ['krypta.service', 'krypta.conf', 'deploy.sh', 'inventory.ini', 'site.yml']) {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: `Stáhnout ${name}`, exact: true }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe(name);
    expect(await readFile(await file.path(), 'utf8')).toBe(saved[name].content);
  }
});

test('postup přežije obnovení stránky, misi i celou hru jde začít znovu', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Začít' }).click();
  await type(page, 'ssh vps-01');
  await type(page, 'yes');
  await expect(page.getByRole('region', { name: 'Terminál' })).toContainText('terminál: vps-01');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Terminál' })).toContainText('terminál: vps-01');
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[0].steps[1].title);
  await type(page, 'pwd');
  await expect(page.getByRole('log', { name: 'Výstup terminálu' })).toContainText('/home/deploy');

  await page.getByRole('button', { name: 'Znovu' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[0].steps[1].title);
  await page.getByRole('button', { name: 'Znovu' }).click();
  await page.getByRole('button', { name: 'Tuhle misi od začátku' }).click();
  await expect(page.getByRole('button', { name: 'Začít' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[0].steps[0].title);
  await expect(page.getByRole('region', { name: 'Terminál' })).toContainText('terminál: notebook');

  await openWith(page, startOf('m4'));
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[3].steps[0].title);
  await page.getByRole('button', { name: 'Znovu' }).click();
  await page.getByRole('button', { name: 'Smazat a začít od nuly' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('tím míň děláš');
  await page.reload();
  expect(Object.keys((await state(page)).skills)).toEqual([]);
});

test('druhé okno převezme postup a nepřepíše ho starým stavem', async ({ page, context }) => {
  await openWith(page, startOf('m1'));
  const other = await context.newPage();
  await other.goto('/');
  await type(other, 'ssh vps-01');
  await type(other, 'yes');
  await expect(page.getByRole('region', { name: 'Terminál' })).toContainText('terminál: vps-01');
  await page.locator('#term-input').focus();
  await type(page, 'mkdir apps');
  await expect(other.getByRole('log', { name: 'Výstup terminálu' })).toContainText('mkdir apps');
  await other.reload();
  await type(other, 'ls');
  await expect(other.getByRole('log', { name: 'Výstup terminálu' })).toContainText('apps/');
});

test('nápověda má pět stupňů, řešení se do terminálu vloží, ale nespustí', async ({ page }) => {
  await openWith(page, startOf('m1'));
  const steps = page.locator('.step.now .hint-list > li');
  await page.getByRole('button', { name: 'Poraď mi, Bohouši' }).click();
  await expect(steps).toHaveCount(1);
  for (let level = 2; level <= 5; level += 1) {
    await page.getByRole('button', { name: /^Další nápověda/ }).press('Enter');
    await expect(steps).toHaveCount(level);
  }
  await expect(page.getByRole('button', { name: /^Další nápověda/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Vložit do terminálu: ssh vps-01' }).click();
  await expect(page.locator('#term-input')).toHaveValue('ssh vps-01');
  expect((await state(page)).shell).toHaveLength(1);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel(/fingerprint/)).toBeFocused();
});

test('terminál: historie, doplňování, Ctrl+C, Ctrl+L a příkaz, který nic neudělal', async ({ page }) => {
  await openWith(page, startOf('m1'));
  const input = page.locator('#term-input');
  const log = page.getByRole('log', { name: 'Výstup terminálu' });
  await type(page, 'echo ssh vps-01');
  await type(page, 'blbost');
  await expect(log).toContainText('blbost: command not found');
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[0].steps[0].title);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(input).toHaveValue('echo ssh vps-01');
  await page.keyboard.press('Control+c');
  await expect(input).toHaveValue('');
  await page.keyboard.type('cat pozn');
  await page.keyboard.press('Tab');
  await expect(input).toHaveValue('cat poznamky.txt ');
  await page.keyboard.press('Control+l');
  await expect(log).toHaveText('');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Tab');
  await expect(input, 'prázdným řádkem se dá projít dál').not.toBeFocused();
});

test('editor: neuložená změna se ptá, špatný výsledek hra vysvětlí', async ({ page }) => {
  await openWith(page, reach(startOf('m2'), 'service'));
  const path = '/etc/systemd/system/krypta.service';
  await type(page, `sudo nano ${path}`);
  const editor = page.getByRole('dialog', { name: path });
  await page.keyboard.type('[Service]');
  await page.keyboard.press('Escape');
  await expect(editor.getByText('Máš neuložené změny.')).toBeVisible();
  await editor.getByRole('button', { name: 'Zahodit' }).click();
  await expect(editor).toBeHidden();
  await type(page, `cat ${path}`);
  await expect(page.getByRole('log', { name: 'Výstup terminálu' })).toContainText('No such file or directory');
  await perform(page, { cmd: `sudo nano ${path}`, edit: path, text: '[Service]\nExecStart=/nic\n' });
  await type(page, 'sudo systemctl daemon-reload && sudo systemctl start krypta');
  await expect(page.locator('.nudge')).toBeVisible();
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[1].steps[2].title);
});

const views = [
  ['začátek', () => game.newGame(1)], ['mise 01', () => startOf('m1')], ['volba v misi 03', () => reach(startOf('m3'), 'choose')],
  ['boss', () => startOf('boss')], ['konec', () => { const S = startOf('boss'); finish(S, 'boss'); game.goToSleep(S); game.nextMission(S); return S; }],
];
for (const width of [390, 768, 1024, 1440]) {
  test(`šířka ${width} px: nic nepřetéká a žádný text není pod 12 px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const [name, make] of views) {
      const S = make();
      const step = game.currentStep(S);
      if (step) for (let i = 0; i < 5; i += 1) game.takeHint(S, step.id);
      await openWith(page, S);
      for (const place of ['Provoz', 'Strom', 'Inventář', 'Noční reporty']) {
        await tab(page, place);
        const found = await page.evaluate(() => {
          const small = [];
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            const box = node.parentElement;
            if (!node.data.trim() || !box.checkVisibility() || box.closest('.sr-only, .skip, [aria-hidden="true"]')) continue;
            const scale = box instanceof SVGElement ? box.getScreenCTM().a : 1;
            const size = parseFloat(getComputedStyle(box).fontSize) * scale;
            if (size < 11.9) small.push(`${node.data.trim().slice(0, 30)}: ${size.toFixed(1)}`);
          }
          // Prvek mimo okno je chyba, i když ho rám ořízne. Vlastní vodorovný posuv prvku nevadí.
          const scrolls = (node) => node && (/auto|scroll/.test(getComputedStyle(node).overflowX) || scrolls(node.parentElement));
          const out = [...document.querySelectorAll('.terminal-window *')]
            .filter((node) => node.checkVisibility() && !node.closest('.sr-only, .tree-lines') && node.getBoundingClientRect().right > window.innerWidth + 1 && !scrolls(node.parentElement))
            .map((node) => node.className?.baseVal ?? node.className);
          return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, out, small: [...new Set(small)] };
        });
        expect(found, `${name}, ${place}`).toEqual({ over: 0, out: [], small: [] });
      }
    }
  });
}

test('bez úložiště hra běží dál a řekne, že se postup neuloží', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('plno', 'QuotaExceededError'); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Začít' }).click();
  await expect(page.getByRole('alert')).toContainText('nedovolil uložit postup');
  await type(page, 'pwd');
  await expect(page.getByRole('log', { name: 'Výstup terminálu' })).toContainText('/home/dev');
});
