import { beforeEach, describe, expect, it } from 'vitest';
import { BudgetError } from './agent';
import { BUILD_MS, POLL_MS, Site, previewUrl, type State } from './site';
import { CFG, fakeWorld, memStore } from './test/fakes';

const CHAT = 42;
const msg = (text: string, extra: Record<string, unknown> = {}) => ({ message: { chat: { id: CHAT }, from: { id: 7 }, text, ...extra } });
const tap = (data: string) => ({ callback_query: { id: 'cb', data, from: { id: 7 }, message: { chat: { id: CHAT } } } });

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
    const p = w.photos.at(-1)!;
    expect(p.caption).toContain('https://c-r1-sq-acme.jane.workers.dev');
    expect(p.buttons!.map(b => b.callback_data)).toEqual([`p:${s.change.commit.slice(0, 12)}`, `c:${s.change.commit.slice(0, 12)}`]);
  });

  it('Publish fast-forwards main, waits for the live site, then offers Undo; Undo reverts', async () => {
    const { commit } = await toPreview();
    await site.update(tap(`p:${commit.slice(0, 12)}`), false);
    expect(w.answers.at(-1)!.text).toBe('Publishing…');
    await site.alarm();
    expect(w.refs.main).toBe(commit);
    expect(w.clones.at(-1)).toEqual({ ref: 'c-r1', depth: 2 });
    expect(w.last()).toContain('Publishing');

    await site.alarm(); // live site still old
    expect((await state()).kind).toBe('publishing');
    w.markers[CFG.liveUrl] = commit;
    await site.alarm();
    expect(w.sent.at(-1)).toMatchObject({ text: 'Live ✅ https://acme.com', buttons: [{ text: 'Undo', callback_data: `u:${commit.slice(0, 12)}` }] });
    expect(await state()).toEqual({ kind: 'idle', live: { commit, chat: CHAT } });

    await site.update(tap(`u:${commit.slice(0, 12)}`), false);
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
    await site.update(tap('p:deadbeef0000'), false);
    expect(w.answers.at(-1)!.text).toBe('This preview is outdated.');
    expect((await state()).kind).toBe('preview');
  });

  it('main moved before Publish → the change is redone on the new main (new branch, new preview)', async () => {
    const { commit } = await toPreview();
    w.refs.main = 'builder1';
    await site.update(tap(`p:${commit.slice(0, 12)}`), false);
    await site.alarm();
    expect(w.refs.main).toBe('builder1');
    expect(w.last()).toContain('Redoing your change');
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
    await site.update(tap(`p:${commit.slice(0, 12)}`), false);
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
    expect(w.last()).toBe('Updating the draft…');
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

  it('no change made → the agent\'s answer is sent and nothing is built', async () => {
    w.setAgent(async () => ({ summary: 'Which page?', tokens: 5 }));
    await site.update(msg('change it'), false);
    await site.alarm();
    expect(w.last()).toBe('Which page?\n\nYour site: https://acme.com'); // the link is always attached
    expect(await state()).toEqual({ kind: 'idle' });
    expect(Object.keys(w.refs)).toEqual(['main']);
  });

  it('a photo is saved into public/uploads and handed to the agent', async () => {
    let got: string[] = [];
    w.setAgent(async o => { got = o.photos; await o.repo.write('src/content/blog/new.md', 'x'); return { summary: 'Posted.', tokens: 1 }; });
    await site.update(msg('', { caption: 'New post with this', photo: [{ file_id: 'small' }, { file_id: 'big' }] }), false);
    await site.alarm();
    expect(got).toEqual([expect.stringMatching(/^public\/uploads\/2026-11-22-r\d+\.jpg$/)]);
  });

  it('a preview that never comes up → client told, builder escalated, back to idle', async () => {
    await site.update(msg('Change the title'), false);
    await site.alarm();
    w.tick(BUILD_MS + POLL_MS);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CHAT && s.text.includes("didn't build"))).toBeTruthy();
    expect(w.sent.find(s => s.chat === 999)!.text).toMatch(/Acme: preview of c-r1 .* did not come up/);
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('agent failure → client told, builder escalated, never stuck', async () => {
    w.setAgent(async () => { throw new Error('model 500'); });
    await site.update(msg('Change the title'), false);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CHAT && s.text.startsWith('Something went wrong'))!.text).toContain('Your live site is unchanged');
    expect(w.sent.find(s => s.chat === 999)!.text).toContain('working failed: model 500');
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('budget used up → told so, nothing runs', async () => {
    site = new Site({ storage: store }, env('5'), w.deps);
    w.setAgent(async o => { if (!(await o.spend(10))) throw new BudgetError('x'); return { summary: '', tokens: 10 }; });
    await site.update(msg('Change the title'), false);
    await site.alarm();
    expect(w.sent.find(s => s.chat === CHAT && s.text.includes("today's limit"))).toBeTruthy();
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('"start over" drops a preview', async () => {
    await toPreview();
    await site.update(msg('start over'), false);
    expect(w.last()).toContain('Dropped the draft');
    expect(await state()).toEqual({ kind: 'idle' });
  });

  it('Undo is refused once main moved past the publish', async () => {
    const { commit } = await toPreview();
    await site.update(tap(`p:${commit.slice(0, 12)}`), false);
    await site.alarm();
    w.markers[CFG.liveUrl] = commit;
    await site.alarm();
    w.refs.main = 'builder2';
    await site.update(tap(`u:${commit.slice(0, 12)}`), false);
    await site.alarm();
    expect(w.last()).toContain("can’t undo");
    expect(w.refs.main).toBe('builder2');
  });
});
