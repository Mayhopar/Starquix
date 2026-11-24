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
