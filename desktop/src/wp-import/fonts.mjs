// @font-face rules of the families a page actually drew with → font files in the project's public/fonts.
export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function localFontName(url) {
  const base = new URL(url).pathname.split('/').pop() || 'font';
  return `${hash(url)}-${base.replace(/[^\w.-]/g, '_')}`.slice(0, 120);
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
  const texts = [{ css: sources.inlineCss, base: sources.pageUrl }];
  for (const href of sources.sheets.slice(0, 60)) {
    const css = await fetchText(href).catch(() => null);
    if (typeof css === 'string') texts.push({ css, base: href });
  }
  const faces = usedFaces(texts.flatMap(t => fontFaces(t.css, t.base)), sources.families);
  const local = new Map();
  const files = [];
  for (const url of new Set(faces.flatMap(f => f.urls))) {
    const bytes = await fetchBytes(url).catch(() => null);
    if (!bytes) continue; // an unfetchable font (e.g. an Adobe kit) stays remote
    const name = localFontName(url);
    local.set(url, `/fonts/${name}`);
    files.push({ path: `public/fonts/${name}`, bytes });
  }
  const css = faces.map(f => f.css.replace(/url\("([^"]+)"\)/g, (m, u) => (local.has(u) ? `url("${local.get(u)}")` : m))).join('\n');
  return { css, files };
}
