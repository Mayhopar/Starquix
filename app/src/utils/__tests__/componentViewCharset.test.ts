// The component view sends no charset in its own <head>, so a browser fell back
// to windows-1252 and a footer's "©" showed as "Â©". SqPostView already sets it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const view = readFileSync(resolve(__dirname, '../../../../preview-template/src/components/SqComponentView.astro'), 'utf8');

describe('component view charset', () => {
  it('every <head> the view writes starts with <meta charset="utf-8" />', () => {
    const heads = view.match(/<head>\s*\S[^\n]*/g) ?? [];
    expect(heads.length).toBe(2);
    for (const h of heads) expect(h).toMatch(/^<head>\s*<meta charset="utf-8" \/>/);
  });
});
