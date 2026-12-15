# Motion tab v2: key points on a timeline (design)

Goal: any number of key points per element, on a time axis or a scroll axis. The user moves the playhead, drags the
element on the canvas, and a key point appears there (auto-key). An agent writes the same code, and selecting the
element shows its key points. Replaces v1's two-state entrances (`2026-12-13-motion-tab-design.md`).

Status: agreed with the owner 2026-12-14 (brainstorm, all sections approved). Supersedes v1 decisions 1, 5, 6, 7 and 8.

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Key points at any time. Each holds position X/Y, opacity, scale, rotation, blur, and the easing to the next point. | Owner: "create a key point, another in 3 seconds, drag the element". |
| 2 | Two axes. Time: seconds from page load. Scroll: 0% = the element enters at the bottom of the screen, 100% = it leaves at the top (`view()`, range `cover`). | Owner pick: the element's own trip works on any page length and on mobile. |
| 3 | Time animations play once or loop, per element. | Owner. The landing mock loops. |
| 4 | Auto-key: with the Motion tab open, dragging the selected element sets a key point at the playhead. Editing a value in the panel does the same. | Owner pick (Figma's auto-keyframe). Outside the tab, drags keep reordering. |
| 5 | Footer timeline with a Time / Scroll switch. Time shows every time animation on one seconds ruler, Scroll every scroll animation on a 0 to 100% ruler. | Owner. |
| 6 | Storage: one Tailwind class on the element, `@keyframes` in a `<style is:global>` block at the end of the same `.astro` file. | Owner pick. One file per change, no dev-server restart. Tailwind config parts restart the server (10 to 15 s). |
| 7 | One format. v1's `tailwindcss-animate` setup (dependency, config edit, setup route) is removed. `animate-in fade-in slide-in-from-*` classes still read as 2 key points and convert on first edit. | Owner. First use needs no install and no restart. |

## What gets written

```astro
<h1 class="text-5xl animate-[sq-h1-3fa2_2500ms_linear_500ms_both] motion-reduce:animate-none">Hello</h1>

<style is:global>
  /* Starquix motion: edit in the Motion tab */
  @keyframes sq-h1-3fa2 {
    0% { translate: 0px 24px; opacity: 0; animation-timing-function: cubic-bezier(0, 0, 0.2, 1) }
    60% { translate: 120px -40px; opacity: 1 }
    100% { translate: 0px 0px; opacity: 1 }
  }
</style>
```

- The name is `sq-<tag>-<4 hex>`, made once per element and kept.
- Time: delay = the first key point's time, duration = last minus first. Loop adds `_infinite` before `_both`.
- Scroll: `animate-[sq-…_auto_linear_both] [animation-timeline:view()] [animation-range:cover]`. Tailwind 3.4 emits
  the two arbitrary properties after `animate-[…]`, so the `animation` shorthand does not reset the timeline (checked
  2026-12-14 with the Tailwind 3.4 CLI).
- Each key point is a `%` stop. Its `animation-timing-function` eases the segment that starts there.
- Properties: CSS `translate` (px), `scale`, `rotate` (deg), `opacity`, `filter: blur()`. The first three are individual
  transform properties, so they combine with the element's own Tailwind `transform` classes. A property is written only
  when some key point moves it away from neutral, and then in every stop.
- Every write deletes `sq-*` keyframes in the Starquix block that nothing in the file uses, and an empty block.
- Only `.astro` files. Other element files show "Animations need an .astro file".

## Reading back

- Class: `animate-[sq-NAME_…]` gives name, duration, delay, loop; `[animation-timeline:view()]` gives the scroll axis.
- Keyframes: every `@keyframes sq-*` in the element's file, wherever the block is. Stops may list `from`, `to` and
  comma lists. A property missing from a stop takes the value between its neighbours (neutral at the ends).
- Anything else (other units, other properties, an unknown easing, a hand-coded `animate-*`) is "Custom animation
  from code": shown, previewable, not editable. The landing page's `animate-edm-*` stays custom.

## Writing

- One motion edit = the class first, through the class store (`setClasses`), only when the class changed; then the
  keyframes through `rewriteLocalFile` (one durable file write). The class store refuses a write whose file changed
  since the last scan, and the keyframes write changes it, so the class cannot go second. Most drags change only the
  keyframes.
- The new keyframes are cached before the class lands, so the panel and the timeline never read the element as custom.
- ⌘Z: a change of both takes two steps. Undoing the keyframes first leaves a class with no keyframes, which shows as
  custom until the next ⌘Z.
- Removing an animation uses the same order: the class, then the keyframes.

## UI

- Right panel, Animations section: Plays (Once on load / Loop / While scrolling), the playhead's key point
  (◀ ▶ to jump, + and − to add or remove), fields X, Y, Opacity, Scale, Rotation, Blur showing the pose at the
  playhead, and Easing when a key point sits there. A change writes a key point at the playhead.
- Footer timeline: Time / Scroll switch, ruler (seconds, or 0 to 100%), one row per animated element with ◆ per key
  point and a bar from first to last. Click a ◆: select the element, playhead to that point. Drag a ◆: move it in
  time, kept between its neighbours. Drag the bar (time only): shift every point. Drag the ruler: scrub. Play: run all.
  The selected element always has a row, so its first drag has a place to land.
- Canvas with the tab open: every row is held at the playhead (Web Animations API, paused). The selected element is
  draggable: the selection box hands the press to the timeline (`motionDragStore`) in place of its move or reorder
  drag. Each frame re-seeks the element at the offset pose; release writes the key point. A press without a move
  still clicks into the page, so a child can be selected.
- Canvas with the tab closed: `sq` animations are off in design mode, so elements sit at their own look.

## Testing

- Unit: class token read/write, keyframe parse/serialize round trip, interpolation, auto-key insert/update, block
  upsert and prune, v1 conversion.
- Bridge: keyframes preview, seek at a time, drag sends the move.
- Panel and timeline component tests. Agent guide test.
- Full app suite against the recorded baseline, `tsc`, the three lints.
- Real app (Playwright probe): drag the h1 at 0 s and 1 s, check the source file, scrub, screenshots.

## Known limits

- An opacity key point replaces the element's own `opacity-*` while the animation runs.
- Scroll animations do not move in the canvas by scrolling; the timeline scrubs them.
- Firefox: scroll-linked CSS animation is probably still off by default there; the element then shows its last key point.
