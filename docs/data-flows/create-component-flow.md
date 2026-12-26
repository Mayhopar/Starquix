# Create component

As in Figma: any layer becomes a component where it stands, and copies of it are instances.

## Triggers

One gesture, `createLocalComponent` (`components/Editor/localStructuralOps.ts`), behind every trigger:

- ❖ in the Design panel header, for one layer or several
- right-click on the canvas or in Layers → Create component
- ⌥⌘K (Ctrl+Alt+K off a Mac)

`canCreateComponent` decides where it is offered: not on a placed component, a component set, the artboard, the page body, or a layer of a component the page only places.

## What it writes

`planMakeComponentFromSource` (`services/durableEdits/componentPage.ts`) turns the element into `src/components/<Tag>.astro` and leaves `<Tag class="its place" />` on the page. One accepted edit, one undo step.

What the markup reads from the page goes with it (`templateScope.ts`):

| In the layer | In the new component |
|---|---|
| `<Icon />`, `{hero.src}` | the import, with its path rewritten |
| page and loop variables (`{post.title}`) | props, passed on the tag: `<Li post={post} />` |
| scoped `<style>` rules that match it | a copy of the style block |
| `slot="footer"` | stays on the page, on the tag |

Several layers go into one container first. Freely placed ones keep their spots: the container gets the box around them.

## Main and instance

- A component page marks its main in the frontmatter: `// @sq-main Card`. The first `<Card />` in the file is the main (❖ in Layers), every other one an instance (◇).
- A site page holds instances only. The source is the component's own file.
- On a component page an edit of any copy edits the component. Overrides per instance exist on site pages only.

## Copies

Rendered HTML has no components left in it, so ⌘D and ⌘C / ⌘V copy the layer's own tag from the file (`clipboard/rootSource.ts`). That source stays in memory and never goes on the clipboard: it lands in an `.astro` file, which runs as code. A clipboard that is not our last copy pastes only its HTML.

A class edit is saved 5 s later, so the canvas paints the other copies itself, each at its own place (`followingCopies` in `components/Canvas/componentCopies.ts`). They are held and let go together with the edited one (`IntentEntry.copies` in `services/classIntents.ts`): without the hold, a copy recoloured a moment ago refuses the next colour.

A layer's place is its position and every side it is pinned to (`splitPlace`): all of it goes to the tag, none stays in the component. A copy lands beside its original, also when that one has no pixel offsets (`right-4`): it then counts from where the original rendered (`besideOthers`).

Copies share the component's file line but not their place. Anything remembered per line must be read at the copy's own place (`classesAtOwnPlace` in `services/classWriteBaseline.ts`).
