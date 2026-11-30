// The chat-neutral message shape (ledger T2): Directory and Site read only this; each chat app adapts to it
// (telegram.ts, slack.ts). Telegram ids are numbers and Slack ids strings (U…, D…, C…), so an id says its app.
export type Id = number | string;
export interface Button { text: string; data: string }
export type Buttons = Button[] | Button[][]; // one row, or rows ("Which site?" has one per row)

/** One message or button tap, from either app. */
export interface Incoming {
  /** The app's delivery id: seen before = a retry (A20, F6). */
  event: number | string;
  user: Id; chat: Id;
  /** The sender's name as the app shows it ('' when unknown). */
  name: string;
  text: string;
  /** App file ids (Telegram) or private file URLs (Slack), read back with Chat.file. */
  photos: string[];
  /** A one-time code: Telegram's invite link (/start <code>), or the code itself sent to the Slack bot. */
  start?: string;
  tap?: { id: string; data: string };
}

export interface Chat {
  send(chat: Id, text: string, buttons?: Buttons): Promise<unknown>;
  photo(chat: Id, png: Uint8Array, caption: string, buttons?: Buttons): Promise<unknown>;
  /** Acknowledge a tap, with a short note for the tapper. */
  answer(chat: Id, tap: string, text?: string): Promise<unknown>;
  typing(chat: Id): Promise<unknown>;
  file(chat: Id, id: string): Promise<Uint8Array>;
}

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** The app a chat or user id lives in. */
export const appOf = (id: Id) => (typeof id === 'number' ? 'telegram' : 'slack');

/** One Chat over both apps: each call goes to the app its chat id belongs to. */
export function chats(telegram: Chat | null, slack: Chat | null): Chat {
  const app = (chat: Id) => {
    const a = appOf(chat) === 'telegram' ? telegram : slack;
    if (!a) throw new Error(`${appOf(chat) === 'telegram' ? 'Telegram' : 'Slack'} is not set up`);
    return a;
  };
  return {
    send: async (chat, text, buttons) => app(chat).send(chat, text, buttons),
    photo: async (chat, png, caption, buttons) => app(chat).photo(chat, png, caption, buttons),
    answer: async (chat, tap, text) => app(chat).answer(chat, tap, text),
    typing: async chat => app(chat).typing(chat),
    file: async (chat, id) => app(chat).file(chat, id),
  };
}
