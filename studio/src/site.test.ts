import { beforeEach, describe, expect, it } from 'vitest';
import { BudgetError } from './agent';
import { BUILD_MS, NO_START_MS, POLL_MS, Site, previewUrl, realDeps, type State } from './site';
import { CFG, fakeWorld, memStore } from './test/fakes';

const CLIENT = 42; const OWNER = 999; // fakeWorld's owner is { chat: 999, name: 'Jane' }
const msg = (text: string, extra: Record<string, unknown> = {}, chat = CLIENT) =>
  ({ message: { chat: { id: chat }, from: { id: chat, first_name: 'Ann' }, text, ...extra } });
const tap = (data: string, chat = OWNER) => ({ callback_query: { id: 'cb', data, from: { id: chat }, message: { chat: { id: chat } } } });
const ownerTap = (data: string) => site.update(tap(data), false, 'owner');
const id = (commit: string) => `${commit.slice(0, 12)}:acme`; // button data: <action>:<sha12>:<site>

let w: ReturnType<typeof fakeWorld>; let store: ReturnType<typeof memStore>; let site: Site;
const state = async () => (await store.get<State>('state'))!;
const env = (daily = '2000000') => ({ DAILY_TOKENS: daily } as any);
beforeEach(async () => {
  w = fakeWorld(); store = memStore();
  site = new Site({ storage: store }, env(), w.deps);
  await store.put('config', CFG);
});

/** Message → agent → branch pushed → preview marker served → preview sent. Returns the draft commit. */
async function toPreview(text = 'Change the title') {
  await site.update(msg(text), false);
  await site.alarm(); // agent runs, pushes the branch
  const s = await state(); expect(s.kind).toBe('building');
  const { branch, commit } = (s as any).change;
  w.markers[previewUrl(branch, CFG)] = commit;
  await site.alarm();
  expect((await state()).kind).toBe('preview');
  return { branch, commit: commit as string };
}

/** The asker's message → agent → preview served → preview sent. Returns the draft commit. */
async function preview(asker: 'client' | 'owner' = 'client', text = 'Change the title') {
  await site.update(msg(text, {}, asker === 'owner' ? OWNER : CLIENT), false, asker);
  await site.alarm();
  const { branch, commit } = (await state() as any).change;
  w.markers[previewUrl(branch, CFG)] = commit;
  await site.alarm();
  return commit as string;
}

describe('Site', () => {
  it('pairing sends the welcome', async () => {
    await site.update(msg('/start abc'), true);
    expect(w.last()).toContain('I look after Acme');
  });

  it('request → draft branch → preview with Publish/Change; main untouched', async () => {
    await site.update(msg('Change the title'), false);
    expect(w.last()).toBe('On it…');
    expect(store.alarm()).not.toBeNull();
    await site.alarm();
    const s = await state() as any;
    expect(s).toMatchObject({ kind: 'building', change: { base: 'base0', branch: 'c-r1', summary: 'Title changed.' } });
    expect(w.refs['c-r1']).toBe(s.change.commit);
    expect(w.refs.main).toBe('base0');
    expect(w.last()).toContain('Building a preview');

    await site.alarm(); // marker not there yet: keep polling
    expect((await state()).kind).toBe('building');
    w.markers[previewUrl('c-r1', CFG)] = s.change.commit;
    await site.alarm();
  });

  it('Publish fast-forwards main, waits for the live site, then offers Undo; Undo reverts', async () => {
    const { commit } = await toPreview();
    await ownerTap(`p:${id(commit)}`);
    expect(w.answers.at(-1)!.text).toBe('Publishing…');
    await site.alarm();
    expect(w.refs.main).toBe(commit);
    expect(w.clones.at(-1)).toEqual({ ref: 'c-r1', depth: 2 });
    expect(w.last()).toContain('Publishing');

    await site.alarm(); // live site still old
    expect((await state()).kind).toBe('publishing');
    w.markers[CFG.liveUrl] = commit;
    await site.alarm();
    expect(w.sent.find(s => s.chat === OWNER && s.text.startsWith('Live'))).toMatchObject({ text: 'Live ✅ https://acme.com', buttons: [{ text: 'Undo', callback_data: `u:${id(commit)}` }] });
    expect(w.sent.find(s => s.chat === CLIENT && s.text.startsWith('Live'))).toEqual({ chat: CLIENT, text: 'Live ✅ https://acme.com', buttons: undefined });
    expect(await state()).toEqual({ kind: 'idle', live: { commit, chat: OWNER } });

    await ownerTap(`u:${id(commit)}`);
    await site.alarm();
    const undo = w.refs.main;
    expect(w.parents[undo]).toBe(commit);
    w.markers[CFG.liveUrl] = undo;
    await site.alarm();
    expect(w.last()).toContain('Undone ✅');
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('an old preview button is refused', async () => {
    await toPreview();
    await ownerTap('p:deadbeef0000:acme');
    expect(w.answers.at(-1)!.text).toBe('This preview is outdated.');
    expect((await state()).kind).toBe('preview');
  });

  it('main moved before Publish → the change is redone on the new main (new branch, new preview)', async () => {
    const { commit } = await toPreview();
    w.refs.main = 'builder1';
    await ownerTap(`p:${id(commit)}`);
    await site.alarm();
    expect(w.refs.main).toBe('builder1');
    expect(w.last()).toContain('Redoing the change');
    const s = await state() as any;
    expect(s).toMatchObject({ kind: 'working', change: { requests: ['Change the title'] } });
    expect(s.change.branch).not.toBe('c-r1');
    await site.alarm();
    expect((await state() as any).change.base).toBe('builder1');
  });

  it('a redo after main moved sends all follow-ups as one request (none are done on the new main)', async () => {
    await toPreview();
    await site.update(msg('Make it bigger'), false);
    await site.alarm();
    const { branch, commit } = (await state() as any).change;
    w.markers[previewUrl(branch, CFG)] = commit;
    await site.alarm();
    w.refs.main = 'builder1';
    await ownerTap(`p:${id(commit)}`);
    await site.alarm();
    expect((await state() as any).change.requests).toEqual(['1. Change the title\n2. Make it bigger']);
  });

  it('a failed follow-up returns to the previous preview without the failed request', async () => {
    const { commit } = await toPreview();
    w.setAgent(async () => { throw new Error('model 500'); });
    await site.update(msg('Make it bigger'), false);
    await site.alarm();
    expect(await state()).toMatchObject({ kind: 'preview', change: { commit, requests: ['Change the title'], photos: [] } });
  });

  it('a follow-up continues the same draft branch and keeps its base', async () => {
    const { branch, commit } = await toPreview();
    await site.update(msg('Make it bigger'), false);
    expect(w.last()).toBe('On it…'); // it may be only a question (owner 2026-12-01: "Updating the draft…" before an answer)
    await site.alarm();
    expect(w.clones.at(-1)).toEqual({ ref: branch, depth: undefined });
    const s = await state() as any;
    expect(s.change).toMatchObject({ branch, base: 'base0', requests: ['Change the title', 'Make it bigger'] });
    expect(w.parents[s.change.commit]).toBe(commit);
  });

  it('messages during work are queued and run after the preview as a follow-up', async () => {
    await site.update(msg('Change the title'), false);
    await site.update(msg('Also the footer'), false);
    expect(w.last()).toBe("I'm still editing the site for \"Change the title\". I'll do this right after.");
    await site.alarm();
    const { branch, commit } = (await state() as any).change;
    w.markers[previewUrl(branch, CFG)] = commit;
    await site.alarm();
    expect(await state()).toMatchObject({ kind: 'working', change: { requests: ['Change the title', 'Also the footer'] } });
    expect(await store.get('queue')).toEqual([]);
  });

  it('a message during a build says what is being built and for how long', async () => {
    await site.update(msg('Make the background grey'), false);
    await site.alarm();
    w.tick(3 * 60_000);
    await site.update(msg('status?'), false);
    expect(w.last()).toBe('I\'m building the preview of "Make the background grey" (3 min so far). I\'ll do this right after.');
  });

  it('a lost alarm is re-armed by the next message (never stuck)', async () => {
    await site.update(msg('Make the background grey'), false);
    await site.alarm();
    store.clearAlarm(); // e.g. evicted mid-poll
    await site.update(msg('status?'), false);
    expect(store.alarm()).not.toBeNull();
  });

  it('no change made → the answer comes with a picture of the site; the owner hears what the client asked; nothing is built', async () => {
    w.setAgent(async () => ({ summary: 'Which page?', tokens: 5 }));
    await site.update(msg('send me a preview'), false);
    await site.alarm();
    expect(w.photos.at(-1)).toEqual({ chat: CLIENT, caption: 'Which page?\n\nYour site: https://acme.com', buttons: undefined });
    expect(w.sent.find(s => s.chat === OWNER)!.text).toBe('Ann asked: “send me a preview”\nNothing changed. Agent answered: Which page?');
    expect(await state()).toEqual({ kind: 'idle' });
    expect(Object.keys(w.refs)).toEqual(['main']);
  });

  it('no picture when the screenshot fails: the answer and the link as text', async () => {
    w.deps.screenshot = async () => null;
    w.setAgent(async () => ({ summary: 'Which page?', tokens: 5 }));
    await site.update(msg('change it', {}, OWNER), false, 'owner');
    await site.alarm();
    expect(w.last()).toBe('Which page?\n\nYour site: https://acme.com');
    expect(w.sent.some(s => s.text.includes('asked'))).toBe(false); // the owner asked: no note to themself
  });

  it('a photo is saved into public/uploads and handed to the agent', async () => {
    let got: string[] = [];
    w.setAgent(async o => { got = o.photos; await o.repo.write('src/content/blog/new.md', 'x'); return { summary: 'Posted.', tokens: 1 }; });
    await site.update(msg('', { caption: 'New post with this', photo: [{ file_id: 'small' }, { file_id: 'big' }] }), false);
    await site.alarm();
    expect(got).toEqual([expect.stringMatching(/^public\/uploads\/2026-11-22-r\d+\.jpg$/)]);
  });

  it('remembers each chat across drafts: a draft whose preview never built, then "where is it?" (owner 2026-12-01)', async () => {
    const seen: Array<[number, unknown]> = [];
    w.setAgent(async o => { seen.push([o.history.length, o.history]); await o.repo.write('src/pages/index.astro', 'Zalupa'); return { summary: 'Done: the headline says Zalupa.', tokens: 10 }; });
    await site.update(msg('write zalupa in the title', {}, OWNER), false, 'owner');
    await site.alarm();
    w.tick(BUILD_MS + POLL_MS); await site.alarm(); // the preview never comes up → idle, the draft is gone
    expect((await state()).kind).toBe('idle');
    await site.update(msg("Bro where's zalupa", {}, OWNER), false, 'owner');
    await site.update(msg('Add a photo', {}, CLIENT), false); // queued behind the owner's change
    await site.alarm();
    expect(seen[1][1]).toEqual([{ role: 'user', content: 'write zalupa in the title' }, { role: 'assistant', content: 'Done: the headline says Zalupa.' },
      { role: 'assistant', content: "The preview didn't build. Nothing on your live site changed." }]);
    w.tick(BUILD_MS + POLL_MS); await site.alarm(); // fails again; the client's message runs next
    await site.alarm();
    expect(seen.map(([n]) => n)).toEqual([0, 3, 0]); // a client's chat never sees the owner's
  });

  it('a preview that never comes up → client told, builder escalated, back to idle', async () => {
    await site.update(msg('Change the title'), false);
    await site.alarm();
    w.tick(BUILD_MS + POLL_MS);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CLIENT && s.text.includes("didn't build"))!.text).toBe("The preview didn't build. Nothing on your live site changed. I've told Jane.");
    expect(w.sent.find(s => s.chat === OWNER)!.text).toMatch(/Acme: preview of c-r1 .* did not come up/);
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('Cloudflare never starts a build (Workers Builds not connected): told after 2 min, not 6, with how to fix it (owner 2026-12-01)', async () => {
    await site.update(msg('Change the title'), false);
    await site.alarm();
    const { commit } = (await state() as any).change;
    w.checks[commit] = new Error('GitHub 503'); w.tick(NO_START_MS + 1); await site.alarm();
    expect((await state()).kind).toBe('building'); // GitHub unreachable: keep waiting
    w.checks[commit] = null; w.tick(POLL_MS); await site.alarm();
    expect(w.sent.find(s => s.chat === CLIENT && s.text.includes("didn't build"))!.text).toBe("The preview didn't build. Nothing on your live site changed. I've told Jane.");
    expect(w.sent.find(s => s.chat === OWNER)!.text).toMatch(/Cloudflare isn't building jane\/acme: no build of \w+ after 2 min\..*Reconnect: Cloudflare dashboard → Workers → acme → Settings → Build → Connect → jane\/acme, with "Builds for non-production branches" on\./);
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it("a failed Cloudflare build is reported with its log, before the 6 min are up", async () => {
    await site.update(msg('Change the title', {}, OWNER), false, 'owner');
    await site.alarm();
    const { commit } = (await state() as any).change;
    w.checks[commit] = { failed: true, url: 'https://dash.cloudflare.com/build/1' };
    w.tick(POLL_MS); await site.alarm();
    expect((await state()).kind).toBe('building'); // not asked before NO_START_MS
    w.tick(NO_START_MS); await site.alarm();
    expect(w.last()).toMatch(/^The preview didn't build\.[\s\S]*Cloudflare's build of \w+ failed: https:\/\/dash\.cloudflare\.com\/build\/1/);
  });

  it('Publish while Cloudflare is not building: the owner hears why after 2 min; main stays published', async () => {
    const commit = await preview('owner');
    await ownerTap(`p:${id(commit)}`); await site.alarm(); // main moves
    w.checks[commit] = null; w.tick(NO_START_MS + 1); await site.alarm();
    expect(w.last()).toMatch(/^Publishing is taking longer than usual\.[\s\S]*Cloudflare isn't building jane\/acme/);
    expect(await state()).toMatchObject({ kind: 'idle', live: { commit } });
  });

  it('agent failure → client told, builder escalated, never stuck', async () => {
    w.setAgent(async () => { throw new Error('model 500'); });
    await site.update(msg('Change the title'), false);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CLIENT && s.text.startsWith('Something went wrong'))!.text).toContain('Your live site is unchanged');
    expect(w.sent.find(s => s.chat === OWNER)!.text).toContain('working failed: model 500');
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('budget used up → told so, nothing runs', async () => {
    site = new Site({ storage: store }, env('5'), w.deps);
    w.setAgent(async o => { if (!(await o.spend(10))) throw new BudgetError('x'); return { summary: '', tokens: 10 }; });
    await site.update(msg('Change the title'), false);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CLIENT && s.text.includes("today's limit"))).toBeTruthy();
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('"start over" drops a preview', async () => {
    await toPreview();
    await site.update(msg('start over'), false);
    expect(w.sent.find(s => s.chat === CLIENT && s.text.includes('Dropped the draft'))).toBeTruthy();
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('Undo is refused once main moved past the publish', async () => {
    const { commit } = await toPreview();
    await ownerTap(`p:${id(commit)}`);
    await site.alarm();
    w.markers[CFG.liveUrl] = commit;
    await site.alarm();
    w.refs.main = 'builder2';
    await ownerTap(`u:${id(commit)}`);
    await site.alarm();
    expect(w.last()).toContain("can’t undo");
    expect(w.refs.main).toBe('builder2');
  });
});

describe('Site on GitHub (ledger C)', () => {
  it('C3 a repository whose main branch is called trunk: drafts start from trunk; Publish and Undo move trunk', async () => {
    await store.put('config', { ...CFG, branch: 'trunk' });
    w.refs.trunk = 'base0'; delete w.refs.main;
    const { commit } = await toPreview();
    expect(w.clones[0].ref).toBe('trunk');
    await ownerTap(`p:${id(commit)}`);
    await site.alarm();
    expect(w.refs.trunk).toBe(commit);
    expect(w.refs.main).toBeUndefined();
    w.markers[CFG.liveUrl] = commit;
    await site.alarm();
    await ownerTap(`u:${id(commit)}`);
    await site.alarm();
    expect(w.parents[w.refs.trunk]).toBe(commit);
  });

  it('C1 Agent lost access to the repository: the asker hears it, the owner gets where to fix it', async () => {
    w.deps.clone = async () => { throw Object.assign(new Error('HTTP 404'), { code: 'no-access' }); };
    await site.update(msg('Change the title'), false);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CLIENT && s.text.startsWith("I can't"))!.text).toBe("I can't reach the site's files. I've told Jane.");
    expect(w.sent.find(s => s.chat === OWNER)!.text).toContain('https://github.com/settings/installations');
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('C9 the branch is protected: the owner hears how to fix it and gets the preview back', async () => {
    const { commit } = await toPreview();
    const clone = w.deps.clone;
    w.deps.clone = async (r, ref, depth) => {
      const repo = await clone(r, ref, depth);
      repo.push = async (branch: string) => { throw Object.assign(new Error('protected branch hook declined'), { code: 'protected', branch }); };
      return repo;
    };
    await ownerTap(`p:${id(commit)}`);
    await site.alarm();
    expect(w.sent.find(s => s.chat === OWNER && s.text.startsWith('GitHub refused'))!.text)
      .toBe('GitHub refused the publish: main is protected. Let Agent push to it, or turn protection off.');
    expect(w.refs.main).toBe('base0');
    expect(await state()).toMatchObject({ kind: 'preview', change: { commit } });
  });

  it('C9 Undo on a protected branch: the owner hears the same, nothing moves', async () => {
    const { commit } = await toPreview();
    await ownerTap(`p:${id(commit)}`); await site.alarm();
    w.markers[CFG.liveUrl] = commit; await site.alarm();
    w.deps.revert = async (_r, _c, branch) => { throw Object.assign(new Error('GH006'), { code: 'protected', branch }); };
    await ownerTap(`u:${id(commit)}`); await site.alarm();
    expect(w.last()).toBe('GitHub refused the publish: main is protected. Let Agent push to it, or turn protection off.');
    expect(w.refs.main).toBe(commit);
  });
});

describe('Site: owner and client', () => {
  it('B1 the owner asks: the preview comes to the owner with Publish and Change something', async () => {
    const commit = await preview('owner');
    expect(w.photos).toEqual([{ chat: OWNER, caption: expect.stringContaining('https://c-r1-'), buttons: [
      { text: 'Publish', callback_data: `p:${id(commit)}` }, { text: 'Change something', callback_data: `c:${id(commit)}` }] }]);
  });

  it('B2 a client asks: the client gets Change something; the owner gets Publish and Discard', async () => {
    const commit = await preview();
    const client = w.photos.find(p => p.chat === CLIENT)!; const owner = w.photos.find(p => p.chat === OWNER)!;
    expect(client.caption).toContain('Sent to Jane for approval.');
    expect(client.buttons).toEqual([{ text: 'Change something', callback_data: `c:${id(commit)}` }]);
    expect(owner.caption).toMatch(/^Ann asked: “Change the title”/);
    expect(owner.buttons).toEqual([{ text: 'Publish', callback_data: `p:${id(commit)}` }, { text: 'Discard', callback_data: `d:${id(commit)}` }]);
  });

  it('B5 the owner discards a client draft: the client is told, nothing changes', async () => {
    const commit = await preview();
    await ownerTap(`d:${id(commit)}`);
    expect(w.answers.at(-1)!.text).toBe('Dropped.');
    expect(w.sent.at(-1)).toMatchObject({ chat: CLIENT, text: "Jane didn't publish this change. Your live site is unchanged." });
    expect(w.refs.main).toBe('base0');
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('B6 a client tapping Publish, Undo or Discard is refused', async () => {
    const commit = await preview();
    for (const a of ['p', 'u', 'd']) {
      await site.update(tap(`${a}:${id(commit)}`, CLIENT), false, 'client');
      expect(w.answers.at(-1)!.text).toBe('Only Jane can do that.');
    }
    expect((await state()).kind).toBe('preview');
  });

  it('B7 the owner writes while a client draft waits: queued, told, buttons resent; runs after Publish', async () => {
    const commit = await preview();
    await site.update(msg('Add a footer link', {}, OWNER), false, 'owner');
    expect(w.sent.at(-1)).toMatchObject({ chat: OWNER, text: expect.stringContaining("Ann's draft is waiting for you"),
      buttons: [{ text: 'Publish', callback_data: `p:${id(commit)}` }, { text: 'Discard', callback_data: `d:${id(commit)}` }] });
    expect(await store.get('queue')).toHaveLength(1);
    await ownerTap(`d:${id(commit)}`);
    expect(await state()).toMatchObject({ kind: 'working', change: { chat: OWNER, role: 'owner', requests: ['Add a footer link'] } });
  });

  it('B8 a client writing during the owner\'s change never sees the owner\'s request', async () => {
    await site.update(msg('Secret pricing page', {}, OWNER), false, 'owner');
    await site.update(msg('Change the title'), false, 'client');
    expect(w.last()).toBe("I'm working on another change. I'll do yours right after.");
  });

  it('B10 a client drops their own draft; the owner is told', async () => {
    await preview();
    await site.update(msg('start over'), false, 'client');
    expect(w.sent.slice(-2)).toEqual([
      { chat: CLIENT, text: 'Dropped the draft. Your live site is unchanged.', buttons: undefined },
      { chat: OWNER, text: 'Ann dropped their draft.', buttons: undefined }]);
  });

  it("B11 \"start over\" drops only your own draft", async () => {
    await preview();
    await site.update(msg('start over', {}, OWNER), false, 'owner');
    expect(w.last()).toBe("Use Discard on Ann's draft.");
    await site.update(msg('start over'), false, 'client'); // the client's own: dropped
    await preview('owner');
    await site.update(msg('start over'), false, 'client');
    expect(w.last()).toBe("There's no draft of yours to drop.");
  });

  it('"start over" during your own build: busy, not "no draft of yours"', async () => {
    await site.update(msg('Change the title'), false, 'client');
    await site.update(msg('start over'), false, 'client');
    expect(w.last()).toBe('I\'m in the middle of a change. Send "start over" once the preview arrives.');
  });

  it("B13 the owner's own draft fails: one message to the owner, with the reason", async () => {
    w.setAgent(async () => { throw new Error('model 500'); });
    await site.update(msg('Change the title', {}, OWNER), false, 'owner');
    await site.alarm();
    const toOwner = w.sent.filter(s => s.chat === OWNER);
    expect(toOwner).toHaveLength(2); // "On it…" and the failure
    expect(toOwner[1].text).toMatch(/^Something went wrong\. Your live site is unchanged\.\n\n⚠️ Acme: working failed: model 500/);
  });

  it("B12 a client's draft fails: the client hears who was told", async () => {
    w.setAgent(async () => { throw new Error('model 500'); });
    await site.update(msg('Change the title'), false, 'client');
    await site.alarm();
    expect(w.sent.find(s => s.chat === CLIENT && s.text.startsWith('Something'))!.text).toBe("Something went wrong. Your live site is unchanged. I've told Jane.");
  });

  it('B17 Agent commits under its own name, saying who asked', async () => {
    await preview();
    expect(w.commits).toEqual(['Change the title\n\nAsked by Ann via Agent']);
  });

  it('B20 Agent turned off: the asker is told, the draft and queue are dropped', async () => {
    await preview();
    await site.update(msg('Also the footer', {}, OWNER), false, 'owner'); // queued behind the client draft
    await site.fetch(new Request('https://do/off', { method: 'POST', body: '{}' }));
    expect(w.sent.at(-1)).toMatchObject({ chat: CLIENT, text: 'This site was disconnected from Agent. Your live site is unchanged.' });
    expect(await state()).toEqual({ kind: 'idle' });
    expect(await store.get('queue')).toEqual([]);
  });
});

describe('realDeps', () => {
  it('the picture is taken of a fresh copy, as the build stamp is read (owner 2026-12-01: the preview showed the previous version)', async () => {
    const asked: string[] = [];
    const BROWSER = { quickAction: async (_a: string, o: { url: string }) => { asked.push(o.url); return new Response(new Uint8Array([1])); } };
    const d = realDeps({ BOT_TOKEN: 'x', BROWSER } as any);
    await d.screenshot('https://c-r1-acme.jane.workers.dev');
    await d.screenshot('https://c-r1-acme.jane.workers.dev');
    expect(asked[0]).toMatch(/^https:\/\/c-r1-acme\.jane\.workers\.dev\/\?t=[\w-]+$/);
    expect(asked[1]).not.toBe(asked[0]); // a new address each time: no cache can answer it
  });
});
