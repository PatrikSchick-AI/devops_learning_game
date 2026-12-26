import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { serve } from '../scripts/server.mjs';

const get = (port, path, method = 'GET') => new Promise((resolve, reject) => {
  const call = request({ host: '127.0.0.1', port, path, method }, (response) => {
    let body = '';
    response.on('data', (part) => { body += part; });
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
  });
  call.on('error', reject);
  call.end();
});

test('server vydá hru a nic mimo ni', async (t) => {
  const server = await serve(0);
  t.after(() => server.close());
  const { port, address } = server.address();
  assert.equal(address, '127.0.0.1');
  const page = await get(port, '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /<html lang="cs">/);
  assert.match((await get(port, '/src/ui/main.js')).headers['content-type'], /javascript/);
  for (const path of ['/package.json', '/.git/config', '/../package.json', '/src/../package.json', '/src/%2e%2e/package.json', '/src/..%2fpackage.json', '/%00', '/%zz', '/src', '/nic.html', '/index.html/../../etc/passwd']) {
    assert.equal((await get(port, path)).status, 404, path);
  }
  assert.equal((await get(port, '/', 'POST')).status, 405);
});
