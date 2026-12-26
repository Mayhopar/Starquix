// The host is a loopback server that writes the user's files and spawns processes: nothing answers without the run's
// token, and only our own Host and Origin get through (README "Security", src/host.mjs).
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHost } from '../src/host.mjs';
import { createRepoProject } from '../src/repo-project.mjs';

let root; let host;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'sq-host-'));
  const editorDir = path.join(root, 'editor'); const repo = path.join(root, 'site');
  await fs.mkdir(path.join(editorDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(editorDir, 'index.html'), '<!doctype html><title>editor</title>');
  await fs.writeFile(path.join(editorDir, 'assets', 'main.js'), 'export {}');
  await fs.mkdir(path.join(repo, 'src/pages'), { recursive: true });
  await fs.writeFile(path.join(repo, 'astro.config.mjs'), 'export default {}');
  await fs.writeFile(path.join(repo, 'src/pages/index.astro'), '<h1>Home</h1>');
  await fs.writeFile(path.join(root, 'secret.txt'), 'outside the editor folder');
  host = await createHost({ project: createRepoProject(repo), templateDir: root, editorDir, token: 'a'.repeat(48) });
});
afterEach(async () => { await host.close(); await fs.rm(root, { recursive: true, force: true }); });

/** Raw request: fetch() can't set Host. */
function request(pathname, { method = 'GET', headers = {}, body } = {}) {
  const { port } = new URL(host.origin);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject); req.end(body);
  });
}
const cookie = () => `sq_token_${new URL(host.origin).port}=${host.token}`;

it('answers nothing without the token, the editor page included', async () => {
  for (const p of ['/', '/api/repo', '/api/repo/files', '/api/session', '/assets/main.js']) expect((await request(p)).status).toBe(403);
  expect((await request('/api/call', { method: 'POST', body: '{"name":"exists","args":[]}' })).status).toBe(403);
});

it('trades the printed link for an HttpOnly, SameSite=Strict cookie and drops the token from the address', async () => {
  const res = await request(`/editor/x?sq_token=${host.token}&a=1`);
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe('/editor/x?a=1');
  expect(res.headers['set-cookie'][0]).toBe(`${cookie()}; HttpOnly; SameSite=Strict; Path=/`);
  const repo = await request('/api/repo', { headers: { cookie: cookie() } });
  expect(repo.status).toBe(200);
  expect(JSON.parse(repo.text)).toMatchObject({ name: 'site' });
});

it('refuses a wrong token, also one of the right length in other bytes, and stays up', async () => {
  expect((await request('/?sq_token=wrong')).status).toBe(403);
  expect((await request(`/?sq_token=${encodeURIComponent('é'.repeat(48))}`)).status).toBe(403);
  expect((await request('/api/repo', { headers: { cookie: `sq_token_${new URL(host.origin).port}=${'é'.repeat(48)}` } })).status).toBe(403);
  expect((await request('/api/repo', { headers: { cookie: cookie() } })).status).toBe(200);
});

it('refuses another Host (DNS rebinding) and another Origin, even with the cookie', async () => {
  const { port } = new URL(host.origin);
  expect((await request('/api/repo', { headers: { cookie: cookie(), host: `evil.example:${port}` } })).status).toBe(403);
  expect((await request(`/?sq_token=${host.token}`, { headers: { host: `evil.example:${port}` } })).status).toBe(403);
  expect((await request('/api/repo', { headers: { cookie: cookie(), origin: 'https://evil.example' } })).status).toBe(403);
  expect((await request('/api/repo', { headers: { cookie: cookie(), host: `localhost:${port}` } })).status).toBe(200);
  expect((await request('/api/repo', { headers: { cookie: cookie(), origin: host.origin } })).status).toBe(200);
});

it('serves only the editor folder, SPA routes as index.html', async () => {
  const headers = { cookie: cookie() };
  expect((await request('/editor/repo_x', { headers })).text).toContain('<title>editor</title>');
  expect((await request('/assets/main.js', { headers })).status).toBe(200);
  expect((await request('/assets/missing.js', { headers })).status).toBe(404);
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) {
    const res = await request(p, { headers });
    expect(res.text).not.toContain('outside the editor folder');
  }
});

it('runs only the listed calls', async () => {
  const call = async (name, args) => JSON.parse((await request('/api/call', { method: 'POST', headers: { cookie: cookie() }, body: JSON.stringify({ name, args }) })).text);
  expect(await call('constructor', [])).toEqual({ ok: false, error: 'Unknown call' });
  expect(await call('toString', [])).toEqual({ ok: false, error: 'Unknown call' });
  const { id } = JSON.parse((await request('/api/repo', { headers: { cookie: cookie() } })).text);
  expect(await call('exists', [id])).toEqual({ ok: true, result: true });
  expect(await call('exists', ['other'])).toEqual({ ok: true, result: false });
});

it('stays up after malformed addresses, with or without the token', async () => {
  expect((await request('//')).status).toBe(400);
  expect((await request('/%', { headers: { cookie: cookie() } })).status).toBe(400);
  expect((await request('/%E0%A4%A', { headers: { cookie: cookie() } })).status).toBe(400);
  expect((await request('/api/repo', { headers: { cookie: cookie() } })).status).toBe(200);
});

it('never hands the browser env files or build output', async () => {
  const repo = path.join(root, 'site');
  await fs.writeFile(path.join(repo, '.env'), 'SECRET=1');
  await fs.writeFile(path.join(repo, '.env.production'), 'SECRET=2');
  await fs.mkdir(path.join(repo, '.vercel'), { recursive: true });
  await fs.writeFile(path.join(repo, '.vercel/project.json'), '{}');
  const res = await request('/api/repo/files', { headers: { cookie: cookie() } });
  expect(res.status).toBe(200);
  expect(Object.keys(JSON.parse(res.text)).sort()).toEqual(['astro.config.mjs', 'src/pages/index.astro']);
});
