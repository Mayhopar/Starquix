// Hover looks (docs/plans/2026-11-26-wordpress-import-growth-ledger.md, J). The capture can't hover every element, so it
// switches every `:hover` rule on at once: each is written again — its twin — with `:hover` replaced by a condition that
// is always true and weighs the same (a class's specificity). The page with the twins applied is "everything hovered";
// what differs from the rest sample is a hover look, and the twin that matched says whose hover it waits for.
const ON = ':not(.sq-h0)';

/** `text` cut at `separator` where it stands outside brackets and strings. `separator`: a string, or a test of one character. */
function cut(text, separator) {
  const is = typeof separator === 'string' ? c => c === separator : separator;
  const parts = [];
  let depth = 0, quote = '', from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && is(c)) { parts.push({ text: text.slice(from, i), end: i, by: c }); from = i + 1; }
  }
  parts.push({ text: text.slice(from), end: text.length, by: '' });
  return parts;
}

/** One selector with `:hover` → its twin, and `by`: the selector of the element whose hover it waits for (null: the part
 *  itself). null: nothing to copy — no hover, a pseudo-element, or a hovered sibling (`a:hover + b`). */
export function hoverParts(selector) {
  if (!selector.includes(':hover') || selector.includes('::')) return null;
  const compounds = cut(selector.trim(), c => /[\s>+~]/.test(c)); // empty pieces between `a > b`'s separators keep their `by`
  const last = compounds.findLastIndex(c => c.text.includes(':hover'));
  if (compounds.slice(last).some(c => c.by === '+' || c.by === '~')) return null;
  const twin = text => text.replaceAll(':hover', ON);
  const self = compounds.slice(last + 1).every(c => !c.text);
  return { twin: twin(selector.trim()), by: self ? null : twin(selector.trim().slice(0, compounds[last].end)) };
}

/** The page's style rules that hover (extract.mjs hoverRules: each with its @-rule preludes, its selector — after its
 *  parents', when nested — its declarations and the properties they set) → the twins' CSS, and for each twin the parts
 *  it matches (`match`), whose hover they wait for (`by`) and what it sets (`props`). */
export function twinRules(rules) {
  const list = text => cut(text, ',').map(p => p.text.trim()).filter(Boolean);
  const table = [];
  let css = '';
  for (const { at, chain, decls, props } of rules) {
    // Nesting written out: `&` is the parent; a selector without it stands under the parent.
    const selectors = chain.reduce((parent, text) => (parent === null ? list(text)
      : list(text).map(s => (s.includes('&') ? s.replaceAll('&', `:is(${parent.join(', ')})`) : `:is(${parent.join(', ')}) ${s}`))), null);
    for (const selector of selectors) {
      const parts = hoverParts(selector);
      if (!parts) continue;
      css += `${at.map(a => `${a} { `).join('')}${parts.twin} { ${decls} }${' }'.repeat(at.length)}\n`;
      table.push({ match: parts.twin, by: parts.by, props });
    }
  }
  return { css, table };
}
