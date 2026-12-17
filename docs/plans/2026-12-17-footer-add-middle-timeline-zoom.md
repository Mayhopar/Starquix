# Footer + in the middle; Motion timeline zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The footer dock reads AI · Design · + · Motion · Settings, and the Motion tab's Time timeline zooms (−, +, Fit, ⌘/Ctrl+wheel or pinch around the pointer) with a horizontal scroll when zoomed in.

**Architecture:** Zoom widens the track: the ruler and rows sit in one inner box of `zoom × 100%` width inside a sideways-scrolling column, so every position stays a percentage of the track and the pointer maths (`atOf`, drag) keeps reading the track's on-screen box unchanged. Pure helpers in `motion/timelineZoom.ts` hold the zoom ladder, tick spacing and the scroll position that keeps a time in place.

**Tech Stack:** React, TypeScript, Tailwind, Vitest + Testing Library (existing).

**Spec:** `docs/plans/2026-12-17-footer-add-middle-timeline-zoom-design.md`

## Global Constraints

- Footer order exactly: `AI · Design · Add · Motion · Settings` (the + is the "Add component" button).
- Zoom levels: `1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10` — the canvas's `ZOOM_LEVELS` (`app/src/components/Canvas/zoomMath.ts`) from 1 up. 1 = Fit = today's view. Never below 1, never above 10.
- Zoom on both axes (Task 5; Tasks 1–4 built it for Time only, as first asked). Changing the axis resets zoom to 1.
- No keyboard shortcuts for timeline zoom (⌘0/⌘+/⌘− belong to the canvas).
- ⌘/Ctrl + wheel over the timeline zooms and calls `preventDefault()` (no page zoom); a wheel without ⌘/Ctrl scrolls as usual.
- Tick pairs (minor/major ms): `[50,250], [100,500], [250,1000], [500,2000], [1000,5000]`; pick the first with minor ≥ 8px and major ≥ 48px apart; an unmeasured track (0px) uses `[100,500]`; if none fits, `[1000,5000]`.
- Snap stays 50 ms (`snapTo`); the timeline keeps `w-[640px] max-w-[calc(100vw-48px)]`.
- Plain English in every text the user sees.

## Review Focus

1. **A drag or scrub while zoomed and scrolled** lands at the time under the pointer. → Task 3 test `scrubbing while zoomed in maps the pointer through the track's on-screen box`.
2. **Switching to Scroll while zoomed in** shows the whole 0–100% ruler with no zoom controls, and coming back to Time starts at Fit. → Task 3 test `the Scroll axis has no zoom and resets it`.
3. **⌘/Ctrl + wheel** zooms and does not let the event through; a plain wheel does nothing to zoom. → Task 3 test `⌘/Ctrl + wheel zooms; a plain wheel does not`.
4. **Zooming in past the end** (at 10) and out past Fit (at 1): buttons disabled, wheel does nothing. → Task 2 test `stepZoom stays within 1 and 10` and Task 3 test `− is disabled at Fit and + at the deepest zoom`.
5. **A long animation (e.g. 10 s) at Fit** gets sparser ticks, not a solid comb. → Task 2 test `tickSpacing thins ticks for a long timeline`.

---

### Task 1: The + sits in the middle of the footer dock

**Files:**
- Modify: `app/src/components/Footer/Footer.tsx` (the `{tab === 'ai' && showAdd && (` block, ~line 606; the `// canvas: AI · Add · Design · Motion · Settings` comment, ~line 624)
- Test: `app/src/components/Footer/Footer.controlRow.test.tsx` (~line 87)

**Interfaces:** none.

- [ ] **Step 1: Change the order test**

```ts
it('reads [AI · Design · Add · Motion · Settings], the + in the middle (owner 2026-12-17)', () => {
  renderFooter();
  expect(stripItems()).toEqual(['AI', 'Design', 'Add', 'Motion', 'Settings']);
  expect(screen.getByTitle(/^Undo \((⌘|Ctrl\+)Z\)$/)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd app && npx vitest run src/components/Footer/Footer.controlRow.test.tsx`
Expected: FAIL — received `['AI', 'Add', 'Design', 'Motion', 'Settings']`.

- [ ] **Step 3: Render the Add button after the Design tab** — change the condition from `tab === 'ai'` to `tab === 'manual'` and the comment to `AI · Design · Add · Motion · Settings`.

- [ ] **Step 4: Run the footer tests**

Run: `cd app && npx vitest run src/components/Footer`
Expected: PASS (all files).

- [ ] **Step 5: Commit**

```bash
git add -- app/src/components/Footer/Footer.tsx app/src/components/Footer/Footer.controlRow.test.tsx && git commit -m "Footer: the + sits in the middle, after Design" -- app/src/components/Footer/Footer.tsx app/src/components/Footer/Footer.controlRow.test.tsx
```

---

### Task 2: Zoom helpers

**Files:**
- Create: `app/src/components/Footer/motion/timelineZoom.ts`
- Test: `app/src/components/Footer/motion/timelineZoom.test.ts`

**Interfaces:**
- Consumes: `ZOOM_LEVELS` from `app/src/components/Canvas/zoomMath.ts`.
- Produces:
  - `TIMELINE_ZOOMS: readonly number[]` = `ZOOM_LEVELS.filter(z => z >= 1)`
  - `stepZoom(zoom: number, dir: 1 | -1): number` — the next level up or down; stays within `TIMELINE_ZOOMS[0]` and its last entry
  - `tickSpacing(totalMs: number, trackPx: number): { minor: number; major: number }`
  - `scrollToKeep(at: number, total: number, trackPx: number, viewportX: number, viewportPx: number): number` — the `scrollLeft` that puts time `at` at `viewportX` px from the viewport's left edge, clamped to `[0, max(0, trackPx - viewportPx)]`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest';
import { TIMELINE_ZOOMS, scrollToKeep, stepZoom, tickSpacing } from './timelineZoom';

describe('timeline zoom', () => {
  it('uses the canvas levels from 1 up', () => expect(TIMELINE_ZOOMS).toEqual([1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10]));
  it('stepZoom stays within 1 and 10', () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1.25, -1)).toBe(1);
    expect(stepZoom(1, -1)).toBe(1);
    expect(stepZoom(10, 1)).toBe(10);
    expect(stepZoom(2.5, 1)).toBe(3); // between levels: the next one up
    expect(stepZoom(2.5, -1)).toBe(2);
  });
  it("tickSpacing at Fit for a 3 s timeline on today's 528px track is today's 100/500 ms", () =>
    expect(tickSpacing(3000, 528)).toEqual({ minor: 100, major: 500 }));
  it('tickSpacing gets finer when zoomed in', () => expect(tickSpacing(3000, 528 * 4)).toEqual({ minor: 50, major: 250 }));
  it('tickSpacing thins ticks for a long timeline', () => expect(tickSpacing(10000, 528)).toEqual({ minor: 250, major: 1000 }));
  it('tickSpacing: an unmeasured track uses 100/500, nothing fitting uses 1000/5000', () => {
    expect(tickSpacing(3000, 0)).toEqual({ minor: 100, major: 500 });
    expect(tickSpacing(600000, 300)).toEqual({ minor: 1000, major: 5000 });
  });
  it('scrollToKeep puts a time at a spot in the viewport, clamped to the track', () => {
    expect(scrollToKeep(1500, 3000, 2000, 250, 500)).toBe(750); // 1500 ms is at 1000px; 1000 - 250
    expect(scrollToKeep(0, 3000, 2000, 250, 500)).toBe(0); // never before the start
    expect(scrollToKeep(3000, 3000, 2000, 0, 500)).toBe(1500); // never past the end (2000 - 500)
    expect(scrollToKeep(1500, 3000, 400, 100, 500)).toBe(0); // a track narrower than the viewport does not scroll
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd app && npx vitest run src/components/Footer/motion/timelineZoom.test.ts`
Expected: FAIL — cannot resolve `./timelineZoom`.

- [ ] **Step 3: Implement `app/src/components/Footer/motion/timelineZoom.ts`** with the signatures above and the tick pairs from Global Constraints.

- [ ] **Step 4: Run them to see them pass**

Run: `cd app && npx vitest run src/components/Footer/motion/timelineZoom.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/components/Footer/motion/timelineZoom.ts app/src/components/Footer/motion/timelineZoom.test.ts && git commit -m "Motion timeline: zoom helpers (levels, tick spacing, keep a time in view)" -- app/src/components/Footer/motion/timelineZoom.ts app/src/components/Footer/motion/timelineZoom.test.ts
```

---

### Task 3: Zoom in the Motion timeline

**Files:**
- Modify: `app/src/components/Footer/motion/MotionTimeline.tsx`
- Test: `app/src/components/Footer/motion/MotionTimeline.test.tsx` (add a `describe('zoom', …)` block; it reuses the file's existing `beforeEach`, which mocks every element's `getBoundingClientRect` as `{ left: 0, width: 1000 }`)

**Interfaces:**
- Consumes: Task 2's `TIMELINE_ZOOMS`, `stepZoom`, `tickSpacing`, `scrollToKeep`; `MinusIcon`, `PlusIcon` from `@/assets/icons`.
- Produces (test ids later work relies on): `motion-zoom-out` (− button, `aria-label="Zoom out"`), `motion-zoom-in` (+ button, `aria-label="Zoom in"`), `motion-zoom-fit` (text button "Fit", `aria-label="Zoom to fit"`), `motion-scroller` (the sideways-scrolling column), `motion-track` (the inner box whose inline `style.width` is `${zoom * 100}%`).

Layout to build: the names column (112px) and the track column sit side by side in the existing vertical scroller (`max-h-56 overflow-y-auto`). The track column is `motion-scroller` (`overflow-x-auto`, `min-w-0`); inside it, `motion-track` (`relative`, width `${zoom * 100}%`) holds the ruler (`motion-ruler`, keeps its `ref={track}`) and the row tracks. The names stay in their own column, one name button per row, row heights unchanged (ruler h-6, rows h-7) so names and tracks line up.

- [ ] **Step 1: Write the failing tests**

```ts
describe('zoom', () => {
  it('+ widens the track by one level, Fit puts it back', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('150%');
    fireEvent.click(screen.getByTestId('motion-zoom-out'));
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    fireEvent.click(screen.getByTestId('motion-zoom-fit'));
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  });
  it('− is disabled at Fit and + at the deepest zoom', async () => {
    render(<MotionTimeline />); await ready();
    expect(screen.getByTestId('motion-zoom-out')).toBeDisabled();
    for (let i = 0; i < 12; i++) fireEvent.click(screen.getByTestId('motion-zoom-in'));
    expect(screen.getByTestId('motion-track').style.width).toBe('1000%');
    expect(screen.getByTestId('motion-zoom-in')).toBeDisabled();
  });
  it('⌘/Ctrl + wheel zooms; a plain wheel does not', async () => {
    render(<MotionTimeline />); await ready();
    const scroller = screen.getByTestId('motion-scroller');
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    scroller.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    const zoomIn = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 300, bubbles: true, cancelable: true });
    act(() => { scroller.dispatchEvent(zoomIn); });
    expect(zoomIn.defaultPrevented).toBe(true);
    expect(screen.getByTestId('motion-track').style.width).toBe('125%');
    act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, metaKey: true, bubbles: true, cancelable: true })); });
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  });
  it('the Scroll axis has no zoom and resets it', async () => {
    render(<MotionTimeline />); await ready();
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    fireEvent.click(screen.getByText('Scroll'));
    expect(screen.queryByTestId('motion-zoom-in')).toBeNull();
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
    fireEvent.click(screen.getByText('Time'));
    expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  });
  it("scrubbing while zoomed in maps the pointer through the track's on-screen box", async () => {
    render(<MotionTimeline />); await ready();
    fireEvent.click(screen.getByTestId('motion-zoom-in'));
    // A zoomed track scrolled 500px to the left: its box starts at -500 and is 2000px wide.
    vi.spyOn(screen.getByTestId('motion-ruler'), 'getBoundingClientRect').mockReturnValue({ left: -500, width: 2000, right: 1500, top: 0, bottom: 24, height: 24, x: -500, y: 0, toJSON() {} } as DOMRect);
    fireEvent.pointerDown(screen.getByTestId('motion-ruler'), { clientX: 500, pointerId: 1 });
    // (500 + 500) / 2000 of 3000 ms = 1500 ms; the header shows the playhead as "<at> / <total>".
    expect(screen.getByText('1.50s / 3.00s')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd app && npx vitest run src/components/Footer/motion/MotionTimeline.test.tsx -t zoom`
Expected: FAIL — `motion-track` / `motion-zoom-in` not found.

- [ ] **Step 3: Implement in `MotionTimeline.tsx`**

- `const [zoom, setZoom] = useState(1)`; the axis `onChange` also calls `setZoom(1)`; `const z = ui.axis === 'time' ? zoom : 1` drives the track width.
- Header row (after the Play button, Time axis only): `−` (`MinusIcon`, disabled at `TIMELINE_ZOOMS[0]`), `+` (`PlusIcon`, disabled at the last level), `Fit` (disabled at 1). Ghost, `size="sm"`, `iconOnly` for −/+.
- −/+ keep the playhead in view: before changing zoom, read `scroller.scrollLeft` and `scroller.clientWidth`; the playhead's current x in the viewport is `at / total * oldTrackPx - scrollLeft`; anchor there if it is within `[0, clientWidth]`, else at `clientWidth / 2`; after the new width renders (`useLayoutEffect` on zoom), set `scrollLeft = scrollToKeep(at, total, newTrackPx, anchorX, clientWidth)` where `trackPx = clientWidth * zoom`.
- ⌘/Ctrl + wheel: a `wheel` listener on `motion-scroller` added in `useEffect` with `{ passive: false }`; ignored unless `e.ctrlKey || e.metaKey` and the axis is Time; then `preventDefault()`, `stepZoom(zoom, e.deltaY < 0 ? 1 : -1)`, anchored at the pointer: `anchorX = e.clientX - scroller.getBoundingClientRect().left`, the anchored time from the current track box, and the same `scrollToKeep` after render. Read the current zoom through a ref inside the listener so it is not stale.
- Ticks on Time: `const { minor, major } = tickSpacing(total, scrollerWidth * z)` where `scrollerWidth` is the scroller's `clientWidth` (0 in jsdom → 100/500); ticks every `minor`, major (labelled) when `v % major === 0`. Scroll axis ticks unchanged.
- `pct`, `atOf`, `grab`, `move`, `drop` stay as they are: they are already relative to the track's on-screen box.

- [ ] **Step 4: Run the Motion and Footer tests**

Run: `cd app && npx vitest run src/components/Footer`
Expected: PASS (existing timeline tests included).

- [ ] **Step 5: Full checks**

Run: `cd app && npx tsc --noEmit -p tsconfig.json && npm run -s lint:ui-consistency && npm run -s test:run`
Expected: tsc clean; `✓ ui-consistency OK`; all test files pass.

- [ ] **Step 6: Commit**

```bash
git add -- app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx && git commit -m "Motion timeline: zoom in and out on Time, scroll sideways when zoomed" -- app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx
```

---

### Task 4: Check it in the app

- [ ] **Step 1:** Run the desktop app on this branch. Footer reads AI · Design · + · Motion · Settings.
- [ ] **Step 2:** Motion tab, Time: + zooms, a scrollbar appears, the playhead stays in view; ⌘ + wheel / pinch zooms around the pointer; Fit returns; dragging a key point while zoomed and scrolled lands where the pointer is.
- [ ] **Step 3:** Scroll axis: no zoom controls, whole 0–100% ruler.
- [ ] **Step 4:** ⌘ + wheel over the timeline does not zoom the page or the canvas.

---

### Task 5: Zoom on the Scroll axis too

Owner, 2026-12-17, after Tasks 1–4: "it must work on scroll". Pinch stretches the view; the timeline's length does not change.

**Files:**
- Modify: `app/src/components/Footer/motion/timelineZoom.ts`, `app/src/components/Footer/motion/MotionTimeline.tsx`
- Test: `app/src/components/Footer/motion/timelineZoom.test.ts`, `app/src/components/Footer/motion/MotionTimeline.test.tsx`

**Interfaces:**
- Changes: `tickSpacing(totalMs, trackPx)` becomes `tickSpacing(total: number, trackPx: number, axis: MotionAxis = 'time'): { minor: number; major: number }` (`MotionAxis` from `./motionKeyframes`). Time: unchanged (pairs, 100/500 unmeasured, 1000/5000 when none fits). Scroll: pairs `[1,5], [5,25]` (percent); unmeasured track or none fitting → `{ minor: 5, major: 25 }`. Same thresholds (minor ≥ 8px, major ≥ 48px).
- `timeTicks(total, minor, major)` is used for both axes (Scroll: `total` = 100).

- [ ] **Step 1: Write the failing tests**

```ts
// timelineZoom.test.ts
it("tickSpacing on Scroll: today's 5/25 % at Fit, 1/5 % zoomed in, never finer", () => {
  expect(tickSpacing(100, 520, 'scroll')).toEqual({ minor: 5, major: 25 });
  expect(tickSpacing(100, 1040, 'scroll')).toEqual({ minor: 1, major: 5 });
  expect(tickSpacing(100, 5200, 'scroll')).toEqual({ minor: 1, major: 5 });
  expect(tickSpacing(100, 0, 'scroll')).toEqual({ minor: 5, major: 25 });
});
```

```ts
// MotionTimeline.test.tsx, describe('zoom'): replace 'the Scroll axis has no zoom and resets it' with:
it('zooms on Scroll too; switching axis resets zoom to Fit', async () => {
  render(<MotionTimeline />); await ready();
  fireEvent.click(screen.getByTestId('motion-zoom-in'));
  expect(screen.getByTestId('motion-track').style.width).toBe('125%');
  fireEvent.click(screen.getByText('Scroll'));
  expect(screen.getByTestId('motion-track').style.width).toBe('100%');
  fireEvent.click(screen.getByTestId('motion-zoom-in'));
  expect(screen.getByTestId('motion-track').style.width).toBe('125%');
  const scroller = screen.getByTestId('motion-scroller');
  act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })); });
  expect(screen.getByTestId('motion-track').style.width).toBe('150%');
  fireEvent.click(screen.getByText('Time'));
  expect(screen.getByTestId('motion-track').style.width).toBe('100%');
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd app && npx vitest run src/components/Footer/motion/timelineZoom.test.ts src/components/Footer/motion/MotionTimeline.test.tsx -t "Scroll"`
Expected: FAIL — `motion-zoom-in` not found on Scroll; `tickSpacing(…, 'scroll')` returns Time pairs.

- [ ] **Step 3: Implement** — remove every `ui.axis === 'time'` condition from the zoom controls, `z`, and the wheel listener (both axes zoom); Scroll ticks come from `timeTicks(100, …tickSpacing(100, scrollerWidth * z, 'scroll'))`; the axis change still resets zoom to 1 (keep both the `onChange` reset and the effect).

- [ ] **Step 4: Run the Footer tests, then the full checks**

Run: `cd app && npx vitest run src/components/Footer && npx tsc --noEmit -p tsconfig.json && npm run -s lint:ui-consistency && npm run -s test:run`
Expected: all pass; tsc clean; `✓ ui-consistency OK`.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/components/Footer/motion/timelineZoom.ts app/src/components/Footer/motion/timelineZoom.test.ts app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx && git commit -m "Motion timeline: zoom on the Scroll axis too" -- app/src/components/Footer/motion/timelineZoom.ts app/src/components/Footer/motion/timelineZoom.test.ts app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx
```

- [ ] **Step 6: Check in the app** — on a project with scroll animations: −, + and Fit show on Scroll, pinch and ⌘ + wheel zoom around the pointer, ticks reach 1% with 5% labels when zoomed in, Fit shows today's 0–100% ruler.
