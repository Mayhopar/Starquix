import { scanEditableSource } from './sq-editable-scan.js';
import { classCapability } from './sq-class-ownership.js';
export function fieldReason(capability) {
  return capability.writable ? null : capability.reason;
}
const refused = (code, reason) => ({ writable: false, code, reason });
function result(classes) {
  const unavailable = refused('unowned-content', 'Structural ownership has not been established for this node.');
  return { fields: { classes }, operations: Object.fromEntries(['insert', 'delete', 'move', 'duplicate', 'replace'].map(op => [op, unavailable])) };
}
export async function analyzeTag(start, context) {
  const scan = await scanEditableSource(context.source);
  if (scan.diagnostics.length) return result(refused('parse-error', scan.diagnostics[0].reason));
  const tag = scan.tags.find(t => t.start === start);
  if (!tag) return result(refused('missing-node', 'The authored element could not be found.'));
  const capability = classCapability(context.source.slice(tag.start, tag.end), context.baseClasses);
  if (capability.writable) capability.spans = capability.spans.map(s => ({ start: s.start + start, end: s.end + start }));
  return result(capability);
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
