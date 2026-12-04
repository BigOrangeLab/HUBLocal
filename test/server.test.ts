// SPDX-License-Identifier: GPL-3.0-or-later
//
// The development server (src/server/index.ts).

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDevServer, resolveRoute, checkRoutes, listTemplates, type DevServer } from '../src/server/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'hublocal-serve-'));
const write = (p: string, s: string) => { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), s); };
write('templates/home.html', '<html><body><h1>Home {{ request.path }}</h1></body></html>');
write('templates/about.html', '<p>About {{ who }} {{ request.query_dict.x }} {{ content.slug }}</p>');
write('templates/warn.html', '<body>{{ "x"|nosuchfilter }}</body>');
write('templates/broken.html', '{% if %}');
write('templates/assets.html', '<link href="{{ get_asset_url("../css/main.css") }}">');
write('css/main.css', 'body { color: red }');
write('blog/index.html', 'Blog index');
write('mod.module/module.html', 'module');
write('templates/routed.html', 'Routed {{ who }} {{ extra }}');

let dev: DevServer;
let base: string;

function get(path: string): Promise<{ status: number; type: string; body: string }> {
  return new Promise((done, fail) => {
    // A raw path, so "../" reaches the server as written.
    const req = request(`${base}${path}`, { method: 'GET' }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), body }));
    });
    req.on('error', fail);
    req.end();
  });
}

before(async () => {
  dev = createDevServer({
    root: dir,
    routes: { '/r': { template: 'templates/routed.html', context: { extra: 'E' } }, '/plain': 'templates/about.html' },
    context: () => ({ who: 'World' }),
    reload: true,
  });
  await new Promise<void>((done) => dev.server.listen(0, '127.0.0.1', () => done()));
  base = `http://127.0.0.1:${(dev.server.address() as AddressInfo).port}`;
});
after(async () => {
  await dev.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('serve', () => {
  test('"/" renders templates/home.html, with request following the URL and the reload script before </body>', async () => {
    const r = await get('/');
    assert.equal(r.status, 200);
    assert.match(r.type, /text\/html/);
    assert.match(r.body, /<h1>Home \/<\/h1><script>.*EventSource\("\/__hublocal\/events"\).*<\/script><\/body>/);
  });
  test('paths map to templates, with the query in request', async () => {
    const r = await get('/about/?x=1');
    assert.match(r.body, /<p>About World 1 about<\/p>/);
    assert.equal((await get('/blog')).body.startsWith('Blog index'), true);
    assert.match((await get('/templates/about.html')).body, /About World/);
  });
  test('routes, with their own context', async () => {
    assert.match((await get('/r')).body, /^Routed World E/);
    assert.match((await get('/plain')).body, /About World/);
  });
  test('theme files are served as they are, so get_asset_url paths load', async () => {
    const page = await get('/templates/assets.html');
    assert.match(page.body, /href="\/css\/main\.css"/);
    const css = await get('/css/main.css');
    assert.equal(css.status, 200);
    assert.match(css.type, /text\/css/);
    assert.equal(css.body, 'body { color: red }');
  });
  test('warnings show in an overlay; syntax errors get an error page', async () => {
    const w = await get('/warn');
    assert.equal(w.status, 200);
    assert.match(w.body, /id="hublocal-overlay".*1 warning.*nosuchfilter/s);
    const e = await get('/broken');
    assert.equal(e.status, 500);
    assert.match(e.body, /Template error/);
    assert.match(e.body, /EventSource/);
  });
  test('paths outside the root are never served', async () => {
    for (const p of ['/../package.json', '/%2e%2e/%2e%2e/package.json', '/..%2f..%2fetc%2fpasswd', '/__hublocal/render/../../x.html', '/__hublocal/render/%2e%2e/x.html']) {
      assert.equal((await get(p)).status, 404, p);
    }
  });
  test('unknown paths list the templates', async () => {
    const r = await get('/nothing-here');
    assert.equal(r.status, 404);
    assert.match(r.body, /templates\/about\.html/);
    assert.doesNotMatch(r.body, /module\.html/);
    assert.match((await get('/__hublocal')).body, /href="\/__hublocal\/render\/templates\/home\.html"/);
  });
  test('notify() sends a reload event', async () => {
    const got = await new Promise<string>((done, fail) => {
      const req = request(`${base}/__hublocal/events`, (res) => {
        res.setEncoding('utf8');
        let buf = '';
        res.on('data', (c) => {
          buf += c;
          if (buf.includes(': connected')) dev.notify();
          if (buf.includes('data: reload')) { req.destroy(); done(buf); }
        });
      });
      req.on('error', (e) => { if (!/aborted|socket hang up/.test(String(e))) fail(e); });
      req.end();
    });
    assert.match(got, /data: reload/);
  });
  test('only GET and HEAD', async () => {
    const status = await new Promise<number>((done) => {
      const req = request(`${base}/`, { method: 'POST' }, (res) => { res.resume(); done(res.statusCode ?? 0); });
      req.end();
    });
    assert.equal(status, 405);
  });
});

test('resolveRoute and listTemplates', () => {
  assert.equal(resolveRoute(dir, '/'), 'templates/home.html');
  assert.equal(resolveRoute(dir, '/about'), 'templates/about.html');
  assert.equal(resolveRoute(dir, '/blog/'), 'blog/index.html');
  assert.equal(resolveRoute(dir, '/nope'), null);
  assert.equal(resolveRoute(dir, '/../x'), null);
  assert.ok(listTemplates(dir).includes('templates/home.html'));
  assert.ok(!listTemplates(dir).some((t) => t.includes('.module/')));
});

test('checkRoutes', () => {
  assert.deepEqual(checkRoutes({ '/': 'templates/home.html' }), { '/': 'templates/home.html' });
  assert.throws(() => checkRoutes([]), /JSON object/);
  assert.throws(() => checkRoutes({ about: 'x.html' }), /starting with "\/"/);
  assert.throws(() => checkRoutes({ '/a': 1 }), /should name a template/);
  assert.throws(() => checkRoutes({ '/a': { template: 'x.html', context: [] } }), /"context" should be an object/);
});

test('hublocal serve: listens, prints its URL and renders with --site', async () => {
  const { spawn } = await import('node:child_process');
  const cli = join(import.meta.dirname, '..', 'src', 'cli', 'index.ts');
  write('site.json', JSON.stringify({ domain: 'www.example.com', siteSettings: { companyName: 'Acme' } }));
  write('templates/site.html', '{{ request.domain }} {{ site_settings.company_name }} {{ request.path }}');
  const child = spawn(process.execPath, [cli, 'serve', '--root', dir, '--port', '0', '--site', join(dir, 'site.json'), '--no-reload'], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const url = await new Promise<string>((done, fail) => {
      let out = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (c) => { out += c; const m = /at (http:\/\/\S+?)\/ /.exec(out); if (m) done(m[1]); });
      child.on('exit', (code) => fail(new Error(`serve exited with ${code}`)));
    });
    const body = await (await fetch(`${url}/site`)).text();
    assert.equal(body, 'www.example.com Acme /site');
    // --site is read again on each request.
    write('site.json', JSON.stringify({ domain: 'www.example.org', siteSettings: { companyName: 'Acme 2' } }));
    assert.equal(await (await fetch(`${url}/site`)).text(), 'www.example.org Acme 2 /site');
  } finally {
    child.kill();
  }
});
