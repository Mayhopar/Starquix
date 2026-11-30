import { chmodSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Repo, remoteHead, revert, safePath } from './repo';
import { gitServer, sh } from './test/git-server';

let srv: Awaited<ReturnType<typeof gitServer>>;
const remote = () => ({ url: srv.url, token: 'secret?expires=9999999999' });
beforeEach(async () => {
  srv = await gitServer({ 'src/pages/index.astro': '<h1>Old title</h1>\n', 'src/content/blog/hello.md': '---\ntitle: Hello\n---\nHi\n', 'public/logo.png': '\0PNG' });
});
afterEach(() => srv.close());

describe('safePath', () => {
  it('keeps normal paths, refuses escapes and protected files', () => {
    expect(safePath('./src/pages/index.astro')).toBe('src/pages/index.astro');
    expect(safePath('/public/uploads/a.jpg')).toBe('public/uploads/a.jpg');
    for (const bad of ['../x', 'src/../../x', '.git/config', 'node_modules/a.js', 'dist/index.html', '.starquix/project.json', 'wrangler.jsonc', 'package.json', 'AGENTS.md', 'sq-build.txt', '', '.'])
      expect(safePath(bad), bad).toBeNull();
    expect(safePath('src/package.json')).toBe('src/package.json'); // only the root one is protected
  });
});

describe('Repo against a smart-HTTP git server', () => {
  it('C1 a repository that is not there (or not ours any more) is no-access', async () => {
    await expect(Repo.clone({ url: srv.url.replace('site.git', 'gone.git'), token: 't' }, 'main')).rejects.toMatchObject({ code: 'no-access' });
  });

  it('C9 a push the server refuses as a protected branch is protected, not a moved branch', async () => {
    const hook = `${srv.bare}/hooks/pre-receive`;
    writeFileSync(hook, '#!/bin/sh\necho "GH006: Protected branch update failed for refs/heads/main." >&2\nexit 1\n'); chmodSync(hook, 0o755);
    const repo = await Repo.clone(remote(), 'main');
    await repo.branch('c-1'); await repo.write('src/x.astro', 'x'); await repo.commit('x');
    await expect(repo.push('main')).rejects.toMatchObject({ code: 'protected' });
  });

  it('revert works on the branch it is given', async () => {
    sh(srv.bare, 'branch', 'trunk', 'main');
    const repo = await Repo.clone(remote(), 'trunk');
    await repo.branch('c-1'); await repo.write('src/x.astro', 'x');
    const published = (await repo.commit('x'))!;
    await repo.push('trunk');
    const undo = await revert(remote(), published, 'trunk');
    expect(await remoteHead(remote(), 'trunk')).toBe(undo);
    expect(await remoteHead(remote(), 'main')).not.toBe(undo);
  });

  it('search shows the text around a match, also inside a very long line', async () => {
    const repo = await Repo.clone(remote(), 'main');
    await repo.write('src/long.astro', `<div class="${'a '.repeat(500)}">Proudly powered by WordPress</div>`);
    const [hit] = await repo.search('proudly powered');
    expect(hit).toMatch(/^src\/long\.astro:1: …(a )+">Proudly powered by WordPress<\/div>$/);
    expect(hit.length).toBeLessThan(400);
  });

  it('clones main, edits on a branch, pushes it; main is untouched', async () => {
    const base = await remoteHead(remote());
    const repo = await Repo.clone(remote(), 'main');
    expect(repo.head).toBe(base);
    expect(await repo.list()).toEqual(['public/logo.png', 'src/content/blog/hello.md', 'src/pages/index.astro']);
    expect(await repo.search('old TITLE')).toEqual(['src/pages/index.astro:1: <h1>Old title</h1>']);
    expect(await repo.search('PNG')).toEqual([]); // binary skipped

    await repo.branch('c-test1');
    await repo.write('src/pages/index.astro', '<h1>New title</h1>\n');
    await repo.write('public/uploads/p.jpg', new Uint8Array([0, 1, 2]));
    expect(await repo.remove('src/content/blog/hello.md')).toBe(true);
    const commit = await repo.commit('Change title');
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(await repo.commit('again')).toBeNull(); // nothing left to commit
    await repo.push('c-test1', true);

    expect(sh(srv.bare, 'rev-parse', 'refs/heads/c-test1')).toBe(commit);
    expect(sh(srv.bare, 'rev-parse', 'refs/heads/main')).toBe(base);
    expect(sh(srv.bare, 'show', `${commit}:src/pages/index.astro`)).toBe('<h1>New title</h1>');
    expect(sh(srv.bare, 'ls-tree', '-r', '--name-only', commit)).toBe('public/logo.png\npublic/uploads/p.jpg\nsrc/pages/index.astro');
  });

  it('a follow-up commit lands on the same branch', async () => {
    const repo = await Repo.clone(remote(), 'main');
    await repo.branch('c-test2'); await repo.write('a.txt', '1'); await repo.commit('one'); await repo.push('c-test2', true);
    const again = await Repo.clone(remote(), 'c-test2');
    await again.write('a.txt', '2'); const two = await again.commit('two'); await again.push('c-test2', true);
    expect(sh(srv.bare, 'rev-parse', 'refs/heads/c-test2')).toBe(two);
    expect(sh(srv.bare, 'rev-list', '--count', 'main..c-test2')).toBe('2');
  });

  it('publish: fast-forwards main to the branch; refused once main moved', async () => {
    const repo = await Repo.clone(remote(), 'main');
    await repo.branch('c-test3'); await repo.write('a.txt', 'x'); const commit = await repo.commit('x'); await repo.push('c-test3', true);

    const pub = await Repo.clone(remote(), 'c-test3', 2);
    await pub.push('main');
    expect(sh(srv.bare, 'rev-parse', 'refs/heads/main')).toBe(commit);

    // a second change whose base is now stale
    const stale = await Repo.clone(remote(), 'main');
    await stale.branch('c-test4'); await stale.write('b.txt', 'y'); await stale.commit('y'); await stale.push('c-test4', true);
    srv.pushFromBuilder('builder.txt', 'b');
    const late = await Repo.clone(remote(), 'c-test4', 2);
    await expect(late.push('main')).rejects.toThrow();
    expect(sh(srv.bare, 'log', '-1', '--format=%s', 'main')).toBe('builder edit');
  });

  it('revert: undoes the published commit while it is main; refuses after main moved', async () => {
    const base = await remoteHead(remote());
    const repo = await Repo.clone(remote(), 'main');
    await repo.branch('c-test5'); await repo.write('src/pages/index.astro', 'changed'); const commit = await repo.commit('c'); await repo.push('c-test5', true);
    await (await Repo.clone(remote(), 'c-test5', 2)).push('main');

    const undo = await revert(remote(), commit!, 'main');
    expect(sh(srv.bare, 'rev-parse', 'refs/heads/main')).toBe(undo);
    expect(sh(srv.bare, 'rev-parse', 'main^{tree}')).toBe(sh(srv.bare, 'rev-parse', `${base}^{tree}`));
    expect(sh(srv.bare, 'rev-parse', 'main^')).toBe(commit);

    await expect(revert(remote(), commit!, 'main')).rejects.toMatchObject({ code: 'moved' });
  });

  it('remoteHead: null for a missing branch', async () => {
    expect(await remoteHead(remote(), 'nope')).toBeNull();
  });
});
