# Motion tab Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A Motion tab in the footer bar that gives the selected element an entrance animation (page load or scroll into
view) as Tailwind classes, with Play and a start-to-end slider in the canvas.

**Architecture:** Pure class read/write in `components/Footer/motion/motionClasses.ts`; the panel writes through
`useClassStore().setClasses` (the Classes tab's path: one undo step, durable). The project gets `tailwindcss-animate`
once through a new `/__sq/local/motion-setup` route. The canvas previews with the Web Animations API through a new
`MOTION_PREVIEW` bridge message, so Play works before the project's CSS has the new classes.

**Tech Stack:** React, Vitest, the iframe bridge (plain JS in TS template strings), Tailwind 3 + `tailwindcss-animate@1.0.7`.

Design: `2026-12-13-motion-tab-design.md`. One change from it: the line carries `animate-in … motion-reduce:animate-none`
instead of `motion-safe:animate-in`. Reason: Tailwind emits the `motion-safe:` rule after `fade-in`, and `.animate-in`
resets `--tw-enter-opacity: initial` (`tailwindcss-animate/index.js:17`), so fade, slide and zoom would do nothing.

---

### Task 1: Shared runtime ships `tailwindcss-animate`

**Files:** Modify `desktop/runtime/package.json`, `desktop/runtime/package-lock.json`.

1. Add `"tailwindcss-animate": "^1.0.7"` to `dependencies`.
2. `cd desktop/runtime && npm install --package-lock-only --ignore-scripts` and check the lock names `tailwindcss-animate`.
3. Commit.

### Task 2: Class model (pure)

**Files:** Create `app/src/components/Footer/motion/motionClasses.ts`, test `motionClasses.test.ts` beside it.

- `readMotion(classes) → { state: MotionState, custom: string[] }`, `writeMotion(classes, state) → string`,
  `previewKeyframe(state) → { from, duration, delay, easing }`.
- Owned tokens (unprefixed only): `animate-in`, `motion-reduce:animate-none`, `fill-mode-both`, `fade-in[-n]`,
  `slide-in-from-{top,bottom,left,right}[-k]`, `zoom-in[-n]`, `[--tw-enter-blur:Npx]`, `[animation-timeline:view()]`,
  `[animation-range:entry]`, and `duration-N`, `delay-N`, `ease-*` while a trigger is on.
- Custom: any other `animate-*`, `[animation…:…]`, or a variant-prefixed owned token (`md:animate-in`).
- None removes owned tokens; it keeps `duration/delay/ease` when the element has a `transition*` class.
- Tests: round trip for load and scroll; None; custom detection; transition keep; preview keyframe numbers.

### Task 3: Project setup route

**Files:** Modify `preview-template/src/plugins/sq-project-fs.js` (add `ensureMotionPlugin`),
`preview-template/src/plugins/sq-project-fs-routes.js` (route `motion-setup`). Test
`app/src/vite-plugin/__tests__/motion-setup-route.test.ts`.

- Finds `tailwind.config.{mjs,js,cjs,ts}`. Already mentions `tailwindcss-animate` → `ready`, no writes.
- Refuses (422 + the lines to add by hand) when the plugin does not resolve from the project, the config is neither
  `export default` nor `module.exports`, or `plugins` exists in a form other than one `plugins: [`.
- Adds `import sqAnimate from 'tailwindcss-animate'` (or `require`) plus a `sqMotion` wrapper that adds
  `filter: blur(var(--tw-enter-blur, 0))` to the plugin's `enter` keyframe, then `sqMotion` into `plugins`.
- Adds the dependency to `package.json` (keeps its indent). Journals both files.
- Tests: template config edited and importable shape; idempotent; `plugins: parts.flatMap(...)` refused; CJS edited.

### Task 4: Bridge `MOTION_PREVIEW` and the design-mode hold

**Files:** Modify `app/src/bridge/parts/styles.ts`, a new handler in `app/src/bridge/parts/geometry.ts`,
`parts/messaging.ts` (register), `bridge/types.ts`, `components/Canvas/ViewportFrame.tsx` (`SIMPLE_FORWARDS`:
`SYNC_MOTION_PREVIEW → MOTION_PREVIEW`), `bridge/__tests__/sender-handler-parity.test.ts` if it needs the type.

- Design mode CSS adds `[class~="animate-in"]{animation:none!important}`: elements sit at their end state.
- `MOTION_PREVIEW { key, action: 'play'|'seek'|'stop', from, duration, delay, easing, progress }`: cancels the last
  preview animation; `play` runs `el.animate([{offset:0,...from}], {duration, delay, easing, fill:'both'})` and cancels
  it on finish; `seek` pauses at `progress`.
- Test in `bridge/parts/__tests__/motion-preview.test.ts` with a stubbed `Element.prototype.animate`.

### Task 5: Motion tab in the Footer

**Files:** Modify `components/Footer/Footer.tsx`; create `components/Footer/motion/MotionPanel.tsx` + test.

- `FooterTab` gains `'motion'`; `SEGMENT_TABS` gets `{ tab: 'motion', title: 'Motion', icon: MotionIcon }` after
  Design; hidden without a canvas like Design (`stripTabs`, `panelVisibleIn`).
- Panel: nothing selected → animated elements on the page (scan), click selects. Custom → class list + "Open preview".
  Else trigger select, start-state fields, timing (hidden for scroll), Play, slider, notes (own transform,
  transition). First trigger on → `POST /__sq/local/motion-setup`; refusal → message + lines + Copy.
- Writes: `setClasses(key, writeMotion(fresh, state))`, fresh = `getStoredClasses(key) ?? scan ?? selection`.
- Every change replays; slider posts `seek`.
- Update Footer tests that list the strip's tabs.

### Task 6: Agent guide, snapshot, gates, real app

- One paragraph on Motion classes where agents read class guidance.
- `node scripts/build-snapshot.js` (preview-template changed).
- Gates: `npx vitest run` vs the baseline, `npx tsc --noEmit -p app`, `npm run lint:*` in `app`.
- Run the Electron app (`env -u ELECTRON_RUN_AS_NODE`), check Play, slider, ▶ preview, the written classes and config.

## Found in the real app (Playwright probe, isolated instance)

- The config edit restarts the site's Astro server, which reloads the canvas. A class write in flight then was lost
  (1 of 2 runs). Order now: setup dry run (a refusal writes nothing), class write awaited until durable, real setup.
  A setup that fails after a passing dry run leaves the classes in place with the error and the lines to copy.
- The selection box kept the start position of a played slide. The bridge now re-measures rects when a preview
  finishes, seeks or stops.
- Still open: an edit made during the 1 to 3 s restart after the first setup can hit the same window. Every
  Starquix edit shares this; not Motion-specific.

## Redesign after Figma Motion (owner: "make it like Figma Motion")

- Right panel: an "Animations" section after Effects (DesignBar/blocks/AnimationsBlock.tsx). "+" adds Fade + Move,
  then stacks Scale or Blur from a menu. Each effect is a row with its value and "−". Plays, Timing (duration,
  delay) and Easing are shared rows: the effects compile to ONE tailwindcss-animate animation, so per-effect timing
  (Figma's) is impossible.
- Easing names follow Figma: Linear, Ease in, Ease out, Ease in and out, and the three back curves as arbitrary
  `ease-[cubic-bezier(…)]` classes. Figma's springs are left out: CSS has no spring timing function.
- Footer Motion tab: a timeline (Footer/motion/MotionTimeline.tsx). One row per animated element, a bar from delay
  to delay + duration, drag to move the delay, drag the right edge for the duration, both snapped to Tailwind's
  scale. The ruler scrubs every element; Play all runs them together. Scroll and custom entrances show as full bars.
- The bridge keeps one preview per element (it was one per frame), so the timeline plays and scrubs many at once.
