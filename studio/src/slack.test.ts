import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fromSlackAction, fromSlackEvent, slack, slackManifest, verifySlack } from './slack';

const SECRET = '8f742231b10e8888abcd99yyyzzz85a5';
const sign = (ts: number, body: string, secret = SECRET) => `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`;
const NOW = 1_800_000_000;

describe('verifySlack (F2)', () => {
  const body = '{"type":"event_callback"}';
  it('accepts Slack’s signature within 5 minutes', async () => {
    expect(await verifySlack(SECRET, String(NOW - 299), sign(NOW - 299, body), body, NOW)).toBe(true);
  });
  it('refuses a wrong signature, a wrong secret, an old or future timestamp, no secret', async () => {
    expect(await verifySlack(SECRET, String(NOW), sign(NOW, body + ' '), body, NOW)).toBe(false);
    expect(await verifySlack(SECRET, String(NOW), sign(NOW, body, 'other'), body, NOW)).toBe(false);
    expect(await verifySlack(SECRET, String(NOW - 301), sign(NOW - 301, body), body, NOW)).toBe(false);
    expect(await verifySlack(SECRET, String(NOW + 301), sign(NOW + 301, body), body, NOW)).toBe(false);
    expect(await verifySlack(undefined, String(NOW), sign(NOW, body), body, NOW)).toBe(false);
    expect(await verifySlack(SECRET, null, null, body, NOW)).toBe(false);
  });
});

const event = (e: Record<string, unknown>, id = 'Ev1') => ({ type: 'event_callback', event_id: id, event: { type: 'message', channel_type: 'im', user: 'U7', channel: 'D7', ...e } });
describe('fromSlackEvent', () => {
  it('a direct message: who, where, Slack’s escapes undone', () => {
    expect(fromSlackEvent(event({ text: 'Change &lt;h1&gt; to “Tom &amp; Co” and link <https://tom.co|tom.co>, mail <mailto:a@b.co|a@b.co>, <https://x.io>' })))
      .toEqual({ event: 'Ev1', user: 'U7', chat: 'D7', name: '', text: 'Change <h1> to “Tom & Co” and link tom.co, mail a@b.co, https://x.io', photos: [] });
  });
  it('a code sent on its own pairs (F3, F4)', () => {
    expect(fromSlackEvent(event({ text: ' Ab3_dEf-Gh1jKl2mNo3pQr ' }))).toMatchObject({ start: 'Ab3_dEf-Gh1jKl2mNo3pQr' });
    expect(fromSlackEvent(event({ text: 'Change the title' }))!.start).toBeUndefined();
  });
  it('a photo is its private URL (read with files:read, F7); other files are skipped', () => {
    expect(fromSlackEvent(event({ subtype: 'file_share', text: 'New post', files: [
      { mimetype: 'image/jpeg', url_private_download: 'https://files.slack.com/files-pri/T1-F1/download/a.jpg' },
      { mimetype: 'application/pdf', url_private_download: 'https://files.slack.com/files-pri/T1-F2/download/a.pdf' }] })))
      .toMatchObject({ text: 'New post', photos: ['https://files.slack.com/files-pri/T1-F1/download/a.jpg'] });
  });
  it('in a channel, only a mention is for the bot; the mention is dropped (F4: a guest or a Slack Connect channel)', () => {
    expect(fromSlackEvent(event({ type: 'app_mention', channel: 'C9', channel_type: undefined, text: '<@UBOT> change the title' })))
      .toMatchObject({ chat: 'C9', text: 'change the title' });
    expect(fromSlackEvent(event({ channel: 'C9', channel_type: 'channel', text: 'hello team' }))).toBeNull();
    expect(fromSlackEvent(event({ type: 'app_mention', channel: 'D7', text: '<@UBOT> hi' }))).toBeNull(); // the DM's message event has it
  });
  it('the bot’s own posts, edits and deletions are not messages', () => {
    expect(fromSlackEvent(event({ bot_id: 'B1', text: 'On it…' }))).toBeNull();
    expect(fromSlackEvent(event({ subtype: 'message_changed' }))).toBeNull();
    expect(fromSlackEvent(event({ user: undefined, text: 'x' }))).toBeNull();
    expect(fromSlackEvent({ type: 'url_verification', challenge: 'c' })).toBeNull();
  });
});

describe('fromSlackAction (F5)', () => {
  const payload = { type: 'block_actions', user: { id: 'U1' }, channel: { id: 'D1' }, response_url: 'https://hooks.slack.com/actions/T1/1/abc',
    actions: [{ action_id: 'b0', value: 'p:abc123def456:acme', action_ts: '1800000000.123' }] };
  it('a button tap: its data, answered through its response URL', () => {
    expect(fromSlackAction(payload)).toEqual({ event: 'a1800000000.123', user: 'U1', chat: 'D1', name: '', text: '', photos: [],
      tap: { id: 'https://hooks.slack.com/actions/T1/1/abc', data: 'p:abc123def456:acme' } });
  });
  it('anything else is ignored', () => {
    expect(fromSlackAction({ type: 'view_submission' })).toBeNull();
    expect(fromSlackAction({ ...payload, actions: [] })).toBeNull();
    expect(fromSlackAction(null)).toBeNull();
  });
});

/** A fake Slack Web API: records calls (form fields parsed), answers with `answers[method]` or ok. */
function fakeSlack(answers: Record<string, unknown> = {}) {
  const calls: Array<{ url: string; auth?: string; fields?: Record<string, string>; body?: unknown }> = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const auth = new Headers(init.headers).get('authorization') ?? undefined;
    const method = url.replace('https://slack.com/api/', '');
    if (url.startsWith('https://slack.com/api/')) {
      calls.push({ url: method, auth, fields: Object.fromEntries(new URLSearchParams(String(init.body ?? ''))) });
      return Response.json(answers[method] ?? { ok: true });
    }
    calls.push({ url, auth, body: init.body });
    if (url.startsWith('https://files.slack.com/')) return new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/jpeg' } });
    return new Response('ok');
  }) as typeof fetch;
  return { calls, f };
}

describe('slack client', () => {
  it('send: the text (escaped) and buttons; links not unfolded', async () => {
    const { calls, f } = fakeSlack();
    await slack('xoxb-1', f).send('D1', 'Ann asked: “a <b> & c”', [{ text: 'Publish', data: 'p:1:acme' }, { text: 'Discard', data: 'd:1:acme' }]);
    const c = calls[0];
    expect(c).toMatchObject({ url: 'chat.postMessage', auth: 'Bearer xoxb-1', fields: { channel: 'D1', text: 'Ann asked: “a &lt;b&gt; &amp; c”', unfurl_links: 'false', unfurl_media: 'false' } });
    expect(JSON.parse(c.fields!.blocks)).toEqual([
      { type: 'section', text: { type: 'mrkdwn', text: 'Ann asked: “a &lt;b&gt; &amp; c”' } },
      { type: 'actions', elements: [
        { type: 'button', action_id: 'b0', text: { type: 'plain_text', text: 'Publish' }, value: 'p:1:acme' },
        { type: 'button', action_id: 'b1', text: { type: 'plain_text', text: 'Discard' }, value: 'd:1:acme' }] }]);
  });
  it('send: rows of buttons fill actions blocks of at most 25 (Slack’s limit)', async () => {
    const { calls, f } = fakeSlack();
    const rows = Array.from({ length: 30 }, (_, i) => [{ text: `Site ${i}`, data: `s:s${i}` }]);
    await slack('xoxb-1', f).send('D1', 'Which site?', rows);
    const blocks = JSON.parse(calls[0].fields!.blocks);
    expect(blocks.map((b: any) => b.elements?.length ?? 0)).toEqual([0, 25, 5]);
    expect(blocks[2].elements[4]).toMatchObject({ action_id: 'b29', value: 's:s29' });
  });
  it('send without buttons: just the text', async () => {
    const { calls, f } = fakeSlack();
    await slack('xoxb-1', f).send('D1', 'On it…');
    expect(JSON.parse(calls[0].fields!.blocks)).toHaveLength(1);
  });
  it('a refusal names the method and Slack’s error, never the token', async () => {
    const { f } = fakeSlack({ 'chat.postMessage': { ok: false, error: 'not_in_channel' } });
    await expect(slack('xoxb-secret', f).send('C1', 'x')).rejects.toThrow(/^Slack chat\.postMessage: not_in_channel$/);
  });
  it('photo: uploads the PNG into the chat, then the caption with the buttons under it', async () => {
    const { calls, f } = fakeSlack({ 'files.getUploadURLExternal': { ok: true, upload_url: 'https://files.slack.com/upload/v1/abc', file_id: 'F9' } });
    await slack('xoxb-1', f).photo('D1', new Uint8Array([1, 2, 3]), 'Here it is', [{ text: 'Publish', data: 'p:1:a' }]);
    expect(calls.map(c => c.url)).toEqual(['files.getUploadURLExternal', 'https://files.slack.com/upload/v1/abc', 'files.completeUploadExternal', 'chat.postMessage']);
    expect(calls[0].fields).toEqual({ filename: 'preview.png', length: '3' });
    expect(calls[2].fields).toEqual({ files: JSON.stringify([{ id: 'F9', title: 'Preview' }]), channel_id: 'D1' });
    expect(calls[3].fields).toMatchObject({ channel: 'D1', text: 'Here it is' });
  });
  it('answer: a note only the tapper sees, through the tap’s response URL; none without text', async () => {
    const { calls, f } = fakeSlack();
    const s = slack('xoxb-1', f);
    await s.answer('D1', 'https://hooks.slack.com/actions/T1/1/abc', 'Publishing…');
    await s.answer('D1', 'https://hooks.slack.com/actions/T1/1/abc');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://hooks.slack.com/actions/T1/1/abc', auth: undefined });
    expect(JSON.parse(String(calls[0].body))).toEqual({ response_type: 'ephemeral', replace_original: false, text: 'Publishing…' });
    await expect(s.answer('D1', 'https://evil.example/x', 'hi')).rejects.toThrow('not a Slack response URL');
  });
  it('file: downloads with the bot token, only from Slack', async () => {
    const { calls, f } = fakeSlack();
    const s = slack('xoxb-1', f);
    expect(await s.file('D1', 'https://files.slack.com/files-pri/T1-F1/download/a.jpg')).toEqual(new Uint8Array([1, 2]));
    expect(calls[0].auth).toBe('Bearer xoxb-1');
    await expect(s.file('D1', 'https://evil.example/a.jpg')).rejects.toThrow('not a Slack file');
  });
  it('file: an HTML answer means the token lacks files:read', async () => {
    const f = (async () => new Response('<html>', { headers: { 'content-type': 'text/html' } })) as typeof fetch;
    await expect(slack('xoxb-1', f).file('D1', 'https://files.slack.com/files-pri/x')).rejects.toThrow('files:read');
  });
  it('name: the person’s real name, empty when Slack doesn’t say', async () => {
    const { f } = fakeSlack({ 'users.info': { ok: true, user: { name: 'ann', real_name: 'Ann Lee', profile: { real_name: 'Ann Lee' } } } });
    expect(await slack('xoxb-1', f).name('U1')).toBe('Ann Lee');
    expect(await slack('xoxb-1', fakeSlack({ 'users.info': { ok: false, error: 'missing_scope' } }).f).name('U1')).toBe('');
  });
});

describe('slackManifest (F1)', () => {
  it('points Slack at this bot, with the scopes and events it needs', () => {
    const m = slackManifest('https://starquix-agent.jane.workers.dev');
    expect(m.settings).toMatchObject({ event_subscriptions: { request_url: 'https://starquix-agent.jane.workers.dev/slack/events', bot_events: ['message.im', 'app_mention'] },
      interactivity: { is_enabled: true, request_url: 'https://starquix-agent.jane.workers.dev/slack/actions' }, socket_mode_enabled: false });
    expect(m.oauth_config.scopes.bot.sort()).toEqual(['app_mentions:read', 'chat:write', 'files:read', 'files:write', 'im:history', 'users:read']);
    expect(m.features.app_home).toMatchObject({ messages_tab_enabled: true, messages_tab_read_only_enabled: false }); // people can DM it
  });
});
