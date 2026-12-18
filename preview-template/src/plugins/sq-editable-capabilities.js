import { scanEditableSource, openingTagAttributes } from './sq-editable-scan.js';
import { classCapability } from './sq-class-ownership.js';
import { literalValue, parseValueForm, parseMarkupForm } from './sq-prop-fallback.js';
export function fieldReason(capability) { return capability.writable ? null : capability.reason; }
const refused = (code, reason) => ({ writable: false, code, reason });
const allowed = (writer, grammar, start, end) => ({ writable: true, writer, grammar, spans: [{ start, end }] });
const operations = ['insert', 'delete', 'move', 'duplicate', 'replace'];
export function unavailableCapabilities(code, reason) {
  const lock = refused(code, reason);
  return { fields: Object.fromEntries(['classes', 'text', 'src', 'alt', 'href'].map(f => [f, lock])), operations: Object.fromEntries(operations.map(op => [op, lock])) };
}
export async function analyzeTag(start, context) {
  const { source } = context;
  const scan = await scanEditableSource(source);
  if (scan.diagnostics.length) return unavailableCapabilities('parse-error', scan.diagnostics[0].reason);
  const tag = scan.tags.find(t => t.start === start);
  if (!tag) return unavailableCapabilities('missing-node', 'The authored element could not be found.');
  const opening = source.slice(tag.start, tag.end);
  const attrs = openingTagAttributes(opening);
  const classes = classCapability(opening, context.baseClasses);
  if (classes.writable) classes.spans = classes.spans.map(s => ({ start: s.start + start, end: s.end + start }));
  const fields = { classes };
  // Variable pickers bind CSS custom properties through the existing class
  // writer. They never evaluate a frontmatter identifier or mutate its value.
  for (const match of (context.baseClasses ?? opening).matchAll(/var\((--[\w-]+)\)/g)) {
    fields[`variable:${match[1]}`] = classes.writable
      ? { ...classes, writer: 'variable', grammar: 'variable-control' } : classes;
  }
  function attribute(name, prop = false) {
    if (attrs.spreads.length) return refused('ambiguous-source', `A spread may supply ${name} — edit it in the Source tab.`);
    const matches = attrs.attributes.filter(a => a.name === name);
    if (matches.length > 1) return refused('ambiguous-source', `More than one ${name} attribute owns this value.`);
    const a = matches[0];
    const span = a ? [start + a.start, start + a.end] : [tag.end - (opening.endsWith('/>') ? 2 : 1), tag.end - (opening.endsWith('/>') ? 2 : 1)];
    const value = a?.valueStart == null ? null : opening.slice(a.valueStart, a.end);
    const fallback = parseValueForm(value);
    if (!prop && name !== 'href' && fallback && fallback.literal !== null) return allowed('instance-fallback', 'media-instance-fallback', ...span);
    const expr = value?.startsWith('{') ? value.slice(1, -1).trim() : null;
    if (!a || value === null || /^["']/.test(value) || (expr !== null && (literalValue(expr) !== null || (prop && /^(?:true|false|-?\d+(?:\.\d+)?)$/.test(expr))))) {
      return allowed(prop ? 'component-prop' : 'literal', prop ? 'component-prop' : name === 'href' ? 'link-literal' : 'media-literal', ...span);
    }
    return refused('dynamic-expression', `${name} is a dynamic expression — edit it in the Source tab.`);
  }
  for (const name of ['src', 'alt', 'href']) fields[name] = attribute(name);
  if (tag.component) for (const a of attrs.attributes) fields[`prop:${a.name}`] = attribute(a.name, true);
  if (tag.contentEnd === null) fields.text = refused('unowned-content', 'This element has no text content owner.');
  else {
    const content = source.slice(tag.end, tag.contentEnd);
    const fallback = parseValueForm(content);
    if (parseMarkupForm(content) || (fallback && fallback.literal !== null)) fields.text = allowed('instance-fallback', 'text-instance-fallback', tag.end, tag.contentEnd);
    else if (content.includes('{')) fields.text = refused('dynamic-expression', 'text is a dynamic expression ({…}) — edit it in the Source tab');
    else if (/<(?:[A-Z]|[\w:-]+\.|slot\b)/.test(content)) fields.text = refused('unowned-content', 'Text contains non-inline element output — edit it in the Source tab.');
    else fields.text = allowed('literal', /<[a-z]/i.test(content) ? 'text-inline' : 'text-literal', tag.end, tag.contentEnd);
  }
  const structure = tag.expressions.some(e => /\.(?:map|flatMap)\s*\(/.test(e))
    ? refused('loop-structure', 'This element is repeated by code — edit its structure in the Source tab.')
    : tag.expressions.length ? refused('unowned-content', 'This element is owned by an expression — edit its structure in the Source tab.')
    : allowed('structure', 'authored-structure', start, tag.contentEnd ?? tag.end);
  const result = { fields, operations: Object.fromEntries(operations.map(op => [op, structure])) };
  if (context.variant) {
    for (const field of Object.keys(fields)) fields[field] = refused(field === 'classes' ? 'invalid-variant-table' : 'variant-content', 'Independent variant editing is not enabled for this field.');
    result.operations = Object.fromEntries(operations.map(op => [op, refused('variant-structure', 'Variant previews do not own component structure.')]));
  }
  return result;
}
export async function checkEditableFiles(files) {
  const diagnostics = [];
  for (const { file, source } of files) {
    const scan = await scanEditableSource(source);
    const add = (offset, field, code, reason) => {
      const preceding = source.slice(0, offset).split('\n');
      diagnostics.push({ file, line: preceding.length, column: preceding.at(-1).length + 1, field, code, reason });
    };
    for (const d of scan.diagnostics) add(d.offset, 'source', 'parse-error', d.reason);
    for (const tag of scan.tags) {
      const capability = classCapability(source.slice(tag.start, tag.end), undefined, { shapeOnly: true });
      if (!capability.writable) add(tag.start, 'classes', capability.code, capability.reason);
    }
  }
  return diagnostics;
}
