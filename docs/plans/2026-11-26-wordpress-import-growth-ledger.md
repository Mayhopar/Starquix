# WordPress import — growth pass: design ledger

2026-11-26 · follows the review `REVIEW-2026-11-26-wordpress-import.md` (main checkout) · base `54916cc`.

Every case below has a decided behaviour. "Reported" means an item in the import report (section F), never the console.

## A. Media and controls (review zone 1)

### Images

| # | Case | Decision |
|---|---|---|
| A1 | `<img src>` only | The widest file the image shows or names, downloaded. Shows: `currentSrc` (else `src`), now and at every sampled width. Names: an attribute of its own whose name ends in `src` and holds one address (`data-src`, an image CDN's `data-opt-src`) — when it is the same picture, wider: the same shape to 2 % (a `data-hover-src` or `data-zoom-src` names another picture). Every file is loaded once and measured in its own pixels (an image's `naturalWidth` is its `sizes` slot when a `srcset` picked it). themeisle.com (Optimole) picks a file by the size the image has at that moment: the first look got a 556 px file, and a card that shrinks to its picture was 556 px wide in the copy where the site shows 678 (a third of the home page's pixels at 768); resized, the page settles on files no visitor gets (126 px) — the full one is only named. Ties keep the one shown first; the file it replaces is still downloaded (something else may show it). shortcut: other names a loader may use (`data-orig-file`) aren't asked |
| A2 | `<img srcset sizes>` | `srcset` and `sizes` kept. Every candidate is an asset; `src` is the widest file the capture showed (A1) |
| A3 | A candidate URL with a comma in it (`/cdn-cgi/image/f=auto,w=1232/…`) | Parsed by the HTML rule: a URL is a run of non-spaces, a comma ends a candidate only before a space or the end |
| A4 | A candidate that wasn't downloaded (failed, too big, over the cap) | The `srcset` is kept whole or not at all. With `w` descriptors the browser picks only among what is listed, so a subset without the large sizes would show a blurry image; without `srcset` it shows the image's own file. `sizes` goes with it |
| A5 | `<picture>` with `<source srcset media type sizes>` | Sources kept with those attributes; a source whose `srcset` is not whole (A4) goes, and the browser falls through to the next source or the `<img>` |
| A6 | More assets than the cap (1,500) | First every image's own file, then videos and posters, then the extra `srcset` sizes — so the extra sizes of early pages never push out a later page's only image. What stays remote is reported |
| A7 | `data:` images | Kept inline, as before |
| A8 | Lazy loaders (`data-src` swapped in on scroll) | Attributes are read after the scroll-through, so the real ones are captured. Below 36,000 px (the scroll limit) placeholders stay: reported under F |
| A9 | `width` / `height` attributes | Not copied: their effect (size, `aspect-ratio`) is already in the classes |

### Video and audio

| # | Case | Decision |
|---|---|---|
| A10 | `<video src>` / `<video><source src type>` | `src`, sources, `poster` kept; files up to 25 MB downloaded like images (`/wp-assets/<hash>.<ext>`) |
| A11 | Playback and control state | Taken as it is now, not as the markup declared it: `autoplay` when the media is playing at rest (a video a script started starts by itself), `muted`, a box's `checked`, an option's `selected`. `loop`, `controls`, `playsinline` are attributes like any other |
| A11b | Which attributes travel | The capture takes every attribute except `class`, `style`, `data-*` and `on*`; the app's one allow-list (decode.ts `ATTRS`) decides what the copy carries |
| A12 | A file over 25 MB, or one that fails | Stays on the old host; reported |
| A13 | `blob:` / MediaSource video (a player script) | No file to copy: the element stays, empty; reported |
| A14 | `<audio>` | Kept like video (it was dropped) |
| A15 | `<track>` (subtitles) | Still dropped — shortcut, named in the code |

### SVG

| # | Case | Decision |
|---|---|---|
| A16 | Inline `<svg>` styled by site CSS (fill, stroke, colour, margin, size per width) | The `<svg>` is an element like any other: its captured classes per breakpoint, its own attributes (`viewBox`, presentation attributes), and its inner markup raw. `fill*` / `stroke*` are captured and inherit like the specs say |
| A17 | `width` / `height` attributes on the root | Dropped: the computed size is in the classes at every breakpoint (was: one desktop size) |
| A18 | `<use href="#id">` whose target is elsewhere in the page (a hidden sprite) | The target is copied into this SVG's `<defs>` |
| A19 | `<use href="/sprite.svg#id">` (a sprite file) | Not inlined — shortcut, named in the code; the icon is blank |
| A20 | Capture markers and scripts in the markup | No `data-sq-n` (only the inner markup is taken); scripts and `on*` handlers scrubbed as before |
| A21 | CSS rules on shapes inside the SVG (`.icon path { fill }`) | Not carried — shortcut, named in the code. A `<style>` inside the SVG still works (it is in the markup) |
| A22 | UA defaults for `<svg>` | Probed on a real SVG element (namespace), so `overflow: hidden` is a default, not a class on every icon |

### Form controls and tables

| # | Case | Decision |
|---|---|---|
| A23 | `<option>`, `<optgroup>`, `<fieldset>`, `<colgroup>`, `<col>` | Kept as themselves (they became `<div>`) |
| A24 | `checked`, `selected`, `disabled`, `required`, `multiple`, `readonly`, `min`, `max`, `step` | Copied |
| A25 | `action` / `method` | Still not copied: a form is reported and wired by the user (ledger of 2026-11-25) |

## B. Viewport-relative lengths (review zone 1)

| # | Case | Decision |
|---|---|---|
| B1 | A length that follows the viewport (`80vh`, `5vw`, `calc(1rem + 2vw)`) | After each breakpoint's sample, three more looks: 8 px wider, 16 px wider, 100 px shorter. A px value that moved in line with the width (the second step equals the first) or with the height is written as that line: `5vw`, `50vh`, `calc(10px + 2vw)` |
| B2 | `clamp()` | Exact while it is on its slope; at a bound it is a constant, as captured. Past the next bound it is wrong until the next breakpoint's sample — accepted |
| B3 | A px value a script sets from the window (a slider's slide width) | Reads as linear too, and becomes fluid: closer to the live site than a frozen number |
| B4 | A value that moved with both the width and the height (vmin, vmax, a `%` of a box that follows both) | Left as px |
| B5 | The wider look crosses one of the site's own media queries | A step, not a slope: the second look (16 px) doesn't continue the first (8 px), so the value stays px |
| B6 | A slope steeper than 200 (`200vw`) | Left as px: a measuring accident, not a design |
| B7 | A resize starts a transition | Read where it ends (the animation is finished first) |
| B8 | Cost | Three resizes (120 ms each) and a diff-only read per breakpoint: about 4 s a page (the fixture e2e: 1.1 → 1.2 min for 10 pages). Nothing moved 8 px wider → the 16 px look is skipped |
| B9 | The old rule "exactly the window's height is `100vh`" | Removed: B1 covers it |
| B10 | The window after the looks | Back to the last sample's size before clicks are probed |

## C. Post types, dates, constant lists (review zones 5 and 10)

### Which pages are one template

| # | Case | Decision |
|---|---|---|
| C1 | WordPress core sitemap `wp-sitemap-posts-<type>-<n>.xml` | The URLs in it are of that type |
| C2 | Yoast / Rank Math `<type>-sitemap<n>.xml` | Same |
| C3 | A sub-sitemap with any other name, or one flat `sitemap.xml` | No type: the URL rule as before (pages under one first segment) |
| C4 | Type `page` | Never one template by type — pages are designed one by one. The URL rule still applies (`/services/a/`, `/services/b/`) |
| C5 | Any other type (post, product, a custom type), whatever its URLs: `/hello-world/`, `/news/a/` + `/tech/b/`, `/2024/05/x/` | One group. It becomes a collection when 3 or more of its pages rebuild from one template, as before |
| C6 | Where that collection's route lives | Under the first URL segment all its pages share (`/blog/…` → `src/pages/blog/[slug].astro`); none shared → the site root, ids keep their path (`[...slug]` when an id has a `/`) |
| C7 | Its name | The shared segment as before; none → the type (`post` → `posts`) |
| C8 | Two groups wanting the same route file (two flat types at the root) | The larger keeps it; the other's pages stay pages (reported, F) |
| C9 | A URL listed in two sub-sitemaps | Its first type |
| C10 | The 5.5 s still wait, and "Compare with live site"'s page pick | Per group as before — now a flat post type is one group, not a group per post. The report records each page's group |

### Dates

| # | Case | Decision |
|---|---|---|
| C11 | A text every entry shows that is its publish day, in English (`May 10, 2025`) | As before: a `date` field and the `Intl` format that reproduces every value |
| C12 | The same in the page's language (`3. Oktober 2026`) | The day comes from what the page says about itself (`article:published_time`, JSON-LD, `<time datetime>`); formats are tried in English, then in the page's `lang`. A `date` field when one format reproduces every entry's text exactly |
| C13 | A language whose WordPress format `Intl` doesn't produce (`3 Ottobre 2026`, `3 октября 2026`) | Stays text, as before — never a date that renders differently |
| C14 | Dates inside list items (a card's date) | As before (parsed from the text): an item has no page of its own to ask |

### Lists

| # | Case | Decision |
|---|---|---|
| C15 | A list that renders the same on every entry and links to no collection (a menu, share links) | Template markup, not fields: nothing is copied into each entry. Decided after links are known |
| C15b | A list of other entries that happens to be the same on every entry ("recent posts") | Stays bound to them: a slug list and their card, as before |
| C16 | A list that differs anywhere (even one class) | List fields, as before |
| C17 | A list found on one page only (a Blog list candidate) | Items, as before |

## D. Head and addresses (review zone 7)

The copy's head is written in the shape the editor's SEO panel reads and edits (`store/seo/headSeo.ts`): the layout's
guarded tags fed by props, each page's values as attributes on its layout tag, a post's values in its frontmatter under
the editor's own keys (`ogImage`, `ogTitle`, …). Checked by reading every page back with the editor's reader.

| # | Case | Decision |
|---|---|---|
| D1 | Title, description | As before (layout props) |
| D2 | `og:title`, `og:description` on a page | The page's `shareTitle` / `shareDescription`, as written (even when equal to the title: the site said it) |
| D3 | The same on collection entries | The route passes `post.data.ogTitle ?? <the title>` / `post.data.ogDescription ?? post.data.description`: an entry carries the field only where its share text differs. Was: every entry showed entry 1's |
| D4 | `og:image` (+ `og:image:alt`) | Downloaded like any image; the page's `image` / an entry's `ogImage`. The layout makes it absolute from the site address. Not downloaded → the old URL stays |
| D5 | `robots` with `noindex` | `noindex` on that page / entry. Other robots hints (`max-image-preview`…) are dropped: the editor models the one that matters |
| D6 | `rel=canonical` pointing at the page itself (what WordPress prints everywhere) | Not stored: it says nothing the address doesn't, and a frozen copy would go stale on a rename |
| D7 | `rel=canonical` pointing elsewhere | Kept as that page's / entry's `canonical` |
| D8 | `og:url` | Never a frozen literal: the layout writes it from the site address and the page's own path, when the live site had it |
| D9 | `og:site_name`, `twitter:site` | Site-wide literals in the layout (the editor's site name and X handle), from the first page that has them |
| D10 | Other `property` metas and `twitter:*` (`og:type`, `og:locale`, `article:*`, `twitter:card`) | Per page as written. For a collection: the ones every entry has alike stay in the route; ones that differ per entry (`article:modified_time`) are dropped |
| D11 | `twitter:title` / `description` / `image`, `og:image:secure_url` | Dropped where they repeat the Open Graph value (X falls back to it); kept where they differ |
| D12 | Favicon: `link[rel~=icon]`, `apple-touch-icon` | Downloaded; literals in the layout (the editor's favicon field reads the first). No link tag → `/favicon.ico` is fetched and, when the site has one, becomes the layout's icon like any other |
| D13 | JSON-LD on a page | One `<script type="application/ld+json">` inside the page's layout tag, pretty-printed (the editor's form); several scripts → one array. Not valid JSON → left out, reported |
| D14 | JSON-LD on collection entries | The editor's own form for posts (a `BlogPosting` built from each entry's fields), added by the editor's writer when the live entries had structured data. The site's richer graph is not copied per entry — reported |
| D15 | Language | One language on every page → a literal on the layout's `<html>` (the editor's site language). Several → a prop per page, as before |
| D16 | Body classes | The same on every page → a literal on the layout's `<body>`, edited once. Different somewhere → a prop per page, as before |
| D17 | Site address | `site` in `astro.config` = the imported site's origin (a migration keeps its domain; editable under SEO → Site). The sitemap is turned on with it (the editor's own switch: `@astrojs/sitemap`, `robots.txt`) when the live site had one |
| D18 | A slug with letters outside ASCII (`/über-uns/`, `/о-нас/`) | Kept as written: the address must not change. Only characters a route file can't carry (`[ ] ? # % \ : * " < > |`, a leading `_`) become `-` |
| D19 | Two pages whose addresses become the same file (case, the characters of D18, a query string) | The first is imported; the others are reported (F) — never silently dropped |
| D20 | `hreflang` alternates | Not copied (multilingual is out of scope v1); their presence is reported (F) |

## E. Shared header and footer (review zone 3)

Measured on today's imports (base `54916cc`):

- elementor.com, 10 pages: 9 have `header · main · footer`, `/affiliates/signup/` has none of it → no header for anyone.
  The 9 headers also differed from each other by two things: the capture's own `data-sq-n` numbers inside the icons'
  raw SVG (fixed by A20), and a language switcher whose links point at the same page in another language
  (`/de/`, `/de/domains/`).
- wpbakery.com, 10 pages: 9 start with the same promo bar and menu (they became components named `BlackFridaySale`
  and `Features`); the home page is built differently.

| # | Case | Decision |
|---|---|---|
| E1 | Every page has the same wrappers, header and footer | As before: one layout, nothing new in it |
| E2 | Some pages lack the wrapper chain the others share (a landing page on a blank template) | The chain shared by the largest group of pages is the layout's — at least 3 pages and half the site. A page outside it is `bare`: the layout renders only its content |
| E3 | Some pages lack the header (or footer) the others share, or have another one | The leading (trailing) parts shared by the largest group — at least 3 pages and half of the framed pages — are `SiteHeader` (`SiteFooter`). Membership is all or nothing per side: a page outside passes `header={false}` (`footer={false}`) and keeps whatever it has as its own content |
| E4 | "Shared" means | Rendered alike; or alike but for which link carries the "you are here" look (as before); or alike but for a link that is a constant plus the page's own address (E5) |
| E5 | A link that differs on every page as `<constant> + the page's own address + <constant>` (a language switcher, "share this page", a login link that returns here) | One expression from the page's address (`Astro.url.pathname`, or the full address from the site address) — the same component everywhere |
| E6 | Fewer than 3 pages, or no group reaches half | No shared chrome, as before |
| E7 | A page's own parts beside the wrappers | Named slots, as before (framed pages only) |
| E8 | Collection entries | The route passes its first entry's membership. Entries with mixed membership don't rebuild from one template, so they stay pages (the fit check, as before) |
| E9 | A block equal to the footer that sits elsewhere on a non-member page | Stays that page's content (possibly its own component): not merged with `SiteFooter` — accepted, named here |

## G. The editor's "margins stay inside" rule (found while measuring)

The editor ships one base rule in every project (`sq-variables.css`, owner ruling 2026-09-11): `display: flow-root` on
every block container, so a child's margin never leaves its parent. The capture reads a page laid out by browser
defaults. Under the rule the copy lays out differently — measured on wpbakery.com `/video-tutorials/` at 375 px:
Bootstrap's clearfix stops clearing (the float grid has holes, the page is 10,389 px tall against 9,374 live), and
margins stop collapsing through wrappers. With plain blocks: 9,375 px, no element off by more than 3 px.

| # | Case | Decision |
|---|---|---|
| G1 | Block containers in an imported copy | Plain blocks, as captured: one rule in the import's own `wp-base.css` (an element selector outranks the editor's `:where()`; any utility still wins). The same reasoning that turned Tailwind's preflight off: the styles were captured against browser defaults |
| G2 | The owner's rule in imported projects | Not in force there: margins collapse as on the live site. **The owner's call to reverse** — the alternative is to keep the rule and add `block` only on the elements where it changes the picture, found by measuring each page with the rule switched on (slower capture, a class on those elements) |
| G3 | New elements the user adds in the editor | Plain blocks too (the rule is site-wide). Accepted with G2 |

## F. Nothing lost silently (review zone 6)

The report said what the copy doesn't *do*. It now also says what the copy doesn't *have*. Same file, same panel, same
"data, not words" rule: each loss is an item of a new kind; `describe()` and `promptFor()` word it.

| kind | What it is | Where it is noticed |
|---|---|---|
| `page` | A page that isn't in the copy | The importer (capture failed, the site answered with an error); the build (its address is another page's file); discovery (the sitemap lists more than the import takes) |
| `file` | A file the copy shows that still sits on the old site | The build: an image, video, audio, poster or font whose download failed, was over 25 MB, or fell past the asset cap |
| `link` | A link to a page of the same site that wasn't imported (an archive, `/page/2/`, a page past the cap) | The build: every same-site link that isn't an imported page or a file |
| `left` | A part the copy leaves out | The build: `<canvas>`, `<object>` / `<embed>`, a video or audio with no file to copy |
| `note` | A fact about the whole site the user must know | Scripts weren't copied (the hosts they came from: analytics, chat); other languages exist (hreflang); posts' structured data was rebuilt from their fields; pages hidden from search engines |

| # | Case | Decision |
|---|---|---|
| F1 | The same loss on many pages | One item; `pages` lists them (as for behaviours) |
| F2 | Many files of one reason (400 images past the cap) | One item per reason, with the count; the addresses in its `content` (bounded) |
| F3 | Many link targets | One item per target, the most linked first, at most 40; the rest in one "and N more" item |
| F4 | A page that answered 404 / 403 / 5xx, or a challenge page | Not imported (was: its error body became a page). `page` item with the status |
| F5 | A page whose capture threw (timeout, crash) | `page` item with the error's first line (was: console only) |
| F6 | A capped sitemap | One `page` item: "the sitemap lists more pages than the N imported" — the count when known |
| F7 | A `srcset` size that wasn't downloaded | No item: the image shows its own file (A4) |
| F8 | A row for something not in the copy (a page, a file) | Opens the page it was noticed on, selects nothing (as popup rows do) |
| F9 | Old reports (no such kinds) | Read as before; unknown kinds were already skipped |
| F10 | Item caps | As before: 300 items in all; kind order puts pages first — what is missing outranks what doesn't move |
| F11 | A captured page whose copy can't be built (a fault in the importer itself) | That page is a "page not imported" item with the reason; the others are imported. Never the whole import lost after the capture (found on wpbakery.com: one hover look crashed the build of every page) |

## H. The import run (review zone 9)

| # | Case | Decision |
|---|---|---|
| H1 | The address redirects to another origin (`example.com` → `www.example.com`, http → https) | Discovery follows it first: the pages are those of where the site lives (was: every sitemap URL dropped as foreign, one page imported) |
| H2 | No sitemap at the usual addresses | `robots.txt`'s `Sitemap:` lines; then the links of the home page (same site, one level, 50 at most) — the design's "then follow links" |
| H3 | Cancel while importing (the Cancel button, the ✕, Escape: closing the window is cancelling) | Stops: no further page is captured, open capture windows close, downloads stop, nothing is created, nothing is said (was: the window closed and the import went on, then opened the project) |
| H3a | Cancel during the last step, the write of the project | The write is never left half done: the project is in the list, and isn't opened |
| H3b | A capture failing because its window was closed by Cancel | Not a "page not imported": the import is over |
| H4 | Progress | A phase and a count on the Import button: "Finding pages…", "Capturing 12 of 108…", "Downloading 340 files…" ("Downloading fonts…" when there are no files), "Building the project…" (was: a capture count that froze during downloads) |
| H5 | The project would exceed the importer's limits (2,000 files, 500 MB) | Files are dropped from the end of the wanted list (extra `srcset` sizes first) until it fits; what stays remote is reported (F). Never a failed import after the whole capture |
| H6 | A file over 25 MB | Not read past the limit; reported (F) |
| H7 | Two imports at once | The Import button is busy while one runs (as before) |
| H8 | The window says | "Import project" where there are two ways in (the desktop app: a folder, a website); in the browser, where only a folder can be imported, it stays "Import Astro project". One hint line, about the way in use: a typed address wins over a picked folder, in the hint as in the import |
| H11 | A site that lives in a folder of its address (a multisite's `/shop/`, a blog at `/blog/`) | A site is where its sitemap is: a sitemap in the folder the address names makes that folder the site — its pages are the ones inside it, the folder is its home (was: the site at the top of the address, i.e. the wrong site). No sitemap there: the site at the top, whatever page of it was pasted. A site in a folder is a site of its own: its home is the copy's `/` and its pages' routes are told from the folder (`/shop/tents/` → `/tents/`) — with the whole path, every page shared one first segment and four separate pages of an Astra demo were folded into one collection. A page's live address is its route inside that folder (compare, the Import tab, the agent's prompt). Serving the built site under the folder again is Astro's `base` — not set by the import |
| H9 | After the import | The editor opens on the Import tab while the report is untouched: something in it, nothing resolved, never compared. Once the user has worked with it, the project opens on Layers like any other |

## I. Where each breakpoint is sampled (found while measuring)

The copy has the editor's six breakpoints; a site switches layout wherever its media queries say. elementor.com keeps a
"laptop" layout up to 1280 px (`max-width: 1280px`: a hamburger instead of the menu). The `xl` sample was taken at
exactly 1280 — the laptop layout — and shown up to 1535: no desktop menu at 1440.

| # | Case | Decision |
|---|---|---|
| I1 | A site's switch widths | Read from the page: every width its media queries name (`max-width: 1280px` → the layout changes at 1281; `min-width: 48em` → 768; `width <= 767px` → 767 and 768). Observed, not recognised — the Elementor-only reading of `elementorFrontendConfig` is gone |
| I2 | Where a breakpoint is sampled | Inside its range (`xl`: 1280–1535), the site's switch widths cut stretches of one layout each; the sample is taken at the start of the longest stretch: the layout the site has over most of the range (`xl` at 1281 for elementor.com) |
| I3 | The phone sample | Always 375 px: phones are that wide, whatever stretch is longest below 640 |
| I4 | No switch inside a range, or stylesheets the page can't read (another origin's) | The range's own start, as before |
| I5 | The layouts of the shorter stretches | Not in the copy (one layout per editor breakpoint) — accepted; a `differs` item when Compare sees it |

Found on themeisle.com (2026-11-27): the capture window sat on this computer's display, so a site's device rules applied
to every sample — `@media (min-device-width: 1200px) and (max-device-width: 1600px) and (-webkit-min-device-pixel-ratio: 2)
{ body { zoom: 90% } }` put `zoom: 0.9` into the copy at all six breakpoints, phones included.

| # | Case | Decision |
|---|---|---|
| I6 | What screen the page is sampled on | A plain one of the sampled size: one CSS pixel per device pixel, the screen as wide as the page (the same emulation "Compare with live site" already used) — never the importing computer's display. The copy no longer depends on which machine imported it |
| I7 | Which image file a `srcset` picks | Still read when the page has loaded (on the real display); the whole `srcset` is kept where every file downloads, so the visitor's browser picks by its own screen |
| I8 | "Compare with live site": how each side gets to a width | Both are loaded anew at each width — what a visitor with that window gets (was: opened once at 1440 and resized down). Resized, a page may sit in a state no visitor sees: themeisle.com's image CDN picks each file by the size its image had before the resize, and a browser keeps the larger file of a `srcset` it has already loaded — with only the live side loaded anew the copy's pictures differed at 375. Cost: a load per width and side — a compare of five pages took 25–55 s, now about two minutes |

## J. Hover looks (review zone 2)

The capture can't hover every element. It switches every `:hover` rule on at once instead: each rule is written again
— its twin — with `:hover` replaced by a condition that is always true and weighs the same (`desktop/src/wp-import/hover.mjs`).
The page with the twins applied is "everything hovered"; what differs from the rest sample is a hover look, and the twin
that matched says whose hover it waits for. Measured, like everything else: the stylesheet is only asked which rules
hover and on whom.

| # | Case | Decision |
|---|---|---|
| J1 | A `:hover` rule on the part itself (a link, a button) | `hover:` classes with the measured values |
| J2 | A rule whose hovered element is an ancestor (`.card:hover .title`, a dropdown `li:hover > ul`) | `group-hover/<name>:` on the part, `group/<name>` on the ancestor. The name is the ancestor's depth (`d7`): the same on every page (a node number would split a header the pages share), unique among a part's ancestors |
| J3 | A part hidden at every width that a hover shows (a submenu) | Stays in the copy, hidden, with its hover class (was: deleted with its links) |
| J4 | Hover looks that differ by breakpoint | Sampled at each breakpoint, like the rest look; classes stack (`md:hover:…`). Where hover stops changing a property further up, the rest look is said again under the variant |
| J5 | An animated change | The part gets its computed `transition` as one class; all-zero times are none |
| J6 | Two rules waiting for different elements change one property of one part | The later rule's element — accepted |
| J7 | The hovered element is a sibling (`a:hover + b`) | Not copied |
| J8 | Pseudo-elements (`a:hover::after`); `:not(:hover)` | Not copied |
| J9 | `:focus`, `:focus-visible`, `:active` | Not copied. The copy has no reset, so the browser's own focus ring shows; a site's custom ring does not |
| J10 | Hover done by scripts (`mouseenter`) | Not copied, not seen |
| J11 | A hover rule that sets a custom property, or a logical one (`margin-inline`) | The part's whole look is compared, not just the declared properties |
| J12 | A look a part only inherits (a link's hover colour reaching its inner span) | The parent's, not its own: no class |
| J13 | Stylesheets on another origin (the page can't read them) | Their text is fetched by the app: 20 at most |
| J14 | Nested rules (`&:hover`), `@media`, `@supports`, `@layer`, `@import` | Followed; a twin sits in the same at-rules as its rule |
| J15 | A hover value Tailwind can't carry (a raw `wpx-` class) | That property is left out |
| J16 | A hover background image | Its address on the old site (not downloaded; reported with the files still there) |
| J17 | The hovered element isn't in the copy (dropped, or never numbered) | The look goes with it |
| J18 | A hover value that shows nothing: a colour that only follows the text colour, an outline or a border that isn't drawn | No class — the same rules as at rest decide what a value says (wpbakery.com: 62 `hover:[outline-width:0px]` on one page before this) |
| J19 | Cost | Once per page: the hover rules read and matched; per breakpoint: one read of the matched parts |

## K. What a click opens (review zone 4 — a first slice)

| # | Case | Decision |
|---|---|---|
| K1 | A part hidden at every width that a probed click showed (a menu's panel, an FAQ's answer, a tab's panel) | Stays in the copy, hidden as on the live page at rest (was: deleted, its words kept only as a quote in the report). No script opens it in the copy: the control is still a "Reacts to clicks" item, but the task is to wire the toggle, not to rebuild the content |
| K2 | The same control on later pages (the capture skips clicks already probed on an earlier page) | A control that opened hidden content is clicked on every page: the same content is kept everywhere, so a header with a menu panel stays one shared header |
| K3 | A control that opened nothing on the first page it was probed on, and would on another | Skipped there as before: that page's panel is dropped — accepted |
| K4 | A dialog a click opens (`role="dialog"`) | Still left out and reported as a popup |
| K5 | Content behind controls the probe doesn't click (16 a width; forms' buttons; slides 2+) | Dropped as before |
| K6 | Replaying the toggle in the copy (a small script) | Built: section L |
| K7 | Cost | One more click per content-opening control per page (350 ms each way) |

## L. Toggles that open in the copy (review zone 4)

K kept what a click opens; L makes the click work. The same stance as hover (J): the look is measured, never recognised
by library — here "while this control is open" instead of "while the pointer is over this part".

| # | Case | Decision |
|---|---|---|
| L1 | A control whose click changes watched attributes (`class`, `style`, `hidden`, `open`, `aria-*`) and whose second click or Escape puts them back (a menu button, an FAQ question) | A toggle, and it works in the copy. The capture records what the click set; at every breakpoint where the control shows it sets those attributes again (no click, none of the page's scripts) and reads what then differs from rest — the open look. The copy carries it as classes that wait for the control's state |
| L2 | A second click doesn't put it back (a tab) | A pick: it sets the state and stays. The way back is another control: the capture tries the ones around it that did nothing at rest (the tab already picked, three at most); the one that restores rest clears the state in the copy. None found: no way back but the other picks; the capture sets the attributes back itself so the next click starts from rest |
| L3 | A click that builds or removes elements (content a script makes) | Not replayed: it stays a "Reacts to clicks" item with its quote (K1 keeps what it showed) |
| L4 | A click that only changes text ("Show more" → "Show less") | The look is replayed; the label stays as at rest |
| L5 | State kept on `<html>` or `<body>` (`body.menu-open`) | Replayed like any other: the looks land on the parts that change |
| L6 | Where the state lives in the copy | On the control's scope: the smallest part holding the control, everything that waits for it and its way back — `data-sq-open="<id>"`. The scope is a named group like a hovered ancestor (`group/d<depth>`); the parts say `group-data-[sq-open=<id>]/d<depth>:…`, the scope itself `data-[sq-open=<id>]:…` |
| L7 | A control's id | Its order among its scope's controls (`c1`, `c2`): the same on every page and on every item of a list, so a shared header stays shared and an FAQ's items stay alike |
| L8 | Two controls with one scope (search and menu in one header; a flat FAQ) | One state a scope: opening one closes the other |
| L9 | The other breakpoints | A control is clicked once, at the widest width it shows at; what that click changed is changed again at every breakpoint where it shows, and the look is read there. What it changed, not the attribute's whole value: for `class` the names that came and went, for `style` the declarations set and dropped — `<body>`'s class also says what belongs to the width it was read at (a theme's class by window size), and set again whole at a phone's width it brought the desktop's along. shortcut: a script that sets other attributes at another width, or works out px per width (a mega menu's `left`), keeps what the one click did |
| L10 | A breakpoint where the control doesn't show | No look there: nothing can click it |
| L11 | The same control on later pages | Clicked on every page (K2's rule, now for every replayed control) |
| L12 | Content hidden at rest that an open look shows | Kept, like a hover's submenu; a `role="dialog"` an open look shows is kept too (was: always left out) |
| L13 | Parts that move by themselves near the change | Not a look: their changes never count as the click's, and rest is read at the same moment as the look |
| L14 | Pseudo-elements (a `+` turning into `−`) | Not in the look, as with hover (J8) |
| L15 | Controls that only appear after a click (a panel's own close button, submenus inside a phone menu) | Clicked while their panel is open — four a panel. One that puts the panel back is its way back (in the copy it clears the panel's state, so a panel that covers its own button can be left); one that changes something of its own is a control like any other, measured wherever its panel's control shows. Not gone further in: a control inside a submenu inside a menu. Escape still closes every open toggle |
| L22 | Is the page back at rest? (after the click: did it change anything; after the second click: is it undone) | Judged by what shows, not how it is written — a script that closes a panel leaves `style="display: none;"` where the stylesheet alone hid it — and by the page as a whole: the changes are all taken back for a moment and the page is looked at again, where a transition that starts has ended (at its first instant a panel that slides shut still looks open, and a click that only opens something with a transition counted for nothing). The elements that hold the changed attributes are compared whole; what else the changes can reach (their siblings and all under those: the whole page, for `<body>`) when no holder differs. shortcut: those other parts are compared by sixteen properties that show, hide, move, size or colour a part, not by every property. (Was: attribute by attribute, on its element's own look. A class on `<body>` changes only what is under it, and a state written twice — Astra's phone menu: a class on `<body>` that shows the menu, and the same inline on the menu — makes each of the two redundant alone: every change counted as nothing and the menu opened in no copy) A part that doesn't show — hidden, see-through, or off the side of the window: a shut drawer and all in it — looks the same whatever is written on it: Astra's off-canvas menu picks the drawer's content inline on the first opening and leaves it, and counted as never shut again (an Astra demo never tuned on: the menu opened and stayed) |
| L23 | What else changed while the click settled (a widget loading elsewhere) | Elements built outside the part the click acts in don't stop the replay. Where it acts: the innermost parts whose look it changed — not the ones that only grew around them, nor an element that merely holds the state (`<body>`: the whole page would be "where it acts", and a tracking pixel added anywhere during the click would stop the replay). shortcut: an attribute elsewhere that changed meanwhile and stayed changed makes a toggle look like a pick (was: only what the second click undid counted — which let an attribute that never shows, `aria-expanded`, stand for the whole click) |
| L24 | Time | The probe has 25 s a width and stops clicking when it is out; whatever was clicked is the answer. The window only reads the site from the first probed click until it closes |
| L25 | A look that changes the text colour of much of the page (a palette switch, a dark mode) | What only follows the text colour — a border's, an underline's, a rule's colour that nobody set, at rest and in the look — is no look of its own: the colour's look carries it, here as under the pointer (J). (Was: each such property a class on every part. The Astra demo's palette swatches made about 23,500 of the 24,000 open-look classes of a five-page copy, 814 KB of markup; now 637 classes and 163 KB, and a swatch still recolours the page, borders and underlines with it) |
| L16 | The script | One, in the layout, only on a site that has such a control: a click on `data-sq-toggle` / `data-sq-pick` sets or clears its scope's `data-sq-open`; `aria-expanded` and `aria-selected` follow where the live control had them (the copy keeps them on a control); a `#` link doesn't jump, a real link still leads on; Escape closes toggles, never picks |
| L17 | An animated opening | The part's `transition` goes along, as with hover |
| L18 | A control nothing in the copy waits for (its looks all equal rest, or its parts were left out) | No control |
| L19 | In the editor's canvas | Clicks select there, as for every part: the control doesn't open on the canvas. Seeing a panel open while editing it — open |
| L20 | The Import tab | A replayed control is not a "Reacts to clicks" item |
| L21 | Cost | A settle wait instead of a fixed 350 ms per click (until the page is still, 1.2 s at most); per click, the page looked at twice where the change can reach (the whole page when the state is on `<body>`); one more resize and two style reads per breakpoint where a control shows. Measured below |

## M. Which pages to take (review zone 9)

| # | Case | Decision |
|---|---|---|
| M1 | A site of up to 20 pages | Imports at once, as before: about two minutes, nothing worth deciding |
| M2 | More pages than that | After "Finding pages…" the window shows what it found instead of going on: one row per group — the pages on their own ("Pages"), then each post type or address folder — with its count, every row ticked. The primary reads "Import N pages"; the status says about how long |
| M3 | Unticking a group | Its pages are not captured. The home page always is: it is where the address led |
| M4 | Everything unticked | "Import 1 page" — the home page |
| M5 | Pages left out by choice | Said in the report like every page not imported ("N pages were left out when importing"); links to them lead to the live site, as for any page not imported |
| M6 | The sitemap lists more than the import takes (500) | As before: the first 500 are what was found, and the report says the site has more |
| M7 | How long | Pages × the time one page took on the sites measured (about 7 s with three at once), in whole minutes. shortcut: one constant; time the first pages of this site if it proves far off |
| M8 | Cancel while choosing | Closes the window; nothing was made |
| M9 | A group's name | A sitemap type by its name, as a plural ("post" → "Posts", "category" → "Categories"); an address folder as written (`/blog/…`); the rest "Pages" |
| M10 | Order | "Pages" first, then the groups as the site lists them |
| M11 | Many groups | The list scrolls inside the window |
| M12 | The form while choosing | Replaced by the list: the address and the name are settled; Cancel is the way back |

## N. The copy's breakpoints are the site's (2026-11-27)

The goal, in the owner's words: "You add url of your wp site, you get exactly astro equivalent." Until now the copy
switched layouts at the editor's widths (640, 768, 1024, 1280, 1536) whatever the site's own were: WordPress and its
block themes switch at 782, so from 768 to 781 the copy showed the wider layout (wordpress.org: 77 % of the pixels
differ at 768, under 2 % at 375 and 1440).

| # | Case | Decision |
|---|---|---|
| N1 | Where the copy switches layout | Where the site does: each breakpoint starts at the width its look was sampled at (ledger I: the start of the site's longest stretch in that range). Written into the project's `tailwind.config.mjs` as `theme.screens`; the raw CSS (`wp-raw.css`, post styles) uses the same widths |
| N2 | One project, many pages | One set of widths a site: the first page captured sets them and every other page is sampled there (was: each page by its own stylesheet — two pages could mean two different things by `md`). A page with a cut of its own inside a range is sampled at the site's width all the same |
| N3 | The first page fails | The next page captured sets the widths |
| N4 | A site whose layouts start at the editor's widths | The same widths, written all the same: one path |
| N5 | The editor's canvas | Its live class engine (bridge.js + tailwind.js) wrote CSS at its built-in widths (`md:` from 768) on top of the project's built CSS: with the site's own breakpoints in the project, the copy came out 80 % off on the canvas while its build was exact. The preview server now reads the project's `theme.screens` and hands them to the engine (`window.__SQ_SCREENS__`): any project with breakpoints of its own looks on the canvas as it builds. A project without: nothing changes. Still open: the editor's breakpoint presets (the canvas at "md" is 768 wide) don't follow the project's |
| N6 | "Compare with live site" | At a phone's, a tablet's and a desktop's width (375, 768, 1440), as before: with N5 the preview it shoots is the built site |
| N7 | What crosses to the capture | The six ranges, checked on the desktop side: the editor's breakpoint names in order, whole widths, rising |
| N8 | Cost | The first page is captured before the others start (about one page's time once a site) |

## O. A sample wherever the site's layout changes (2026-11-27)

N made the copy switch where the site does — at five widths. Measured on the built site (static build, plain browser)
against live wordpress.org: exact at every sampled width (375, 783, 1200, 1440: 0.0–0.5 %), and wrong in between where the
site has a layout the six samples never saw — 20 % at 700 px, 33 % at 1024 px. Six samples in the editor's five buckets
can't be "exactly the Astro equivalent" of a site with eight layouts.

| # | Case | Decision |
|---|---|---|
| O1 | Where a page is sampled | At 375 px and at every width where its own layout can change: the widths its media queries name, for the queries that hold a rule matching something on the page (a query for a widget this page doesn't have changes nothing here) |
| O2 | Stylesheets the page can't read (another origin's) | Fetched by the app and read too — the same ones the hover rules are read from |
| O3 | Rules that only match in a state (`:hover`, `::before`) | Counted: the state part is left out of the match |
| O4 | Two changes a pixel apart (`min-width: 768px` beside `max-width: 768px`: at 768 both hold) | Two starts, two samples; the one-pixel stretch is looked at at its own width (was: a stretch under 8 px got no sample and the copy changed at the next start — websitedemos.net/interior-designer-02/, Elementor's tablet layout from 768 and the theme's rules up to 768, was the phone layout at 768, an iPad's width: 25–80 % of every page's pixels off) |
| O5 | A page with very many changes | The 11 that hold over the widest ranges, plus the phone: 12 samples — a script's own starts (six at most, R19) among them first. shortcut: the rest stay as the sample before them; one-pixel stretches are the first to go |
| O6 | Changes below 375 px (small phones) | Not sampled: the copy below 375 is the 375 look. open |
| O7 | The project's breakpoints | Every width any page was sampled at — one `theme.screens` for the site. Inside each of the editor's ranges the change that holds over the widest stretch gets the editor's name (`md`), so the editor's own breakpoints stay meaningful; the others are named by their width (`w600:`). An editor name the site never uses keeps the editor's width, so a class added in the editor still works |
| O8 | A page that doesn't change at one of the site's widths | Has no class for it — nothing to say there |
| O9 | N2, N3, N7 (the first page sets the widths; widths handed to every later capture) | Gone: each page is sampled by its own stylesheet again, and the names are given when the project is built. Pages are captured three at once from the first one |
| O10 | Raw CSS (`wp-raw.css`, post styles) | The same names and widths |
| O11 | A script that changes the layout at a width (`matchMedia`, a slider's own breakpoints) | Found by measuring (R, below): at each sample the page's script state is noted, and where two neighbouring samples differ the width where it flips is looked for. A flip no stylesheet's start explains is a start of its own |
| O12 | Cost | One more sample per change (about a second each). wordpress.org, 5 pages: 12 samples a page, import 51 s (69 s with six samples and the first page alone; 47–49 s before N) |
| O13 | Proof | The built site against live, plain browser, wordpress.org `/` at 375 / 600 / 700 / 768 / 783 / 900 / 1024 / 1199 / 1200 / 1440: 0.5 / 0.4 / 0.2 / 0.3 / 0.0 / 0.0 / 1.3 / 0.4 / 0.3 / 0.3 % of the pixels differ (six samples: 20.1 at 700, 33.4 at 1024; before N: 65.6 at 768) |
| O14 | A script and the stylesheet read the same breakpoint a pixel apart (Astra: its CSS turns to the desktop header from 922 px, its script — `>` where the CSS says `>=` — from 923). Sampled at 922, the copy had the phone header up to 1024 | A stretch is sampled one pixel past its start, where both have switched; it still starts at its start (the class says 922). At 922 itself the copy shows the desktop header a pixel early. The phone's width (375) is no start |

## P. Lengths that follow the window, wherever they hide (2026-11-27)

B wrote a px that moved in line with the width back as `Nvw` or `calc(a px + b vw)`. Comparing built copies with live at
device widths (not only at the sampled ones) showed what that missed:

| # | Case | Decision |
|---|---|---|
| P1 | A length that is 0 at the sampled width and grows from there (wpbakery.com: a full-width row's padding is 0 exactly where its container meets the window — the hero lost its container above 1200 px) | The sample holds only what differs from the default, so such a length was never looked at. Margins and paddings are looked at by name, also at their default |
| P2 | A px inside a larger value (themeisle.com: a full-bleed block's `margin: calc(50% - 50vw)` arrives as `calc(50% - 600px)`; content sat 120 px off at 1440) | Every px part of a value is followed on its own and written back in place: `calc(50% - 50vw)`. A value that became another one altogether (other parts, another shape) is no movement |
| P3 | A length that bends inside the stretch (a `clamp()` reaching its limit, a `max()` leaving its floor; generatepress.com: an h1 capped at 46 px was 52 px in the copy at 1920; wpbakery.com at 1024) | The stretch is looked at again at its end (and 8 px before): where the line from its start doesn't arrive, the length is written as the two lines it runs along — `min(5vw, 40px)`, `max(0px, calc(-500px + 50vw))` |
| P4 | Two flat levels (a rule of a start no sample covers) | Not two lines: left as sampled |
| P16 | A bend within the first 16 px of a stretch, further than a px from the sample (wpbakery.com: a row its script stretches to the window sits at `left: 0` until its container meets the window at 1000 px — 7 px into the stretch sampled at 993; left at 0, the hero sat 12 px off at 1024, 13 % of the pixels) | Two lines here too: before the bend flat (the first look is already on the end line) or the line through the first look; after it the line it ends on. Taken when their min or max passes through both first looks. Else, as before: the end line alone when it passes within a px of the sample (a clamp a hair from its limit); else a step, left as sampled |
| P5 | A stretch under 32 px | No end look: the line at its start |
| P6 | The end look and starts too close to get a sample of their own (O4) | Taken 9 px before the next sample: clear of them |
| P7 | `transform-origin`, `perspective-origin` | Left alone: they follow the element's own box, not the window. open: they arrive as px of the box (`50% 50%` of a 0×0 span is `0px 0px`) — noise classes, and wrong for a transformed element whose size changes |
| P8 | More than one bend in a stretch | The first and the last line. open |
| P9 | Cost | Two more looks a sample (five in all). Measured below |
| P10 | How exact a line is | Told from both ends of the stretch where it holds all the way, not from the first 8 px: a browser reports px to four decimals, and a font size off by 0.002 px moved every line of generatepress.com's text pages by a pixel (5–15 % of the pixels) |

| P15 | A line height written as a number (`1.65`) | Stays a number (was: its px) — which one, in how many digits: P15a. The browser lays out a numeric line height rounded down to a 64th of a pixel and a px one rounded to the nearest: line by line the copy drifted — 8 px by the end of generatepress.com's terms page, 15 % of its pixels at 375. It also inherits as on the site (each child by its own font size) and needs no fit to the window |
| P15a | Which number a line height is. A site build keeps six digits of a number (its CSS minifier writes `1.3333333` as `1.33333`), and the browser tells one number for two it lays out differently: `1.3333333` as a stylesheet wrote it comes to 19.984 px on 15 px of type, a line height the page works out (Tailwind 4's `calc(2 / 1.5)`) to exactly 32 px on 24 — where `1.33333` makes 31.984 and every line below a heading sits a 64th lower (eidel.io: 0.6–3.2 % of the built site's pixels with every part in place; the editor's preview, not minified, showed 0.0) | The six-digit number that lays a line out as high as the page does, to the 64th of a pixel layout counts in. Mostly the number itself (`1.65`). Where the number told and the height computed disagree, the element's own line says which is right: one line of its type, looked at inside it for a moment; a child with the same number and type size as its parent is the same. Then the nearest six-digit number that gives that height (`1.33334`) |

Two more ways a capture could see a page too early, found on websitedemos.net (Astra + Elementor):

| # | Case | Decision |
|---|---|---|
| P11 | A script answers a resize late (a handler on a timer; first laid to Astra's header, wrongly — that was a pixel's disagreement, O14): the sample at the new width still had the old header, and the copy showed the phone header up to the next breakpoint | After a resize the capture waits as it does after the load: until no request is in flight and nothing in the DOM (attributes too) changed for 250 ms — 600 ms at least, 3 s at most (was: a fixed 400 ms). A page that never comes to rest is waited for once, then only the 600 ms. "Compare" prepares its shots the same way |
| P13 | A site that loads its images anew for each width (themeisle.com, Optimole): an icon was sampled while still its placeholder — 228 × 150 instead of 80 × 80, on other widths in other runs | The same wait: a request in flight is not rest |
| P14 | A pseudo-element's box (Elementor's overlay over a hero: `::before`, `inset: 0`; themeisle.com's backdrop: `width: 100%`): no typed OM, and its computed style says every size, inset, margin and padding as the px it came to — the copy's overlay was 375, 545, … 1025 px wide and covered 70 % of the photo at 1440 | Read while it has no box: for the moment of the read every pseudo-element in the copy is `display: none`, and the browser then says its computed value — `auto`, `100%`, `calc(100% - 40px)`, variables and rem worked out, whatever sheet, layer or origin the rule came from — the same thing `computedStyleMap` says for an element. Only the box is read this way (size, insets, margins, paddings, grid tracks): a transform reads `none` without a box. A length that follows the window arrives as px, like any node's: pseudo-elements are in the fluid looks too (B, P). A page whose own `display … !important` outweighs ours keeps the px. A box that comes back starts its CSS animation again: animations are finished once more after the read (an overlay with an entrance was sampled at `opacity: 0`). Dropped on the way: forcing `auto` and seeing whether the box moves (two more layouts a sample, width and height only); reading the page's rules and working out the cascade by hand (no other origin's sheets, no layers, selector lists cut wrong — the Astra overlay stayed px wide with it); asking the debugger for the matched rules (exact, 15 ms and 150 KB a pseudo-element a sample). Measured: websitedemos.net home at 1280 / 1440 / 1920: 7.3 / 10.8 / 17.7 → 0.0 / 0.0 / 0.0 % |
| P12 | Parts loaded when they come into view (Elementor's lazy section backgrounds) on a theme with `scroll-behavior: smooth` (Astra): the capture's scroll-through glided instead of arriving — after a step's 150 ms the page was a quarter of a screen on, and the walk ended a fifth of the way down. A section's photo was missing from the copy, most runs | The capture's own scrolling is `behavior: 'instant'` (the walk, and the look at a compared area): it arrives whatever the theme says. A step stays 150 ms. Dropped: waiting for a painted frame, then for an observer of our own — both built on the wrong cause ("a screen passed without a frame"); a longer wait only let the glide get further. Measured with three real pages captured at once: every lazy section loaded, the photo in 3 runs of 3 (was 1 of 3) |

Found on the way (the measuring script, not the importer): taking an element out of a live page changes what the page's
own `:nth-child` rules see — every other row of wpbakery.com's home page swapped sides once the cookie banner was removed.
The capture did the same with overlays it cleared (`steady`): they are now hidden in place (`display: none`), so the page
is sampled in a layout a visitor can see. Hidden at every sample, an overlay still isn't in the copy.

## Q. What says nothing — and what only seemed to (2026-11-27)

The decoder leaves out a declaration that does nothing where it stands (an offset on an element that isn't positioned, a
flex child's property outside a flex container).

| # | Case | Decision |
|---|---|---|
| Q1 | `z-index` on an element that isn't positioned | Says nothing — unless the element is a flex or grid item: there it orders the item all the same. themeisle.com lifts its cards (`z-index: 1`, static, in a flex row) over the row's backdrop (`::before`, `z-index: 0`); dropped, the backdrop covered the cards — 13 % of the home page's pixels at 375, 37 % at 768 |
| Q2 | `top`, `right`, `bottom`, `left` on an element that isn't positioned | Say nothing, as before |
| Q3 | A flex or grid item under a wrapper with `display: contents` | Still an item of that container: the box it is laid out in is looked for past wrappers that make none (this also keeps its `flex-grow`, `order`, `align-self`, grid lines) |
| Q4 | `content` on the span that stands for a pseudo-element, a string | Says nothing: the string is the span's text (was: a `[content:'']` class on every such span) |
| Q5 | A pseudo-element that is a picture (`content: url(…)`: themeisle.com's green check marks in lists) | In the copy (was: left out). The span that stands for the pseudo-element stays empty and shows the picture as its own `::before` (`before:[content:url('/wp-assets/…')]`) — an image of its own size inside the pseudo-element's box, as on the site. The file is an asset. An address the class can't carry is left out. `counter()`, `attr()` and mixed contents: still left out |
| Q6 | A pseudo-element a stylesheet makes only from or up to some width (themeisle.com: a card's dark overlay below 960 px, `::before` with no `content` at 1440, where the tree is read) | In the copy: looked for at every sample among the hosts the tree has; one the tree lacks becomes a node there — first or last in its host — and is `display: none` at the samples before. A pseudo-element that is gone at a width (no content, or `display: none`) is `display: none` there (was: an empty span with whatever its other rules said). Its text is the one it had where it was first seen |
| Q7 | A declaration that says nothing on a phone and the same thing where it starts to matter (wpbakery.com's testimonial cards: `align-self: flex-start` at every width, their row `display: flex; align-items: center` from 992 px) | Said from where it matters. A property's class is written where it differs from what is in force, and a value that says nothing waits until it does (was: compared with the sample before, also when that one was never written — the cards lost their `align-self` and sat centred, 1.8 % of the page at 1440). A value that only follows its parent is no longer said again where the parent changes |

## R. What a script lays out sideways: tracks (2026-11-27)

A slider's script lays its row out: slide widths, the row's offset, copies of the slides for an endless loop — and it
does so again at widths of its own. The copy held what the capture happened to see (the Astra demo's `/projects/`:
27–60 % off). Same stance as hover (J) and toggles (L): measured on the page, never recognised by a library's name.
The copy carries the slides and where they rest; one script in the layout turns them.

### What a track is

| # | Case | Decision |
|---|---|---|
| R1 | A row of children wider than the part that clips it, which a script moves sideways (an inline `transform` on the row) | A track: the row, its window (the first part around it whose `overflow-x` isn't `visible`, when that is `hidden` or `clip`), its slides (the row's children in the flow that have a box). Found by that geometry and that inline offset |
| R2 | A row that scrolls (the first part around it that clips is `overflow: auto` / `scroll`: scroll-snap) | Not a track: the copy scrolls as the site does |
| R3 | A row a stylesheet moves (a marquee: `@keyframes`, no inline position) | Not a track: a "moves by itself" item, as before |
| R4 | A row that fits its window (fewer slides than show) | Not a track: nothing turns |
| R5 | Slides a script places one by one (`position: absolute`), stacks or fades; a row moved with `left` or a margin | Not a track: as captured, and an item in the report as before |
| R6 | A row that runs top to bottom, or right to left | Not a track: as captured |
| R7 | A track that rests with its first slide away from the window's left edge (a centred slide, a peek on the left) | Not a track: as captured. open |
| R8 | A row with no box where the tree is read (inside a closed tab, a slider a script only makes on phones) | Not found: as captured. open |
| R9 | A track in a shared header or footer, or in every item of a list | The same on every page: nothing in the copy names a track by number (R20) |
| R10 | A track inside a slide of another | Each is its own; a control turns the nearest (R20) |

### What the copy holds at rest

| # | Case | Decision |
|---|---|---|
| R11 | Copies of the slides a script made for an endless loop (Swiper: three before, three after — and a different number after a resize) | Out of the copy. Looked for only where the row doesn't rest on its first child: slides whose content repeats with one period through the whole row — their markup without what a script marks state with (classes, `aria-*`, `data-*`, `inert` on a copy), of an inline style only the pictures it shows. Of each content one slide is kept: the one that is in the page at the most sampled widths (a script makes its copies anew when it lays out again; the slides themselves stay), and where that ties, the one from the slide at the window's left edge onward. Such a track turns endlessly in the copy |
| R12 | Slides that are alike but no copies (the same logo twice), in a row that rests on its first child | All kept: nothing is looked for |
| R13 | A period found, but the slides kept wouldn't fill the window | All kept: those were slides, not copies |
| R14 | Where the row rests | Its first slide at the window's left edge: the offset its script gave it is left out at every sample, whatever it was there — the copies' width, or a turn the slider was caught in (one that turns by itself is on another slide at every look). With only the slides in it, the row rests on its first one by itself |
| R15 | Slide widths and gaps | Nothing new: each slide's width is a length that follows the window (P), fitted per stretch. How many show is never written down: as many as fit |
| R16 | A look only the slide in front has (bigger, brighter) | Stays on the slide that had it. shortcut: the look doesn't move with the turn |
| R17 | A window whose height a script fits to the slide in front | As captured at each sample. shortcut |
| R18 | No script (the copy read without JavaScript) | The slides that fit show, as at rest |
| R18a | Parts a script makes anew when the window changes (Swiper renders its dots again at every resize, its copies of the slides at every breakpoint of its own): the numbered elements are gone, the new ones have no number — the Astra demo's sliders came out with no dots at all | An element without a number that is what a gone child of the same parent was — the same tag, the same address (`src`, `href`), as many children, as much text starting alike — is that child, and so on down. Every reader that goes by number starts with it (a sample, the lengths that moved, the script state, the click probe, the open looks). One that came back different is another element: not in the copy, as before. shortcut: a part made anew by a click is not followed |

### A start no stylesheet names (O11)

| # | Case | Decision |
|---|---|---|
| R19 | A script lays the page out anew at a width of its own (Elementor's carousel shows three slides from 1024 px; its CSS turns to desktop at 1025) | Measured. At every sample the page's script state is noted, part by part: its classes, its inline style with the numbers left out, how many children it has — and, per track, how many slides its script lays the window out for. Where two neighbouring samples differ, the page is looked at one pixel before the stylesheet's start between them: the lower sample's state there means that start is the place (O14). Otherwise the first width with another state is looked for — a pixel further down first (most such starts are a pixel before a stylesheet's), then by halving the stretch: a start of its own, and the page is sampled again with it (twice at most). Six such starts a page, half a minute a search |
| R19a | A start a pixel before a stylesheet's (1024 beside 1025) | A start like any other (O4): sampled at its own width; what follows the window along one line on both sides of it keeps that line. Never one of the starts given up for the limit (O5) |
| R19b | A difference that came with time, not with width (a picture's "loaded" class arriving between two samples) | Told apart: the lower sample's own width is looked at again, and the parts that changed there say nothing from then on — the search goes on without them. The parts seen to change by themselves while the capture scrolled and waited, and the inside of a track's window (the slide in front has a class of its own), never say anything |
| R19c | Slides with a width of their own in a window that grows (a logo strip, generatepress.com's quotes: 300 px cards) | Hold more of themselves in a wider window with no script deciding anything: how many a track's script lays its window out for counts only when the window is a whole number of slides wide |
| R19d | A start of a script's own past the page's last stylesheet start | Not looked for: a flip is only seen between two samples. shortcut |
| R19e | The look after a start is found | Only the stretches that start changed are looked at again (the one it cut, and its own); the others keep their samples |

### Turning it in the copy

| # | Case | Decision |
|---|---|---|
| R20 | What turns a track | Found by clicking, in the probe that finds toggles (L): a control after whose click a track rests on another slide turns that track. Where it rests is read just before the click and at once after it, with nothing in between — a row that turns by itself can't be taken for the click's doing. In the copy the control says what it does (`data-sq-slide`) and turns the track nearest to it: the first inside the smallest part around the control that has one. A control that turned another track than that, and a slider whose script only starts its turn a moment later, aren't wired: they stay "Reacts to clicks" items |
| R21 | Dot or arrow | Pressed twice. Nowhere further the second time: it goes to that slide (a dot, `data-sq-slide="2"`) — which of the copy's slides, told by the slide now in front: itself, or the kept slide that says the same when it is a copy. Another step of the same size: it steps (an arrow, `"+1"` or `"-1"`). Anything else: not wired |
| R22 | The other dots | Not each clicked: a dot's same-tag siblings that are controls go to their place among them times the measured dot's stride — as far as the track has slides. A dot pressed itself keeps what its own press said |
| R23 | An arrow that does nothing at rest (back, at the start of a row that ends) | Tried again while another control has the track turned |
| R24 | A control that turns two tracks (a gallery and its thumbnails) | Turns the first it moved. shortcut |
| R25 | Controls past the probe's limits (16 controls a width — a dot told from its sibling isn't counted — and 25 s) | Not wired; the track still answers a swipe |
| R26 | The dot that is on | The script swaps the class lists of the dot that was on and the one that is on now (they differ by that state alone); `aria-current` and `aria-selected` follow |
| R27 | An arrow at an end of a row that ends | A button that leads no further is disabled there, as the site's is at rest (generatepress.com's "Previous quotes"); a row that turns endlessly has no end. shortcut: its greyed look stays where the capture saw it |
| R28 | A swipe | A sideways drag of 40 px or more on the window turns one step; the row doesn't follow the finger, and a mouse doesn't drag a slide's picture off instead. Up-and-down scrolling stays the page's. Not inside a frame (the editor's canvas, where a drag moves parts) |
| R29 | Turning by itself | Where the capture saw the track turn twice with no input, the time between is its interval (`data-sq-auto`); a track seen to turn once is waited for, 14 s in all. Not seen twice — or on a later page of a long group, where that wait is skipped (H) — it doesn't turn by itself, and stays a "moves by itself" item. Never inside a frame (the editor's canvas), nor for a visitor who asked for less motion; it waits while the pointer is over the window or the tab is hidden |
| R30 | An endless track at its end | Goes on: as it turns, the next slides are appended as copies and the passed ones removed — the row always starts at the window's left edge |
| R31 | A track that ends | Stops with its last slide at the window's right edge; turning by itself, it starts over |
| R32 | How fast | 300 ms. shortcut: the site's own speed isn't measured |
| R33 | The window resized while turned | The offset is worked out again from the slide in front; a row that now fits its window rests |
| R34 | In the editor's canvas | Clicks select there (L19): a track doesn't turn. Slides outside the window are reached in Layers |
| R35 | The Import tab | A control that turns a track in the copy is no "Reacts to clicks" item; a track that turns by itself in the copy is no "Moves by itself" item |
| R36 | Cost | A page with nothing a script lays out by width: one look at the script state per sample, and one more look per pair of samples that differ (a theme's script toggling a class at its CSS breakpoint). A page with a start of its own: the search (about ten looks) and two stretches sampled again. Measured, five pages: wordpress.org 51 → 85 s (every page has the navigation's own start), the Astra demo 88 → 102 s, themeisle.com 66 → 80 s and wpbakery.com 62 → 68 s (one-pixel stretches, O4), generatepress.com unchanged (47–50 s) |

## S. Content from the site's own data (2026-11-27)

The owner imported ma.tt: ten pages came in (the cap), the nine oldest posts, their comments as static markup. The site
says what it holds without a login — `/wp-json/wp/v2/`: 5,735 posts, 27 pages, 46,334 comments, 67 categories, 717 tags.
A browser can't capture 5,735 pages (11 hours); it doesn't have to. **The look comes from a few captured pages; the
content comes from the site's data and is poured into that look.** The user still gives a URL and nothing else.

### Reading the site

| # | Case | Decision |
|---|---|---|
| S1 | The data API answers (`<home>wp-json/`, else `<home>?rest_route=/`: JSON with a `wp/v2` namespace) | Content comes from it. Read with the capture session (the site's cookies, a browser's headers) |
| S2 | No answer, an error, a login wall, a challenge page, not WordPress | The import goes on as before M: page by page from the sitemap. Nothing is said — it is the ordinary path |
| S3 | Which types are content | Every type `/types` lists whose list answers records with a `link` and a `content` — told by the answer, not by a list of names (media has no content; blocks and templates answer 401). Never a type named `wp_…`: the prefix WordPress keeps for its own machinery (ma.tt's one `wp_navigation` record answers like a post). `page` records are pages: each captured, as before. Any other type is a collection |
| S4 | Reading | 100 a request, 4 at once, only the fields used. Where the site says how many pages a list has (`X-WP-TotalPages`), they are asked for at once; where it doesn't (a proxy strips the header), one after another until a page comes short — as Sanity's migration course reads WordPress. A request that fails is asked twice more (after 1 s, 3 s); records still missing are counted in the Import tab |
| S5 | A post behind a password (`content.protected`) | Not imported: there is nothing to copy. Drafts and private posts never come from a public API (an export file would bring them — an optional extra, not built) |
| S6 | A huge site | The newest 10,000 records of a type, 200,000 comments; the rest counted in the Import tab |
| S7 | Cancel while reading | No further request; nothing is created |
| S8 | Time | Records are read before capturing (they choose the samples); comments are read while pages are captured. Measured, ma.tt: 100 posts in 1.6 s, 100 comments in 0.9 s |

### Which pages are captured

| # | Case | Decision |
|---|---|---|
| S9 | A collection type with more records than samples | Twelve are captured. Two thirds of them of the commonest design — what a WordPress theme lays a post out by: its format, a featured picture or none — and as unlike each other as that design's posts get: each thing the data says of them (comments, replies or none; one or several categories; tags or none) seen twice where it can be, since a part that comes and goes is learned from two samples each way. None of them odd: a post that is what under one in twenty are (no category at all) isn't what the design is made for. The rest are the ones that show the most of what else the type's posts are made of (another format, a kind of element in their content), a fact weighing as many posts as have it. A sample needs 120 letters of text (its body must be findable in the page) and is no heavy page to capture: at most 40 known comments, content no more than ten times the usual. A type with too few such posts (a photo blog) takes the ones that say the most. The newest post is always one. Measured on ma.tt, three tries: twelve samples by coverage alone were seven designs — no three shared a template, nothing was poured; the commonest design's samples alike in their terms too gave one category link, never a list; two posts without any category made the row of date, categories and tags a list of unlike items |
| S9a | Which samples the template is inferred from | The commonest design's (its format, a featured picture or none), where three of them share one; else all that fit. The other samples still say how content looks (S16) |
| S10 | A type with 12 records or fewer | All captured, as before; their comments are data all the same |
| S11 | Pages | Captured each, as before (M's question over 20 pages, H's cap). The API names pages a sitemap leaves out |
| S12 | A sitemap address that is a record of a collection and no sample | Not captured: it comes from the data |

### The body

| # | Case | Decision |
|---|---|---|
| S13 | Where the body is in a captured sample | The run of sibling nodes whose letters and digits are the record's content's (nothing else is compared: spaces, quotes and entities differ between the two). The deepest place that holds them all; when the content is one element, that element — never its inside (ma.tt's one-paragraph posts of 2002 made `<p><Content /></p>`). Text-less blocks at the content's edges (a leading picture) go with the run, as many as the content has |
| S14 | A sample whose body isn't found (a script rewrote it) | No sample: its capture isn't used, it is poured like the rest |
| S15 | Fewer than three samples found | That type isn't poured: its captured pages come in as before, and the Import tab says the rest didn't |
| S16 | A poured body | The record's HTML as elements. Each takes the look most common among captured body elements of its tag and class — learned by walking a sample's content and its captured body side by side — else of its tag, else none. Scripts and styles go; frames stay (embeds); attributes as decode keeps them, plus a picture's `width` and `height` |
| S17 | Pictures in poured bodies | Stay at their address on the old site, counted in the Import tab — which says not to switch the old site off while they do. shortcut: 34,808 files aren't downloaded up front. Fetching them is a step of its own, after the import, as the tools that do this well have it (EmDash: download, dedupe by the bytes' hash, rewrite the addresses in content, list what failed; Sanity: a cache by WordPress media id, five at a time) |
| S18 | Links in poured bodies | To a page of the copy (any record, any captured page): its route. Others: as written |
| S19 | No content (a picture-only post whose picture is its featured image) | An entry with an empty body |

### Fields

| # | Case | Decision |
|---|---|---|
| S20 | A field of the template (a text, a link, a picture, a per-entry part, a yes/no) | Learned from the samples: a recipe of fixed text and the record's facts — title, link, path, slug, id, the parts of its date, author, excerpt, format, featured picture, number of comments, the first term of each taxonomy, the posts before and after it by date; each also URL-encoded, without its scheme, as a browser resolves an address (a page's links are read resolved: `http://ex.com` → `http://ex.com/`), HTML-escaped — that writes every sample's value exactly. Or one recipe per value of one fact with few values (the format; has tags; the plural class of its number of comments): "1 Comment" / "{n} Comments", a title asides don't show |
| S20a | How much a sample teaches | A fact counts only where it differs among the samples: what they all say alike is fixed text (a "© 2026" on posts all of 2026) — but a date's parts are taken whole ("November 26, 2026 at 7:20 am" on comments all of one November is a date). A recipe per value of a fact needs two samples of every value: with one, any fact that sets that sample apart would "explain" whatever it shows (measured: "18 thoughts on…" written on every post from two samples that happened to agree). A part a sample doesn't show must be explained too — never copied from the one sample that has it (measured: one post's "Related" box on all 200) |
| S20b | Real pages are noisy: a sample or two have something of their own (a comment count that includes pingbacks, an address the commenter changed since) | The recipe is the one most samples teach: one that a handful of them teach and that writes four in five of all. A part most samples have, with no fact saying who doesn't, is everyone's (the recipe of the ones that have it); a part most lack is nobody's. A yes/no nothing explains is as on most samples, a look the commonest. The samples a recipe doesn't write keep what they captured |
| S21 | A field no recipe writes | Poured entries don't have it: a list empty, a text absent. A part that holds only such fields — or a sentence with one in it ("… thoughts on “Title”") — shows where an entry has them (the captured ones), not as a hollow frame. Named in the Import tab |
| S22 | A list of terms (categories, tags) | A list whose length on every sample is the record's number of terms of one taxonomy: its items are those terms — in the order that fits all samples (as the API gives them, or by name) — each item field a recipe over the term's facts |
| S23 | A list of other entries (related posts) | Empty on poured entries (S21) |
| S24 | The date | The record's own (the site's clock), as C writes dates |
| S25 | Part of the template that is the same on every sample but is really the post's (all samples share one tag) | Wrong on the others. S9's choice of samples is the guard; shortcut: not detectable from the samples alone |
| S26 | A Blog list on a page (the home page's latest posts) | A link to any record is a link to an entry, so the list binds to the collection as before. What the card shows is learned from the entries the list shows and poured to all (the same recipes) |
| S27 | Two records, one file (addresses that differ by case) | The first; the other counted in the Import tab. A record whose address is a captured page that stayed a page: that page |
| S28 | Formats laid out differently | One template. Records of one type are one thing, so a part is told by its place (its tag, the shape of its id) and its look is a value: an element whose classes differ between samples keeps one place, and its look goes by the post's format where two samples of each say so — written by the route (`({ aside: …, video: … })[post.data.format] ?? <the commonest>`), so no entry carries classes — else it is the commonest look. Likewise an attribute only some samples have (a picture's `loading` hint) is a field that may have no value, not another element. Without the site's data a look stays part of what an element is (C: two recurring looks are two kinds of part). shortcut: a format with fewer than two findable samples takes the commonest design whole |

### Comments

| # | Case | Decision |
|---|---|---|
| S29 | Comments | Data: `src/data/<collection>-comments.json`, per entry `{ id, parent, author, url, avatar, date, when, html }`. One component renders them under every post — `when` is the date as the site writes it |
| S30 | Where they show | In a sample: the elements whose `id` ends in `comment-<number>` (WordPress's own convention) — on a page that shows at least one of the post's comments. The outermost per comment is its item; the element that holds the top-level items — them and at most decorations (an empty element a theme draws its clearfix with) — is the list: `<Comments />` stands there |
| S31 | The item's look | One template across every found item (its replies set aside; looks are values, as S28: a reply's look, the post author's), its fields learned as S20 over the comment's facts — who, their address, their picture, when, which comment, how deep — and written into the component as expressions, so the data stays what a comment is. A date as the site writes it is written per comment (`when`). Its body is the comment's content under the items' prose rules |
| S32 | Replies | The element holding an item's replies is the replies list; the component calls itself there. A look that differs by depth is a recipe by depth |
| S33 | The samples show no comment (the theme doesn't, or writes no ids) | The data is in the project; the pages don't show it. Said in the Import tab |
| S34 | Found, but fewer than three items or no template | A plain list at that place (author, date, text) in the page's own type |
| S35 | The order | Oldest first, or newest first where every sample shows them so |
| S36 | Pingbacks, held comments | Not in the API's answer: not imported. A pingback's item in a captured list goes with the list (it carries a comment id too); the site's own count over the list includes them, so a count written from the data may be lower |
| S37 | Avatars | Stay at Gravatar's address (it isn't the old site) |
| S38 | The comment form | As captured: it sends nothing (F: a "Forms" item). New comments need a service — a product choice, not this import |
| S39 | One file | shortcut: one JSON per collection (ma.tt: ~30 MB); split it when a build proves it too heavy |

### What others do (read 2026-11-27)

- **Sanity's course** (REST API → structured content): the same source as here — public API, 100 a page, no login. It downloads the pictures posts use; it doesn't bring comments or the design (the front end is rebuilt), and calls page-builder content "almost impossible".
- **EmDash** (WXR file or its WordPress plugin → Astro CMS): a URL alone only *probes* a site (is it WordPress, how much is there). Comments, menus and SEO fields need its plugin; the theme is rebuilt by hand; media is a step of its own after the import.
- Here a URL is enough, the design comes from the capture, and comments come from the public API. What both do that this doesn't yet: bring the media over (S17), and drafts, private posts and plugin fields from a logged-in source (S5).

### The project

| # | Case | Decision |
|---|---|---|
| S40 | 5,735 entries and the 2,000-file limit | The limit guards picked folders; entries from the site's data come on top of it. The size limit (500 MB) stays |
| S40a | The editor with thousands of posts | Measured on ma.tt (5,733 entries): the preview is up 65 s after the import; `astro build` makes 5,758 pages in 3 min. The Content tab reads every post in one answer (62 MB): the desktop's cap on an answer from the project's server goes from 50 to 256 MB. The preview's server gets longer to start the more posts it has to read first — 45 s and 30 ms an entry (measured: 31 s idle for 5,737 posts, past 45 s while the files were still being written; three such starts and the packaged app's preview never came). shortcut: a listing without the posts' bodies is the editor's to grow |
| S41 | The import window | "Reading the site's posts…" with the count; M's question counts only the pages that are captured |
| S42 | The Import tab | How much came from the data, what stayed on the old site, what no recipe writes — never silent (F) |

## T. A big blog's posts in the Pages list, grouped (2026-11-27, owner)

The owner imported ma.tt and saw some twenty posts in Pages: "it has all those pages, but not ALL". All 5,730 were in
the project; the list showed the ones other pages link to — the editor lists every entry as a page only for a route
shaped `/<collection>/[slug]`, and ma.tt's posts live at the site's root (`/[...slug]`). He asked for them grouped:
"by date or tags. if years then inside there can be months, and if tags there are years and months".

| # | Case | Decision |
|---|---|---|
| T1 | Which routes | A dynamic route with one parameter — so an entry's id tells its address — whose pages are the entries of one collection, other than the blog convention's `/<that collection>/[slug]`: `/[...slug]`, `/blog/[...slug]`, `/[slug]`, and `/blog/[slug]` reading `posts`. Its row stays in Pages and every entry unfolds under it, grouped. One rule (`unfoldsPosts`) for the list and for discovery. A route `/<collection>/[slug]` lists its posts as before (pages under the page that links them). shortcut: group those the same way when a site with hundreds of posts there needs it |
| T1a | Which collection a route's pages are the entries of | The one its `getStaticPaths` reads — either spelling, within the function — when it reads exactly one and gives the parameter an entry's id (or slug). A paginated list of posts, two collections, paths from elsewhere: none, as T2 |
| T2 | A dynamic route that reads no collection, or several | As before: the pages other pages link to |
| T3 | The partial list from links | Gone for a T1 route: no page rows are made from links to it. shortcut: a project opened before this keeps the rows it already had |
| T4 | Groups | By date (the default): year → month → posts. By tags or by categories — offered when some entry has a `tags` / `categories` list: term → year → month → posts; a post with several terms is under each. The website import writes both fields (the names of a post's WordPress tags and categories) |
| T5 | No date (missing, not a date) | A last group "No date", its posts directly in it. The date is the first of the keys a post's page reads it from (`date`, `pubDate`, `publishDate`), read as written: a post never moves month by the viewer's time zone |
| T6 | No term (by tags / categories) | A last group "No tags" / "No categories" |
| T7 | Order | Years, months and posts newest first; terms A–Z; the "No …" group last |
| T8 | Words | A year is "2026", a month "November", a post its title (its id's last part without one); a group's count on the right; a post row's tooltip is its address |
| T9 | Size | A group's rows exist only while it is open: 5,730 posts cost what the open month costs. The list is read without the posts' bodies (their front matter only), and each for what a row says only — not the post editor's per-key source scan (29 s over 5,730 posts, measured). Read once per project and route while the editor is open: the panel unmounts on every switch of tabs. shortcut: the answer still carries every front-matter key (7.9 MB at 5,730 posts) — send only the listed keys if it shows; a month with thousands of posts renders them all |
| T10 | Loading | The route's row has its chevron once the entries are read and there is at least one; opened before that it shows skeleton rows |
| T11 | Nothing to list (no entries; the read failed; an older preview server) | No chevron: the row is as it was before |
| T12 | Click a post | The canvas shows that post's page (a page made for it then, attached nowhere: no row of its own); its row is selected while it shows. Edits of its design go to the route's file — the route that serves the address, as the site's router picks it. Double click opens the post for editing, as a Blog page's post rows do |
| T12a | A rescan while a post's page shows (its text edited, another post added) | The page stays, whatever its address looks like (`/2026/a` is shaped like a route's instance): pruning takes back only pages seeding attached |
| T12b | The post is deleted while its page shows | Its row goes; the canvas shows the site's own "not found" until another row is picked |
| T13 | Choosing the grouping | The route row's menu: Group by date / tags / categories, the current one checked. Kept for the project (by its id) across reloads; which groups are open is kept for the window's session |
| T14 | Dragging | Groups and posts are not pages of the tree: they don't drag and nothing drops on them |
| T15 | The content changes (a post added, renamed, deleted) | Read again, the way the Content tab reads: a post accepted but not yet written to disk is in it; an answer that arrives after a newer one is dropped; a burst of announcements (a post's creation makes several) is one read |
| T16 | Click the route's own row | Opens and closes it. It has no page of its own to show — its address is a pattern (the canvas would say "not found"); any post shows the template |

## Taste pass (A, B)

- One asset list with an order, not a second pipeline for `srcset`.
- SVG stops being a special blob: the root is a node, only its inside is raw.
- Fluid lengths are measured, never recognised from stylesheets — the same stance as the rest of the capture.
- A type is only a better grouping key: everything after grouping (template, fit check, 3-entry minimum) is unchanged.
- One date rule: candidate days per entry (parsed text, what the page says) × candidate locales (the page's, then English) — the English-only path is a case of it, not a second path.
- Content is located by what the site's data says (the body's own words, a comment's own id), not guessed from which part has the most text.
- One learner — recipes that write every sample — for post fields, card fields and comment fields; a yes/no, a plural and a look by depth are the same rule with one fact to split on.
