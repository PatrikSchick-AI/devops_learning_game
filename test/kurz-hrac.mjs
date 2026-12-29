// Hráč kurzu, který nezná řešení: čte jen to, co má na obrazovce, a podle toho píše do terminálu.
// Stejný hráč projde pravidla, most ke 3D hře i web, liší se jen `screen`:
//   view()    panel kurzu          term()    text terminálu      asking()  { prompt, secret } nebo null
//   editing() { path, content }    type(t)   napíše řádek        save(t)   uloží a zavře editor
//   window(n) přepne okno          help()    ukáže postup        next()    otevře další lekci
import assert from 'node:assert/strict';

const PASS = /\b[a-z]{3,}-[a-z]{4,}\b(?!-\d)/g; // heslo ke klíči: modra-ponozka
const PASSWORD = /\b[a-z]{3,}-[a-z]{4,}-\d+\b/g; // heslo účtu: vlak-mlha-42
const INVENTED = 'moje-tajemstvi';

/** Co je v panelu napsané, od nejbližšího textu po nejvzdálenější. */
const texts = ({ step, lesson }, near = []) => [...near, ...step.then, step.command ?? '', ...step.parts.map(({ text }) => text), step.why, ...(step.help ?? []).map(({ text }) => text), lesson.setup];

export function createPlayer(screen) {
  const chosen = {}; // hesla ke klíčům, která si hráč sám vymyslel
  let seen = [];

  async function reply({ prompt, secret }, near) {
    const view = await screen.view();
    const visible = texts(view, near);
    if (!secret) {
      if (/continue connecting/.test(prompt)) {
        const term = await screen.term();
        const print = /key fingerprint is: (SHA256:\S+)/g;
        const shown = [...term.matchAll(print)].at(-1)[1];
        const known = term.replace(print, '').includes(shown) || visible.some((text) => text.includes(shown));
        assert.ok(known, `otisk ${shown} si hráč nemá s čím porovnat`);
        return 'yes';
      }
      if (/\(y\|n\)\? $/.test(prompt)) {
        assert.ok(visible.some((text) => /odpověz `?y`?(?!\w)/.test(text)), 'co má hráč odpovědět, mu nikdo neřekl');
        return 'y';
      }
      return ''; // na cestu ke klíči stačí Enter
    }
    if (/password: $/.test(prompt)) {
      const address = /@(\S+)'s/.exec(prompt)[1];
      const notes = new RegExp(`${address.replaceAll('.', '\\.')}[^]*?heslo:?\\s+(\\S+)`).exec(await screen.term())?.[1];
      return visible.map((text) => text.match(PASSWORD)?.[0]).find(Boolean) ?? notes;
    }
    const file = /(id_\w+|stary_klic)/.exec(prompt)?.[1] ?? 'novy';
    if (/same passphrase/.test(prompt)) return chosen.last;
    if (/empty for no passphrase/.test(prompt)) {
      chosen.last = visible.slice(0, near.length + view.step.then.length).map((text) => text.match(PASS)?.[0]).find(Boolean) ?? INVENTED;
      chosen[file] = chosen.last;
      return chosen.last;
    }
    if (chosen[file]) return chosen[file];
    const beside = visible.map((text) => new RegExp(`${file}\\b[^.]*?heslo[^.]*?\\b([a-z]{3,}-[a-z]{4,})\\b(?!-\\d)`).exec(text)?.[1]).find(Boolean);
    return visible.slice(0, near.length + view.step.then.length).map((text) => text.match(PASS)?.[0]).find(Boolean) ?? beside ?? visible.map((text) => text.match(PASS)?.[0]).find(Boolean);
  }

  /** Úprava souboru podle toho, co o ní píše krok nebo postup. */
  function edited(content, { file, near }) {
    if (file) return file.text;
    const words = near.join(' ');
    if (/[Ss]maž řádek/.test(words)) {
      const wanted = /[Ss]maž řádek `?([\w-]+@[\w-]+)/.exec(words)?.[1];
      assert.ok(wanted && content.includes(wanted), `text neříká, který řádek smazat: ${words}`);
      return content.split('\n').filter((line) => !line.includes(wanted)).join('\n');
    }
    const block = words.slice(words.indexOf('\n') + 1);
    return /Na konec přidej/.test(words) ? `${content}\n${block}` : block;
  }

  /** Napíše jeden příkaz a zodpoví všechno, na co se zeptá. */
  async function command(line, near = [], file = null) {
    await screen.type(line);
    for (let n = 0; n < 12; n += 1) {
      const asked = await screen.asking();
      if (!asked) break;
      // Kroky, které začínají dotazem, si na něj odpoví samy svým příkazem.
      const view = await screen.view();
      if (view.step && !near.length && !view.step.goals.length && view.step.command && !/^(ssh|exit|cat)\b/.test(view.step.command) && (/continue connecting/.test(asked.prompt) || /password: $/.test(asked.prompt))) {
        if (/continue connecting/.test(asked.prompt)) await reply(asked, near);
        seen.push(view.step);
        await screen.type(view.step.command);
      } else await screen.type(await reply(asked, near));
    }
    const open = await screen.editing();
    if (open) await screen.save(edited(open.content, { file, near }));
  }

  /** Postup má hráč pořád před sebou a kurz ho mění podle světa. Pokračuje se řádkem pod tím, který právě napsal; když z postupu zmizel, je na jeho místě další. Řádek `skip` přehlédne. */
  async function follow(skip = -1) {
    const bare = ({ code }) => code.split(' && ').at(-1);
    let { step: { help: rows } } = await screen.view();
    for (let at = 0, guard = 0; rows[at] && guard < 60; guard += 1) {
      if (at === skip) {
        [at, skip] = [at + 1, -1];
        continue;
      }
      const row = rows[at];
      const window = /V prvním okně/.test(row.text) ? 1 : /V druhém okně/.test(row.text) ? 2 : null;
      if (window) await screen.window(window);
      await command(row.code, [row.text]);
      rows = (await screen.view()).step?.help ?? rows;
      at = rows.slice(0, at + 1).findLastIndex((one) => bare(one) === bare(row)) + 1 || at;
    }
  }

  /** Projde otevřenou lekci do konce. `solo` jsou vlastní řešení závěrečného úkolu místo ukázaného postupu. */
  async function lesson(solo = null) {
    seen = [];
    for (let guard = 0; guard < 60; guard += 1) {
      const view = await screen.view();
      if (view.finished) return seen;
      const { step } = view;
      seen.push(step);
      if (step.goals.length) {
        assert.ok(step.goals.some(({ met }) => !met), 'úkol nesmí být hotový dřív, než začne');
        assert.equal(step.help, null, 'postup se nesmí ukázat sám');
        if (solo) await solo({ command, screen });
        else {
          await screen.help();
          await follow();
        }
      } else {
        if (step.window) await screen.window(step.window);
        const near = /Smaž/.test(step.then.join(' ')) ? step.then : [];
        for (const line of step.command.split('\n')) await command(line, near, step.file);
      }
      const after = await screen.view();
      assert.ok(after.finished || after.step.id !== step.id, `krok „${step.title}“ (${view.lesson.id}) nejde splnit podle textu na obrazovce. Kurz radí: ${after.advice}\n${(await screen.term()).slice(-1500)}`);
    }
    throw new Error('lekce nekončí');
  }
  return { command, follow, lesson };
}
