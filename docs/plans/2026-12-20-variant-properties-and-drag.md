# Variant properties and drag rules: plan

Task numbers: the old codes V1 to V9 are now 3.1 to 3.9, and D1 to D6 are now 1.1 to 1.6.

Written 2026-12-20 for branch `feat/component-variants`, on top of commit `168fc66`.
Planning and checking: Fable. Execution: MiniMax agents, one task each.

## Goal

1. Drag moves only an element that has a real position. It follows the pointer, the Position values change while it moves, and nothing jumps on drop. It works the same on a site page and on a component page, in the packaged app.
2. A component set shows its variant properties in the right panel as Figma does. They can be added, renamed and removed there.

## Rules for the executing agent

- The Astro file is the truth. No new stored format.
- One editor. A component page and a site page run the same code. A second copy of an editor part is a defect.
- Reuse the named code. Read it before writing.
- Tailwind classes only. One gesture is one undo step.
- No locked or "cannot edit" controls.
- Open details follow Figma. Anything else that needs new logic: stop and ask the owner one yes or no question.
- Write the failing test first. Run `/simplify` before each test round.
- No commit, no push. The owner decides on commits.
- Run e2e with hidden windows: `SQ_PROBE_INVISIBLE=1`.

Each code claim below is marked **read** (Fable read the lines on 2026-12-20) or **draft** (taken from an agent's draft, not re-read). Check every draft claim before relying on it.

## What the code does today

Drag:

- **read** `app/src/components/Canvas/ViewportFrame.tsx`, memo `pageLayer` (about line 1847). An element is movable through it only when its tag is in the open page's file, or it is a component root with a usage tag in that file.
- **read** Same memo, component page branch: `if (!placed && parent?.layout) return null;`. A block element with no position is movable when its parent is not flex or grid. This is the "block element drags freely" bug. Commit `97eae32` added it.
- **read** Same memo, site page branch: needs the class `absolute`, and a positioned parent or an offset of its own.
- **read** `isSelectedMovable = !!pageLayer || (key starts with 'drawn-' and position is absolute or fixed)`. So an absolute element whose tag lives in a component file or a layout file is never movable. On a real site most elements live in such files. This is the most likely cause of "drag does not work at all on the design canvas". The e2e test H2 passes because its element sits in `index.astro`.
- **read** `handleMove` clears the preview (`settle`) when `moveLayerOnComponentPage` returns. That function returns at acceptance and does not wait for the file (`void finishAcceptedFiles(accepted)`, `app/src/services/durableEdits/componentPageLayout.ts`). The canvas still shows the old classes, so the element goes back, then jumps when the file lands. This is the jump on drop.
- **read** The preview is an inline `transform` set by the bridge message `SET_ELEMENT_STYLE` (`app/src/bridge/parts/geometry.ts`, `handleSetElementStyle`). It never touches classes, so the Position values in the right panel do not change during a drag.
- **read** `handleResize` (added in `168fc66`) writes through the class store `setClasses`. That writer works for an element in any file and updates the canvas at once.

Variants:

- **read** `app/src/services/durableEdits/componentSet.ts`. A set is one component file. It has one typed prop `variant?: 'Default' | 'Variant2'` and one branch per variant: `{variant === 'Default' && <button …/>}`. Each variant is placed on the component page by a usage tag `<Button variant="Default" class="absolute left-[..] top-[..]" />` inside `<div data-sq-set="Button">`.
- **read** Callers of the set code: `LayersPanel/useVariantNames.ts` (names in the layer tree) and `DesignBar.tsx` ("Add variant", `variantUsage`, `inSet`).
- **read** `docs/plans/2026-12-18-component-variants-design.md`, approved by the owner on 2026-12-18: variants are stored as typed props, one per option (`type`, `size`, `icon`), and the right panel shows one control per typed prop on a placed copy. `core/manifest/parseManifest.ts` and `DesignBar/blocks/InstanceSettingsBlock.tsx` already do that.

## Decisions for the owner

Decided by the owner on 2026-12-20:
- Decision 1: one typed prop per property (one prop for type, one for size, and so on). As recommended.
- Decision 5: as Figma. "−" keeps every variant and the panel marks the ones that collide.
- Decision 6: as Figma. A placed copy switches to the nearest variant that has the picked value.

Decisions 2, 3, 4 and 7 stand as recommended until the owner says otherwise.

1. **How properties are stored.** Recommended: one typed prop per property.
   `style?: 'Primary' | 'Plain'; size?: 'Medium' | 'Large';` and a branch `{style === 'Primary' && size === 'Large' && <button …/>}`.
   - It is the form approved on 2026-12-18.
   - A placed copy then gets one dropdown per property with no new code, through `InstanceSettingsBlock`. That is what Figma shows on an instance.
   - Today's sets are already this form with one property named `variant`. No migration.
   - Exported code reads `<Button style="Primary" size="Large" />`.
   - The other option, one prop holding `"Style=Primary, Size=Large"`, is less work now. A placed copy would show one dropdown with every combination, and a later switch rewrites every instance.
2. **Property names.** Recommended: the name is the prop name in the file, shown as written. Letters and digits only. A space or symbol is not accepted and a note under the field says so. `class` is not accepted.
3. **Is a `relative` element draggable?** Recommended: no. Only `absolute` and `fixed`. The Position inputs still edit it.
4. **A drag attempt on a flow element.** Recommended: no free move. The flow reorder that exists today stays as it is.
5. **"−" on a property that has several values.** After removal some variants hold the same values. Recommended, as Figma: remove the property, keep every variant, and show a note on the variants that now collide. Until one is changed, a placed copy renders both. The other option: keep the first variant of each collision and delete the rest, one undo restores them.
6. **A placed copy picks a combination that has no variant.** Recommended, as Figma: switch to the nearest variant that has the picked value.
7. **"Nested instances" list.** Recommended: not in this plan.

## Part 1. Drag

### 1.1. Reproduce in the packaged app. No source change.

Goal: name the cause with evidence.

- New spec `desktop/e2e/__plan-d1-packaged-drag.spec.mjs`. Run it with `SQ_E2E_APP=<executable inside desktop/dist/mac-arm64/Starquix.app>` and again in the dev app.
- Case 1: an absolute element inside a relative parent, both in `src/pages/index.astro`.
- Case 2: the same pair inside a component file that the page uses.
- Select with a box computed from the element's own rect, the iframe box and the canvas zoom. The `select` helper misses in the packaged app (**draft**: `boundingBox()` ignores the zoom there).
- For each case record: the right panel heading, whether the move overlay exists, whether the element moves during the drag, the file after the drag.
- Expected from the code reading: case 1 moves, case 2 does not, in both apps. If case 1 fails in the packaged app only, stop and report. The cause is then something else.

### 1.2. One rule for what moves

Goal: the same rule on both page kinds.

- File: `ViewportFrame.tsx`, `pageLayer` and `isSelectedMovable`.
- Rule: an element moves by free drag when its own classes hold `absolute` or `fixed`, and it has a positioned parent or an offset of its own. The file its tag lives in does not matter.
- Remove the component page branch (`!placed && parent?.layout`). Remove the `drawn-` special case if the rule covers it.
- Do not touch `Canvas.tsx`: a drawn layer on a component page already gets `absolute left top` (**draft**: `Canvas.tsx:663-670`). Test D must stay green.
- Tests first: change e2e test F so a plain `<p>` on the artboard does not move by drag and gains no `absolute`. After Absolute is set in the Position block it moves. Add the 1.1 case 2 as a regression test.
- Risk: a pasted layer on a component page no longer moves until Absolute is set. That is the owner's rule.

### 1.3. One way to write a move

Goal: a drag writes the same way the Position inputs write.

- File: `ViewportFrame.tsx`, `handleMove`.
- A component root placed by a usage tag on the open page keeps `moveLayerOnComponentPage` (the offset lives on the usage tag).
- Every other element writes through the class store `setClasses` with the shifted `left-[..] top-[..]`, as `handleResize` does. Reuse `shiftOffsetClasses`, `readOffset`, `withOffset`.
- Check first, by reading, that the Position block's change reaches the same `setClasses`. If it does not, use the writer the Position block uses.
- Tests first: 1.1 case 2 writes the new offset into the component file. One ⌘Z restores it.

### 1.4. No jump on drop

Goal: the element stays where it was dropped.

- File: `ViewportFrame.tsx`, `handleMove` and `settle`.
- The preview is cleared when the next scan shows the written offset in that element's classes. Fallback: 10 seconds. On a failed write: at once, with the existing toast.
- With 1.3 the class store path updates the canvas at once, so this matters mostly for the usage tag path.
- Tests first: in tests D and H2 read the element's rect 300 ms and 2 s after `mouse.up()`. Both equal the dropped place within 1 px.

### 1.5. Position values change during the drag

Goal: Left and Top in the right panel show the dragged place while the pointer moves.

- Files: `ViewportFrame.tsx` (`handleMoveLive`), `DesignBar/blocks/PositionBlock.tsx`.
- Publish the live offset of the dragged key through a store that already exists (read `app/src/context` first). Only the Position block reads it, so the whole right panel does not render once per frame.
- The live value is for display. No class write reads it.
- Tests first: vitest on the Position block: classes `absolute left-[10px] top-[20px]` with a live offset 40, 30 show 50 and 50. With no live offset they show 10 and 20.

### 1.6. Gate for Part 1

- `npx tsc --noEmit` in `app/`: exit 0.
- `npx vitest run` in `app/`: 11724 passed before this plan, plus the new tests.
- e2e `component-pages.spec.mjs` and `component-artboard.spec.mjs`: 20 passed and 1 known failure (`component-artboard.spec.mjs:7`) before this plan, plus the new tests.
- The 1.1 spec in the packaged app, after a new build.
- Owner check in the packaged app: drag an absolute element that lives in a component of the real site.

## Part 2. Variant properties

Decision 1 is settled: one typed prop per property.

### 3.1. Read a set with several properties. Pure functions, no UI.

- File: `app/src/services/durableEdits/componentSet.ts`, tests in `__tests__/componentSet.test.ts`.
- Read from a component source: the properties (name, values, default) and the variants (their value per property, their root location). A property is a typed union prop that the branches test.
- Branch form: `{a === 'x' && b === 'y' && <root …/>}`. Today's one prop form is the same with one test.
- `variantNames`, `variantRootNames`, `variantOfUsage` keep their results for a one property set. For more properties a variant's name is its values joined by ", ".
- Tests first: today's `Default`, `Variant2` source reads as one property `variant`. A two property source reads as two properties in file order.

### 3.2. Rename a property, rename a value

- Planner functions in `componentSet.ts`, one gesture each, shaped like `addVariantOnComponentPage` (read, plan, one `acceptFileChanges`).
- A property rename rewrites: the prop in `Props`, the default in the `Astro.props` line, every branch test, and the attribute on every usage tag in every file that imports the component.
- A value rename rewrites: the union member, the default if it was that value, every branch test for that value, and every usage tag that holds it.
- Find the importing files with the helper that exists (**draft**: `componentImporters`, `componentPage.ts:268`).
- A usage tag that sets the prop in code (`size={x}`) is left as it is.
- Tests first: a component, a component page with two usage tags and a site page with one instance. After a rename all three files agree. One undo restores all bytes.

### 3.3. Add a property, remove a property

- "+" adds a typed prop with one value, its default, and its test in every branch. Usage tags need no change because the default applies.
- "−" removes the prop, its default, its test in every branch and its attribute on every usage tag. Collisions follow decision 5.
- Tests first: add `theme` with `Light` to a two variant set, then remove it. The file returns to its bytes.

### 3.4. Change a value on one variant. "Add variant" on a set with several properties.

- With a variant selected, a new value for a property changes that variant: its branch test and its usage tag on the component page. A typed new value also joins the union.
- This renames nothing else. It does not copy the variant. In Figma the same edit changes the selected variant.
- "Add variant" copies the selected variant and gives the copy a new value in the first property (`Variant2`, `Variant3`, as today).
- Tests first: one variant moves from `size: Medium` to `Large`. Only its branch and its usage tag change.

### 3.5. "Properties" block on the selected section

- New block in `DesignBar/blocks/`, shown when the selected element is the set's section (`data-sq-set`, `setName` in the scan). It sits above the style controls, where `InstanceSettingsBlock` sits.
- One row per property: icon, name, a dot, the values joined by commas and cut with an ellipsis. "+" in the block header. On hover: "Edit property" and "−".
- Reuse (**draft**, check each): `OptionalSection` in `DesignBar/sections.tsx`, `Row`, `IconButton`, `Popover`, `Field`, `Menu` in `app/src/components/ui/`. Read the set's source the way `useVariantNames` does.
- Tests first: render test with a two property source shows two rows and a "+".

### 3.6. "Edit variant property" popover

- Name field and a Values list. Each value is renamed in place. Enter or blur commits. One commit is one undo step.
- A name that decision 2 does not accept writes nothing and shows the note.
- Tests first: a rename in the popover calls the 3.2 gesture with the old and the new name.

### 3.7. "Current variant" block on a selected variant

- One row per property: the name on the left, editable in place by a click, and a dropdown with this variant's value. The dropdown lists the property's values and takes a new typed one.
- A pick calls 3.4. A name edit calls 3.2.
- Tests first: a variant with `style: Primary`, `size: Medium` shows two rows. Picking `Plain` calls 3.4 with `style`, `Plain`.

### 3.8. A placed copy and a missing combination

- File: `DesignBar/blocks/InstanceSettingsBlock.tsx`.
- When a pick gives a combination with no variant, write the nearest variant that has the picked value (decision 6).
- Tests first: variants `Primary/Medium` and `Plain/Large`. A copy at `Primary/Medium` picks `Large`. The tag becomes `Plain/Large`.

### 3.9. Gate for Part 2

- The same three checks as 1.6, counted against the numbers after Part 1.
- e2e on a component page: make a set, add a property, rename it, rename a value, change a variant's value, remove the property, then undo each step. The files return to their bytes.
- Owner check in the packaged app.

## Order and size

1.1, 1.2, 1.3, 1.4, 1.5, 1.6, then 3.1 to 3.9. 15 tasks. Agents run one after the other because they edit the same tree.

## Relation to `docs/plans/2026-12-19-component-pages-sections.md`

- Its task 4 (free drag unless the parent is flex or grid) is replaced by 1.2.
- Its tasks 5 to 14 were not re-read for this plan. Before 3.1, check which of them touch `componentSet.ts` ("Add variant never refuses", variant rename and delete in the layer tree) and run those first or fold them into 3.4.

## Not in this plan

- The "Nested instances" list.
- Editing variant styles side by side, reordering variants.
- Boolean, text and instance swap properties. Only variant properties.
- Fill color undo as one step.
