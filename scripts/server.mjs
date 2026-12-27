// Statický server pro hru. Bez závislostí, jen pro tenhle počítač (127.0.0.1).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = ['index.html', 'src', 'public', 'vendor'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

export function serve(port = 4173, host = '127.0.0.1') {
  const server = createServer(async (request, response) => {
    const send = (code, type, body) => {
      response.writeHead(code, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    try {
      if (!['GET', 'HEAD'].includes(request.method)) return send(405, TYPES['.txt'], 'Jen GET.');
      const { pathname } = new URL(request.url, 'http://localhost');
      const path = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)).replace(/^[/\\]+/, '');
      if (path.includes('\0') || path.split(sep).includes('..') || !PUBLIC.includes(path.split(sep)[0])) return send(404, TYPES['.txt'], 'Nic tu není.');
      const body = await readFile(join(ROOT, path));
      return send(200, TYPES[extname(path)] ?? 'application/octet-stream', body);
    } catch {
      return send(404, TYPES['.txt'], 'Nic tu není.');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  serve(port).then(
    () => console.log(`PRODUCTION běží na http://127.0.0.1:${port}  (ukončíš Ctrl+C)`),
    (error) => {
      console.error(error.code === 'EADDRINUSE' ? `Port ${port} je obsazený. Zkus: PORT=${port + 1} npm start` : error.message);
      process.exit(1);
    },
  );
}
