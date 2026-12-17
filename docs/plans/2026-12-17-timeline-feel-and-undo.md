# Timeline feel and undo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Key-point moves on keyframes outside `src/` are undoable; the timeline pinch is smooth; its sideways scrollbar is visible.

**Architecture:** A new structural undo op `raw-file` (whole-file bytes, before/after) recorded by `rewriteLocalFile`'s outside-`src/` branch through the claimed snapshot and replayed by `UndoContext` without the durable journal. The timeline becomes one scroll box with a sticky names column; wheel zoom becomes continuous (canvas factor, one update per animation frame).

**Tech Stack:** React 19, TypeScript, Vitest + Testing Library (jsdom), Tailwind.

**Spec:** `docs/plans/2026-12-17-timeline-feel-and-undo-design.md`

## Global Constraints

- Zoom range 1×–10×; −/+ step through 1, 1.25, 1.5, 2, 3, 4, 5, 6, 8, 10 (`stepZoom`); Fit = 1.
- Wheel/pinch factor: the canvas's `wheelZoomFactor(deltaY)` from `@/components/Canvas/zoomMath`; ⌘/Ctrl required; `preventDefault()` only then.
- Names column width stays 112px; the timeline box stays `max-h-56`.
- A stale undo/redo step throws `Source changed before acceptance: <file>` so the existing `refuseReplay` removes it.
- Keep test ids: `motion-timeline`, `motion-scroller`, `motion-track`, `motion-ruler`, `motion-zoom-in/out/fit`, `motion-row-*`, `motion-bar-*`, `motion-point-*`.
- Plain English in UI copy and comments.

## Review Focus

- Undo after an edit to a file outside `src/` that changed again since (the AI, a terminal): no write, step removed, toast — Task 1 test.
- A write outside `src/` that changes nothing must not add an undo step — Task 1 test.
- Key-point drag while zoomed and scrolled sideways must still land under the pointer (pointer maths reads the track's box) — Task 2 test.
- Pointer anchor with the names column inside the scroll box: the time under the pointer stays put — Task 2 test (x offset 112).
- Many tiny pinch events must move the zoom a little each frame, never jump a ladder level — Task 3 test.

---

### Task 1: Undo for file writes outside src/

**Files:**
- Modify: `app/src/utils/localElementSource.ts`, `app/src/store/structuralUndo.ts`, `app/src/context/UndoContext.tsx`, `app/src/components/Footer/motion/useMotion.ts`
- Test: `app/src/utils/__tests__/rewriteLocalFileOutsideSrc.test.ts`, Create `app/src/context/__tests__/UndoContext.rawFile.test.tsx`

**Interfaces:**
- Produces: `FileWriteSnapshot` gains `rawFile?(change: { file: string; before: string | null; after: string }): void`.
- Produces: `StructuralOp` member `{ kind: 'raw-file'; file: string; expect: string; content: string }` (replay: the file must hold `expect`, then gets `content`).
- Produces: `export async function replayRawFiles(ops: Extract<StructuralOp, { kind: 'raw-file' }>[]): Promise<void>` in `structuralUndo.ts`: per op `readLocalFileOrNull(op.file)`; `!== op.expect` → throw `new Error(\`Source changed before acceptance: ${op.file}\`)`; else `writeLocalFile(op.file, op.content)`; after all, `window.dispatchEvent(new CustomEvent('sq:raw-file-changed', { detail: { files } }))`.
- Produces: window event `sq:raw-file-changed` (`detail.files: string[]`).

- [ ] **Step 1: Write the failing tests**

In `rewriteLocalFileOutsideSrc.test.ts` (same mocks as the file):
```ts
it('reports the before and after bytes to the snapshot', async () => {
  localFetch.mockImplementation(async (url: string) => String(url).includes('write-file') ? { ok: true } : reply('old'));
  const rawFile = vi.fn();
  await rewriteLocalFile('tailwind.config.mjs', () => 'new', { commit: vi.fn(), rawFile });
  expect(writes()).toHaveLength(1);
  expect(rawFile).toHaveBeenCalledWith({ file: 'tailwind.config.mjs', before: 'old', after: 'new' });
});
it('writes nothing and reports nothing when the bytes do not change', async () => {
  localFetch.mockImplementation(async () => reply('same'));
  const rawFile = vi.fn();
  expect(await rewriteLocalFile('tailwind.config.mjs', () => 'same', { commit: vi.fn(), rawFile })).toEqual({ created: false, changed: false });
  expect(writes()).toHaveLength(0);
  expect(rawFile).not.toHaveBeenCalled();
});
```
New `UndoContext.rawFile.test.tsx`: set up `UndoProvider` like `UndoContext.structural.test.tsx` does (doc, toast mock, `useEditorDoc` mock); mock `@/utils/localElementSource` with an in-memory `disk: Map<string,string>` behind `readLocalFileOrNull` / `writeLocalFile`. Tests:
- `'⌘Z puts the file back and ⇧⌘Z writes it again'`: `disk.set(F,'B')`; `takeSnapshot(); claimSnapshot()!.rawFile!({ file: F, before: 'A', after: 'B' })` → `canUndo` true; `await undo()` → `disk.get(F) === 'A'`; `await redo()` → `'B'`.
- `'a file that changed since: nothing is written and the step is removed'`: as above then `disk.set(F,'C')`; `await undo()` → `disk.get(F) === 'C'`, `toast.error` called with a string containing `the step was removed`, `canUndo` false.
- `'a file that did not exist gets no undo step'`: `rawFile({ file: F, before: null, after: 'B' })` → `canUndo` false.
- `'the Motion timeline hears about a replay'`: a `sq:raw-file-changed` listener receives `detail.files` `[F]` after `undo()`.

- [ ] **Step 2: Run them to see them fail**

Run: `cd app && npx vitest run src/utils/__tests__/rewriteLocalFileOutsideSrc.test.ts src/context/__tests__/UndoContext.rawFile.test.tsx`
Expected: FAIL (`rawFile` never called; `claimSnapshot()!.rawFile` undefined).

- [ ] **Step 3: Implement**

- `rewriteLocalFile` outside-`src/`/no-project branch: read (`readLocalFileOrNull`), compute, if unchanged return `{ created: false, changed: false }`, else raw write, then `snapshot?.rawFile?.({ file, before, after })`, return `{ created: before === null, changed: true }`.
- `claimSnapshot()` result gains `rawFile(change)`: `before === null` → nothing; else `pushStructuralUndo({ structuralOp: { forward: [{ kind: 'raw-file', file, expect: before, content: after }], inverse: [{ kind: 'raw-file', file, expect: after, content: before }] } })`.
- `beginStructuralReplay`: when every op of the direction is `raw-file`, run `replayRawFiles(ops)` instead of `acceptStructuralReplay` (no flush), then the same stack transfer; errors go to `refuseReplay` as today.
- `execOp` in `structuralUndo.ts`: `case 'raw-file'` → `await replayRawFiles([op]); return true;` (type completeness).
- `useMotion.ts`: listen for `sq:raw-file-changed` once at module level or in `useMotionItems`; if any file is in `parts?.files`, call `loadParts()`.

- [ ] **Step 4: Run tests, then the Footer + undo suites**

Run: `cd app && npx vitest run src/utils src/context src/components/Footer src/store && npx tsc --noEmit -p tsconfig.json`
Expected: all pass, tsc clean.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/utils app/src/store/structuralUndo.ts app/src/context app/src/components/Footer/motion/useMotion.ts && git commit -m "Undo covers edits to files outside src/ (Tailwind keyframes)" -- app/src/utils app/src/store/structuralUndo.ts app/src/context app/src/components/Footer/motion/useMotion.ts
```

---

### Task 2: One scroll box with a sticky names column

**Files:**
- Modify: `app/src/components/Footer/motion/MotionTimeline.tsx`
- Test: `app/src/components/Footer/motion/MotionTimeline.test.tsx`

**Interfaces:**
- Changes: `motion-scroller` is the single `max-h-56 overflow-auto` box holding the names column and the track. Inside it, a `data-testid="motion-content"` flex row with `style={{ width: \`calc(112px + (100% - 112px) * ${z})\` }}`. The names column is `sticky left-0 z-30 bg-bg` (FloatingPanel's background). `motion-track` is `flex-1 min-w-0 relative overflow-x-clip` and carries `data-zoom={z}` (no inline width).
- Visible track width `trackW = scroller.clientWidth - 112`. Anchor maths: `scrollLeft = scrollToKeep(at, total, trackW * zoom, anchorX - 112, trackW)` where `anchorX` is px from the scroller's left; button zoom keeps the playhead if `0 ≤ (at/total)·trackW·zoomOld − scrollLeft ≤ trackW`, else centre. Ticks: `tickSpacing(total, trackW * z, axis)`.

- [ ] **Step 1: Update the tests**

Replace every `screen.getByTestId('motion-track').style.width).toBe('N%')` with `getAttribute('data-zoom')).toBe('<N/100>')` (e.g. `'1.25'`). Add:
```ts
it('the names column is inside the scroll box and stays on the left', async () => {
  render(<MotionTimeline />); await ready();
  const scroller = screen.getByTestId('motion-scroller');
  expect(scroller.className).toMatch(/overflow-auto/);
  expect(scroller.className).toMatch(/max-h-56/);
  const names = scroller.querySelector('.sticky.left-0');
  expect(names).not.toBeNull();
});
it('⌘ + wheel keeps the time under the pointer with the names column in the box', async () => {
  // scroller clientWidth 632 → trackW 520; stub getBoundingClientRect: scroller left 0, track left 112, width 520·zoom
  // wheel at clientX = 112 + 390 (75% of the track) → after the zoom the track maths puts 75% back at clientX 502
});
```
(fill the second test with the same stubbing approach the existing pointer-anchor test uses, offset by 112px.)

- [ ] **Step 2: Run them to see them fail**

Run: `cd app && npx vitest run src/components/Footer/motion/MotionTimeline.test.tsx`
Expected: FAIL (`data-zoom` null; names not inside the scroller).

- [ ] **Step 3: Implement** the layout and maths in the Interfaces block. Move the wheel listener to the new `motion-scroller` (it already is the ref). Keep the ruler/rows markup and pointer handlers unchanged.

- [ ] **Step 4: Run the Footer suite and tsc**

Run: `cd app && npx vitest run src/components/Footer && npx tsc --noEmit -p tsconfig.json && npm run -s lint:ui-consistency`
Expected: all pass; `✓ ui-consistency OK`.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx && git commit -m "Motion timeline: one scroll box, so the sideways scrollbar is always in view" -- app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx
```

---

### Task 3: Smooth pinch

**Files:**
- Modify: `app/src/components/Footer/motion/timelineZoom.ts`, `app/src/components/Footer/motion/MotionTimeline.tsx`
- Test: `app/src/components/Footer/motion/timelineZoom.test.ts`, `app/src/components/Footer/motion/MotionTimeline.test.tsx`

**Interfaces:**
- Produces: `export function wheelZoom(zoom: number, deltaY: number): number` = `zoom * wheelZoomFactor(deltaY)` clamped to `[1, 10]`.
- Wheel handler: ⌘/Ctrl → `preventDefault()`; fold the event into a pending `{ zoom: wheelZoom(pending?.zoom ?? live.zoom, deltaY), anchor }` (anchor from this event, as today); one `requestAnimationFrame` applies it with `zoomTo`. Remove `wheelAcc` and the 50px threshold.

- [ ] **Step 1: Write the failing tests**

```ts
// timelineZoom.test.ts
it('wheelZoom: continuous, clamped to 1–10', () => {
  expect(wheelZoom(1, -100)).toBeCloseTo(Math.exp(0.5));
  expect(wheelZoom(2, 100)).toBeCloseTo(2 * Math.exp(-0.5));
  expect(wheelZoom(1, 100)).toBe(1);
  expect(wheelZoom(9, -100)).toBe(10);
  expect(wheelZoom(1, -4)).toBeCloseTo(Math.exp(0.04));
});
```
```ts
// MotionTimeline.test.tsx — replace the 'one level per 50px' test; stub rAF to run immediately:
// vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
it('a pinch zooms a little on every event', async () => {
  render(<MotionTimeline />); await ready();
  const scroller = screen.getByTestId('motion-scroller');
  const zoom = () => Number(screen.getByTestId('motion-track').getAttribute('data-zoom'));
  const pinch = () => act(() => { scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -4, ctrlKey: true, bubbles: true, cancelable: true })); });
  pinch(); const a = zoom(); pinch(); const b = zoom();
  expect(a).toBeCloseTo(Math.exp(0.04)); expect(b).toBeCloseTo(Math.exp(0.08));
});
it('+ steps to the next level from an in-between zoom', async () => {
  // pinch once (zoom ≈ 1.04), click motion-zoom-in → data-zoom '1.25'
});
```
Update the other wheel tests' expected zooms to `wheelZoom` values (e.g. one `deltaY: -100` from 1.25 → `1.25 * Math.exp(0.5)`).

- [ ] **Step 2: Run them to see them fail**

Run: `cd app && npx vitest run src/components/Footer/motion`
Expected: FAIL (`wheelZoom` not exported; zoom unchanged after a −4 pinch).

- [ ] **Step 3: Implement** `wheelZoom` and the handler per Interfaces.

- [ ] **Step 4: Full checks**

Run: `cd app && npx vitest run src/components/Footer && npx tsc --noEmit -p tsconfig.json && npm run -s lint:ui-consistency && npm run -s test:run`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/components/Footer/motion/timelineZoom.ts app/src/components/Footer/motion/timelineZoom.test.ts app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx && git commit -m "Motion timeline: pinch zooms smoothly, like the canvas" -- app/src/components/Footer/motion/timelineZoom.ts app/src/components/Footer/motion/timelineZoom.test.ts app/src/components/Footer/motion/MotionTimeline.tsx app/src/components/Footer/motion/MotionTimeline.test.tsx
```
