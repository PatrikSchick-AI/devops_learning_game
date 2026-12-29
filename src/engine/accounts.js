// Účty a skupiny stroje. Pravdu o nich drží soubory /etc/passwd a /etc/group jako ve skutečném Linuxu.
// Stroj bez nich (mise, kurz SSH a DNS) skupiny nezná a platí na něm jen práva vlastníka a ostatních.
export const PASSWD = '/etc/passwd';
export const GROUP = '/etc/group';

const rows = (fs, path, length) => (fs[path]?.t === 'f' ? fs[path].c.split('\n').map((line) => line.split(':')).filter((row) => row.length === length) : []);
export const users = (fs) => rows(fs, PASSWD, 7).map(([name, , uid, gid, , home, shell]) => ({ name, uid: Number(uid), gid: Number(gid), home, shell }));
export const groups = (fs) => rows(fs, GROUP, 4).map(([name, , gid, members]) => ({ name, gid: Number(gid), members: members.split(',').filter(Boolean) }));
export const userOf = (fs, name) => users(fs).find((one) => one.name === name) ?? null;

/** Všechny skupiny uživatele, hlavní první. */
export function groupsOf(fs, name) {
  const main = userOf(fs, name)?.gid;
  const all = groups(fs);
  return [...all.filter(({ gid }) => gid === main), ...all.filter(({ gid, members }) => gid !== main && members.includes(name))];
}

const knowsGroups = (fs) => Boolean(fs?.[GROUP]);
/** Skupina souboru. Dokud ji nikdo nezmění, je to hlavní skupina vlastníka. */
export const groupOf = (fs, node) => node.g ?? groupsOf(fs, node.o)[0]?.name ?? node.o;
/** Patří uživatel do skupiny, které soubor patří? */
export const shares = (fs, user, node) => knowsGroups(fs) && groupsOf(fs, user).some(({ name }) => name === groupOf(fs, node));

/** Která práva nový soubor nedostane. Ubuntu nechává uživateli s vlastní skupinou zápis i pro ni, root a stroje bez skupin ne. */
export const umask = (fs, user) => (knowsGroups(fs) && user !== 'root' ? 0o002 : 0o022);
/** Která práva ztratí kopie. Stroje bez skupin nechávají kopii práva předlohy celá. */
export const copyMask = (fs, user) => (knowsGroups(fs) ? umask(fs, user) : 0);
