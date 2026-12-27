// Most mezi 3D hrou a hrou PRODUCTION: jeden dotaz na řádku vstupu, jedna odpověď na řádku výstupu, obojí JSON.
// Pravidla hry zůstávají v src/engine, tady je jen předávání, čas a ukládání do souboru.
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as game from '../src/engine/game.js';
import { MORNING } from '../src/engine/night.js';
import { START_CLOCK } from '../src/engine/world.js';
import { pohled, rada, zalozky } from './pohled.js';

const DEN = 86400;
const PRVNI_PULNOC = Math.floor(START_CLOCK / DEN) * DEN;

/** První den hry má číslo 1 a mění se o půlnoci, stejně jako v bytě. */
const denPodle = (clock) => Math.floor((clock - PRVNI_PULNOC) / DEN) + 1;

/** Hodiny v bytě v sekundách serverů. Bez údaje z bytu NaN, a to se ničemu nerovná. */
const casBytu = ({ den, minuty } = {}) => (Number.isFinite(den) && Number.isFinite(minuty) ? PRVNI_PULNOC + (den - 1) * DEN + Math.floor(minuty * 60) : NaN);

/** Noc patří bytu: příkaz spat v terminálu si o ni jen řekne a postava nejdřív dojde do postele. */
const chceSpat = (S) => (game.canSleep(S) ? { events: [{ type: 'chce_spat' }] } : null);

export class Most {
  constructor(soubor, seminko = Math.floor(Math.random() * 1e6) + 1) {
    this.soubor = soubor;
    this.seminko = seminko;
    this.S = game.newGame(seminko);
    this.zacatek = null; // stav před misí, sem vrací „tuhle misi od začátku“
    this.naDisku = null; // co naposled přečetla nebo zapsala tahle hra
    this.#nacti();
  }

  #nacti() {
    const text = this.#precti();
    if (text === null) return;
    let S = null;
    try {
      const data = JSON.parse(text);
      S = game.restore(data.hra);
      pohled(S); // co nejde ukázat, to nejde ani hrát
      game.run(game.restore(data.hra), 'true'); // a příkaz musí projít aspoň nanečisto
      this.zacatek = typeof data.zacatek === 'string' ? data.zacatek : null;
    } catch {
      S = null; // nečitelný soubor řeší další řádky
    }
    if (S) {
      this.S = S;
      this.naDisku = text;
    } else {
      const stranou = `${this.soubor}.necitelny-${Date.now()}`;
      renameSync(this.soubor, stranou);
      this.S.term.push({ k: 'note', s: `Uložený postup nejde načíst, takže hra začíná znovu. Původní zůstal v souboru ${stranou}.\n` });
    }
  }

  /** Uložený postup, nebo null, když žádný není. Když existuje a jen nejde přečíst, je to chyba: začít znovu by ho přepsalo. */
  #precti() {
    try {
      return readFileSync(this.soubor, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  /** Zápis vedle a přejmenování, aby pád uprostřed nezničil předchozí postup. */
  #uloz() {
    mkdirSync(dirname(this.soubor), { recursive: true });
    const ted = this.#precti();
    if (ted !== null && ted !== this.naDisku) throw new Error('Postup mezitím uložila jiná spuštěná hra. Zavři ji a tuhle pusť znovu.');
    const text = JSON.stringify({ hra: game.serialize(this.S), zacatek: this.zacatek });
    writeFileSync(`${this.soubor}.nove`, text, { mode: 0o600 });
    renameSync(`${this.soubor}.nove`, this.soubor);
    this.naDisku = text;
  }

  /** Hodiny i číslo dne jdou na serverech podle bytu, ale nikdy zpátky. */
  #cas(cas) {
    const ted = casBytu(cas);
    if (Number.isNaN(ted)) return;
    if (ted > this.S.clock) this.S.clock = ted;
    this.S.day = Math.max(this.S.day, denPodle(this.S.clock));
  }

  #zacatekMise() {
    const zpet = this.S.stage === 'intro' ? null : game.restore(this.zacatek ?? '');
    return zpet?.mission === this.S.mission ? zpet : null;
  }

  #proved({ co, text = '', id, jaky, cas }) {
    const { S } = this;
    switch (co) {
      case 'stav': return {};
      case 'radek': return game.accepts(S, text) ? { udalosti: game.run(S, text, chceSpat) } : { odmitnuto: true };
      case 'odpoved': return { udalosti: game.answer(S, text) };
      case 'preruseni': return { udalosti: ['app', 'hostkey'].includes(S.mode?.type) ? game.interrupt(S) : [] };
      case 'vycisti': S.term = []; return {};
      case 'dopln': return { doplneni: S.mode ? { line: text, options: [] } : game.complete(S, text) };
      case 'uloz_soubor': return { chyba_souboru: game.saveFile(S, text) };
      case 'zavri_editor': return { udalosti: game.closeEditor(S) };
      case 'start': return { udalosti: game.startMission(S) };
      case 'dalsi': return { udalosti: game.nextMission(S) };
      case 'vyber': {
        const { result, events } = game.choose(S, id);
        return result === null ? { odmitnuto: true } : { udalosti: events };
      }
      case 'napoveda':
        if (!id || game.currentStep(S)?.id !== id) return { odmitnuto: true };
        game.takeHint(S, id);
        return {};
      case 'spat': {
        // Pád mezi uložením serverů a bytu: servery už tuhle noc mají za sebou, byt ne. Dostane ji podruhé, jinak by se dny rozešly.
        const posledni = S.nights.at(-1);
        if (posledni?.day === denPodle(casBytu(cas) - MORNING)) return { udalosti: [{ type: 'night', report: posledni }], rada: rada(S, posledni) };
        // Kdo jde spát po půlnoci, prospí ještě noc po předchozím dni.
        if (game.canSleep(S)) S.day = denPodle(S.clock - MORNING);
        const noc = game.goToSleep(S);
        return noc ? { udalosti: noc.events, rada: rada(S, noc.report) } : { udalosti: [] };
      }
      case 'pohled': if (!Object.hasOwn(zalozky, jaky)) throw new Error(`neznámá záložka ${jaky}`); return { zalozka: zalozky[jaky](S) };
      case 'od_zacatku_mise': {
        const zpet = this.#zacatekMise();
        if (zpet) {
          this.S = zpet;
          this.#cas(cas);
        }
        return { vraceno: Boolean(zpet) };
      }
      case 'nova_hra':
        if (this.#precti() !== null) copyFileSync(this.soubor, `${this.soubor}.predchozi`);
        this.S = game.newGame(this.seminko += 1);
        this.zacatek = null;
        this.#cas(cas);
        return {};
      default: throw new Error(`neznámý dotaz ${co}`);
    }
  }

  /** Vyřídí dotaz. Chyba uprostřed vrátí svět do stavu před ním, aby se neuložila půlka změny. */
  vyrid(dotaz) {
    const pred = game.serialize(this.S);
    const predZacatek = this.zacatek;
    const uvod = this.S.stage === 'intro';
    try {
      this.#cas(dotaz.cas);
      const vysledek = this.#proved(dotaz);
      if (uvod && this.S.stage !== 'intro' && dotaz.co !== 'nova_hra' && dotaz.co !== 'od_zacatku_mise') this.zacatek = pred;
      if (!['stav', 'pohled', 'dopln'].includes(dotaz.co)) this.#uloz();
      return { ok: true, udalosti: [], ...vysledek, stav: { ...pohled(this.S), jde_vratit: Boolean(this.#zacatekMise()) } };
    } catch (error) {
      this.S = JSON.parse(pred);
      this.zacatek = predZacatek;
      return { ok: false, chyba: error.message };
    }
  }
}
