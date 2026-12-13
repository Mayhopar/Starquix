// The URL Plausible gets for an event (main.tsx transformRequest). Only what's worth counting leaves the machine:
// - the editor is one page whatever the project: ids are per visitor, and `/editor/*` may carry a folder path.
//   It is reported as `/editor`, a real route (it opens Projects): Plausible links each page to the site;
// - of the query, only utm_* (campaigns): `?mcp=<code>` (starquix-mcp pair) is a pairing secret, read after init().
export function analyticsUrl(href: string): string {
  let url: URL;
  try { url = new URL(href); } catch { return href; }
  if (url.pathname.startsWith('/editor/')) url.pathname = '/editor';
  const utm = [...url.searchParams].filter(([key]) => key.startsWith('utm_'));
  url.search = new URLSearchParams(utm).toString();
  url.hash = '';
  return url.href;
}
