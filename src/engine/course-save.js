// Jak vypadá uložený kurz. Soubor se může poškodit nebo ho někdo upraví a hra nad ním nesmí spadnout, takže se před načtením celý projde.
import { BLOB } from './sshkeys.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const kind = (value) => (value === null ? 'null' : Array.isArray(value) ? 'list' : typeof value);
/** Sedí hodnota na tvar? Tvar je jméno typu, `[tvar]` seznam, `{ klíč: tvar }` objekt, nebo funkce. */
const fits = (shape, value) => {
  if (typeof shape === 'function') return Boolean(shape(value));
  if (typeof shape === 'string') return typeof value === shape;
  if (Array.isArray(shape)) return Array.isArray(value) && value.every((one) => fits(shape[0], one));
  return isObject(value) && Object.entries(shape).every(([key, inner]) => fits(inner, value[key]));
};
const each = (shape) => (value) => isObject(value) && Object.values(value).every((one) => fits(shape, one));
const optional = (shape) => (value) => value === undefined || fits(shape, value);
const nullable = (shape) => (value) => value === null || fits(shape, value);
const isBlob = (value) => typeof value === 'string' && BLOB.test(value);

const NODE = (node) => fits({ t: 'string', o: 'string', m: 'number' }, node) && (node.t === 'd' || (node.t === 'f' && typeof node.c === 'string'));
const FORWARDS = [{ port: 'number', to: 'string', toPort: 'number' }];
const FRAME = { host: 'string', user: 'string', cwd: 'string', sid: 'number', env: optional(each('string')), exported: optional(['string']), forwards: optional(FORWARDS) };
const ROW = { k: 'string', s: 'string', p: optional({ user: 'string', host: 'string', place: 'string' }) };
const HOLD = (mode) => mode?.type === 'hold' && fits({ host: 'string', forwards: FORWARDS }, mode);
const ASK = { prompt: 'string', kind: 'string', text: 'string', answers: ['string'], about: nullable(each('string')) };
const WINDOW = { shell: [FRAME], term: [ROW], history: ['string'] };
const CONF = { passwordauthentication: 'string', pubkeyauthentication: 'string', kbdinteractiveauthentication: 'string', permitrootlogin: 'string' };
const RECORD = { name: 'string', ttl: 'number', type: 'string', data: 'string' };
const ZONE = nullable({ serial: 'number', records: (rows) => fits([RECORD], rows) && rows.some(({ type }) => type === 'SOA') });
const NAMED = { active: 'boolean', pid: 'number', zones: each(ZONE), files: each('string'), past: [{ key: 'string', data: ['string'], at: 'number', until: 'number' }] };
const HOST = {
  name: 'string', up: 'boolean', ip: 'string', fs: each(NODE), procs: [isObject], units: isObject, git: isObject, journal: [{ unit: 'string', t: 'number', text: 'string' }],
  nextPid: optional('number'), hostKey: optional(isBlob), web: optional([{ port: 'number', bind: 'string', name: 'string', body: 'string' }]),
  accounts: optional(each(nullable('string'))), sshd: optional({ active: 'boolean', conf: CONF, loadedAt: optional('number') }), named: optional(NAMED), keys: optional([{ id: 'number', title: 'string', blob: isBlob, added: 'string' }]),
};
const CALL = nullable({ target: 'string', options: isObject, identities: ['string'] });
const LOGIN = { n: 'number', host: 'string', user: 'string', how: 'string', blob: nullable(isBlob), from: 'string', said: 'string', call: CALL, cwd: 'string' };
const REFUSAL = { n: 'number', host: 'string', user: 'string', blobs: [isBlob], from: 'string', offered: ['string'] };
const AGENT = { host: 'string', pid: 'number', keys: [{ blob: isBlob, comment: 'string', lock: optional('string'), life: optional(nullable('number')), until: optional(nullable('number')) }] };
const COURSE = {
  windows: [nullable({ ...WINDOW, mode: nullable(HOLD) })], logins: [LOGIN], refusals: [REFUSAL], agents: each(AGENT), just: ['string'], apart: optional(['string']),
  results: each({ helped: 'boolean' }), advice: nullable('string'), topic: optional(nullable('string')),
};
/** Resolvery a cizí servery mají jen lekce o DNS. */
const DNS = (dns) => fits({ records: each(isObject), cache: isObject }, dns) && (!dns.foreign || fits({ cache: each(each({ until: 'number', rows: [RECORD], soa: optional(RECORD) })) }, dns));
const WORLD = { ...WINDOW, hosts: each(HOST), dns: DNS, facts: isObject, course: COURSE };

export const isResults = each({ helped: 'boolean' });

/** Má `saved` všechno, co čerstvě začatá lekce `model`, a ve stejném tvaru? */
const alike = (model, saved) => Object.keys(model).every((key) => model[key] === null || kind(model[key]) === kind(saved[key]));

/** Dá se s uloženým světem hrát? `model` je čerstvý začátek stejné lekce. Stejně se projde i svět schovaný pod dotazem a pod závěrečným úkolem. */
export function isWhole(S, model) {
  if (!fits(WORLD, S) || !alike(model, S) || !alike(model.course, S.course) || !alike(model.dns, S.dns)) return false;
  // Cizí servery se během lekce nemění a každý resolver má svoji paměť.
  if (model.dns.foreign && (!alike(model.dns.cache, S.dns.cache) || JSON.stringify(model.dns.foreign) !== JSON.stringify(S.dns.foreign))) return false;
  const { hosts, mode, course: { windows, window, backup } } = S;
  const frames = [S.shell, ...windows.filter(Boolean).map(({ shell }) => shell)];
  const known = (name) => Object.hasOwn(hosts, name);
  // Stroje v lekci nepřibývají ani neubývají a zůstávají tím, čím byly.
  if (Object.keys(hosts).length !== Object.keys(model.hosts).length) return false;
  if (!Object.entries(model.hosts).every(([name, host]) => known(name) && alike(host, hosts[name]) && ['name', 'role', 'ip'].every((key) => host[key] === hosts[name][key]))) return false;
  // Okno na očích má svoje věci přímo ve stavu a v seznamu null. Shell každého okna začíná na notebooku a tunel může držet až přihlášení z něj.
  if (windows.length !== model.course.windows.length || !windows.every((one, index) => (one === null) === (index === window))) return false;
  if (!frames.every((shell) => shell[0]?.host === 'notebook' && !shell[0].forwards?.length && shell.every(({ host }) => known(host)))) return false;
  if (![mode, ...windows.map((one) => one?.mode)].every((one) => one?.type !== 'hold' || known(one.host))) return false;
  if (!(mode === null || HOLD(mode) || mode.type === 'editor' || (mode.type === 'ask' && fits(ASK, mode) && isWhole(mode.before, model)))) return false;
  return backup === null || isWhole(backup, model);
}
