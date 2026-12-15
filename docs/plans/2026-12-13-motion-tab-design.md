# Motion tab: start and end states (design)

Goal: users add entrance animations to elements in the canvas, and see how animations look while they edit. Today
Starquix has no animation tools. The starquix.app home page animation (`src/components/EditorMock.astro` and the split
section in `src/pages/index.astro`) is hand-coded and cannot be shown or edited in the editor.

Status: agreed with the owner 2026-12-13 (brainstorm). Not built. Items marked **unverified** need a check before they
are built on.

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Start and end states (the Framer model). v1 has two states. Middle steps come later. | Owner pick over presets (Elementor, Wix), a keyframe timeline (Webflow) and code passthrough. |
| 2 | A Motion tab in the footer bar, after Design. | Owner. |
| 3 | Triggers: page load and scroll into view. No hover in v1. | Both run on CSS alone. Hover needs a second start state. |
| 4 | Scroll into view is scroll-linked (`animation-timeline: view()`). Progress follows the reader's scroll and reverses on scroll up. | Owner pick over a timed play-once, which needs an IntersectionObserver script on every page. The landing page also runs without JS. |
| 5 | Motion is Tailwind classes on the element's line, with the `tailwindcss-animate` / `tw-animate-css` class names. | Owner: "Tailwind as much as possible". One-line diffs. Agents already write these names in shadcn projects. |
| 6 | Tailwind 3 projects use the `tailwindcss-animate@1.0.7` plugin. Tailwind 4 projects use `tw-animate-css`. | All 23 local projects, `preview-template` and the landing site are on Tailwind 3.4 (checked 2026-12-13). `tw-animate-css` 1.4.0 is Tailwind 4 only. Both MIT. |
| 7 | Start-state controls: fade, slide (4 directions plus distance), zoom, blur. Timing: duration, delay, easing. No spin. | Owner. |
| 8 | Canvas: end state while editing, a Play button, replay on every change, a start-to-end slider. | Owner. The slider becomes the timeline when middle steps arrive. |

## What gets written

### Once per project, on first use of Motion

- `tailwindcss-animate@1.0.7` goes into `package.json` and is installed.
- `tailwind.config` gets the plugin in `plugins`, and a `theme.extend.keyframes.enter` override that adds
  `filter: blur(var(--tw-enter-blur, 0))` and keeps the plugin's `opacity` and `transform` lines
  (`tailwindcss-animate/index.js:170`). The result matches the `enter` keyframe in `tw-animate-css`, so the blur class
  works on Tailwind 3 and 4.
- Tailwind 4: `@import "tw-animate-css";` in the project's global CSS. **Unverified**: how Starquix finds that file in
  an imported Tailwind 4 project.

### On the element's line

```
motion-safe:animate-in fill-mode-both fade-in slide-in-from-bottom-6 zoom-in-95 [--tw-enter-blur:8px] duration-700 delay-150 ease-out
```

| Control | Class |
|---|---|
| Trigger: page load | `motion-safe:animate-in fill-mode-both` |
| Trigger: scroll into view | the load classes plus `[animation-timeline:view()] [animation-range:entry]` |
| Fade (start opacity) | `fade-in` (0) or `fade-in-{n}` |
| Slide | `slide-in-from-{top,bottom,left,right}-{spacing}` |
| Zoom (start scale) | `zoom-in` (0) or `zoom-in-{n}` |
| Blur (start blur) | `[--tw-enter-blur:{n}px]` |
| Duration, delay, easing | `duration-{ms}`, `delay-{ms}`, `ease-{linear,in,out,in-out}` |
| None | removes every class above, one undo step |

Rules:

- `fill-mode-both` stops a delayed element from showing its end state before it starts.
- Only `animate-in` carries `motion-safe:`. The other classes only set variables and do nothing without it. People
  with reduced motion on see the end state.
- `animate-in` sets `animation-name`, not the `animation` shorthand (`tailwindcss-animate/index.js:15`), so it does not
  reset `animation-timeline`.
- The panel hides duration and delay for the scroll trigger, and switching to scroll removes `delay-*`.
  **Unverified**: how Chromium treats a time `animation-duration` under `view()`.
- v1 writes no breakpoint prefixes.
- Classes the tab cannot map back to a control (`animate-split-box`, `animate-[…]`, `[animation-*:…]`, `md:animate-in`)
  make the element "Custom, from code". The tab never rewrites them.

## The Motion tab

Footer bar: Home | AI · Terminal · Add · Design · **Motion** · Settings | ▶ (today's bar:
`Footer.controlRow.test.tsx:2`). Motion hides without a canvas, the same as Design.

Panel for the selected element, top to bottom:

1. Trigger: None, Page load, Scroll into view.
2. Start state: fade (opacity %), slide (direction, distance), zoom (%), blur (px).
3. Timing: duration, delay, easing. Hidden for scroll.
4. Play button, and a slider from start to end.

With nothing selected, the panel lists the page's animated elements. Clicking one selects it.

A "Custom, from code" element shows its class names, a Play button and, for plain CSS animations, the slider.

## The canvas

- While editing, Motion animations hold at the end state, so every element stays visible and selectable. The bridge
  already reads `document.getAnimations()` (`bridge/parts/scanning.ts:923`).
- Play runs the selected element's animation once on a clock, for both triggers.
- Changing any value in the tab replays it.
- The slider pauses the animation at the chosen point.
- The ▶ preview runs the real triggers with real scrolling.
- "Custom, from code": Play opens the ▶ preview scrolled to the element. The slider works only on plain CSS
  animations. `EditorMock`'s container-query switches probably do not follow it.
- **Unverified**: the landing animation looks wrong in the canvas because scroll timelines do not move there. Confirm
  by opening the landing site in the canvas before building the custom-code path.

## Failure cases

| Case | What happens |
|---|---|
| Plugin install fails (offline) | Tab says "Adding animations needs the internet once" with Retry. No classes are written until the plugin is in, because they would do nothing. |
| `tailwind.config` Starquix cannot edit (the landing site's `plugins: parts.flatMap(...)`) | Tab shows the one line to add, with Copy. |
| Element has its own transform (`-translate-x-1/2`) | The `enter` keyframe replaces it at the start, so the start position is off. Tab shows a warning on that element. |
| Element has `transition-*` classes | Tab notes that `duration-*` and `delay-*` also set the transition timing. |
| Element deleted | Its classes go with it. Nothing is left in other files. |
| Firefox | Ignores `animation-timeline`, so a scroll animation plays on page load instead. |
| Every change in the tab | One undo step. |

## Agents

One paragraph in the agent guide lists the classes above. No new MCP tool: agents edit classes with the existing tools,
and the tab reads what they write.

## Tests

- Unit: classes to panel state and back give the same classes. Unknown and `md:` classes become "Custom, from code".
- Unit: the config writer adds the plugin to `preview-template/tailwind.config` and refuses the landing site's config.
- Real app: a new project with one load animation and one scroll animation, checked in the canvas (end state, Play,
  slider), in ▶ preview, and in a Firefox build of the site.

## Later: middle steps

- Elements with middle steps get a named keyframe in a Tailwind config part and one `animate-{name}` class. The
  landing split section is the model (`tailwind/pages.mjs:23-36` in the landing site).
- The tab then reads two formats. The slider becomes a timeline with step markers.
- Hover as a trigger comes with a second start state.

## Ruled out

- Named keyframes per animation in v1: two files per change, and keyframes left behind when an element is deleted.
- `data-motion` plus a script (the Webflow and AOS approach): every site ships JavaScript.
- `tw-animate-css` everywhere: Tailwind 4 only.
- A Starquix plugin file (`tailwind/motion.mjs`): needs `matchUtilities`, which the landing config forbids
  ("never addUtilities", line 4).
- Moving every project to Tailwind 4 first: 23 projects and the template.
- A timed play-once on scroll: needs JavaScript.
