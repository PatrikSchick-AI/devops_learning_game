// Kurz krok za krokem pro 3D hru. Má vlastní soubor, takže se rozehraných serverů ani bytu nikdy nedotkne.
import * as kurz from '../src/engine/course.js';
import { pohledKurzu } from './pohled.js';
import { Soubor } from './soubor.js';

export class Kurz {
  constructor(cesta, seminko) {
    this.soubor = new Soubor(cesta);
    this.seminko = seminko;
    this.S = null; // načte se, až ho hráč otevře
  }

  #nacti() {
    const text = this.soubor.precti();
    const S = kurz.restore(text ?? '', this.seminko);
    if (text && !S.course.opened && kurz.serialize(S) !== text) this.soubor.odloz();
    else this.soubor.naDisku = text;
    this.S = S;
  }

  #proved({ co, text = '', id, okno }) {
    const { S } = this;
    switch (co) {
      case 'stav': return {};
      case 'radek': return kurz.accepts(S, text) ? { splneno: kurz.run(S, text) } : { odmitnuto: true };
      case 'odpoved': return { splneno: kurz.answer(S, text) };
      case 'preruseni': return { splneno: S.mode && S.mode.type !== 'editor' ? kurz.interrupt(S) : [] };
      case 'vycisti': S.term = []; return {};
      case 'dopln': return { doplneni: kurz.complete(S, text) };
      case 'uloz_soubor': return { chyba_souboru: kurz.saveFile(S, text) };
      case 'zavri_editor': return { splneno: kurz.closeEditor(S) };
      case 'okno': return { splneno: kurz.switchWindow(S, okno) };
      case 'prehled': kurz.showOverview(S, true); return {};
      case 'pokracuj': kurz.showOverview(S, false); return {};
      case 'lekce':
        if (!kurz.view(S).lessons.some((lekce) => lekce.id === id)) throw new Error(`neznámá lekce ${id}`);
        this.S = kurz.openLesson(S, id);
        return {};
      case 'postup': kurz.showHelp(S); return {};
      case 'ukol_znovu': return { splneno: kurz.retryTask(S) };
      default: throw new Error(`neznámý dotaz kurzu ${co}`);
    }
  }

  /** Vyřídí dotaz. Chyba uprostřed vrátí kurz do stavu před ním. */
  vyrid(dotaz) {
    let pred = null;
    try {
      if (!this.S) this.#nacti();
      pred = kurz.serialize(this.S);
      const { splneno = [], ...vysledek } = this.#proved(dotaz);
      if (!['stav', 'dopln'].includes(dotaz.co)) this.soubor.uloz(kurz.serialize(this.S));
      return { ok: true, ...vysledek, splneno: splneno.map(({ type, title }) => ({ druh: type === 'mission' ? 'lekce' : 'krok', nazev: title })), kurz: pohledKurzu(this.S) };
    } catch (error) {
      this.S = pred && JSON.parse(pred);
      return { ok: false, chyba: error.message };
    }
  }
}
