# Motion timeline: smooth pinch, a visible scrollbar, undo for key-point moves

Owner feedback on PR #188 (2026-12-17), from the packaged test build on the Starquix.app project:
"trackpad feels very cumbersome, not smooth at all", "when I move it I then click undo and it undoes different stuff like
my design edits", "to see the scroll bar I need to scroll all the way down", "the scroll behaviour is the only smooth
thing there is".

## Causes (found, not guessed)

1. **Undo.** That project's animations are found keyframes in `tailwind.config.mjs` and `tailwind/*.mjs`, outside
   `src/`. `rewriteLocalFile` (`app/src/utils/localElementSource.ts`) sends files outside `src/` through a plain
   `write-file`, which ignores the undo snapshot it is given: the move never reaches the undo stack, so ⌘Z undoes the
   edit before it. The durable route cannot take them: `/__sq/local/accept` admits only `src/**`
   (`preview-template/src/plugins/sq-project-fs-routes.js:222`).
2. **Pinch.** Timeline zoom only jumps between ladder levels (125 → 150 → 200 → 300 %) once 50 px of pinch has built up:
   it sits still, then leaps. The canvas zooms continuously, `wheelZoomFactor(deltaY)` per event, one update per frame.
3. **Scrollbar.** Two nested scroll boxes: the outer one scrolls rows vertically (`max-h-56 overflow-y-auto`), the inner
   one sideways, but the inner one is as tall as every row, so its scrollbar sits below the last row.

## Decisions

1. **Undo for a write outside `src/`.** When `rewriteLocalFile` writes a file outside `src/` and was given an undo
   snapshot, it records one undo step holding the file's bytes before and after. ⌘Z writes the before bytes back, ⇧⌘Z
   the after bytes, each only if the file still holds what that step left (otherwise the usual "Undo was not saved … the
   step was removed" toast, like any stale step). Files that did not exist before get no undo step. A write that changes
   nothing writes nothing. Every caller that passes `claimSnapshot()` gets this, not only Motion (the AI's file tool too).
   After a replay, the Motion timeline re-reads its Tailwind part files.
2. **Pinch is continuous, like the canvas.** ⌘/Ctrl + wheel and pinch multiply the zoom by the canvas's
   `wheelZoomFactor(deltaY)`, clamped to 1×–10×, around the pointer, at most one update per frame. This replaces the
   ladder steps and the 50 px threshold for the wheel. −/+ still step to the next ladder level (1, 1.25, 1.5, 2, 3, 4,
   5, 6, 8, 10) from wherever the zoom is; Fit goes to 1×.
3. **One scroll box.** The timeline below the toolbar is one box that scrolls both ways (`max-h-56 overflow-auto`). The
   names column stays put on the left (sticky), so the sideways scrollbar sits at the bottom of the visible box. ⌘ +
   wheel also zooms over the names.

## Non-goals

- Zoom in the undo history (it is a view, like the canvas zoom).
- A sticky ruler while scrolling rows vertically (unchanged from today).
- Undo for files created outside `src/`.
