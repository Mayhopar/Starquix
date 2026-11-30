// Thin Telegram Bot API client and adapter (plan task 4, ledger T2). Bot API: https://core.telegram.org/bots/api
import { clip, type Button, type Buttons, type Chat, type Id, type Incoming } from './chat';

/** A Telegram update in the chat-neutral shape; null when it isn't a message or a button tap. */
export function fromTelegram(u: any): Incoming | null {
  const m = u?.message; const cb = u?.callback_query;
  const from = m?.from ?? cb?.from; const chat = m?.chat?.id ?? cb?.message?.chat?.id;
  if (from?.id == null || chat == null) return null;
  const text = cb ? '' : String(m.text ?? m.caption ?? '').trim();
  const start = /^\/start\s+(\S+)/.exec(text)?.[1];
  return { event: Number(u.update_id), user: from.id, chat, name: [from.first_name, from.last_name].filter(Boolean).join(' ').trim(), text,
    photos: m?.photo?.length ? [m.photo.at(-1).file_id] : [], // Telegram lists sizes small → large
    ...(start && { start }), ...(cb && { tap: { id: String(cb.id), data: String(cb.data ?? '') } }) };
}

export function telegram(token: string, f: typeof fetch = fetch): Chat {
  const base = `https://api.telegram.org/bot${token}`;
  async function api(method: string, body: unknown, init?: RequestInit) {
    const r = await f(`${base}/${method}`, init ?? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description ?? r.status}`); // never the token: it is only in the URL
    return j.result;
  }
  const markup = (b?: Buttons) => {
    if (!b?.length) return undefined;
    const rows = (Array.isArray(b[0]) ? b : [b]) as Button[][];
    return { inline_keyboard: rows.map(r => r.map(x => ({ text: x.text, callback_data: x.data }))) };
  };
  return {
    send: (chat: Id, text: string, buttons?: Buttons) =>
      api('sendMessage', { chat_id: chat, text: clip(text, 4096), reply_markup: markup(buttons), link_preview_options: { is_disabled: true } }),
    photo(chat: Id, png: Uint8Array, caption: string, buttons?: Buttons) {
      const form = new FormData();
      form.set('chat_id', String(chat));
      form.set('caption', clip(caption, 1024));
      if (buttons?.length) form.set('reply_markup', JSON.stringify(markup(buttons)));
      form.set('photo', new Blob([png], { type: 'image/png' }), 'preview.png');
      return api('sendPhoto', null, { method: 'POST', body: form });
    },
    answer: (_chat: Id, tap: string, text?: string) => api('answerCallbackQuery', { callback_query_id: tap, text }),
    typing: (chat: Id) => api('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {}),
    async file(_chat: Id, fileId: string): Promise<Uint8Array> {
      const { file_path } = await api('getFile', { file_id: fileId });
      const r = await f(`https://api.telegram.org/file/bot${token}/${file_path}`);
      if (!r.ok) throw new Error(`Telegram file download: ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
  };
}
