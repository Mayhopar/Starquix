# Components: create, delete, detach, reset

As in Figma: any layer becomes a component where it stands, and copies of it are instances. An instance can become plain layers (Detach), its changes reset, and its component deleted without a page breaking.

Each of these is one gesture with one undo step, planned from the files as they are at that moment, edits waiting to be saved included. The files are the truth.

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

- A component page marks its main in the frontmatter: `// @sq-main Card`. The first `<Card />` in the file is the main (❖ in Layers), every other one an instance (◇). A set's main is its frame, `data-sq-set="Card"`: every variant in it is ❖.
- A site page holds instances only. The source is the component's own file.
- On a component page an edit of any copy edits the component. Layer changes per instance exist on site pages only, and so do their resets. There the tag passes them: `<Card h2Text="Own title" />`, and the component reads `{Astro.props.h2Text ?? "Card title"}` (`utils/propOverrides.ts`).

## Copies

Rendered HTML has no components left in it, so ⌘D and ⌘C / ⌘V copy the layer's own tag from the file (`clipboard/rootSource.ts`). That source stays in memory and never goes on the clipboard: it lands in an `.astro` file, which runs as code. A clipboard that is not our last copy pastes only its HTML.

A class edit is saved 5 s later, so the canvas paints the other copies itself, each at its own place (`followingCopies` in `components/Canvas/componentCopies.ts`). They are held and let go together with the edited one (`IntentEntry.copies` in `services/classIntents.ts`): without the hold, a copy recoloured a moment ago refuses the next colour.

A layer's place is its position and every side it is pinned to (`splitPlace`): all of it goes to the tag, none stays in the component. A copy lands beside its original, also when that one has no pixel offsets (`right-4`): it then counts from where the original rendered (`besideOthers`).

Copies share the component's file line but not their place. Anything remembered per line must be read at the copy's own place (`classesAtOwnPlace` in `services/classWriteBaseline.ts`).

## Changes on an instance keep their layer

The page's tag carries them. The editor's document holds a copy, keyed by a place: `src/components/Card.astro:6:3~<copy>`. The line changes when Delete or Restore adds or takes the mark at the top of the component, or Add variant rewrites it. The copy's number changes when a copy before it is detached, deleted, cut, pasted, inserted, duplicated, moved past it, or taken into a new component or container. Adding, removing or renaming a property of the component moves its lines too.

Those gestures, and no other edit, say `shifts` when they are accepted, and `services/durableEdits/shiftedChanges.ts` does the document's half in the same step:

- It finds the keys that mean another layer or copy afterwards, by the edit's identity maps and the tagger's own numbering (`sq-placement.js`), also for a component inside a component.
- What the page's tag carries is taken out when the next scan of the new page stores it again for certain: the tagger reports what the component says there (`tellsMaster`), and the value has under 200 characters.
- Everything else moves to the new key of its layer: a class list, text with inline markup, a long text, an image description, a value no file carries. What has no certain place is left out, and the log says so when no tag has it either.
- ⌘Z and ⇧⌘Z put back what the document held.

Until the canvas shows the page after the step, these keys name other layers there, so nothing is painted, stored or written under them (`isUnshown` in `utils/propOverrides.ts`). All other keys are as always.

A stored change that no file has is written into the page once (`migrateEditorOverrides`), but not when the layer at its key says something else than the one it was made on (once in the log), nor when the scan itself stored it: then the files have it.

**An edit before the canvas shows the step** is captured with the old keys and lines. Class, text and image edits, and resets, follow it inside the acceptance slot (`propOverrideCommands.ts`):

- The page's tag and the layer are found again through the accepted edits (`inFilesNow`). When the tag is gone, or draws another component by now, the edit is refused and the canvas loads again. It never goes to a neighbour.
- The change is stored under the key its copy has now, by the maps of the steps in between (`keyNow`, `storeUnderKeysOfNow`). The canvas is not told of that key until it shows the new page.
- Which steps the canvas shows is told by the version of each file in its scan (`noteShown`), not by whether a newer edit of the same file is still on its way.
- An import through an alias of the project (`@components/B.astro`) names no file by its text. It never counts as another component.

Files changed by others (the AI's file tools, an IDE, git) do not go through this.

## Delete

`services/durableEdits/deleteComponents.ts`. Triggers: Delete in Assets, for components and component pages, and Delete or Backspace on the canvas on a main, a set's frame or any layer that holds a main. ⌘X never deletes a component.

In the component's own view the outermost layer is the component: Delete there does the same as in Assets and closes the view (`deleteEmptiedComponents`), and ⌘X leaves it as it is, as Delete does for a component without a Delete in Assets. An inner layer is an ordinary layer.

| The component is | Written |
|---|---|
| used by no other file | its file is removed |
| still used | its file stays and gets the mark, no instance changes |
| in both cases | its main leaves the component page, with the `// @sq-main` line, and the import when nothing else there needs it. A main that shares one `{…}` with other markup stays |

"Used" means that another file imports it, edits waiting to be saved included. A component page counts only when more than the main is on it. Components deleted together are judged together: one used only inside another that goes is not used.

The mark is one comment line in the component's own frontmatter (`deletedMark.ts`):

```
// @sq-deleted {"page":"src/component-pages/Lab.astro","markup":"<Button class=\"absolute left-[80px]\" />"}
```

- The JSON is what left the component page: the main's tag, or the whole frame of a set. Without a main it is left out.
- A file that had no frontmatter gets one: `// @sq-deleted standalone`. It goes again with the mark.
- The mark has no effect on the site. The lists to insert from leave marked components out (`useComponentLibrary`); their names stay taken.

**Restore component**, in the place of Go to main component, takes the mark off and puts the stored markup back on its page. If that page is gone, has a main again or could not show it, only the mark goes. Inserting a library section whose file is marked does the same.

When a project opens, marked files that nothing imports any more are removed (`DeletedComponentsCleanup`), not earlier: ⌘Z may need them.

## Detach

`detachInstance.ts` plans it, `inlineInstance.ts` fills the values in. Triggers: Detach instance in the ⋮ and right-click menus, and ⌥⌘B (Ctrl+Alt+B off a Mac). It is offered only where the result is plain layers (`useCanDetach.ts` asks the planner, the gesture asks it again) and the instance's own tag stands in the open file, and not for the blog list, its page numbers, built-in parts, layouts or a variant in its set. In a list, one tag draws every copy, so all of them are detached.

The tag becomes the component's markup with this instance's values. The imports it needs come along, and the component's own goes when nothing on the page uses it. **Every** part has to be understood: with one part in doubt there is no Detach. The menus do not offer it, and the shortcut changes nothing and says nothing. Of several selected, those that can are detached in one step and the others stay.

The changes stored for the instance leave the editor's document in the same step, since the page holds them now.

| In the component, or on the tag | Result |
|---|---|
| Text and on/off properties | plain: the value, or the default |
| A property without a default that the tag does not pass | plain when `Props` declares it with `?`, else no Detach |
| Variants (`{size === 'L' && <a />}`) | plain: the branch this instance shows. No Detach when the value comes from code or no variant has it |
| Text, classes, image or markup changed on the instance | plain: the changed value, or the component's own |
| `class` passed on to a layer | plain: the classes written out, with the instance's place |
| Data the page passes (`post={post}`) | plain: `{post.title}` stays live |
| A passed expression with a function call | plain when it is read once; no Detach when it is read more often, in a loop, or beside a default |
| `<slot />` and named slots | plain: what the tag holds, or the slot's fallback. No Detach when a filled slot stands in a loop or twice, or its name comes from code |
| Imports the markup uses | plain, with the path rewritten. No Detach when the page uses the name for something else |
| An import of a style file, or one for its effect only | no Detach |
| Components inside | plain: they stay components |
| Any other line in the frontmatter, other uses of `Astro`, `{...rest}` | no Detach |
| `<script>` | no Detach |
| `<style>` | plain when every block stands on the page word for word (as after ⌥⌘K) and dresses the same layers there, else no Detach |
| A `<style>` of the page that would newly reach the markup, or may reach into a component inside | no Detach |
| A spread, `client:*` or another directive on the tag | no Detach |
| Text in quotes on the tag with a backslash or a reference such as `&amp;` | no Detach |
| Text or code beside the outermost layers, or several of them in a list | no Detach. Several layers elsewhere are plain |
| On a component page: several outermost layers, or one that takes no `class` | no Detach: the place needs one layer |
| The tag is the card of a blog list | no Detach: the list needs one component as its card |
| Anything the scan is not sure about | no Detach |

A main has its own button in the place of the menu item, by the same rule. When it is detached, its `// @sq-main` line goes, a set-frame that held only this tag too, and the component's file when nothing else uses it.

## Reset

What a reset writes is the page's tag: the property is taken off. The component's file stays as it is. Stored changes in the editor's document that show the same value go too, or the next scan would paint the old value again (`propOverrideCommands.ts`).

| Trigger | Takes back | Leaves |
|---|---|---|
| ↺ beside an option (`InstanceSettingsBlock`) | that option. In a set, the others move to the nearest variant, as with a pick | everything else |
| Reset text, Reset style, Reset image: ⋮ of the layer, or right-click | that kind of change on that one layer | its other changes, and other layers unless they show the same value |
| Reset all changes: ⋮ of the instance | every layer change, and the text, number and on/off options | choice lists, variants among them |
| ↻, when the main has moved on | every layer change, with the value it shows | the options no changed layer shows |

- An option is changed when the tag passes a plain value that differs from the default the component states; an on/off option without one has Off (`changedOptions`). Empty text and Off count: clearing a text option writes `label={""}`, and it stays empty.
- A value set in code (`h2Text={title}`) stays: ↺ and the layer resets are not offered for it, and Reset all changes leaves it. The same goes for a text or an option the component states no default for: a card would lose its title.
- Properties made for a layer (`h2Text`, `imgSrc`) are not shown as options. They are reset on the layer.
- Reset image leaves the description when the component may use that text elsewhere too.
- In a list, one tag draws every copy, so a layer reset and Reset all changes work for all of them. Single options are locked there and have no ↺.
- An instance inside the instance has its own reset. When the tag stands in another file, no options are reset.
