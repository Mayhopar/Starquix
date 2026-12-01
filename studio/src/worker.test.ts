import { describe, expect, it } from 'vitest';
import worker, { same, siteConfig } from './worker';

const env = { WEBHOOK_SECRET: 'hook', ADMIN_SECRET: 'admin' } as any; // the DOs are never reached by these requests

describe('worker auth', () => {
  it('rejects a webhook without the secret header', async () => {
    const r = await worker.fetch(new Request('https://s/tg', { method: 'POST', body: '{}', headers: { 'x-telegram-bot-api-secret-token': 'nope' } }), env);
    expect(r.status).toBe(403);
  });
  it('rejects admin calls without the bearer secret', async () => {
    const r = await worker.fetch(new Request('https://s/admin/owner', { method: 'POST', headers: { authorization: 'Bearer wrong' } }), env);
    expect(r.status).toBe(401);
  });
  it('same() compares whole strings', () => {
    expect(same('abc', 'abc')).toBe(true);
    expect(same('abc', 'abcd')).toBe(false);
    expect(same(null, 'abc')).toBe(false);
    expect(same('', '')).toBe(false); // an unset secret never matches
  });
});

describe('siteConfig', () => {
  const ok = { id: 'acme', name: 'Acme', repo: 'oleg/acme', installation: 187568912, liveUrl: 'https://acme.com/', previewHost: 'acme.oleg.workers.dev', clients: true };
  it('accepts a full config, trims the live URL, keeps the branch (default main)', () => {
    expect(siteConfig(ok)).toEqual({ ...ok, liveUrl: 'https://acme.com', branch: 'main' });
    expect(siteConfig({ ...ok, branch: 'trunk' })).toMatchObject({ branch: 'trunk' });
  });
  it('refuses bad ids, repos, branches, installations and non-https URLs', () => {
    expect(siteConfig({ ...ok, id: '../x' })).toMatch(/^id/);
    expect(siteConfig({ ...ok, repo: 'acme' })).toBe('repo: owner/name');
    expect(siteConfig({ ...ok, branch: '../x' })).toBe('branch: a git branch name');
    expect(siteConfig({ ...ok, branch: '-x' })).toBe('branch: a git branch name');
    expect(siteConfig({ ...ok, installation: 'x' })).toBe('installation: a GitHub installation id');
    expect(siteConfig({ ...ok, previewHost: '' })).toBe('previewHost required');
    expect(siteConfig({ ...ok, liveUrl: 'http://acme.com' })).toBe('liveUrl must be https');
  });
  it('needs clients as true/false and an id of at most 48 characters (button data fits 64 bytes)', () => {
    expect(siteConfig({ ...ok, clients: 'yes' })).toBe('clients must be true or false');
    expect(siteConfig({ ...ok, id: 'a'.repeat(49) })).toMatch(/^id/);
    expect(siteConfig({ ...ok, id: 'a'.repeat(48) })).toMatchObject({ id: 'a'.repeat(48) });
  });
});

describe('GitHub setup pages', () => {
  it('a setup page without a live setup link is refused (only the app starts one)', async () => {
    const dir = { get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: false })) }), idFromName: () => 'd' };
    const r = await worker.fetch(new Request('https://s/github/setup?state=forged'), { ...env, DIRECTORY: dir });
    expect(r.status).toBe(404);
  });
  it('the setup page sends GitHub a manifest: contents write, no webhook, back to this bot', async () => {
    const dir = { get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: true })) }), idFromName: () => 'd' };
    const html = await (await worker.fetch(new Request('https://bot.example/github/setup?state=S1'), { ...env, DIRECTORY: dir })).text();
    expect(html).toContain('action="https://github.com/settings/apps/new?state=S1"');
    const manifest = JSON.parse(/value='([^']+)'/.exec(html)![1].replace(/&#39;/g, "'"));
    expect(manifest).toMatchObject({ public: false, redirect_url: 'https://bot.example/github/callback', setup_url: 'https://bot.example/github/installed',
      hook_attributes: { active: false }, default_permissions: { contents: 'write', metadata: 'read' } });
  });
});
