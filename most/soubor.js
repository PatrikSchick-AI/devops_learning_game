// Soubor s postupem na disku: zápis najednou a pojistka proti druhé spuštěné hře.
import { spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

  /** Zápis vedle a přejmenování, aby pád uprostřed nezničil předchozí postup. Od kontroly až po přejmenování drží zámek, jinak by dvě hry prošly kontrolou naráz. */
  uloz(text) {
    mkdirSync(dirname(this.cesta), { recursive: true });
    const vedle = `${this.cesta}.nove`;
    const zamek = this.#zamkni();
    try {
      const ted = this.precti();
      if (ted !== null && ted !== this.naDisku) throw new Error('Postup mezitím uložila jiná spuštěná hra. Zavři ji a tuhle pusť znovu.');
      writeFileSync(vedle, text, { mode: 0o600 });
      renameSync(vedle, this.cesta);
    } finally {
      closeSync(zamek);
    }
    this.naDisku = text;
  }

  /**
   * Node zamykat soubor neumí, tak o to požádá program flock z util-linux. Zámek patří otevřenému souboru, který má program jen půjčený,
   * takže platí, dokud ho hra nezavře. Když hra spadne, uvolní ho systém a nic po ní nezbude.
   */
  #zamkni() {
    const zamek = openSync(`${this.cesta}.zamek`, 'a', 0o600);
    const { status, error } = spawnSync('flock', ['-w', '2', '3'], { stdio: ['ignore', 'ignore', 'ignore', zamek] });
    if (status === 0) return zamek;
    closeSync(zamek);
    throw new Error(error ? `Postup nejde uložit, chybí program flock (${error.code}). Je v balíčku util-linux.` : 'Postup právě ukládá jiná spuštěná hra. Zavři ji a zkus to znovu.');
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
