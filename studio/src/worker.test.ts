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
  const ok = { id: 'acme', name: 'Acme', repo: 'acme', remote: 'https://a.artifacts.cloudflare.net/git/starquix/acme.git', worker: 'sq-acme', liveUrl: 'https://acme.com/', previewHost: 'sq-acme.jane.workers.dev', clients: true };
  it('accepts a full config and trims the live URL', () => {
    expect(siteConfig(ok)).toEqual({ ...ok, liveUrl: 'https://acme.com' });
  });
  it('refuses bad ids, missing fields, non-https URLs', () => {
    expect(siteConfig({ ...ok, id: '../x' })).toMatch(/^id/);
    expect(siteConfig({ ...ok, worker: '' })).toBe('worker required');
    expect(siteConfig({ ...ok, liveUrl: 'http://acme.com' })).toBe('liveUrl must be https');
  });
  it('needs clients as true/false and an id of at most 48 characters (button data fits 64 bytes)', () => {
    expect(siteConfig({ ...ok, clients: 'yes' })).toBe('clients must be true or false');
    expect(siteConfig({ ...ok, id: 'a'.repeat(49) })).toMatch(/^id/);
    expect(siteConfig({ ...ok, id: 'a'.repeat(48) })).toMatchObject({ id: 'a'.repeat(48) });
  });
});
