/**
 * Which component invocation an element belongs to: the identity half of
 * sq-tagging.js, without its Node and compiler parts. The tagger bakes these ids
 * into the page; the editor computes them for the files before and after an edit,
 * to find the changes stored under them again (app/src/services/durableEdits/
 * shiftedChanges.ts). One implementation, so the two cannot disagree.
 */

/**
 * A component invocation only gets a placement prop when it resolves to a
 * `.astro` file in the user's own project.
 *
 * Deliberately NARROWER than "skip bare specifiers": polluting `Astro.props` of
 * something we do not control is the one way this feature can break a real user
 * project, and a non-.astro component's internals are never tagged anyway so a
 * placement would be dead weight. This single rule covers all three hazards the
 * design named — `astro:assets` / node_modules packages (bare), framework
 * components whose props go to React/Vue/Svelte (`.jsx`, `.vue`, …), and
 * locally-computed component expressions (`const Cmp = cond ? A : B`, which has
 * no import at all).
 */
export function isTaggablePlacementComponent(name, specifiers, attributes) {
  if (!name || name.startsWith('Fragment')) return false;
  for (const attr of attributes || []) {
    // Hydrated islands: the prop object is serialised for the client, and a
    // client directive never appears on a .astro component anyway.
    if (attr && typeof attr.name === 'string' && attr.name.indexOf('client:') === 0) return false;
  }
  const specifier = specifiers.get(String(name).split('.')[0]);
  return !!specifier && specifier.endsWith('.astro');
}

/**
 * task-159 — THE identity string for one invocation, assigned per AST node.
 *
 *   `<project-relative placing file>|<import specifier><member path>#<ordinal>`
 *
 * `ordinal` counts TAGGABLE invocations of that same specifier within that
 * file, in SOURCE order. Nothing in the string is a coordinate, so inserting
 * a line, a comment, an import, unrelated markup, or re-indenting the file
 * leaves every id where the user put it. Only the invocation LIST of that one
 * specifier can move it.
 *
 * Why the import SPECIFIER and not the local binding name: renaming
 * `import Card` → `import Kard` is a rename of a variable, not of a placement,
 * and hashing the binding orphaned both overrides (measured). Changing the
 * specifier text does orphan — but moving/renaming the component file also
 * changes the OTHER half of every key (`<component file>:<line>:<col>`), so
 * those overrides are lost today regardless.
 *
 * Why the member path is kept for `<N.Item/>`: the BINDING is `N` and `.Item`
 * is not a binding at all, so `N.Item` and `N.Other` would share a specifier
 * and interleave ordinals.
 *
 * NOT the banned live-DOM ordinal (ledger §Dead ends / §Rejected): this number
 * is computed from the AST at build time and frozen into a string literal in
 * the emitted module. A conditional, hydration, View Transitions or a `.map()`
 * cannot reach it — `{show && <Card/>}<Card/>` gives the second card the same
 * id whether the first renders or not.
 */
export function buildIdentityByNode(componentNodes, sourcePath, specifiers, filePath) {
  // DELIBERATELY a second counter, separate from the (name, occurrence)
  // MATCHING counter below. The matching counter must keep counting EVERY
  // compiled invocation or the AST↔compiled alignment breaks (that alignment
  // is byte-unchanged by this change). This one counts only invocations that
  // actually receive an identity, so a `client:load` island or a `.jsx`
  // sibling never renumbers its `.astro` neighbours.
  const counters = new Map();
  const byNode = new Map();
  const eligible = [];

  for (const node of componentNodes) {
    if (!isTaggablePlacementComponent(node.tagName, specifiers, node.attributes)) continue;
    const name = String(node.tagName);
    const dot = name.indexOf('.');
    const binding = dot === -1 ? name : name.slice(0, dot);
    const memberPath = dot === -1 ? '' : name.slice(dot);
    const specifier = specifiers.get(binding) || binding;
    const slot = `${specifier}${memberPath}`;
    const ordinal = counters.get(slot) || 0;
    counters.set(slot, ordinal + 1);
    eligible.push({ node, ordinal: `${sourcePath}|${slot}#${ordinal}`, stamp: readStampId(node) });
  }

  // task-160 — a duplicated stamp POISONS EVERY holder, never "first wins".
  // Copy/paste a stamped `<SiteNav/>` and letting either copy keep the id hands
  // one of them the other's stored overrides: the identical silent transplant
  // this whole feature exists to remove, and "first" is not even well defined.
  // Both fall back to the ordinal, so the stored edit ORPHANS — inert, never
  // purged, never applied to the wrong element. Inert beats transplanted.
  //
  // This counter can only ever see ONE module, so it catches a duplicate
  // WITHIN a file. The cross-file duplicate is handled by construction instead
  // — see `stampedIdentity` below — because nothing at build time can see two
  // files at once.
  const stampCounts = new Map();
  for (const e of eligible) if (e.stamp) stampCounts.set(e.stamp, (stampCounts.get(e.stamp) || 0) + 1);

  for (const e of eligible) {
    const poisoned = e.stamp && stampCounts.get(e.stamp) > 1;
    if (poisoned) {
      console.warn(
        `[sq-source] placement: data-sq-id="${e.stamp}" appears ${stampCounts.get(e.stamp)} times in ` +
          `${filePath} — every copy falls back to its ordinal and its stored edits are left where they are. ` +
          `Reopen the project to re-stamp them.`,
      );
    }
    byNode.set(e.node, {
      // The STAMPED site when the user's source carries one, else the ordinal.
      // An unstamped invocation therefore behaves exactly as it did in
      // task-159 — the residual, stated rather than hidden.
      stamped: !poisoned && e.stamp ? stampedIdentity(sourcePath, e.stamp) : e.ordinal,
      ordinal: e.ordinal,
    });
  }
  return byNode;
}

/**
 * round 14 — THE identity string of a STAMPED invocation:
 *
 *   `<project-relative placing file>|#<stamp>`
 *
 * ── Why the file is in it (the defect this replaced) ──────────────────────
 * It used to be `#<stamp>` alone. The prelude hashes the parent chain with
 * this string, and a PAGE ROOT's parent chain is `''` — so the same stamp in
 * `a.astro` and in `b.astro` produced ONE id (measured: `#s0123456789abcdef`
 * → `s94d7730f04273a2f` from both). Copy/paste a stamped `<SiteNav/>` from one
 * page into another and the second silently inherited the first's stored
 * overrides: the exact transplant this feature exists to remove.
 *
 * It could not be caught by a check, either. {@link buildIdentityByNode} runs
 * per MODULE, so its duplicate poison only ever sees one file; a cross-file
 * duplicate was structurally invisible at build time. Uniqueness therefore has
 * to come from the identity's own shape, not from a warning.
 *
 * ── Why this keeps the property the stamp exists for ──────────────────────
 * The placing file is a property of the invocation's HOME, never of its
 * position inside it. Moving the tag to the bottom of the file, nesting it
 * deeper in plain markup, deleting or reordering a same-name sibling, adding
 * lines, re-indenting, renaming the local binding — none of them change it.
 * Only moving the invocation to a DIFFERENT file does, and that already
 * re-chained under the new parent (ledger boundary 4, row D2). Pinned by the
 * `MOVING the invocation within its own file` and M6/M6b tests.
 *
 * ── Why it cannot collide with the ordinal chain ──────────────────────────
 * They share field 1 of the triple only in shape. An ordinal is
 * `<file>|<specifier><member>#<n>` and always ends `#<digits>`; a stamped id is
 * `<file>|#s<16 hex>` and has exactly one `#`, immediately after the `|`. Even
 * a node subpath specifier (`import X from '#lib/X.astro'`, legal) cannot forge
 * one, because it would still carry the `#<n>` suffix.
 */
function stampedIdentity(sourcePath, stamp) {
  return `${sourcePath}|#${stamp}`;
}

/**
 * task-160 — a grammar-valid stamp on an invocation, or ''.
 *
 * ONLY `kind: 'quoted'` with an `s<16 hex>` value counts. Anything else —
 * `data-sq-id={expr}`, a bare `data-sq-id`, a hand-typed value — is a
 * deliberate per-invocation OPT-OUT: that placement stays on the ordinal chain,
 * which still works. (`kind` values confirmed against @astrojs/compiler 2.13.0:
 * `"abc"` → 'quoted', `{undefined}` → 'expression'.)
 */
function readStampId(node) {
  for (const attr of node.attributes || []) {
    if (!attr || attr.name !== 'data-sq-id') continue;
    if (attr.kind !== 'quoted') return '';
    const value = String(attr.value || '');
    return /^s[0-9a-f]{16}$/.test(value) ? value : '';
  }
  return '';
}

/**
 * The id of an invocation inside the component whose own id is `parent` (`''`: a
 * page). The same function as `$$sqH` in the tagger's prelude, which has to be
 * text: it runs inside the user's page.
 */
export function placementId(parent, site, prefix) {
  const text = `${parent}|${site}`;
  let a = 5381, b = 52711, i = text.length;
  while (i--) {
    const c = text.charCodeAt(i);
    a = ((a * 33) ^ c) >>> 0;
    b = ((b * 31) ^ c) >>> 0;
  }
  return prefix + a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
