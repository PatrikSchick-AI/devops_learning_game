// Soubor s postupem na disku: zápis najednou a pojistka proti druhé spuštěné hře.
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class Soubor {
  constructor(cesta) {
    this.cesta = cesta;
    this.naDisku = null; // co naposled přečetla nebo zapsala tahle hra
  }

  /** Uložený postup, nebo null, když žádný není. Když existuje a jen nejde přečíst, je to chyba: začít znovu by ho přepsalo. */
  precti() {
    try {
      return readFileSync(this.cesta, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  /**
   * Zápis vedle a přejmenování, aby pád uprostřed nezničil předchozí postup. Soubor vedle je zároveň zámek: smí ho založit jen jedna hra
   * a dokud ho nepřejmenuje, nikdo jiný nezapisuje. Bez něj by dvě hry prošly kontrolou naráz a jedna by druhé postup přepsala.
   */
  uloz(text) {
    mkdirSync(dirname(this.cesta), { recursive: true });
    const vedle = `${this.cesta}.nove`;
    this.#zaloz(vedle, text);
    try {
      const ted = this.precti();
      if (ted !== null && ted !== this.naDisku) throw new Error('Postup mezitím uložila jiná spuštěná hra. Zavři ji a tuhle pusť znovu.');
      renameSync(vedle, this.cesta);
    } catch (error) {
      rmSync(vedle, { force: true });
      throw error;
    }
    this.naDisku = text;
  }

  /** Založí nový soubor. Když tam nějaký je, počká: zápis trvá milisekundy, takže co nezmizí ani za dvě vteřiny, zbylo po spadlé hře. */
  #zaloz(vedle, text) {
    for (let pokus = 0; ; pokus += 1) {
      try {
        writeFileSync(vedle, text, { mode: 0o600, flag: 'wx' });
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') {
          rmSync(vedle, { force: true }); // plný disk: soubor vznikl, ale text se do něj nevešel
          throw error;
        }
      }
      if (pokus < 100) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      else rmSync(vedle, { force: true });
    }
  }

  /** Nečitelný postup odloží vedle a řekne kam. */
  odloz() {
    const stranou = `${this.cesta}.necitelny-${Date.now()}`;
    renameSync(this.cesta, stranou);
    return stranou;
  }

  zazalohuj() {
    if (this.precti() !== null) copyFileSync(this.cesta, `${this.cesta}.predchozi`);
  }
}
