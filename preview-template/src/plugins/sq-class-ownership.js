import { openingTagAttributes } from './sq-editable-scan.js';
import { parseValueForm, valueExpr } from './sq-prop-fallback.js';
/**
 * THE ownership contract for a class source that is only PARTLY a literal
 * (task-166).
 *
 * A leading literal concatenated with a dynamic tail — `class={'lit' + v}`,
 * `class:list={['lit', v]}`, or a plain `class="lit"` sitting beside a
 * `class:list` directive (Astro compiles both into ONE attribute) — owns only
 * SOME of the tokens the element renders. The editor hands the writer the
 * element's WHOLE EFFECTIVE class list, so writing that list into the literal
 * duplicates or FUSES the dynamic part's tokens. Both failure modes were
 * measured on served bytes from astro dev 4.16.19:
 *
 *   class={'text-' + size}   size="lg", user adds font-bold
 *     wrote {'text-lg font-bold' + size}  ->  class="text-lg font-boldlg"
 *     font-bold destroyed, fontWeight back to 400 — under a SUCCESS toast,
 *     and push-verify passed because the needle is a substring of the garbage.
 *
 *   class:list={['px-4 py-2', variant]}   variant="flex gap-4"
 *     absorbed the variant into the literal; `flex gap-4` rendered twice, and
 *     REMOVING a variant-owned token "succeeded" and came back on reload.
 *
 * Two ground truths, neither of them the rendered list:
 *
 *   owned    the ORIGINAL LITERAL TEXT in the file, whitespace-split. When the
 *            literal has no trailing separator AND the baseline does not show
 *            its last fragment as a whole token, that fragment is not a token at
 *            all — it is a PREFIX that fuses with the tail's first token
 *            (`'text-' + size`). It is owned by neither side and is re-emitted
 *            verbatim, last, where the author put it.
 *   dynamic  baseClasses \ owned. `baseClasses` is what the element renders
 *            while the file and the doc agree; the caller refreshes it to the
 *            value it just wrote, which keeps it self-consistent write after
 *            write (the literal it wrote IS `newClasses \ dynamic`, so
 *            `newClasses \ that` is `dynamic` again).
 *
 * Then: only `newClasses \ dynamic` is written. A `newClasses` that DROPS a
 * dynamic token cannot be honoured by editing the literal — the token comes back
 * at render no matter what the literal says, and Tailwind decides the winner by
 * the order of the GENERATED CSS, not by the order of the class attribute, so
 * there is no token ordering that would rescue it either. That is refused with a
 * reason the DesignBar toasts, because a success that reverts on reload is the
 * worst of the three outcomes and is exactly what shipped.
 *
 * No `baseClasses` = no way to tell a user's addition from the dynamic part's
 * contribution. Refused as well; guessing is what produced both artefacts.
 *
 * @returns {{ tokens: string[], prefix: string }} tokens to write (escapable)
 *          and the raw prefix fragment to re-emit after them, or throws.
 */
export function classTokens(value) {
  return String(value == null ? '' : value).split(/\s+/).filter(Boolean);
}

export function resolvePartialLiteral(originalLiteral, target, baseClasses, mayFuse, what) {
  if (typeof baseClasses !== 'string') {
    // Named the internal registry and told the user to "reselect the element",
    // which never repopulated anything — selection does not seed the baseline,
    // the DOM scan does. Say what is true of THEIR element and offer the two
    // actions that actually work: a reload (which re-scans, and re-seeds) or
    // editing the source. The sentence travels: the DesignBar toasts it and
    // pushNotice appends it to the Push result, so it has to read as prose.
    throw new Error(
      what + ' builds this element\'s class list in code, so the editor cannot tell which of ' +
      'those classes your change would replace. Reload the preview so it can re-read the page, ' +
      'then make the change again — or edit the class list directly in the source file.'
    );
  }
  const fragments = classTokens(originalLiteral);
  const baseTokens = classTokens(baseClasses);
  // Is the literal's last fragment a PREFIX (half of a token the tail
  // completes) or a whole token? The BASELINE decides, not punctuation: it is a
  // prefix exactly when the element does not render it as a token of its own.
  // Guessing from the source alone got `class={'a b' + extra}` wrong whenever
  // `extra` is empty — `b` is a whole token there and moving it to the end
  // would have reordered a class list for no reason.
  const last = fragments.length > 0 ? fragments[fragments.length - 1] : '';
  const prefix = mayFuse && last && baseTokens.indexOf(last) === -1 ? (fragments.pop() ?? '') : '';
  const owned = fragments;
  const dynamic = baseTokens.filter((t) => owned.indexOf(t) === -1);
  const wanted = classTokens(target);
  const lost = dynamic.filter((t) => wanted.indexOf(t) === -1);
  if (lost.length > 0) {
    throw new Error(
      (lost.length === 1 ? lost[0] + ' is' : lost.join(', ') + ' are') +
      ' produced by a dynamic part of this element\'s class (' + what + '), not by the literal ' +
      'the editor can write — change it in the source file'
    );
  }
  return { tokens: wanted.filter((t) => dynamic.indexOf(t) === -1), prefix: prefix };
}

/**
 * Does the tail immediately after the `+` start with a literal whose first
 * character is whitespace? Then the author wrote the separator themselves
 * (`{'px-4' + ' ' + v}`) and the literal's last fragment is a whole token, not
 * a prefix.
 */
export function tailSuppliesSeparator(rest) {
  return /^\s*(['"`])\s/.test(rest);
}

/**
 * Replace or add class attribute in tag content.
 *
 * `baseClasses` — what the element renders while file and doc agree. Required
 * only for the PARTIAL shapes above; a literal that owns the whole attribute
 * (`class="…"` with no directive, `class={'lit'}`, `class:list="lit"`,
 * `class:list={['lit']}`) ignores it entirely.
 */
function writeClass(tagContent, filePath, newClasses, baseClasses, inspect = false) {
  const classLiteralRegex = attributePattern(/class(?:Name)?\s*=\s*(["'])([\s\S]*?)\1/);
  // class={'lit' + rest} — a leading string literal concatenated with a dynamic
  // tail (e.g. + customClass). Only the literal is edited, and only with the
  // tokens the literal owns (see resolvePartialLiteral).
  const classLeadingLiteralRegex = attributePattern(/((?:class|className)\s*=\s*\{\s*)(['"`])((?:\\.|(?!\2)[\s\S])*?)\2(\s*\+)/);
  // class={'lit'} / class={`lit`} — a pure literal in braces, safe to bake.
  const classBracedLiteralRegex = attributePattern(/(?:class|className)\s*=\s*\{\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1\s*\}/);
  const classExpressionRegex = attributePattern(/class(?:Name)?\s*=\s*\{/);
  // class:list — Astro's own directive. It compiles to the SAME class attribute,
  // so a `class` attr written BESIDE it does not replace it: Astro concatenates
  // the two and the original tokens survive, still able to win the cascade.
  // Measured on served bytes (astro dev 4.16.19): class:list={['px-4 py-2', v]}
  // plus a written class="px-12 py-2 flex gap-4" rendered
  // class="px-12 py-2 flex gap-4 px-4 py-2 flex gap-4" — the edit lost, under a
  // success reply. Edit the LEADING literal instead; Astro space-joins the
  // entries, so unlike the `+` form the literal's last fragment is always a
  // whole token (no prefix fusion). A leading entry that is not a plain literal
  // (object form, a dynamic first entry, an interpolated template, a
  // concatenation) is refused honestly — never written beside.
  // Group 5 is the delimiter: `]` means this literal is the SOLE entry and
  // therefore owns the whole attribute; `,` means there is a dynamic sibling.
  const classListArrayLiteralRegex = attributePattern(/(class:list\s*=\s*\{\s*\[\s*)(['"`])((?:\\.|(?!\2)[\s\S])*?)\2(\s*)([,\]])/);
  const classListBracedLiteralRegex = attributePattern(/(class:list\s*=\s*\{\s*)(['"`])((?:\\.|(?!\2)[\s\S])*?)\2(?=\s*\})/);
  const classListStringRegex = attributePattern(/(class:list\s*=\s*)(["'])([\s\S]*?)\2/);
  const classListRegex = attributePattern(/class:list\s*=/);

  const isJsxFile = /\.(jsx?|tsx?)$/.test(filePath);
  const useClassName = isJsxFile || tagContent.includes('className');
  const attrName = useClassName ? 'className' : 'class';

  // Rendered class lists can carry junk from `+ undefined` concatenations —
  // never bake those tokens back into source.
  const sanitizedClasses = classTokens(newClasses)
    .filter((t) => ['undefined', 'null', 'false', 'true'].indexOf(t) === -1)
    .join(' ');

  // Class tokens can carry quotes (bg-[url('/x.png')]) — writing them into a
  // same-quoted context unescaped produced a SYNTAX ERROR in the user's file.
  const attrQuote = (v) => (v.includes('"') ? "'" : '"');
  const escapeFor = (v, q) => v.split(q).join('\\' + q);
  // Tokens are escaped for the quoting context; the prefix fragment is copied
  // out of the file RAW and goes back raw, or its own escapes would be doubled.
  const composeLiteral = (part, quote) => {
    const body = part.tokens.map((t) => escapeFor(t, quote)).join(' ');
    if (!part.prefix) return body;
    return (body ? body + ' ' : '') + part.prefix;
  };

  const propFallback = inspect ? null : propFallbackClass(tagContent, sanitizedClasses, t => replaceOrAddClassAttribute(t, filePath, newClasses, baseClasses));
  if (propFallback !== null) return propFallback;

  if (classLiteralRegex.test(tagContent)) {
    if (inspect) return ownership(classListRegex.test(tagContent) ? "partial-literal" : "literal", classListRegex.test(tagContent) ? "class-plus-list" : "class-literal");
    // A plain literal ALONGSIDE class:list is partial — Astro merges them.
    if (classListRegex.test(tagContent)) {
      const m = tagContent.match(classLiteralRegex);
      const part = resolvePartialLiteral(
        m[2], sanitizedClasses, baseClasses, false, 'class="…" beside class:list'
      );
      const q = attrQuote(sanitizedClasses);
      return tagContent.replace(classLiteralRegex, attrName + '=' + q + composeLiteral(part, q) + q);
    }
    const q = attrQuote(newClasses);
    return tagContent.replace(classLiteralRegex, `${attrName}=${q}${newClasses}${q}`);
  }

  const leadMatch = tagContent.match(classLeadingLiteralRegex);
  if (leadMatch && !(leadMatch[2] === '`' && leadMatch[3].includes('${'))) {
    // The `+` contributes NO separator, so the literal's own trailing space IS
    // the separator between it and the tail. Dropping it turned
    // class={'px-4 py-3 ' + variant} into class={'px-12 py-3' + variant} and
    // served class="px-12 py-3flex gap-4" — py-3 and flex destroyed as tokens,
    // in the user's real file. PRESERVED verbatim, never unconditionally
    // appended: class={'text-' + size} concatenates ONE token and a space there
    // would break it. Spaces/tabs only — a trailing newline can only come from
    // a line continuation, and re-emitting it raw is a syntax error.
    if (inspect) return ownership('partial-literal', 'class-leading-concat');
    const trailingWs = /[ \t]*$/.exec(leadMatch[3])[0];
    const rest = tagContent.slice(leadMatch.index + leadMatch[0].length);
    const fuses = trailingWs === '' && !tailSuppliesSeparator(rest);
    const part = resolvePartialLiteral(
      leadMatch[3], sanitizedClasses, baseClasses, fuses, "class={'…' + …}"
    );
    return tagContent.replace(
      classLeadingLiteralRegex,
      (_m, pre, quote, _lit, plus) =>
        `${pre}${quote}${composeLiteral(part, quote)}${trailingWs}${quote}${plus}`
    );
  }

  const bracedMatch = tagContent.match(classBracedLiteralRegex);
  if (bracedMatch && !(bracedMatch[1] === '`' && bracedMatch[2].includes('${'))) {
    if (inspect) return ownership('literal', 'class-braced');
    if (!sanitizedClasses.includes('"') || !sanitizedClasses.includes("'")) {
      const q = attrQuote(sanitizedClasses);
      return tagContent.replace(classBracedLiteralRegex, `${attrName}=${q}${sanitizedClasses}${q}`);
    }
    // both quote kinds present — keep the braced literal, escape its quote
    const q = bracedMatch[1];
    return tagContent.replace(classBracedLiteralRegex, `${attrName}={${q}${escapeFor(sanitizedClasses, q)}${q}}`);
  }

  if (classListRegex.test(tagContent)) {
    const arrayMatch = tagContent.match(classListArrayLiteralRegex);
    const listMatch = arrayMatch || tagContent.match(classListBracedLiteralRegex);
    if (listMatch && !(listMatch[2] === '`' && listMatch[3].includes('${'))) {
      // `]` = sole entry, so the literal owns the whole attribute. `,` = a
      // sibling entry contributes tokens the literal must not absorb.
      const solitary = !arrayMatch || arrayMatch[5] === ']';
      if (inspect) return ownership(solitary ? 'literal' : 'partial-literal', solitary ? 'class-list-literal' : 'class-leading-list');
      const write = solitary
        ? (quote) => escapeFor(sanitizedClasses, quote)
        : (quote) => composeLiteral(
            resolvePartialLiteral(listMatch[3], sanitizedClasses, baseClasses, false, 'class:list={[…]}'),
            quote,
          );
      // Separate replacers: the array regex captures the delimiter (group 5),
      // the braced one has no such group — sharing a callback made the
      // replacer's `offset` argument land in the output as a stray digit.
      if (arrayMatch) {
        return tagContent.replace(
          classListArrayLiteralRegex,
          (_m, pre, quote, _lit, gap, delim) => `${pre}${quote}${write(quote)}${quote}${gap}${delim}`
        );
      }
      return tagContent.replace(
        classListBracedLiteralRegex,
        (_m, pre, quote) => `${pre}${quote}${write(quote)}${quote}`
      );
    }
    const strMatch = tagContent.match(classListStringRegex);
    if (strMatch) {
      if (inspect) return ownership('literal', 'class-list-literal');
      const q = attrQuote(sanitizedClasses);
      return tagContent.replace(classListStringRegex, (_m, pre) => `${pre}${q}${sanitizedClasses}${q}`);
    }
    // No editable leading literal. Adding a `class` attribute here does NOT
    // replace the directive — Astro concatenates both, the old tokens survive
    // and the edit is silently lost under a success reply. Refuse honestly.
    throw new Error(
      'class:list has no editable leading literal — edit it in the source file'
    );
  }

  if (classExpressionRegex.test(tagContent)) {
    // A dynamic expression with no editable literal (ternary, bare prop,
    // interpolated template). Baking the rendered classes would silently
    // sever the binding — refuse honestly; the editor surfaces this error.
    throw new Error(
      'class is a dynamic expression (class={…}) — edit it in the source file'
    );
  }

  {
    const tagNameMatch = tagContent.match(/^<([a-zA-Z][a-zA-Z0-9.-]*)/);
    if (tagNameMatch) {
      if (inspect) return ownership('literal', 'class-missing');
      const insertPos = tagNameMatch[0].length;
      return tagContent.slice(0, insertPos) + ` ${attrName}="${newClasses}"` + tagContent.slice(insertPos);
    } else {
      throw new Error('Could not parse element tag');
    }
  }
}

function propValueAttr(tagContent, names) {
  let attrs;
  try { attrs = openingTagAttributes(tagContent).attributes; } catch { return null; }
  for (const a of attrs) {
    if (a.valueStart === null || !names.includes(a.name)) continue;
    const p = parseValueForm(tagContent.slice(a.valueStart, a.end));
    if (p) return { a, p };
  }
  return null;
}
/** `recurse` = the caller's own class writer: a class:list fallback is edited
 *  exactly like a bare class:list (unwrap → write → re-wrap). */
export function propFallbackClass(tagContent, classes, recurse) {
  const hit = propValueAttr(tagContent, ['class', 'className', 'class:list']);
  if (!hit) return null;
  const { a, p } = hit;
  const splice = (fallback) => tagContent.slice(0, a.valueStart) + `{${valueExpr(p.prop, fallback)}}` + tagContent.slice(a.end);
  if (a.name !== 'class:list') return p.literal === null ? null : splice(JSON.stringify(classes));
  if (!recurse || p.fallback === undefined) return null;
  const list = p.fallback.replace(/^\(([\s\S]*)\)$/, '$1');
  // The class:list writer's whole result, with its list re-wrapped as the fallback.
  const out = recurse(tagContent.slice(0, a.valueStart) + `{${list}}` + tagContent.slice(a.end));
  const w = openingTagAttributes(out).attributes.find((x) => x.name === 'class:list');
  if (!w || w.valueStart === null) throw new Error('Could not rewrite the class list');
  return out.slice(0, w.valueStart) + `{${valueExpr(p.prop, `(${out.slice(w.valueStart + 1, w.end - 1).trim()})`)}}` + out.slice(w.end);
}

/** Match only the beginning of a real attribute, never text inside its value. */
function attributePattern(pattern) {
  const match = source => {
    for (const attr of openingTagAttributes(source).attributes) {
      const found = pattern.exec(source.slice(attr.start, attr.end));
      if (found?.index === 0) {
        found.index = attr.start;
        return { found, attr };
      }
    }
    return null;
  };
  return {
    test: source => match(source) !== null,
    [Symbol.match]: source => match(source)?.found ?? null,
    [Symbol.replace](source, replacement) {
      const hit = match(source);
      if (!hit) return source;
      const { attr } = hit;
      return source.slice(0, attr.start) + source.slice(attr.start, attr.end).replace(pattern, replacement) + source.slice(attr.end);
    },
  };
}
const ownership = (writer, grammar) => ({ writable: true, writer, grammar, spans: [] });
/** The writer and analyzer select exactly the same shape branches. */
export function classCapability(tagContent, baseClasses, { shapeOnly = false } = {}) {
  try {
    const parsed = openingTagAttributes(tagContent);
    if (parsed.spreads.length) return { writable: false, code: 'ambiguous-source', reason: 'A spread may supply classes — edit it in the source file' };
    const attrs = parsed.attributes.filter(a => ['class', 'className', 'class:list'].includes(a.name));
    if (attrs.filter(a => a.name !== 'class:list').length > 1 || attrs.filter(a => a.name === 'class:list').length > 1)
      return { writable: false, code: 'ambiguous-source', reason: 'Duplicate class attributes — edit it in the source file' };
    if (attrs.some(a => a.valueStart === null || !['{', '"', "'"].includes(tagContent[a.valueStart])))
      return { writable: false, code: 'dynamic-expression', reason: 'An unsupported class attribute is already present — edit it in the source file' };
    const hit = propValueAttr(tagContent, ['class', 'className', 'class:list']);
    let result;
    if (hit && (hit.a.name === 'class:list' ? hit.p.fallback !== undefined : hit.p.literal !== null)) {
      if (hit.a.name === 'class:list') {
        const fallback = hit.p.fallback.replace(/^\(([\s\S]*)\)$/, '$1');
        result = classCapability(tagContent.slice(0, hit.a.valueStart) + `{${fallback}}` + tagContent.slice(hit.a.end), baseClasses, { shapeOnly });
        if (!result.writable) return result;
      }
      result = ownership('instance-fallback', 'class-instance-fallback');
    } else {
      // Do not mistake class-shaped text inside another attribute for ownership.
      const isolated = '<div ' + attrs.map(a => tagContent.slice(a.start, a.end)).join(' ') + '>';
      result = writeClass(isolated, '', '', baseClasses, true);
      if (result.writer === 'partial-literal' && !shapeOnly && typeof baseClasses !== 'string') {
        // Reuse the writer's exact refusal prose.
        writeClass(isolated, '', '', baseClasses);
      }
      if (result.grammar === 'class-leading-concat' && typeof baseClasses === 'string') {
        const m = /(['"`])((?:\\.|(?!\1)[\s\S])*?)\1\s*\+/.exec(isolated);
        if (m && !/\s$/.test(m[2]) && !classTokens(baseClasses).includes(classTokens(m[2]).at(-1))) result.grammar = 'class-fused-prefix';
      }
    }
    result.spans = attrs.map(a => ({ start: a.start, end: a.end }));
    return result;
  } catch (error) {
    return { writable: false, code: String(error.message).includes('Reload the preview') ? 'missing-baseline' : 'dynamic-expression', reason: error.message };
  }
}
export function replaceOrAddClassAttribute(tagContent, filePath, newClasses, baseClasses) {
  const capability = classCapability(tagContent, baseClasses);
  if (!capability.writable) throw new Error(capability.reason);
  return writeClass(tagContent, filePath, newClasses, baseClasses);
}
