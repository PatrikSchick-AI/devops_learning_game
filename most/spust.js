// Spouští ho 3D hra: node most/spust.js <soubor s postupem>. Končí dotazem „konec“, nebo když hra zavře vstup.
import { Most } from './most.js';

const [soubor] = process.argv.slice(2);
if (!soubor) {
  console.error('Chybí cesta k souboru s postupem.');
  process.exit(2);
}
const most = new Most(soubor);
const odpovez = (data) => process.stdout.write(`${JSON.stringify(data)}\n`);
odpovez({ cislo: 0, pripraveno: true });

/** Dotazy po řádcích. Dělí je jen \n: readline by rozřízl i text se znakem U+2028, který hráč vložil ze schránky. */
async function* radky() {
  let zbytek = '';
  for await (const kus of process.stdin.setEncoding('utf8')) {
    const casti = (zbytek + kus).split('\n');
    zbytek = casti.pop();
    yield* casti;
  }
  if (zbytek) yield zbytek;
}
/** Godot píše svislý tabulátor jako \v a řídicí znaky kromě běžných konců řádku a tabulátoru nechává být. Ani jedno JSON nezná.
 * String::json_escape v https://github.com/godotengine/godot/blob/master/core/string/ustring.cpp, nálezy F2 a N6.3 v LIN-360. */
const platny = (radek) => radek.replace(/\\.|[^\P{Cc}\t\r]/gu, (znak) => (znak === '\\v' ? '\\u000b' : znak.length > 1 ? znak : `\\u${znak.charCodeAt(0).toString(16).padStart(4, '0')}`));

for await (const radek of radky()) {
  if (!radek.trim()) continue;
  let dotaz = null;
  try {
    dotaz = JSON.parse(platny(radek));
  } catch { /* odpověď níž */ }
  if (dotaz?.co === 'konec') break;
  odpovez(dotaz && typeof dotaz === 'object' ? { cislo: dotaz.cislo ?? null, ...most.vyrid(dotaz) } : { cislo: null, ok: false, chyba: 'dotaz není platný JSON' });
}
process.exit(0);
