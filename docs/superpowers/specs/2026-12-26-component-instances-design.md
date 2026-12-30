# Component instances: delete, detach, reset

Design, 26 December 2026. Three parts, built in this order: **Delete**, **Detach**, **Reset**. Each part works on its own.

Marks used below. **Owner**: Oleg decided it. **Call**: the designer's decision, open to correction. **Tested**: seen in the running app. **Read**: taken from the code, not run.

## Why

Starquix is for people who know Figma and not code. They can already make a component (⌥⌘K) and place copies of it. After that, three things go wrong:

- Deleting a component that pages still use breaks those pages. *Tested: a component used on the home page was deleted in Assets. There was no warning, and the page showed "Could not import /src/components/H1.astro". ⌘Z brought the file back.*
- An instance cannot be detached at all. Only the main can, on its component page, and only without variants. *Read: `DesignBar.tsx`, `onDetachComponentFromSource`.*
- A change on an instance can only be thrown away together with all the others ("Reset to master").

## Goals

- Deleting a component never changes how a page looks.
- An instance on a page can be detached wherever it can become plain layers. It looks exactly the same afterwards.
- One change on an instance can be taken back without losing the others.
- Every action is one gesture and one undo step.

## Non-goals

- Swapping a nested component. It gets its own design later.
- Resetting a single value, such as only the fill. Reset per layer comes first. Per value can be added on top of it.
- Changing what an edit on a component page does. There, editing any copy edits the component (**Owner**, decided 26 December).
- A separate window for editing the main. Mains are edited in place.
- Layouts, blog cards deleted through `deleteCards`, and built-in library rows. They keep their own delete paths.
- Different values for different copies in a list. A list is one tag, drawn many times.

## What would make this a failure

- A page that looks different after a detach or a delete.
- Data that freezes: a detached post card that keeps showing today's title.
- A dialog, a refusal, or a message that talks about code, files or imports.

## Rules

- The Astro file is the truth. No new stored format outside the files.
- Reuse the existing planners and helpers. One accepted file batch per gesture (`acceptFileChanges`), planned inside the acceptance slot, so edits that are still waiting to be saved are included.
- Copies share one line in the component file, but each has its own place on the page. Read "Copies" in `docs/data-flows/create-component-flow.md` first.
- UI is composed from `app/src/components/ui/`, following `.claude/skills/design-system/SKILL.md`.

## Words in the interface

**Call:** Figma's words. The owner saw this menu and had no objection.

| Today | New |
|---|---|
| Go to source | Go to main component |
| Push changes to source | Push changes to main component |
| Reset to master | Reset all changes |
| (none) | Detach instance, ⌥⌘B (Ctrl+Alt+B off a Mac) |
| (none) | Restore component |

**Call:** layouts use the same menu and keep their current words. The file path tells them apart (`src/layouts/`), not `extraItems`: a placed layout uses the plain menu too.

**Call:** on a component page this menu appears on instances (◇) only, with Go to main component (or Restore component) and Detach instance. Today the menu is off there under an older rule, "the component editor has NO ⋮ menu" (`DesignBar.tsx`, `ElementHeaderActions.tsx`, and tests that enforce it). The rule stays for mains and for the view of a single component.

The instance header and its menu:

```
Button                      ◇  ⋮
Size    [ Large ▾ ]            ↺     changed: ↺ resets this one
Label   [ Pay now ]            ↺
Icon    [ On | Off ]                 not changed: no icon

⋮  Go to main component              (Restore component, when it was deleted)
   Push changes to main component
   Reset all changes
   Detach instance          ⌥⌘B
```

---

## Part 1. Delete

### What the user sees

**Owner:** as in Figma. The component leaves Assets. Pages stay exactly as they are and its instances keep working and stay linked. Any instance offers "Restore component".

- **Where:** Delete in Assets, for one or several. **Call:** also Delete or Backspace on the main (❖) on a component page. Figma's help page says the same: select the main and press Delete.
- **Owner:** deleting something that holds a main deletes that component too, as in Figma: the frame around it, or a whole component page in Assets. Several mains inside are all deleted, in the same step.
- **Not used anywhere:** the file is deleted, as today.
- **Used somewhere:** the component is hidden, nothing on the pages changes.
- **Component page:** its main (❖) is removed from the board. Other copies (◇) on it stay.
- **⌘Z** brings everything back in one step.
- **Restore component** is in the instance menu, in the place of "Go to main component", and as a button in the instance header. The component returns to Assets with its name and content. **Call, as in Figma:** its main comes back too, on the component page where it stood, wherever Restore was pressed. Without the main, its properties and variants could not be edited any more. A component that never had a main (made on a site page) only returns to Assets.
- **Variants:** deleting the frame of a set deletes the component. Deleting one variant does what it does today. The code treats every variant as a main (`useMainUsage.ts`), so this needs its own check.
- **Cut (⌘X)** never deletes a component (**Owner**), also when the cut frame holds a main. Cut and the Delete key share one function today (`deleteLocalGroup`), so they must be told apart.
- Inserting a library section again whose file is marked deleted removes the mark, the same as Restore. Without this, the insert would fail on the existing file.
- No dialog and no warning. A toast is not needed either: the row disappears.

### How it is stored

A line in the component's own frontmatter:

```
---
// @sq-deleted {"page":"src/component-pages/Lab.astro","markup":"<Button class=\"absolute left-[80px] top-[260px]\" />"}
…
---
```

The rest of the line is what Delete took off the component page: the main's own tag, or the whole frame of a set. Restore puts exactly that back, so variants and places are as they were. It is left out when there was no main. When that page is gone, Restore only brings the component back to Assets. Known limit: such a component has no main, so its properties and variants cannot be edited until it gets one. ⌘Z right after the delete has no such limit.

Deleting a component page in Assets seems to do nothing today: the server looks for the page inside `src/components` (`component-delete` in `sq-project-fs-routes.js`). *Read, not run.* The new batch removes the page file itself.

This is the same kind of mark as `// @sq-main` and `// @sq-page-name`. It has no effect on the built site, travels with git, and undo is an ordinary file change.

- Everything that lists components to insert skips marked files: Assets, ⌘K, the component pickers, and the lists given to the AI agent. Rendering, "Go to code" and the import graph treat the file as normal.
- "Used" means: another file imports it. `projectedComponentImporters` (`componentProperties.ts`) answers that, including edits still waiting to be saved. A component page counts only when a copy other than the main is on it. When several components go at once, "used" is judged after all of them are gone: a component used only inside another deleted one is not used.
- One batch holds the mark (or the file's removal) and the component page without the main's tag, its `@sq-main` line, and the import when nothing else there uses it. The mark adds a line, so the batch carries identity maps as `planMakeComponentFromSource` does. Otherwise the open page loses track of its layers.
- A name stays taken while its marked file exists. `createLocalComponent` already asks the files, not only the library.
- **Call, clean-up:** when a project opens, a marked file that no file imports is deleted. Not earlier, because undo may still need it. When the import check fails, nothing is deleted.

Today's delete goes through `componentFiles.remove` (`useComponentFileOps.ts`) straight to the disk, with a hand-made reverse for undo (`AssetsPanel.tsx`, `handleDeleteSelection`). For the user's own components it is replaced by the accepted batch.

---

## Part 2. Detach

### What the user sees

- **Where:** the right-click menu, the instance menu, ⌥⌘B. On site pages and on component pages.
- It looks exactly the same afterwards and stays selected.
- It keeps its text, options, chosen variant, own colours and place.
- Editing the main no longer changes it. The main and the other instances stay as they are.
- Components inside it stay components, as in Figma.
- Several selected: all are detached in one step.
- In a list, one tag draws all copies, so all of them are detached. The owner was told this.
- **Call:** it is offered only where the instance's own tag stands in the open file. For an instance inside another component or inside the layout, the menu item is absent, because the change would reach other pages. Detach the outer one, or open that component.
- **Owner:** a post card inside a blog list has no Detach. The blog panel recognises a list only while it holds one component tag as its card (`postsShape` in `blogBinding.ts`), and sorting, card choice and page numbers depend on that.
- **Owner:** the blog list itself and built-in parts such as Media get no Detach. The item is absent.
- **Call:** the main (❖) stays detachable where it is today, through the new planner, and ⌥⌘B does the same as its button. Its toast says "Component detached" and no longer mentions files.

### Plain layers, or no Detach

**Owner**, 28 December 2026, replacing option B: Detach always gives plain layers. Where that is not possible there is no Detach: not in ⋮, not on right-click, and ⌥⌘B does nothing.

1. **No data** becomes plain HTML: `<Button label="Buy" />` → `<button>Buy</button>`.
2. **Data the page hands in** becomes plain HTML with live data: `<Card post={post} />` → `<div>{post.title}</div>`.
3. **Data or code of its own**, such as `<LatestPosts />`: no Detach.

The planner reads the component's file and fills in what this instance passes. It needs to understand **every** part. One part it does not understand means no Detach. It never guesses. The menus and the shortcut ask the same planner. Of several selected, those that can are detached in one step.

| In the component, or on the tag | Result |
|---|---|
| Text and on/off properties | the value, or the default |
| Variants (`{size === 'Large' && <button/>}`) | the branch this instance shows |
| Changes made on the instance (`class={Astro.props.divClass ?? "…"}`, same for text, image, markup) | the passed value, or the component's own |
| `class` passed on to the root | literal classes, with the instance's place |
| A property read directly (`{title}`, `{post.title}`, `href={url}`) | the expression from the tag, in brackets where needed |
| The tag is the card of a blog list | no Detach |
| `<slot />`, named slots | what the tag holds, or the slot's own fallback |
| Imports the markup uses | moved to the page, with the path rewritten |
| Components inside | stay as they are |
| Any other line of code in the frontmatter, other uses of `Astro`, `{...rest}` | no Detach |
| A style rule of the page that would newly reach the detached markup (`h1 { color: red }` on the page) | no Detach, because the look would change |
| `<script>`, or `<style>` | no Detach. Exception: every style block is already on the page word for word, as after ⌥⌘K. Then plain |
| A spread, `client:*`, or another directive on the tag | no Detach |
| A passed expression that calls a function and is read more than once | no Detach |
| The page already uses an import's name for something else | no Detach |
| On a component page: more than one root layer, or a root that takes no `class` | no Detach, because the place needs one root |

⌥⌘K followed by Detach gives plain layers and an equivalent page. That is the main test of this table.

**Expect this:** in five of Oleg's own site projects, today's detach planner could handle at most 8 of 130 components (measured with `inlineComponentBindings` on a bare tag). The table raises that number, but components with their own code will still have no Detach. That is fine for a first version. Rows can move to "plain" later.

### How

Extend the planner that exists: `planDetachComponent` (`componentPage.ts`) with `inlineComponentBindings` (`componentProperties.ts`) and `templateScope.ts`. Today it works on component pages only, handles text and on/off properties, and throws "Detach it in the Source tab" for the rest. Those throws become "no Detach".

- Input: the page's source, the tag's location, the component's source. Output: the files, and where the result stands for selecting it. Pure, like the create planner.
- The gesture belongs next to `createLocalComponent` in `localStructuralOps.ts`. `regroupLocal` there already gives several layers in one step and stale-canvas handling, but two things are missing: its undo record holds files only, and it can select only one layer afterwards.
- `resolveLocalUsageTarget` finds the instance's tag.
- Changes made on the instance also live in the editor's document, keyed by the component's lines. They are cleared in the same step, with an undo snapshot that carries document and files together, as `acceptComponentProp` does. Undo brings them back.
- The pending selection has to learn several layers, so that all detached ones stay selected.
- Before a plan is accepted, both results must parse. If the plain one does not, there is no Detach.

---

## Part 3. Reset

### One option

- A small ↺ stands beside every changed option of the instance (`InstanceSettingsBlock`, `ComponentSettingsBlock`). Unchanged options show nothing.
- Changed means: the tag passes a value that differs from the default.
- **Call:** empty text and "Off" count as changes, as in the HTML Design Editor's spec. So clearing a text option must write an empty value. Today it removes the option, which brings the default back. *Read: `ComponentSettingsBlock`, `onBlur`.* This applies only to a component's own text options in the instance panel. The system components' fields keep today's rule.
- Resetting a variant option follows the same "nearest variant" rule as picking a value.
- An option whose value comes from code shows no ↺.
- Changing a layer's text or image can create a property of its own, such as `h2Text` or `imgSrc` (`propOverrides.ts`). In a component with typed properties these show up as options today. They are hidden there, because they are reset per layer.

### One layer

**Owner**, option B: per layer, not per value.

- When a changed layer inside an instance is selected, its menu offers what applies: "Reset text", "Reset style", "Reset image". The right-click menu has the same items.
- "Reset style" takes back all style changes of that one layer together.
- **In a list** it applies to all copies, as Detach does. The label "One tag draws every copy here. Change it in code." is reworded without "code".
- Site pages only. On a component page there is nothing to reset, because an edit there edits the component.

### All

- "Reset all changes" takes back every layer change, as today, and also text, number and on/off options. **Call:** it keeps every choice list, variants included, because the user cannot tell the two apart.

### How

The stored changes already are one entry per layer and kind (`localOverridesForPlacement`), and `resetLocalOverrides` takes any list of them. One layer is a filtered list. No new storage.

One exception, a known bug: for a tag in a list, Reset clears the editor's entry but leaves the value on the tag (`dropPropOverrides` skips shared tags; the expected-failure tests in `loopInstanceOverrides.repro.test.ts` record it). Reset has to remove the value from the shared tag. Those tests then become ordinary ones.

---

## Approaches considered

**Detach**
- *From the component's file, plain layers or no Detach.* Chosen (**Owner**, 28 December 2026). Never freezes data and never breaks a page. The cost is that components with code cannot be detached.
- *A private copy as the way out*, option B. Replaced: after Detach a component was still there.
- *Copy the HTML the canvas shows.* Quick, and it works for every component, but the data freezes. **Owner** ruled it out.
- *Always a private copy.* Simplest, but detaching a plain button would still give a component. **Owner** ruled it out.

**Delete**
- *A mark inside the component's file.* Chosen. Travels with the project, and undo is free.
- *A list in the project settings*, as for hidden built-ins. It can get out of step when a file is renamed or changed outside the editor.
- *Refuse to delete a component in use*, as the HTML Design Editor's spec does. Against the rule that nothing is blocked.
- *Detach every instance, then delete.* Rewrites every page and is not possible for components with code.

**Reset**
- *Reuse the stored changes.* Chosen.
- *A new way to store changes, per value.* Much work with no visible difference at this stage.

## Left to the builder

- Icons, spacing and the exact place of the "Restore component" button, within the design system.
- How the planner is split into functions, and how it proves that a frontmatter holds nothing it does not understand.
- Whether the three parts share one "what does this instance pass" reader. It looks likely.

## How we know it works

**Same look.** For every row of the table: the page's rendered HTML before and after the detach is the same, apart from the editor's own `data-sq-*` attributes and Astro's style-scope attributes, and the computed styles of the detached layers are the same. Also after a reload.

**Delete**
- A component used on two pages and in a layout is deleted: all pages render as before, Assets no longer lists it, Restore brings it back, ⌘Z undoes both steps.
- An unused component is deleted: the file is gone.
- Deleting the main on a component page behaves the same as deleting it in Assets. So do deleting the frame around it and deleting the component page. Cutting it does not.
- Restore from a site page brings the main back to its old place, also for a set with three variants.
- Close and reopen the project: a marked file still in use stays, one that is no longer used is gone.

**Detach**
- ⌥⌘K, then ⌥⌘B: an equivalent page, for a heading, a list item with `post`, a frame that holds a component, a set with variants.
- Detach one of four copies, then recolour the main: three change, one does not.
- Detach while a colour change is still being saved: the detached layer has the new colour.
- Detach two at once, ⌘Z, ⇧⌘Z, pressed fast.
- A component with its own data has no Detach in either menu, and ⌥⌘B changes nothing.
- The same on a blog card, and the blog panel still offers sorting, card choice and page numbers.

**Reset**
- Change text, style and image of one instance: each can be taken back alone, and the others stay.
- Clear a text option: it stays empty after a reload, and ↺ brings the default back.
- Reset all keeps the variant.
- In a list of three, a reset takes the change back on all three, and it stays away after a reload.

Extend `desktop/e2e/create-component.spec.mjs` and `overrides.spec.mjs`. For canvas timing, run about five copies of a test in parallel. That exposed an undo bug that single runs almost never showed.

## References

- `docs/data-flows/create-component-flow.md`: how components, mains and copies work today.
- `docs/plans/instance-override-architecture.md`: where instance changes are stored, and why.
- `~/Projects/artboard-editor/openspec/specs/components/spec.md` and `component-variants/spec.md`: the same features in the HTML Design Editor. Where it differs from Figma, Figma wins.
- Figma help: "Detach an instance from the component" (shortcut) and "Create components in Figma Slides" (delete and restore).
