# Editable playback for shared Motion triggers

17 December 2026 · Design for review

## What the editor should do

On the Starquix homepage, select the moving editor mockup and open **Animations → Plays**. The box, three text reveals, scene switch and pause control all follow one scroll timeline. Show **Shared trigger · 6 animations**. The number counts animations, since two can be declared on the same element.

When the user chooses a different playback mode, show the group name, the affected animations and three actions.

| Action | Result |
| --- | --- |
| **Edit group** | Apply the new playback mode to all six, preserving each member’s easing and relative key points. |
| **Detach** | Apply the change to the selected animation alone. The other five keep their shared trigger. |
| **Cancel** | Leave the site, selection, playhead and history untouched. |

A single independent animation needs no scope choice. Choosing the current value does nothing. Detach separates playback only. If other elements use the same keyframes, the existing shared-keyframes warning remains. Changing a key point never changes trigger membership.

The first release covers **While scrolling**, **Once on page load** and **Loop**. Page load starts the clock even if the section is below the fold. Explain that in the chooser. Entering the viewport, clicking and hovering need separate behavior and are outside this release.

## One source of truth

Keep the existing Astro classes and Tailwind declarations authoritative. The Design bar, timeline and future AI tools use one reader and one edit operation. No project conversion on open, separate manifest, runtime script or additional stylesheet. Keep existing Motion-authored `sq-*` animations working through their current format. This extends [Motion v3 decision 13](../../plans/2026-12-14-motion-v3-design.md) for playback rules the editor can resolve safely.

The reader returns one binding per animation with four pieces of information.

- **Source** identifies the Astro file, element, exact variant and selector prefix, animation utility, Tailwind definition and keyframe name. Keep the original text to detect concurrent edits.
- **Playback** holds the mode, duration, delay, iterations, easing, direction, fill, timeline and range. Retain expressions verbatim alongside any measured values.
- **Group** identifies the defining timeline element and its scoped name within the current page. Two sections can both use `--split`. A shared keyframe name alone does not establish a group.
- **Editability** says which changes can be written safely and explains any limitation in the panel.

Resolve source declarations and reconcile them with the active frame’s animation report. The current report omits inactive breakpoints and approximates pixel ranges. Use source to find all group members, including inactive variants. A 0–100% ruler approximation must never replace a source expression. Match Tailwind aliases to their actual keyframes, including `animate-fx-scene-early` → `sqm-fx-scene-early`.

## How changes survive reopening

Keep each `animate-*` utility and its keyframe definitions in place. Change playback on the element that owns the matching class tokens. Preserve each token’s responsive, reduced-motion, feature-query and descendant prefixes. On the homepage, the box and its descendant scene switch have different prefixes on the same element. Compose both changes before saving that element.

Proposed encoding for review, shown without the unchanged variant prefixes:

| While scrolling | Once on page load |
| --- | --- |
| `[animation-timeline:--split]` | `[--sq-motion-timeline:timeline(--split)]` |
| `[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]` | `[--sq-motion-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]` |

The two reserved custom properties retain the original tokens while time playback is active. The `timeline(…)` wrapper protects a dashed name from Tailwind’s automatic conversion to `var(…)`. It is stored as data only. Only read them from the owning source declaration, never from inherited computed values. Group members keep their scoped link. A detached member carries a local `[--sq-motion-detached:1]` marker and remains independent when switched back. Restoring scroll reactivates the original timeline and range. Subsequent group edits exclude detached members. Existing conflicting uses of reserved properties block the edit.

For time playback, mark the mode with `[--sq-motion-play:once]` or `[--sq-motion-play:loop]`. Within the same prefix, emit `![animation-duration:1000ms]` and `![animation-iteration-count:1]` for the default once case. The important longhands take precedence over the existing shorthand. Only recognize an editor override when its mode marker and matching tokens are present together. Reuse an explicit duration where available. For a scroll group with no clock, propose **1,000 ms** for the full group, matching Motion’s existing 10 ms per percentage point. Loop repeats indefinitely. Once plays one iteration. Keep the original delay and easing where representable. Remove only editor-owned overrides on return to scroll. If a hand edit conflicts with those overrides, show the limitation and keep the source intact.

For a supported time animation moving to scroll for the first time, use Motion’s existing view timeline and 0–50% cover range. Keep the authored shorthand intact and mark the generated scroll tokens with `[--sq-motion-play:scroll]`. Override duration to `auto` and iterations to one for scrolling. Support this conversion for a single animation with zero delay and normal direction. If timing is driven by an expression the editor cannot round-trip, leave Plays locked and identify that expression. Keep the timeline’s playhead at the same relative progress when changing axes. Changing playback never rewrites stop percentages, layout, sticky positioning or the pause logic.

## Saving and recovery

1. Resolve the selection and group again at commit time. Compare all relevant source tokens and definitions with the displayed revision. Reject a stale or incomplete group as a whole, refresh it and explain what changed.
2. Build the minimum class edits, combining multiple bindings on one source element. Use the existing class store’s `setClassesMany` to accept one batch and one undo snapshot. A trigger edit writes only Astro classes. Existing keyframe edits continue through the Tailwind writer.
3. Refresh the frame report, timeline and Design bar after acceptance, undo, redo or an external edit. An immediate undo waits for acceptance. A failed write must never undo a previous gesture.

If the source is generated dynamically, the target cannot be identified uniquely, or a shorthand controls several inseparable animations, keep Plays read-only with a specific reason. Preserve existing key-point editing. Never silently flatten a CSS expression or edit only the visible subset of a group.

## Compiler check during design

The preview’s bundled Tailwind compiler emitted the requested range, mode, duration and iteration rules under both the box and descendant variant prefixes. A bare `--split` custom property value compiled to `var(--split)`. The wrapped value survived as `timeline(--split)`. The scene alias retained `step-end`. This checks emitted CSS only. The computed behavior and file round trip still need the tests below.

## Acceptance checks

- Open, inspect, cancel and close the homepage with zero file changes. Confirm six bindings under the correct timeline owner and distinguish another section using the same name.
- Change the six together, reopen, switch back to scroll and verify the exact range, inset, easing, pause behavior and seven box key points. Undo and redo each operation in one step.
- Detach the box. Confirm the scene switch on the same element and the other four animations retain their original playback. Repeat after reopening and after another group edit.
- Exercise stale source, failed acceptance, an immediate undo, shared keyframes and inactive breakpoints. Confirm no partial writes or unrelated history changes.
- In an isolated packaged preview, compare the homepage at desktop and mobile widths and with reduced motion. Check the actual computed timeline, keyframe progress and scene transitions around 20%, 33%, 53.3%, 66.6% and 86.6%. Verify cold start and live reload both include the expected fonts and keyframes.

## Follow-up work

Use a copy of the Starquix site for compatibility checks. Inventory any remaining unsupported bindings before proposing site changes. Keep the owner’s live site untouched. After the format passes these checks, expose the same validated operations to AI tools and document generation examples in skills.
