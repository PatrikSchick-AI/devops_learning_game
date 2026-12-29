// Nastavení nginx v kurzu: čte soubory slovo po slovu a chyby hlásí stejným zněním a číslem řádku jako nginx 1.24 z Ubuntu 24.04.
// Co nginx umí a lekce ne, odmítne slovem „simulátor“. Potichu nepřejde nic.

export const MAIN = '/etc/nginx/nginx.conf';
export const CONF = '/etc/nginx/conf.d';
export const LOGS = { access: '/var/log/nginx/access.log', error: '/var/log/nginx/error.log' };
const HOSTS = '/etc/hosts';

/** Direktivy, které skutečný nginx zná a tenhle ne. Bez nich by se překlep nepoznal od věci, která jen není v lekcích. */
const REAL = new Set(`absolute_redirect add_header alias allow auth_basic auth_basic_user_file auth_request autoindex break charset client_body_buffer_size client_body_timeout client_header_timeout client_max_body_size daemon deny
error_page etag expires geo gzip gzip_comp_level gzip_min_length gzip_proxied gzip_types gzip_vary hash http2 if index internal keepalive keepalive_requests large_client_header_buffers limit_conn limit_conn_zone limit_except limit_rate limit_req
limit_req_zone log_format log_not_found map merge_slashes mirror port_in_redirect proxy_bind proxy_buffer_size proxy_buffering proxy_buffers proxy_cache proxy_cache_key proxy_cache_path proxy_cache_valid proxy_connect_timeout
proxy_cookie_domain proxy_cookie_path proxy_hide_header proxy_http_version proxy_ignore_client_abort proxy_intercept_errors proxy_next_upstream proxy_next_upstream_timeout proxy_next_upstream_tries proxy_pass_header proxy_read_timeout
proxy_redirect proxy_request_buffering proxy_send_timeout proxy_ssl_server_name proxy_ssl_verify proxy_temp_path random real_ip_header real_ip_recursive resolver rewrite root satisfy send_timeout server_names_hash_bucket_size
server_tokens set set_real_ip_from split_clients ssl_certificate ssl_certificate_key ssl_ciphers ssl_prefer_server_ciphers ssl_protocols ssl_session_cache ssl_session_timeout stream sub_filter try_files types underscores_in_headers
upstream_conf worker_cpu_affinity worker_priority worker_rlimit_nofile worker_shutdown_timeout zone`.split(/\s+/));
/** Proměnné, které lekce umí dosadit, a k nim ty, které zná jen skutečný nginx. */
const KNOWN = ['host', 'http_host', 'remote_addr', 'proxy_add_x_forwarded_for', 'proxy_host', 'scheme', 'server_name', 'server_port', 'request_uri', 'uri', 'request_method', 'hostname'];
const OTHER = /^(arg_\w+|args|binary_remote_addr|body_bytes_sent|bytes_sent|connection|content_length|content_type|cookie_\w+|document_root|is_args|msec|nginx_version|pid|proxy_port|proxy_protocol_addr|query_string|remote_port|remote_user|request|request_filename|request_id|request_length|request_time|sent_http_\w+|server_addr|server_protocol|status|time_iso8601|time_local|upstream_\w+)$/;
const VARIABLE = /\$(?:[1-9]|\{(\w+)\}|(\w+))/g; // $1 až $9 jsou části regulárního výrazu, tady vždycky prázdné

class Trouble extends Error {}
const fail = (text) => { throw new Trouble(text); };
const beyond = (what, at) => fail(`simulátor: tohle nginx ve hře neumí: ${what} (${at}). Smaž to, lekce to nepotřebují`);

/** Jedna direktiva jako v ngx_conf_read_token: její slova a znak, kterým skončila. Na konci souboru je `end` null. */
function statement(src) {
  const words = [];
  let word = null;
  let quote = null;
  let closed = false; // za uvozovkou musí přijít mezera
  let variable = false;
  for (;;) {
    if (src.at >= src.text.length) return words.length || word !== null ? fail(`unexpected end of file, expecting ";" or "}" in ${src.name}:${src.line}`) : { words, end: null };
    const c = src.text[src.at];
    src.at += 1;
    if (c === '\n') src.line += 1;
    if (c === '\\' && !closed) {
      const next = src.text[src.at] ?? '';
      src.at += 1;
      if (next === '\n') src.line += 1;
      word = `${word ?? ''}${{ t: '\t', r: '\r', n: '\n', '"': '"', "'": "'", '\\': '\\' }[next] ?? `\\${next}`}`;
      continue;
    }
    if (quote) {
      if (c === quote) { words.push(word); word = null; quote = null; closed = true; } else word += c;
      continue;
    }
    const space = /[ \t\r\n]/.test(c);
    if (closed && !space && !';{)'.includes(c)) fail(`unexpected "${c}" in ${src.name}:${src.line}`);
    closed = false;
    if (word !== null) {
      if (c === '{' && variable) { word += c; variable = false; continue; }
      variable = c === '$';
      if (!space && c !== ';' && c !== '{') { word += c; continue; }
      words.push(word);
      word = null;
    }
    if (space) continue;
    if (c === ';' || c === '{') return words.length ? { words, end: c } : fail(`unexpected "${c}" in ${src.name}:${src.line}`);
    if (c === '}') return words.length ? fail(`unexpected "}" in ${src.name}:${src.line}`) : { words, end: c };
    if (c === '#') { while (src.at < src.text.length && src.text[src.at] !== '\n') src.at += 1; continue; }
    variable = c === '$';
    if (c === '"' || c === "'") { quote = c; word = ''; } else word = c;
  }
}

const UNITS = { y: 31536000, M: 2592000, w: 604800, d: 86400, h: 3600, m: 60, s: 1, '': 1 };
/** Čas jako v nginx: 30, 30s, 1m30s. Každá jednotka smí být jen jednou a od největší po nejmenší. Vrací sekundy, nebo null. */
function seconds(text) {
  if (!text || !/^(\d+y)?(\d+M)?(\d+w)?(\d+d)?(\d+h)?(\d+m)?(\d+s)?\d*$/.test(text.replace(/([a-z]) +/gi, '$1'))) return null;
  return [...text.matchAll(/(\d+)([a-z]?)/gi)].reduce((sum, [, n, unit]) => sum + Number(n) * UNITS[unit], 0);
}
export const isAddress = (text) => /^\d{1,3}(\.\d{1,3}){3}$/.test(text) && text.split('.').every((part) => Number(part) < 256);
/** Adresa zapsaná čísly jako 10.0.0.11, nebo null. Zkrácenou čte stejně jako inet_aton: 10.0.11 je 10.0.0.11 a číslo s nulou na začátku je v osmičkové soustavě. */
export function numeric(text) {
  const parts = text.split('.');
  if (parts.length > 4 || !parts.every((part) => /^(0x[\da-f]+|0[0-7]*|[1-9]\d*)$/i.test(part))) return null;
  const numbers = parts.map((part) => (/^0\d/.test(part) ? parseInt(part, 8) : Number(part)));
  const last = numbers.pop();
  if (numbers.some((one) => one > 255) || last >= 256 ** (4 - numbers.length)) return null;
  const sum = numbers.reduce((all, one, i) => all + one * 256 ** (3 - i), last);
  return [3, 2, 1, 0].map((power) => Math.floor(sum / 256 ** power) % 256).join('.');
}
/** Jména, která stroj zná ze svého /etc/hosts. */
export function named(text, name) {
  if (name === 'localhost') return '127.0.0.1';
  const row = (text ?? '').split('\n').map((line) => line.replace(/#.*/, '').trim().split(/\s+/)).find(([ip, ...names]) => isAddress(ip) && names.includes(name.toLowerCase()));
  return row?.[0] ?? null;
}
/** Kam vede adresa nebo jméno v nastavení. Čtyři čísla čte nginx sám, vždycky v desítkové soustavě a vynechané bere jako nulu. Zbytek nechá na systému. */
function locate(read, host) {
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((part) => /^\d*$/.test(part) && Number(part) < 256)) return parts.map(Number).join('.');
  return numeric(host) ?? named(read.files[HOSTS], host);
}
const isPort = (text) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;

// ---------------------------------------------------------------- co která direktiva udělá: (čtení, slova za jménem, kde stojí, kam patří)

const flag = ([value], at, name) => { if (!['on', 'off'].includes(value)) fail(`invalid value "${value}" in "${name}" directive, it must be "on" or "off" in ${at}`); };
const switches = (read, words, at, node, name) => flag(words, at, name);
const logged = (path) => (read, [file, more], at) => { if (file !== path || more) beyond(`jiný log než ${path} a jiné jeho nastavení`, at); };
const header = (read, [name, value], at, node) => { (node.headers ??= []).push({ name, value }); read.values.push({ value, at }); };

function include(read, [pattern], at, node, name, context) {
  const path = pattern.startsWith('/') ? pattern : `/etc/nginx/${pattern}`;
  const cut = path.lastIndexOf('/') + 1;
  const mask = new RegExp(`^${path.slice(cut).replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*').replaceAll('?', '[^/]')}$`);
  const found = Object.keys(read.files).filter((one) => one.startsWith(path.slice(0, cut)) && mask.test(one.slice(cut)) && !(one[cut] === '.' && path[cut] !== '.')).sort();
  if (!found.length && !/[*?]/.test(path)) fail(`open() "${path}" failed (2: No such file or directory) in ${at}`);
  for (const one of found) source(read, one, context, node);
}

function workers(read, [count], at) {
  if (!['auto', '1'].includes(count)) beyond('jiný počet workerů než jeden', at);
}

/** Jména skupin a adresy porovnává nginx bez ohledu na velká a malá písmena. */
const alike = (a, b) => a.toLowerCase() === b.toLowerCase();
function group(read, [name], at) {
  if (read.conf.groups.some((one) => alike(one.name, name))) fail(`duplicate upstream "${name}" in ${at}`);
  const made = { name, method: null, servers: [], at };
  read.conf.groups.push(made);
  return made;
}

function member(read, [url, ...options], at, node) {
  const made = { weight: 1, max_fails: 1, fail_timeout: 10, backup: false, down: false };
  for (const one of options) {
    const [, key, value] = /^(weight|max_fails|fail_timeout|max_conns)=(.*)$/.exec(one) ?? [];
    if (key === 'max_conns' || ['resolve', 'slow_start=', 'route=', 'service='].some((word) => one.startsWith(word))) beyond(`volba ${one}`, at);
    const number = key === 'fail_timeout' ? seconds(value) : /^\d{1,18}$/.test(value ?? '') ? Number(value) : null;
    if (key && number !== null && !(key === 'weight' && !number)) made[key] = number;
    else if (one === 'down') made.down = true;
    else if (one === 'backup') {
      if (node.method === 'ip_hash') fail(`balancing method does not support parameter "backup" in ${at}`);
      made.backup = true;
    } else fail(`invalid parameter "${one}" in ${at}`);
  }
  if (/[/?]/.test(url)) fail(`invalid host in upstream "${url}" in ${at}`);
  const [host, port, ...rest] = url.split(':');
  if (url.startsWith('unix') || url.startsWith('[')) beyond('sokety a IPv6 ve skupině', at);
  if (rest.length || (port !== undefined && !isPort(port))) fail(`invalid port in upstream "${url}" in ${at}`);
  if (!host) fail(`no host in upstream "${url}" in ${at}`);
  const ip = locate(read, host);
  if (!ip) fail(`host not found in upstream "${url}" in ${at}`);
  node.servers.push({ ...made, ip, port: Number(port ?? 80), at });
}
function method(read, words, at, node, name) {
  if (node.method) read.conf.warns.push(`load balancing method redefined in ${at}`);
  node.method = name;
}

function site(read) {
  const made = { listen: [], names: [], places: [], headers: null, parent: read.conf };
  read.conf.sites.push(made);
  return made;
}
function listen(read, [text, ...options], at, node) {
  const cut = text.startsWith('[') ? text.indexOf(']') + 1 : text.lastIndexOf(':');
  const alone = /^\d+$/.test(text);
  const host = alone ? '*' : cut > 0 ? text.slice(0, cut) : text;
  const port = alone ? text : cut > 0 ? text.slice(cut).replace(/^:/, '') || '80' : '80';
  if (!isPort(port)) fail(`invalid port in "${text}" of the "listen" directive in ${at}`);
  const ip = host === '*' ? '0.0.0.0' : host.startsWith('[') ? host : locate(read, host);
  if (!ip) fail(`host not found in "${text}" of the "listen" directive in ${at}`);
  if (host.startsWith('[') && host !== '[::]') beyond('jiná IPv6 než [::]', at);
  if (Number(port) === 22) beyond('port 22, na tom poslouchá SSH', at);
  if (!['0.0.0.0', '[::]', '127.0.0.1', ...read.own].includes(ip)) fail(`bind() to ${ip}:${port} failed (99: Cannot assign requested address)`);
  let first = false;
  for (const one of options) {
    if (['default_server', 'default'].includes(one)) first = true;
    else if (/^(ssl|http2|quic|reuseport|deferred|bind|proxy_protocol|(ipv6only|backlog|rcvbuf|sndbuf|so_keepalive|fastopen|setfib)=.*)$/.test(one)) beyond(`volba ${one} u listen`, at);
    else fail(`invalid parameter "${one}" in ${at}`);
  }
  if (node.listen.some((one) => one.ip === ip && one.port === Number(port))) fail(`a duplicate listen ${ip}:${port} in ${at}`);
  if (first && read.conf.sites.some((other) => other.listen.some((one) => one.first && one.ip === ip && one.port === Number(port)))) fail(`a duplicate default server for ${ip}:${port} in ${at}`);
  node.listen.push({ ip, port: Number(port), first });
}
function titled(read, names, at, node) {
  if (names.some((name) => name.startsWith('~'))) beyond('regulární výraz v server_name', at);
  for (const name of names) if (name.includes('/')) read.conf.warns.push(`server name "${name}" has suspicious symbols in ${at}`);
  node.names.push(...names.map((name) => name.toLowerCase()));
}

function place(read, words, at, node) {
  const [, sign, glued] = /^(=|\^~|~\*|~)?(.*)$/.exec(words[0]);
  const kind = words.length === 2 ? words[0] : sign ?? '';
  const path = words.length === 2 ? words[1] : glued;
  if (!['', '=', '^~', '~', '~*'].includes(kind)) fail(`invalid location modifier "${kind}" in ${at}`);
  if (kind.startsWith('~') || path.startsWith('@')) beyond('regulární výraz nebo pojmenované místo v location', at);
  if (node.places.some((one) => one.path === path && (one.kind === '=') === (kind === '='))) read.twice ??= `duplicate location "${path}" in ${at}`;
  const made = { kind, path, headers: null, parent: node };
  node.places.push(made);
  return made;
}
/** Vnořený blok hra neumí. Řekne to až na konci: častěji než vnoření za tím je chybějící závorka a na tu si nginx stěžuje jinak. */
function inside(read, words, at) {
  read.nested ??= at;
  return { places: [], headers: null };
}
function pass(read, [url], at, node) {
  if (node.pass) fail(`"proxy_pass" directive is duplicate in ${at}`);
  if (url.includes('$') || /^https:\/\//i.test(url)) beyond('proměnná nebo https v proxy_pass', at);
  if (!/^http:\/\//i.test(url)) fail(`invalid URL prefix in ${at}`);
  const [, host, port, uri] = /^([^:/?]*)(?::([^/?]*))?(.*)$/.exec(url.slice(7));
  if (port !== undefined && !isPort(port)) fail(`invalid port in upstream "${url.slice(7)}" in ${at}`);
  if (!host) fail(`no host in upstream "${url.slice(7)}" in ${at}`);
  node.pass = { host, scheme: url.slice(0, 7), port: port === undefined ? null : Number(port), uri: uri || null, at };
}
function answers(read, [code, text = null], at, node) {
  if (node.returns) return; // první return vyhraje
  const redirect = text === null && /^(https?:\/\/|\$)/.test(code);
  if (!redirect && (!/^\d+$/.test(code) || Number(code) > 999)) fail(`invalid return code "${code}" in ${at}`);
  node.returns = redirect ? { code: 302, text: code } : { code: Number(code), text };
  read.values.push({ value: node.returns.text ?? '', at });
}

const COMMON = { include: [1, 1, include], access_log: [1, 9, logged(LOGS.access)], error_log: [1, 9, logged(LOGS.error)], proxy_set_header: [2, 2, header], default_type: [1, 1, (read, [type], at, node) => { node.type = type; }] };
/** Kde která direktiva smí být: [nejméně slov, nejvíc slov, co udělá, co je uvnitř jejích závorek]. */
const TREE = {
  main: { include: COMMON.include, error_log: COMMON.error_log, user: [1, 2, (read, words, at) => { read.conf.user = at; }], worker_processes: [1, 1, workers], pid: [1, 1], events: [0, 0, null, 'events'], http: [0, 0, null, 'http'] },
  events: { worker_connections: [1, 1], multi_accept: [1, 1, switches] },
  http: { ...COMMON, sendfile: [1, 1, switches], tcp_nopush: [1, 1, switches], tcp_nodelay: [1, 1, switches], types_hash_max_size: [1, 1], keepalive_timeout: [1, 2], upstream: [1, 1, group, 'upstream'], server: [0, 0, site, 'server'] },
  upstream: { server: [1, 99, member], ip_hash: [0, 0, method], least_conn: [0, 0, method] },
  server: { ...COMMON, listen: [1, 99, listen], server_name: [1, 99, titled], return: [1, 2, answers], location: [1, 2, place, 'location'] },
  location: { ...COMMON, proxy_pass: [1, 1, pass], return: [1, 2, answers], location: [1, 2, inside, 'location'] },
};

function block(read, src, context, node, nested) {
  for (;;) {
    const { words: [name, ...words], end } = statement(src);
    const at = `${src.name}:${src.line}`;
    if (end === null) return nested ? fail(`unexpected end of file, expecting "}" in ${at}`) : undefined;
    if (end === '}') {
      if (!nested) fail(`unexpected "}" in ${at}`);
      if (context === 'upstream' && !node.servers.length) fail(`no servers are inside upstream in ${at}`);
      return at;
    }
    const rule = Object.hasOwn(TREE[context], name) ? TREE[context][name] : null;
    if (!rule && REAL.has(name)) beyond(`direktiva ${name}`, at);
    if (!rule) fail(Object.values(TREE).some((one) => Object.hasOwn(one, name)) ? `"${name}" directive is not allowed here in ${at}` : `unknown directive "${name}" in ${at}`);
    const [least, most, act, inner] = rule;
    if (!inner && end !== ';') fail(`directive "${name}" is not terminated by ";" in ${at}`);
    if (inner && end !== '{') fail(`directive "${name}" has no opening "{" in ${at}`);
    if (words.length < least || words.length > most) fail(`invalid number of arguments in "${name}" directive in ${at}`);
    const made = act?.(read, words, at, node, name, context);
    const last = inner && block(read, src, inner, made ?? node, true);
    if (name === 'http') read.last = last;
  }
}
function source(read, path, context, node) {
  if (read.conf.used.length > 40) beyond('víc než 40 vložených souborů', path);
  read.conf.used.push(path);
  block(read, { name: path, text: read.files[path], at: 0, line: 1 }, context, node, false);
}

/** Co jde poznat, až když je přečtené všechno: skupiny k proxy_pass, proměnné a stejná jména webů. */
function link(read) {
  const { conf } = read;
  if (read.nested) beyond('location uvnitř location', read.nested);
  for (const { name, servers, at } of conf.groups) if (servers.every(({ backup }) => backup)) fail(`no servers in upstream "${name}" in ${at}`);
  for (const one of conf.sites.flatMap(({ places }) => places)) {
    if (!one.pass) continue;
    const { host, port, at } = one.pass;
    const own = conf.groups.find(({ name }) => alike(name, host));
    if (own && port !== null) fail(`upstream "${host}" may not have port ${port} in ${at}`);
    const ip = locate(read, host);
    if (!own && !ip) fail(`host not found in upstream "${host}" in ${at}`);
    const server = { weight: 1, max_fails: 1, fail_timeout: 10, backup: false, down: false, ip, port: port ?? 80, at };
    one.pass.shown = port === null || port === 80 ? host : `${host}:${port}`;
    one.pass.group = own ?? { name: one.pass.shown, method: null, servers: [server], direct: true, at };
  }
  if (read.twice) fail(read.twice);
  for (const { value, at } of read.values) {
    for (const [, braced, plain] of value.matchAll(VARIABLE)) {
      const name = (braced ?? plain)?.toLowerCase();
      if (!name) continue;
      if (KNOWN.includes(name) || name.startsWith('http_')) continue;
      if (OTHER.test(name)) beyond(`proměnná $${name}`, at);
      fail(`unknown "${name}" variable`);
    }
    if (value.replace(VARIABLE, '').includes('$')) fail(`invalid variable name in ${read.last}`);
  }
  for (const { headers } of [conf, ...conf.sites.flatMap((one) => [one, ...one.places])]) {
    // Stejná hlavička víckrát: do tabulky o 64 bajtech se dlouhé jméno dvakrát nevejde.
    const names = (headers ?? []).map(({ name }) => name.toLowerCase());
    if (names.some((name) => names.filter((one) => one === name).length * (8 + 8 * Math.ceil((name.length + 2) / 8)) > 56)) conf.warns.push('could not build optimal proxy_headers_hash, you should increase either proxy_headers_hash_max_size: 512 or proxy_headers_hash_bucket_size: 64; ignoring proxy_headers_hash_bucket_size');
  }
  const taken = new Set();
  for (const one of conf.sites) {
    if (!one.listen.length) one.listen.push({ ip: '0.0.0.0', port: 80, first: false });
    for (const { ip, port } of one.listen) for (const name of one.names) {
      // Jediný web na adrese jména neporovnává, takže mu nevadí ani dvakrát napsané.
      if (!conf.sites.some((other) => other !== one && other.listen.some((its) => its.ip === ip && its.port === port))) continue;
      if (name.includes('..')) fail(`invalid server name or wildcard "${name}" on ${ip}:${port}`);
      if (taken.has(`${name} ${ip}:${port}`)) conf.warns.push(`conflicting server name "${name}" on ${ip}:${port}, ignored`);
      taken.add(`${name} ${ip}:${port}`);
    }
  }
}

/** Soubory, ze kterých se nastavení stroje čte. */
export const sources = ({ fs }) => Object.fromEntries(Object.entries(fs).filter(([path, node]) => node.t === 'f' && (path.startsWith('/etc/nginx/') || path === HOSTS)).map(([path, { c }]) => [path, c]));

/** Přečte nastavení. Vrací { groups, sites, used, warns, user, error }. Když je `error`, zbytek platí jen po místo chyby. */
export function parse(files, own = []) {
  const conf = { groups: [], sites: [], used: [], warns: [], headers: null, user: null, error: null };
  const read = { files, own, conf, values: [] };
  try {
    if (!Object.hasOwn(files, MAIN)) fail(`open() "${MAIN}" failed (2: No such file or directory)`);
    source(read, MAIN, 'main', conf);
    link(read);
  } catch (error) {
    if (!(error instanceof Trouble)) throw error;
    conf.error = error.message;
  }
  return conf;
}
/** Dosadí proměnné. */
export const fill = (text, values) => text.replace(VARIABLE, (whole, braced, plain) => (braced ?? plain ? values((braced ?? plain).toLowerCase()) : null) ?? '');
