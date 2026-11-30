import { beforeEach, describe, expect, it } from 'vitest';
import { Directory, PRIVATE } from './directory';
import { fromTelegram } from './telegram';
import { memStore } from './test/fakes';

let store: ReturnType<typeof memStore>; let dir: Directory; let now = 0; let id = 0;
const OWNER_ID = 1;
const msg = (from: number, text: string) => fromTelegram({ update_id: ++id, message: { chat: { id: from }, from: { id: from }, text } })!;
const tap = (from: number, data: string) => fromTelegram({ update_id: ++id, callback_query: { id: `cb${id}`, data, from: { id: from }, message: { chat: { id: from } } } })!;
const call = (path: string, body: unknown = {}) =>
  dir.fetch(new Request(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) })).then(r => r.json() as Promise<any>);
const site = (sid: string, name: string, clients: boolean) => call('/site', { id: sid, name, clients });
async function owner(name = 'Jane') { const { code } = await call('/owner-code', { name }); await dir.route(msg(OWNER_ID, `/start ${code}`)); }
async function client(user: number, sid = 'acme') { const code = await dir.code(sid); return dir.route(msg(user, `/start ${code}`)); }
beforeEach(() => { store = memStore(); now = Date.parse('2026-11-29T10:00:00Z'); id = 0; dir = new Directory({ storage: store }, undefined, () => now); });

describe('Directory: the owner', () => {
  it('A3 the owner link records the owner with the name from the app', async () => {
    const { code } = await call('/owner-code', { name: '  Jane  ' });
    expect(await dir.route(msg(OWNER_ID, `/start ${code}`))).toMatchObject({ kind: 'reply', chat: OWNER_ID, text: expect.stringContaining("You're the owner") });
    expect(await call('/owner')).toEqual({ owner: { user: OWNER_ID, chat: OWNER_ID, name: 'Jane' } });
  });
  it('F3 on Slack the owner sends the code itself; replies go to that DM', async () => {
    const { code } = await call('/owner-code', { name: 'Jane' });
    const dm = { event: 'Ev1', user: 'U1', chat: 'D1', name: 'Jane D', text: code, photos: [], start: code };
    expect(await dir.route(dm)).toEqual({ kind: 'reply', chat: 'D1', text: "You're the owner. Write to me to change any of your sites." });
    expect(await call('/owner')).toEqual({ owner: { user: 'U1', chat: 'D1', name: 'Jane' } });
    await site('acme', 'Acme', true);
    expect(await dir.route({ ...dm, event: 'Ev2', text: 'Change the title', start: undefined })).toEqual({ kind: 'site', site: 'acme', role: 'owner' });
  });
  it('D21 the owner name is required and at most 40 characters', async () => {
    expect(await call('/owner-code', { name: '   ' })).toEqual({ error: 'name required' });
    expect(await call('/owner-code', { name: 'x'.repeat(41) })).toEqual({ error: 'name: at most 40 characters' });
  });
  it('A4 a new owner link used by another account replaces the owner', async () => {
    await owner();
    const { code } = await call('/owner-code', { name: 'Jane' });
    await dir.route(msg(2, `/start ${code}`));
    expect((await call('/owner')).owner.user).toBe(2);
    expect(await dir.route(msg(OWNER_ID, 'hi'))).toEqual({ kind: 'reply', chat: OWNER_ID, text: PRIVATE });
  });
  it('A6 no sites yet', async () => {
    await owner();
    expect(await dir.route(msg(OWNER_ID, 'hi'))).toMatchObject({ kind: 'reply', text: expect.stringMatching(/^No sites yet\./) });
  });
  it('A7 one site: straight to it', async () => {
    await owner(); await site('acme', 'Acme', false);
    expect(await dir.route(msg(OWNER_ID, 'Change the title'))).toEqual({ kind: 'site', site: 'acme', role: 'owner' });
  });
  it('A8/A9 two sites: "Which site?"; the message is kept and goes to the picked site', async () => {
    await owner(); await site('beta', 'Beta', false); await site('acme', 'Acme', false);
    const m = msg(OWNER_ID, 'Change the title');
    expect(await dir.route(m)).toEqual({ kind: 'reply', chat: OWNER_ID, text: 'Which site?',
      buttons: [[{ text: 'Acme', data: 's:acme' }], [{ text: 'Beta', data: 's:beta' }]] });
    expect(await dir.route(tap(OWNER_ID, 's:beta'))).toMatchObject({ kind: 'site', site: 'beta', role: 'owner', msg: m, callback: expect.any(String) });
    expect(await dir.route(msg(OWNER_ID, 'And the footer'))).toEqual({ kind: 'site', site: 'beta', role: 'owner' });
  });
  it('A10 "/site" asks again; a pick with nothing kept just confirms', async () => {
    await owner(); await site('acme', 'Acme', false); await site('beta', 'Beta', false);
    expect(await dir.route(msg(OWNER_ID, '/site'))).toMatchObject({ text: 'Which site?' });
    expect(await dir.route(tap(OWNER_ID, 's:acme'))).toMatchObject({ kind: 'reply', text: 'Now working on Acme.' });
  });
  it('A11 a removed site is forgotten', async () => {
    await owner(); await site('acme', 'Acme', false); await site('beta', 'Beta', false);
    await dir.route(msg(OWNER_ID, '/site')); await dir.route(tap(OWNER_ID, 's:beta'));
    await call('/unsite', { id: 'beta' });
    expect(await dir.route(msg(OWNER_ID, 'hi'))).toEqual({ kind: 'site', site: 'acme', role: 'owner' });
  });
  it("owner taps route to the site named in the button; unknown sites are ignored", async () => {
    await owner(); await site('acme', 'Acme', false); await site('beta', 'Beta', false);
    expect(await dir.route(tap(OWNER_ID, 'p:abc123def456:beta'))).toEqual({ kind: 'site', site: 'beta', role: 'owner' });
    expect(await dir.route(tap(OWNER_ID, 'p:abc123def456:gone'))).toEqual({ kind: 'ignore' });
  });
  it('A18 the owner paired as a client is still the owner', async () => {
    await owner(); await site('acme', 'Acme', true);
    await client(OWNER_ID);
    expect(await dir.route(msg(OWNER_ID, 'hi'))).toEqual({ kind: 'site', site: 'acme', role: 'owner' });
  });
});

describe('Directory: clients', () => {
  beforeEach(async () => { await owner(); await site('acme', 'Acme', true); });
  it('A12 an invite pairs once; reuse is refused; the client then routes to the site', async () => {
    const code = await dir.code('acme');
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/); // fits Telegram's start parameter
    expect([...store.m.keys()].some(k => k.includes(code!))).toBe(false); // only the hash is stored
    expect(await dir.route(msg(7, `/start ${code}`))).toEqual({ kind: 'site', site: 'acme', role: 'client', paired: true });
    expect(await dir.route(msg(8, `/start ${code}`))).toMatchObject({ kind: 'reply', text: expect.stringContaining('expired or was already used') });
    expect(await dir.route(msg(7, 'Change the title'))).toEqual({ kind: 'site', site: 'acme', role: 'client' });
  });
  it('A5 codes expire after 7 days', async () => {
    const code = await dir.code('acme');
    now += 7 * 24 * 3600_000 + 1;
    expect(await dir.route(msg(7, `/start ${code}`))).toMatchObject({ kind: 'reply' });
  });
  it('A15/A14 no invite while clients are off; an older invite stops working', async () => {
    const code = await dir.code('acme');
    await site('acme', 'Acme', false);
    expect(await dir.code('acme')).toBeNull();
    expect(await dir.route(msg(7, `/start ${code}`))).toMatchObject({ kind: 'reply', text: expect.stringContaining('expired') });
  });
  it('A16 a client of a site with clients off is told who handles it', async () => {
    await client(7); await site('acme', 'Acme', false);
    expect(await dir.route(msg(7, 'hi'))).toEqual({ kind: 'reply', chat: 7, text: 'Acme is handled by Jane directly now.' });
  });
  it('A17 a client of a removed site', async () => {
    await client(7); await call('/unsite', { id: 'acme' });
    expect(await dir.route(msg(7, 'hi'))).toEqual({ kind: 'reply', chat: 7, text: 'This site is no longer connected to Agent.' });
  });
  it("A19 a client's tap reaches only their own site", async () => {
    await site('beta', 'Beta', true); await client(7);
    expect(await dir.route(tap(7, 'c:abc123def456:acme'))).toEqual({ kind: 'site', site: 'acme', role: 'client' });
    expect(await dir.route(tap(7, 'p:abc123def456:beta'))).toEqual({ kind: 'ignore' });
  });
});

describe('Directory: strangers, retries, setup order', () => {
  it('A1/A2 strangers get "private"; their taps are ignored', async () => {
    expect(await dir.route(msg(5, 'hi'))).toEqual({ kind: 'reply', chat: 5, text: PRIVATE });
    expect(await dir.route(msg(5, '/start'))).toEqual({ kind: 'reply', chat: 5, text: PRIVATE }); // found by search: no code
    expect(await dir.route(tap(5, 'p:1:acme'))).toEqual({ kind: 'ignore' });
  });
  it('A20 a retried update id is dropped', async () => {
    const u = msg(5, 'hi');
    expect((await dir.route(u)).kind).toBe('reply');
    expect(await dir.route(u)).toEqual({ kind: 'ignore' });
  });
  it('F6 a repeated Slack event id is dropped; Telegram ids keep their own order', async () => {
    const slackMsg = { event: 'Ev1', user: 'U5', chat: 'D5', name: '', text: 'hi', photos: [] };
    expect((await dir.route(slackMsg)).kind).toBe('reply');
    expect(await dir.route(slackMsg)).toEqual({ kind: 'ignore' });
    expect((await dir.route({ ...slackMsg, event: 'Ev2' })).kind).toBe('reply');
    expect((await dir.route(msg(5, 'hi'))).kind).toBe('reply');
  });
  it('A21 clients cannot be turned on before an owner exists', async () => {
    expect(await site('acme', 'Acme', true)).toEqual({ error: 'register as owner first' });
    expect(await site('acme', 'Acme', false)).toEqual({ ok: true });
  });
});

describe("Directory: Agent's GitHub access (C1, spike J-S3)", () => {
  const APP = { id: 7, slug: 'starquix-agent-abc', pem: 'PEM', owner: 'oleg' };
  it('the app and its installation are kept only for the setup that started them', async () => {
    expect(await call('/github')).toEqual({ app: null, installation: null });
    const { state } = await call('/github-start');
    expect(state).toMatch(/^[\w-]{20,}$/);
    expect(await call('/github-check', { state })).toEqual({ ok: true });
    expect(await call('/github-app', { state: 'forged', app: APP })).toEqual({ error: 'unknown setup' });
    expect(await call('/github-app', { state, app: APP })).toEqual({ ok: true });
    expect(await call('/github-installed', { state: 'forged', installation: 5 })).toEqual({ error: 'unknown setup' });
    expect(await call('/github-installed', { state, installation: '187568912' })).toEqual({ ok: true });
    expect(await call('/github')).toEqual({ app: APP, installation: 187568912 });
  });
  it('a setup link expires after an hour', async () => {
    const { state } = await call('/github-start');
    now += 3600_001;
    expect(await call('/github-check', { state })).toEqual({ ok: false });
    expect(await call('/github-app', { state, app: APP })).toEqual({ error: 'unknown setup' });
  });
});
