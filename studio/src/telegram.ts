// Thin Telegram Bot API client (plan task 4). Bot API: https://core.telegram.org/bots/api
export type Button = { text: string; callback_data: string };
export type Telegram = ReturnType<typeof telegram>;
type Buttons = Button[] | Button[][]; // one row, or rows ("Which site?" has one per row)

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function telegram(token: string, f: typeof fetch = fetch) {
  const base = `https://api.telegram.org/bot${token}`;
  async function api(method: string, body: unknown, init?: RequestInit) {
    const r = await f(`${base}/${method}`, init ?? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description ?? r.status}`); // never the token: it is only in the URL
    return j.result;
  }
  const markup = (b?: Buttons) => (b?.length ? { inline_keyboard: Array.isArray(b[0]) ? (b as Button[][]) : [b as Button[]] } : undefined);
  return {
    send: (chat: number, text: string, buttons?: Buttons) =>
      api('sendMessage', { chat_id: chat, text: clip(text, 4096), reply_markup: markup(buttons), link_preview_options: { is_disabled: true } }),
    photo(chat: number, png: Uint8Array, caption: string, buttons?: Buttons) {
      const form = new FormData();
      form.set('chat_id', String(chat));
      form.set('caption', clip(caption, 1024));
      if (buttons?.length) form.set('reply_markup', JSON.stringify(markup(buttons)));
      form.set('photo', new Blob([png], { type: 'image/png' }), 'preview.png');
      return api('sendPhoto', null, { method: 'POST', body: form });
    },
    answer: (callbackId: string, text?: string) => api('answerCallbackQuery', { callback_query_id: callbackId, text }),
    typing: (chat: number) => api('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {}),
    async file(fileId: string): Promise<Uint8Array> {
      const { file_path } = await api('getFile', { file_id: fileId });
      const r = await f(`https://api.telegram.org/file/bot${token}/${file_path}`);
      if (!r.ok) throw new Error(`Telegram file download: ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
  };
}
