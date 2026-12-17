# Footer: + in the middle; Motion timeline zoom: design

Owner ask (2026-12-17): "plus in the footer must be in the middle, swap it with design. Animation block must have zoom
in zoom out thing like in video editing tools, and if user zoomed in it can go with overflow and user can scroll it
horizontally." Brainstorm drafted by DeepSeek v4-pro, design approved by the owner ("ok"), same day.

## Why

- The + (add component) is the dock's most used action; in the middle of the five buttons it is easiest to reach.
- The Motion tab's timeline always squeezes the whole animation into a fixed 640px strip. Key points 50 ms apart sit a
  few pixels from each other and cannot be placed or told apart. Video editors solve this with zoom and a sideways
  scroll.

## Goals

1. The footer dock reads **AI · Design · + · Motion · Settings** (today AI · + · Design · Motion · Settings).
2. The Motion timeline zooms in and out, on both the **Time** and the **Scroll** axis (owner, 2026-12-17, after
   first asking for Time only: "it must work on scroll"; the trackpad pinch stretches the scale, it does not change the
   timeline's length):
   - −, + and **Fit** buttons in the Motion tab's header row, next to Play.
   - ⌘/Ctrl + mouse wheel, or a trackpad pinch, over the timeline zooms around the pointer: the time under the pointer
     stays under the pointer.
   - Zoom levels: the canvas's levels from 1 up (`1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10`, from `Canvas/zoomMath.ts`).
     1 = Fit = today's view (the whole animation fits). No zooming out past Fit.
   - Zoomed in, the track is wider than the panel: a horizontal scrollbar appears and the user scrolls sideways. The
     element names column stays put.
   - The −/+ buttons keep the playhead in view.
   - Ticks get finer and labels thin out as you zoom, so ticks never crowd and labels never overlap.
3. Dragging key points and bars, and scrubbing the ruler, stay exact at every zoom and scroll position.

## Non-goals

- No control that sets the timeline's length (owner, 2026-12-17: pinch stretches the view only).
- No ⌘0 / ⌘+ / ⌘− keyboard zoom for the timeline: the canvas owns those keys.
- No auto-scroll that follows the playhead during playback.
- No finer snapping than today's 50 ms.
- Zoom is not saved: it resets to Fit when the axis changes (each axis has its own scale) or the tab reopens.

## Anti-goals

- Key points drifting away from their bars, or a drag landing at a different time than the pointer shows.
- The footer growing wider than the window when zoomed (the timeline keeps its 640px / window-width cap).
- ⌘ + wheel over the timeline zooming the whole page or the canvas.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Zoom widens the track: an inner box of `zoom × 100%` width inside a sideways-scrolling box. Every position stays a percentage of the track; pointer maths keeps reading the track's on-screen box. | Smallest change: `pct`, `atOf` and the drag maths are already width-relative and need no change. |
| B | Keep the track 100% wide and map a visible time window (start, end) to it, redrawing on scroll. | Every position, tick and drag needs the window offset; a custom scrollbar; more to get wrong. |

## The how (decided)

- Footer: the + button renders after the Design (`manual`) tab instead of after AI (`Footer.tsx`).
- `MotionTimeline.tsx`: the names column and the track column sit in one vertical scroller; the track column scrolls
  sideways and holds the ruler and the rows in one inner box of `zoom × 100%` width.
- New pure helpers in `motion/timelineZoom.ts`: the zoom ladder step, the tick and label spacing for a zoom, and the
  scroll position that keeps a time at a given spot. Tick spacing picks the finest pair from
  (50/250, 100/500, 250/1000, 500/2000, 1000/5000 ms) whose ticks are ≥ 8px apart and labels ≥ 48px apart; at Fit for a
  3 s timeline that is today's 100 ms ticks with 500 ms labels. Scroll picks from (1/5, 5/25 %) the same way; at Fit
  that is today's 5% ticks with 25% labels, and never finer than 1% (Scroll snaps to 1%).
- The wheel listener is registered non-passive so it can stop the page zoom; it acts only with ⌘/Ctrl held and only
  on either axis.

## Left to the builder

- Button styling within the existing `Button` component (ghost, small, `MinusIcon` / `PlusIcon`, a text "Fit").
- How much of a wheel delta counts as one zoom step (one step per wheel event is fine).
