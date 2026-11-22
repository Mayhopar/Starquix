import { beforeEach, describe, expect, it } from 'vitest';
import { BUILDER, Directory, PRIVATE } from './directory';
import { memStore } from './test/fakes';

let store: ReturnType<typeof memStore>; let dir: Directory; let now = 0; let id = 0;
const msg = (from: number, text: string) => ({ update_id: ++id, message: { chat: { id: from }, from: { id: from }, text } });
beforeEach(() => { store = memStore(); now = Date.parse('2026-11-22T10:00:00Z'); id = 0; dir = new Directory({ storage: store }, undefined, () => now); });

describe('Directory', () => {
  it('a site code pairs once; reuse is refused; the user then routes to the site', async () => {
    const code = await dir.code('acme');
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/); // fits Telegram's start parameter
    expect([...store.m.keys()].some(k => k.includes(code))).toBe(false); // only the hash is stored
    expect(await dir.route(msg(7, `/start ${code}`))).toEqual({ kind: 'site', site: 'acme', paired: true });
    expect(await dir.route(msg(8, `/start ${code}`))).toMatchObject({ kind: 'reply', text: expect.stringContaining('expired or was already used') });
    expect(await dir.route(msg(7, 'Change the title'))).toEqual({ kind: 'site', site: 'acme' });
  });

  it('codes expire after 7 days', async () => {
    const code = await dir.code('acme');
    now += 7 * 24 * 3600_000 + 1;
    expect(await dir.route(msg(7, `/start ${code}`))).toMatchObject({ kind: 'reply' });
  });

  it('the builder code records the builder chat', async () => {
    const code = await dir.code(BUILDER);
    expect(await dir.route(msg(1, `/start ${code}`))).toMatchObject({ kind: 'reply', chat: 1, text: expect.stringContaining('builder') });
    expect(await store.get('builderChat')).toBe(1);
    expect(await dir.route(msg(1, 'hello'))).toMatchObject({ kind: 'reply', text: expect.stringContaining("You're the builder") });
  });

  it('strangers get "private"; stranger button taps are ignored', async () => {
    expect(await dir.route(msg(5, 'hi'))).toEqual({ kind: 'reply', chat: 5, text: PRIVATE });
    expect(await dir.route(msg(5, '/start'))).toEqual({ kind: 'reply', chat: 5, text: PRIVATE }); // found by search: no code
    expect(await dir.route({ update_id: ++id, callback_query: { id: 'x', data: 'p:1', from: { id: 5 }, message: { chat: { id: 5 } } } })).toEqual({ kind: 'ignore' });
  });

  it('a retried update id is dropped', async () => {
    const u = msg(5, 'hi');
    expect((await dir.route(u)).kind).toBe('reply');
    expect(await dir.route(u)).toEqual({ kind: 'ignore' });
  });
});
