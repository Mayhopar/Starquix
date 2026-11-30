import { describe, expect, it } from 'vitest';
import { chats, type Chat } from './chat';

const app = (name: string, log: string[]): Chat => ({
  send: async chat => void log.push(`${name} send ${chat}`),
  photo: async chat => void log.push(`${name} photo ${chat}`),
  answer: async (chat, tap) => void log.push(`${name} answer ${chat} ${tap}`),
  typing: async chat => void log.push(`${name} typing ${chat}`),
  file: async (chat, id) => (log.push(`${name} file ${chat} ${id}`), new Uint8Array()),
});

describe('chats: one Chat over both apps', () => {
  it('a number chat is Telegram, a string chat is Slack', async () => {
    const log: string[] = [];
    const c = chats(app('tg', log), app('slack', log));
    await c.send(42, 'hi'); await c.send('D123', 'hi');
    await c.answer('C9', 'https://hooks.slack.com/x'); await c.file(42, 'f1'); await c.photo('D1', new Uint8Array(), 'x'); await c.typing(1);
    expect(log).toEqual(['tg send 42', 'slack send D123', 'slack answer C9 https://hooks.slack.com/x', 'tg file 42 f1', 'slack photo D1', 'tg typing 1']);
  });
  it('a chat in an app that is not set up fails loudly', async () => {
    const c = chats(null, app('slack', []));
    await expect(c.send(42, 'hi')).rejects.toThrow('Telegram is not set up');
    await expect(chats(app('tg', []), null).send('D1', 'hi')).rejects.toThrow('Slack is not set up');
  });
});
