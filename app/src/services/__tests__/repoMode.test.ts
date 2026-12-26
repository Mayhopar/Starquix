// Repo mode (`npx starquix`, packages/starquix): the editor opens the one repo the host serves. Its first run in a
// browser fills the Dexie rows from the repo before the editor mounts; later runs reuse them.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '@/db';
import { readProjectFiles } from '@/db/projectFiles';
import { isLocalProjectId } from '@/utils/localMode';
import { openRepoProject } from '../repoMode';

const ID = 'repo_0123456789abcdef';
const b64 = (s: string) => ({ $b64: Buffer.from(s).toString('base64') });
let calls: string[] = [];

beforeEach(async () => {
  await db.delete(); await db.open(); calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url === '/api/repo') return Response.json({ id: ID, name: 'site' });
    if (url === '/api/repo/files') return Response.json({ 'src/pages/index.astro': b64('<h1>Home</h1>') });
    return new Response('no', { status: 404 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('openRepoProject', () => {
  it('first run: creates the project row, fills its files from the repo and marks them the truth', async () => {
    expect(await openRepoProject()).toBe(ID);
    expect(await db.projects.get(ID)).toMatchObject({ id: ID, name: 'site', filesTruth: true });
    expect(await readProjectFiles(ID)).toEqual({ 'src/pages/index.astro': '<h1>Home</h1>' });
    expect(isLocalProjectId(ID)).toBe(true);
  });

  it('a later run reuses the rows: the repo files are not fetched again', async () => {
    await openRepoProject(); calls = [];
    expect(await openRepoProject()).toBe(ID);
    expect(calls).toEqual(['/api/repo']);
  });

  it('a refused host is an error, not an empty project', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Forbidden', { status: 403 })));
    await expect(openRepoProject()).rejects.toThrow('403');
    expect(await db.projects.count()).toBe(0);
  });
});
