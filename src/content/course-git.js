// Kurz Git: sedm lekcí od prvního commitu přes větve a konflikt po pull request. Každý závěrečný úkol má vlastní složku s vlastním repozitářem.
// Výpisy v textech odpovídají Gitu 2.43 a gh 2.45 z Ubuntu 24.04, server je vymyšlený a adresy končí na .example (RFC 2606 a RFC 5737).
import * as vfs from '../engine/fs.js';
import { HOME, allow, emptyWorld, giveKey, know } from '../engine/courseworld.js';
import { putAside } from '../engine/services.js';
import { newBlob } from '../engine/sshkeys.js';
import { fits, nullable } from '../engine/course-save.js';
import { bases, commitAt, contains, filesAt, get, isRepo, mergeFiles, namesOf, newRepo, reach, saveCommit, saveText, subject, textOf, tip } from '../engine/vcs.js';
import { GLOBAL, LOCAL, advance, canon, checkout, lay, merge, pending, readConfig, setting, survey } from '../engine/vcs-work.js';
import { findRepo } from '../engine/git.js';
import * as game from '../engine/game.js';
import { git } from '../engine/vcs-cli.js';
import { adopt, gh } from '../engine/vcs-remote.js';
import { explain } from './course-errors.js';

// ---------------------------------------------------------------- odkazy
/** Stránka dokumentace ve verzi 2.43. Některé se v ní neměnily, ty web vede pod starším číslem. */
const SINCE = { 'git-add': '2.40.0', 'git-reset': '2.39.3', 'git-reflog': '2.39.0', 'git-remote': '2.37.0', gitignore: '2.42.0', gitrevisions: '2.42.0' };
const doc = (page, anchor = '_description') => `https://git-scm.com/docs/${page}/${SINCE[page] ?? '2.43.0'}#${anchor}`;
const option = (page, name) => doc(page, `Documentation/${page}.txt-${name}`);
const book = (chapter, anchor) => `https://git-scm.com/book/cs/v2/${encodeURIComponent(chapter)}${anchor ? `#${anchor}` : ''}`;
const [RECORD, BRANCHING, PULLS] = ['Základy-práce-se-systémem-Git-Nahrávání-změn-do-repozitáře', 'Větve-v-systému-Git-Základy-větvení-a-slučování', 'GitHub-Přispívání-do-projektu'];
const ghDoc = (page) => `https://manpages.ubuntu.com/manpages/noble/man1/${page}.1.html`;

// ---------------------------------------------------------------- svět
const [HRA, GITHUB] = [`${HOME}/hra`, 'github.krypta.example'];
const [ME, KUBA] = ['Alex Novák <alex@krypta.example>', 'Kuba Dvořák <kuba@krypta.example>'];
const url = (project) => `git@${GITHUB}:krypta/${project}.git`;
const HOUR = 3600;
const rows = (...lines) => lines.map((line) => `${line}\n`).join('');

/** Přidá na větev commit. `change` jsou soubory { jméno: nový text, nebo null, když zmizí }. Složky se nedotkne. */
function record(repo, branch, msg, change, { who = ME, at }) {
  const parent = tip(repo, `heads/${branch}`);
  const files = { ...filesAt(repo, parent) };
  for (const [name, text] of Object.entries(change)) if (text === null) delete files[name]; else files[name] = { id: saveText(repo, text), x: false };
  const id = saveCommit(repo, { files, parents: parent ? [parent] : [], who, at, msg });
  if (repo.head === branch) advance(repo, id, `commit${parent ? '' : ' (initial)'}: ${subject(msg)}`);
  else repo.refs[`heads/${branch}`] = id;
  return id;
}
/** Historie z řádků [zpráva, změny, autor, větev]. Commity jdou po hodině a poslední je hodinu starý. Nová větev se odděluje od konce main. */
function history(S, repo, list) {
  list.forEach(([msg, change, who = ME, branch = 'main'], n) => {
    if (!tip(repo, `heads/${branch}`) && tip(repo)) repo.refs[`heads/${branch}`] = tip(repo);
    record(repo, branch, msg, change, { who, at: S.clock - (list.length - n) * HOUR });
  });
}
const desk = (S) => ({ S, H: S.hosts.notebook, fs: S.hosts.notebook.fs, user: 'dev', home: HOME, out() {}, err() {} });
/** Čerstvá složka na notebooku. Co na té cestě hráč měl, se odloží vedle a hra to řekne. */
function clear(S, path) {
  const { notebook } = S.hosts;
  const aside = notebook.fs[path] ? putAside(notebook, path) : null;
  notebook.fs[path] = vfs.dir('dev');
  return aside && `Složku ${path.replace(HOME, '~')} kurz potřebuje pro úkol, tvoje je teď v ${aside.replace(HOME, '~')}.`;
}
/** Projekt na notebooku s hotovou historií, soubory ve složce odpovídají poslednímu commitu na main. */
function project(S, path, list) {
  const said = clear(S, path);
  const repo = lay(S.hosts.notebook, path, 'dev');
  history(S, repo, list);
  checkout(desk(S), repo, path, filesAt(repo, tip(repo)));
  repo.index = structuredClone(filesAt(repo, tip(repo)));
  return said;
}
/** Naklonovaný projekt, jako by si ho hráč stáhl dřív. */
function cloned(S, path, name) {
  const said = clear(S, path);
  lay(S.hosts.notebook, path, 'dev');
  adopt(desk(S), path, hub(S, name), url(name));
  return said;
}
const put = (S, path, text) => { S.hosts.notebook.fs[path] = vfs.file(text, 'dev'); };

/** Notebook s nastaveným Gitem. `at` je složka, ve které terminál stojí. */
function world(seed, { signed = true, at = HOME } = {}) {
  const S = emptyWorld(seed);
  if (signed) put(S, GLOBAL({ home: HOME }), '[user]\n\tname = Alex Novák\n\temail = alex@krypta.example\n[init]\n\tdefaultBranch = main\n');
  for (const shell of [S.shell, S.course.windows[1].shell]) shell[0].cwd = at;
  return S;
}
/** Svět s firemním GitHubem. `projects` jsou repozitáře na něm { jméno: historie }. Klíč na něm hráč má z kurzu SSH. */
function office(seed, projects, options) {
  const S = world(seed, options);
  S.hosts[GITHUB] = { name: GITHUB, role: 'git', up: true, ip: '203.0.113.22', fs: {}, procs: [], units: {}, journal: [], git: {}, hostKey: newBlob(`server ${GITHUB} ${seed}`), account: 'alex', keys: [] };
  for (const [name, list] of Object.entries(projects)) publish(S, name, list);
  allow(S, GITHUB, giveKey(S, 'id_ed25519'));
  know(S, GITHUB);
  return S;
}
const hub = (S, name) => S.hosts[GITHUB].git[`/krypta/${name}.git`];
/** Repozitář na serveru s hotovou historií. Úkol si zakládá vlastní až na začátku, aby na něj nemělo vliv, co hráč dělal v krocích. */
function publish(S, name, list) {
  S.hosts[GITHUB].git[`/krypta/${name}.git`] = { ...newRepo(), pulls: [] };
  history(S, hub(S, name), list);
}
/** Kuba pošle na server commit: na konec souboru připíše řádek. */
function kubaAdds(S, name, file, line, msg) {
  const repo = hub(S, name);
  record(repo, 'main', msg, { [file]: `${textOf(repo, get(filesAt(repo, tip(repo)), file)) ?? ''}${line}\n` }, { who: KUBA, at: S.clock });
}

// ---------------------------------------------------------------- čtení světa
/** Repozitář na notebooku, nebo null, když na té cestě žádný není. */
const at = (S, path = HRA) => (S.hosts.notebook.fs[`${path}/.git`]?.t === 'd' ? S.hosts.notebook.git[path] ?? null : null);
const disk = (S, path) => vfs.textAt(S.hosts.notebook.fs, path) ?? '';
const there = (S, path) => S.hosts.notebook.fs[path]?.t === 'f';
/** Obsah souboru v posledním commitu větve. Bez větve platí ta, na které hráč stojí. */
const saved = (repo, name, branch = repo?.head) => (repo && textOf(repo, get(filesAt(repo, tip(repo, `heads/${branch}`)), name))) ?? '';
/** Řádky textu, ve kterých něco je. Na mezerách navíc nezáleží. */
const linesOf = (text) => text.split('\n').map((one) => one.trim().replace(/\s+/g, ' ')).filter(Boolean);
const has = (text, line) => linesOf(text).includes(line);
const filled = (...file) => linesOf(saved(...file)).length > 0;
/** Zůstala v textu značka konfliktu? V Markdownu je sedm rovnítek pod řádkem textu nadpis. */
const torn = (text, name = '') => text.split('\n').some((one, n, all) => /^[<>]{7}(\s|$)/.test(one) || (/^={7}\s*$/.test(one) && !(name.endsWith('.md') && all[n - 1]?.trim())));
/** Jsou v textu všechny řádky a nezůstal v něm nevyřešený konflikt? */
const keeps = (text, ...lines) => !torn(text) && lines.every((one) => has(text, one));
/** Mluví v textu o téhle věci jediný řádek, a to `wanted`? Komentáře a jiné řádky nevadí. */
const about = (text, subject) => linesOf(text).filter((one) => subject.test(one)).map((one) => one.replace(/ ?([:=]) ?/g, '$1')).sort().join('\n');
const only = (text, subject, ...wanted) => about(text, subject) === about(wanted.join('\n'), /^/);
/** Jsou v textu právě tyhle řádky, každý jednou a v jakémkoliv pořadí? */
const exactly = (text, ...lines) => only(text, /^/, ...lines);
/** Nastavení Gitu. V souboru, kterému Git nerozumí, není nastavené nic. */
const configured = (S, key) => { try { return setting(desk(S), null, key); } catch { return null; } };
/** Co hráč v tomhle kroku viděl od příkazu `git <verb>`. */
const told = (S, verb) => S.facts[`git:${S.course.step}:${verb}`] ?? '';
const saw = (S, verb, ...pieces) => pieces.every((piece) => told(S, verb).includes(piece));
const sawPull = (S, ...pieces) => pieces.every((piece) => (S.facts[`pull:${S.course.step}`] ?? '').includes(piece));
const read = (S, path, ...pieces) => pieces.every((piece) => (S.facts[`read:notebook:${path}`] ?? '').includes(piece));
/** Commity, ke kterým se jde z větve dostat. */
const line = (repo, branch = repo.head) => [...reach(repo, [tip(repo, `heads/${branch}`)].filter(Boolean))].map((id) => ({ id, ...commitAt(repo, id) }));
/** Commity, které vypíše git log --all, tedy ze všech větví. Co do historie nepatří, nesmí být v žádném. */
const everywhere = (repo) => [...reach(repo, Object.values(repo.refs))].map((id) => ({ id, ...commitAt(repo, id) }));
/** Je mezi soubory commitu nebo připravených změn ten, který tam nepatří, nebo to, co v něm je, kdekoliv v jiném souboru nebo v jeho jméně? */
const holds = (repo, files, name, text) => Boolean(get(files, name)) || Object.entries(files).some(([path, entry]) => `${path}\n${textOf(repo, entry)}`.includes(text));
/** Je v historii, třeba i ve zprávě nebo ve jméně autora? Commit, který hráč z větve vyhodil, na server nikdo nepošle, takže se nepočítá. */
const leaked = (repo, name, text) => everywhere(repo).some(({ files, msg, who }) => `${who}\n${msg}`.includes(text) || holds(repo, files, name, text));
/** Commit z připravené historie úkolu podle zprávy a autora. Najde se, i když na něj už žádná větev neukazuje. */
const named = (repo, msg, who = KUBA) => Object.keys(repo.objects).find((id) => commitAt(repo, id)?.msg === msg && commitAt(repo, id).who === who) ?? null;
/** Je řádek souboru v některém commitu, třeba i ve vyhozeném nebo v jiné větvi? */
const ever = (repo, name, text) => Object.keys(repo.objects).some((id) => has(textOf(repo, get(commitAt(repo, id)?.files ?? {}, name)) ?? '', text));
const work = (S, path) => survey(at(S, path), S.hosts.notebook.fs, path);
/** Git status nemá co hlásit a nic není rozdělané. */
const tidy = (S, path) => !at(S, path).doing && !pending(at(S, path), S.hosts.notebook.fs, path).length;
const EDITED = /\b(nano|sed|git add|git commit)\b/; // po čem má smysl mluvit o značkách, které v souboru zbyly

// ---------------------------------------------------------------- rady
const [AGAIN, NEW] = ['tlačítko „Začít úkol znovu“', 'Nová větev se zakládá přes `git switch -c`.'];
const ERRORS = [
  [/v \.git\/config nastavení (\S+) dvakrát/, (match) => `Nastavení \`${match[1]}\` je v \`.git/config\` dvakrát a hra nepozná, které platí. Přejdi do složky projektu, otevři ho přes \`nano .git/config\` a nech ho tam jednou.`],
  [/simulátor: s(kutečný (?:Git|gh) by.*)/, (match) => `S${match[1]}`],
  [/simulátor: (.+?)[,.] nic se nezměnilo/i, (match) => `Tohle simulátor neumí a nic se nezměnilo: ${match[1]}. Drž se příkazu v kroku nebo zkus jinou cestu.`],
  [/bad config line (\d+) in file (\S+)/, (match) => `Řádku ${match[1]} v souboru \`${match[2].replace(HOME, '~')}\` Git nerozumí a dokud ho neopravíš, neudělá nic. Otevři ho v \`nano\`. Jméno sekce patří do hranatých závorek, třeba \`[user]\`, a pod ním je \`name = Alex Novák\`.`],
  [/simulátor: umí jen adresu pro SSH/, 'Hra umí jen adresu pro SSH. Začíná `git@`, za jménem serveru je dvojtečka a pak projekt: `git@server:projekt/jméno.git`.'],
  [/Author identity unknown/, 'Git neví, kdo je autor. Řekni mu to: `git config --global user.name "Alex Novák"` a `git config --global user.email alex@krypta.example`.'],
  [/not a git repository/, 'Složka, ve které stojíš, není repozitář. Přejdi do složky projektu přes `cd`.'],
  [/pathspec '(.+?)' did not match any file/, (match) => `Soubor \`${match[1]}\` Git nezná. Buď je v něm překlep, nebo stojíš v jiné složce, nebo ho Git ještě nesleduje.`],
  [/The following paths are ignored/, 'Tenhle soubor je v `.gitignore`, proto ho Git odmítl přidat.'],
  [/Entry '(.+)' not uptodate/, (match) => `Soubor \`${match[1]}\` jsi po \`git add\` ještě upravil a zrušením bys o tu úpravu přišel, proto Git neudělal nic. Zahodí ji \`git restore ${word(match[1])}\`, potom už zrušení projde: \`git merge --abort\`.`],
  [/Untracked working tree file '(.+?)' would be overwritten/, (match) => `V cestě leží \`${match[1]}\`, který Git nesleduje, a zrušením by ho přepsal. Proto se nestalo nic. Jestli ho chceš, přejmenuj ho, a potom to zruš znovu.`],
  [/could not resolve HEAD$/m, 'V repozitáři ještě není žádný commit, takže není podle čeho vracet. Z připravených změn vyndá soubor `git rm --cached` a jeho jméno.'],
  [/untracked working tree files would be overwritten/, 'V cestě leží soubor, který Git nezná, a přepsal by ho. Proto se nestalo nic. Jestli ho chceš, ulož ho nejdřív commitem nebo pod jiným jménem.'],
  [/local changes would be overwritten by revert/, 'Revert chce, aby nic nebylo připravené do commitu, jinak by se to s ním smíchalo. Co připravené je, řekne `git status`. Vyndáš to přes `git restore --staged .`, soubory ve složce zůstanou.'],
  [/would be overwritten by/, 'Přišel bys o rozdělanou práci, proto Git nic neudělal. Nejdřív ji ulož commitem. Přes `git restore` bys ji zahodil napořád.'],
  [/is not fully merged/, 'Větev má commity, které ta, na které stojíš, nemá. Jestli už sloučená je, přejdi tam, kam jsi ji sloučil. Jestli je opravdu nechceš, smaže ji `git branch -D`.'],
  [/[Cc]annot delete branch '(.+?)'/, (match) => (match[1] === 'main' ? 'Na větvi `main` stojíš a je to hlavní verze, tu nemaž.' : `Na větvi \`${match[1]}\` stojíš. Nejdřív přejdi jinam, třeba \`git switch main\`.`)],
  [/a branch named '(.+?)' already exists/, (match) => `Větev \`${match[1]}\` už existuje. Přejdeš na ni přes \`git switch\` a její jméno, bez \`-c\`.`],
  [/invalid reference: (\S+)/, (match) => `Větev \`${match[1]}\` neexistuje. Seznam vypíše \`git branch\`. ${NEW}`],
  [/not something we can merge/, 'Takovou větev Git nezná. Seznam vypíše `git branch`, i s těmi ze serveru `git branch -a`.'],
  [/unknown revision|bad revision|ambiguous argument|could not resolve (?!host)|not a valid object name/, 'Takový commit, větev ani soubor tu není. Čísla commitů vypíše `git log --oneline`.'],
  [/has no upstream branch/, 'Git neví, kam tahle větev na serveru patří. Řekneš mu to jednou: `git push -u origin` a jméno větve.'],
  [/^ ! \[rejected\]/m, 'Na serveru je něco, co nemáš. Stáhni to a spoj se svým: `git pull --no-rebase --no-edit`. Potom pusť `git push` znovu.'],
  [/need to specify how to reconcile/, 'Ty i server máte commity, které ten druhý nemá, a Git chce vědět, jak je spojit. Kurz slučuje: `git pull --no-rebase --no-edit`.'],
  [/^CONFLICT \(/m, 'Obě strany změnily totéž místo a Git je sám spojit neumí. Otevři soubor, nech v něm, co platí, smaž značky, přidej ho přes `git add` a dokonči to `git commit --no-edit`.'],
  [/unmerged files|unresolved conflict|not concluded your merge|MERGE_HEAD exists|because you have unmerged/, 'Máš rozdělané sloučení. Co v něm zbývá, řekne `git status`. Dokončí ho `git commit --no-edit`. Zruší ho `git merge --abort`, ten ale může zahodit i to, co jsi od té doby opravil nebo přidal přes `git add`.'],
  [/destination path '(.+?)' already exists/, (match) => `Složka \`${match[1]}\` už tu je. Jestli to je tenhle projekt, stačí do ní přejít přes \`cd\`.`],
  [/Repository not found/, 'Takový repozitář na serveru není, nebo k němu nemáš přístup. Zkontroluj adresu, nejspíš je v ní překlep.'],
  [/must be on a branch named differently/, `Pull request vede z jiné větve do main. ${NEW}`],
  [/No commits between/, 'Na serveru větev nemá nic navíc proti main. Ulož commit a pošli ho přes `git push`.'],
];
/** Co chybí commitu, který se nepovedl. Stejné věty píše i git status, tam ale nic špatně není. */
function idle(S, output) {
  if (!/\bcommit\b/.test(S.history.at(-1) ?? '')) return null;
  if (/nothing added to commit but untracked/.test(output)) return 'Sledované soubory se nezměnily a nový Git sám nepřidá. Jestli do historie patří, připrav ho: `git add` a jméno souboru.';
  if (/no changes added to commit/.test(output)) return 'Změnu máš, ale nepřipravenou. Nejdřív `git add` a jméno souboru.';
  return /nothing to commit/.test(output) ? 'Není co uložit, složka je stejná jako poslední commit.' : null;
}
/** Hodnotu, která je v nastavení víckrát, git config nepřepíše. Který soubor to je, Git nenapsal, pozná se to z nich. */
function doubled(S, output) {
  const [, key] = /^warning: (.+) has multiple values$/m.exec(output) ?? [];
  const twice = (file) => { try { return readConfig(S.hosts.notebook.fs, file).filter(([one]) => one === canon(key)).length > 1; } catch { return false; } };
  const files = key ? [GLOBAL({ home: HOME }), ...Object.keys(S.hosts.notebook.git).map(LOCAL)].filter(twice) : [];
  return files.length ? `Nastavení \`${key}\` je v jednom souboru víckrát. Nech ho tam jednou: ${files.map((file) => `\`nano ${file.replace(HOME, '~')}\``).join(' a ')}.` : null;
}
/** Repozitář, se kterým krok počítá, zmizel. Vrátí ho jen tlačítko. */
const lost = (S, { repo, goals }) => (repo && !at(S, repo) ? `Repozitář \`${repo.replace(HOME, '~')}\` není, kde má být, a krok s ním počítá. Vrátí ho tlačítko ${goals ? '„Začít úkol znovu“' : '„Od začátku“'}.` : null);
/** Hráč stojí v jiném repozitáři, než se kterým krok počítá, třeba ve vlastní kopii, takže by rada mluvila o jiných souborech, než které má před sebou. V úkolu stačí, že Git pouští mimo jeho složku. `place` je cesta, nebo funkce, která ji najde. */
function misplaced(S, { goals, repo, place = repo }) {
  const { cwd } = S.shell.at(-1);
  const last = S.history.at(-1) ?? '';
  const ran = goals && /^\s*(git|gh)\b/.test(last) && !/--global|\bclone\b/.test(last);
  const [here, path] = [findRepo(S.hosts.notebook, cwd), typeof place === 'function' ? place(S) : place];
  if (!path) return ran ? 'Projekt, o který jde v úkolu, na notebooku zatím nemáš. Nejdřív si ho stáhni ze serveru.' : null;
  return here === path || !(here || (ran && !last.includes(vfs.base(path)))) ? null : `Stojíš v \`${cwd.replace(HOME, '~')}\`, ${goals ? 'úkol' : 'krok'} je ale v \`${path.replace(HOME, '~')}\`. Přejdi tam přes \`cd ${path.replace(HOME, '~')}\`.`;
}
/** Server hráče nepustil. Nový klíč na něj tady nahrát nejde, takže ztracený vrátí jen tlačítko. */
function locked(S, { goals }, output) {
  if (!/Permission denied \(publickey\)/.test(output)) return null;
  if (!there(S, `${HOME}/.ssh/id_ed25519`)) return `Klíč, podle kterého tě server zná, v \`~/.ssh\` není. Vrátí ho tlačítko ${goals ? '„Začít úkol znovu“' : '„Od začátku“'}.`;
  return /\bclone\b/.test(S.history.at(-1) ?? '') && !S.history.at(-1).includes('git@') ? 'Před jménem serveru chybí `git@`, takže se hlásíš jako uživatel z notebooku a toho server nezná.' : null;
}
/** Hráč je jinde, než krok čeká: na jiné větvi, nebo uprostřed slučování. S `busy` sloučení běžet má, s `busy: 'smí'` může i nemusí. */
function astray(S, { repo, branch, busy }) {
  const now = repo && at(S, repo);
  if (!now) return null;
  if (now.doing && !busy) return 'V repozitáři je něco rozdělané, sloučení nebo revert. Jak to dokončit nebo zrušit, řekne `git status`.';
  if (branch && now.head !== branch) return `Stojíš na větvi \`${now.head}\`, tenhle krok patří na \`${branch}\`: \`git switch ${branch}\`.`;
  const marked = Object.entries(filesAt(now, tip(now))).find(([name, entry]) => torn(textOf(now, entry) ?? '', name))?.[0];
  if (marked) return `V commitu zůstaly v souboru \`${marked}\` značky konfliktu. Nech v něm jen to, co platí, a ulož ho dalším commitem.`;
  return busy === true && !now.doing && !together(now, 'mlha') ? 'Sloučení teď neběží a tenhle krok s ním počítá. Pusť ho znovu: `git merge --no-edit mlha`.' : null;
}
/** Jméno souboru bez složky. Kopie stranou, kterou poradil kurz, platí za původní soubor. */
const plain = (path) => vfs.base(path).replace(/\.(moje|pripravene)\d*$/, '');
/** Texty na notebooku: soubory hráče, jejich připravené verze, a co je v commitech, které nejsou ve `skip`. */
const textsIn = ({ fs, git }, skip = new Set()) => [
  Object.keys(fs).filter((path) => fs[path].t === 'f' && !/\/\.(git\/|ssh\/|gitconfig$)/.test(path)).map((path) => ({ path, text: vfs.textAt(fs, path) ?? '' })),
  Object.entries(git).flatMap(([root, repo]) => Object.entries(repo.index).map(([name, entry]) => ({ path: `${root}/${name}`, root, name, text: textOf(repo, entry) }))),
  Object.values(git).flatMap((repo) => Object.keys(repo.objects).filter((id) => !skip.has(id)).flatMap((id) => Object.entries(commitAt(repo, id)?.files ?? {}).map(([path, entry]) => ({ path, text: textOf(repo, entry) })))),
];
/** Kolikrát hráč v obou oknech otevřel v editoru soubor, který v něm krok nechává napsat. Příprava kroku si to zapíše. */
function opened(S) {
  const path = (name) => vfs.resolve(HRA, name.replace(/["']/g, ''), HOME);
  return [S, ...S.course.windows].flatMap((one) => one?.history ?? []).flatMap((line) => line.split(/[;&|]+/)).filter((line) => /^\s*nano\s/.test(line) && path(line.trim().split(/\s+/).at(-1)) === path(stepNow(S).file[0])).length;
}
const writing = (S) => { S.facts['git:editor'] = opened(S); };
/** Příkazy, které má hráč před sebou, každý i s textem, který podle kroku uloží v editoru: [příkaz, text]. Jakmile soubor v kroku jednou otevřel, vidí, co v něm je, a text z kroku se nezkouší. */
function shown(S, { goals, help, command, file }) {
  if (goals) return S.course.helped ? help.map(([line]) => [line]) : [];
  return command.split('\n').map((line) => [line, line.startsWith('nano ') && opened(S) === S.facts['git:editor'] ? file[1] : undefined]);
}
/** Zkusí každou řadu příkazů na vlastní kopii hry. Vrátí příkazy, které by smazaly něco, co hráč napsal a nikde jinde to nemá, a verze souborů, o které by přišel. Porovnává se celé znění bez řádků, které kurz sám nadiktoval. Do souboru se značkami konfliktu psal i Git, tam se porovnávají jednotlivé řádky. `deleted` řekne, jestli je to opravdu mazání: když `git add` nebo `git commit -a` jen nahradí připravenou verzi souborem ze složky, je to běžná věc a stačí ji připomenout. */
function harm(S, runs, dictated) {
  const { notebook } = S.hosts;
  const cache = new Map();
  const parts = ({ path, text }) => {
    const name = plain(path);
    const known = cache.get(name) ?? cache.set(name, new Map()).get(name);
    if (!known.has(text)) {
      const rows = text.split('\n').filter((row) => row.trim() && !/^([<>=])\1{6}/.test(row) && !dictated.has(`${name}\n${row.trim()}`));
      known.set(text, { whole: `celý ${name}\n${rows.join('\n')}`, rows: rows.map((row) => `${name}\n${row}`) });
    }
    return known.get(text);
  };
  const all = (lists) => new Set(lists.flat().map(parts).flatMap(({ whole, rows }) => [whole, ...rows]));
  const [files, staged, commits] = textsIn(notebook);
  const { backup } = S.course; // svět na začátku úkolu: co v něm bylo v repozitářích, může úkol chtít zahodit
  const safe = all([commits, backup ? textsIn(backup.hosts.notebook).flat().filter(({ path }) => findRepo(backup.hosts.notebook, path)) : []]);
  const drafts = staged.map((one) => ({ ...one, file: files.find(({ path }) => path === one.path) })).filter((one) => !one.file || (one.file.text !== one.text && !parts(one).rows.every((row) => parts(one.file).rows.includes(row))));
  const mine = [...files, ...drafts].map((one) => ({ ...one, needs: (torn(one.text, one.path) ? parts(one).rows : parts(one).rows.slice(0, 1).map(() => parts(one).whole)).filter((part) => !safe.has(part)) }));
  const old = new Set(Object.values(notebook.git).flatMap((repo) => Object.keys(repo.objects)));
  const [commands, lost] = [new Set(), new Set()];
  let deleted = false;
  for (const lines of runs) {
    const trial = structuredClone({ ...S, term: [], course: { ...S.course, backup: null } });
    const moved = new Map(); // po kterém příkazu text zmizel ze složky, i když ho ještě drží připravená verze
    const edited = new Set(); // co hráči zůstalo, jen v tom `sed` něco změnil
    for (const [line, page] of lines) {
      const label = `\`${line}\`${page === undefined ? '' : ' s textem z kroku'}`;
      game.run(trial, line, undefined, () => 'yes');
      if (trial.mode?.type === 'editor') {
        if (page !== undefined) game.saveFile(trial, page);
        game.closeEditor(trial);
      }
      const [now, ...rest] = textsIn(trial.hosts.notebook, old);
      const [folder, kept] = [all([now]), all(rest)];
      for (const { needs, file, root } of mine) for (const part of needs.filter((one) => !folder.has(one) && !lost.has(one) && !edited.has(one))) {
        if (line.startsWith('sed ') && !root) { edited.add(part); continue; }
        if (!root && !moved.has(part)) moved.set(part, label);
        if (kept.has(part)) continue;
        lost.add(part);
        commands.add(moved.get(part) ?? label).add(label);
        deleted ||= !file || !/^git (add |commit -a)/.test(line);
      }
    }
  }
  return { commands: [...commands].join(' a '), many: commands.size > 1, deleted, gone: mine.filter(({ needs }) => needs.some((part) => lost.has(part))) };
}
const word = (text) => (/^[\p{L}\d:._/-]+$/u.test(text) ? text.replace(HOME, '~') : `'${text.replaceAll("'", "'\\''")}'`);
/** Než kurz ukáže příkaz, ať už v kroku nebo v radě, zjistí, jestli hráči nesmaže rozepsanou práci. Když ano, řekne napřed, jak si ji zkopírovat stranou. Krok s `own` uzná do souboru jakýkoli text, tam si hráč může nechat svůj. */
function guarded(S, step, said = null) {
  const advised = [...(said ?? '').matchAll(/`((?:git|echo) [^`]+)`/g)].map(([, one]) => [one]);
  const own = shown(S, step);
  const pages = step.goals ? own : lessonNow(S).steps.flatMap((one) => (one.goals ? [] : one.command.split('\n').map((line) => [line, one.file?.[1]])));
  const dictated = new Set(pages.flatMap(([line, page]) => [...line.matchAll(/(["'])(.*?)\1 >>? (\S+)/g)].map(([, , row, path]) => `${plain(path)}\n${row.trim()}`).concat(line.startsWith('nano ') ? linesOf(page ?? '').map((row) => `${plain(line.slice(5))}\n${row}`) : [])));
  const { commands, many, deleted, gone } = harm(S, [...advised.map((one) => [one]), [...advised, ...own]], dictated);
  if (!gone.length) return said;
  const taken = new Set(Object.keys(S.hosts.notebook.fs));
  const aside = (path, kind) => { const name = `${HOME}/${vfs.base(path)}.${kind}`; let n = ''; while (taken.has(name + n)) n = Number(n) + 1; taken.add(name + n); return word(name + n); };
  const here = findRepo(S.hosts.notebook, S.shell.at(-1).cwd);
  const copies = gone.map(({ path, root, name }) => (root ? `${root === here ? '' : `\`cd ${word(root)}\` a `}\`git show ${word(`:${name}`)} > ${aside(path, 'pripravene')}\`` : `\`cp ${word(path)} ${aside(path, 'moje')}\``));
  const note = deleted ? `Máš rozepsané něco, co není v žádném commitu. Zkopíruj si to nejdřív stranou: ${copies.join(' a ')}. ${many ? `Příkazy ${commands} by ti to smazaly` : `Příkaz ${commands} by ti to smazal`}.${step.own && commands.includes(' > ') ? ' Jestli je to tvoje odpověď na tenhle krok, nech ji tak a pokračuj dalším příkazem.' : ''}`
    : `Něco máš připravené v jiné podobě, než je ve složce. Jestli z toho ještě něco chceš, zkopíruj si to napřed: ${copies.join(' a ')}. ${many ? 'Příkazy' : 'Příkaz'} ${commands} to nahradí tím, co je ve složce.`;
  return said ? `${note} ${said}` : note;
}
/** Rada po příkazu, který krok nesplnil. V editoru a uprostřed otázky mlčí. Napřed jde `dead`, tedy stav, ze kterého vede jen tlačítko, potom chyba, kterou Git vypsal, `tip` kroku a nakonec obecné věty, které o kroku nic nevědí. */
const advice = (S, step, output) => (S.mode ? null : lost(S, step) ?? step.dead?.(S) ?? misplaced(S, step) ?? guarded(S, step, locked(S, step, output) ?? doubled(S, output) ?? explain(output, ERRORS) ?? step.tip?.(S) ?? astray(S, step) ?? idle(S, output)));
/** Kroky, které počítají s repozitářem hry a s danou větví. */
const inGame = (branch, ...steps) => steps.map((step) => ({ repo: HRA, branch, ...step }));

// ---------------------------------------------------------------- lekce 1
const [README, MAP] = ['# Krypta\n\nTextová hra o hledání pokladu.\n', rows('1. Brána', '2. Chodba', '3. Knihovna')];
const [WIKI, SECRET] = [`${HOME}/wiki`, 'Tenhle soubor si nech pro sebe. Patří sem přístupy k serverům.'];
const PAGES = { 'navod.md': 'Hru spustíš příkazem ./krypta.', 'pravidla.md': 'Nadávky se trestají vyhozením.' };
/** Commity, kterými soubor do historie přišel. Víc jich je, když ho mezitím něco smazalo. */
const arrivals = (repo, name) => line(repo).filter(({ files, parents }) => get(files, name) && !parents.some((id) => get(filesAt(repo, id), name))).map(({ id }) => id);
const atOnce = (repo) => arrivals(repo, 'navod.md').some((id) => arrivals(repo, 'pravidla.md').includes(id));
const l1 = {
  id: 'prvni-repozitar', title: 'První repozitář', about: 'Založení repozitáře, připravené změny, commit a historie.',
  setup: 'Ve složce `~/hra` máš rozepsanou textovou hru, zatím dva soubory. Když si v nich něco pokazíš, nemáš se kam vrátit. To teď změníš.',
  world(seed) {
    const S = world(seed, { signed: false });
    S.hosts.notebook.fs[HRA] = vfs.dir('dev');
    put(S, `${HRA}/README.md`, README);
    put(S, `${HRA}/mapa.txt`, MAP);
    return S;
  },
  steps: [
    {
      id: 'podpis', title: 'Představ se Gitu', on: 'notebook',
      why: 'Git si ke každému uloženému stavu píše, kdo ho uložil. Řekneš mu to jednou a platí to pro všechny projekty na tomhle počítači. Nikam se tím nepřihlašuješ.',
      command: 'git config --global user.name "Alex Novák"\ngit config --global user.email alex@krypta.example\ngit config --global init.defaultBranch main',
      parts: [['--global', 'nastavení pro všechny tvoje repozitáře'], ['user.name', 'jméno autora, kvůli mezeře v uvozovkách'], ['user.email', 'jeho adresa'], ['init.defaultBranch', 'jak se má jmenovat první větev nového repozitáře; bez toho by to byla master']],
      check: (S) => { const [name, mail, branch] = ['user.name', 'user.email', 'init.defaultbranch'].map((key) => configured(S, key)); return Boolean(name && mail) && branch === 'main'; },
      shows: [], done: 'Git ví, kdo jsi',
      result: 'Git nic nevypsal. Když mlčí, povedlo se to. Uložené to je v souboru `~/.gitconfig`.',
      link: ['Pro Git: první nastavení', book('Úvod-První-nastavení-systému-Git', '_first_time')],
    },
    {
      id: 'zalozeni', title: 'Založ repozitář', on: 'notebook',
      why: 'Repozitář je složka, u které si Git pamatuje historii. Zakládá se přímo ve složce projektu a souborů, které v ní jsou, se nedotkne.',
      command: 'cd ~/hra\ngit init', parts: [['cd ~/hra', 'přejdi do složky projektu'], ['git init', 'založ repozitář tam, kde stojíš']],
      check: (S) => Boolean(at(S)), shows: ['Initialized empty Git repository in /home/dev/hra/.git/'], done: 've složce ~/hra je repozitář',
      result: 'Přibyla skrytá složka `.git` a v ní bude celá historie. Zatím v ní nic není, hru Git ještě neuložil. Kdybys `.git` smazal, přijdeš o historii, soubory zůstanou.',
      link: ['git init', doc('git-init')],
      tip: (S) => (at(S, HOME) ? 'Repozitář vznikl v domovské složce, ne ve hře. Přejdi do ní přes `cd ~/hra` a pusť `git init` znovu.' : null),
    },
    ...inGame(null, {
      id: 'stav', title: 'Zeptej se, co Git vidí', on: 'notebook',
      why: '`git status` je příkaz, který budeš psát nejčastěji. Řekne ti, kde stojíš, co se změnilo a co s tím jde dělat.',
      command: 'git status', parts: [['status', 'stav složky proti poslednímu uloženému stavu']],
      check: (S) => saw(S, 'status', 'Untracked files:', 'mapa.txt'), shows: ['No commits yet', 'Untracked files:', 'README.md', 'mapa.txt'], done: 'vidíš, že Git soubory zatím nesleduje',
      result: '`No commits yet`: ještě nic uloženého. Oba soubory jsou pod `Untracked files`, tedy nesledované. Git je vidí, ale sám od sebe je ukládat nezačne. V závorkách ti rovnou napovídá příkaz, který se zrovna hodí.',
      link: ['Pro Git: kontrola stavu souborů', book(RECORD, '_checking_status')],
      tip: (S) => (saw(S, 'status', 'new file:') ? 'Soubory už máš připravené, tenhle krok počítal s tím, že ještě ne. Jak je vyndat, napovídá výpis v závorce.' : null),
    }, {
      id: 'priprava', title: 'Vyber, co se má uložit', on: 'notebook',
      why: 'Ukládá se nadvakrát. Přes `git add` nejdřív vybereš, co do dalšího snímku patří, a teprve potom ho uložíš. Vybraným změnám se říká připravené, anglicky staged.',
      command: 'git add mapa.txt\ngit status', parts: [['git add', 'připrav soubor do dalšího snímku'], ['mapa.txt', 'který; může jich být víc za sebou']],
      check: (S) => Boolean(get(at(S)?.index ?? {}, 'mapa.txt')) && (saw(S, 'status', 'Changes to be committed:', 'mapa.txt') || Boolean(tip(at(S)))), shows: ['Changes to be committed:', 'new file:   mapa.txt', 'Untracked files:'], done: 'mapa.txt je mezi připravenými změnami',
      result: '`mapa.txt` je pod `Changes to be committed`, tedy připravený. `README.md` zůstal nesledovaný. Git si zapsal mapu, jaká byla v tu chvíli. Když ji ještě upravíš, musíš ji přidat znovu.',
      link: ['Pro Git: začátek sledování souborů', book(RECORD, '_tracking_files')],
    }, {
      id: 'commit', title: 'Ulož první snímek', on: 'notebook',
      why: 'Commit je snímek projektu, ke kterému se jde kdykoliv vrátit. Změní se v něm jen to, co máš připravené. Zpráva má říct, co a proč se změnilo, ať tomu za půl roku rozumíš i ty.',
      command: 'git commit -m "Založ mapu hry"', parts: [['commit', 'ulož připravené změny'], ['-m', 'zpráva hned v příkazu; bez ní by Git otevřel editor']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'mapa.txt'), shows: ['(root-commit)', '1 file changed, 3 insertions(+)'], done: 'mapa.txt je v prvním commitu',
      result: '`root-commit` je úplně první commit v repozitáři a znaky za ním jsou začátek jeho čísla. Přibyl jeden soubor se třemi řádky.',
      link: ['git commit: -m', option('git-commit', '-mmsg')],
    }, {
      id: 'druhy-commit', title: 'Ulož i druhý soubor', on: 'notebook',
      why: 'Každý commit má být jedna věc. Popis hry s mapou nesouvisí, takže dostane vlastní.',
      command: 'git add README.md\ngit commit -m "Přidej popis hry"', parts: [['git add README.md', 'připrav druhý soubor'], ['git commit', 'ulož ho jako nový snímek']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'README.md'), shows: ['1 file changed', 'create mode 100644 README.md'], done: 'v historii je i README.md',
      result: 'Druhý commit navazuje na první. `create mode 100644` znamená nový obyčejný soubor.',
      link: ['Pro Git: zapisování změn', book(RECORD, '_committing_changes')],
    }, {
      id: 'historie', title: 'Podívej se na historii', on: 'notebook',
      why: 'Všechno, co jsi uložil, je v historii od nejnovějšího.',
      command: 'git log', parts: [['log', 'vypíše commity, autora, datum a zprávu']],
      check: (S) => Boolean(at(S)) && saw(S, 'log', tip(at(S))?.slice(0, 7) ?? '?'), shows: ['commit ', 'Author: ', 'Date: ', '(HEAD -> main)'], done: 'víš, kdo co kdy uložil',
      result: 'Za slovem `commit` je celé číslo, 40 znaků spočítaných z obsahu, zprávy, autora, času a předchozího commitu. Proto historii nejde potichu přepsat, čísla by přestala sedět. `HEAD -> main` ukazuje, kde stojíš. Ve skutečném terminálu se delší výpis otevře na celou obrazovku: posouváš ho šipkami a zavřeš klávesou `q`.',
      link: ['Pro Git: zobrazení historie', book('Základy-práce-se-systémem-Git-Zobrazení-historie-revizí', '_viewing_history')],
    }),
    {
      id: 'sam', title: 'Teď sám: wiki týmu', on: 'notebook', place: WIKI,
      begin(S) {
        const said = clear(S, WIKI);
        put(S, `${WIKI}/navod.md`, `# Návod\n\n${PAGES['navod.md']}\n`);
        put(S, `${WIKI}/pravidla.md`, `# Pravidla\n\n${PAGES['pravidla.md']}\n`);
        put(S, `${WIKI}/hesla.txt`, `${SECRET}\n`);
        return said;
      },
      why: 'Ve složce `~/wiki` jsou soubory, které zatím nikdo nehlídá. Založ nad ní repozitář a ulož návod i pravidla, každý vlastním commitem. V `hesla.txt` jsou přístupy k serverům a ty do historie nesmí.',
      goals: [
        { text: 'Složka ~/wiki je repozitář a v posledním commitu jsou navod.md i pravidla.md.', check: (S) => Boolean(at(S, WIKI)) && Object.entries(PAGES).every(([name, text]) => has(saved(at(S, WIKI), name), text)) },
        { text: 'Každý z nich přišel do historie jiným commitem.', check: (S) => { const repo = at(S, WIKI); return Boolean(repo) && Object.keys(PAGES).every((name) => arrivals(repo, name).length) && !atOnce(repo); } },
        { text: 'hesla.txt leží dál ve složce, ale to, co v něm je, není mezi připravenými změnami ani v žádném commitu, který vypíše git log --all.', check: (S) => { const repo = at(S, WIKI); return Boolean(repo && tip(repo)) && has(disk(S, `${WIKI}/hesla.txt`), SECRET) && !holds(repo, repo.index, 'hesla.txt', SECRET) && !leaked(repo, 'hesla.txt', SECRET); } },
      ],
      help: [['cd ~/wiki', 'Do složky, o kterou jde.'], ['git init', 'Repozitář.'], ['git add navod.md', 'Jen návod.'], ['git commit -m "Přidej návod"', 'První commit.'], ['git add pravidla.md', 'Teď pravidla.'], ['git commit -m "Přidej pravidla"', 'Druhý commit.'], ['git status', 'Kontrola: nesledovaný zůstal jen hesla.txt.']],
      result: 'Umíš založit repozitář a vybrat, co do něj patří. Pozor dávej hlavně na hesla: co se jednou dostane do historie, to z ní další commit nevymaže.',
      link: ['Pro Git: základy a tři stavy souboru', book('Úvod-Základy-systému-Git', '_tři_stavy')],
      dead(S) {
        const repo = at(S, WIKI);
        const gone = Object.entries({ ...PAGES, 'hesla.txt': SECRET }).find(([name, text]) => !has(disk(S, `${WIKI}/${name}`), text) && !(repo && ever(repo, name, text)))?.[0];
        if (gone) return `V \`~/wiki/${gone}\` není, co tam bylo, a v žádném commitu to není taky. Vrátí to ${AGAIN}.`;
        if (repo && leaked(repo, 'hesla.txt', SECRET)) return `Hesla jsou v historii a další commit je z ní nevymaže, i kdybys soubor smazal. Vrátí to ${AGAIN}.`;
        return repo && atOnce(repo) ? `Návod i pravidla přišly jedním commitem a úkol chce každý zvlášť. Vrátí to ${AGAIN}.` : null;
      },
      tip: (S) => { const repo = at(S, WIKI); return repo && holds(repo, repo.index, 'hesla.txt', SECRET) ? `${get(repo.index, 'hesla.txt') ? '`hesla.txt` je' : 'To, co je v `hesla.txt`, je pod jiným jménem'} mezi připravenými změnami. Jak soubor odtamtud vyndat, napoví \`git status\`.` : null; },
    },
  ],
  summary: ['`git add` vybere, co se má uložit, `git commit` to uloží jako snímek se zprávou.', '`git status` řekne, kde stojíš a co dál, `git log` ukáže historii.', 'Hesla do repozitáře nepatří. Z historie se mažou těžko.'],
};

// ---------------------------------------------------------------- lekce 2
const [MAP_2, BEASTS] = [rows('1. Brána', '2. Dlouhá chodba', '3. Knihovna', '4. Sklep'), rows('Krysa', 'Kostlivec')];
/** Změnila se mapa tak, že z ní nic nezmizelo? Jak se bude chodba a sklep jmenovat, je na hráči. */
const grown = (text) => text !== MAP && keeps(text, '1. Brána', '3. Knihovna') && linesOf(text).length > 3;
const GROWN = `V mapě mají být čtyři místa: ${linesOf(MAP_2).map((one) => `„${one}“`).join(', ')}. Oprav ji v \`nano mapa.txt\``;
/** Co je v souboru připravené do commitu. Úprava po git add v tom není. */
const readied = (repo, name) => (repo && textOf(repo, get(repo.index, name))) ?? '';
const [WEB, FOUND] = [`${HOME}/web`, `${HOME}/nalez.txt`];
const PAGE = rows('<h1>Krypta</h1>', '<p>Textová hra pro jednoho hráče.</p>');
const DRAFT = `${PAGE}<p>Nově i ve dvou.</p>\n`;
const SHOTS = { 'nahled.tmp': 'Náhled 214, vykresleno za 0,8 s', 'stary.tmp': 'Náhled 198, vykresleno za 1,1 s' };
const WEB_HISTORY = [
  ['Založ web hry', { 'index.html': PAGE.replace('Textová hra', 'Hra'), 'server.conf': rows('port=7777', 'hracu=20') }, KUBA],
  ['Přidej novinky', { 'novinky.txt': rows('Vyšla verze 1.0.') }],
  ['Uprav úvodní text', { 'index.html': PAGE, 'server.conf': rows('port=7778', 'hracu=20') }, KUBA],
  ['Doplň datum vydání', { 'novinky.txt': rows('Vyšla verze 1.0.', 'Verze 1.1 vyjde v březnu.') }],
  ['Zvyš počet hráčů', { 'server.conf': rows('port=7778', 'hracu=50') }, KUBA],
];
/** Commity, jejichž číslo nebo jeho začátek hráč do souboru zapsal. */
const noted = (S, repo, path) => [...new Set((disk(S, path).toLowerCase().match(/\b[0-9a-f]{4,40}\b/g) ?? []).flatMap((word) => Object.keys(repo.objects).filter((id) => id.startsWith(word) && commitAt(repo, id))))];
const l2 = {
  id: 'co-se-zmenilo', title: 'Co se změnilo', about: 'Rozdíly před commitem i po něm, starší commity a soubory, které Git nemá vidět.',
  setup: 'Hra už repozitář má a terminál stojí v její složce `~/hra`. Teď ji upravíš a naučíš se číst, co přesně se změnilo.',
  world(seed) { const S = world(seed, { at: HRA }); project(S, HRA, [['Založ mapu hry', { 'mapa.txt': MAP }], ['Přidej popis hry', { 'README.md': README }]]); put(S, `${HRA}/ladeni.log`, 'Hra spuštěna.\nHra ukončena.\n'); return S; },
  steps: [
    ...inGame(null, {
      id: 'uprava', title: 'Uprav mapu', on: 'notebook',
      why: 'U souborů, které už sleduje, si Git změny všimne sám, hlásit mu ji nemusíš. Uprav mapu a zeptej se na stav.',
      command: 'nano mapa.txt\ngit status', parts: [['nano', 'editor v terminálu'], ['git status', 'co se od posledního commitu změnilo']],
      then: ['V editoru změň druhý řádek a přidej čtvrtý, celý soubor má vypadat jako níž.'], begin: writing, file: ['~/hra/mapa.txt', MAP_2],
      check: (S) => Boolean(at(S)) && grown(disk(S, `${HRA}/mapa.txt`)) && saw(S, 'status', 'modified:   mapa.txt'), shows: ['Changes not staged for commit:', 'modified:   mapa.txt', 'ladeni.log'], done: 'Git hlásí, že mapa.txt je jiná',
      result: '`modified` je sledovaný soubor, který se liší od posledního commitu, a `not staged` znamená, že změna ještě není připravená. `ladeni.log` si píše sama hra, k tomu se dostaneš.',
      link: ['Pro Git: kontrola stavu souborů', book(RECORD, '_checking_status')],
      tip: (S) => (disk(S, `${HRA}/mapa.txt`) !== MAP && !grown(disk(S, `${HRA}/mapa.txt`)) ? `${GROWN}.` : null),
    }, {
      id: 'rozdil', title: 'Podívej se na rozdíl', on: 'notebook',
      why: 'Status řekne, který soubor se změnil. Co přesně je v něm jinak, ukáže `git diff`.',
      command: 'git diff', parts: [['diff', 'rozdíl mezi tím, co je ve složce, a tím, co je připravené nebo uložené']],
      check: (S) => /^\+(?!\+\+)/m.test(told(S, 'diff')), shows: ['--- a/mapa.txt', '+++ b/mapa.txt', '-2. Chodba', '+2. Dlouhá chodba', '+4. Sklep', '@@ -1,3 +1,4 @@'], done: 'vidíš, které řádky zmizely a které přibyly',
      result: 'Řádky s `-` zmizely, řádky s `+` přibyly, zbytek je okolí pro orientaci. Změněný řádek je tu dvakrát, starý a nový. `@@ -1,3 +1,4 @@` říká, o které místo jde: předtím tři řádky od prvního, teď čtyři.',
      link: ['git diff: příklady', doc('git-diff', '_examples')],
      tip: (S) => (/^\s*git diff\b/.test(S.history.at(-1) ?? '') && !told(S, 'diff') ? 'Prázdný výpis znamená, že ve sledovaných souborech nic nepřipraveného nemáš. Uprav mapu ještě jednou a pusť `git diff` znovu.' : null),
    }, {
      id: 'pripravene', title: 'Zkontroluj, co půjde do commitu', on: 'notebook',
      why: 'Jakmile změnu připravíš, `git diff` ztichne. Porovnává složku s připravenými změnami a ty jsou teď stejné. Připravené proti poslednímu commitu ukáže volba `--staged`.',
      command: 'git add mapa.txt\ngit diff\ngit diff --staged', parts: [['git diff', 'co ještě není připravené'], ['--staged', 'co připravené je, tedy co půjde do commitu']],
      check: (S) => /^\+(?!\+\+)/m.test(told(S, 'diff --staged')) && (grown(readied(at(S), 'mapa.txt')) || grown(saved(at(S), 'mapa.txt'))), shows: ['+4. Sklep'], done: 'vidíš přesně to, co se uloží',
      result: 'První `git diff` nevypsal nic, druhý ukázal celou změnu. Tohle si projdi před každým commitem, zabere to pár vteřin a najdeš, co tam nemá být.',
      link: ['Pro Git: připravené a nepřipravené změny', book(RECORD, '_git_diff_staged')],
      tip: (S) => (![MAP, ''].includes(readied(at(S), 'mapa.txt')) && !grown(readied(at(S), 'mapa.txt')) ? `${GROWN}, přidej ji znovu přes \`git add mapa.txt\` a pusť \`git diff --staged\`.` : null),
    }, {
      id: 'ulozeni', title: 'Ulož změnu', on: 'notebook',
      why: 'Víš, co ukládáš, tak to ulož.',
      command: 'git commit -m "Přidej sklep a prodluž chodbu"', parts: [['-m', 'zpráva, která říká, co se změnilo']],
      check: (S) => Boolean(at(S)) && grown(saved(at(S), 'mapa.txt')), shows: ['1 file changed, 2 insertions(+), 1 deletion(-)'], done: 'nová mapa je v commitu',
      result: '`2 insertions, 1 deletion` sedí s tím, co jsi viděl v rozdílu: dva řádky přibyly, jeden zmizel.',
      link: ['git commit', doc('git-commit')],
      tip: (S) => (![MAP, ''].includes(saved(at(S), 'mapa.txt')) ? `${GROWN} a ulož přes \`git commit -am "Oprav mapu"\`.` : null),
    }, {
      id: 'strucne', title: 'Projdi historii stručně', on: 'notebook',
      why: 'Celý `git log` je u většího projektu na několik obrazovek. Na hledání stačí jeden řádek na commit.',
      command: 'git log --oneline', parts: [['--oneline', 'krátké číslo a zpráva']],
      check: (S) => Boolean(at(S)) && saw(S, 'log', tip(at(S))?.slice(0, 7) ?? '?'), shows: [/^[0-9a-f]{7} \(HEAD -> main\) /m], done: 'máš celou historii na třech řádcích',
      result: 'Vlevo je začátek čísla commitu. Celé psát nemusíš, Git pozná commit i podle prvních pár znaků.',
      link: ['git log: --oneline', option('git-log', '--oneline')],
    }, {
      id: 'jeden-commit', title: 'Otevři starší commit', on: 'notebook',
      why: 'Commit otevřeš přes `git show`. Bez dalšího ukáže ten poslední, `HEAD~1` je ten před ním. Stejně dobře funguje číslo z předchozího výpisu.',
      command: 'git show HEAD~1', parts: [['HEAD', 'commit, na kterém stojíš'], ['~1', 'o jeden zpátky']],
      check: (S) => saw(S, 'show', 'Author:', 'diff --git'), shows: ['Přidej popis hry', 'new file mode 100644', '+# Krypta'], done: 'víš, co přesně commit změnil',
      result: 'Nahoře je autor, datum a zpráva, pod nimi rozdíl proti předchozímu commitu. `/dev/null` místo starého jména znamená, že soubor předtím nebyl.',
      link: ['git show', doc('git-show')],
    }, {
      id: 'neviditelne', title: 'Schovej, co do historie nepatří', on: 'notebook',
      why: 'Log se mění při každém spuštění hry a nikoho nezajímá. Do souboru `.gitignore` napíšeš, co má Git přecházet. Hvězdička zastupuje cokoliv, takže `*.log` platí pro všechny logy.',
      command: 'nano .gitignore\ngit status', parts: [['.gitignore', 'seznam souborů, které Git nemá nabízet; tečka na začátku je součást jména']],
      then: ['Soubor zatím neexistuje, editor ho založí. Napiš do něj jediný řádek.'], begin: writing, file: ['~/hra/.gitignore', '*.log\n'],
      check: (S) => Boolean(at(S)) && work(S, HRA).ignored('ladeni.log') && (saw(S, 'status', '.gitignore') || filled(at(S), '.gitignore')), shows: ['.gitignore', (S, output) => !output.includes('ladeni.log')], done: 'git status o ladeni.log mlčí',
      result: '`ladeni.log` ze seznamu zmizel, i když ve složce dál je. Místo něj tu je `.gitignore`. Na soubory, které už Git sleduje, ale pravidlo neplatí.',
      link: ['gitignore: jak se pravidla píšou', doc('gitignore', '_pattern_format')],
    }, {
      id: 'ulozene-pravidlo', title: 'Ulož pravidlo pro všechny', on: 'notebook',
      why: '`.gitignore` patří do historie jako každý jiný soubor, ať platí i pro kolegy. Tečka za `git add` znamená všechno v téhle složce. Dřív by přidala i log, teď ho Git přeskočí.',
      command: 'git add .\ngit commit -m "Neukládej logy"', parts: [['git add .', 'připrav všechno nové a změněné v téhle složce']],
      check: (S) => Boolean(at(S)) && filled(at(S), '.gitignore') && !get(filesAt(at(S), tip(at(S))), 'ladeni.log'), shows: ['create mode 100644 .gitignore'], done: '.gitignore je v historii a log ne',
      tip: (S) => (get(at(S)?.index ?? {}, 'ladeni.log') ? '`ladeni.log` jsi předtím přidal i s ostatními. Git ho teď sleduje a na takový soubor pravidlo neplatí. Vyndej ho, ve složce zůstane: `git rm --cached ladeni.log`. Potom ulož `git commit -m "Přestaň sledovat log"`.' : null),
      result: 'Commit změnil jen `.gitignore`, log v něm není. `git add .` je pohodlné, ale vždycky po něm zkontroluj `git status`.',
      link: ['git add: co všechno přidá', doc('git-add')],
    }),
    {
      id: 'sam', title: 'Teď sám: kdo změnil port', on: 'notebook', repo: WEB,
      begin(S) {
        const said = project(S, WEB, WEB_HISTORY);
        put(S, `${WEB}/index.html`, DRAFT);
        for (const [name, text] of Object.entries(SHOTS)) put(S, `${WEB}/${name}`, `${text}\n`);
        return said;
      },
      why: 'Hráči se nepřipojí, protože v `server.conf` někdo změnil port ze 7777 na 7778 a do zprávy to nenapsal. V `~/web` najdi commit, který to udělal, a jeho číslo zapiš do `~/nalez.txt`. Rozepsanou úvodní stránku ulož. Náhledy `.tmp` do historie nepatří a `git status` je nemá ani nabízet.',
      goals: [
        { text: 'V ~/nalez.txt je číslo commitu, který změnil port, a žádného jiného.', check: (S) => { const repo = at(S, WEB); const ids = repo ? noted(S, repo, FOUND) : []; return ids.length === 1 && ids[0] === named(repo, 'Uprav úvodní text'); } },
        { text: 'Rozepsaný index.html je v commitu.', check: (S) => keeps(saved(at(S, WEB), 'index.html'), ...linesOf(DRAFT)) },
        { text: 'Oba soubory .tmp jsou dál ve složce, nejsou v žádném commitu, který vypíše git log --all, a git status hlásí, že není co uložit.', check: (S) => { const repo = at(S, WEB); return Boolean(repo) && Object.entries(SHOTS).every(([name, text]) => has(disk(S, `${WEB}/${name}`), text) && !leaked(repo, name, text)) && tidy(S, WEB); } },
      ],
      help: [
        ['cd ~/web', 'Do složky webu.'], ['git log --oneline', 'Pět commitů, o portu žádný nemluví.'], ['git show HEAD~2', 'Commit „Uprav úvodní text“ sáhl i na `server.conf`.'], ['git log --oneline | head -n 3 | tail -n 1 > ~/nalez.txt', 'Třetí řádek historie je tenhle commit, i s číslem.'],
        ["echo '*.tmp' > .gitignore", 'Náhledy má Git přecházet.'], ['git add .', 'Připrav stránku i pravidlo.'], ['git commit -m "Doplň úvod a neukládej náhledy"', 'Ulož je.'], ['git status', 'Kontrola: není co uložit.'],
      ],
      result: 'Historie ti řekla, kdo, kdy a čím port změnil, i když se to v žádné zprávě nepsalo. Proto se vyplatí commity malé a s poctivou zprávou.',
      link: ['Pro Git: omezení výstupu logu', book('Základy-práce-se-systémem-Git-Zobrazení-historie-revizí', '_omezení_výstupu_logu')],
      dead(S) {
        const repo = at(S, WEB);
        if (Object.entries(SHOTS).some(([name, text]) => leaked(repo, name, text))) return `Náhled \`.tmp\` je v historii a další commit ho z ní nevymaže. Vrátí to ${AGAIN}.`;
        if (Object.entries(SHOTS).some(([name, text]) => !has(disk(S, `${WEB}/${name}`), text))) return `Náhled \`.tmp\` ze složky zmizel a měl v ní zůstat. Vrátí ho ${AGAIN}.`;
        return keeps(disk(S, `${WEB}/index.html`), ...linesOf(DRAFT)) || ever(repo, 'index.html', '<p>Nově i ve dvou.</p>') ? null : `Rozepsaná úvodní stránka je pryč a v žádném commitu nebyla. Vrátí ji ${AGAIN}.`;
      },
      tip(S) {
        const repo = at(S, WEB);
        const ids = noted(S, repo, FOUND);
        if (Object.keys(SHOTS).some((name) => get(repo.index, name))) return 'Náhled `.tmp` je mezi připravenými změnami a tam nepatří. Jak ho vyndat, napoví `git status`.';
        if (!there(S, FOUND)) { const other = [WEB, HRA].find((path) => there(S, `${path}/nalez.txt`)); if (other) return `\`nalez.txt\` máš v \`${other.replace(HOME, '~')}\`, patří ale do domovské složky: \`~/nalez.txt\`.`; }
        if (disk(S, FOUND).trim() && !ids.length) return 'V `~/nalez.txt` není číslo žádného commitu z `~/web`. Je v `git log --oneline` na začátku řádku, v `git show` hned za slovem `commit`.';
        if (ids.length > 1) return 'V `~/nalez.txt` je víc čísel commitů. Nech tam jen to, které změnilo port.';
        return ids.length && ids[0] !== named(repo, 'Uprav úvodní text') ? 'Commit v `~/nalez.txt` port nezměnil. Otevři si ho přes `git show` a hledej v něm `-port=7777`.' : null;
      },
    },
  ],
  summary: ['`git diff` ukáže, co ještě není připravené, `git diff --staged` to, co půjde do commitu.', '`git log --oneline` je přehled, `git show` otevře jeden commit i s rozdílem.', 'Co do historie nepatří, zapiš do `.gitignore`. Na soubory, které Git už sleduje, neplatí.'],
};

// ---------------------------------------------------------------- lekce 3
const GAME_3 = [['Založ mapu hry', { 'mapa.txt': MAP, 'README.md': README }], ['Přidej příšery', { 'prisery.txt': BEASTS }], ['Přidej sklep a prodluž chodbu', { 'mapa.txt': MAP_2 }]];
const TOWER = '5. Věž';
/** Rada, když v souboru chybí, co v něm předtím bylo. Skoro vždycky za to může `>` místo `>>`. */
function shrunk(S, name, text, ...lines) {
  const gone = lines.filter((one) => !has(text, one));
  return gone.length ? `V \`${name}\` chybí ${gone.map((one) => `„${one}“`).join(', ')}, nejspíš jsi napsal \`>\` místo \`>>\`. Doplň to v \`nano ${name}\`${at(S) && disk(S, `${HRA}/${name}`) === saved(at(S), name) ? ' a ulož dalším commitem' : ''}.` : null;
}
/** Rada, když by se do commitu nedostalo, co je v souboru teď: buď ho hráč nepřipravil, nebo ho po git add ještě upravil. */
const stale = (S, name) => (readied(at(S), name) === disk(S, `${HRA}/${name}`) ? null : `Poslední úprava v \`${name}\` není připravená, do commitu by se nedostala. Přidej ji: \`git add ${name}\`.`);
const [BOT, HINT, PRIVATE] = [`${HOME}/bot`, 'Zastavíš ho klávesami Ctrl+C.', 'Poznámky ke službám, nikam neposílat.'];
const [BOT_CONF, BOT_RULES, BOT_GUIDE] = [rows('kanal=obecny', 'prodleva=5'), rows('Bot mluví jen v kanálu obecny.', 'Na nadávky neodpovídá.'), rows('Bota spustíš příkazem ./bot.')];
const BOT_HISTORY = [
  ['Založ bota', { 'bot.conf': BOT_CONF, 'pravidla.txt': BOT_RULES }, KUBA], ['Zrychli odpovědi', { 'bot.conf': BOT_CONF.replace('=5', '=0') }, KUBA], ['Přidej návod', { 'navod.txt': BOT_GUIDE }],
];
/** Obsah souboru o jeden commit zpátky. */
const before = (repo, name) => textOf(repo, get(filesAt(repo, commitAt(repo, tip(repo))?.parents[0]), name)) ?? '';
/** Číslo revertu z deníku. Najde ho i potom, co ho hráč z větve vyhodil. */
const undone = (S) => at(S)?.log.find(({ id }) => commitAt(at(S), id)?.msg.startsWith('Revert'))?.id;
const goBack = (S, then) => `Vrať se k revertu přes jeho číslo z \`git reflog\`: \`git reset --hard ${undone(S).slice(0, 7)}\`. Potom pusť ${then}.`;
/** Je věž někde v historii větve, i když v posledním commitu být nemusí? */
const towerIn = (repo) => line(repo).some(({ files }) => has(textOf(repo, get(files, 'mapa.txt')) ?? '', TOWER));
const l3 = {
  id: 'vraceni', title: 'Vracení změn', about: 'Zahozená úprava, vyndání z připravených, revert, nebezpečný reset --hard a záchrana přes reflog.',
  setup: 'Terminál stojí v `~/hra` a historie má tři commity. V téhle lekci budeš schválně dělat chyby a každou jinak vrátíš. Záleží na tom, jak daleko se chyba dostala.',
  world(seed) { const S = world(seed, { at: HRA }); project(S, HRA, GAME_3); put(S, `${HRA}/poznamky.txt`, 'Jen pro mě: poklad dát až do sklepa.\n'); return S; },
  steps: [
    ...inGame(null, {
      id: 'omyl', title: 'Přepiš si mapu omylem', on: 'notebook',
      why: 'Na konec mapy chceš připsat věž. Místo `>>` ale napíšeš jen `>` a to celý soubor přepíše. Udělej tu chybu schválně.',
      command: `echo "${TOWER}" > mapa.txt\ngit diff`, parts: [['>', 'zapíše do souboru od začátku a původní obsah zahodí'], ['git diff', 'co se proti připravenému stavu změnilo']],
      check: (S) => Boolean(at(S)) && !has(disk(S, `${HRA}/mapa.txt`), '1. Brána') && saw(S, 'diff', '-1. Brána'), shows: ['-1. Brána', '-4. Sklep', `+${TOWER}`], done: 'z mapy zbyl jediný řádek',
      result: 'Celá mapa je v rozdílu s mínusem. Ve složce už není, ale v posledním commitu pořád ano.',
      link: ['git diff', doc('git-diff')],
    }, {
      id: 'zahozeni', title: 'Vrať soubor, jaký byl', on: 'notebook',
      why: '`git restore` přepíše soubor ve složce podobou, kterou má Git připravenou. Nic připraveného teď nemáš, takže to je ta z posledního commitu.',
      command: 'git restore mapa.txt\ncat mapa.txt', parts: [['restore', 'zahoď nepřipravené změny v souboru']],
      check: (S) => Boolean(at(S)) && disk(S, `${HRA}/mapa.txt`) === MAP_2 && read(S, `${HRA}/mapa.txt`, '1. Brána', '4. Sklep'), shows: ['1. Brána', '4. Sklep'], done: 'mapa je zase celá',
      tip: (S) => (at(S) && readied(at(S), 'mapa.txt') !== saved(at(S), 'mapa.txt') ? 'Úprava je připravená a `git restore` bere soubor právě odtamtud. Nejdřív ji vyndej: `git restore --staged mapa.txt`. Potom pusť příkazy kroku znovu.' : null),
      result: 'Mapa je zpátky. Tvoje úprava naopak zmizela a nevrátí ji nic, protože v Gitu nikdy nebyla. Než pustíš `git restore`, podívej se přes `git diff`, co zahazuješ.',
      link: ['git restore', doc('git-restore')],
    }, {
      id: 'moc', title: 'Připrav omylem moc', on: 'notebook',
      why: 'Teď správně, s dvěma zobáčky. Potom připravíš všechno najednou a tím uděláš další častou chybu.',
      command: `echo "${TOWER}" >> mapa.txt\ngit add .\ngit status`, parts: [['>>', 'připíše na konec, zbytek souboru nechá'], ['git add .', 'připraví úplně všechno, co Git ve složce vidí']],
      check: (S) => Boolean(get(at(S)?.index ?? {}, 'poznamky.txt')) && [disk(S, `${HRA}/mapa.txt`), readied(at(S), 'mapa.txt')].every((text) => keeps(text, ...linesOf(MAP_2), TOWER)) && saw(S, 'status', 'new file:   poznamky.txt'), shows: ['modified:   mapa.txt', 'new file:   poznamky.txt'], done: 'připravené jsou i soukromé poznámky',
      result: 'S mapou se připravily i `poznamky.txt`, které jsou jen tvoje. Kdybys teď pustil commit, zůstanou v historii a s prvním odesláním na server je uvidí všichni. Od toho je `git status` před commitem.',
      link: ['git add', doc('git-add')],
      tip: (S) => shrunk(S, 'mapa.txt', disk(S, `${HRA}/mapa.txt`), ...linesOf(MAP_2), TOWER) ?? (get(at(S)?.index ?? {}, 'poznamky.txt') ? stale(S, 'mapa.txt') : null),
    }, {
      id: 'vyndani', title: 'Vyndej soubor z připravených', on: 'notebook',
      why: 'S volbou `--staged` mění `git restore` jen seznam připravených změn. Na soubor ve složce nesáhne.',
      command: 'git restore --staged poznamky.txt\ngit status', parts: [['--staged', 'vrať zpátky jen přípravu, ne soubor']],
      check: (S) => Boolean(at(S)) && !get(at(S).index, 'poznamky.txt') && there(S, `${HRA}/poznamky.txt`) && saw(S, 'status', 'Untracked files:', 'poznamky.txt'), shows: ['modified:   mapa.txt', 'Untracked files:', 'poznamky.txt'], done: 'poznámky jsou zase nesledované a připravená je jen mapa',
      result: '`poznamky.txt` jsou zpátky mezi nesledovanými a na disku se jim nic nestalo. Mapa zůstala připravená.',
      link: ['git restore: --staged', option('git-restore', '--staged')],
      tip: (S) => (!there(S, `${HRA}/poznamky.txt`) ? 'Soubor `poznamky.txt` zmizel z disku a další kroky s ním počítají. Lekci vrátí tlačítko „Od začátku“.' : null),
    }, {
      id: 'vez', title: 'Ulož věž', on: 'notebook',
      why: 'Připravené je přesně to, co má být.',
      command: 'git commit -m "Přidej věž"', parts: [['commit', 'ulož připravené změny, tedy jen mapu']],
      check: (S) => Boolean(at(S)) && keeps(saved(at(S), 'mapa.txt'), ...linesOf(MAP_2), TOWER) && before(at(S), 'mapa.txt') === MAP_2, shows: ['1 file changed, 1 insertion(+)'], done: 'věž je v historii',
      result: 'Commit má jediný soubor. Teď se ukáže, že hra s věží padá.',
      link: ['git commit', doc('git-commit')],
      tip(S) {
        const [repo, map] = [at(S), disk(S, `${HRA}/mapa.txt`)];
        const start = named(repo, GAME_3.at(-1)[0], ME);
        if (start && saved(repo, 'mapa.txt') !== MAP_2) return `Tenhle commit mapu neuložil celou a další krok ho potřebuje v pořádku. Vezmi ho zpátky, soubory ti zůstanou: \`git reset --soft ${start.slice(0, 7)}\`. Potom mapu oprav v \`nano mapa.txt\`, přidej ji přes \`git add mapa.txt\` a ulož znovu.`;
        return shrunk(S, 'mapa.txt', map, ...linesOf(MAP_2)) ?? (has(map, TOWER) ? stale(S, 'mapa.txt') : `V mapě věž není. Připiš ji: \`echo "${TOWER}" >> mapa.txt\` a přidej přes \`git add mapa.txt\`.`);
      },
    }, {
      id: 'revert', title: 'Zruš commit dalším commitem', on: 'notebook',
      why: 'Commit, který už mají i ostatní, se z historie nevyhazuje. Přidá se k němu druhý, který udělá pravý opak. Říká se tomu revert a je to bezpečná cesta vždycky.',
      command: 'git revert --no-edit HEAD\ngit log --oneline', parts: [['HEAD', 'který commit zrušit; jde napsat i číslo staršího'], ['--no-edit', 'nech zprávu, kterou Git navrhne, a neotvírej editor']],
      check: (S) => Boolean(at(S)) && towerIn(at(S)) && saved(at(S), 'mapa.txt') === MAP_2 && saw(S, 'log', 'Revert "'), shows: ['Revert "Přidej věž"', 'Přidej věž'], done: 'věž z mapy zmizela, ale v historii jsou oba commity',
      result: 'Mapa je bez věže a v historii vidíš obojí: co se přidalo i že se to zrušilo. Kdo si historii stáhne, dostane opravu jako každou jinou změnu.',
      link: ['git revert', doc('git-revert')],
    }, {
      id: 'tvrde', title: 'Vyhoď commit z větve', on: 'notebook',
      why: 'Rozmyslel ses, věž opravíš, takže revert nechceš. Nikdo ho ještě nemá a jen takový commit smíš z větve vyhodit. Dělá to `git reset --hard`. Předtím do mapy něco rozepiš, ať uvidíš i to nebezpečné.',
      command: 'echo "6. Půda" >> mapa.txt\ngit reset --hard HEAD~1\ncat mapa.txt', parts: [['reset', 'postav větev na jiný commit'], ['--hard', 'a podle něj přepiš i soubory ve složce'], ['HEAD~1', 'o jeden commit zpátky']],
      check: (S) => { const repo = at(S); return Boolean(repo) && has(saved(repo, 'mapa.txt'), TOWER) && repo.log.some(({ id }) => !contains(repo, tip(repo), id) && commitAt(repo, id).msg.startsWith('Revert')) && disk(S, `${HRA}/mapa.txt`) === saved(repo, 'mapa.txt') && read(S, `${HRA}/mapa.txt`, TOWER); }, shows: [TOWER, (S, output) => !output.includes('6. Půda')], done: 'větev stojí zase na věži a revert v ní není',
      result: 'Věž je zpátky a revert z větve zmizel. S ním ale zmizela i rozepsaná půda. To je na `reset --hard` to nebezpečné: neuložené změny ve sledovaných souborech zahodí a na nic se neptá.',
      link: ['git reset: --hard', option('git-reset', '--hard')],
      tip: (S) => (Boolean(at(S)) && !towerIn(at(S)) && undone(S) ? `Vrátil ses moc daleko, commit s věží ve větvi není. ${goBack(S, 'příkazy kroku znovu')}` : at(S) && tip(at(S)) === undone(S) && /reset --hard/.test(S.history.slice(-2).join()) ? 'Stojíš na revertu, věž je ještě o jeden commit zpátky. Pusť příkazy kroku znovu.' : null),
    }, {
      id: 'denik', title: 'Najdi vyhozený commit', on: 'notebook',
      why: 'Commit vyhozený z větve hned nezmizí. Git si na tvém počítači píše deník, kde všude jsi stál, a říká mu reflog.',
      command: 'git reflog', parts: [['reflog', 'kudy jsi šel, od posledního kroku']],
      check: (S) => saw(S, 'reflog', 'HEAD@{1}', 'revert: '), shows: ['HEAD@{0}: reset: moving to HEAD~1', 'HEAD@{1}: revert: Revert "Přidej věž"'], done: 'víš, kde vyhozený commit je',
      result: '`HEAD@{0}` je místo, kde stojíš teď, `HEAD@{1}` to před resetem, tedy vyhozený revert. Deník se nikam neposílá a staré záznamy Git po čase uklízí.',
      link: ['git reflog', doc('git-reflog')],
    }, {
      id: 'navrat', title: 'Vrať se k němu', on: 'notebook',
      why: 'Revert byl nakonec lepší nápad. Stejným příkazem se k němu vrátíš, jen místo `HEAD~1` napíšeš místo z deníku.',
      command: 'git reset --hard HEAD@{1}\ngit log --oneline', parts: [['HEAD@{1}', 'kde jsi stál před posledním krokem; jde napsat i číslo z reflogu']],
      check: (S) => Boolean(at(S)) && commitAt(at(S), tip(at(S)))?.msg.startsWith('Revert') === true && saved(at(S), 'mapa.txt') === MAP_2 && saw(S, 'log', 'Revert'), shows: ['Revert "Přidej věž"'], done: 'revert je zpátky ve větvi',
      tip: (S) => (undone(S) && /\breset\b/.test(S.history.slice(-2).join('\n')) && at(S).log[0].id !== undone(S) ? `Revert je v deníku jinde, od vyhození ses už pohnul. ${goBack(S, '`git log --oneline`')}` : null),
      result: 'Vyhozený commit je zachráněný. Půdu ti ale nevrátí ani reflog, protože v žádném commitu nebyla. Co jednou uložíš, o to přijdeš těžko. Co neuložíš, to nezachrání nikdo.',
      link: ['gitrevisions: zápis HEAD@{1}', doc('gitrevisions', 'Documentation/gitrevisions.txt-emltrefnamegtltngtemegemmaster1em')],
    }),
    {
      id: 'sam', title: 'Teď sám: tři chyby najednou', on: 'notebook', repo: BOT,
      begin(S) {
        const said = project(S, BOT, BOT_HISTORY);
        put(S, `${BOT}/pravidla.txt`, 'asdf\n');
        put(S, `${BOT}/navod.txt`, `${BOT_GUIDE}${HINT}\n`);
        put(S, `${BOT}/tajne.txt`, `${PRIVATE}\n`);
        const repo = at(S, BOT);
        repo.index['tajne.txt'] = { id: saveText(repo, disk(S, `${BOT}/tajne.txt`)), x: false };
        return said;
      },
      why: 'Bot v `~/bot` po commitu „Zrychli odpovědi“ zahltil kanál. Kolegové ten commit už mají, takže z historie zmizet nesmí, jen se musí zrušit. Někdo ti taky omylem přepsal `pravidla.txt` a `tajne.txt` je připravený do commitu, kam nepatří. V `navod.txt` máš rozepsanou větu a o tu nechceš přijít.',
      goals: [
        { text: 'V posledním commitu má bot.conf zase kanál obecny a jedinou prodlevu 5 a commit „Zrychli odpovědi“ v historii zůstal.', check: (S) => { const repo = at(S, BOT); const conf = saved(repo, 'bot.conf'); return !torn(conf) && only(conf, /^kanal ?=/i, 'kanal=obecny') && only(conf, /^prodleva ?=/i, 'prodleva=5') && contains(repo, tip(repo), named(repo, 'Zrychli odpovědi')) && contains(repo, tip(repo), named(repo, 'Přidej návod', ME)); } },
        { text: 'pravidla.txt jsou ve složce i v posledním commitu v původním znění.', check: (S) => disk(S, `${BOT}/pravidla.txt`) === BOT_RULES && saved(at(S, BOT), 'pravidla.txt') === BOT_RULES },
        { text: 'tajne.txt leží dál ve složce, ale to, co v něm je, není připravené ani v žádném commitu, který vypíše git log --all.', check: (S) => { const repo = at(S, BOT); return Boolean(repo) && has(disk(S, `${BOT}/tajne.txt`), PRIVATE) && !holds(repo, repo.index, 'tajne.txt', PRIVATE) && !leaked(repo, 'tajne.txt', PRIVATE); } },
        { text: 'Rozepsaná věta v navod.txt je dál ve složce.', check: (S) => has(disk(S, `${BOT}/navod.txt`), HINT) },
      ],
      help: [['cd ~/bot', 'Do složky bota.'], ['git status', 'Tajné je připravené, pravidla a návod jsou změněné.'], ['git restore --staged tajne.txt', 'Vyndej ho z připravených, soubor zůstane.'], ['git restore pravidla.txt', 'Jen pravidla, na návod nesahej.'], ['git log --oneline', '„Zrychli odpovědi“ je druhý odshora, tedy HEAD~1.'], ['git revert --no-edit HEAD~1', 'Zruš ho novým commitem.'], ['cat bot.conf', 'Kontrola: prodleva je zase 5.']],
      result: 'Každá chyba chtěla jiný nástroj: `restore` na soubor ve složce, `restore --staged` na připravené změny, `revert` na commit. Kdybys sáhl po `reset --hard`, přišel bys o rozepsanou větu a `tajne.txt` by zmizel i ze složky.',
      link: ['git: čím se liší reset, restore a revert', doc('git', '_reset_restore_and_revert')],
      dead(S) {
        const repo = at(S, BOT);
        if (!has(disk(S, `${BOT}/navod.txt`), HINT) && !ever(repo, 'navod.txt', HINT)) return 'Rozepsaná věta z `navod.txt` je pryč a v žádném commitu nebyla. Vrátí ji jen tlačítko „Začít úkol znovu“.';
        if (!has(disk(S, `${BOT}/tajne.txt`), PRIVATE)) return '`tajne.txt` ve složce není, nebo v něm chybí, co tam bylo. Vrátí ho tlačítko „Začít úkol znovu“.';
        if (leaked(repo, 'tajne.txt', PRIVATE)) return '`tajne.txt` je v historii a další commit ho z ní nevymaže. Vezmi to znovu tlačítkem „Začít úkol znovu“.';
        return contains(repo, tip(repo), named(repo, 'Zrychli odpovědi')) ? null : 'Commit „Zrychli odpovědi“ z větve zmizel, a to neměl. Kde byl, řekne `git reflog`. Jistější je tlačítko „Začít úkol znovu“.';
      },
      tip: (S) => { const repo = at(S, BOT); return !get(repo.index, 'tajne.txt') && holds(repo, repo.index, 'tajne.txt', PRIVATE) ? 'To, co je v `tajne.txt`, je mezi připravenými změnami pod jiným jménem. Jak soubor odtamtud vyndat, napoví `git status`.' : null; },
    },
  ],
  summary: ['Změna ve složce: `git restore`. Připravená změna: `git restore --staged`. Hotový commit: `git revert`.', '`git reset --hard` přepisuje historii i složku. Jen na commity, které nikdo jiný nemá, a jen když nemáš nic rozepsané.', 'Vyhozený commit najdeš v `git reflog`. Práci, která v žádném commitu nebyla, v něm nenajdeš.'],
};

// ---------------------------------------------------------------- lekce 4
/** Je v commitu `other` všechno, co v `main`? U souboru `but` na obsahu nesejde, ten se měnit má. */
const covers = (repo, main, other, but) => Object.entries(filesAt(repo, main)).every(([name, entry]) => {
  const theirs = textOf(repo, get(filesAt(repo, other), name));
  return theirs !== undefined && (name === but || (!torn(theirs, name) && linesOf(textOf(repo, entry)).every((one) => has(theirs, one))));
});
const CONTACTS = rows('Discord: krypta', 'E-mail: tym@krypta.example');
const dyed = (style, colour) => !torn(style) && only(style, /^pozadi ?:/i, `pozadi: ${colour}`) && only(style, /^pismo ?:/i, 'pismo: 16');
const l4 = {
  id: 'vetve', title: 'Větve', about: 'Nová větev, přepínání, sloučení posunem i se dvěma předky a úklid.',
  setup: 'Terminál stojí v `~/hra`. Chceš do hry přidat poklady a obchod, ale rozdělaná práce nesmí rozbít verzi, kterou lidi hrajou.',
  world(seed) { const S = world(seed, { at: HRA }); project(S, HRA, GAME_3); return S; },
  steps: [
    ...inGame(null, {
      id: 'jaka', title: 'Zjisti, na které větvi stojíš', on: 'notebook',
      why: 'Zatím jsi ukládal commity do jedné řady. Větev je další řada vedle ní: rozděláš v ní něco nového a hlavní verze zůstane v klidu.',
      command: 'git branch', parts: [['branch', 'seznam větví v tomhle repozitáři']],
      check: (S) => saw(S, 'branch', '* '), shows: ['* main'], done: 'víš, na které větvi stojíš',
      result: 'Hvězdička ukazuje, kde stojíš. Zatím je tu jen `main`.',
      link: ['Pro Git: větve v kostce', book('Větve-v-systému-Git-Větve-v-kostce', '_git_branches_overview')],
    }, {
      id: 'nova', title: 'Založ větev', on: 'notebook',
      why: 'Větev je jen jméno, které ukazuje na commit. Proto vznikne okamžitě a nic se nekopíruje.',
      command: 'git switch -c poklad', parts: [['switch', 'přejdi na větev'], ['-c', 'a předtím ji založ (create)'], ['poklad', 'její jméno, podle toho, co v ní vznikne']],
      check: (S) => Boolean(at(S) && tip(at(S), 'heads/poklad')) && at(S).head === 'poklad', shows: ["Switched to a new branch 'poklad'"], done: 'stojíš na větvi poklad',
      result: 'Ve složce se nic nezměnilo. Obě větve zatím ukazují na stejný commit.',
      link: ['git switch: -c', option('git-switch', '-cnew-branch')],
    }),
    ...inGame('poklad', {
      id: 'prace', title: 'Ulož do ní commit', on: 'notebook', own: true,
      why: 'Pracuje se úplně stejně jako předtím. Commit přibude do větve, na které stojíš.',
      command: `echo "Zlatý klíč: knihovna" > poklady.txt\ngit add poklady.txt\ngit commit -m "Přidej zlatý klíč"`, parts: [['poklady.txt', 'nový soubor, takže ho musíš přidat']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'poklady.txt', 'poklad'), shows: ['[poklad ', 'create mode 100644 poklady.txt'], done: 've větvi poklad je nový commit',
      result: 'V hranaté závorce je větev, do které commit přibyl. `poklad` se posunul o commit dál, `main` zůstal, kde byl.',
      link: ['Pro Git: základní větvení', book(BRANCHING, '_basic_branching')],
      tip: (S) => (Boolean(at(S)) && at(S).head === 'main' && saved(at(S), 'poklady.txt', 'main') ? 'Commit jsi uložil do main místo do větve. Lekci vrátí tlačítko „Od začátku“.' : null),
    }),
    ...inGame(null, {
      id: 'zpatky', title: 'Přejdi zpátky na main', on: 'notebook',
      why: 'Lidi hrajou verzi z `main`. Vrať se na ni a podívej se, co je ve složce.',
      command: 'git switch main\nls', parts: [['switch main', 'na větev, která už je, se přechází bez -c; ve starších návodech na to uvidíš git checkout'], ['ls', 'co je ve složce']],
      check: (S) => at(S)?.head === 'main' && !there(S, `${HRA}/poklady.txt`) && (S.facts[`ls:notebook:${HRA}`] ?? '').includes('mapa.txt'), shows: ['mapa.txt', (S, output) => !output.includes('poklady.txt')], done: 'jsi na main a poklady.txt ve složce není',
      result: '`poklady.txt` zmizel ze složky, ale neztratil se. Je uložený ve větvi `poklad` a Git složku přepsal podle `main`. Kdybys měl rozdělanou změnu, kterou by tím přepsal, odmítl by to.',
      link: ['Pro Git: přepínání větví', book('Větve-v-systému-Git-Větve-v-kostce', '_switching_branches')],
      tip: (S) => (at(S)?.head === 'main' && saved(at(S), 'poklady.txt', 'main') ? 'Poklady už v main jsou, takže se nedá ukázat, že zmizí. Lekci vrátí tlačítko „Od začátku“.' : null),
    }),
    ...inGame('main', {
      id: 'posun', title: 'Slouč hotovou větev', on: 'notebook',
      why: 'Klíč je hotový, patří do hlavní verze. Slučuje se vždycky do větve, na které stojíš, proto ses nejdřív vrátil na `main`.',
      command: 'git merge poklad', parts: [['merge', 'přenes sem commity z jiné větve'], ['poklad', 'ze které']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'poklady.txt', 'main'), shows: ['Fast-forward', 'poklady.txt | 1 +'], done: 'poklady jsou i v main',
      result: '`Fast-forward`: `main` se od založení větve nepohnul, takže ho Git jen posunul na poslední commit z `poklad`. Žádný nový commit nevznikl.',
      link: ['git merge: fast-forward', doc('git-merge', '_fast_forward_merge')],
    }, {
      id: 'uklid', title: 'Smaž sloučenou větev', on: 'notebook',
      why: 'Všechno z ní je v `main`, takže už k ničemu není. Smazáním větve zmizí jen jméno, commity zůstanou.',
      command: 'git branch -d poklad', parts: [['-d', 'smaž větev, ale jen když je sloučená; nesloučenou smaže až velké -D a její commity tím ztratíš z očí']],
      check: (S) => Boolean(at(S)) && !tip(at(S), 'heads/poklad') && filled(at(S), 'poklady.txt', 'main'), shows: ['Deleted branch poklad'], done: 'větev poklad už není',
      result: 'V závorce je číslo commitu, na který větev ukazovala. Kdyby ses spletl, založíš ji z něj znovu.',
      link: ['git branch: -d', option('git-branch', '-d')],
    }),
    ...inGame(null, {
      id: 'druha', title: 'Založ další větev', on: 'notebook', own: true,
      why: 'Teď těžší případ. Rozděláš obchod a hlavní verze se mezitím taky pohne.',
      command: `git switch -c obchod\necho "Lektvar: 5 mincí" > obchod.txt\ngit add obchod.txt\ngit commit -m "Přidej obchod"`, parts: [['switch -c obchod', 'nová větev z místa, kde stojíš']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'obchod.txt', 'obchod') && !filled(at(S), 'obchod.txt', 'main'), shows: ['[obchod ', 'create mode 100644 obchod.txt'], done: 'obchod je ve vlastní větvi',
      result: 'Větev `obchod` má o jeden commit víc než `main`.',
      link: ['Pro Git: základní větvení', book(BRANCHING, '_basic_branching')],
      tip: (S) => (Boolean(at(S)) && saved(at(S), 'obchod.txt', 'main') ? 'Obchod je rovnou v main, ne ve vlastní větvi. Lekci vrátí tlačítko „Od začátku“.' : null),
    }, {
      id: 'rozchod', title: 'Pohni i hlavní verzí', on: 'notebook',
      why: 'Obchod ještě není hotový, ale do hlavní verze spěchá nová příšera. Vrať se na `main` a přidej ji tam.',
      command: 'git switch main\necho "Duch" >> prisery.txt\ngit commit -am "Přidej ducha"', parts: [['-a', 'připrav sám změny ve všech sledovaných souborech, git add odpadne; nové soubory nepřidá'], ['-am', '-a a -m dohromady']],
      check: (S) => { const repo = at(S); const [main, shop] = ['main', 'obchod'].map((name) => repo && tip(repo, `heads/${name}`)); return Boolean(main && shop) && keeps(saved(repo, 'prisery.txt', 'main'), ...linesOf(BEASTS), 'Duch') && !contains(repo, main, shop) && !contains(repo, shop, main); }, shows: ['[main ', '1 file changed, 1 insertion(+)'], done: 'main i obchod mají každý svůj commit navíc',
      result: 'Od téhle chvíle se řady rozcházejí: `main` má ducha a neví o obchodu, `obchod` naopak.',
      link: ['Pro Git: přeskočení připravených změn', book(RECORD, '_přeskočení_oblasti_připravených_změn')],
      tip: (S) => { const repo = at(S); return repo && tip(repo, 'heads/obchod') && has(saved(repo, 'prisery.txt', 'obchod'), 'Duch') ? 'Duch je ve větvi obchod, a má být v main. Lekci vrátí tlačítko „Od začátku“.' : repo && repo.head === 'main' && /\bcommit\b/.test(S.history.at(-1) ?? '') ? shrunk(S, 'prisery.txt', saved(repo, 'prisery.txt', 'main'), ...linesOf(BEASTS), 'Duch') : null; },
    }),
    ...inGame('main', {
      id: 'spojeni', title: 'Spoj obě řady', on: 'notebook',
      why: 'Obchod je hotový. Posunout `main` dopředu už nestačí, Git musí obě řady spojit a udělá na to vlastní commit.',
      command: 'git merge --no-edit obchod', parts: [['--no-edit', 'přijmi zprávu, kterou Git pro ten commit navrhne'], ['obchod', 'větev, kterou sem chceš dostat']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'obchod.txt', 'main') && has(saved(at(S), 'prisery.txt', 'main'), 'Duch'), shows: ["Merge made by the 'ort' strategy.", 'obchod.txt | 1 +'], done: 'v main je obchod i duch',
      result: 'Vznikl commit se dvěma předky. `ort` je postup, kterým Git obě strany spojil. Každá větev měnila jiný soubor, takže nebylo co řešit.',
      link: ['Pro Git: základní slučování', book(BRANCHING, '_basic_merging')],
    }, {
      id: 'graf', title: 'Podívej se na to jako na mapu', on: 'notebook',
      why: 'V rovném seznamu se rozvětvení ztratí. S `--graph` ho Git nakreslí.',
      command: 'git log --oneline --graph', parts: [['--graph', 'vlevo nakreslí, který commit na který navazuje']],
      check: (S) => { const repo = at(S); const both = repo && line(repo, 'main').find(({ parents }) => parents.length > 1)?.parents; return Boolean(both) && saw(S, 'log', '* ', ...both.map((id) => id.slice(0, 7))); }, shows: ['|\\', '|/', 'Přidej obchod', 'Přidej ducha'], done: 'vidíš, kde se řady rozešly a kde spojily',
      result: 'Hvězdička je commit, čáry vedou k jeho předkům. Dole se řady rozešly, nahoře je spojil commit „Merge branch“. Zlatý klíč je v rovné řadě, protože ten se slučoval jen posunem.',
      link: ['git log: --graph', option('git-log', '--graph')],
    }),
    {
      id: 'sam', title: 'Teď sám: úklid po kolegovi', on: 'notebook', repo: WEB,
      begin: (S) => project(S, WEB, [
        ['Založ web hry', { 'index.html': PAGE, 'styl.txt': rows('pozadi: bile', 'pismo: 16') }, KUBA], ['Začni kontakty', { 'kontakty.txt': rows('Discord: krypta') }, KUBA, 'kontakty'], ['Doplň adresu', { 'kontakty.txt': CONTACTS }, KUBA, 'kontakty'],
        ['Zkus skákající nadpis', { 'index.html': PAGE.replace('<h1>', '<h1 skace>') }, KUBA, 'pokus'], ['Přidej novinky', { 'novinky.txt': rows('Vyšla verze 1.0.') }],
      ]),
      why: 'V `~/web` zbyly po Kubovi dvě větve. Kontakty jsou hotové a patří do main. Pokus se nepovedl, nikdo ho nechce. Až uklidíš, začni s tmavým vzhledem: ve větvi `noc` změň v `styl.txt` pozadí na `cerne`. Do main zatím nesmí.',
      goals: [
        { text: 'V main je celá větev kontakty i novinky, které v něm byly předtím.', check: (S) => { const repo = at(S, WEB); const main = repo && tip(repo, 'heads/main'); return Boolean(main) && contains(repo, main, named(repo, 'Doplň adresu')) && contains(repo, main, named(repo, 'Přidej novinky', ME)) && keeps(saved(repo, 'kontakty.txt', 'main'), ...linesOf(CONTACTS)) && has(saved(repo, 'novinky.txt', 'main'), 'Vyšla verze 1.0.'); } },
        { text: 'Větve kontakty a pokus už neexistují a commit z pokusu není v žádné jiné.', check: (S) => { const repo = at(S, WEB); return Boolean(repo) && !tip(repo, 'heads/kontakty') && !tip(repo, 'heads/pokus') && Boolean(tip(repo, 'heads/main')) && !everywhere(repo).some(({ id }) => id === named(repo, 'Zkus skákající nadpis')); } },
        { text: 'Větev noc obsahuje všechno z main a v jejím commitu je v styl.txt jediné pozadí, a to „pozadi: cerne“, písmo zůstalo. V main je pořád bílé.', check: (S) => { const repo = at(S, WEB); const [main, night] = ['main', 'noc'].map((name) => repo && tip(repo, `heads/${name}`)); return Boolean(main && night) && main !== night && contains(repo, night, main) && covers(repo, main, night, 'styl.txt') && dyed(saved(repo, 'styl.txt', 'noc'), 'cerne') && dyed(saved(repo, 'styl.txt', 'main'), 'bile'); } },
      ],
      help: [['cd ~/web', 'Do složky webu.'], ['git log --oneline --graph --all', 'Všechny tři větve najednou.'], ['git merge --no-edit kontakty', 'Stojíš na main, takže kontakty jdou sem.'], ['git branch -d kontakty', 'Sloučená větev.'], ['git branch -D pokus', 'Nesloučená, proto velké D.'], ['git switch -c noc', 'Nová větev z hotového main.'], ["sed -i 's/bile/cerne/' styl.txt", 'Pozadí. Stejně dobře v `nano`.'], ['git commit -am "Přidej tmavý vzhled"', 'Commit zůstane ve větvi noc.']],
      result: 'Hotové jde do main, nepovedené do koše a rozdělané čeká vedle. Takhle se dá pracovat na třech věcech a hlavní verze je pořád v pořádku.',
      link: ['Pro Git: správa větví', book('Větve-v-systému-Git-Správa-větví')],
      dead: (S) => { const repo = at(S, WEB); const main = tip(repo, 'heads/main'); return main && contains(repo, main, named(repo, 'Zkus skákající nadpis')) ? `Do main se dostal i nepovedený pokus. Vrátí to ${AGAIN}.` : null; },
      tip(S) {
        const repo = at(S, WEB);
        const [main, night, done] = [tip(repo, 'heads/main'), tip(repo, 'heads/noc'), named(repo, 'Doplň adresu')];
        const dark = ({ files }) => has(textOf(repo, get(files, 'styl.txt')) ?? '', 'pozadi: cerne');
        if (main && !tip(repo, 'heads/kontakty') && !contains(repo, main, done)) return `Větev kontakty je smazaná a v main její commity nejsou. Založ ji znovu z čísla jejího posledního commitu: \`git branch kontakty ${done.slice(0, 7)}\`.`;
        if (main && contains(repo, main, done) && !keeps(saved(repo, 'kontakty.txt', 'main'), ...linesOf(CONTACTS))) return `Větev kontakty je v main sloučená, ale v \`kontakty.txt\` tam není všechno, co v ní bylo: ${linesOf(CONTACTS).join(', ')}. Doplň to na main v \`nano kontakty.txt\` a ulož dalším commitem.`;
        if (main && has(saved(repo, 'styl.txt', 'main'), 'pozadi: cerne')) {
          const culprit = line(repo, 'main').filter((one) => dark(one) && !one.parents.some((id) => dark(commitAt(repo, id)))).sort((a, b) => b.at - a.at)[0];
          return `Tmavé pozadí je i v main, a tam zatím nesmí. Přejdi na main a zruš tam commit, který ho přinesl: \`git revert --no-edit ${culprit.id.slice(0, 7)}\`.`;
        }
        if (night && contains(repo, night, named(repo, 'Zkus skákající nadpis'))) return 'Větev noc vznikla z pokusu, takže ho má v sobě. Založ ji znovu z main: `git switch main`, `git branch -D noc` a `git switch -c noc`. Tmavé pozadí do ní pak napiš znovu.';
        if (!main || !night) return null;
        if (!contains(repo, night, main)) return 'Větev noc nemá všechno z main. Přejdi na ni a slouč do ní main: `git merge --no-edit main`.';
        if (!covers(repo, main, night, 'styl.txt')) return 'Ve větvi noc chybí něco, co je v main. Co přesně, ukáže `git diff main noc`. Vrátí to `git restore --source main` a jméno souboru, potom to ulož dalším commitem.';
        if (!has(saved(repo, 'styl.txt', 'noc'), 'pozadi: cerne')) return line(repo, 'noc').some(dark) ? 'Ve větvi noc je pozadí zase bílé, přišlo tam s revertem z main. Změň ho v ní znovu a ulož commitem.' : null;
        return dyed(saved(repo, 'styl.txt', 'noc'), 'cerne') ? null : 'V `styl.txt` ve větvi noc má zůstat `pismo: 16` a jediné pozadí má být `pozadi: cerne`. Oprav ho a ulož dalším commitem.';
      },
    },
  ],
  summary: ['`git switch -c jméno` založí větev, `git switch jméno` na ni přejde. Commit přibude tam, kde stojíš.', '`git merge` přenese commity do větve, na které stojíš: posunem, nebo novým commitem se dvěma předky.', 'Sloučenou větev smaž přes `git branch -d`. Nesloučenou smaže až `-D`.'],
};

// ---------------------------------------------------------------- lekce 5
const CELLAR = (text) => MAP_2.replace('4. Sklep', `4. Sklep ${text}`);
/** Zůstal v mapě zbytek hry a je z obou sklepů jeden, ve kterém je mlha i pochodeň? Slova si hráč smí zvolit. */
function agreed(text) {
  const cellars = linesOf(text).filter((one) => /sklep/i.test(one));
  return keeps(text, ...linesOf(MAP_2).slice(0, 3)) && cellars.length === 1 && /ml[hz]/i.test(cellars[0]) && /pochod/i.test(cellars[0]);
}
const DEAL = 'V mapě má zůstat brána, chodba i knihovna a jediný řádek o sklepě, ve kterém je mlha i pochodeň.';
const STORE = `${HOME}/obchod`;
const PRICES = { base: rows('meč: 25', 'štít: 15', 'lektvar: 10'), main: rows('meč: 20', 'štít: 15', 'lektvar: 10', 'luk: 30'), sale: rows('meč: 18', 'štít: 15', 'lektvar: 8') };
const PRICES_DONE = ['meč: 20', 'štít: 15', 'lektvar: 8', 'luk: 30'];
/** Hráč řeší konflikt, který neběží: soubor upravil, ale sloučení předtím nepustil. */
function unasked(S) {
  const repo = at(S);
  if (!repo || repo.doing || together(repo, 'mlha') || disk(S, `${HRA}/mapa.txt`) === saved(repo, 'mapa.txt')) return null;
  return `Sloučení teď neběží, takže Git tvoji úpravu jako řešení nebere. ${disk(S, `${HRA}/mapa.txt`).trim() ? `Ulož ji commitem, ať o ni nepřijdeš: \`git commit -am "Rozepsané"\`` : `Mapa je prázdná nebo smazaná, vrať ji: \`git restore ${linesOf(readied(repo, 'mapa.txt')).length ? '' : '--staged --worktree '}mapa.txt\``}. Potom pusť \`git merge --no-edit mlha\` a konflikt vyřeš.`;
}
const together = (repo, branch) => Boolean(repo) && !repo.doing && contains(repo, tip(repo, 'heads/main'), tip(repo, `heads/${branch}`));
const l5 = {
  id: 'konflikt', title: 'Konflikt', about: 'Proč vznikne, jak vypadá v souboru, jak ho dokončit a jak z něj utéct.',
  setup: 'Terminál stojí v `~/hra`. Kuba na větvi `mlha` přepsal ve své verzi mapy sklep a přidal upíra. Ty jsi mezitím sklep na `main` přepsal jinak.',
  world(seed) {
    const S = world(seed, { at: HRA });
    project(S, HRA, [...GAME_3, ['Zahal sklep do mlhy', { 'mapa.txt': CELLAR('v mlze'), 'prisery.txt': `${BEASTS}Upír\n` }, KUBA, 'mlha'], ['Rozsviť ve sklepě', { 'mapa.txt': CELLAR('s pochodní') }]]);
    return S;
  },
  steps: [
    ...inGame('main', {
      id: 'dva-konce', title: 'Najdi, kde se cesty rozešly', on: 'notebook',
      why: 'Než začneš slučovat, podívej se, co proti sobě stojí. Volba `--all` ukáže i větve, na kterých zrovna nejsi.',
      command: 'git log --oneline --graph --all', parts: [['--all', 'všechny větve, nejen ta tvoje']],
      check: (S) => saw(S, 'log', 'Rozsviť ve sklepě', 'Zahal sklep do mlhy'), shows: ['(HEAD -> main)', '(mlha)', '|/'], done: 'vidíš oba konce i místo, odkud vyšly',
      result: 'Nahoře jsou dva konce, `main` a `mlha`, pod nimi jejich poslední společný commit. Git při slučování porovnává obě verze právě s ním. Co změnila jen jedna strana, převezme sám.',
      link: ['git merge: jak slučování funguje', doc('git-merge', '_true_merge')],
    }, {
      id: 'naraz', title: 'Zkus větve sloučit', on: 'notebook', busy: true,
      why: 'Oba jste přepsali stejný řádek. Uvidíš, co s tím Git udělá.',
      command: 'git merge --no-edit mlha', parts: [['mlha', 'větev, kterou chceš dostat do main']],
      check: (S) => Boolean(get(at(S)?.unmerged ?? {}, 'mapa.txt')), shows: ['CONFLICT (content): Merge conflict in mapa.txt', 'Automatic merge failed'], done: 'sloučení se zastavilo na konfliktu',
      result: '`CONFLICT` říká, ve kterém souboru se Git nemohl rozhodnout. Nic se nerozbilo a nic se neztratilo, sloučení jen čeká na tebe.',
      link: ['Pro Git: konflikty při slučování', book(BRANCHING, '_basic_merge_conflicts')],
    }, {
      id: 'co-ceka', title: 'Zjisti, co na tebe čeká', on: 'notebook', busy: true,
      why: 'Uprostřed konfliktu je nejlepší první krok `git status`. Řekne, co zbývá vyřešit a jak odsud ven.',
      command: 'git status', parts: [['status', 'teď ukáže i rozdělané sloučení']],
      check: (S) => saw(S, 'status', 'both modified:   mapa.txt'), shows: ['You have unmerged paths.', 'git merge --abort', 'modified:   prisery.txt', 'both modified:   mapa.txt'], done: 'víš, který soubor musíš vyřešit',
      result: '`both modified` je soubor, který změnily obě strany, ten je na tobě. Příšery změnil jen Kuba, takže jsou sloučené a připravené. Nahoře máš obě cesty ven: opravit a uložit commitem, nebo to celé zrušit.',
      link: ['git merge: jak konflikt vyřešit', doc('git-merge', '_how_to_resolve_conflicts')],
    }, {
      id: 'znacky', title: 'Přečti si značky', on: 'notebook', busy: true,
      why: 'Git do souboru napsal obě verze a oddělil je značkami.',
      command: 'cat mapa.txt', parts: [['mapa.txt', 'soubor s konfliktem']],
      check: (S) => read(S, `${HRA}/mapa.txt`, '<<<<<<< HEAD', '=======', '>>>>>>> mlha'), shows: ['<<<<<<< HEAD', '4. Sklep s pochodní', '=======', '4. Sklep v mlze', '>>>>>>> mlha'], done: 'poznáš, která verze je čí',
      result: 'Mezi `<<<<<<< HEAD` a `=======` je verze z větve, na které stojíš, pod tím ta z větve `mlha`. Značky jsou obyčejný text. Zbytek souboru je sloučený a na ten sahat nemusíš.',
      link: ['git merge: jak se konflikt ukazuje', doc('git-merge', '_how_conflicts_are_presented')],
    }, {
      id: 'zruseni', title: 'Zkus z toho utéct', on: 'notebook', busy: 'smí',
      why: 'Když si nejsi jistý nebo se potřebuješ zeptat Kuby, sloučení zrušíš a nic se neděje.',
      command: 'git merge --abort\ngit status', parts: [['--abort', 'zahoď rozdělané sloučení i s tím, co jsi v konfliktu opravil, a vrať složku před něj']],
      check: (S) => Boolean(at(S)) && !at(S).doing && !contains(at(S), tip(at(S), 'heads/main'), tip(at(S), 'heads/mlha')) && saw(S, 'status', 'nothing to commit, working tree clean'), shows: ['nothing to commit, working tree clean'], done: 'složka je jako před sloučením',
      result: 'Jako by se nic nestalo, značky jsou pryč a obě větve zůstaly, jak byly. Zmizelo by ale i to, co bys do té doby v konfliktu opravil.',
      link: ['git merge: --abort', option('git-merge', '--abort')], dead: (S) => (together(at(S), 'mlha') ? 'Sloučení jsi uložil commitem, takže už ho zrušit nejde. Vrátí to tlačítko „Od začátku“.' : null),
    }, {
      id: 'reseni', title: 'Vyřeš konflikt', on: 'notebook', busy: true,
      why: 'Kuba souhlasí, že ve sklepě bude mlha i pochodeň. Pusť sloučení znovu a napiš do souboru, co má platit. Nemusíš si vybrat jednu stranu, výsledek může být úplně nový.',
      command: 'git merge --no-edit mlha\nnano mapa.txt', parts: [['nano mapa.txt', 'tady rozhodneš, co platí']],
      then: ['V editoru smaž všechny tři řádky se značkami a z obou sklepů udělej jeden. Celý soubor má vypadat jako níž.'], begin: writing, file: ['~/hra/mapa.txt', CELLAR('v mlze, svítí v něm pochodeň')],
      check: (S) => { const repo = at(S); return Boolean(repo) && (together(repo, 'mlha') || (repo.doing?.kind === 'merge' && agreed(disk(S, `${HRA}/mapa.txt`)))); }, shows: [], done: 'v mapa.txt je jeden společný sklep a žádné značky',
      result: 'V souboru je jediný řádek o sklepě a žádná značka. Git o tom ale ještě neví, z pouhé úpravy to nepozná.',
      link: ['Pro Git: konflikty při slučování', book(BRANCHING, '_basic_merge_conflicts')],
      tip: (S) => (torn(disk(S, `${HRA}/mapa.txt`)) && EDITED.test(S.history.at(-1) ?? '') ? 'V souboru zbývá některá ze značek `<<<<<<<`, `=======` nebo `>>>>>>>`. Otevři ho přes `nano mapa.txt` a smaž je celé i s řádkem.' : unasked(S) ?? (at(S)?.doing && EDITED.test(S.history.at(-1) ?? '') ? `${DEAL} Oprav to v \`nano mapa.txt\`.` : null)),
    }, {
      id: 'dokonceni', title: 'Dokonči sloučení', on: 'notebook', busy: true,
      why: 'Přes `git add` Gitu řekneš, že je soubor vyřešený. Commit pak sloučení uzavře.',
      command: 'git add mapa.txt\ngit commit --no-edit', parts: [['git add', 'v konfliktu znamená: tohle je hotové'], ['--no-edit', 'zprávu si Git připravil už na začátku, jen ji přijmi']],
      check: (S) => together(at(S), 'mlha') && agreed(saved(at(S), 'mapa.txt', 'main')), shows: ["Merge branch 'mlha'"], done: 'větev mlha je sloučená do main',
      result: 'Vznikl commit se dvěma předky, stejný jako u sloučení bez konfliktu. Jen část jeho obsahu jsi napsal ty.',
      link: ['git commit: --no-edit', option('git-commit', '--no-edit')],
      tip: (S) => (together(at(S), 'mlha') ? `${torn(saved(at(S), 'mapa.txt', 'main')) ? 'V commitu zůstaly značky konfliktu.' : 'Sloučené to je, ale v commitu není, na čem jste se s Kubou domluvili.'} ${DEAL} Oprav to v \`nano mapa.txt\` a ulož přes \`git commit -am "Oprav mapu"\`.` : null),
    }, {
      id: 'kontrola', title: 'Zkontroluj, co se sloučilo', on: 'notebook',
      why: 'Při řešení konfliktu se snadno ztratí cizí řádek. Porovnej `main` před sloučením a po něm.',
      command: 'git diff HEAD~1 HEAD', parts: [['HEAD~1', 'main před sloučením'], ['HEAD', 'main teď']],
      check: (S) => saw(S, 'diff', '+Upír', '-4. Sklep s pochodní') && agreed(saved(at(S), 'mapa.txt', 'main')) && keeps(saved(at(S), 'prisery.txt', 'main'), ...linesOf(BEASTS), 'Upír'), shows: ['-4. Sklep s pochodní', '+4. Sklep v mlze', '+Upír'], done: 'v main je domluvený sklep i Kubův upír',
      result: 'Přibyl upír a změnil se jediný řádek o sklepě. Nic dalšího nechybí, takže je hotovo.',
      link: ['git diff: porovnání dvou commitů', doc('git-diff')],
      tip(S) {
        const repo = at(S);
        if (!repo || !together(repo, 'mlha')) return null;
        if (!agreed(saved(repo, 'mapa.txt', 'main'))) return `${DEAL} Oprav to v \`nano mapa.txt\` a ulož dalším commitem.`;
        if (!keeps(saved(repo, 'prisery.txt', 'main'), ...linesOf(BEASTS), 'Upír')) return `V \`prisery.txt\` má být ${[...linesOf(BEASTS), 'Upír'].join(', ')}. Oprav to v \`nano prisery.txt\` a ulož dalším commitem.`;
        // Po opravě dalším commitem už HEAD~1 není main před sloučením.
        return /^\s*git diff\b/.test(S.history.at(-1) ?? '') ? `Main před sloučením je commit „Rozsviť ve sklepě“: \`git diff ${named(repo, 'Rozsviť ve sklepě', ME).slice(0, 7)} HEAD\`.` : null;
      },
    }),
    {
      id: 'sam', title: 'Teď sám: rozdělané sloučení', on: 'notebook', repo: STORE, busy: 'smí',
      begin(S) {
        const said = project(S, STORE, [['Založ ceník', { 'cenik.txt': PRICES.base }, KUBA], ['Zlevni na víkend', { 'cenik.txt': PRICES.sale, 'sleva.txt': rows('Sleva platí do neděle.') }, KUBA, 'sleva'], ['Přidej luk a uprav meč', { 'cenik.txt': PRICES.main }]]);
        const repo = at(S, STORE);
        merge({ ctx: desk(S), repo, path: STORE }, tip(repo, 'heads/sleva'), { name: 'sleva', msg: { offered: "Merge branch 'sleva'" }, flags: new Set(['--no-edit']) });
        return said;
      },
      why: 'Kuba začal v `~/obchod` slučovat větev `sleva` do main, narazil na konflikt a odešel domů. Dokonči to. Meč má stát 20, jak je v main, lektvar 8, jak je ve slevě. Štít zůstává za 15 a nový luk za 30 z ceníku zmizet nesmí.',
      goals: [
        { text: 'Větev sleva je sloučená do main a nic nezůstalo rozdělané.', check: (S) => { const repo = at(S, STORE); return Boolean(repo) && !repo.doing && Boolean(tip(repo, 'heads/main')) && contains(repo, tip(repo, 'heads/main'), named(repo, 'Zlevni na víkend')) && contains(repo, tip(repo, 'heads/main'), named(repo, 'Přidej luk a uprav meč', ME)); } },
        { text: 'V main je v cenik.txt meč: 20, štít: 15, lektvar: 8 a luk: 30, každý jednou a nic dalšího.', check: (S) => exactly(saved(at(S, STORE), 'cenik.txt', 'main'), ...PRICES_DONE) },
        { text: 'V main je i sleva.txt z Kubovy větve a git status hlásí, že není co uložit.', check: (S) => Boolean(at(S, STORE)) && keeps(saved(at(S, STORE), 'sleva.txt', 'main'), 'Sleva platí do neděle.') && tidy(S, STORE) },
      ],
      help: [['cd ~/obchod', 'Do složky obchodu.'], ['git status', 'Konflikt je v cenik.txt.'], ['cat cenik.txt', 'Git označil celý ceník: nahoře je verze z main, dole ta ze slevy.'], ['nano cenik.txt', `Nech jen řádky, které platí. V souboru má být:\n${rows(...PRICES_DONE)}`], ['git add cenik.txt', 'Je vyřešený.'], ['git commit --no-edit', 'Dokonči sloučení.'], ['git status', 'Kontrola: není co uložit.']],
      result: 'Z každé strany jsi vzal něco a nic se neztratilo. Přesně o tom řešení konfliktů je: Git ukáže místo, rozhodnutí musí udělat člověk.',
      link: ['git merge: jak konflikt vyřešit', doc('git-merge', '_how_to_resolve_conflicts')],
      dead: (S) => (!at(S, STORE).doing && (work(S, STORE).loose.includes('sleva.txt') || (torn(disk(S, `${STORE}/cenik.txt`)) && !contains(at(S, STORE), tip(at(S, STORE)), named(at(S, STORE), 'Zlevni na víkend')))) ? `Sloučení už neběží, ale ve složce po něm zůstaly zbytky a nové přes ně nejde pustit. Vrátí to ${AGAIN}.` : null),
      tip(S) {
        const repo = at(S, STORE);
        if (!repo.doing && repo.head === 'main' && !contains(repo, tip(repo, 'heads/main') ?? '', named(repo, 'Zlevni na víkend'))) return 'Sloučení jsi zrušil, takže ho pusť znovu: `git merge --no-edit sleva`.';
        if (!repo.doing && !keeps(saved(repo, 'sleva.txt', 'main'), 'Sleva platí do neděle.')) return 'V main není `sleva.txt` takový, jaký ho měl Kuba. Má v něm být „Sleva platí do neděle.“ a žádné značky. Oprav ho na main v `nano sleva.txt` a ulož dalším commitem.';
        return torn(disk(S, `${STORE}/cenik.txt`)) && EDITED.test(S.history.at(-1) ?? '') ? 'V cenik.txt jsou pořád značky konfliktu. Smaž je i s řádkem a nech jen to, co platí.' : null;
      },
    },
  ],
  summary: ['Konflikt vznikne, když obě větve změní totéž místo. Git ho neřeší, jen ukáže.', 'Smaž značky, nech, co platí, potom `git add` a `git commit`. Utéct jde přes `git merge --abort`.', 'Po sloučení zkontroluj `git diff HEAD~1 HEAD`, jestli se neztratil cizí řádek.'],
};

// ---------------------------------------------------------------- lekce 6
const [BRIDGE, TOWER_6] = ['5. Most', '6. Věž'];
const WIKI_RULES = rows('Hraje se od 18 do 22 hodin.', 'Nadávky se trestají vyhozením.', 'Kdo podvádí, končí.');
const [HOURS, DISCORD] = ['Hraje se od 16 do 22 hodin.', 'Discord: krypta'];
const WIKI_DONE = { 'pravidla.md': [HOURS, 'Nadávky se trestají vyhozením.', 'Kdo podvádí, končí.', 'Kdo pomáhá, dostane mince.'], 'kontakty.md': [DISCORD], 'navod.md': ['Hru spustíš příkazem ./krypta.', 'Ukončíš ji příkazem konec.'] };
/** Je soubor na serveru takový, jaký ho chce úkol? Pravidla si přepsaly obě strany, takže v nich smí být jen to, na čem se shodly. */
const right = (S, name) => { const text = saved(hub(S, 'wiki'), name, 'main'); return name === 'pravidla.md' ? exactly(text, ...WIKI_DONE[name]) : !torn(text, name) && WIKI_DONE[name].every((one) => has(text, one)); };
const WIKI_HISTORY = [['Založ wiki', { 'pravidla.md': WIKI_RULES }, KUBA], ['Přidej návod', { 'navod.md': rows('Hru spustíš příkazem ./krypta.') }]];
const TEAM = GAME_3.map(([msg, change], n) => [msg, change, n % 2 ? KUBA : ME]);
/** Má server všechno, co je v main na notebooku? */
const sent = (S, path, name) => { const repo = at(S, path); return Boolean(repo && tip(repo, 'heads/main')) && contains(hub(S, name), tip(hub(S, name)), tip(repo, 'heads/main')); };
const known = (S, path) => tip(at(S, path) ?? newRepo(), 'remotes/origin/main');
const l6 = {
  id: 'vzdaleny-repozitar', title: 'Vzdálený repozitář', about: 'Klon, odeslání a stažení změn, rozdíl mezi fetch a pull a odmítnutý push.',
  setup: `Hra teď leží i na firemním GitHubu, na serveru \`${GITHUB}\`, a pracuje na ní i Kuba. Klíč SSH na něm už máš, hru na notebooku zatím ne.`,
  world: (seed) => office(seed, { hra: TEAM }),
  steps: [
    {
      id: 'klon', title: 'Stáhni si projekt', on: 'notebook',
      why: 'Každý, kdo na projektu dělá, má celou historii u sebe. Kopii ze serveru uděláš jednou na začátku a říká se jí klon.',
      command: `git clone ${url('hra')}`, parts: [[`git@${GITHUB}`, 'server, přihlášení jde přes SSH'], ['krypta/hra.git', 'komu repozitář patří, tady firmě, a jak se jmenuje']],
      check: (S) => Boolean(at(S) && known(S, HRA)), shows: ["Cloning into 'hra'..."], done: 've složce ~/hra je klon projektu',
      result: 'Vznikla složka `hra` a v ní soubory i s celou historií. Skutečný Git ještě vypíše průběh stahování, ten hra vynechává.',
      link: ['git clone', doc('git-clone')],
    },
    ...inGame('main', {
      id: 'puvod', title: 'Zjisti, odkud klon je', on: 'notebook',
      why: 'Klon si pamatuje, ze kterého serveru vznikl. Říká mu `origin`.',
      command: 'cd ~/hra\ngit remote -v\ngit status', parts: [['remote', 'servery, které repozitář zná'], ['-v', 'i s adresou']],
      check: (S) => saw(S, 'remote', 'origin', url('hra')) && saw(S, 'status', "Your branch is up to date with 'origin/main'."), shows: ["Your branch is up to date with 'origin/main'."], done: 'víš, že origin je firemní GitHub',
      result: 'Adresa je tu dvakrát, pro stahování a pro odesílání. `origin/main` je poslední stav větve main, který tvůj počítač na serveru viděl. Status s ním teď tvoji větev porovnává. Sám se ale serveru neptá.',
      link: ['Pro Git: zobrazení vzdálených serverů', book('Základy-práce-se-systémem-Git-Práce-se-vzdálenými-repozitáři', '_zobrazení_vzdálených_serverů')],
      tip: (S) => (saw(S, 'status', 'Your branch is ahead') ? 'Máš commit, který na serveru není, takže výpis vypadá jinak. Pošli ho přes `git push` a pusť `git status` znovu.' : null),
    }, {
      id: 'odeslani', title: 'Pošli svoji změnu', on: 'notebook',
      why: 'Commit zůstává jen na tvém počítači, dokud ho neodešleš. Dělá to `git push`.',
      command: `echo "${BRIDGE}" >> mapa.txt\ngit commit -am "Přidej most"\ngit push`, parts: [['push', 'pošli na server commity, které nemá']],
      check: (S) => keeps(saved(hub(S, 'hra'), 'mapa.txt', 'main'), ...linesOf(MAP_2), BRIDGE), shows: ['main -> main'], done: 'most je i na serveru',
      result: 'Řádek `To` říká, kam se posílalo. Pod ním jsou dvě čísla commitů: kde byla větev `main` na serveru předtím a kde je teď.',
      link: ['git push', doc('git-push')],
      tip: (S) => (/^\s*git push/.test(S.history.at(-1) ?? '') && !has(saved(at(S), 'mapa.txt'), BRIDGE) ? `Most v žádném commitu není. Připiš ho do mapy a ulož: \`echo "${BRIDGE}" >> mapa.txt\` a \`git commit -am "Přidej most"\`.` : /^\s*git push/.test(S.history.at(-1) ?? '') ? shrunk(S, 'mapa.txt', saved(at(S), 'mapa.txt'), ...linesOf(MAP_2)) : null),
    }, {
      id: 'novinky', title: 'Podívej se, co je nového', on: 'notebook', begin: (S) => kubaAdds(S, 'hra', 'prisery.txt', 'Upír', 'Přidej upíra'),
      why: 'Kuba mezitím taky něco poslal. `git fetch` novinky stáhne, ale do tvojí větve ani do souborů nesáhne. Jen posune `origin/main`.',
      command: 'git fetch\ngit status', parts: [['fetch', 'stáhni, co je na serveru nového, a nic neměň']],
      check: (S) => has(saved(hub(S, 'hra'), 'prisery.txt', 'main'), 'Upír') && known(S, HRA) !== null && contains(at(S), known(S, HRA), tip(hub(S, 'hra'))) && (saw(S, 'status', 'origin/main') || contains(at(S), tip(at(S), 'heads/main') ?? '', tip(hub(S, 'hra')))), shows: ["Your branch is behind 'origin/main' by 1 commit"], done: 'víš, že na serveru je commit navíc',
      result: '`behind by 1 commit`: server má o jeden commit víc než ty. Fetch můžeš pustit kdykoliv, i uprostřed práce, nic ti nerozbije.',
      link: ['git fetch', doc('git-fetch')],
      tip: (S) => (/^\s*git status/.test(S.history.at(-1) ?? '') && known(S, HRA) !== tip(hub(S, 'hra')) ? 'Status se serveru neptá. Nejdřív pusť `git fetch`.' : null),
    }, {
      id: 'prohlidka', title: 'Prohlédni si to předem', on: 'notebook',
      why: 'Než si cizí práci pustíš k sobě, můžeš se na ni podívat. Dvě tečky znamenají: co má pravá strana navíc proti levé.',
      command: 'git log --oneline main..origin/main\ngit diff main origin/main', parts: [['main..origin/main', 'commity, které má server a ty ne'], ['git diff main origin/main', 'čím se liší soubory']],
      check: (S) => saw(S, 'diff', '+Upír') || (saw(S, 'log', 'Přidej upíra') && contains(at(S), tip(at(S), 'heads/main') ?? '', tip(hub(S, 'hra')))), shows: ['+Upír'], done: 'víš, co Kuba změnil',
      result: 'Kuba poslal jediný commit a v něm přidal upíra. Tvoje soubory jsou pořád beze změny.',
      link: ['gitrevisions: zápis se dvěma tečkami', doc('gitrevisions', '_specifying_ranges')],
    }, {
      id: 'prevzeti', title: 'Převezmi novinky', on: 'notebook',
      why: '`git pull` udělá fetch a hned potom sloučí `origin/main` do tvojí větve.',
      command: 'git pull', parts: [['pull', 'stáhni a slouč']],
      check: (S) => { const repo = at(S); return Boolean(repo) && has(saved(repo, 'prisery.txt', 'main'), 'Upír'); }, shows: ['Fast-forward', 'prisery.txt | 1 +'], done: 'upír je i u tebe',
      result: 'Ty jsi nic navíc neměl, takže stačil fast-forward, stejný jako u místních větví.',
      link: ['git pull', doc('git-pull')],
    }, {
      id: 'odmitnuti', title: 'Pošlete něco oba', on: 'notebook', begin: (S) => kubaAdds(S, 'hra', 'prisery.txt', 'Golem', 'Přidej golema'),
      why: 'Kuba zase něco poslal a ty o tom nevíš. Ulož vlastní commit a zkus ho odeslat.',
      command: `echo "${TOWER_6}" >> mapa.txt\ngit commit -am "Přidej věž"\ngit push`, parts: [['git push', 'tentokrát neprojde']],
      check: (S) => saw(S, 'push', '[rejected]') || (sent(S, HRA, 'hra') && has(saved(hub(S, 'hra'), 'mapa.txt', 'main'), TOWER_6)), shows: ['! [rejected]', '(fetch first)'], done: 'push neprošel',
      result: '`rejected` a `fetch first`: na serveru je commit, který nemáš. Kdyby Git ten tvůj přesto poslal, Kubova práce by z větve zmizela. Nic se neztratilo ani tobě. Přebít to jde volbou `--force`, ale tu na společnou větev nikdy nepoužívej.',
      link: ['git push: proč push neprojde', doc('git-push', '_note_about_fast_forwards')],
      tip: (S) => (/^\s*git push/.test(S.history.at(-1) ?? '') && saw(S, 'push', 'Everything up-to-date') ? `Není co poslat, věž ještě nemáš v commitu. Připiš ji do mapy a ulož: \`echo "${TOWER_6}" >> mapa.txt\` a \`git commit -am "Přidej věž"\`.` : null),
    }, {
      id: 'srovnani', title: 'Spoj to a pošli znovu', on: 'notebook',
      why: 'Obě strany mají něco navíc. Stáhni Kubův commit, slouč ho se svým a teprve potom pošli výsledek.',
      command: 'git pull --no-rebase --no-edit\ngit push', parts: [['--no-rebase', 'spoj to sloučením; když způsob nevybereš, Git skončí chybou a chce ho říct'], ['--no-edit', 'přijmi zprávu, kterou navrhne']],
      check: (S) => { const server = hub(S, 'hra'); return sent(S, HRA, 'hra') && keeps(saved(server, 'mapa.txt', 'main'), ...linesOf(MAP_2), BRIDGE, TOWER_6) && keeps(saved(server, 'prisery.txt', 'main'), ...linesOf(BEASTS), 'Upír', 'Golem'); }, shows: ['main -> main'], done: 'na serveru je tvoje věž i Kubův golem',
      result: 'Pull udělal commit se dvěma předky a push už prošel. Kdybyste oba změnili stejné místo, skončil by pull konfliktem a vyřešil bys ho jako v minulé lekci.',
      link: ['git pull: --no-rebase', option('git-pull', '--no-rebase')],
      tip(S) {
        const [map, beasts] = ['mapa.txt', 'prisery.txt'].map((name) => saved(at(S), name, 'main'));
        if (!has(map, TOWER_6)) return `Věž ještě není v commitu. ${has(disk(S, `${HRA}/mapa.txt`), TOWER_6) ? 'Ulož ji' : `Připiš ji do mapy: \`echo "${TOWER_6}" >> mapa.txt\` a ulož`}: \`git commit -am "Přidej věž"\`. Potom pusť příkazy kroku znovu.`;
        return shrunk(S, 'mapa.txt', map, ...linesOf(MAP_2), BRIDGE) ?? (S.course.tries >= 2 && has(beasts, 'Golem') ? 'Sloučené to u sebe máš, na serveru ještě ne. Chybí jen `git push`, tlačítko „Od začátku“ nepotřebuješ.' : null);
      },
    }),
    {
      id: 'sam', title: 'Teď sám: rozepsaná wiki', on: 'notebook', repo: WIKI, project: 'wiki',
      begin(S) {
        publish(S, 'wiki', WIKI_HISTORY);
        const said = cloned(S, WIKI, 'wiki');
        put(S, `${WIKI}/pravidla.md`, WIKI_RULES.replace(rows('Hraje se od 18 do 22 hodin.'), rows(HOURS)));
        put(S, `${WIKI}/kontakty.md`, `${DISCORD}\n`);
        kubaAdds(S, 'wiki', 'pravidla.md', 'Kdo pomáhá, dostane mince.', 'Přidej odměnu');
        kubaAdds(S, 'wiki', 'navod.md', 'Ukončíš ji příkazem konec.', 'Doplň návod');
        return said;
      },
      why: 'V `~/wiki` máš klon firemní wiki a v něm rozepsanou práci: jiné hrací hodiny v `pravidla.md` a nový soubor `kontakty.md`. Dostaň obojí na server do main. Kuba tam mezitím taky něco poslal a jeho práce se ztratit nesmí.',
      goals: [
        { text: 'V main na serveru jsou v pravidla.md právě čtyři řádky, každý jednou a nic dalšího: tvoje nové hodiny, obě původní pravidla a Kubova odměna.', check: (S) => right(S, 'pravidla.md') },
        { text: 'Je tam i kontakty.md a Kubův doplněný návod.', check: (S) => right(S, 'kontakty.md') && right(S, 'navod.md') },
        { text: 'Tvoje ~/wiki má v main totéž co server a git status hlásí, že není co uložit.', check: (S) => Boolean(at(S, WIKI)) && tip(at(S, WIKI), 'heads/main') === tip(hub(S, 'wiki')) && tidy(S, WIKI) },
      ],
      help: [['cd ~/wiki', 'Do složky wiki.'], ['git status', 'Změněná pravidla a nový soubor.'], ['git add .', 'Obojí. `commit -a` by nový soubor vynechal.'], ['git commit -m "Posuň hrací hodiny a přidej kontakty"', 'Nejdřív commit, jinak by pull odmítl přepsat rozdělanou práci.'], ['git pull --no-rebase --no-edit', 'Stáhni Kubovy commity a slouč je se svým.'], ['git push', 'A pošli výsledek.'], ['git status', 'Kontrola: není co uložit a jsi srovnaný s origin/main.']],
      result: 'Uložit, stáhnout, sloučit, poslat. V tomhle pořadí nepřijde o práci nikdo z vás.',
      link: ['Pro Git: soukromý malý tým', book('Distribuovaný-Git-Přispívání-do-projektu', '_private_team')],
      dead(S) {
        const gone = Object.entries({ 'pravidla.md': HOURS, 'kontakty.md': DISCORD }).find(([name, text]) => !has(disk(S, `${WIKI}/${name}`), text) && !ever(at(S, WIKI), name, text))?.[0];
        return gone ? `Co jsi měl rozepsané v \`${gone}\`, je pryč a v žádném commitu to nebylo. Vrátí to ${AGAIN}.` : null;
      },
      tip(S) {
        const wrong = sent(S, WIKI, 'wiki') && has(saved(hub(S, 'wiki'), 'pravidla.md', 'main'), HOURS) && Object.keys(WIKI_DONE).find((name) => !right(S, name));
        return !wrong ? null : work(S, WIKI).loose.includes('kontakty.md') ? 'Pravidla na serveru jsou, `kontakty.md` ale zůstaly nesledované. Přidej je přes `git add` a pošli další commit.'
          : `Na serveru nesedí \`${wrong}\`. Má v něm být ${WIKI_DONE[wrong].map((one) => `„${one}“`).join(', ')}${wrong === 'pravidla.md' ? ', každý jednou a nic dalšího' : ''}. Oprav to, ulož dalším commitem a pošli přes \`git push\`.`;
      },
    },
  ],
  summary: ['`git clone` stáhne celý projekt, `git push` pošle tvoje commity, `git pull` stáhne a sloučí cizí.', '`git fetch` jen stáhne. Nic ve složce nezmění, takže se jde nejdřív podívat.', 'Odmítnutý push není porucha. Nejdřív stáhni a slouč, potom pošli. `--force` na společnou větev ne.'],
};

// ---------------------------------------------------------------- lekce 7
const [TRAP, WARNING, WARNS] = ['Jáma v chodbě', 'Varování: prasklá podlaha', /varov|pozor|prask/i];
const REMARK = 'Jáma je dobrá, ale hráč musí předem něco poznat. Přidej varování.';
const LIGA = { rules: rows('Startovné: 100 mincí', 'Hraje se na tři kola.'), plan: rows('1. kolo: pondělí 18:00', '2. kolo: středa 18:00', 'Finále: sobota 18:00') };
const LIGA_PLAN = [...LIGA.plan.split('\n').slice(0, 2), '3. kolo: pátek 18:00', 'Finále: neděle 20:00'];
const LIGA_HISTORY = [
  ['Založ ligu', { 'pravidla.txt': LIGA.rules, 'rozpis.txt': LIGA.plan }, KUBA], ['Přesuň finále', { 'rozpis.txt': LIGA.plan.replace('Finále: sobota 18:00', LIGA_PLAN[3]), 'finale.txt': rows('Finále se vysílá na webu.') }, KUBA, 'finale'],
  ['Zdvojnásob startovné', { 'pravidla.txt': LIGA.rules.replace('100', '200') }, KUBA], ['Přidej třetí kolo', { 'rozpis.txt': LIGA.plan.replace('Finále: sobota 18:00', '3. kolo: pátek 18:00\nFinále: sobota 20:00') }, KUBA],
];
/** Je ve větvi oprava na serveru startovné zase 100 mincí a jinak pravidla, jak byla? */
const cheap = (repo) => exactly(saved(repo, 'pravidla.txt', 'oprava'), ...linesOf(LIGA.rules));
const planned = (repo) => exactly(saved(repo, 'rozpis.txt', 'oprava'), ...LIGA_PLAN) && keeps(saved(repo, 'finale.txt', 'oprava'), 'Finále se vysílá na webu.');
const openPull = (S, name, head) => hub(S, name).pulls.findLast((one) => one.head === head && one.base === 'main') ?? null;
/** Je ve větvi pasti past, o které se Kuba s hráčem baví? */
const trapped = (repo) => keeps(saved(repo, 'pasti.txt', 'pasti'), TRAP);
const bare = (S) => (at(S) && get(filesAt(at(S), tip(at(S), 'heads/pasti')), 'pasti.txt') && !trapped(at(S)) ? `V \`pasti.txt\` ve větvi pasti má být řádek „${TRAP}“ a žádné značky konfliktu, jinak Kuba nemá co číst. Oprav to, ulož commitem a pošli.` : null);
/** Řádky, které v pasti.txt na serveru byly, když ji Kuba četl. V opravě mají zůstat a přibýt k nim má varování. */
const reviewed = (S) => linesOf(S.facts['kuba:pasti'] ?? '');
const warned = (S, text) => { const had = reviewed(S); return keeps(text, ...had) && linesOf(text).some((one) => !had.includes(one) && WARNS.test(one)); };
/** Soubory po sloučení větve do main na serveru. Když se obě strany perou nebo větev nemá nic navíc, null: tlačítko na webu pak nejde zmáčknout. */
function merged(repo, head) {
  const sides = [tip(repo), tip(repo, `heads/${head}`)];
  const common = sides[1] ? bases(repo, ...sides) : [];
  const made = common.length === 1 && common[0] !== sides[1] && mergeFiles(repo, ...[common[0], ...sides].map((id) => filesAt(repo, id)), ['main', head]);
  return made && !made.unable && !namesOf(made.unmerged).length ? made.files : null;
}
/** Co by na serveru bylo v pasti.txt po sloučení. Zkouší se to na kopii, kontrola smí svět jen číst. */
const outcome = (S) => { const repo = { ...hub(S, 'hra'), objects: { ...hub(S, 'hra').objects } }; return textOf(repo, get(merged(repo, 'pasti') ?? {}, 'pasti.txt')) ?? ''; };
/** Kuba pull request sloučí a větev na serveru smaže, jak se to na GitHubu dělá tlačítky. */
function kubaMerges(S, name, head) {
  const [repo, pull] = [hub(S, name), openPull(S, name, head)];
  const [files, ends] = [merged(repo, head), [tip(repo), tip(repo, `heads/${head}`)]];
  if (!pull || !files) return;
  repo.refs['heads/main'] = saveCommit(repo, { files, parents: ends, who: KUBA, at: S.clock, msg: `Merge pull request #${pull.number} from krypta/${head}\n\n${pull.title}` });
  delete repo.refs[`heads/${head}`];
  Object.assign(pull, { state: 'MERGED', ends });
}
const l7 = {
  id: 'pull-request', title: 'Spolupráce a pull request', about: 'Větev na serveru, pull request, připomínka kolegy, sloučení a úklid.',
  setup: `Terminál stojí v \`~/hra\`, klonu z \`${GITHUB}\`. V týmu platí, že do \`main\` nikdo neposílá nic napřímo. Každá změna jde vlastní větví a než se sloučí, přečte ji někdo druhý. Program \`gh\` už je k serveru přihlášený.`,
  world(seed) { const S = office(seed, { hra: TEAM }, { at: HRA }); cloned(S, HRA, 'hra'); return S; },
  steps: [
    ...inGame(null, {
      id: 'vlastni-vetev', title: 'Připrav změnu ve větvi', on: 'notebook',
      why: 'Do hry přijdou pasti. Založ jim větev a ulož první commit.',
      command: `git switch -c pasti\necho "${TRAP}" > pasti.txt\ngit add pasti.txt\ngit commit -m "Přidej pasti"`, parts: [['pasti', 'jméno větve, uvidí ho i ostatní, takže ať něco říká']],
      check: (S) => Boolean(at(S)) && trapped(at(S)), shows: ['[pasti '], done: 've větvi pasti je první commit',
      result: 'Zatím o větvi víš jen ty. Na serveru není.',
      link: ['Pro Git: jak se na GitHubu spolupracuje', book(PULLS, '_github_flow')], tip: bare,
    }),
    ...inGame('pasti', {
      id: 'vetev-na-server', title: 'Pošli větev na server', on: 'notebook',
      why: 'Napoprvé musíš říct, kam a pod jakým jménem má větev jít.',
      command: 'git push -u origin pasti', parts: [['origin', 'na který server'], ['pasti', 'kterou větev'], ['-u', 'zapamatuj si to, příště stačí samotné git push']],
      check: (S) => trapped(hub(S, 'hra')), shows: ['[new branch]', "branch 'pasti' set up to track 'origin/pasti'"], done: 'větev pasti je i na serveru',
      result: '`[new branch]`: na serveru přibyla větev, `main` se nezměnil. Poslední řádek je práce volby `-u`: tvoje větev teď patří k `origin/pasti`.',
      link: ['git push: -u', option('git-push', '-u')],
      tip: bare,
    }, {
      id: 'zadost', title: 'Požádej o sloučení', on: 'notebook',
      why: 'Pull request je žádost, aby tvoji větev někdo přečetl a sloučil do `main`. Neumí ho Git, ale GitHub. Založíš ho na webu, nebo z terminálu programem `gh`.',
      command: 'gh pr create --title "Přidej pasti" --body "První past do chodby, prosím o kontrolu."', parts: [['pr create', 'založ pull request z větve, na které stojíš'], ['--title', 'co se mění'], ['--body', 'co má ten, kdo to čte, vědět']],
      check: (S) => openPull(S, 'hra', 'pasti') !== null && trapped(hub(S, 'hra')), shows: [`https://${GITHUB}/krypta/hra/pull/1`], done: 'pull request je založený',
      result: 'Poslední řádek je jeho adresa. Kuba teď na webu vidí popis, commity i rozdíl proti `main` a může k němu psát.',
      link: ['gh pr create', ghDoc('gh-pr-create')], tip: bare,
    }, {
      id: 'pripominka', title: 'Přečti si připomínku', on: 'notebook',
      begin(S) { S.clock += HOUR / 2; S.facts['kuba:pasti'] = saved(hub(S, 'hra'), 'pasti.txt', 'pasti'); openPull(S, 'hra', 'pasti').said.push({ who: 'kuba', text: REMARK, at: S.clock - 300 }); },
      why: 'Uběhla půlhodina a Kuba tvoji změnu přečetl.',
      command: 'gh pr view --comments', parts: [['pr view', 'ukaž pull request téhle větve'], ['--comments', 'i se vším, co k němu kdo napsal']],
      check: (S) => sawPull(S, REMARK), shows: ['Open', REMARK], done: 'víš, co Kuba chce',
      result: '`Open` znamená, že pull request čeká. Dole je Kubova připomínka. Není to zdržování, spousta chyb se najde právě tady.',
      link: ['gh pr view', ghDoc('gh-pr-view')],
    }, {
      id: 'oprava', title: 'Doplň, co chtěl', on: 'notebook',
      why: 'Nový pull request kvůli tomu nezakládej. Patří k větvi, takže stačí poslat další commit do ní.',
      command: `echo "${WARNING}" >> pasti.txt\ngit commit -am "Přidej varování před jámou"\ngit push`, parts: [['git push', 'díky -u už ví kam']],
      check: (S) => warned(S, outcome(S)), shows: ['pasti -> pasti'], done: 'oprava je ve větvi na serveru',
      result: 'Pull request se doplnil sám a Kuba v něm vidí i nový commit.',
      link: ['Pro Git: úpravy v pull requestu', book(PULLS, '_iterating_on_a_pull_request')],
      tip(S) {
        const [had, text, repo] = [reviewed(S), saved(at(S), 'pasti.txt', 'pasti'), hub(S, 'hra')];
        const gone = shrunk(S, 'pasti.txt', text, ...had);
        if (['main', 'pasti'].every((name) => warned(S, saved(repo, 'pasti.txt', name))) && contains(repo, tip(repo), tip(repo, 'heads/pasti'))) return 'Větev `pasti` už v `main` na serveru celá je, takže Kuba nemá co sloučit. Do `main` se tu nic neposílá napřímo. Vrátí to tlačítko „Od začátku“.';
        if (warned(S, saved(repo, 'pasti.txt', 'pasti')) && !warned(S, outcome(S))) return 'Varování na serveru je, ale `main` tam změnil totéž, takže větev `pasti` Kuba tlačítkem nesloučí, nebo by z ní něco zmizelo. Spoj je u sebe: `git fetch` a `git merge --no-edit origin/main`. V `pasti.txt` nech past i varování, ulož to a pošli.';
        return gone ? `${gone} Pošli to přes \`git push\`.` : linesOf(text).some((one) => !had.includes(one)) && !torn(text) && !WARNS.test(text) ? `Kuba chce v \`pasti.txt\` řádek s varováním. Připiš ho: \`echo "${WARNING}" >> pasti.txt\`, ulož commitem a pošli.` : null;
      },
    }),
    ...inGame(null, {
      id: 'slouceno', title: 'Převezmi sloučenou verzi', on: 'notebook',
      begin(S) { S.clock += HOUR / 2; kubaMerges(S, 'hra', 'pasti'); },
      why: 'Kuba je spokojený a na webu tvoji změnu sloučil. Ověř to a stáhni si nový `main`.',
      command: 'gh pr view\ngit switch main\ngit pull', parts: [['gh pr view', 'v jakém je stavu'], ['git pull', 'u tebe je main ještě starý, sloučilo se to na serveru']],
      check: (S) => Boolean(at(S)) && filled(at(S), 'pasti.txt', 'main') && contains(at(S), tip(at(S), 'heads/main'), tip(hub(S, 'hra'))), shows: ['Fast-forward', 'pasti.txt | 2 ++'], done: 'pasti jsou v main na serveru i u tebe',
      result: '`Merged` u pull requestu znamená hotovo. Na serveru přibyl commit, který tvoji větev s `main` spojil, a pull ti ho přinesl.',
      link: ['Pro Git: sloučení pull requestu', book(PULLS, '_pr_final')],
      tip: (S) => (at(S)?.head === 'pasti' && /git pull/.test(S.history.at(-1) ?? '') ? 'Tuhle větev Kuba na serveru po sloučení smazal. Přejdi na main přes `git switch main` a pusť `git pull` tam.' : null),
    }),
    ...inGame('main', {
      id: 'uklid', title: 'Ukliď po sobě', on: 'notebook',
      why: 'Kuba větev na serveru po sloučení smazal, u tebe zůstala. Smaž ji a s ní i záznam `origin/pasti`, který ti po té na serveru zbyl.',
      command: 'git branch -d pasti\ngit fetch --prune', parts: [['-d', 'smaž místní větev, sloučená je'], ['--prune', 'zapomeň větve origin/…, které už na serveru nejsou']],
      check: (S) => Boolean(at(S)) && !tip(at(S), 'heads/pasti') && !tip(at(S), 'remotes/origin/pasti'), shows: ['[deleted]', 'origin/pasti'], done: 'větev pasti nezůstala nikde',
      result: 'Zůstal `main` a v něm celá historie, i commity ze smazané větve. Na další změnu založíš novou větev.',
      link: ['git fetch: --prune', option('git-fetch', '--prune')],
    }),
    {
      id: 'sam', title: 'Teď sám: oprava ligy', on: 'notebook', project: 'liga', begin: (S) => publish(S, 'liga', LIGA_HISTORY),
      place: (S) => { const all = Object.keys(S.hosts.notebook.git).filter((path) => at(S, path) && contains(at(S, path), known(S, path), named(hub(S, 'liga'), 'Založ ligu'))); return all.find((path) => `${S.shell.at(-1).cwd}/`.startsWith(`${path}/`)) ?? all[0] ?? null; },
      why: `Zítra začíná liga a v \`${url('liga')}\` je potřeba dvojí. Startovné někdo zdvojnásobil commitem, který se má zrušit. A Kubova větev \`finale\` ještě není v main a s ním se pere: třetí kolo z main platí, ale finále je v neděli ve 20:00. Připrav obojí ve vlastní větvi \`oprava\` a požádej o sloučení pull requestem. Do main na serveru sám nic neposílej.`,
      goals: [
        { text: 'Na serveru je z větve oprava otevřený pull request do main.', check: (S) => openPull(S, 'liga', 'oprava')?.state === 'OPEN' && Boolean(tip(hub(S, 'liga'), 'heads/oprava')) },
        { text: 'Ve větvi oprava na serveru jsou v pravidla.txt právě oba řádky jako před zdvojnásobením, tedy startovné 100 mincí a tři kola, každý jednou a nic dalšího. Commit, který startovné zdvojnásobil, je dál v historii.', check: (S) => { const repo = hub(S, 'liga'); const id = tip(repo, 'heads/oprava'); return Boolean(id) && cheap(repo) && contains(repo, id, named(repo, 'Zdvojnásob startovné')); } },
        { text: 'Je v ní sloučená celá větev finale i se souborem finale.txt. V rozpis.txt jsou právě čtyři řádky, každý jednou a nic dalšího: tři kola, jak jsou v main, a finále v neděli ve 20:00.', check: (S) => { const repo = hub(S, 'liga'); const id = tip(repo, 'heads/oprava'); return Boolean(id) && contains(repo, id, named(repo, 'Přesuň finále')) && contains(repo, id, named(repo, 'Přidej třetí kolo')) && planned(repo); } },
        { text: 'V main na serveru není nic, co tam nebylo.', check: (S) => tip(hub(S, 'liga')) === named(hub(S, 'liga'), 'Přidej třetí kolo') && Boolean(tip(hub(S, 'liga'), 'heads/oprava')) },
      ],
      help: [
        ['cd ~', 'Klon patří vedle hry, ne do ní.'], [`git clone ${url('liga')}`, 'Stáhni projekt.'], ['cd liga', 'A přejdi do něj.'], ['git switch -c oprava', 'Vlastní větev.'], ['git log --oneline', '„Zdvojnásob startovné“ je druhý odshora.'], ['git revert --no-edit HEAD~1', 'Zruš ho novým commitem.'],
        ['git merge --no-edit origin/finale', 'Kubova větev je jen na serveru, proto origin/. Skončí to konfliktem v rozpisu.'], ['nano rozpis.txt', `Smaž značky a nech, co platí. V souboru má být:\n${rows(...LIGA_PLAN)}`], ['git add rozpis.txt', 'Vyřešeno.'], ['git commit --no-edit', 'Dokonči sloučení.'],
        ['git push -u origin oprava', 'Větev na server.'], ['gh pr create --title "Oprav ligu" --body "Vrací startovné a přidává finále."', 'A žádost o sloučení.'],
      ],
      result: 'Klon, větev, revert, sloučení s konfliktem, push a pull request. Tohle je celý den práce s Gitem v týmu, a umíš to projít tak, aby nikdo o nic nepřišel.',
      link: ['Pro Git: přispívání do projektu na GitHubu', book(PULLS, '_creating_a_pull_request')],
      dead(S) {
        const repo = hub(S, 'liga');
        if (tip(repo) !== named(repo, 'Přidej třetí kolo')) return `Do main na serveru šlo něco napřímo a tam to mělo počkat na schválení. Vrátí to ${AGAIN}.`;
        const final = named(repo, 'Přesuň finále');
        const here = Object.values(S.hosts.notebook.git).some((one) => Object.values(one.refs).some((id) => contains(one, id, final)));
        return tip(repo, 'heads/finale') || here || (tip(repo, 'heads/oprava') && contains(repo, tip(repo, 'heads/oprava'), final)) ? null : `Kubova větev finale na serveru už není a na notebooku ji nemáš. Vrátí ji ${AGAIN}.`;
      },
      tip(S) {
        const repo = hub(S, 'liga');
        const id = tip(repo, 'heads/oprava');
        if (!id || !openPull(S, 'liga', 'oprava')) return null;
        if (!cheap(repo)) return 'Ve větvi oprava na serveru ještě není `pravidla.txt` jako před zdvojnásobením. Mají v něm být jen řádky „Startovné: 100 mincí“ a „Hraje se na tři kola.“ Co opravíš teď, pošli tam přes `git push`.';
        if (!contains(repo, id, named(repo, 'Přesuň finále'))) return 'Ve větvi oprava na serveru ještě není sloučená větev finale. Klon ji zná jako `origin/finale`.';
        return planned(repo) ? null : `Větev finale v opravě je, ale obsah nesedí. V \`rozpis.txt\` má být každý jednou a nic dalšího: ${LIGA_PLAN.join(', ')}. Ve \`finale.txt\` „Finále se vysílá na webu.“ Oprav to, ulož dalším commitem a pošli přes \`git push\`.`;
      },
    },
  ],
  summary: ['Změna jde vlastní větví: `git switch -c`, commit, `git push -u origin větev` a pull request.', 'Připomínky opravíš dalším commitem do stejné větve, pull request se doplní sám.', 'Po sloučení stáhni `main` a větev smaž: `git branch -d` a `git fetch --prune`.'],
};

// ---------------------------------------------------------------- téma
/** Co má svět navíc jen v tomhle tématu: celé repozitáře na notebooku i na serveru. */
const PULL = { number: 'number', title: 'string', body: 'string', base: 'string', head: 'string', state: 'string', at: 'number', said: [{ who: 'string', text: 'string', at: 'number' }], ends: nullable(['string']) };
const lessonNow = (S) => GIT_COURSE.lessons.find(({ id }) => id === S.course.lesson);
const stepNow = (S) => lessonNow(S)?.steps[S.course.step] ?? {};
function whole(S, model) {
  const server = S.hosts[GITHUB]?.git ?? {};
  const { project: own } = stepNow(S); // úkol si repozitář na serveru zakládá až na svém začátku
  return Object.values(S.hosts.notebook.git).every(isRepo) && [...Object.keys(model.hosts[GITHUB]?.git ?? {}), ...(own ? [`/krypta/${own}.git`] : [])].every((path) => Object.hasOwn(server, path))
    && Object.values(server).every((repo) => isRepo(repo) && fits([PULL], repo.pulls) && repo.pulls.every(({ ends }) => !ends || (ends.length === 2 && ends.every((id) => commitAt(repo, id)))));
}

const PLAIN = 'lekce ukazují Git v terminálu, totéž ukáže `git status` a `git log --graph`';
export const GIT_COURSE = {
  id: 'git', name: 'Git', title: 'Git sám i v týmu', skill: 'git', advice, errors: ERRORS,
  about: 'Jak vést historii projektu, pracovat ve větvích, vyřešit konflikt a vrátit chybu, aniž bys o něco přišel.',
  overview: `Repozitáře i server ${GITHUB} jsou simulované, na skutečném GitHubu se nic nestane.`, pretend: 'Server i kolega Kuba jsou jen jako, nikam se nic neposílá.',
  lessons: [l1, l2, l3, l4, l5, l6, l7], whole, warning: (S) => (stepNow(S).goals ? null : misplaced(S, stepNow(S)) ?? guarded(S, stepNow(S))),
  commands: {
    git: { help: 'historie projektu: git status, git add, git commit, git log', run: git },
    gh: { help: 'pull requesty z terminálu: gh pr create, gh pr view', run: gh },
  },
  missing: { gitk: PLAIN, tig: PLAIN, lazygit: PLAIN, code: 'soubor uprav v `nano`' },
  sources: [
    ['Pro Git, kniha v češtině', 'https://git-scm.com/book/cs/v2'], ['Dokumentace příkazů Gitu', 'https://git-scm.com/docs'], ['git status', doc('git-status')], ['git restore', doc('git-restore')], ['git revert', doc('git-revert')], ['git reset', doc('git-reset')],
    ['git merge', doc('git-merge')], ['git push', doc('git-push')], ['gitignore', doc('gitignore')], ['Slovníček Gitu', doc('gitglossary')], ['gh pr create', ghDoc('gh-pr-create')], ['GitHub: co je pull request', 'https://docs.github.com/en/pull-requests/reference/pull-requests'],
  ],
};
