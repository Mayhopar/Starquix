# Assets variant board

Status: design ready for owner review. Product implementation has not started.

## Goal

Opening a component in Assets shows its configurations together, arranged like a Figma component set. Each configuration is an independently editable variant master. A page instance references one configuration and follows that variant's saved design.

The owner confirmed independent editing, not a read-only contact sheet. This extends the completed component-settings feature. It supersedes that feature's exclusions for viewing variants together and editing variant styles by hand.

One Astro component remains one source file. Do not generate one component file per configuration. Do not introduce a separate source of truth for component properties.

## Current implementation and safety audit

Audit performed against `feat/component-variants`, including the completed settings implementation through `11cd96c`.

| Area | Existing behavior | Work needed |
| --- | --- | --- |
| Assets | `AssetsPanel.tsx` opens a component's master canvas. | Keep one asset row; replace the single preview with the board when finite variant axes exist. |
| Component canvas | `SqComponentView.astro` renders one component with defaults and required-prop stubs. | Render configuration-aware previews and isolate editor scenery from source elements. |
| Manifest | `parseManifest.ts` reads typed Props; `propDefaults` reads literal defaults. | Share the finite-axis description with the preview runtime and variant writer. |
| Class writes | `ast-updater.ts` and `sq-source-transforms.js` preserve supported expressions and refuse unsupported ones. | Extract their supported-format contract into one shared capability module. |
| Refusal and rollback | Existing class/compound edit tests cover refusal and preview recovery. | Make the same decision visible before editing and extend it to variant writes. |
| Pre-edit locks | Specific read-only cases exist; no general expression capability lock. | Per-control capability and reason before a gesture. |
| Agent writes | Element edits use durable source preparation. Whole-file writes lack a general editability check. | Check all named agent write paths against the resulting source. |
| CLI/hooks | Astro checking exists, but not the requested canvas-editability check or matching hooks. | Add a shared file checker and supported agent integrations. |
| Instructions | Agent guides currently describe supported forms manually. | Generate the editable-format section and examples from the capability catalog. |
| Tests | Class writer parity, ownership/refusal tests, and real component-settings E2E exist. | Connect every documented format to checker and real-write round trips. |

The destructive fallback described in the attachment is already refused in Starquix. In particular, the writer throws for a dynamic class expression without an editable literal, and for `class:list` without an editable leading literal. Some `class:list` forms are already safely supported. A blanket ban would be a regression.

The attachment's sequence still applies: consolidate and enforce the existing capability contract before adding a new writable variant format.

## User experience

### Opening Assets

- The Assets tree continues to contain one row named Button, not dozens of rows for its configurations.
- Opening that row shows the variant board in the existing canvas, with existing pan, zoom, and fit controls.
- The header shows the component name and configuration count. For the demo: `Button · 54 variants`.
- Components without finite axes retain their current single-component view. Layouts, blog cards, slots, and system components keep their existing specialized views.
- Merely opening, arranging, searching, or zooming the board never changes a project file.

### Arrangement

Use the first two finite props in declaration order as the initial column and row axes. For the demo, Type is columns and Size is rows. Remaining axes produce labeled sections in declaration order.

```text
Button · 54 variants                                      Fit

Icon: None · Wide: Off
                  Main           Secondary        Stroke
Small             [button]       [button]         [button]
Medium            [button]       [button]         [button]
Large             [button]       [button]         [button]

Icon: Left · Wide: Off
                  Main           Secondary        Stroke
Small             [button]       [button]         [button]
...

Icon: Right · Wide: On
...
```

The board starts with all sections expanded. A compact Arrange control can change row and column axes. Moving an axis changes presentation only; a configuration keeps its identity and edits.

Use neutral canvas scenery, existing app typography and selection colors, quiet section captions, and a subtle component-set boundary. Initial spacing: 48 px outer padding and between sections, 32 px between cells, 12 px between a preview and its caption. Captions use the existing small muted label treatment. Hover and selection use existing editor treatments rather than new card shadows or decorative controls.

Each preview has a predictable content box, initially 320 px wide for intrinsically sized components. Rows expand to fit their tallest preview. Full-width components use the current component-preview viewport width. Changing preview width is a view preference, not a width written to the component. Never force sizing classes onto the rendered root to make the board align.

One axis produces a labeled row. Zero axes retains the existing view. Long labels wrap without truncating the property values. Keyboard navigation follows the visible grid; focus remains visible. Labels and the set boundary are editor scenery, absent from export and ignored by canvas source selection.

### Selecting and editing

Click a tile's caption or outer frame to select that variant master. The design bar identifies the component and the full configuration, such as `Button / Type: Stroke / Size: M / Icon: Right / Wide: Off`.

Selecting a descendant uses normal canvas selection. The selected variant remains visible in the design bar. All supported style controls work on that variant's selected element only: typography, color, spacing, borders, effects, and layout classes.

The scope is explicit:

- **This variant** is the default. A change affects only that exact configuration and its page instances.
- **Shared source** is a deliberate navigation action opening the existing single master view. It uses existing source-editing capabilities. There is no implicit “all variants” mode based on where the user clicked.
- **Reset variant styling** removes the selected variant's authored overrides in one undoable operation. Resetting an individual field removes that field's override.

Preview content such as Label stays at the component's real default. A compact Preview content control can supply sample text or numbers without modifying the component. These values do not create more variants or become insertion defaults.

This version guarantees independent styling of existing elements. Independently changing a variant's DOM structure, adding/removing nodes for one tuple, editing per-variant text/media defaults, adding/renaming axes, and multi-variant editing are separate follow-ups. Those unsupported actions are disabled with a reason; the UI must not suggest they succeeded. Shared text/media editing remains available through Shared source where already supported.

### Placing a variant

Drag a tile to the page or use the existing placement action. The resulting tag passes the tile's configuration, omitting values equal to real component defaults. For example: `<Button type="stroke" size="l" icon="right" />`.

Insertion uses the existing durable component-insertion command and produces one undo step. The tile's sample text and board layout never enter the page. Clicking a tile alone does not insert it.

A page instance still uses the existing Type/Size/Icon settings. Editing a variant master updates instances that reference it. Existing local instance overrides retain precedence. Switching a page instance's variant retains the already implemented policy: the new variant wins over affected local class edits; unrelated edits stay; one undo restores both. Figma-style board editing does not silently change that earlier override policy.

## Configuration model

Finite axes are visible typed literal unions, including numeric literal unions, and boolean props. Hidden props, editor-created override props, slots, strings, unrestricted numbers, objects, and callback props are not axes.

The logical configurations are the Cartesian product of finite axes. Every combination is represented. For Type × Size × Icon × Wide, the count is 3 × 3 × 3 × 2 = 54. An unsupported or malformed declaration is reported rather than silently dropping an axis. Conditional combinations that render nothing or throw retain their labeled cell and an explanatory empty/error state.

Use typed values, not display labels, for identity. Canonical configuration identity is JSON encoding of `[propertyName, value]` entries sorted by property name; an absent value uses the one-item entry `[propertyName]`. Preserve number, string, and boolean types. Do not use array indexes, DOM order, source line numbers, or ambiguous delimiter concatenation as variant identity.

Omitted finite props resolve to their literal defaults. A required finite prop can use its first declared value for board presentation and must be passed explicitly on insertion. An optional finite prop without a known literal default has an additional “Unspecified” state represented by absence, not by guessing its first member or treating undefined as false. If such a state cannot render, show its error cell. Extend the shared manifest to retain optionality; do not infer it from stub values or introduce a second Props parser.

Adding, removing, or renaming an axis can invalidate saved configurations. Reconcile against source on refresh. Never silently remap an override to the “closest” tuple. Report unmatched overrides and retain their bytes until an explicit cleanup action. Reordering axes or values does not invalidate identity.

For large sets, enumerate tuples lazily and render sections in batches of at most 64 live previews. Virtualize rows and sections as well as their previews; use layout spacers instead of allocating every offscreen label or cell. Preserve the complete logical grid, headings, counts, and navigation; offscreen cells hydrate when brought into view. Do not silently truncate the set or build its entire Cartesian product in memory. All 54 demo variants must render together without pagination. A failed cell must not prevent neighboring variants from rendering. Preview batches accept only validated component paths and typed tuples from the manifest, never executable expressions supplied by the browser.

## Source format and independent styling

### Chosen approach

Keep the existing component expressions as the baseline. Add a private, versioned variant-style table inside the same Astro file only on the first variant-specific edit. Each entry contains literal class strings for stable authored element identifiers, keyed by the complete typed configuration.

This is a full class-list override for that field, not a class delta. An edited field becomes independent of later baseline class changes until reset. Untouched fields continue to derive from the original expressions. This matches independently styled variant masters and avoids pretending the existing editor stores property-level class differences.

The generated resolver is ordinary self-contained JavaScript in the component. Exported sites require no Starquix package or network service. Tailwind can see every authored class string in the source.

Each edited element receives a stable source comment marker, for example `<!-- @sq-variant-node v_root -->`. Inside a JavaScript template expression, the AST writer uses an attached JavaScript comment instead of inserting invalid HTML-comment syntax. The marker identifies an AST element, not a DOM position. The table references that ID. It is generated once and survives sibling insertion and source formatting. Duplicate or missing markers refuse writes rather than retargeting another element. Keep markers, their exact attachment rules, and the table version documented in the shared capability catalog and exercise both comment forms in compiler round trips.

Illustrative precedence for an existing hand-editable button:

```astro
<!-- @sq-variant-node v_root -->
<button class:list={Astro.props.buttonClass ?? (
  sqVariantStyle.v_root?.classes ?? ['inline-flex', types[type], sizes[size]]
)}>
```

`sqVariantStyle` is resolved from the private table using the normalized finite prop values. The writer emits the documented declaration and resolver atomically with the first table entry. Existing source expressions, comments, prop defaults, and conditional icon markup remain intact.

Precedence is: explicit page instance override, exact variant field override, original component expression. The board does not pass instance override props.

### Eligibility

A variant override may replace the whole rendered class list only when the shared capability analyzer proves that the original list depends on supported finite axes and constants. Runtime state, unknown function calls, external data, or other unresolved dependencies must not be baked into a fixed class string.

For example, `types[type]` and `sizes[size]` are eligible when those declarations match the supported grammar. A list that also depends on an unrestricted `loading` computation is not eligible for whole-list replacement. Preserve it and disable the conflicting controls with the reason. Do not wrap arbitrary code in a fallback and call the result editable.

Newly recognized syntax enters the catalog only after parser, write, and real-render round-trip tests pass. No general JavaScript evaluator or execution of user expressions is permitted in the checker.

### Alternatives considered

| Approach | Decision |
| --- | --- |
| Edit `types[type]` or `sizes[size]` directly | Changes several configurations; unsuitable as the default independent-variant edit. Shared source still permits intentional changes. |
| Generate a separate Astro file per combination | Duplicates structure and breaks the existing one-component model. |
| Keep variant styles only in editor storage or a separate manifest | Export and source edits could diverge. |
| Same-file table with exact-tuple field overrides | Chosen: scoped writes, explicit precedence, ordinary Astro export, reversible adoption. |

## Identity, rendering, and durable writes

The current repeated-render `#N` suffix is not variant identity. A dedicated board context carries component file, canonical configuration, authored node identity, and source version separately from ordinary page-placement identity.

The preview renderer supplies that context as editor-only metadata. The scanner, selection, layer tree, highlight messages, pending paints, and restore messages all preserve it. Shared source locations may point to the same AST element, but one tile's temporary paint must never broadcast to its siblings. Board wrappers and captions are not source elements.

Before a write, resolve the authored node against the current source, confirm the tuple still exists, and re-check editability. Capture both component source and selection identity. A stale selection, missing node, changed file, or malformed table refuses the entire gesture and restores any optimistic preview.

Each gesture uses the existing structural-write lock and `acceptFileChanges`. The first edit may add declarations, a marker, and a wrapper expression, but these are one accepted file batch and one undo step. Subsequent edits change only the selected tuple/node field. Do not write project files around durable acceptance.

Undo and redo restore source, variant selection, and rendered styling. Capture current source-owner metadata before removing or replacing overrides: the completed settings feature already demonstrated that restoring classes with an old source version can repaint the wrong value.

Reload only the affected component surface and invalidate affected preview cells. Reconcile active page instances through the existing source refresh path. Preserve the selected tuple and node after reflow; if either disappears, clear selection and explain the change rather than selecting another tile.

## One editability contract

The shared module is pure and usable from the browser, runtime writer, agent tooling, and CLI. Its tag-level analyzer returns a capability per editable field: supported writer kind and owned span, or a stable reason code plus user-facing explanation. Context supplies source declarations and an optional variant target. A compatibility function can expose the attachment's `null | reason` interface for a specific field.

The contract must distinguish whole literal ownership, partial literal ownership, recognized instance fallbacks, and recognized variant overrides. The editor must never substitute “tag has an expression” for this ownership decision.

The inventory covers classes, plain/inline text, image source and alt, link destinations, variable-backed controls, and component props. Structural operations and code-driven loops also declare their eligibility through operation capabilities; a writable class field does not imply a writable structure. Unsupported fields lock individually where possible. A component that cannot be safely edited can still be previewed.

Before introducing the new variant writer:

1. Extract existing class/prop format rules without reducing current support. Keep both writer implementations on the same module and retain byte-parity tests during migration.
2. Wire refusal, rollback, and proactive control locks to the same result. Display `Not saved.` and the concrete reason after a failed gesture.
3. Validate `write_file`, `edit_file`, `add_page_content`, `create_component`, and `update_element_by_key`. Check the proposed resulting source, return every offending file/line/reason, and accept no partial write.
4. Add `starquix check <files>` using the same Astro tag scanner and capabilities. Exit nonzero on unsupported editable markup. Validate writable authored HTML, not stylesheet text, code examples, editor metadata, or unowned child internals.
5. Add PostToolUse integration for agents that support it. A post-write hook reports an already-written unsupported file; it does not prevent or roll back that external write. Agents must fix it in the same turn. Agents without hooks receive the same command in their generated instructions.
6. Generate the editable-format guide and its examples from the catalog. Keep prose about overall design separate. Every generated example is an executable fixture.
7. Gate the recognized variant-table format on a real edit/read/render round trip before exposing it in instructions or enabling its controls.

Existing projects are never automatically rewritten merely because they contain unsupported code. Their affected controls show a lock and a readable reason. The direct Source editor remains an explicit code-authoring surface; ordinary visual tools do not pretend arbitrary code is editable. Agent file tools use strict validation of the resulting authored markup, including pre-existing unsupported regions, and report rather than silently converting them.

## Implementation boundaries

| Boundary | Responsibility |
| --- | --- |
| Shared capability/catalog module | Supported grammar, ownership, refusal reasons, fixture examples, generated guide material. |
| Shared finite-variant module | Axes, defaults/absence, lazy tuple enumeration, canonical keys, source table schema. |
| Assets and component view | Board chrome, axis arrangement, preview sizing, lazy rendering, placement payload. |
| Preview bridge and selection | Variant-scoped identity and paint isolation; scenery exclusion. |
| Durable variant command | Read current source, prepare AST changes, accept once, capture undo, materialize, refresh. |
| Agent adapters and CLI | Call the shared analyzer; no duplicate format rules. |

Likely integration points include `AssetsPanel`, `SqComponentView.astro`, `core/manifest`, bridge scanning/selection/update handlers, `localComponentInsert`, `propOverrides`, durable edit commands, and both agent-guide sources. Do not turn the existing component-view file into the home of parser, layout, and mutation logic together.

## Acceptance tests

1. Demo Button opens from Assets with all 54 combinations, correct labels, and its real default values. A component with one finite axis and a component with no finite axes render correctly.
2. Reordering axes preserves every configuration key, selection, and saved edit. Large sets enumerate lazily without silently omitting combinations.
3. Selecting the icon inside one tile targets that tile. A style change paints and saves only that tuple/node. Other tiles sharing the same source location stay unchanged.
4. A customized variant affects matching page instances. A different variant, another component, and an unrelated node remain unchanged. Local instance overrides retain precedence.
5. First-edit conversion preserves original expressions and runtime behavior. Unsupported state-dependent expressions lock before editing and remain byte-identical after refused visual and agent writes.
6. Reset removes the override and restores baseline behavior. One undo and redo restore source and immediate rendering in both the board and a page instance, without requiring reopen.
7. Dragging a tile places the correct prop values, omits actual defaults, preserves typed values, and inserts no preview text or board metadata.
8. External source edits, missing markers, duplicate markers, removed axes, conditional missing nodes, and stale scans cannot redirect a write to another configuration or element.
9. Each documented class/text/image/link/prop format passes its checker and a real editor write/read/render round trip. Unsupported examples fail consistently in the UI, agent tools, and CLI.
10. Export/import/reopen preserve variant styles and configuration selection behavior without a Starquix runtime dependency. Clean Astro build remains valid; all authored Tailwind classes remain discoverable.
11. Keyboard selection, focus visibility, labels, viewport sizing, empty/error cells, and untagged board scenery are verified. Match existing design-bar tokens and control components.

## Delivery order and review gate

Implement in dependency order: shared capability foundation, including existing-format locks, agent/CLI enforcement, generated guidance, and round trips; finite configuration model; read-only board and identity isolation; new variant-format capability and round-trip tests; durable variant-style authoring; placement and page-instance propagation; final integration gates. Extend the already unified agent/CLI contract when the variant format passes its round trips. The board may render during development before writing is enabled, but independent editing is required for release.

No arbitrary-code flattening, no duplicate component files, and no silently truncated variant set are acceptable shortcuts. The implementation plan must include the supported grammar, source contract fixtures, migration/parity checks, and real Electron board-edit/undo/export verification.

This document defines the next feature. Product code has not been changed for the board. The next step, after owner review, is an implementation plan with bounded tasks and validation gates.
