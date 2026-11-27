import { BREAKPOINT_NAMES } from './widths.mjs';

// The editor is trusted (validateSender), but what it forwards came from a remote page: shapes and sizes are checked here.
export function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid URL');
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) URLs can be imported');
  return url.href;
}
export function urlList(value, max) {
  if (!Array.isArray(value) || value.length > max) throw new Error('Invalid URL list');
  return value.map(httpUrl);
}
/** Strings from the editor (click signatures it saw on earlier pages): count and length capped. */
export function stringList(value, max, length) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max || !value.every(v => typeof v === 'string' && v.length <= length)) throw new Error('Invalid list');
  return value;
}
/** The bytes the downloads of one import may add up to: a whole positive number, else no budget. */
export const byteBudget = value => (Number.isInteger(value) && value > 0 ? value : Infinity);
/** The widths to sample at (the site's breakpoints, as its first page set them): the editor's six breakpoints in order,
 *  whole widths a screen can have, rising. */
function sampleRanges(value) {
  if (!Array.isArray(value) || value.length !== BREAKPOINT_NAMES.length || !value.every((r, k) => r?.bp === BREAKPOINT_NAMES[k]
    && Number.isInteger(r.width) && r.width >= 200 && r.width <= 4000 && (k === 0 || r.width > value[k - 1].width))) throw new Error('Invalid ranges');
  return value.map(({ bp, width }) => ({ bp, width }));
}
/** capture()'s options: click signatures probed on earlier pages, whether to wait still (motion), and the widths to
 *  sample at when the site's are known (else the page's own). */
export function captureOptions(value = {}) {
  if (!value || typeof value !== 'object') throw new Error('Invalid capture options');
  return { skip: stringList(value.skip, 2000, 300), still: value.still !== false, ...(value.ranges === undefined ? {} : { ranges: sampleRanges(value.ranges) }) };
}
/** Compare widths: 1–4 whole CSS widths a screen can have. */
export function widthList(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4 || !value.every(w => Number.isInteger(w) && w >= 200 && w <= 4000)) throw new Error('Invalid widths');
  return value;
}
export function fontSources(list) {
  if (!Array.isArray(list) || list.length > 200) throw new Error('Invalid font sources');
  return list.map(fontSource);
}
function fontSource(value) {
  if (!value || typeof value !== 'object') throw new Error('Invalid font sources');
  return {
    pageUrl: httpUrl(value.pageUrl),
    sheets: urlList(value.sheets, 200),
    inlineCss: typeof value.inlineCss === 'string' ? value.inlineCss.slice(0, 5_000_000) : '',
    families: Array.isArray(value.families) ? value.families.filter(f => typeof f === 'string').slice(0, 200) : [],
  };
}
