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
- **Sizes were inferred, now read.** The plan inferred width/height from rendered boxes (2 samples per range: % vs px).
  Real pages get content-sized flex items pinned to px, lost `h-16`, `mx-auto` → `lg:mr-[208px]`. The capture now reads
  computed (authored) values; `size.ts` and its tests are gone, `decode.test` pins the new rule.
- **Ranges → editor breakpoints.** The plan's decision was base/md/lg sampled at WordPress ranges. Changed to one sample per
  editor breakpoint (base/sm/md/lg/xl/2xl): a Tailwind site's `sm:` (640) change was lost inside the 375–767 range. Same
  capture cost (6 samples). Elementor sites: md/lg sampled at the site's own switch widths. Revisit if this is unwanted.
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
| eidel.io | Rails + Tailwind (not WordPress) | 12 of the sitemap | ~3 s/page | after the fixes below: everything measured | first import: underlined blue links, wrapped logo, header 10px short, mobile nav | — |
|  |  |  |  |  |  |  |

### eidel.io: real site vs the built copy

Loop (debug harness, not in the repo): capture → emit → `astro build` → full-page screenshots of the live page and the built
copy in Electron → per-pixel mismatch (channel sum > 30). Each round fixed one rule at its root, then re-measured.

| Round | Rule fixed | Home mismatch 375 / 768 / 1440 |
|---|---|---|
| first import | — | 24.9 / 17.9 / 9.4 % |
| 1 | UA defaults per `a[href]`, `input[type]`; inherited props the UA sets on the element (a:link colour, h1 size) always kept | 22.9 / 16.6 / 8.7 % |
| 2 | Sizes, margins, offsets, flex-basis, grid tracks read as authored (`computedStyleMap`: `auto`, `40%`, `64px`) instead of inferred from boxes; `size.ts` deleted | 0.6 / 0.5 / 0.2 % |
| 3 | One sample per editor breakpoint (base/sm/md/lg/xl/2xl; Elementor md/lg at its own switch widths) instead of 2 per WordPress range | 0.2 / 0.3 / 0.2 % |
| 4 | More type props (`font-variant-numeric` re-wrapped a title), textarea `rows`, whitespace inside inline elements kept | 0.0 % everywhere |
| 5 | Font-relative UA values (p margin 1em) always kept; currentcolor props equal to `color` are defaults; padding, grid rows, transform-origin as authored | 0.0 % |

Final: all 12 captured pages at 0.0 % at 375 / 768 / 1440, and 6 of them at 0.0 % at 500 / 1100 / 1920 (between breakpoints).
Rejected on evidence: reading `line-height` from the typed OM (rounds 1.3333… → every page 0.3–3 % off).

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

## Structure + universal pass (collections, components, self-checks)

Asked: posts as collection entries, a component approach, and no per-site tuning. Design:
`2026-11-24-wordpress-import-structure-design.md`.

What the import emits now:
- `src/layouts/SiteLayout.astro` with `SiteHeader` / `SiteFooter` components (shared first/last parts of the page column;
  a nav whose highlighted link differs per page → one component with an `active` prop).
- Post types (URL groups) → content collections: `content.config.ts`, `src/content/<c>/<id>.mdx` (flat frontmatter),
  one `src/pages/<c>/[slug].astro` in the editor's shape, one component per list item (`src/components/<C>/…Item.astro`).
- Bodies are MDX written by the editor's own serializer (postmodel/postModel.ts).

What decides, instead of hand-made rules or lists:
- **Every block is parsed back** with the editor's MDX parser: Markdown if it reads as the captured element, else JSX
  with its classes, else exact HTML.
- **Every collection page is rebuilt** from template + entry and compared with the capture; a page that doesn't rebuild
  exactly, or has a part no other page has, stays a standalone page.
- **Every Tailwind class is decoded** the way Tailwind does; a value it can't carry becomes a plain class in
  `src/styles/wp-raw.css`.
- **Every visual CSS property** the browser computes is captured (only motion/interaction/scrolling/print/SVG geometry,
  custom properties and logical duplicates are left out), read as computed values (typed OM), never resolved against the
  box; only values that differ from the element's UA default travel (IR ≈ 256 KB/page).
- Measured at run time and carried in the IR: inherited props, props that follow the text colour, inherited props the UA
  sets on an element (table `border-spacing`), font-relative UA values (`p` margin 1em), `::before`/`::after`.

Results (pixel mismatch, live page vs built copy, 375 / 768 / 1440):

| Site | Builder | Pages | Result |
|---|---|---|---|
| eidel.io | Rails + Tailwind | 119 (96 posts + 12 topics as entries, 4 posts stay pages) | 16 sampled pages: 0.0 % everywhere |
| wpbakery.com | WPBakery | 8 | 0.1–8.7 %, heights match (before `::before/::after`: 4–91 %); `/out/` redirects by JS (not comparable) |
| elementor.com | Elementor | 8 | 7 pages 0.1–27 %, heights close; home: captured with the cookie dialog's scroll lock |
| ma.tt | classic WP | 8 | 5 pages 0.3–1.6 %; 3 posts + home 5–50 % (not diagnosed yet) |

Gate (after the universal pass): desktop 459 passed / 0 failed; app 9918 passed / 0 failed, lints OK; tsc clean;
`e2e/wp-import.spec.mjs` passes (now also checks the posts collection), also against the packaged `dist/wp-experiment-3` app.

Open (next):
- Consent dialogs lock the body (fixed, overflow hidden) at capture: release scroll locks before sampling.
- Entrance animations (Elementor `elementor-invisible`) and other JS-driven states.
- ma.tt: 3 posts and the home page lose height (to diagnose).
- `counter()` / `attr()` / `url()` pseudo-element contents; lists → BlogSlot; repeated sections on pages → components.

## Capture gaps pass (pages "at rest")

Each fix found on a real page, then a red e2e/unit test, then fixed in the shared mechanism:
- **Late content** (ma.tt: Jetpack related posts by XHR, captured on 2 posts, missing on 3): capture waits until no
  request is in flight and the DOM hasn't changed for 500 ms (cap 8 s) — `quiet()` in capture.mjs.
- **Popups + scroll lock** (elementor.com home: a Black Friday `role=dialog aria-modal` popup put `.dialog-prevent-scroll`
  — max-height 100vh, overflow hidden — on `<body>`; the copy was 900 px tall): `steady()` removes open, on-screen modal
  dialogs (their fixed overlay with them), then lifts a lock by trial: a class/inline style on html/body whose removal
  unlocks goes; else an override. Escape doesn't work (hidden window has no focus).
- **Animations**: finished (an endless one cancelled) before every sample, so transitions a resize starts don't land
  mid-way in the classes.
- **Wrappers a script removes at some width** (elementor.com: the hero's pin wrapper exists at desktop, not mobile → the
  whole hero was dropped): the node is `display: contents` where it's gone; a node gone with its content keeps its look.
- **Fonts only later pages use** (ma.tt share icons: social-logos): every page that brings a new family sends its sources;
  each family's faces come from the first page that uses it. Rule found by a regression: taking every page's faces made
  wpbakery's home render a 400 heading with another page's 600 face instead of its own 700 one (wrapped differently).

Results (375 / 768 / 1440, `*` = heights differ; harness shots now use the capture's own settle + steady):

| Page | Before | After |
|---|---|---|
| ma.tt 3 posts with related posts | 22–50 %* | 0.7–1.1 % |
| ma.tt other 4 posts | 0.3–1.6 % | 0.3–1.4 % |
| ma.tt home | 0.7 / 5.0 / 18.8 % | 1.9 / 5.0 / 18.8 % |
| elementor.com home | 95 %* (900 px) | 22 / 43 / 68 %* |
| elementor.com 7 inner pages | 0.1–27 % | 0.0–27 % (better or equal on each) |
| wpbakery.com 7 pages | 0.1–8.7 % | 0.1–8.7 % (/support/ 6.5 → 1.0) |
| eidel.io 15 sampled of 119 | 0.0 % | 0.0 % |

Consent popups (user approved the dependency): `@duckduckgo/autoconsent` 18.10.0 (MPL-2.0, pinned) answers them with an
opt-out — its rules for 300+ consent managers plus heuristics for unnamed banners. Its content script runs in the capture's
isolated world (consent.mjs); the window has no preload, so messages go through an outbox the main side drains, and rule
snippets that read a CMP's JS state run in the page's world. `quiet()` waits until it has looked twice (the second look,
500 ms later, adds the heuristics) and while it answers. Gotcha: a snippet whose last value is a function never settles
`executeJavaScriptInIsolatedWorld` — every snippet ends in a plain value. A dialog closed at every width (CookieYes'
preference centre, `visibility: hidden`) is dropped too: without the page's scripts it can never open.
Result: no consent banner in any copy (elementor.com Cookiebot, wpbakery.com CookieYes); scores unchanged (live shots
are now taken with the popup answered too); eidel.io 15 sampled still 0.0 %.

Scroll pins: elementor.com home has three GSAP ScrollTrigger pins (heroScroll, horizontalCards, stepsSection); each puts
its section on `position: fixed` inside a `.pin-spacer` that adds scroll room (~4,700 px at 1440). The copy kept the hero
fixed while scrolling. `unpin()` (extract.mjs) runs in the page's world before structure and every sample —
`ScrollTrigger.getAll()`, pinned ones `kill(true, true)`: pin reverted, animation kept at its state. Per sample because
`gsap.matchMedia` pins again after every resize. Other pin libraries (Elementor's own sticky, Locomotive) aren't handled.

Open:
- Scroll-driven states (elementor.com hero pinned by GSAP after scrolling back to top): the copy keeps it fixed.
- wpbakery `/out/` redirects by JS (not comparable); ma.tt home at 1440 (18.8 %) not diagnosed.

## Pass 2 — collections everywhere, cards, Blog lists, components

Plan and editor constraints: `2026-11-24-wordpress-import-structure-design.md` (Pass 2 plan). Each rule found on a real
page, red test first, fixed in the shared mechanism; eidel 15 sampled pages stayed 0.0 % after every step.

- **Every post an entry.** A part only one page has (a ToC box, a hero) was an "outlier" that pushed the page out of the
  collection; now it is that entry's own optional HTML. A page with more than two such parts is designed differently and
  stays a page (eidel's germany-s-exit-tax topic: 21). eidel 96 → 100 posts, 12 → 13 topics. Also: a long layout with a
  one-page part was misread as prose (whole article → body, all fields lost) — only parts a few pages share signal prose.
- **Relationships are slug lists** (user's call; the editor has no `reference()`). A list in an entry whose items link to
  another collection's entries stores their ids (`relatedPosts: ["a","b"]`); what it shows of each (title, date, excerpt —
  the same in every list, checked) becomes that entry's own field; one `<Collection>Card` renders an item (shared when
  the markup is the same). eidel: posts gained `date`, `cardText`, `show`; topics hold `posts: [ids]`.
- **First/last looks are CSS, as on the site** (user: "a separator is a CSS rule"): shared classes plain, the others'
  under `[&:not(:last-child)]:`, the edge item's under `last:` (through the Blog list wrapper:
  `[[data-sq-post-slug]:last-child>&]:`); raw `wpx-` classes take the same variants as suffixes. No position props left.
- **Page lists → the editor's Blog list.** A plain-div list of one collection's entries in an order the editor can query
  (one of four sorts, a limit, a yes/no filter) becomes `<BlogSlot>` + card, bound by blogBinding's own `emitBlogBinding`
  (the editor parses it back: `posts, date-desc, custom: false`). Same-day posts keep the site's order: their dates get
  times in it (the day shown is unchanged). eidel `/posts` (100 posts) is a Blog list; home lists (posts per topic) are
  not queryable and stay.
- **Repeated blocks → components** with the editor's override props (`{Astro.props.h2Text ?? "…"}`, img src/alt;
  instances `h2Text={"…"}`), a page's top-level content excepted. wpbakery 4, elementor.com 19; rendering identical
  (elementor home built with and without: 0.0 % apart).
- Found on the way: ma.tt posts weren't a collection (whitespace between inline-block nav items was dropped → no rebuild)
  → items keep their separator; date permalinks (/2002/06/…) grouped per year, each named `items` → one `posts`
  collection at the root (`[...slug]`); prose CSS `@apply`'d raw classes (build error) → their own declarations.

Results (375 / 768 / 1440): eidel 15 sampled 0.0 %; ma.tt posts 0.3–1.4 % (now a collection), home 0.7/5.0/18.8 %;
wpbakery unchanged (0.0–8.7 %, /out/ is a JS redirect); elementor.com unchanged (home 25/17/32 %, ±0.6 % hero-video noise).

Simplify pass on pass 2 (four reviewers):
- Applied: lists plan, then apply() (no snapshots; a list not kept writes nothing); id→index maps; interned block shapes
  and sizes in one bottom-up pass (was a whole-subtree string per node); the editor's own `cardEmitOptions`,
  `valueExpr`/`markupForm` and `camel`; `cardNameFor`; one `fresh()`; text beside inline markup → `<tag>Html` override;
  only a page's only element counts as "the page"; one Blog list can't overwrite another's same-day times.
- Not done (noted): dates from `<time datetime>` (needs a capture attribute); OWN_PARTS counted once; RAW suffix scheme
  folded into the hash.
- Result: every compared page unchanged on all four sites; wpbakery components 4 → 6. Gate: desktop 463, app 9938,
  0 failed; e2e green.

## Exact post times

- The capture keeps every way a page says it was published, in order: `article:published_time`, JSON-LD `datePublished`,
  `<time datetime>` (`head.published`). A post's `date` (the day it shows) takes the first of them on that same day, as
  that wall clock (`23:30` of `-07:00` stays the 10th): Open Graph is often UTC, so an evening post's UTC time falls on
  the next day and is passed over for the page's own `<time datetime>` (WordPress prints it in the site's time zone).
- The list-order times stay only as the fallback for a day no page times: eidel publishes days only (JSON-LD
  `datePublished: "2026-09-07"`, no `<time>`, no sitemap `lastmod`), so its /posts Blog list still relies on it.
- ma.tt: times captured (`2002-06-16T23:57:37-07:00` from `<time datetime>`), but its posts have no `date` field yet —
  the article alignment falls back to one body region (posts differ in comments / related / share) → title and date sit
  in the MDX body. Open: template quality for that theme.

## ma.tt's post template

Its posts were a collection with almost nothing in fields (title and date in the MDX body). Three alignment rules, each
found on the page, red test first:
- A decorative `<span>` whose `bottom` offset a script sets from the page height (`bottom-[3849.34px]` on one post,
  `2932.73px` on the next) made every post's `#main` look different → one body region. Siblings in the same tag order
  now align by place when an element's look is the same everywhere or different on every page (a value per page →
  a class field) — on a page, not inside list items.
- The entry meta (date, categories, tags) is look-alike `<span>`s built differently, in a fixed order (tags on 6 of 7) —
  it was taken as a list of per-item HTML. Unlike items whose places form a stable layout (every place on ≥ 2 pages, no
  page left out) align by place; a real list of varying length (comments: 7, 3, 1) stays a list — on a page only:
  inside list items (eidel's comment cards) the same rule exploded fields 17 → 77 and dropped 2 posts, so it doesn't
  apply there.
- Categories `Books, Economics, Politics`: the item separator is any text the same between every two items (`, `), not
  only whitespace.
Result: ma.tt posts have `title`, `date` (with the page's own `<time datetime>` clock), categories as a list; 7/7
rebuild; pixels unchanged (one 0.1 % move at 768 was a screenshot flake — two re-shots back at 0.3 %). eidel unchanged:
100 posts, 13 topics, Blog list, 0.0 %.

## ma.tt's header and footer

ma.tt had no SiteHeader/SiteFooter: its home `<body>` holds `div#page` plus Jetpack's `div#infinite-footer` and
`span#infinite-aria`; posts hold only `div#page`. The wrapper descent needed a single child on every page, so it stopped
at `<body>`, where no first/last child is shared.
- Rule: a child whose tag/classes/attrs some page lacks is that page's own part beside the wrapper. The descent ignores
  it; it goes to a named layout slot there (`<slot name="after-0" />` right after `#page`), the page fills it
  (`<div id="infinite-footer" slot="after-0">`; Astro drops the attribute, the DOM order is the live one).
- A page with such parts stays a page, not a collection entry (shortcut: a route can't fill a slot per entry).
- Result: ma.tt `SiteHeader` (masthead) + `SiteFooter` (menu with `active`); the post template lost them; 7/7 posts still
  entries; pixels unchanged on all 4 sites (elementor home 768 16.5 → 17.1 = the known hero-video noise); eidel 0.0 %.
- Not verified: how the editor's Layers/selection treat the slot-filling elements (rendering is Astro's own).
- Seen, not fixed: elementor.com and wpbakery still get no header/footer — one page without the chrome
  (`/affiliates/signup/`, `/support/` are landing pages) and a body tail in another order; chrome must be on every page.

## The "needs AI" report (issue #13, report half)

Design ledger with every case and the results: `2026-11-25-wordpress-import-needs-ai-ledger.md`. In short:
- **Observed, not recognised.** During capture one MutationObserver records what changes by itself (a 5.5 s still
  wait, or repeatedly while settling), with scrolling (at 2+ positions; or a screen of content arriving — infinite
  scroll), endless animations, GSAP pins let go, overlays removed, cookie banners answered, forms. Then clicks are
  probed (ARIA toggles, buttons outside forms, `href="#"`) at the widest and narrowest width; non-GET requests are
  cancelled (the live site is never written to); what moves by itself, or changed after several different clicks, is
  no click's doing. Each click's revealed text and links are kept (dropdown links, FAQ answers the copy drops).
- **Report** (`.starquix/import-report.json`): one item per thing across pages; a widget's parts/controls are one
  item. Data only; `describe()`/`promptFor()` word it.
- **Compare with live site**: live and copy shot alike at 375/768/1440, areas that differ named by the copy's element.
- **Editor**: Import tab beside Layers/SEO; "Fix with AI" puts the task in the composer (never sends).
Results: eidel 4 items (search palette on 119 pages, calculator, 2 forms); ma.tt 6 (infinite scroll, Jetpack bar,
menu, comment toggle, 2 forms); wpbakery 3; Elementor 21 (menu, dropdowns, sliders, FAQs with their answers, tabs,
video pause, popup, Cookiebot, 2 forms) — from 70 before widgets were grouped. Pixels unchanged on all 4 sites.
Capture cost: eidel 5.0 → 6.2 s/page, ma.tt 7.1 → ~11, wpbakery 9.9 → 14.3, Elementor 18.9 → ~36 (many controls).
Review fixes on the way: a nested-fold crash (would fail the import), typed data instead of a string mini-format,
compare results written through the project route (the local DB alone never reached disk).
Open: hover looks (`:hover`) aren't copied or reported; Elementor capture time; a carousel's text can still enter a
click's content when it sits in the same widget.

## Growth pass (2026-11-26)

Review: `REVIEW-2026-11-26-wordpress-import.md` (main checkout). Decisions, case by case:
`2026-11-26-wordpress-import-growth-ledger.md`. Base `54916cc`.

Gate before (today, this worktree): desktop 45 files, 472 passed / 5 skipped / 0 failed; app 1120 files passed / 1
skipped, 10,005 passed / 33 todo / 0 failed; the three lints, `tsc --noEmit` and the snapshot check clean;
`e2e/wp-import.spec.mjs` 1 passed.

How it was measured (harness in the session scratchpad, not in the repo): a Playwright spec drives the real app — import
by URL (`SQ_WP_MAX_PAGES=10`), "Compare with live site", then, for the worst pages, a fresh load of live and copy at
375 / 768 / 1440 with element geometry and a screenshot of each. Base numbers come from a frozen worktree at `54916cc`,
taken the same evening (the live sites move from day to day). Two base runs of elementor.com differed by up to 8 points
on four pages (videos, sliders); wpbakery.com was identical.

### What was wrong, found by measuring (not in the review)

- **The editor's own base rule changed the copy's layout.** Every project gets `display: flow-root` on block containers
  (`sq-variables.css`, the "margins stay inside" rule). The capture reads a page laid out by browser defaults: under the
  rule, margins stop collapsing through wrappers and Bootstrap's clearfix stops clearing. wpbakery.com
  `/video-tutorials/` at 375: copy 10,389 px tall, live 9,374; with plain blocks 9,375 and no element off by more than
  3 px. The earlier 0.0 % for eidel.io was measured on a built copy without that stylesheet. Now: one rule in
  `wp-base.css` (ledger G). The owner's rule is not in force in imported projects — the owner's call to reverse.
- **A key that grew as 2^depth.** `site.ts` compared parts by nested `JSON.stringify`; every quote is escaped once more
  per level. Shallow headers hid it. Comparing whole page bodies (the new majority rule reaches them) took the editor's
  page down on elementor.com; a 24-deep test page took 63 s. Now: numbered identities, linear.
- **Capture markers split identical headers.** Raw SVG carried `data-sq-n="18"` on one page and `data-sq-n="1853"` on
  the next, so no two headers were equal on elementor.com. Gone with SVG as an element (only its inside is raw).
- **Markup in an instance prop leaves a page uneditable.** `pHtml={"<span …>"}` made the editor's source tagger
  (`preview-template/src/plugins/sq-tagging.js`) splice inside the string; its parse gate then serves the page
  untagged. wpbakery.com `/awesome-testimonials/`. The importer no longer writes `<tag>Html` overrides (a `shortcut:`);
  the tagger itself is the editor's to fix — its own "task-176" note names the fix.
- **A layout sampled on the wrong side of the site's breakpoint.** elementor.com keeps a laptop layout up to 1280 px;
  `xl` was sampled at exactly 1280 and shown up to 1535 — no desktop menu at 1440 (ledger I).
- **A 404 was imported as a page; a capped discovery crawled 42 pages.** Both fixed (ledger F4, H2).
- elementor.com started answering the harness with a challenge page after the 42-page run: no more elementor.com
  numbers after that point this evening.

### What was built

Commits on `experiment/wordpress-import`, local only: `5f7e6ab` (the growth pass), `a347106` (Import tab, error
copy), then hover looks. Every decision is a row in the growth ledger (A–J); the two cleanup reviews' findings that held
are in the code (the ones left are listed under "Still open").

- **Fidelity:** plain blocks (G); each breakpoint sampled where the site's own media queries start its longest layout
  (I); viewport-relative lengths measured and written as `vw` / `vh` / `calc()` (B); `srcset`, `<picture>`, video and
  audio with their files, form state, SVG as an element (A); hover looks — own, an ancestor's, hover-revealed submenus
  kept, transitions (J); what a probed click opens stays in the copy, hidden (K).
- **Structure:** header, footer and wrappers by majority, outsiders flagged on their layout tag (E); links built from the
  page's own address as one expression (E); sitemap post types, dates in the page's language, constant lists as markup
  (C); the head in the editor's SEO shape, site address, sitemap, robots.txt (D).
- **Honesty:** pages not imported, files still remote, links to pages not imported, parts left out, notes (F).
- **The run:** discovery follows redirects, robots.txt, then home-page links; progress by phase; Cancel; the importer's
  limits applied where files arrive; a fresh import opens on its report (H).
- **Import tab:** same-named parts say their page; every part leads to its live page; import errors in plain words.

### Measured (in-app "Compare with live site", % of pixels that differ at 375 / 768 / 1440)

wpbakery.com, 10 pages, base `54916cc` → after the growth pass (same evening):

| Page | Base | After |
|---|---|---|
| `/` | 27.1 / 33.0 / 32.6 | 1.7 / 13.3 / 2.1 |
| `/out/` | 8.3 / 5.2 / 0.2 | 0.4 / 0.3 / 0.2 |
| `/checkout/` | 7.6 / 4.8 / 0.0 | 0.0 / 0.0 / 0.0 |
| `/gdpr/` | 6.3 / 4.6 / 0.9 | 3.6 / 1.7 / 0.9 |
| `/awesome-testimonials/` | 32.6 / 27.6 / 9.3 | 8.7 / 6.7 / 2.2 |
| `/code-of-conduct/` | 6.3 / 3.2 / 0.9 | 4.8 / 1.5 / 0.9 |
| `/support/` | 0.4 / 0.2 / 0.4 | 0.4 / 0.2 / 0.4 |
| `/newsletter/` | 9.5 / 5.8 / 0.1 | 8.3 / 1.8 / 0.1 |
| `/cookbook-3/` | 8.9 / 5.9 / 4.7 | 0.5 / 0.1 / 0.1 |
| `/video-tutorials/` | 34.7 / 0.7 / 3.0 | 1.0 / 0.0 / 3.0 |

"Looks different" items: 53 → 22. `SiteHeader` and `SiteFooter` exist now (the base had neither).

The same 10 pages with everything in (fluid lengths, breakpoint starts, hover, kept click content): every page as in
the "After" column or better — `/` 1.7 / 14.1 / 0.0; "Looks different" 21. Import: 57 s → 66 s for the 10 pages. On
the home page hover is 274 of 4,582 class names (+9 % of its source). Noise: the same code, run twice, gave 0.0 and 5.4 at
1440 on `/`; one run gave 45.6 / 44.7 / 30.3 there while a fresh-load geometry diff of that very copy showed no
element out of place — not seen again in four later runs, cause not found.

A fault the real site found and the fixture didn't: a hover look on a property the part doesn't set at rest, hovered on
narrow screens only, crashed the build of every page ("Could not import this website" after the whole capture). Fixed,
with its test; and a page whose copy can't be built is now one page not imported, not a failed import (ledger F11).

elementor.com, 10 pages (one run each; two base runs differed by up to 8 points): the home page unchanged at
23 / 28 / 31; `/domains/` 5.9 / 11.0 / 11.1 → 8.1 / 4.6 / 8.7; `/priority-support/` 3.0 / 3.3 / 12.0 → 0.8 / 0.9 / 11.2;
`/affiliates/signup/` 0.4 / 0.3 / 0.1 → 5.3 / 0.2 / 0.1 (worse at 375, not diagnosed). Measured before ledger I and B
were in the capture; the site then answered the harness with a challenge page, so there is no number for them.

### Still open after the growth pass (most valuable first)

1. **Toggles that work** (review zone 4). What a hover shows works; what a probed click opens (menus, FAQs, tabs) is
   now kept in the copy, hidden (ledger K) — but nothing opens it there. Next: replay the class / attribute change the
   probe recorded with one small script. Whether imported sites get a script is the owner's call.
2. **Phone samples from a fresh load.** A page that sets itself up by script at load (elementor.com's section texts)
   differs between "loaded at 375" and "resized to 375"; the capture resizes.
3. **A page picker before the import** (review zone 9): count, types and time first, groups to untick. Until then
   `SQ_WP_MAX_PAGES` is the only way to take part of a site.
4. **Editable styles** (review zone 8): colours and fonts as editor variables, fewer classes. Hover added about 9 % to a
   page's source on wpbakery.com's home page (274 of 4,582 class names).
5. **elementor.com after ledger I and B**: not measured (the site challenged the harness). `/affiliates/signup/` at 375
   got worse in the last run that worked, not diagnosed.
6. **Loss reasons travel as words** (`HTTP 404`, `twin of /about/`, `cap 500`) and are read back by pattern: a small
   tagged shape would be sturdier (second cleanup review).
7. **The Import tab:** a small before / after picture per differing area; "Looks different" grouped by page.
8. **Hover:** sibling-triggered rules, pseudo-elements, custom focus rings, script-driven hover (ledger J7–J10); hover
   background images stay on the old site.
9. **Not the importer's:** the editor's source tagger splices into markup held in instance props
   (`preview-template/src/plugins/sq-tagging.js`); `localPageId` is lossy for routes in other scripts.
10. **The owner's call:** imported projects turn the editor's flow-root rule off (ledger G). Reverse it there if the
    rule must hold everywhere — at the price measured above.
11. **Cuts not taken:** invented post times for same-day order, the alignment special cases in `template.ts`, the
    fallbacks for captures without `inherited` / `followsColor` (the test fixtures lean on them), 19 GB of packaged
    test builds in `desktop/dist/wp-experiment*`.

Gate after (this worktree): desktop 46 files, 489 passed / 5 skipped / 0 failed (before: 472 / 5); app 1120 files passed /
1 skipped, 10,071 passed / 33 todo / 0 failed (before: 10,005 passed); the three lints, `tsc --noEmit` and the snapshot check clean;
`e2e/wp-import.spec.mjs` 1 passed. One desktop test (`supervisor.test.mjs`, the prepared spare) failed midway on this
tree and on the untouched base alike: a Vite cache my measuring runs had left in `desktop/runtime-deps/node_modules`;
gone with the cache.


## Toggles, the page choice and four more sites (2026-11-27)

Decisions: growth ledger L (toggles), M (which pages), H11 (a site in a folder), I6–I7 (the screen a page is sampled on).

### What was built

- **Menus, FAQs and tabs open in the copy (L).** The capture records what a click sets (watched attributes), sets it
  again at every breakpoint where the control shows and reads the look, as it does for hover. The copy carries the look
  as classes that wait for `data-sq-open` on the part holding the control and what it changes; one script in the layout
  flips that state (a toggle closes on a second click or Escape; a pick — a tab — stays, its way back clears it). A
  control the copy replays is no longer a "Reacts to clicks" item.
- **What counts as a control.** Besides ARIA toggles, buttons and `#` links: anything the page itself marks as clickable
  (`cursor: pointer`) that is no link to a page. wpbakery.com's phone menu button is a plain `<div>`: it was never clicked.
- **A click's own changes.** What the second click undid is what the first did — a widget loading elsewhere at that
  moment no longer stops the replay (it did on 5 of wpbakery.com's 10 pages, which also split the shared header in two).
  "Undone" is judged by what an attribute does, not how it is written.
- **The page choice (M).** A site of more than 20 pages lists what was found — groups with counts, all ticked, about how
  long — before anything is captured; the primary says "Import N pages". What is left out is in the report.
- **A site in a folder (H11).** `websitedemos.net/outdoor-adventure-02/` imported the network's front site; it now imports
  the site whose sitemap is in that folder.
- **A device-neutral capture (I6).** The capture window sat on this Mac's retina display; themeisle.com zooms its body to
  90 % on such screens (`min-device-width` + pixel ratio), and the copy got `zoom: 0.9` at every breakpoint. The page is
  now sampled on a plain emulated screen of the sampled size, as "Compare with live site" already was.

### Confirmed

- wpbakery.com, built as a static site (`astro build`) and opened in a plain browser at 375 px: one click on the menu
  button shows the menu (19 texts appear: Features, Front End Editor, …), the button stays reachable, a second click
  closes it; at 1440 px the control is hidden, as live. No page errors. The control is in `SiteHeader.astro`, shared by
  the same 7 pages as before.
- generatepress.com in the import window: "Pages 26", "Posts 299", "Import 325 pages", "About 38 min"; unticking Posts →
  "Import 26 pages", "About 3 min".
- `e2e/wp-import.spec.mjs`: a `<button>` toggle (state on the panel), a `<div>` toggle (state on `<body>`), the layout's
  script, and — in the preview — the menu hidden at rest and shown once its group says open. The script's own behaviour
  (click, Escape, pick, way back, `aria-*`, `#` links) is tested in `emit.test.ts`.

### Measured (in-app "Compare with live site", % of pixels that differ at 375 / 768 / 1440)

wpbakery.com, 10 pages: every page as after the growth pass or better (`/newsletter/` 8.3 / 1.8 / 0.1 → 8.3 / 0.2 / 0.1,
`/video-tutorials/` 1.0 / 0.0 / 3.0 → 1.0 / 0.0 / 0.4); "Looks different" 21 → 15. Import 66–71 s → 70–77 s.

Four sites never tried before, 5 pages each (first run → after H11 and I6):

| Site | Page | First run | After |
|---|---|---|---|
| generatepress.com | `/` | 1.5 / 3.4 / 5.4 | 1.6 / 11.9 / 5.4 |
| | 4 more | ≤ 0.9 | ≤ 0.9 |
| themeisle.com | `/` | 14.7 / 71.5 / 4.4 | 14.6 / 71.5 / 3.4 |
| | `/why-join/` | 37.2 / 39.5 / 37.0 | 3.4 / 27.7 / 0.5 |
| | `/cookie-policy/` | 52.2 / 40.3 / 37.7 | 8.9 / 49.1 / 0.7 |
| | `/privacy-policy/` | 23.0 / 22.3 / 28.4 | 11.3 / 0.1 / 0.1 |
| | `/neve-testimonials/` | 26.1 / 56.0 / 34.4 | 21.9 / 55.8 / 34.4 |
| wordpress.org | `/` | 0.5 / 77.1 / 1.5 | the same |
| | `/download/` | 0.0 / 30.1 / 0.0 | the same |
| websitedemos.net/outdoor-adventure-02/ | home | the wrong site | 9.1 / 17.1 / 5.6 |
| | `/about/` | — | 12.3 / 1.6 / 3.0 |

Run-to-run noise is up to about 5 points on a page with motion (the same code gave 3.4 and 11.9 at 768 on
generatepress.com's home page).

### Still open (most valuable first)

1. **768 px.** The largest numbers left are all at 768: wordpress.org 77.1 and 30.1, themeisle.com 27.7–71.5. WordPress
   and its block themes switch layout at 782 px; the editor's `md` starts at 768, and the copy's `md` look is the one
   sampled at 782 (ledger I). Between 768 and 781 the copy shows the wider layout — a valid one, not a broken one, but not
   the live one, and "Compare" measures exactly there. Inferred from the sample widths (`md:782`) and from the mismatch
   being at 768 only; not confirmed by a side-by-side look. The fix is not the importer's: either the project's
   Tailwind `screens` follow the site (and the editor's canvas presets follow the project), or "Compare" measures at the
   widths the copy was sampled at and the report says "the site switches at 782 px, the copy at 768". The owner's call.
2. **themeisle.com at 375 px (8.9–21.9) and `/neve-testimonials/` (34.4 at 1440):** not diagnosed.
3. **A site in a folder keeps its addresses** (`/outdoor-adventure-02/about/`): the copy has no page at `/`. Not checked
   what the editor opens first. Rebasing the routes to the site's folder touches emit, the report and compare.
4. **Controls that only appear after a click** (a panel's own close button, submenus inside a phone menu) are not
   clicked: a panel that covers its own button closes by Escape or a link only (L15).
5. **A pick with no way back found** (L2): the capture sets the attributes back itself; a script that keeps its own
   state may then be out of step for the next control on that page. Not seen on the sites tried; inferred from the code.
6. **Other sites' controls not replayed:** generatepress.com 2 click items left, themeisle.com 2, wordpress.org 1 —
   not looked at (their clicks build elements, or the control wasn't reached).
7. **Elementor and Divi:** elementor.com still challenges the capture; elegantthemes.com (Divi) and kadencewp.com
   answer automated visits with a challenge or 403. No Divi site was measured.
8. **On the canvas a control doesn't open** (clicks select there): editing a panel while it is open has no way yet (L19).
9. From the growth pass's list, unchanged: phone samples from a fresh load, style variables, typed loss reasons, the
   Import tab's pictures, hover gaps, the editor's tagger, the layout-law decision, the cuts.

Review (four read-only passes: reuse, simplification, efficiency, altitude) — taken: one resize helper, one "back at
rest" test, no nullable wrapper, clearer names in `compact`, one plural rule in `utils/plural.ts`, "undone" by effect, one
probe per control (L9), a time budget for the probe with the read-only guard kept until the window closes, `aria-*`
state kept on controls (the script's flip was dead: the copy dropped those attributes). Not taken, on purpose: open
looks read live in the probe so that `revealed` (K) goes; one rest snapshot instead of per-click deltas; a narrower read
in `openLooks` (rules that mention what the click set); the animation-finish line shared across page-side readers; no
attribute filter in the probe's observer (`data-state`, `aria-pressed`).

Gate after (this worktree, before merging main): desktop 46 files, 492 passed / 5 skipped / 0 failed (before: 489 / 5);
app 1120 files passed / 1 skipped, 10,092 passed / 33 todo / 0 failed (before: 10,071 passed); the three lints,
`tsc --noEmit` and the snapshot check exit 0; `e2e/wp-import.spec.mjs` 1 passed.

Main merged in (`origin/main` at `34361ae`, 69 commits): three conflicts — the generated snapshot (rebuilt), the left
panel in `Editor.tsx` (main's floating panel, with the preview address this branch passes to it) and the import window
(main's rule that a folder import can't be stopped, #29, and its file count, #47; a website import still cancels). Gate on
the merged tree: desktop 48 files, 502 passed / 5 skipped / 0 failed; app 1155 files passed / 1 skipped, 10,506 passed /
33 todo / 0 failed; the three lints and the snapshot check exit 0; `e2e/wp-import.spec.mjs` 1 passed. Main's own counts
were not run apart: these are the merged tree's.

## "Exactly the Astro equivalent" (2026-11-27, night)

The owner's bar: "You add url of your wp site, you get exactly astro equivalent." From here on the measure is the copy
**built as a static site** (`astro build`) and opened in a plain browser, against the live page, at six device widths
(375 / 768 / 1024 / 1280 / 1440 / 1920) — not the editor's canvas at three. Decisions: growth ledger N, O, P, Q, A1,
O14.

### What was built

- **The copy's breakpoints are the site's (N, O).** A page is sampled at 375 px and at every width where its own
  stylesheets start another layout (for the rules that match something on it) — up to 12 samples; the project's
  `theme.screens` are those widths (`md` keeps its name where a start falls in its range, the others are `w600:`). The
  editor's canvas reads the project's screens.
- **Lengths that follow the window (P).** Any px part of a value that moves with the window is written as the line it
  moves along (`5vw`, `calc(10px + 2vw)`), a bend as `min()` / `max()` of two lines — also a bend a few px after a
  sample (P16), a zero that grows (P1), a px inside a `calc()` (P2). A line height written as a number stays that number
  (P15).
- **The page at rest (P11–P13, O14).** After a resize the capture waits for the page to answer; the scroll-through
  arrives at once on a theme with `scroll-behavior: smooth` (P12: it used to end a fifth of the way down, and lazy
  section backgrounds were missing); a stretch is sampled a pixel past its start, where a theme's script and its
  stylesheet agree (O14, Astra's header).
- **Pseudo-elements like any node (P14).** Their box is read while they have none (`display: none` for the read): the
  browser then says `auto`, `100%`, `calc(100% - 40px)` instead of the px it came to. They are in the fluid looks too.
- **`z-index` on a flex or grid item is kept (Q1).**
- **An image's file is the widest it shows or names (A1).**
- **"Compare with live site" loads the live page anew at each width**: what a visitor with that window gets.

### What each was, measured (built copy against live, % of pixels that differ)

| What | Where | Before | After |
|---|---|---|---|
| Breakpoints at the editor's widths | wordpress.org `/` at 768 | 65.6 | 0.0 |
| Six samples for eight layouts | wordpress.org `/` at 700 / 1024 | 20.1 / 33.4 | 0.2 / 0.0 |
| Smooth scroll: lazy backgrounds missing | websitedemos.net home at 375 / 768 | 6.6 / 13.8 | 0.0 / 0.0 |
| A pseudo-element's box as px | websitedemos.net home at 1280 / 1440 / 1920 | 7.3 / 10.8 / 17.7 | 0.0 / 0.0 / 0.0 |
| Script and stylesheet a pixel apart | websitedemos.net home at 1024 | 3.8 | 0.0 |
| `z-index` on flex items dropped | themeisle.com home at 375 / 1024 | 12.7 / 5.4 | 3.7 / 2.6 |
| The first look's image file | themeisle.com home at 768 | 30.5 | 3.5 |
| A numeric line height as px | generatepress.com `/terms-usage/` at 375 | 15 | 0.0 |
| A bend 7 px after a sample | wpbakery.com home at 1024 (after O14) | 13.3 | 0.0 |

Three of tonight's first fixes were wrong and were taken out again: waiting for a painted frame, then for an observer of
our own (the cause was the smooth scroll); reading the page's rules and working out the cascade by hand for
pseudo-elements (the overlay stayed px wide on the real site — the browser says the computed value by itself once the
pseudo-element has no box).

### Where it stands (round 11: five sites, five pages each, the first three built and compared)

Built copy against live, % of pixels that differ at 375 / 768 / 1024 / 1280 / 1440 / 1920:

| Site | Page | |
|---|---|---|
| wordpress.org | `/` | 0.0 / 0.0 / 0.0 / 0.0 / 0.0 / 0.0 |
| | `/about/privacy/cookies/` | 0.0 × 6 |
| | `/about/privacy/data-export-request/` | 0.0 / 0.2 / 0.2 / 0.0 / 0.0 / 0.0 |
| wpbakery.com | `/` | 0.0 × 6 (round 8; in round 11 the live page showed a "please accept cookies" placeholder at 1440 — 28.1 — and 0.0 again at 1400 / 1440 / 1500 when measured once more) |
| | `/checkout/` | 0.0 / 0.0 / 0.0 / 0.1 / 0.1 / 0.0 |
| | `/out/` | a redirect: nothing to compare |
| websitedemos.net/outdoor-adventure-02/ (Astra + Elementor) | `/` | 0.0 × 6 |
| | `/about/` | 0.0 × 6 |
| | `/services/` | 0.0 × 6 |
| | `/projects/` (measured apart, 375 / 1024 / 1440) | 34.9 / 60.3 / 27.3 — image carousels, see below |
| | `/contact/` (the same three) | 0.0 / 0.0 / 0.0 |
| generatepress.com | `/` | 0.0 / 4.4 / 2.6 / 3.8 / 4.3 / 3.0 — the hero's scripted demo, see below |
| | `/terms-usage/` | 0.0 / 0.1 / 0.1 / 0.9 / 0.0 / 0.0 |
| | `/lightweight-social-icons/` | 0.0 / 0.0 / 0.0 / 0.0 / 0.1 / 0.0 |
| themeisle.com | `/` | 4.0 / 1.3 / 2.0 / 1.8 / 0.9 / 0.7 (round 12, after Q5 and Q6; 5.9 / 3.5 before) |
| | `/why-join/` | 0.3 / 0.3 / 0.2 / 0.2 / 0.3 / 0.4 |
| | `/cookie-policy/` | 1.4 / 0.8 / 0.5 / 0.5 / 0.6 / 0.9 |

In the app ("Compare with live site", 375 / 768 / 1440, all five pages): wordpress.org ≤ 0.1; wpbakery.com 0.0 on four
pages (`/` 1.4 at 1440 — the same placeholder), `/awesome-testimonials/` 7.9 / 6.7 / 1.9 (a masonry grid, see below); the Astra demo 0.0–0.2 on four pages, `/projects/` 36.7 / 33.5 / 28.6; generatepress.com
≤ 0.2 on four pages, `/` 0.0 / 4.5 / 10.8; themeisle.com ≤ 1.4 on four pages, `/` 5.9 / 8.9 / 9.3.

Import: 47–88 s for five pages (as before). Compare: 70–125 s (was 25–55 s: both sides are loaded anew at each width).

### Not exact yet (most valuable first)

The pattern in what is left: where a stylesheet lays the page out, the copy is the page; where a script lays it out or
moves it — a carousel, a masonry grid, a typed demo, a breakpoint of its own — the copy holds what the capture saw.


1. **Carousels and sliders** (Elementor's image carousel: the Astra demo's `/projects/`, 27–60 %). The copy holds the
   slide the capture happened to see at each width, and how many slides show comes from the slider's own script
   (three at 1024 live, two in the copy). Needs three things: the page sampled before time moves it (autoplay held),
   a start found where a script — not a stylesheet — changes the layout (O11), and a script in the copy that slides.
1a. *(wrong, corrected the next day)* wpbakery.com `/awesome-testimonials/` (7.6 / 5.8 / 1.8) was read as a masonry
   grid a script lays out. It is a plain flex row. Below 992 px the difference was the row's clearfix `::after`, there
   only at those widths (Q6, already built when this was written — the page had not been imported again); at 1440 the
   cards' `align-self`, lost by the decoder (Q7).
2. **Scripted motion** (generatepress.com's hero: a demo that types and rearranges itself, 2.6–4.4 %): the copy is one
   frame of it.
3. *(done, Q6)* A pseudo-element that exists only at some widths (themeisle.com `/`: a card's dark overlay below
   960 px) is in the copy, and gone where the site has none.
4. *(done, Q5)* `content: url(…)` on a pseudo-element (themeisle.com's green check marks in lists) is the span's own
   `::before`.
5. **A script that switches a layout further than a pixel from every stylesheet's start** (O11): not seen.
6. **A picture scaled by the browser instead of the site's image CDN** (themeisle.com after A1): the CDN's file is
   whole pixels (285 × 321), the copy scales the full file (800 × 900 → 285 × 320.625) — 0.375 px a picture, a pixel
   by the end of the page, and every line of text below a picture sits a fraction of a pixel off: 4.0 % of the home
   page's pixels at 375 with every landmark in place. The price of one file for all widths.
7. **A `%` transform on a pseudo-element** arrives as a px matrix (no box-less read for transforms).
8. **Smooth scrolling** (`scroll-behavior`) isn't copied: the copy jumps where the site glides.
9. **Not measured:** an Elementor or Divi site of its makers (elementor.com, elegantthemes.com answer with a challenge);
   widths under 375; the editor's canvas presets against the project's breakpoints; menus opening on the canvas.
10. **The fit of a bending length** is three cases with their own tolerances; one rule — "the first of: one line, the
    end line, min/max of start and end line that passes through every look" — would replace them (review, not done).

## Sliders turn in the copy (2026-11-27, day)

The call on what a site's scripts lay out: **a generic replay** — one small script in the layout turns sliders from what
the capture measured, the way menus already open (L); the site's own slider code is not carried over. Decisions: growth
ledger R (and O11, Q7).

### What was built

- **Tracks (R1–R18).** A slider is told by what it is on the page — a row wider than the part that clips it, which a
  script moves sideways — never by a library's name. The copy holds its slides at rest: the copies a script made for an
  endless loop are out, and so is the offset the script gave the row (the px of whichever width and moment it was read
  at). The Astra demo's `/projects/` had its three carousels shifted by a stale offset at every width.
- **Parts a script makes anew (R18a).** Swiper renders its dots again at every resize: the numbered elements were gone
  and the new ones unknown, so the copy had no dots at all. An element that is what a gone child of the same parent was
  takes its place.
- **A start no stylesheet names (O11, R19).** Elementor's carousel shows three slides from 1024 px, its CSS turns to
  desktop at 1025; two from 767, its CSS at 768. What the page's scripts made of it is noted at every sample; where two
  neighbouring samples differ and the stylesheet's start between them doesn't explain it, the width where it flips is
  found by halving, and the page is sampled again with it.
- **What turns a track (R20–R27).** The click probe tells a control that turns a track from one that opens something:
  where each track rests is read just before a click and at once after it. Pressed twice, it is an arrow (a step) or a
  dot (a slide); a dot's siblings are told from the one measured.
- **The script (R28–R35).** In the layout of a site that has a track: arrows and dots turn the nearest track, a swipe
  turns one step, an endless row goes on (the slides coming in are appended as copies, the ones that left removed), one
  that ends stops at its last slide. The dot that is on follows. A track the capture saw turn twice by itself turns by
  itself, as often.
- **Said from where it matters (Q7).** A flex item's `align-self`, the same at every width, in a row that is flex only
  from 992 px, was never written: the decoder compared each sample with the one before, also where that one said
  nothing.
- **One pixel is a stretch (O4).** A site with rules at both `min-width: 768px` and `max-width: 768px` has two starts a
  pixel apart; starts closer than 8 px used to be merged. websitedemos.net/interior-designer-02/ was the phone layout
  at 768 on every page.
- **Which number a line height is (P15a).** eidel.io, a site imported here before: every part in place, 0.6–3.2 % of
  the built site's pixels off (0.0 in the editor's preview). Two things at once. A site build keeps six digits of a
  number, so a line height "to its last digit" never reached a built page. And the browser tells the same number for
  `1.3333333` as written (19.984 px on 15 px of type) and for Tailwind 4's `calc(2 / 1.5)` (32 px on 24): only the
  line the element lays out says which. The copy now carries the six-digit number that gives that height.
- **What a review found.** Four reviewers read the change (reuse, simplification, efficiency, depth). Taken: a dot's
  slide is told by the slide's content, not by counting from where the row happened to rest; the script state is kept
  part by part, so a picture's "loaded" class arriving between two samples no longer ends the search for the page;
  slides with a width of their own (a logo strip) no longer make a start at every slide's width of window; no wait
  added to every page (the first build had one of 0.6–3 s); the sibling rule is bounded by the number of slides; only
  an inline `transform` makes a track; a second look, after a script's own start is found, only takes the stretches
  that start changed.

### Measured (built copy against live, % of pixels that differ at 375 / 768 / 1024 / 1280 / 1440 / 1920)

| Site | Page | Before | After |
|---|---|---|---|
| websitedemos.net/outdoor-adventure-02/ | `/projects/` (three carousels, dots) | 34.9 / – / 60.3 / – / 27.3 / – | 0.0 / 0.0 / 0.1 / 0.1 / 0.1 / 0.1 |
| | `/`, `/about/`, `/services/`, `/contact/` | 0.0 × 6 | 0.0 × 6 |
| websitedemos.net/interior-designer-02/ (first measured today) | `/about/` | 0.0 / 25.8 / 0.0 / 0.0 / 0.0 / 0.0 | 0.0 × 6 |
| | `/services/` | 0.0 / 31.9 / 0.0 / 0.0 / 0.0 / 0.0 | 0.0 × 6 |
| | `/` (a carousel that turns by itself; a background slideshow) | 4.2 / 52.3 / 7.7 / 8.6 / 7.7 / 5.7 | 0.5 / 0.7 / 1.2 / 0.4 / 0.3 / 0.2 |
| websitedemos.net/hotel-02/ (first measured today) | `/` (a carousel that turns by itself) | — | 2.4 / 2.3 / 2.5 / 3.4 / 3.1 / 1.2 — the carousel's band only: which slide is in front when the shot is taken |
| | two room pages | — | 0.0–0.1 |
| wpbakery.com | `/awesome-testimonials/` | 7.6 / 5.8 / – / – / 1.8 / – | 0.0 / 0.0 / 0.0 / 0.1 / 0.1 / 0.1 |
| eidel.io | `/` | 3.2 / 1.6 / 1.2 / 1.0 / 0.9 / 0.6 | 0.0 × 6 |
| | `/about/` | 0.7 / 0.5 / 0.4 / 0.3 / 0.3 / 0.2 | 0.0 × 6 |
| | `/contact/` | 1.8 / 1.9 / 1.4 / 1.2 / 1.0 / 0.8 | 7.2 / 1.9 / 1.4 / 1.2 / 1.0 / 0.8 — the site's "verify you are human" box (Cloudflare) is not in the copy; nothing else differs |
| wordpress.org | every page, between 930 and 959 px | one menu item fewer than the site (its navigation script shows it from 930: no stylesheet says so) | a breakpoint of the copy (`w930`) |

("Before" for the two sites first measured today is the same day's build before O4 and before copies marked `inert`
were told as copies.)

In a plain browser on the built copies (not the editor): outdoor-adventure's dots go to their slides and the dot that
is on follows, a mouse or finger swipe turns one step; generatepress.com's "Previous quotes" / "Next quotes" step, the
row stops with its last card at the window's right edge and the arrow that leads no further is disabled; the two
sliders that turn by themselves came out endless with intervals of 5.5 s and 5 s, arrows and dots wired.

Nothing else moved (round 20, the four older sites, the first three pages of each built and compared): wordpress.org
0.0 × 6 on two pages and ≤ 0.2 on the third; wpbakery.com `/` 0.0 at 768–1440 (at 375 and 1920 the live page showed
its "please accept cookies" placeholder again: 15.0, 34.7) and `/checkout/` ≤ 0.1; themeisle.com `/` 4.0 / 1.3 / 2.0 /
1.8 / 0.9 / 0.7 and its two inner pages ≤ 1.4, as before; generatepress.com `/` 0.0 / 4.4 / 2.6 / 3.8 / 4.3 / 3.0 and
its two inner pages ≤ 0.9, as before.

Import, five pages: wordpress.org 85 s (51 before: every page has the navigation's own start — found, and two
stretches looked at again — and more one-pixel stretches); outdoor-adventure 102 s (88); themeisle.com 80 s (66);
wpbakery.com 68 s (62); generatepress.com 47–50 s (as before); interior-designer 86 s; hotel 104 s.

### Not exact yet (most valuable first)

1. **A slider that turns by itself can't be compared still**: the copy starts on the same slide as the site and turns
   as often, but a shot taken seconds after load catches each on its own slide (hotel-02 `/`: 1–3 %).
2. **Scripted motion** (generatepress.com's hero: a demo that types and rearranges itself, 2.6–4.4 %): the copy is one
   frame of it. A background slideshow (interior-designer-02 `/`) likewise.
3. **A picture scaled by the browser instead of the site's image CDN** (themeisle.com `/`: 4.0 / 1.3 / 2.0 / 1.8 / 0.9 /
   0.7): a fraction of a pixel a picture, as before.
4. **Sliders the track rule leaves as they were captured** (R5–R8): slides placed one by one or faded, a row that rests
   on a centred slide, a slider a script only makes on phones, one whose script starts its turn a moment after the
   click (its controls stay "Reacts to clicks" items).
5. **Looks that move with the slide in front** (a bigger middle slide; a greyed arrow): stay where the capture saw them.
6. **A script's own start past the page's last stylesheet start** isn't looked for (R19d).
7. **A third party's widget a script puts in** (eidel.io `/contact/`: Cloudflare's "verify you are human" box in the
   form) is not in the copy; the form itself is an item of the report.
8. *(done, L25)* A control that recolours the page (the Astra demo's "Customize" swatches) had every part's border,
   underline and rule colours as looks of their own: about 24,000 classes, 814 KB of markup in the five-page copy.
   What only follows the text colour is the colour's look: 637 classes, 163 KB; a swatch still recolours the page.
9. **wordpress.org's phone menu covers its own button**, and its "Close menu" button isn't wired: it closes by
   opening Search.
10. **Not measured:** Slick, Owl or Splide sliders (the five sliders seen are all Swiper, in three shapes); how a track
   behaves on the editor's canvas; widths under 375; a Divi site.


### Phone menus (the same day, from a second session)

`ab0d8e7` and `ae7339d`: a menu whose state is a class on `<body>` (Astra) opens in the copy — what a click changed is
judged for the page as a whole and set again as what changed, not as whole attribute values (L9, L22, L23); a click is
judged where its transition ends. In the built copies: the Astra demo's "Main menu toggle" opens five links at 375
and closes again; wordpress.org's "Open menu", "Open Search" and the desktop "About" and "Resources" submenus toggle.
Pixels as before on both sites.

## Content from the site's own data (2026-11-27, evening)

The owner imported ma.tt with the test build: ten pages came in (the test cap), the nine oldest posts, their comments
as static markup — "the system did not understand that there were comments". Two days had gone into pixels on demo
sites while the first thing a real user does — bring a blog with thousands of posts over — had never been run.
ma.tt says what it holds without a login (`/wp-json/wp/v2/`): 5,735 posts, 27 pages, 46,334 comments.

### What was built (growth ledger, S)

The look comes from a few captured pages; the content comes from the site's data and is poured into that look. A URL
is still all the user gives.

- **Reading** (`siteContent.ts`): the public REST API with the capture session, 100 a request, four at once, until a
  page comes short where a proxy strips the count headers. Which types are content is told by their answers.
- **Samples** (`chooseSamples`): twelve posts are captured — two thirds of the commonest design, with and without
  comments, the rest showing what else the posts are made of. A monster (a gallery of a hundred photos) is no sample.
- **The body and the comments are found, not guessed** (`pour.ts findBody`, `comments.ts findComments`): the run of
  nodes whose letters are the record's content's; the elements that carry a comment's id.
- **One learner** (`learn.ts`): a field is a recipe of fixed text and the record's facts that writes the samples — the
  same for a post's fields, a card's and a comment's. It is strict about what a sample teaches (two samples per case; a
  part a sample lacks must be explained) and then tolerant of real pages (the recipe most samples teach).
- **Looks are values** (`template.ts` `looks: 'values'`): records of one type are one thing, so an element keeps its
  place whatever its look; the route writes the look by the post's format, else the commonest.
- **Comments are data** (`src/data/<collection>-comments.json`) rendered by one component that calls itself for
  replies; its item is the samples' own, its fields expressions over the comment.

### Measured on ma.tt (the real app, then `astro build`)

| | |
|---|---|
| Import, URL to editor | 9 min (542 s): reading the API, capturing 40 pages (28 pages, 12 posts), 490 MB of files |
| Entries | 5,730 posts (11 captured, 5,719 written from the data); 6 left out (an address another page has) |
| Comments | 41,793 as data (23 MB), under their posts |
| `astro build` | 5,758 pages in 3 min 1 s |
| A post never captured (`/2025/11/creed-update/`) | title, date, body, quotes, and its seven comments with avatars, dates as the site writes them and threaded replies — beside the live page, the same but for what is listed below |

The first run poured nothing: twelve samples chosen by coverage alone were seven designs (ma.tt lays out each post
format differently), and no three shared a template. The replay of that build from the captured pages (seconds, not
nine minutes a try) is what showed it — and every bug after it.

### Not the same yet (most valuable first)

1. **Pictures of the posts written from the data stay on the old site** (34,480 on ma.tt), said in the Import tab with
   "keep it running". Sanity's and EmDash's migrations bring media over as a step of its own; a project's files live in
   the editor's store today (500 MB, 2,000 files), which a site this size outgrows — a storage decision first.
2. **A post format takes the commonest design** unless two findable samples of it were captured (ma.tt: asides, quotes,
   links show a title and the standard frame).
3. **What only the captured posts have**: related posts (Jetpack computes them), the meta description and share picture
   (cut from the excerpt by a rule the data doesn't give), the comment count's sentence where the site counts pingbacks.
4. **Category, tag and date archives, and page 2 of the blog** aren't pages of the copy; links to them point at the old site.
5. **New comments**: the form is the site's, and sends nothing. A service is a product choice.
6. **The post author's own look in comments** (ma.tt: green) is the commonest look; pingbacks aren't in the data.
7. **Drafts, private posts, plugin fields**: only a logged-in source has them (an export file, an application password).

