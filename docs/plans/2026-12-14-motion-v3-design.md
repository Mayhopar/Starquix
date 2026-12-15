# Motion tab v3: every Design bar value in a key point (design)

Goal: every keyframe on the starquix.app landing page opens in the Motion tab and stays editable, with no visible
change to the page. A key point can hold any value the Design bar edits. Extends v2
(`2026-12-14-motion-keyframes-design.md`), which edits 6 fields: x, y, scale, rotate, opacity, blur
(`app/src/components/Footer/motion/motionKeyframes.ts:12`).

Status: outline agreed with the owner 2026-12-14 (brainstorm, 6 sections). Rows marked **default** in the decisions
table are assistant picks the owner has not reviewed yet. Items marked **unverified** need a check before they are
built on.

## Why v2 is not enough (landing facts, checked 2026-12-14)

- The landing keeps 130 keyframes in 7 Tailwind parts under `tailwind/` (1166 lines). `tailwind.config.mjs` bans
  `<style>` tags, CSS files and `style=""`. v2 writes a `<style is:global>` block, so it cannot save there.
- 21 of 130 keyframes use only v2's 6 fields. The other 109 animate: `visibility` 59, `max-height` 22, `--sqm-on` 16,
  `width` 7, `--sqm-n` 4, `background-color` 4, `--feat-on` 3, `height` 2, `color` 2, `zIndex` 1, and 6 more CSS
  variables (`--sqm-angle`, `--sqm-land`, `--sqm-img`, `--sqm-cx`, `--sqm-cy`, `--sqm-cw`).
- The Motion tab at lg lists 38 rows on the home page. All 38 read "Custom" today (probe screenshot, 2026-12-14).
- Instant switches use stop pairs: `26.407%` then `26.417%` (`tailwind/mocks.mjs:53`), or `'0%, 49.9%'` then
  `'50%, 100%'` (`tailwind/pages.mjs`, `dl-z`).
- Stops share selectors (`'20%, 33.3%'`), use `from` and `to`, and mix keys: `zIndex` and `"max-height"`.
- Values use `calc()` and `var()`: `dl-a` moves by `calc(var(--dl-rx) * cos(var(--dl-tilt)))`.
- Timing lives in each part's `animation` map. In `tailwind/mocks.mjs:431` the duration is `var(--sqm-dur, 10s)`
  and the delay is a `calc()` over 3 variables.
- Classes carry prefixes: `before:`, `after:`, `motion-safe:`, `motion-reduce:`, and arbitrary variants `[...]:`.
- Scroll rows use `[animation-timeline:view()]` 55 times and named timelines `--split` (6) and `--feat-1` to
  `--feat-4` (1 each) in `src/pages/index.astro`.
- `tailwind/mocks-fade.mjs:526` copies its keyframes into `addBase()` from the same object, so one edit reaches both.

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Recording: select a key point, then every Design bar edit saves into it. The element's classes stay as they are. | Owner pick over Motion tab property tracks. No new editors, so every Design bar field works. |
| 2 | Each keyframe is edited in the file that declares it: a Tailwind part or an `.astro` style block. | Owner pick over moving keyframes into one tab-owned file. Nothing moves between files. |
| 3 | New animations go to `tailwind/motion.mjs` when the site uses `tailwind/` parts. Other sites keep v2's style block. | Follows decision 2 and the landing's no `<style>` rule. |
| 4 | Two stops less than 0.2% apart read as one key point. The segment before it gets "Hold" easing. | Owner. `spin1` shows 4 points instead of 6. |
| 5 | CSS variables are read-only. They keep their exact text and move with their key point. | Owner pick over a raw text editor. |
| 6 | A Design bar edit resolves in the preview: the bridge adds the class, reads the CSS values that changed, then removes the class. | Owner pick over a hand-written field table. Colors save as `rgb()`, which drops a link to a theme color. |
| 7 | Values that cannot glide (`visibility`, `display`, `font-family`) switch halfway between points, the browser default. With Hold they switch at the next point. | **default** |
| 8 | A value with `var()` or `calc()` shows as text and is kept until the user edits it. An edit replaces it with a literal value. | **default** |
| 9 | Timing written as `var()` or `calc()` is read-only. Key points stay editable. | **default**. The landing's `--sqm-seek` scrubbing depends on those variables. |
| 10 | Rows on `before:` and `after:` are timeline-only: retime and ease work, values are read-only. | **default**. The Design bar cannot select a pseudo-element. |
| 11 | A keyframe built by code (a spread, a function call, a template string) stays "Custom" with the reason. | **default** |
| 12 | A keyframe used by several elements shows "Used by N elements". An edit changes all of them. | **default** |
| 13 | Timing of an animation the tab did not write is read-only, literal or not. Key points move inside its span. | **default**. Replaces the literal half of decision 9. Writing `animation` map entries is a follow-up. |
| 14 | A new Hold point writes `animation-timing-function: step-end` on the point before it. Pairs read from code keep their gap. | **default**. One stop per point. `step-end` holds the value to the end of the segment, the same as a pair. |
| 15 | Found keyframes are read from Tailwind parts and the config only. Keyframes in `.astro` style blocks (other than v2's `sq-*`) and CSS files stay "Custom". | **default**. The landing uses parts. A CSS-text diff writer is a follow-up. |
| 16 | An element with several CSS animations edits the first: the element's own before a pseudo-element's. The rest are listed under the row. | **default**. One motion per element, as in v2. One row per animation is a follow-up. |

## 1. Recording

1. Select an element, open Motion, click a key point. Plus adds a point at the playhead.
2. The canvas pauses at that time. The Design bar header reads "Recording point 2 · 1.20s".
3. Every Design bar edit goes into that key point. Canvas drag still sets x and y (v2).
4. Fields show the key point's values. A value the point does not set shows the element's own value, greyed.
5. A section's existing reset removes that section's properties from the key point.
6. Esc, or a click on an empty part of the timeline, ends recording.
7. The ease menu gains "Hold".

## 2. Reading

- The tab finds each keyframe name the element's classes use, through `animate-<name>` in the theme or
  `animate-[<name>_...]` in an arbitrary class.
- It looks the name up in `tailwind/*.mjs`, then in the `.astro` style blocks. When two parts declare the same name,
  the last part in the config wins, matching `Object.assign` in `tailwind.config.mjs`.
- A small object-literal reader parses the keyframe: quoted and bare keys, `from` and `to`, comma selectors, comments.
  It keeps each stop's exact source text. No new dependency: `typescript` is a devDependency only
  (`app/package.json:87`).
- Timing comes from the `animation` map entry or the arbitrary class. A `var()` duration resolves through the
  preview's computed `animation-duration` for display only (decision 9).
- Class prefixes and named timelines are kept as found. v2's own format still reads.

## 3. Saving

- Only the stops that changed are rewritten. Untouched stops, comments and key style keep their bytes.
- A new property uses the key style the keyframe already uses: `zIndex` or `"z-index"`.
- Editing one offset of `'20%, 33.3%'` splits it into two stops. Unedited comma selectors stay joined.
- A Hold point writes its pair back with the same gap it was read with. A new Hold point writes `step-end` (decision 14).
- Offsets write with up to 3 decimals, like the landing's `26.407%`.
- First use of `tailwind/motion.mjs` creates the part and adds its import to the `parts` list in
  `tailwind.config.mjs`. **unverified**: the config shape differs per site, so other shapes fall back to decision 3's
  style block.

## 4. Design bar link

- Write: the bridge resolves a class on a hidden copy of the element, with the animation turned off. A running
  animation overrides class values, so the real element would show no change. The copy sits in the same parent, so
  inherited values match.
- The preview already runs Tailwind in the browser (`app/src/bridge/IFrameBridgeScript.ts:70`), so any class gets
  CSS there. The bridge diffs computed styles with and without the class and saves the changed longhands.
- Read: a key point's CSS shows in the Design bar as Tailwind arbitrary classes, for example `max-height: 28px` as
  `max-h-[28px]`. A new table maps each CSS property to its class prefix, about 45 rows. The codebase has no
  CSS-to-class converter today (search of `app`, `studio`, `desktop`, `mcp`).
- The Design bar reads classes plus `computedStyles` (`ElementDesignPanel.tsx:51`), so it takes the converted list
  with no field changes. **unverified** per field: some fields may read only named classes.
- A property the table lacks stays in the keyframe and shows in the Motion row as "other: <property>".

## 5. Errors

- A part file the reader cannot parse leaves its rows "Custom", with the file and line.
- A class that resolves to no CSS change shows an error under the field. Nothing is saved.
- A file changed on disk since it was read is read again before saving. If that keyframe changed, the edit is
  dropped and the tab shows "Changed outside Starquix, reloaded".
- A shared keyframe shows "Used by N elements" before the first edit (decision 12).

## 6. Tests

- Round trip: reading and saving all 7 landing parts with no edit gives byte-identical files. A fixture copy of
  `tailwind/` holds them.
- Units: Hold pairs at 0.01% and 0.1% gaps, comma selector split, `from` and `to`, mixed key styles, `calc()` values
  kept, the property-to-prefix table in both directions.
- Bridge: resolving `max-h-[28px]` on the hidden copy returns `max-height: 28px` while the real element animates.
- Probe (`desktop/probe`): the landing at lg lists 38 rows. The only "Custom" rows are keyframes built by code. One
  opacity edit changes 1 line in `git diff`.
- Visual: a no-op save leaves a paused screenshot pixel-identical.
