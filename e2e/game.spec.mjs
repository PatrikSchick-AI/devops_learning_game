import { readFile } from 'node:fs/promises';
import { finish, startOf, reach } from '../test/helpers.mjs';
import { inventory } from '../src/engine/world.js';
import { MISSIONS } from '../src/content/missions.js';
import { expect, game, openWith, perform, playMission, state, test, type } from './helpers.mjs';

const tab = (page, name) => page.getByRole('navigation', { name: 'Části hry' }).getByRole('button', { name }).click();

test('celá první část jde dohrát jen psaním do terminálu: pět misí, dvě noci, strom, inventář', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('tím míň děláš');
  await expect(page.getByRole('button', { name: 'Jdu spát' })).toBeDisabled();
  const input = page.locator('#term-input');
  const report = page.getByRole('dialog', { name: 'Dobré ráno' });
  for (const mission of MISSIONS) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(mission.id === 'm1' ? /tím míň děláš/ : mission.title);
    await expect(page.getByText('Misi spustíš příkazem start.')).toBeVisible();
    await type(page, 'start');
    await playMission(page);
    await expect(page.getByRole('region', { name: 'Mise' }).getByRole('heading', { name: mission.title })).toBeVisible();
    if (mission.id === 'm1') {
      // První noc bez automatizace. Hra ještě drží terminál a příkazy hry přesto berou.
      await type(page, 'spat');
      await expect(report).toContainText('Notebook usnul, SSH spojení spadlo');
      await expect(report.getByRole('row', { name: /Nutné ruční zásahy/ })).not.toContainText(/zásahy\s*0/);
      await expect(report).toContainText('mise 02');
      await page.keyboard.press('Enter');
      await expect(report).toBeHidden();
      await expect(input).toBeFocused();
    }
    if (mission.id !== 'boss') await type(page, 'dalsi');
  }

  // Poslední noc se všemi poruchami.
  await type(page, 'spat');
  await expect(report.getByRole('row', { name: 'Nutné ruční zásahy 0' })).toBeVisible();
  await expect(report.getByRole('row', { name: 'Dostupnost 100 %' })).toBeVisible();
  await expect(report).toContainText('Udělal jsem sám sebe zbytečným');
  await page.keyboard.press('Enter');
  await type(page, 'dalsi');
  await expect(page.getByRole('heading', { name: 'Už tě nepotřebují' })).toBeVisible();

  await tab(page, 'Strom');
  await expect(page.getByText('Odemčeno 14 z 26.')).toBeVisible();
  await expect(page.locator('.skill')).toHaveCount(26);
  await expect(page.getByRole('button', { name: /další kapitola$/ })).toHaveCount(12);
  await tab(page, 'Noční reporty');
  await expect(page.getByRole('img', { name: '3 ze 3 hvězd' })).toHaveCount(5);

  await tab(page, 'Inventář');
  const saved = inventory(await state(page));
  for (const name of ['krypta.service', 'krypta.conf', 'deploy.sh', 'inventory.ini', 'site.yml']) {
    const { host, path, content } = saved.find((item) => item.name === name);
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: `Stáhnout ${name} (${host}:${path})`, exact: true }).click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe(name);
    expect(await readFile(await file.path(), 'utf8')).toBe(content);
  }
});

test('tlačítka dělají totéž co příkazy a jdou ovládat klávesnicí', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#term-input')).toBeFocused();
  const begin = page.getByRole('button', { name: 'Začít' });
  for (let i = 0; i < 12 && !await begin.evaluate((node) => node === document.activeElement); i += 1) await page.keyboard.press('Shift+Tab');
  await expect(begin).toBeFocused();
  await page.keyboard.press('Enter');
  await playMission(page);
  await page.getByRole('button', { name: 'Nejdřív spát' }).press('Enter');
  const report = page.getByRole('dialog', { name: 'Dobré ráno' });
  await expect(report).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(report).toBeHidden();
  await page.locator('[data-key="next"]').press('Enter');
  await expect(page.getByRole('button', { name: 'Jdu na to' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#term-input')).toBeFocused();

  await openWith(page, reach(startOf('m3'), 'choose'));
  await page.getByRole('button', { name: /^4\. Koupit druhý server/ }).press('Enter');
  await expect(page.locator('.step.now h3')).toHaveText(MISSIONS[2].steps[2].title);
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

test('na úvodu další mise nejde omylem zahodit tu dohranou', async ({ page }) => {
  await page.goto('/');
  await type(page, 'start');
  await playMission(page);
  await type(page, 'dalsi');
  const again = page.getByRole('button', { name: 'Tuhle misi od začátku' });
  await page.getByRole('button', { name: 'Znovu' }).click();
  await expect(page.getByRole('button', { name: 'Smazat a začít od nuly' })).toBeVisible();
  await expect(again).toBeHidden();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Jdu na to' }).click();
  await page.getByRole('button', { name: 'Znovu' }).click();
  await again.click();
  const { mission, stage, stars } = await state(page);
  expect([mission, stage, stars.m1.done]).toEqual(['m2', 'intro', true]);
});

test('uložený postup, kterému hra nerozumí, nezmizí bez řeči', async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('production-save-zaloha') ?? localStorage.setItem('production-save', '{"v":99,"moje":"hra"}'));
  await page.goto('/');
  await expect(page.locator('.term-log')).toContainText('Uložený postup nejde načíst');
  await type(page, 'start');
  await type(page, 'pwd');
  expect(await page.evaluate(() => localStorage.getItem('production-save-zaloha'))).toBe('{"v":99,"moje":"hra"}');
  await page.reload();
  await expect(page.locator('.term-log')).toContainText('/home/dev');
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

test('inventář ukáže i krátké soubory, stejná jména zvlášť a vždy poslední podobu', async ({ page }) => {
  await openWith(page, startOf('m1'));
  await type(page, 'mkdir a b; echo ahoj > a/x; echo 123456789012 > b/x; echo oprava > b/x');
  await tab(page, 'Inventář');
  const items = page.locator('.inventory > li');
  await expect(items).toHaveCount(2);
  for (const [path, content] of [['a/x', 'ahoj'], ['b/x', 'oprava']]) {
    const item = items.filter({ hasText: `notebook:/home/dev/${path}` });
    await item.locator('summary').click();
    await expect(item.locator('pre')).toHaveText(`${content}\n`);
  }
});

test('inventář ukáže soubor, který Ansible rozeslal, jednou a řekne, kde všude je', async ({ page }) => {
  await openWith(page, startOf('boss'));
  await type(page, 'ansible vps-01,vps-02 -i inventory.ini -m copy -a "content=ahoj dest=plan.txt"');
  await tab(page, 'Inventář');
  const item = page.locator('.inventory > li').filter({ hasText: '/home/deploy/plan.txt' });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('stejný i na vps-02');
});

test('druhé okno nezahodí rozepsaný soubor a neuložený text hlídá i zavření stránky', async ({ page, context }) => {
  await openWith(page, startOf('m1'));
  const other = await context.newPage();
  await other.goto('/');
  await type(page, 'nano plan.txt');
  const editor = page.getByRole('dialog', { name: '/home/dev/plan.txt' });
  await page.keyboard.type('první věta');

  await type(other, 'pwd');
  await expect(page.locator('.term-log')).toContainText('/home/dev');
  await expect(editor.getByRole('textbox')).toHaveValue('první věta');
  await page.keyboard.press('Control+s');
  await expect(editor.getByRole('status')).toHaveText('Uloženo.');
  await expect.poll(async () => (await state(other)).hosts.notebook.fs['/home/dev/plan.txt']?.c).toBe('první věta\n');

  // Druhé okno přepíše ten samý soubor: nezměněný text se obnoví, rozepsaný zůstane s varováním.
  await type(other, 'echo druhá > plan.txt');
  await expect(editor.getByRole('textbox')).toHaveValue('druhá\n');
  await page.keyboard.type('X');
  await type(other, 'echo třetí > plan.txt');
  await expect(editor.getByRole('status')).toContainText('Soubor mezitím změnilo druhé okno');
  await expect(editor.getByRole('textbox')).toHaveValue(/X/);

  const asked = page.waitForEvent('dialog');
  const leaving = page.reload();
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.accept();
  await leaving;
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
      if (S.stage !== 'intro') continue;
      // Úvod mise: text i terminál mají rozumnou šířku, vedle sebe jen když se tam opravdu vejdou.
      await tab(page, 'Provoz');
      const text = await page.locator('.briefing').boundingBox();
      const terminal = await page.getByRole('region', { name: 'Terminál' }).boundingBox();
      expect(text.width).toBeGreaterThan(Math.min(600, width * 0.8));
      expect(terminal.width).toBeGreaterThan(Math.min(390, width * 0.8));
      expect(width > 1240 ? terminal.x : terminal.y).toBeGreaterThanOrEqual(width > 1240 ? text.x + text.width : text.y + text.height);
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
