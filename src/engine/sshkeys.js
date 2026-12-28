// Klíče a soubory OpenSSH v kurzu. Skutečný klíč tu nikdy nevzniká: soukromý soubor to o sobě říká na prvním řádku.
import * as vfs from './fs.js';
import { sha256 } from './sha256.js';

const TYPE = 'AAAAC3NzaC1lZDI1NTE5AAAAI'; // tímhle začíná každý veřejný klíč ed25519
const MADE_UP = 'vymyslenyKlicZeSimulatoru';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789';
export const BLOB = /^AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/;
const PRIVATE = 'VYMYŠLENÝ SOUKROMÝ KLÍČ ZE SIMULÁTORU. Skutečný vypadá jinak a neukazuje se nikomu.';

const bytes = (text) => new TextEncoder().encode(text);

/** Tělo veřejného klíče. Stejné semínko dá stejný klíč, takže jde celý příkaz přehrát znovu se stejným výsledkem. */
export const newBlob = (seed) => TYPE + MADE_UP + [...sha256(bytes(`klic ${seed}`)).slice(0, 18)].map((n) => LETTERS[n % LETTERS.length]).join('');

/** Otisk klíče: SHA-256 z jeho těla, zapsaná v base64 bez výplně. */
const digest = (blob) => sha256(Uint8Array.from(atob(blob), (char) => char.charCodeAt(0)));
export const fingerprint = (blob) => `SHA256:${btoa(String.fromCharCode(...digest(blob))).replace(/=+$/, '')}`;

/** Obrázek pod otiskem. Střelec chodí po šachovnici podle bitů otisku a znak říká, kolikrát na poli stál. */
export function randomart(blob, hash = digest(blob)) {
  const [wide, high] = [17, 9];
  const field = Array.from({ length: high }, () => Array(wide).fill(0));
  let [x, y] = [8, 4];
  for (const byte of hash) {
    for (let pair = 0; pair < 4; pair += 1) {
      const move = (byte >> (pair * 2)) & 3;
      x = Math.min(wide - 1, Math.max(0, x + (move & 1 ? 1 : -1)));
      y = Math.min(high - 1, Math.max(0, y + (move & 2 ? 1 : -1)));
      field[y][x] = Math.min(field[y][x] + 1, 14);
    }
  }
  const rows = field.map((row, j) => row.map((count, i) => (j === 4 && i === 8 ? 'S' : j === y && i === x ? 'E' : ' .o+=*BOX@%&#/^'[count])).join(''));
  return ['+--[ED25519 256]--+', ...rows.map((row) => `|${row}|`), '+----[SHA256]-----+'].join('\n');
}

/**
 * Z hesla si hra nechá jen čtyři znaky otisku. Na překlep to stačí a kdyby hráč přes varování napsal svoje skutečné heslo,
 * z uložené hry ho nikdo nevyčte: stejné čtyři znaky má každé pětašedesátitisící.
 */
export const secret = (text) => (text ? [...sha256(bytes(`kurz ${text}`)).slice(0, 2)].map((n) => n.toString(16).padStart(2, '0')).join('') : '');

export const publicLine = ({ blob, comment }) => `ssh-ed25519 ${blob}${comment ? ` ${comment}` : ''}\n`;
export const privateText = ({ blob, comment, lock }) => `${PRIVATE}\nverejny: ${blob}\nkomentar: ${comment}\nheslo: ${lock || 'zadne'}\n`;

/** Řádek s veřejným klíčem: { blob, comment, options }, nebo null. Před typem klíče smí v authorized_keys stát volby. */
export function parsePublic(line) {
  const words = line.trim().split(/\s+/);
  const at = words.indexOf('ssh-ed25519');
  if (line.trim().startsWith('#') || at < 0 || !BLOB.test(words[at + 1] ?? '')) return null;
  return { blob: words[at + 1], comment: words.slice(at + 2).join(' '), options: words.slice(0, at).join(' ') };
}

export function parsePrivate(text) {
  const [first, ...rest] = text.split('\n');
  const value = (name) => rest.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
  if (first !== PRIVATE || !BLOB.test(value('verejny'))) return null;
  return { blob: value('verejny'), comment: value('komentar'), lock: value('heslo') === 'zadne' ? '' : value('heslo') };
}

/** Založí ~/.ssh jen pro vlastníka, když ještě není. Kam uživatel nesmí psát, tam nevznikne a ohlásí to chybou. */
export function sshFolder(fs, path, user) {
  if (fs[path]) return;
  vfs.mkdir(fs, path, user);
  fs[path].m = 0o700;
}

/** Uloží dvojici klíčů na disk jako ssh-keygen: nový soubor dostane jeho práva, přepsanému zůstanou vlastní. Veřejný, do kterého se psát nesmí, ohlásí chybou. */
export function saveKey(fs, path, key, owner) {
  vfs.write(fs, path, privateText(key), owner, { mode: 0o600 });
  vfs.write(fs, `${path}.pub`, publicLine(key), owner);
}

/** Záznamy z known_hosts: { line, names, blob }. */
export const knownHosts = (text = '') => text.split('\n').flatMap((raw, index) => {
  const [names, ...rest] = raw.trim().split(/\s+/);
  const key = names && !names.startsWith('#') ? parsePublic(rest.join(' ')) : null;
  return key ? [{ line: index + 1, names: names.split(','), blob: key.blob }] : [];
});
