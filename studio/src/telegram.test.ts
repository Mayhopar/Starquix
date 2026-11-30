import { describe, expect, it } from 'vitest';
import { fromTelegram, telegram } from './telegram';

describe('fromTelegram (T2: the Telegram adapter)', () => {
  it('a message: who, where, the name, the text', () => {
    expect(fromTelegram({ update_id: 5, message: { chat: { id: 42 }, from: { id: 7, first_name: 'Ann', last_name: 'Lee' }, text: ' Change the title ' } }))
      .toEqual({ event: 5, user: 7, chat: 42, name: 'Ann Lee', text: 'Change the title', photos: [] });
  });
  it('a photo: the largest size, the caption as text', () => {
    expect(fromTelegram({ update_id: 1, message: { chat: { id: 1 }, from: { id: 1 }, caption: 'New post', photo: [{ file_id: 'small' }, { file_id: 'big' }] } }))
      .toMatchObject({ text: 'New post', photos: ['big'], name: '' });
  });
  it('an invite link (/start <code>) carries its code', () => {
    expect(fromTelegram({ update_id: 1, message: { chat: { id: 1 }, from: { id: 1 }, text: '/start abc_DEF-1' } })).toMatchObject({ start: 'abc_DEF-1', text: '/start abc_DEF-1' });
    expect(fromTelegram({ update_id: 1, message: { chat: { id: 1 }, from: { id: 1 }, text: '/start' } })!.start).toBeUndefined();
  });
  it('a button tap: its id and data, the chat it was in', () => {
    expect(fromTelegram({ update_id: 9, callback_query: { id: 'cb1', data: 'p:abc:acme', from: { id: 7 }, message: { chat: { id: 42 } } } }))
      .toEqual({ event: 9, user: 7, chat: 42, name: '', text: '', photos: [], tap: { id: 'cb1', data: 'p:abc:acme' } });
  });
  it('anything else (edits, channel posts, no sender) is not for the bot', () => {
    expect(fromTelegram({ update_id: 1, edited_message: { chat: { id: 1 }, from: { id: 1 }, text: 'x' } })).toBeNull();
    expect(fromTelegram(null)).toBeNull();
  });
});

describe('telegram client', () => {
  it('buttons become an inline keyboard: one row, or rows', async () => {
    const bodies: any[] = [];
    const f = (async (_url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response('{"ok":true,"result":{}}'); }) as typeof fetch;
    const tg = telegram('T', f);
    await tg.send(1, 'Hi', [{ text: 'Publish', data: 'p:1:a' }]);
    await tg.send(1, 'Which site?', [[{ text: 'Acme', data: 's:acme' }], [{ text: 'Beta', data: 's:beta' }]]);
    expect(bodies[0].reply_markup).toEqual({ inline_keyboard: [[{ text: 'Publish', callback_data: 'p:1:a' }]] });
    expect(bodies[1].reply_markup.inline_keyboard).toEqual([[{ text: 'Acme', callback_data: 's:acme' }], [{ text: 'Beta', callback_data: 's:beta' }]]);
  });
});
