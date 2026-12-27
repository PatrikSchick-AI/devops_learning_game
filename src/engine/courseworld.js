// Stavebnice světů pro lekce kurzu: notebook, servery, GitHub a klíče. Každá lekce si z ní složí svůj výchozí stav.
import * as vfs from './fs.js';
import { newWorld, server } from './world.js';
import { newBlob, publicLine, saveKey, secret } from './sshkeys.js';
import { authorized, keysFile, homeOf, startSshd } from './sshd.js';
import { addToAgent, remember, startAgent } from './openssh.js';

export const HOME = '/home/dev';
export const SSH = `${HOME}/.ssh`;

const SSHD_CONFIG = `# Nastavení SSH serveru. Volby popisuje sshd_config(5).

Include /etc/ssh/sshd_config.d/*.conf

#PermitRootLogin prohibit-password
#PasswordAuthentication yes
KbdInteractiveAuthentication no
UsePAM yes
X11Forwarding yes
PrintMotd no
AcceptEnv LANG LC_*
Subsystem sftp /usr/lib/openssh/sftp-server
`;
/** Zveřejněný klíč GitHubu, ať otisk v simulaci sedí s jejich dokumentací. */
const GITHUB_HOST = 'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

const shellAt = () => [{ host: 'notebook', user: 'dev', cwd: HOME, sid: 1 }];

/** Prázdný svět kurzu: jen notebook a dvě okna terminálu. S rozehranou hrou nemá společného nic než pravidla. */
export function emptyWorld(seed) {
  const S = newWorld(seed);
  const { notebook } = S.hosts;
  for (const path of vfs.subtree(notebook.fs, HOME)) if (path !== HOME) delete notebook.fs[path];
  notebook.fs[SSH] = vfs.dir('dev', 0o700);
  Object.assign(S, { hosts: { notebook }, shell: shellAt() });
  S.course = { windows: [null, { shell: shellAt(), term: [], history: [], mode: null }], window: 0, logins: [], refusals: [], agents: {}, serial: 0, count: 0 };
  return S;
}

/** Server s SSH. `passwords` jsou hesla účtů, `drops` soubory v sshd_config.d, `web` služby, které poslouchají na portech. */
export function addServer(S, name, number, { passwords = {}, drops = {}, web = [], files = {} } = {}) {
  const host = server(name, number);
  Object.assign(host, { role: 'course', hostKey: newBlob(`server ${name} ${S.seed}`), web, accounts: { deploy: secret(passwords.deploy ?? '') || null, root: secret(passwords.root ?? '') || null } });
  delete host.known;
  Object.assign(host.fs, { '/etc/ssh': vfs.dir(), '/etc/ssh/sshd_config': vfs.file(SSHD_CONFIG), '/etc/ssh/sshd_config.d': vfs.dir() });
  for (const [file, text] of Object.entries(drops)) host.fs[`/etc/ssh/sshd_config.d/${file}`] = vfs.file(text, 'root', 0o600);
  for (const [path, text] of Object.entries(files)) host.fs[path] = vfs.file(text, path.startsWith('/home/deploy/') ? 'deploy' : 'root');
  newHostKey(host, host.hostKey);
  startSshd(host);
  S.hosts[name] = host;
  return host;
}

export function newHostKey(host, blob) {
  host.hostKey = blob;
  host.fs['/etc/ssh/ssh_host_ed25519_key.pub'] = vfs.file(publicLine({ blob, comment: `root@${host.name}` }));
  host.fs['/etc/ssh/ssh_host_ed25519_key'] = vfs.file('(Tady by byl soukromý klíč serveru. Simulátor žádný opravdový nemá.)\n', 'root', 0o600);
}

export function addGitHub(S) {
  S.hosts['github.com'] = { name: 'github.com', role: 'git', up: true, ip: '140.82.121.4', fs: {}, procs: [], units: {}, journal: [], git: {}, hostKey: GITHUB_HOST, account: 'krypta-dev', keys: [] };
  return S.hosts['github.com'];
}

/** Klíč na notebooku hráče. Vrací { blob, comment }. */
export function giveKey(S, name, { comment = 'dev@notebook', passphrase = '', folder = SSH } = {}) {
  S.course.serial += 1;
  const key = { blob: newBlob(`${S.seed} ${S.course.serial}`), comment, lock: secret(passphrase) };
  if (!S.hosts.notebook.fs[folder]) S.hosts.notebook.fs[folder] = vfs.dir('dev', 0o700);
  saveKey(S.hosts.notebook.fs, `${folder}/${name}`, key, 'dev');
  return key;
}

/** Zapíše veřejné klíče na server nebo na GitHub. */
export function allow(S, name, ...keys) {
  const host = S.hosts[name];
  if (host.role === 'git') {
    for (const key of keys) host.keys.push({ id: 118203300 + host.keys.length * 91, title: key.comment, blob: key.blob, added: host.keys.length ? 'about 1 day ago' : 'about 5 months ago' });
    return;
  }
  const file = keysFile('deploy');
  host.fs[`${homeOf('deploy')}/.ssh`] ??= vfs.dir('deploy', 0o700);
  host.fs[file] ??= vfs.file('', 'deploy', 0o600);
  if (authorized(host, 'deploy').length + keys.length) host.fs[file].c += keys.map(publicLine).join('');
}

/** Notebook server už zná z dřívějška. `blob` je klíč, který si pamatuje, když je jiný než dnešní. */
export function know(S, name, blob = S.hosts[name].hostKey) {
  const host = S.hosts[name];
  remember(S.hosts.notebook.fs, `${SSH}/known_hosts`, host.role === 'git' ? host.name : host.ip, blob, 'dev');
}

export const note = (S, name, text) => { S.hosts.notebook.fs[`${HOME}/${name}`] = vfs.file(text, 'dev'); };
export const clientConfig = (S, text) => { S.hosts.notebook.fs[`${SSH}/config`] = vfs.file(text, 'dev', 0o600); };
export const entry = (name, address, user, file) => `Host ${name}\n    HostName ${address}\n    User ${user}\n    IdentityFile ${file}\n    IdentitiesOnly yes\n`;

/** Agent, který běžel dřív než terminál, takže o něm vědí obě okna. Tak to mívá desktop. */
export function runAgent(S, ...keys) {
  const { socket, pid } = startAgent(S, 'notebook', 'dev');
  for (const key of keys) addToAgent(S, S.course.agents[socket], key);
  const own = { env: { SSH_AUTH_SOCK: socket, SSH_AGENT_PID: String(pid) }, exported: ['SSH_AUTH_SOCK', 'SSH_AGENT_PID'] };
  for (const shell of [S.shell, S.course.windows[1].shell]) Object.assign(shell[0], structuredClone(own));
}
