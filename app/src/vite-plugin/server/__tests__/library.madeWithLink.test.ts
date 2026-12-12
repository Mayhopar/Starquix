/**
 * Both library footers carry a separate "Made with Starquix" credit.
 * It must be its own element, never inside the copyright text, so rewriting
 * the copyright keeps it and a user deletes it like any element of the footer.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const LIB = resolve(__dirname, '../../../../../preview-template/src/components/library');
const CREDIT = /<a\b[^>]*\bhref=['"]https:\/\/starquix\.app\/\?ref=made-with['"][^>]*>Made with Starquix<\/a\s*>/g;

describe.each(['Footer.astro', 'classic/Footer.astro'])('library %s', (file) => {
  const src = readFileSync(resolve(LIB, file), 'utf8');

  it('has exactly one Made with Starquix link, marked nofollow', () => {
    const links = [...src.matchAll(CREDIT)];
    expect(links).toHaveLength(1);
    expect(links[0][0]).toMatch(/\brel=['"]nofollow['"]/);
  });

  it('keeps the copyright a plain paragraph with no element inside', () => {
    expect(src).toMatch(/<p\b[^>]*>[^<]*©[^<]*<\/p>/);
  });
});
