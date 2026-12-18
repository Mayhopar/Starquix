// The ONE proof for whether an element is the ENTIRE value of its enclosing
// `{…}` expression — shared by the structural writers (sq-source-transforms)
// and the capability analyzer (sq-editable-capabilities). Kept dependency-free
// so the packaged checker can bundle it.

const EXPRESSION_OPEN = /\{(?:[^{}<]|\{[^{}<]*\})*$/; // an unclosed `{`, no markup after it
const EXPRESSION_CLOSE = /^(?:[^{}<]|\{[^{}<]*\})*\}/; // a `}` before any markup

export function findFrontmatterFences(lines) {
  if (lines.length === 0 || lines[0].trim() !== '---') return null;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') return { openIdx: 0, closeIdx: i };
  }
  return null;
}

export function templateStartOffset(normalized) {
  const lines = normalized.split('\n');
  const fences = findFrontmatterFences(lines);
  if (!fences) return 0;
  let offset = 0;
  for (let i = 0; i <= fences.closeIdx; i++) offset += lines[i].length + 1;
  return Math.min(offset, normalized.length);
}

/** Whether `span` is the ENTIRE value of its enclosing `{…}` expression.
 *  `null`: not inside one; `{ whole: true }`: a guard `{cond && <el/>}` or a
 *  `.map()` body `{items.map((item) => <el/>)}` (safe to widen as ONE unit);
 *  `{ whole: false }`: a partial branch (ternary/block-bodied) that must stay. */
export function expressionOwnership(content, span) {
  const head = content.slice(templateStartOffset(content), span.start).match(EXPRESSION_OPEN);
  const tail = content.slice(span.end).match(EXPRESSION_CLOSE);
  if (!head && !tail) return null;
  const whole = !!head && !!tail && /(?:&&|=>)[\s(]*$/.test(head[0]) && /^[\s)]*\}$/.test(tail[0]);
  return { whole };
}

export function widenToExpression(content, span) {
  const owned = expressionOwnership(content, span);
  if (!owned) return span;
  if (owned.whole) {
    const head = content.slice(templateStartOffset(content), span.start).match(EXPRESSION_OPEN);
    const tail = content.slice(span.end).match(EXPRESSION_CLOSE);
    return { ...span, start: span.start - head[0].length, end: span.end + tail[0].length };
  }
  throw new Error(`structural op: <${span.tag}> is one part of a {…} expression — edit this one in code`);
}
