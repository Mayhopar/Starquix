// A fetch must leave a repository every git can read (docs/decisions.md, "Why Two Git Engines?"):
// isomorphic-git 1.43 dropped a REF_DELTA whose base sits later in the pack, and stored thin packs as they came.
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { createEngine } from '../src/git/engine.mjs';
import { bareRepo, startGitServer } from './helpers/git-server.mjs';

const dirs = [];
const tmp = async () => { const d = await fsp.mkdtemp(path.join(os.tmpdir(), 'sq-fetch-')); dirs.push(d); return d; };
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => fsp.rm(d, { recursive: true, force: true }))); });
const author = { name: 'Starquix', email: 'noreply@starquix.app' };
const sysGit = (dir, ...args) => execFileSync('git', ['-C', dir, ...args]);
let root; let server; let crafted = null; // the next upload-pack answer's pack, when a test crafts one
beforeAll(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sq-fetch-remote-'));
  server = await startGitServer(root, { uploadPack: () => crafted });
});
afterAll(async () => { await server.close(); await fsp.rm(root, { recursive: true, force: true }); });

// --- pack shapes GitHub sends and a system-git server never does: a REF_DELTA before its base; a thin pack
// (a delta against an object only the client has) although isomorphic-git never asks for one ---
const varint = n => { const out = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return Buffer.from(out); };
function entryHeader(type, size) {
  const out = [(type << 4) | (size & 0x0f)]; size = Math.floor(size / 16);
  while (size) { out[out.length - 1] |= 0x80; out.push(size & 0x7f); size = Math.floor(size / 128); }
  return Buffer.from(out);
}
const TYPE = { commit: 1, tree: 2, blob: 3 };
/** `entries` in pack order: { type, data } or { delta: { baseOid, baseSize }, data } (an insert-only delta of `data`). */
function pack(entries) {
  const parts = [Buffer.from('PACK'), Buffer.alloc(4), Buffer.alloc(4)];
  parts[1].writeUInt32BE(2); parts[2].writeUInt32BE(entries.length);
  for (const e of entries) {
    if (!e.delta) { parts.push(entryHeader(TYPE[e.type], e.data.length), zlib.deflateSync(e.data)); continue; }
    const body = Buffer.concat([varint(e.delta.baseSize), varint(e.data.length), Buffer.from([e.data.length]), e.data]); // data < 128 bytes
    parts.push(entryHeader(7, body.length), Buffer.from(e.delta.baseOid, 'hex'), zlib.deflateSync(body));
  }
  const all = Buffer.concat(parts);
  return Buffer.concat([all, crypto.createHash('sha1').update(all).digest()]);
}

const BASE = Buffer.from('the base the delta points at\n');
const PAGE = Buffer.from('a page stored as a delta\n');
/** A bare repo whose main = commit → tree(page.astro = PAGE[, base.txt = BASE]); the next fetch gets `order(objects)`. */
function remoteServing(name, { baseInPack }) {
  const bare = path.join(root, bareRepo(root, name));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@a', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@a',
    GIT_AUTHOR_DATE: '1700000000 +0000', GIT_COMMITTER_DATE: '1700000000 +0000' };
  const run = (args, input) => execFileSync('git', ['-C', bare, ...args], { env, input }).toString().trim();
  const baseOid = run(['hash-object', '-w', '--stdin'], BASE); const pageOid = run(['hash-object', '-w', '--stdin'], PAGE);
  const tree = run(['mktree'], `100644 blob ${pageOid}\tpage.astro\n${baseInPack ? `100644 blob ${baseOid}\tbase.txt\n` : ''}`);
  const commit = run(['commit-tree', tree, '-m', 'one']);
  run(['update-ref', 'refs/heads/main', commit]);
  const raw = (type, oid) => execFileSync('git', ['-C', bare, 'cat-file', type, oid]);
  crafted = pack([{ type: 'commit', data: raw('commit', commit) }, { type: 'tree', data: raw('tree', tree) },
    { delta: { baseOid, baseSize: BASE.length }, data: PAGE }, ...(baseInPack ? [{ type: 'blob', data: BASE }] : [])]);
  return { url: server.url(path.basename(bare)), pageOid };
}
async function fetchInto(url, { hasBase }) {
  const dir = await tmp(); await git.init({ fs, dir, defaultBranch: 'main' });
  if (hasBase) await git.writeBlob({ fs, dir, blob: BASE }); // the client already has the base (no ref: no negotiation)
  const engine = createEngine(dir, { http }); await engine.setRemote(url);
  try { await engine.fetchRemote(); } finally { crafted = null; }
  return dir;
}

it('a REF_DELTA whose base comes later in the pack is kept (isomorphic-git dropped it from the index)', async () => {
  const { url, pageOid } = remoteServing('late', { baseInPack: true });
  const dir = await fetchInto(url, { hasBase: false });
  expect(Buffer.from((await git.readBlob({ fs, dir, oid: pageOid })).blob).toString()).toBe(PAGE.toString());
  expect(sysGit(dir, 'cat-file', '-p', pageOid).toString()).toBe(PAGE.toString());
});

it('a thin pack is completed before it is stored, so system git reads it (isomorphic-git stored it as-is)', async () => {
  const { url, pageOid } = remoteServing('thin', { baseInPack: false });
  const dir = await fetchInto(url, { hasBase: true });
  expect(Buffer.from((await git.readBlob({ fs, dir, oid: pageOid })).blob).toString()).toBe(PAGE.toString());
  expect(sysGit(dir, 'cat-file', '-p', pageOid).toString()).toBe(PAGE.toString());
  sysGit(dir, 'fsck', '--no-dangling'); // throws on an unreadable object
});
