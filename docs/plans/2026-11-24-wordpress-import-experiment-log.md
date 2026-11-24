# WordPress import — experiment log

Branch `experiment/wordpress-import`. Plan: `2026-11-24-wordpress-import-experiment-plan.md`.

## Gates

Baseline (Task 0, fresh worktree, before any app change):
- As first run, no env deps: desktop 28 failed / 405 passed / 5 skipped (9 files: astro-compat, astro-upgrade, component-view,
  deps, new-collection, post-view, site-build, site-check, supervisor — all Astro boots); app 137 files failed (136 =
  `preview-template/node_modules` missing; 2 tests in usePostPropertyImage) / 967 passed; snapshot fresh.
- With env deps (`desktop: npm run deps`, `preview-template: npm ci`), the baseline this log compares against:
  desktop 40 files, 441 passed / 5 skipped / 0 failed; app 1104 files passed / 1 skipped, 9838 passed / 33 todo / 0 failed,
  lint:test-coverage, lint:ui-consistency, lint:durable-mutations OK; snapshot fresh; `tsc --noEmit` clean.

After (Task 12, after `/simplify`): desktop 44 files, 453 passed / 5 skipped / 0 failed (+4 files, +12 tests: wp-*);
app 1111 files passed / 1 skipped, 9880 passed / 33 todo / 0 failed (+7 files, +42 tests: wpImport + modal URL), all three
lints OK; snapshot fresh; `tsc --noEmit` clean; `e2e/wp-import.spec.mjs` passes (dev build and packaged build).
No new failures against the baseline.

## Rule changes (a test exposed a wrong rule in the plan)

- **Tailwind preflight.** The plan turned preflight off with `tailwind({ applyBaseStyles: false })`. That also drops the
  `@tailwind` directives the integration injects, and the emitted project has none of its own, so Astro generated no
  utilities at all: a built or deployed site would be unstyled. The canvas hid it (the bridge loads a live Tailwind).
  Fix: keep the scaffold's `tailwind()` and set `corePlugins: { preflight: false }` in `tailwind.config.mjs`, as
  `normalizeForEditorial` and the canvas already do. The unit test and e2e now pin that mechanism, and the e2e checks the
  outcome: Astro's own CSS (`style[data-vite-dev-id]` in the preview) contains `.pt-\[80px\]` — red on the old rule,
  green on the new one.
- `decode.ts`: `flatMap` needed an explicit element type for `tsc` (no behavior change).
- **Test build.** `CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist` leaves an unsigned bundle whose `Electron Framework`
  signature the fuse step invalidated; macOS kills it on launch (exit 137). Added an ad-hoc re-sign to the plan's build
  step: `codesign --force --deep --sign - dist/wp-experiment/mac-arm64/Starquix.app`.

## Verified

- Hidden `BrowserWindow` + `setContentSize` re-lays out the page without being shown (macOS arm64, dev build): the e2e's
  base vs `md:` classes (`text-[32px]`/`md:text-[48px]`, `flex-col`/`md:flex-row`, `md:w-[40%]`) only appear if the
  samples differ per width.
- The packaged, ad-hoc-signed test build passes the same e2e (`SQ_E2E_APP=…/Starquix.app/Contents/MacOS/Starquix`).
- Not verified: a real WordPress site (Elementor or WPBakery), Cloudflare-protected sites, big pages, Intel Macs.

## Try it

| Site | Builder | Pages | Time | Looks right | Looks off | Editing feels |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

## Findings → follow-ups

From the simplify review, not done (behavior changes or bigger than a cleanup):
- Fonts come from the first page only (`importFromUrl.ts`, marked `shortcut:`): families used only on other pages are missed.
- Class noise across ranges: props that don't apply (border colour with a 0 width, offsets on a static box, flex-child
  props outside flex) are skipped only on their first range; a later change still emits `md:`/`lg:` classes for them.
- `box-sizing` is decided in three places (compact, `borderBoxSite`, the defaults rewrite); a border-box default in the
  extractor would remove two.
- Fonts could go through `wp.assets` (one naming scheme, one `url()` rewrite) instead of their own desktop pipeline.
- Speed: pages are captured one at a time (2–3 windows in parallel ≈ 2–3× faster); every raw sample crosses IPC and
  `compact` runs on the main thread (~2.4M values for a 5k-node page — can stall main for seconds); each page ships its
  inline CSS though only the first page's is used.
- Modal: a picked folder and a typed URL — the URL wins silently; the URL path doesn't use `importFeedback`.

Known risks from the plan, still open: `executeJavaScriptInIsolatedWorld` result size on big Elementor pages; does the
design bar read/edit `md:w-[40%]` per breakpoint; bot protection (Cloudflare); 1024px exactly shows the desktop layout;
custom Elementor breakpoints drift to base/md/lg.
