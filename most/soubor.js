// Soubor s postupem na disku: zápis najednou a pojistka proti druhé spuštěné hře.
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

  /** Zápis vedle a přejmenování, aby pád uprostřed nezničil předchozí postup. */
  uloz(text) {
    mkdirSync(dirname(this.cesta), { recursive: true });
    const ted = this.precti();
    if (ted !== null && ted !== this.naDisku) throw new Error('Postup mezitím uložila jiná spuštěná hra. Zavři ji a tuhle pusť znovu.');
    writeFileSync(`${this.cesta}.nove`, text, { mode: 0o600 });
    renameSync(`${this.cesta}.nove`, this.cesta);
    this.naDisku = text;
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
