// Spouští ho 3D hra: node most/spust.js <soubor s postupem>. Končí dotazem „konec“, nebo když hra zavře vstup.
import { createInterface } from 'node:readline';
import { Most } from './most.js';

const [soubor] = process.argv.slice(2);
if (!soubor) {
  console.error('Chybí cesta k souboru s postupem.');
  process.exit(2);
}
const most = new Most(soubor);
const odpovez = (data) => process.stdout.write(`${JSON.stringify(data)}\n`);
odpovez({ cislo: 0, pripraveno: true });
for await (const radek of createInterface({ input: process.stdin })) {
  if (!radek.trim()) continue;
  let dotaz = null;
  try {
    dotaz = JSON.parse(radek);
  } catch { /* odpověď níž */ }
  if (dotaz?.co === 'konec') break;
  odpovez(dotaz && typeof dotaz === 'object' ? { cislo: dotaz.cislo ?? null, ...most.vyrid(dotaz) } : { cislo: null, ok: false, chyba: 'dotaz není platný JSON' });
}
process.exit(0);
