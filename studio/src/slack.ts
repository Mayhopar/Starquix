// Slack adapter and thin Web API client (plan M5, ledger F). Events API: https://docs.slack.dev/apis/events-api
// People reach the bot by direct message, or by mentioning it in a channel it was added to: a client joins the
// owner's Slack as a guest or through a Slack Connect channel (F4, owner's call on T1).
import { clip, type Button, type Buttons, type Chat, type Id, type Incoming } from './chat';

const enc = (s: string) => new TextEncoder().encode(s);
const WINDOW_S = 5 * 60; // Slack's own rule: an older request may be a replay

/** Slack's request signature (F2): HMAC-SHA256 of `v0:<timestamp>:<body>` with the signing secret, at most 5 minutes old. */
export async function verifySlack(secret: string | undefined, ts: string | null, sig: string | null, body: string, nowS = Date.now() / 1000) {
  const hex = /^v0=([0-9a-f]{64})$/.exec(sig ?? '')?.[1];
  if (!secret || !hex || !ts || !(Math.abs(nowS - Number(ts)) <= WINDOW_S)) return false;
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g)!, h => parseInt(h, 16)), enc(`v0:${ts}:${body}`)); // constant time
}

const CODE = /^[\w-]{22}$/; // the Directory's one-time codes: 16 random bytes, base64url
/** Slack's markup undone: mentions dropped, links as typed (`<url|label>` → label), entities decoded. */
const plain = (t: string) => t.replace(/<@\w+>/g, '').replace(/<[^<>|]+\|([^<>]+)>/g, '$1').replace(/<([^<>]+)>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

/** An Events API callback in the chat-neutral shape: a direct message, or a mention in a channel; null otherwise. */
export function fromSlackEvent(b: any): Incoming | null {
  const e = b?.type === 'event_callback' ? b.event : null;
  if (!e?.user || !e.channel || e.bot_id) return null; // never the bot's own posts
  const dm = e.type === 'message' && e.channel_type === 'im' && (!e.subtype || e.subtype === 'file_share'); // not edits or deletions
  const mention = e.type === 'app_mention' && !String(e.channel).startsWith('D'); // in a DM the message event has it
  if (!dm && !mention) return null;
  const text = plain(String(e.text ?? ''));
  const photos = (e.files ?? []).filter((f: any) => /^image\//.test(f?.mimetype ?? '') && f.url_private_download).map((f: any) => String(f.url_private_download));
  return { event: String(b.event_id ?? ''), user: String(e.user), chat: String(e.channel), name: '', text, photos, ...(CODE.test(text) && { start: text }) };
}

/** A button tap (block_actions) in the chat-neutral shape; its response URL is how the tap is answered. */
export function fromSlackAction(p: any): Incoming | null {
  const a = p?.type === 'block_actions' ? p.actions?.[0] : null;
  if (!a?.value || !p.user?.id || !p.channel?.id) return null;
  return { event: `a${a.action_ts}`, user: String(p.user.id), chat: String(p.channel.id), name: '', text: '', photos: [],
    tap: { id: String(p.response_url ?? ''), data: String(a.value) } };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const host = (url: string) => (URL.canParse(url) && new URL(url).protocol === 'https:' ? new URL(url).hostname : '');
const PER_ROW = 25; // Slack's limit of elements in one actions block

export function slack(token: string, f: typeof fetch = fetch): Chat & { name(user: string): Promise<string> } {
  async function api(method: string, args: Record<string, string | number | boolean>) {
    const r = await f(`https://slack.com/api/${method}`, { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)])) });
    const j: any = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Slack ${method}: ${j.error ?? r.status}`); // never the token: it is only in a header
    return j;
  }
  function send(chat: Id, text: string, buttons?: Buttons) {
    const t = clip(esc(text), 3000); // a section's limit
    const elements = (buttons ?? [] as Button[]).flat().map((b, i) =>
      ({ type: 'button', action_id: `b${i}`, text: { type: 'plain_text', text: clip(b.text, 75) }, value: b.data }));
    const rows = Array.from({ length: Math.ceil(elements.length / PER_ROW) }, (_, i) => ({ type: 'actions', elements: elements.slice(i * PER_ROW, (i + 1) * PER_ROW) }));
    return api('chat.postMessage', { channel: chat, text: t, blocks: JSON.stringify([{ type: 'section', text: { type: 'mrkdwn', text: t } }, ...rows]),
      unfurl_links: false, unfurl_media: false });
  }
  return {
    send,
    /** The screenshot goes into the chat first; the caption and buttons follow it (a file message carries no buttons). */
    async photo(chat, png, caption, buttons) {
      const { upload_url, file_id } = await api('files.getUploadURLExternal', { filename: 'preview.png', length: png.length });
      const up = await f(upload_url, { method: 'POST', body: png });
      if (!up.ok) throw new Error(`Slack upload: ${up.status}`);
      await api('files.completeUploadExternal', { files: JSON.stringify([{ id: file_id, title: 'Preview' }]), channel_id: chat });
      return send(chat, caption, buttons);
    },
    /** Slack already showed the tap as received (the webhook's 200); a note goes only to the tapper. */
    async answer(_chat, tap, text) {
      if (!text) return;
      if (host(tap) !== 'hooks.slack.com') throw new Error('not a Slack response URL');
      return f(tap, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text }) });
    },
    typing: async () => {}, // the Events API has no typing indicator for bots
    async file(_chat, url) { // F7: private files need the bot token and the files:read scope
      if (host(url) !== 'files.slack.com') throw new Error('not a Slack file');
      const r = await f(url, { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok || (r.headers.get('content-type') ?? '').startsWith('text/html')) throw new Error(`Slack file download needs files:read (${r.status})`);
      return new Uint8Array(await r.arrayBuffer());
    },
    /** The sender's name for the owner ("Ann asked …"); '' when Slack doesn't say. */
    async name(user) {
      const j = await api('users.info', { user }).catch(() => null);
      return String(j?.user?.profile?.real_name || j?.user?.real_name || j?.user?.name || '');
    },
  };
}

/** The Slack app the owner creates from a link (F1): everything this bot listens to and may do. */
export const slackManifest = (origin: string) => ({
  display_information: { name: 'Starquix Agent', description: 'Changes your website when you ask, with a preview first.' },
  features: { app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false }, // people can DM it
    bot_user: { display_name: 'Agent', always_online: true } },
  oauth_config: { scopes: { bot: ['app_mentions:read', 'chat:write', 'files:read', 'files:write', 'im:history', 'users:read'] } },
  settings: { event_subscriptions: { request_url: `${origin}/slack/events`, bot_events: ['message.im', 'app_mention'] },
    interactivity: { is_enabled: true, request_url: `${origin}/slack/actions` }, org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
});
