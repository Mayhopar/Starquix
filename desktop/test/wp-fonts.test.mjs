import { describe, it, expect } from 'vitest';
import { fontFaces, usedFaces, collectFonts, localFontName } from '../src/wp-import/fonts.mjs';

const CSS = `@font-face{font-family:"Open Sans";src:url(../fonts/os.woff2) format("woff2"),url(data:font/woff2;base64,AAAA) format("woff2")}
@font-face{font-family:Unused;src:url(/u.woff2)}`;

describe('fonts', () => {
  it('reads @font-face rules with absolute URLs, data: kept', () => {
    const faces = fontFaces(CSS, 'https://ex.com/wp-content/css/site.css');
    expect(faces.map(f => f.family)).toEqual(['Open Sans', 'Unused']);
    expect(faces[0].urls).toEqual(['https://ex.com/wp-content/fonts/os.woff2']);
    expect(faces[0].css).toContain('url("data:font/woff2;base64,AAAA")');
  });
  it('keeps only families the page drew with', () => {
    expect(usedFaces(fontFaces(CSS, 'https://ex.com/'), ['open sans']).map(f => f.family)).toEqual(['Open Sans']);
  });
  it('downloads used font files and points the CSS at /fonts', async () => {
    const url = 'https://ex.com/wp-content/fonts/os.woff2';
    const out = await collectFonts(
      [{ pageUrl: 'https://ex.com/', sheets: ['https://ex.com/wp-content/css/site.css'], inlineCss: '', families: ['Open Sans'] }],
      async () => CSS, async u => (u === url ? new Uint8Array([1]) : null));
    expect(out.files).toEqual([{ path: `public/fonts/${localFontName(url)}`, bytes: new Uint8Array([1]) }]);
    expect(out.css).toContain(`url("/fonts/${localFontName(url)}")`);
    expect(out.css).not.toContain('Unused');
  });
  it('merges the pages: a family only a later page draws with is collected once, from that page\'s sheets', async () => {
    // share.css also has an Open Sans face the first page didn't: it would change which face that page's text renders with.
    const icons = '@font-face{font-family:icons;src:url(/i.woff2)}@font-face{font-family:"Open Sans";font-weight:600;src:url(/os6.woff2)}';
    const page = (path, families, sheet) => ({ pageUrl: `https://ex.com${path}`, sheets: [sheet], inlineCss: '', families });
    const out = await collectFonts([page('/', ['Open Sans'], 'https://ex.com/site.css'), page('/post/', ['Open Sans', 'icons'], 'https://ex.com/share.css'),
      { ...page('/post2/', ['icons'], 'https://ex.com/share.css'), inlineCss: icons }],
    async u => (u.endsWith('share.css') ? icons : CSS), async () => new Uint8Array([1]));
    expect(out.css.match(/font-family:icons/g)).toHaveLength(1);
    expect(out.css).toContain('Open Sans');
    expect(out.css).not.toContain('os6.woff2');
  });
});
