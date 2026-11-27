import { describe, it, expect } from 'vitest';
import { learn, learnMost, write } from '../learn';

const posts = [
  { title: 'Lil Mack', link: 'https://ex.com/2026/11/lil-mack/', year: '2026', comments: '0', one: '', format: 'aside' },
  { title: 'New Podcast Theme', link: 'https://ex.com/2026/10/new-podcast-theme/', year: '2026', comments: '1', one: '1', format: 'standard' },
  { title: 'Hurricanes', link: 'https://ex.com/2026/06/hurricanes/', year: '2026', comments: '12', one: '', format: 'standard' },
  { title: 'Airport', link: 'https://ex.com/2026/06/airport/', year: '2026', comments: '3', one: '', format: 'aside' },
  { title: 'Updates', link: 'https://ex.com/2026/05/updates/', year: '2026', comments: '1', one: '1', format: 'standard' },
];
const other = { title: 'Houston', link: 'https://ex.com/2002/06/houston/', year: '2002', comments: '7', one: '', format: 'standard' };

describe('a field learned from the samples (growth ledger, S20)', () => {
  it('fixed text around a fact of the record', () => {
    const recipe = learn(posts.map((p) => `Permalink to ${p.title}`), posts)!;
    expect(write(recipe, other)).toBe('Permalink to Houston');
  });

  it('several facts in one value', () => {
    const recipe = learn(posts.map((p) => `${p.link}?share=x&t=${p.title}#${p.comments}`), posts)!;
    expect(write(recipe, other)).toBe('https://ex.com/2002/06/houston/?share=x&t=Houston#7');
  });

  it('text every sample has alike is fixed text, even where a fact says the same on all of them', () => {
    const recipe = learn(posts.map(() => '© 2026'), posts)!; // every sample is of 2026: nothing says it is the post's year
    expect(write(recipe, other)).toBe('© 2026');
  });

  it('a value no recipe writes: nothing learned', () => {
    expect(learn(['Read these too: a, b', 'Read these too: c', 'More from the author', 'x', 'y'], posts)).toBeNull();
  });

  it('one recipe per value of a fact with few values: a plural', () => {
    const recipe = learn(posts.map((p) => (p.comments === '1' ? 'One thought' : `${p.comments} thoughts`)), posts, ['one', 'format'])!;
    expect(write(recipe, other)).toBe('7 thoughts');
    expect(write(recipe, { ...other, comments: '1', one: '1' })).toBe('One thought');
  });

  it('a yes/no by the post’s format; a format no sample had takes what most samples do', () => {
    const recipe = learn(posts.map((p) => (p.format === 'aside' ? '' : '1')), posts, ['one', 'format'])!;
    expect(write(recipe, other)).toBe('1');
    expect(write(recipe, { ...other, format: 'aside' })).toBe('');
    expect(write(recipe, { ...other, format: 'gallery' })).toBe('1');
  });

  it('a fact that tells a single sample apart explains nothing: every value of it needs two', () => {
    expect(learn(['a', 'b', 'c', 'd', 'e'], posts, ['title'])).toBeNull();
    // …so three samples can teach no "it depends": whichever fact sets one of them apart would do
    expect(learn(['18 thoughts', '18 thoughts', '5 thoughts'], posts.slice(1, 4), ['one', 'format'])).toBeNull();
  });

  it('a part some samples don’t have (null) is learned where a fact says which: the others have none', () => {
    const recipe = learn(posts.map((p) => (p.format === 'aside' ? null : `By ${p.title}`)), posts, ['one', 'format'])!;
    expect(write(recipe, other)).toBe('By Houston');
    expect(write(recipe, { ...other, format: 'aside' })).toBeNull();
    // …and never from the one sample that has it: what it shows isn't everyone's
    expect(learn([null, 'Related: Hurricanes', null, null, null], posts, ['one', 'format'])).toBeNull();
    expect(learn([null, 'Summer', 'Summer', null, 'Summer'], posts, ['one'])).toBeNull(); // no fact says who has it
  });

  it('a date’s parts are taken whole: the ones every sample says alike count where one of them differs', () => {
    const on = (j: string, g: string, i: string) => ({ 'on.j': j, 'on.F': 'November', 'on.Y': '2026', 'on.g': g, 'on.i': i, 'on.a': 'am', author: 'Matt' });
    const comments = [on('26', '7', '20'), on('26', '10', '23'), on('25', '6', '01')];
    const recipe = learn(comments.map((c) => `November ${c['on.j']}, 2026 at ${c['on.g']}:${c['on.i']} am`), comments, [], ['on.'])!;
    expect(write(recipe, { 'on.j': '3', 'on.F': 'June', 'on.Y': '2002', 'on.g': '8', 'on.i': '05', 'on.a': 'pm' })).toBe('June 3, 2002 at 8:05 pm');
    // …and never where the value has no part that differs: a year in the footer is fixed text.
    expect(write(learn(comments.map(() => '© 2026 Matt'), comments, [], ['on.'])!, { 'on.Y': '2002', author: 'Otto' })).toBe('© 2026 Matt');
  });

  it('on real pages a sample may have something of its own: the recipe most samples teach is the recipe', () => {
    const many = [...posts, ...posts.map((p) => ({ ...p, title: `${p.title} II`, comments: String(+p.comments + 20) }))];
    const heading = many.map((p) => `${p.comments} thoughts on “${p.title}”`);
    heading[3] = '5 thoughts on “Airport”'; // …counted with two pingbacks the site's data doesn't have
    expect(learn(heading, many)).toBeNull();
    expect(write(learnMost(heading, many)!, other)).toBe('7 thoughts on “Houston”');
    // a part most samples have, with no fact saying who doesn't: everyone's
    expect(write(learnMost(many.map((p, k) => (k === 2 ? null : `By ${p.title}`)), many)!, other)).toBe('By Houston');
    // …and one most samples lack: nobody's
    expect(learnMost(many.map((p, k) => (k < 2 ? `Sponsored: ${p.title}` : null)), many)).toBeNull();
    // what most samples don't agree on stays unknown
    expect(learnMost(many.map((_, k) => `value ${k * 7 % 5}`), many)).toBeNull();
  });

  it('what isn’t a sample (undefined) teaches nothing and needs no explaining', () => {
    const recipe = learn([undefined, 'By Matt', undefined, 'By Matt', undefined], posts)!;
    expect(write(recipe, other)).toBe('By Matt');
    expect(learn([undefined, undefined, undefined, undefined, undefined], posts)).toBeNull();
  });
});
