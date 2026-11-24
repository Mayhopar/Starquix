// @font-face rules of the families a page actually drew with → font files in the project's public/fonts.
import { createHash } from 'node:crypto';

export function localFontName(url) {
  const base = new URL(url).pathname.split('/').pop() || 'font';
  return `${createHash('sha256').update(url).digest('hex').slice(0, 8)}-${base.replace(/[^\w.-]/g, '_')}`.slice(0, 120);
}
export function fontFaces(cssText, baseUrl) {
  const faces = [];
  for (const [rule] of cssText.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    const family = rule.match(/font-family\s*:\s*(['"]?)([^;'"}]+)\1/i)?.[2].trim();
    if (!family) continue;
    const urls = [];
    const css = rule.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (_m, _q, ref) => {
      if (ref.startsWith('data:')) return `url("${ref}")`;
      let abs;
      try { abs = new URL(ref, baseUrl).href; } catch { return 'url("")'; }
      urls.push(abs);
      return `url("${abs}")`;
    });
    faces.push({ family, css, urls });
  }
  return faces;
}
export function usedFaces(faces, families) {
  const want = new Set(families.map(f => f.toLowerCase()));
  return faces.filter(f => want.has(f.family.toLowerCase()));
}
// shortcut: @import inside stylesheets is not followed; add it if real sites load fonts that way.
export async function collectFonts(sources, fetchText, fetchBytes) {
  const sheets = sources.sheets.slice(0, 60);
  const sheetTexts = await Promise.all(sheets.map(href => fetchText(href).catch(() => null)));
  const texts = [{ css: sources.inlineCss, base: sources.pageUrl },
    ...sheets.flatMap((base, k) => (typeof sheetTexts[k] === 'string' ? [{ css: sheetTexts[k], base }] : []))];
  const faces = usedFaces(texts.flatMap(t => fontFaces(t.css, t.base)), sources.families);
  const urls = [...new Set(faces.flatMap(f => f.urls))];
  const fetched = await Promise.all(urls.map(url => fetchBytes(url).catch(() => null)));
  const local = new Map();
  const files = [];
  urls.forEach((url, k) => {
    if (!fetched[k]) return; // an unfetchable font (e.g. an Adobe kit) stays remote
    const name = localFontName(url);
    local.set(url, `/fonts/${name}`);
    files.push({ path: `public/fonts/${name}`, bytes: fetched[k] });
  });
  const css = faces.map(f => f.css.replace(/url\("([^"]+)"\)/g, (m, u) => (local.has(u) ? `url("${local.get(u)}")` : m))).join('\n');
  return { css, files };
}
