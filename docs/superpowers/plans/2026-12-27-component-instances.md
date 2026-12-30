# Component Instances Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deleting a component never breaks a page, any instance can be detached, and one change on an instance can be taken back alone.

**Architecture:** Pure planners read Astro source and return file changes; gestures run them inside the one acceptance slot (`acceptFileChanges`), so each gesture is one undo step. Delete writes a mark into the component's file instead of removing it while something uses it. Detach fills the instance's values into the component's own markup, and falls back to a private copy of the file for anything it does not understand. Reset reuses the stored per-layer changes.

**Tech Stack:** TypeScript, React, Astro source, Yjs, Dexie, Vitest, Testing Library, Electron with Playwright. No new dependencies.

**Spec:** [Component instances: delete, detach, reset](../specs/2026-12-26-component-instances-design.md). Read it with this plan. **Owner** lines in it are not open for change.

## Global Constraints

- The Astro file is the truth. No new stored format outside the files.
- One gesture is one accepted batch and one undo step. Plan inside the acceptance slot, reading with `readProjectedSourceState`.
- Nothing refuses, asks or warns. No text on screen mentions code, files, source or imports.
- Menu words, exactly: `Go to main component`, `Push changes to main component`, `Reset all changes`, `Detach instance`, `Restore component`, `Reset text`, `Reset style`, `Reset image`. Layouts keep today's words.
- Detach shortcut: ⌥⌘B on a Mac, Ctrl+Alt+B elsewhere.
- On a component page, editing any copy edits the component. Unchanged.
- UI only from `app/src/components/ui/`, following `.claude/skills/design-system/SKILL.md`. Tailwind only.
- After changing `app/src/bridge/parts/` or `preview-template/`: `npm run build:snapshot`, and commit the snapshot.
- Local commits per task on `feat/component-instances`. No push. The owner's pre-push guard allows one commit per branch, so squash before a push he asks for.

## Review Focus

Input the spec implies and is easy to forget. Each line has a test in the task named.

1. A component imported under another name (`import Btn from '../components/Button.astro'`): it counts as used and detaches like any other. Tasks 2, 9.
2. Text with `&`, `<`, `{` or quotes passed to an instance: shown the same after a detach. Task 7.
3. Files with Windows line endings: delete, restore and detach keep them. Tasks 1, 2, 9.
4. A component used only inside a blog post (`.mdx`): deleting it keeps the file. Task 2.
5. Two copies of a component on one line: the selected one is detached, not the first. Task 9.

## Commands

From the repository root:

```sh
unit()  { (cd app && npx vitest run "$@"); }          # app-relative test paths
types() { (cd app && npx tsc --noEmit); }
gate()  { (cd app && npm run test:run); }             # all unit tests and the three lints
```

App tests need an editor on 3064 and a dummy server on 3061:

```sh
(cd app && npx vite --host 127.0.0.1 --port 3064 --strictPort &) ; python3 -m http.server 3061 --bind 127.0.0.1 --directory /tmp &
e2e() { (cd desktop && env -u ELECTRON_RUN_AS_NODE SQ_PROBE_INVISIBLE=1 SQ_REUSE_EDITOR=1 SQ_EDITOR_URL=http://127.0.0.1:3064/ PLAYWRIGHT_HTML_OPEN=never npx playwright test "$@" --workers=1 --reporter=line); }
```

Already failing on clean `main`: `boundary`, `assets-library`, `wrap-container` (they stop at project import) and `drag-smooth` "held drag … component, pointer still".

## File map

| File | Responsibility |
|---|---|
| `app/src/services/durableEdits/deletedMark.ts` (new) | Read, write and remove the `@sq-deleted` line. Pure |
| `app/src/services/durableEdits/deleteComponents.ts` (new) | Plan and run delete, restore and clean-up |
| `app/src/services/durableEdits/inlineInstance.ts` (new) | One component plus one tag → plain markup, or null. Pure |
| `app/src/services/durableEdits/detachInstance.ts` (new) | Page plus tag → plain layers or a private copy, and the gesture |
| `app/src/hooks/useDetachInstances.ts` (new) | The one function all detach triggers call |
| `app/src/components/DesignBar/instanceActions.ts` (new) | Which menu items a selected layer gets |
| `preview-template/src/plugins/sq-project-fs.js` | The component scan reports `deleted` |

`componentPage.ts` keeps Create. Its `planDetachComponent` and `detachComponentOnComponentPage` go away in Task 11, when the main uses the new planner.

---

# Part 1. Delete

### Task 1: The mark, and lists that respect it

**Files:**
- Create: `app/src/services/durableEdits/deletedMark.ts`
- Modify: `preview-template/src/plugins/sq-project-fs.js` (`parseComponent`, `scanComponentPages`), `app/src/hooks/discoveryDecode.ts`, `app/src/hooks/useComponentLibrary.ts`, `app/src/services/durableEdits/componentPage.ts` (export `insertInFrontmatter`)
- Test: `app/src/services/durableEdits/__tests__/deletedMark.test.ts`, `app/src/vite-plugin/server/__tests__/scanComponents.deleted.test.ts` (set up like `scanComponents.hidden.test.ts`), `app/src/hooks/__tests__/useComponentLibrary.deleted.test.tsx`

**Interfaces:**
- Produces:
```ts
export interface DeletedMain { page: string; markup: string }
/** undefined: not marked. null: marked, there was no main. */
export function readDeletedMark(source: string): DeletedMain | null | undefined
export function withDeletedMark(source: string, main: DeletedMain | null): string
export function withoutDeletedMark(source: string): string
```
- Produces: `ScannedComponent.deleted?: boolean`; `ComponentLibrary.userProject` without deleted ones; `ComponentLibrary.deleted: ScannedComponent[]`; `isDeletedComponent(projectId: string, path: string): boolean` beside `projectComponentNames`.

- [ ] **Step 1: Write the failing mark tests**

```ts
const main = { page: 'src/component-pages/Lab.astro', markup: '<Button class="absolute left-[80px]" label={"a\nb"} />' };
it('round trip keeps every other byte', () => {
  for (const source of ['---\nconst a = 1;\n---\n<b />\n', '<b />\n', '---\r\nconst a = 1;\r\n---\r\n<b />\r\n']) {
    for (const m of [main, null]) {
      const marked = withDeletedMark(source, m);
      expect(readDeletedMark(marked)).toEqual(m);
      expect(withoutDeletedMark(marked)).toBe(source);
    }
  }
});
it('is one line, also for markup with line breaks and U+2028', () => {
  const marked = withDeletedMark('---\n---\n<b />\n', { ...main, markup: 'a\nb\u2028c' });
  expect(marked.split(/\r\n|[\n\u2028\u2029]/).filter(l => l.includes('@sq-deleted'))).toHaveLength(1);
  expect(marked.split('\n')).toHaveLength(5);
});
it('an unmarked file, a mark in the template and broken JSON', () => {
  expect(readDeletedMark('---\n---\n<b>// @sq-deleted</b>\n')).toBeUndefined();
  expect(readDeletedMark('---\n// @sq-deleted {oops\n---\n<b />\n')).toBeNull();
});
```

- [ ] **Step 2: Run them.** `unit src/services/durableEdits/__tests__/deletedMark.test.ts` → FAIL, module not found
- [ ] **Step 3: Implement `deletedMark.ts`.** First line of the frontmatter: `// @sq-deleted` plus, with a main, a space and `JSON.stringify(main)` with U+2028 and U+2029 escaped. A file without frontmatter gets one, and `withoutDeletedMark` removes a frontmatter that then holds nothing. Reuse `insertInFrontmatter`.
- [ ] **Step 4: Run them.** PASS
- [ ] **Step 5: Write the failing list tests.** Scan: a marked `Card.astro` has `deleted: true`, others have no `deleted` key; a component page does not list a marked file in `components`. Library: given a scan of `Card` (deleted) and `Hero`, `userProject` is `[Hero]`, `deleted` is `[Card]`, `isDeletedComponent(id, 'src/components/Card.astro')` is true
- [ ] **Step 6: Implement.** The scan keeps returning marked files, so inserts still see the name (Task 6). Only the hook filters. Every list in the app and the agent's component list read `userProject`; check `Canvas.tsx`, `ComponentPickerModal.tsx`, `Editor.tsx`, `LeftSidebar.tsx`, `commandTools.ts`, and leave `localComponentInsert.ts` on the raw scan
- [ ] **Step 7: Run both, then `npm run build:snapshot`.** PASS
- [ ] **Step 8: Commit** `Components: a mark for deleted components, and lists that skip them`

### Task 2: Plan a delete

**Files:**
- Create: `app/src/services/durableEdits/deleteComponents.ts`
- Test: `app/src/services/durableEdits/__tests__/deleteComponents.test.ts`

**Interfaces:**
- Consumes: Task 1; `importTargets`, `importedNames` (`templateScope.ts`); `mainUsagesOf` (`componentPage.ts`); `createSourceIdentityMap`.
- Produces:
```ts
export interface DeletePlanIO {
  read(file: string): Promise<string | null>;
  /** Files that import `component` directly, waiting edits included. */
  importers(component: string): Promise<string[]>;
}
export interface DeleteRequest {
  components: string[];                    // src/components/…
  pages?: string[];                        // component pages that go too
  taken?: ReadonlyMap<string, DeletedMain>; // mains the caller already cut out of their page
}
/** Main tags and set frames in a page, or only those inside `span`. `component` is the file they import. */
export function mainsIn(page: string, source: string, span?: Span): Array<{ component: string; main: DeletedMain; span: Span }>
export async function planDeleteComponents(io: DeletePlanIO, request: DeleteRequest): Promise<DurableFileChange[]>
```

- [ ] **Step 1: Write the failing tests**, over an in-memory `io` whose `importers` scans the given files for the path. One test each, asserting the full resulting files:

| Test | Given | Expect |
|---|---|---|
| unused goes | `Card` imported by nobody | `Card.astro` → `null` |
| used stays, marked | `Card` on `index.astro` | `Card.astro` marked with `null`; `index.astro` not in the result |
| the board loses its main only | `Lab` holds ❖ `Card` and one ◇ `Card` | Lab without the main's tag and its `// @sq-main Card` line, import kept; mark holds that tag and `Lab` |
| last use on the board | `Lab` holds only ❖ `Card` | file → `null`; Lab without tag, `@sq-main` line and import |
| a set | `Lab` holds `<div data-sq-set="Button">` with three tags, a site page uses `Button` | mark holds the whole frame's text |
| judged together | `A` is used only inside `B`; delete both | both → `null` |
| another name | `import Btn from '../components/Card.astro'` | counts as used |
| a post | only `src/content/blog/a.mdx` imports it | counts as used |
| a page goes | `pages: [Lab]`, ❖ `Card` used on the site, ❖ `Tag` unused | Lab → `null`, `Card` marked, `Tag` → `null` |
| already taken | `taken` has `Card` | Lab is not in the result, mark holds `taken`'s markup |
| Windows line endings | the "board loses its main only" files with `\r\n` | same result, every line still ends in `\r\n` |

- [ ] **Step 2: Run them.** FAIL, module not found
- [ ] **Step 3: Implement.** "Used" = importers, minus deleted components, minus deleted pages, minus component pages on which no tag of it is left. A changed page and a marked component carry an identity map, so their other layers stay the same layers (pattern: `rewrite()` in `componentPage.ts`).
- [ ] **Step 4: Run them.** PASS
- [ ] **Step 5: Commit** `Components: plan a delete that keeps pages working`

### Task 3: Delete in Assets

**Files:**
- Modify: `deleteComponents.ts`, `app/src/components/AssetsPanel/AssetsPanel.tsx` (`handleDeleteSelection`)
- Test: `app/src/services/durableEdits/__tests__/deleteComponentsGesture.test.ts` (real files, set up like `componentPageGesture.test.ts`), `app/src/components/AssetsPanel/__tests__/AssetsPanel.deleteComponents.test.tsx`

**Interfaces:**
- Consumes: `planDeleteComponents`; `projectedComponentImporters` (`componentProperties.ts`).
- Produces:
```ts
export function deletePlanIO(projectId: string, projectPath: string): DeletePlanIO
export async function deleteComponents(args: { projectId: string; projectPath: string; components: string[]; pages?: string[]; snapshot?: MutationSnapshot }): Promise<{ ok: true } | { ok: false; reason: string }>
```

- [ ] **Step 1: Failing gesture test.** `Card` used on `index.astro` and mained on `Lab`: after `deleteComponents` and a flush, `index.astro` is byte-identical and `Card.astro` is marked. Undoing the snapshot restores all bytes. Same for a component page passed in `pages`
- [ ] **Step 2: Failing panel test.** Deleting two component rows and one component-page row calls `deleteComponents` once with both `components` and `pages`, and never `componentFiles.remove`
- [ ] **Step 3: Implement.** User components and component pages go through `deleteComponents` with the claimed snapshot. Folders, cards (`deleteCards`) and built-in rows keep their paths. A failure shows the existing generic delete toast
- [ ] **Step 4: Run both.** PASS
- [ ] **Step 5: Commit** `Assets: deleting a component leaves the pages that use it alone`

### Task 4: Delete on the canvas

**Files:**
- Modify: `app/src/components/Editor/localStructuralOps.ts` (`deleteLocalElement`), `app/src/hooks/useKeyboardShortcuts.ts` (`deleteLocalElementGroup` and its two callers), `app/src/clipboard/clipboardActions.ts` (`cutSelection`)
- Test: `app/src/components/Editor/__tests__/localStructuralOps.deleteMain.test.ts`, `app/src/hooks/__tests__/deleteLocalElementGroup.mains.test.ts`

**Interfaces:**
- Consumes: `mainsIn`, `planDeleteComponents`, `deletePlanIO`.
- The project folder for `deletePlanIO`: `findLocalProjectEntry(projectId)?.path`.
- Produces: `LocalDeleteArgs.keepComponents?: boolean` and `ClipboardActionDeps.deleteLocalGroup(members, opts?: { keepComponents?: boolean })`. Cut passes `true`. The agent's delete does not.

- [ ] **Step 1: Failing tests** on a component page: Delete on ❖ `Card` (used elsewhere) marks `Card.astro` and removes tag, `@sq-main` line and unused import; Delete on a frame holding ❖ `Card` and ❖ `Tag` handles both; Delete on ◇ changes no component file; Delete on one variant inside a set frame changes no component file; Delete on the set frame does; `keepComponents: true` changes only the page; each is one undo record that restores every byte
- [ ] **Step 2: Implement.** Before the removals, collect `mainsIn(page, source, removedSpan)` in the same slot. After them, add `planDeleteComponents` with those as `taken`, reading through the gesture's files. A variant inside its frame is not a main on its own
- [ ] **Step 3: Run them, and the existing delete and clipboard tests.** `unit src/components/Editor src/hooks src/clipboard` → PASS
- [ ] **Step 4: Commit** `Component pages: deleting the main deletes the component, cutting it does not`

### Task 5: Restore

**Files:**
- Modify: `deleteComponents.ts`, `app/src/components/DesignBar/ElementHeaderActions.tsx`, `app/src/components/DesignBar/InstanceMenu.tsx`, `app/src/components/DesignBar/DesignBar.tsx`
- Test: `deleteComponents.test.ts`, `app/src/components/DesignBar/__tests__/ElementHeaderActions.restore.test.tsx`

**Interfaces:**
- Produces:
```ts
export async function planRestoreComponent(io: Pick<DeletePlanIO, 'read'>, component: string): Promise<DurableFileChange[]>
export async function restoreComponent(args: { projectId: string; component: string; snapshot?: MutationSnapshot }): Promise<{ ok: true } | { ok: false; reason: string }>
```
- `ElementHeaderActionsProps.onRestoreComponent?: () => void`; `InstanceMenuProps.onRestore?: () => void`, shown in place of the go-to item.

- [ ] **Step 1: Failing planner tests.** Delete then restore gives back every file of the "used" rows of Task 2, byte for byte, apart from where the main's tag stands. Restoring when `Lab` still holds a ◇ `Card`: the main is the first `<Card` in the file, so it is the one `mainUsageOf` finds. When `Lab` is gone, or already has a main of it: only the mark goes. When `Lab` binds the name `Card` to something else: the tag and mark use `freeImportName`'s name
- [ ] **Step 2: Implement.** Insert the stored markup as a child of the artboard: before the child that holds the first remaining copy, else last
- [ ] **Step 3: Failing UI test.** For an instance of a deleted component the header shows a button titled `Restore component`, and the menu has `Restore component` and no `Go to main component`
- [ ] **Step 4: Implement**, with `isDeletedComponent` for the selected instance's file, on site pages and component pages
- [ ] **Step 5: Run.** PASS. **Commit** `Components: restore a deleted component from any instance`

### Task 6: Inserts and clean-up, then prove Part 1

**Files:**
- Modify: `app/src/components/Editor/localComponentInsert.ts` (the materialize step), `deleteComponents.ts`, `app/src/components/Editor/Editor.tsx`
- Create: `app/src/components/Editor/DeletedComponentsCleanup.tsx` (mounted beside `ListConversionOnOpen`)
- Test: the existing materialize tests of `localComponentInsert`, `deleteComponents.test.ts`, `desktop/e2e/create-component.spec.mjs`

**Interfaces:**
- Produces: `planCleanup(io: DeletePlanIO, marked: readonly string[]): Promise<DurableFileChange[]>`, which throws when `io.importers` throws.

- [ ] **Step 1: Failing tests.** Inserting a library section whose file is marked: the batch removes the mark and places the instance. Clean-up: a marked file nobody imports → `null`; one that is still imported is absent from the result; a failing import check changes nothing and logs
- [ ] **Step 2: Implement.** Clean-up runs once per opened project, after the library has loaded, with no undo step
- [ ] **Step 3: App test** `DEL1` in `create-component.spec.mjs`: make a component from the site page's `h1`, delete it in Assets → the page still shows the heading, no "Page has an error", the row is gone; Restore from the instance → the row is back; ⌘Z twice → as before
- [ ] **Step 4: App test** `DEL2`: a main with two copies on the board and one on the site page; Backspace on the main → two ◇ left; Restore from the site page → ❖ at its old place, `getBoundingClientRect` equal within 1 px. Then delete it again, close and reopen the project: the site page still renders, and the file is still there
- [ ] **Step 5: Run** `gate` and `e2e e2e/create-component.spec.mjs e2e/component-pages.spec.mjs`. PASS
- [ ] **Step 6: Commit** `Components: inserts revive a deleted component, unused ones are cleaned up on open`

---

# Part 2. Detach

### Task 7: Fill one instance's values into its markup

**Files:**
- Create: `app/src/services/durableEdits/inlineInstance.ts`
- Test: `app/src/services/durableEdits/__tests__/inlineInstance.test.ts`

**Interfaces:**
- Consumes: `scanTemplate`, `applySplices` (`astroScan.ts`); `identifiersRead`, `astroPropsRead`, `maskSourceText` (`core/manifest/sourceText.ts`); `parseValueForm`, `parseMarkupForm`, `encodeInnerHtmlEntities`, `escapeAstroBraces` (`sq-prop-fallback.js`); the escaping already in `componentProperties.ts` (`textLiteral`, `bindingEdits`; export them).
- Produces:
```ts
export interface InlineInput { componentPath: string; componentSource: string; pageFile: string; pageSource: string; tag: Tag }
export interface Inlined { markup: string; imports: ImportedName[] }
/** The instance as plain markup for the page, or null: something in it is not understood. Never throws. */
export function inlineInstance(input: InlineInput): Inlined | null
```

- [ ] **Step 1: Write the failing table test.** `C(frontmatter, body)` builds the component. Expected markup is exact

| Component | Tag | Markup |
|---|---|---|
| typed `label = 'Buy'`, `<button class="p-2">{label}</button>` | `<B />` | `<button class="p-2">Buy</button>` |
| same | `<B label="Pay &amp; go" />` | `<button class="p-2">Pay &amp; go</button>` |
| same | `<B label={"a < {b}"} />` | text shows `a < {b}`, encoded as `encodeInnerHtmlEntities` and `escapeAstroBraces` write it |
| `{ class: className }`, `<a class:list={["p-2", className]}>Go</a>` | `<A class="absolute left-[10px]" />` | `<a class="p-2 absolute left-[10px]">Go</a>` |
| `<h2 class={Astro.props.h2Class ?? "text-xl"}>{Astro.props.h2Text ?? "Hi"}</h2>` | `<H h2Class="text-4xl" />` | `<h2 class="text-4xl">Hi</h2>` |
| `<img src={Astro.props.imgSrc ?? "/a.jpg"} alt="A" />` | `<I imgSrc="/b.jpg" />` | `<img src="/b.jpg" alt="A" />` |
| `{ post }`, `<li>{post.title}</li>` | `<Li post={post} />` | `<li>{post.title}</li>` |
| same | `<Li post={a ?? b} />` | `<li>{(a ?? b).title}</li>` |
| `{ title: heading = 'Hi' }`, `<h1>{heading}</h1>` | `<T title={page.title} />` | `<h1>{page.title}</h1>` |
| `{ url }`, `<a href={url}>x</a>` | `<L url="/x" />` | `<a href="/x">x</a>` |
| two root layers, no class | `<R />` | both, unchanged |

- [ ] **Step 2: Write the failing "not understood" test.** Null for each: a `const x = 1;` or `await` in the frontmatter; `{ a, ...rest }`; `Astro.url` in the template; `<script>` in the component; `client:load`, `{...props}` or `set:html` on the tag; `<p title={t}>{t}</p>` with `t={now()}`; a prop whose name an inner callback reuses (`{post}` prop and `list.map((post) => …)`); a required prop the tag does not pass; markup that does not scan completely (`scanTemplate(...).complete` false)
- [ ] **Step 3: Run.** FAIL, module not found
- [ ] **Step 4: Implement.** The frontmatter may hold only: imports, comments, one `interface Props` or `type Props`, and one `const { … } = Astro.props`. Bracket a passed expression unless it is an identifier, a member chain, a literal or a call. Work on a copy with `\n`; the caller restores the line endings
- [ ] **Step 5: Run.** PASS. **Commit** `Detach: an instance's values filled into its component's markup`

### Task 8: Variants, slots, imports and styles

**Files:**
- Modify: `inlineInstance.ts`; `app/src/services/durableEdits/componentPage.ts` (split `scopedStyles` into an exported `stylesReaching(source: string, markup: string): string[]`)
- Test: `inlineInstance.test.ts`

**Interfaces:**
- Consumes: `readSetProperties`, `readUsageValues`, `readSetVariants` (`componentSetProperties.ts`); `importedNames`, `importTarget` (`templateScope.ts`); `rebaseRelativeImports` (`blogBinding.ts`).

- [ ] **Step 1: Write the failing tests**
  - Set with `size` Medium and Large: `<B size="Large" />` gives only the Large branch, without its condition. `<B />` gives the default. A value no branch has gives null
  - `<div><slot /></div>` with `<Box><b>Hi</b></Box>` → `<div><b>Hi</b></div>`; with `<Box />` the slot's fallback, or nothing
  - `<slot name="end" />` with `<i slot="end">x</i>` → `<i>x</i>` in that place; a child for a slot the component does not have is dropped, as Astro does
  - A `<slot />` handed on to an inner component keeps working
  - `import Icon from './Icon.astro'` used in the markup: `imports` holds `Icon` with the path as the page writes it, and `<Icon />` stays
  - The page binds `Icon` to another file → null
  - The component's `<style>` is on the page word for word → markup without it. Otherwise null
  - The page has `<style>h1 { color: red }</style>` that the component does not carry, and the markup has an `h1` → null. With `<style is:global>` → not null
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement. Step 4: Run.** PASS
- [ ] **Step 5: Round trip test.** For each source in `createComponentPlan.test.ts` that `planMakeComponentFromSource` accepts, inlining the tag it writes gives the original element back, compared after collapsing whitespace. Where the component carries a style, the page still has it
- [ ] **Step 6: Commit** `Detach: variants, slots, imports and styles`

### Task 9: Plan a detach

**Files:**
- Create: `app/src/services/durableEdits/detachInstance.ts`
- Modify: `app/src/utils/blogBinding.ts` (export `isBlogCard(source: string, offset: number): boolean`, from `slotSpans` and `postsShape`)
- Test: `app/src/services/durableEdits/__tests__/detachInstance.test.ts`, `app/src/utils/__tests__/blogBinding.parse.test.ts`

**Interfaces:**
- Consumes: `inlineInstance`, `withoutDeletedMark`, `freeImportName`, `generateComponentName`, `locationAt`, `createSourceIdentityMap`.
- Produces:
```ts
export interface DetachPlanInput {
  pageFile: string; pageSource: string; line: number; column: number;
  componentPath: string; componentSource: string;
  existingNames: readonly string[];
  /** The tag is the main: plain layers only. Its `@sq-main` line goes, and the
   *  component's file too when nothing else uses it, as detach does today. */
  main?: { usedElsewhere: boolean };
}
export interface DetachPlan {
  /** The private copy's name, when it became one. */
  copy?: string;
  files: DurableFileChange[];
  /** Where the result stands on the changed page, one per root layer. */
  at: SourceLocation[];
}
/** null: it is the main, and it cannot be plain. */
export function planDetachInstance(input: DetachPlanInput): DetachPlan | null
```

- [ ] **Step 1: Write the failing tests**, asserting full files
  - Plain on a site page: tag replaced, indentation kept, component's import removed when unused, kept when another tag uses it; the component file is not in the result
  - Copy: `LatestPosts2.astro` beside the original with the same bytes and no `@sq-deleted` line; the page's tag renamed and its import added; the old import goes when unused. `LatestPosts2` taken → `LatestPosts3`
  - Copy on a component page: gains `// @sq-main LatestPosts2`. A root that takes no `class`, or two roots, on a component page → copy
  - A blog card (`<Fragment slot="posts">{posts.map((post) => (<BlogCard post={post} />))}</Fragment>`) → copy, also when it could be plain, and `isBlogCard` is still true for the renamed tag
  - The component is imported as `Btn` → plain works, a copy is named after the file
  - `<Tag /><Tag />` on one line, the second location → the second changes
  - Windows line endings in both files → kept
  - Other elements of the page keep their identity through the change's identity map
  - Plain result that does not parse → copy
  - `main` with a component that has code → null. `main` otherwise → plain, without `// @sq-main`; the component's file → `null` when `usedElsewhere` is false, absent from the result when true
- [ ] **Step 2: Run.** FAIL. **Step 3: Implement. Step 4: Run.** PASS
- [ ] **Step 5: Commit** `Detach: plain layers when possible, a private copy when not`

### Task 10: The gesture

**Files:**
- Modify: `detachInstance.ts`, `app/src/utils/localPendingSelection.ts`, `app/src/components/Canvas/viewportMessages/scanning.ts`
- Create: `app/src/hooks/useDetachInstances.ts`
- Test: `app/src/services/durableEdits/__tests__/detachInstanceGesture.test.ts` (real files), `localPendingSelection.test.ts`, `scanning.test.ts`

**Interfaces:**
- Consumes: `resolveLocalUsageTarget`, `prepareSourceGesture`, `acquireStructuralWrite`, `localOverridesForPlacement`, `clearLocalOverrides`, `parseKey(key).placement`.
- Produces:
```ts
/** Is Detach offered? An instance whose tag stands in the open file, not a BlogSlot and not a built-in part (`isComponentUnitPath`). */
export function canDetachInstance(key: string | null, scannedByKey: ReadonlyMap<string, WrapNode>, pageFile: string | null): boolean
export async function detachInstances(args: { doc: Y.Doc; keys: string[]; scannedByKey: ReadonlyMap<string, WrapNode>; snapshot?: MutationSnapshot; deselect: () => void }): Promise<boolean>
export function useDetachInstances(): () => void
// localPendingSelection.ts
export function setLocalPendingSelection(file: string, insertedLine: number, sinceEpoch?: number, alsoLines?: readonly number[]): void
```

- [ ] **Step 1: Failing gesture tests.** Two instances in one call: one accepted edit, one undo step, `at` of both pending for selection. A key ending in `#1` (a list) detaches the tag. A class edit accepted but not yet on disk is in the result. The instance's stored changes are gone from the document, and undo brings back files and stored changes. A copy shows the toast `Detached as LatestPosts2`; plain shows none
- [ ] **Step 2: Failing selection test.** A scan that covers `alsoLines` selects the first match and adds the others with `addAdditionalSelection`; a click meanwhile wins
- [ ] **Step 3: Implement.** The gesture finds out itself whether a tag is the main (`mainUsageOf`) and whether the component is used elsewhere (`projectedComponentImporters`). Pass document, mutate and snapshot to `acceptFileChanges`, as `acceptComponentProp` does. Do not push a structural undo record as well. Re-resolve each location after the previous plan
- [ ] **Step 4: Run.** PASS. **Commit** `Detach: one gesture for one or several instances`

### Task 11: Menus, shortcut and words

**Files:**
- Create: `app/src/components/DesignBar/instanceActions.ts`
- Modify: `InstanceMenu.tsx`, `EntityMenu.tsx` (optional `shortcut`), `ElementHeaderActions.tsx`, `DesignBar.tsx`, `app/src/components/Editor/LayerContextMenu.tsx`, `app/src/hooks/useKeyboardShortcuts.ts`, `componentPage.ts` (remove `planDetachComponent`, `detachComponentOnComponentPage` and helpers left unused; move their tests that still apply to `detachInstance.test.ts`)
- Test: `InstanceMenu.test.tsx`, `EntityMenu.test.tsx`, `LayerContextMenu.test.tsx`, `useKeyboardShortcuts.wrap.test.tsx`, `ElementHeaderActions.*.test.tsx`, `DesignBar.localComponentView.test.tsx`, `DesignBar.componentEditorPush.test.tsx`

**Interfaces:**
- Consumes: `canDetachInstance`, `useDetachInstances`, `onRestoreComponent`.
- Produces: `InstanceMenuProps.layout?: boolean` (keeps `Push changes to source`, `Reset to master`, `Go to source`), `InstanceMenuProps.onDetach?: () => void`.

- [ ] **Step 1: Failing tests**
  - Component menu, in this order: `Go to main component`, `Push changes to main component`, `Reset all changes`, `Detach instance` with `⌥⌘B`. Layout menu: today's words, no Detach
  - Component page: ◇ has the menu with only the go-to or restore item and `Detach instance`. ❖ and the single-component view have no menu, as today
  - ❖ shows its Detach button only when `planDetachInstance` with `main` is not null, and not for a set, as today. Its toast is `Component detached`
  - Right-click on an instance offers `Detach instance`; on plain layers, a BlogSlot, a Media unit or an instance inside another component it does not
  - ⌥⌘B detaches on a Mac, Ctrl+Alt+B elsewhere; nothing happens in a text field, on a plain layer, or on key repeat
- [ ] **Step 2: Implement.** ⌥⌘B joins `actsOnSelection`, so it waits for a selection that is still on its way
- [ ] **Step 3: Replace the old words** everywhere the user can read them, tooltips and toasts included (`grep -rn "to source\|to master\|pushed to the component" app/src --include=*.tsx`). Comments may keep them
- [ ] **Step 4: Run** `unit src/components src/hooks` and `types`. PASS
- [ ] **Step 5: Commit** `Detach instance in every menu, and Figma's words for the rest`

### Task 12: Prove Part 2 in the app

**Files:** Modify `desktop/e2e/create-component.spec.mjs`

- [ ] **Step 1: A helper `look(locator)`** that returns outer HTML without `data-sq-*` and `data-astro-cid-*`, plus the computed `color`, `background-color`, `font-size`, `padding`, `width` and `height` of every element in it
- [ ] **Step 2: Write the tests.** `look` is equal before and after each detach, and again after a reload
  - `DET1`: ⌥⌘K then ⌥⌘B on the site page's `h1`, its list item and a frame holding `Icon`; the site file equals the original after collapsing whitespace
  - `DET2`: a main with three copies; detach one, recolour the main: three elements change, one does not, all places stay
  - `DET3`: recolour, then detach within 500 ms: the detached layer has the new colour
  - `DET4`: detach two selected copies; ⌘Z, ⇧⌘Z, ⌘Z pressed 100 ms apart; the file equals the original
  - `DET5`: a component whose frontmatter has its own `const items = [...]`: becomes `Name2`, shown in Assets, looks the same
  - `DET6`: the blog card on a page with a bound BlogSlot becomes a copy, and the blog panel still shows its sort control
- [ ] **Step 3: Run** the file, then `DET3` and `DET4` five times in parallel (five processes, own `--output` folders)
- [ ] **Step 4: Run** `gate` and `e2e e2e/create-component.spec.mjs e2e/component-pages.spec.mjs e2e/component-artboard.spec.mjs e2e/variants.spec.mjs e2e/overrides.spec.mjs`. PASS
- [ ] **Step 5: Commit** `Detach: proven in the app`

---

# Part 3. Reset

### Task 13: Reset works in lists

**Files:**
- Modify: `app/src/services/durableEdits/propOverrideCommands.ts` (`capturePropOverride`, `captureForKey`, `dropPropOverrides`), `app/src/components/DesignBar/blocks/InstanceSettingsBlock.tsx` (label)
- Test: `loopInstanceOverrides.repro.test.ts`, `propOverrideRefusal.test.ts`

- [ ] **Step 1: Turn into ordinary tests** the two `it.fails` "Reset removes the page prop…" and "after Reset, an instance that still renders an override…". Run → FAIL
- [ ] **Step 2: Implement.** Dropping a value accepts a tag that draws several copies, and plans it once. Setting a value on such a tag stays refused. If the two Push tests in the file now pass as well, turn them too; if not, leave them
- [ ] **Step 3: Reword** the list label to `One layer draws every copy here.`
- [ ] **Step 4: Run** `unit src/services/durableEdits`. PASS. **Commit** `Reset: works for an instance that a list repeats`

### Task 14: Reset one option

**Files:**
- Modify: `app/src/components/DesignBar/blocks/ComponentSettingsBlock.tsx`, `InstanceSettingsBlock.tsx`, `app/src/core/manifest/parseManifest.ts`
- Test: `ComponentSettingsBlock.test.tsx`, `InstanceSettingsBlock.test.tsx`, `app/src/core/manifest/__tests__/parseManifest.test.ts`

**Interfaces:**
- Produces: `Props.changed?: ReadonlySet<string>`, `Props.onReset?: (prop: string) => void`, `Props.keepEmptyText?: boolean` on `ComponentSettingsBlock`.

- [ ] **Step 1: Failing tests**
  - A changed option shows a button `Reset Size`; an unchanged one, and one set in code, do not. Clicking it calls `onReset('size')`
  - Changed = the tag passes the prop and its value differs from the default. `label=""` and `icon={false}` against a default `true` are changed
  - With `keepEmptyText`, leaving a cleared text field calls `onChange('label', '')`. Without it, `null`, as today (system components)
  - Resetting a variant option moves the others as `nearestMoves` does for a pick
  - A prop read only as `Astro.props.h2Text ?? …`, named after its element plus `Text`, `Src` or `Alt`, is not an option. A declared and destructured `buttonText` still is
- [ ] **Step 2: Implement.** `onReset(prop)` is `apply(prop, defaults[prop])`, which already removes the attribute
- [ ] **Step 3: Run.** PASS. **Commit** `Instance options: reset one, and empty text stays empty`

### Task 15: Reset one layer, and reset all

**Files:**
- Modify: `instanceActions.ts`, `DesignBar.tsx` (`handleResetLocalMaster`), `ElementHeaderActions.tsx`, `LayerContextMenu.tsx`
- Test: `app/src/components/DesignBar/__tests__/instanceActions.test.ts`, `LayerContextMenu.test.tsx`

**Interfaces:**
- Consumes: `localOverridesForPlacement(doc, file, placement)`, `resetLocalOverrides(doc, entries, claim)`.
- Produces: `layerResets(doc: Y.Doc, key: string): Array<{ label: 'Reset text' | 'Reset style' | 'Reset image'; entries: LocalMasterOverride[] }>`; `resetAllChanges(args: { doc: Y.Doc; componentPath: string; placement: string | undefined; usage: SourceLocation | null; snapshot?: MutationSnapshot }): Promise<void>`, one accepted batch for the stored layer changes and the options on the tag.

- [ ] **Step 1: Failing tests.** A layer with a style and a text change gives exactly `Reset text` and `Reset style`; running one leaves the other, and other layers', entries in place. An unchanged layer and a component page give none. In a list, a copy's reset takes the entries of all copies of that layer. Reset all changes clears every layer entry and the text, number and on/off options in one undo step, and keeps every choice list
- [ ] **Step 2: Implement.** The items appear in the layer's ⋮ menu and in the right-click menu
- [ ] **Step 3: Run** `unit src/components src/store`. PASS. **Commit** `Reset text, style or image of one layer`

### Task 16: Prove Part 3, and finish

**Files:** Modify `desktop/e2e/overrides.spec.mjs`, `docs/data-flows/create-component-flow.md`

- [ ] **Step 1: App tests.** `RES1`: on a site page change title text, title colour and image of one instance; Reset text keeps the other two; Reset all changes clears them; each ⌘Z brings one back. `RES2`: clear a text option, reload: still empty; ↺ brings the default back. `RES3`: in a list of three, a reset clears all three and stays cleared after a reload
- [ ] **Step 2: Docs.** Add Delete, Detach and Reset to `create-component-flow.md`: what each writes, the mark, and the table of what becomes a copy
- [ ] **Step 3: Full run.** `gate`; then the app tests of Task 12 plus `repair-component-canvas`, `repair-immediate-creation`, `drag-smooth`, `editable-formats` (needs `npm run mcp` in `desktop/` once). Rerun any failure alone before calling it one
- [ ] **Step 4: Commit** `Reset: proven in the app, and the flow documented`
- [ ] **Step 5: Hand over.** Open the test app for the owner with a sample project: a component used on two pages, a list, a set with three variants, a component with code of its own, and a bound blog. Tell him in short plain words what works, 5 to 8 steps to try, and what is not done or not tested
