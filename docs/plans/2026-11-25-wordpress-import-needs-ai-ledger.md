# WordPress import — "needs AI" report: design ledger

2026-11-25 · Issue #13 (report half) · design: `2026-11-24-wordpress-import-design.md` § Interactive → agent.

## Goal

The import copies a page as it looks at rest. Everything the copy doesn't do is listed in an import report — never
dropped silently — with what was seen on the live page, and one click hands it to the AI agent as a focused task.
Detection is by **observation** (what changed, when), not by recognising plugins: a library we never saw is still caught.

## Shape

- **Capture (desktop):** `behavior.mjs` watches the live page while capture already scrolls, waits and rests it, then
  probes clicks last. The IR gains `findings` (one page).
- **Import (app):** `report.ts` merges findings across pages into report items → `.starquix/import-report.json`,
  written in the import's own transaction.
- **Compare (desktop + app):** "Compare with live site" shoots live and copy at 375/768/1440, finds the areas that differ,
  adds them as `differs` items.
- **Editor:** the Import report panel lists items; "Fix with AI" fills the AI composer with the item's prompt.

## Finding kinds (closed set)

| kind | detection | what the copy does |
|---|---|---|
| `motion` | changes with no input: DOM mutations in a 5.5 s still window after the samples (common slider autoplay: 3–5 s), or repeatedly (≥ 1 s apart) while capture waits for the page to go quiet; CSS/Web animations still running at rest that loop forever | shows one frame |
| `scroll` | changes at two or more scroll positions while capture scrolls through (and not in the still window) — a sticky header on, then off at the top; gets a screen or more of content while capture scrolls through or waits just after (infinite scroll: the next page often lands after the scroll-through; a rare screen-tall block loaded late by other means is reported too — recall over silence); GSAP ScrollTrigger pins. Once and small is a lazy load (related posts) or an entrance: the copy has its end state (case 9) | shows the end state |
| `click` | clicking it (programmatically) changes the page | does nothing |
| `popup` | an overlay steady() removed; a cookie banner autoconsent answered | left out |
| `form` | any `<form>` in the copy (its action/method aren't copied) | goes nowhere |
| `differs` | compare: an area of the copy that still looks different | — |

## Cases → decisions

### Observation
1. **No findings on a page** → `findings: []`; a site with none → report with zero items; panel says nothing needs AI.
2. **Lazy images** (src/srcset/class on img/picture/source/video/iframe while scrolling) → ignored: loading, not behavior.
   A lazy loader's class on any other element changes once, at one scroll position: not `scroll` (no name matching).
   `settle()` waits after scrolling back to the top like after every step, so what reacts to it is seen in the phase.
3. **html/body class or style** changes (scroll locks we lift, `scrolled` classes) → ignored as targets: they say nothing
   about which part to rebuild; the parts they affect show up on their own elements.
4. **Our own changes** (data-sq-* attributes, steady() removing overlays, lock lifting) → not observed: the attribute
   filter excludes data-sq-*, and observation windows don't overlap rest().
5. **A widget = many touched elements** (slider track, slides, dots) → grouped on the app side over the IR tree:
   descendants fold into a touched ancestor; then findings whose nearest common ancestor is ≤ 2 levels above each merge
   into it (the lowest shared ancestor first; at most 200 parts a page).
6. **Same element in two kinds** → priority motion > scroll (a timer during scroll-through is motion). A change seen
   once while waiting (late content, a fetch) is neither. Known limit: a slider slower than 5.5 s that ticked only
   during the scroll-through is reported as `scroll` — still reported, under the wrong verb.
7. **Element created after numbering / removed by now** → nearest numbered ancestor still in the DOM; none → dropped
   (except popups, which describe what was removed).
8. **Element hidden in the copy** (compact dropped its node) → motion/scroll/click findings on it dropped on the app side.
9. **Endless animation** (spinner, marquee) → `motion`. **Finite animation** (entrance) → nothing: its end state is captured.
10. **Too many** → raw findings at most 500 a page (parseIr rejects more); report items at most 40 a page, in kind
    order (motion first), 300 in all; strings bounded (what 200, content 2000).

### Click probe
11. **Candidates:** visible `[aria-expanded]`, `[aria-controls]`, `[aria-haspopup]`, `[role=tab]`, `<button>` with no
    form, `a[href="#"]`, `a[href^="javascript:"]`; at most 16 per width, nested candidates deduped (outermost kept).
12. **Widths:** the narrowest and the widest captured width (hamburgers exist only narrow; desktop menus wide).
13. **Effect:** a fresh observer for 350 ms after `el.click()`; any mutation outside html/body attrs and our attrs →
    finding. An element that changes by itself — seen moving in the still wait or while settling, reacting to scroll,
    or in a 350 ms look before the first click at this width — is never a click's doing (a slider ticking during the
    window, a sticky header reacting to the scroll a click caused); only those elements, not what's inside them (the
    menu inside a sticky header still counts). `content`: the text and links of the changed elements around the
    control — inside its nearest ancestor holding a change — now on screen (bounded); widgets' controls group
    within 3 levels (an FAQ, a tab bar), contents together.
14. **No effect** → no finding. **Throws** → no finding (the page's handler failed; nothing to rebuild).
15. **Undo:** click again, Escape keydown, 350 ms. State still different → later probes still attribute only their own
    window's mutations; IR was extracted before probing, so the copy is unaffected.
16. **Side effects on the live site:** while probing, non-GET/HEAD requests from that window are cancelled (no orders,
    votes, sign-ups); navigation and popups are already blocked; downloads denied.
17. **Same widget on every page** (header menu) → the importer passes the signatures already probed; a known one isn't
    clicked again, the page reports it unprobed (`sig`, no `saw`) and the report joins it to the probed result.
    Concurrent workers may probe one twice in the first wave: harmless.
18. **Probe crashes / page closes mid-probe** → capture still returns the IR; findings collected so far are kept
    (probe errors caught per candidate; collect has its own try).

18b. **Long URL groups** (100 posts, one template) → the still wait runs on top-level pages and the first 3 pages of each
    URL group (the collections' grouping rule); the rest skip it (5.5 s each). Known limit: a widget only one later
    post has, ticking slower than the scroll-through, is missed.

### Report
19. **Same item on many pages** → one item: key (kind, what, saw); `pages` lists routes. A part with an `id` is named
    `tag#id` only (its words differ per page: related posts); without one, `tag "aria-label or first words"`.
19b. **Cookie banner found only by autoconsent's heuristics** (`HEURISTIC-REJECT`) → "Cookie banner", no name.
20. **Item order** → by kind (motion, scroll, click, popup, form, differs), then by number of pages, desc.
21. **Report file malformed or from a newer version** (user/agent edited it) → panel shows "Import report unreadable";
    never throws into the editor.
22. **Report write** → same Dexie transaction as the project's files (atomic: no project without its report).
23. **Projects not from WordPress import** → no report file → panel absent.

### Compare
24. **Pages:** one per template — every top-level page and the first page of each URL group, at most 12.
25. **Preview not running** → action disabled with "Waiting for preview…".
26. **Live page fails to load / times out (60 s)** → that page's row says "Live site didn't load"; others continue.
27. **Heights differ** → compared over the taller; missing rows count as different (as the harness does).
28. **Very tall pages** → shots capped at 16 000 px; the cap is stated in the row.
29. **Regions:** 16 px cells with ≥ 25 % differing pixels → connected areas → the 5 largest above 1 % of the page or
    64×64 px; each named by the copy's element at its centre (scrolled into view).
30. **Re-run** → replaces the previous compare result and its `differs` items; other items untouched. Saved to the project
    folder (an open project's truth; the agent reads it there) through the instance's `/__sq/local/import-report`
    (atomic, JSON-checked, last-write-wins, like the folders manifest), not the local database alone. The editor's
    source writes (`writeLocalFile`) only take `src/`/`public/`. A failed save shows "Couldn't compare…" with why.
31. **Leave the panel / project mid-run** → the loop stops after the current shot; partial results are saved; desktop
    windows are always destroyed (`finally`).
32. **Two runs at once** → the action is disabled while one runs.

### Editor
33. **Fix with AI** → opens the AI tab and puts the task in the composer (never sends): the user reviews it; a draft
    already there stays, the task goes after it; a missing API key is handled by the composer as today.
33b. **Where:** a third tab next to Layers · SEO, "Import", only for projects with a report; the compare run lives with
    the sidebar (switching tabs doesn't stop it).
34. **Prompt** → item kind, element, what was seen, pages (first 5 + count), revealed content, live URL; asks to rebuild
    the behavior in the project's own markup, keeping the look.
35. **Unknown keys in the file** → ignored (forward-compatible), unknown kinds skipped.

## The panel (user, 2026-11-25: "just copy prompt — don't send anything anywhere"; "connect the word to the element")

36. **One prompt builder** (`promptFor(items, report)`): context (what the import copied and didn't, where pages /
    layout / components / collections live, keep the exact classes, the report file), "how parts like these are usually
    rebuilt" — examples only for the kinds present — then each task (part, live pages, what the live site does, its
    revealed text quoted as data), and "done when" (check at 375/768/1440, list changes and open decisions). With many
    tasks each quote is cut at 800 chars and points to the report file.
37. **Copy prompt** (the panel header, the only AI action): the prompt for everything on the clipboard; the button says
    "Copied". Nothing is sent anywhere (Send to Claude Code / Codex / Starquix AI was built and removed on request).
38. **Names**: each row says the part in plain words — its own words, else its id read as words (`menu-toggle-938` →
    "Menu toggle"), else what it is (`nav` → "Menu"); the technical label (`button#menu-toggle-938`) stays in the
    prompt, where an agent searches with it.
39. **A row shows its part on the canvas**: every item keeps where it is (`part`: tag, id, name). A click opens its first
    page (the editor's routes have no trailing slash), waits for the canvas to scan it (15 s), asks the canvas
    (bridge `FIND_ELEMENT`: the id, else an element of that tag whose words — whitespace ignored — start with the
    name, or whose aria-label is it (which one: 41); always answers, null when absent; 3 s), selects the key the way a Layers click
    does, and pans the canvas so it sits a quarter down (zoom kept). Not found (edited since the import, or a part
    the copy left out like a popup — those rows aren't clickable): the panel says it isn't on the page any more.

40. **A checklist** (user: "like a checklist — take me to the page, I see it's broken or not, and resolve it"): every
    row has a tick (done: fixed, or fine as it is), saved in the report at once (a failed save puts it back and says
    so; a compare run keeps ticks made meanwhile); the header counts done/all; Copy prompt carries only what's left
    (nothing left: disabled). Sections are the DesignBar's: medium rows that fold, with "N left" or "Done" — set apart
    from the small part rows. A click on a part always opens its page; then selects it when the copy has it. Reports
    from before parts were recorded read the part back from the label (`tag#id`, `tag "words…"`).

## The panel, round 3 (user: "doesn't highlight the element"; "icons"; "like Figma: resolve or copy the prompt")

41. **Which element** (measured on the Elementor copy, 19 parts): the first element of the tag starting with the
    part's words was often a wrapper — the first "Moves by itself" row selected an element 88 % of the page tall. A
    part named by words now records its `size` (letters, no spaces); the canvas picks, among the matches, the one
    whose letters are closest (old reports: the name's length — the smallest match). Parts with an id are found by
    id; their size isn't recorded (an id names the part whatever its words, e.g. related posts).
42. **Never group into the page** (the 88 % row was the report's own doing, not the finder's): a stray change on
    Elementor's content wrapper (91 % of the page's words; not reproducible live — 2 417 mutations in a probe, none
    on it) folded all 20 moving widgets of the home page into one "whole page" item. <body> and any wrapper holding
    ≥ 90 % of the page's words is the page: nothing groups into it, and its own change is an item only when nothing
    inside it was reported (an endless feed growing is still one item). Elementor home: the hero and two sections
    are now their own rows; the other 3 sites' items are unchanged (diffed against HEAD's report on the same
    captures). A text-share cutoff for parts was ruled out: a legit signup form is 96 % of its page, FAQs 46–64 %.
43. **Item identity** = kind, label and (when recorded) size: a wrapper and the part it starts with share a label.
    The cross-page merge key keeps label only — the same header menu holds different words on different pages
    (keying on size split it into 5 items).
44. **Spotlight**: a reveal dims everything around the selected part (black at 50 %, the Modal's dim, clipped by the
    canvas) for 0.9 s, then fades out (0.7 s; no fade with reduced motion). The selection outline is 1 px yellow —
    easy to miss on a busy page; the dim is visible on any colours.
45. **Layout** (user: "icon, text, number, chevron"; "fully rounded background on the icons"; "children to the
    right"): a group per kind — the kind's icon on a round chip (moves by itself: a box with speed lines; changes on
    scroll: a mouse; reacts to clicks: the cursor; popups: a window in a window; forms: a field with a caret; looks
    different: a split frame), the label, the count, the fold chevron at the end. Parts sit under their group, names
    lined up with the group's label; where a part is (its pages) is in its tooltip, so names aren't cut. No
    checkboxes: on hover, Copy prompt (that part) and Resolve; resolved parts go to **Resolved** at the bottom
    (folded; Reopen on hover). The header (host, "N left") copies a prompt for everything left and runs the
    comparison; its pages are a group too. All resolved: "Everything is resolved". A part named by no letters (`*`)
    is called what it is ("Text").

## Data, not words

IR findings and report items are typed data (`changes`, `loop`, `pin`, `source`, `form`, `probed`/`changed`, `widths`);
`describe()` and `promptFor()` in report.ts are the only places that word them. Items merge on kind + part + data
(changed attributes in any order).

## Taste pass

- One observer, phases set by the caller — not one mechanism per kind.
- Page-side code stays argument-only functions in the isolated world (like extract.mjs); the one page-world step
  (pins) marks elements with a DOM attribute because worlds share only the DOM.
- The report is data; prompts are generated from it at click time (one place to improve wording).

## Out of scope (named, not silently dropped)

- Hover looks (CSS `:hover`, JS hover menus): not copied, not reported — copying `:hover` rules is the no-AI fix; follow-up.
- Content loaded by scripts after load (feeds): kept as captured; not reported.
- Rebuilding behaviors natively (issue #13's other half).

## Results (2026-11-25, 4 real sites + the e2e fixture)

- e2e fixture: every kind found and nothing more — slider (motion), endless spinner (loop), GSAP-style pin, sticky bar
  (on/off with scroll), feed loading a page at the end (content), reveal-once NOT reported, menu toggle with its links,
  a "Like" button whose POST was cancelled (no item, the server saw 0 writes), popup, cookie banner, search form; the
  Import tab, "Fix with AI" into the composer, "Compare with live site" saved to the project folder.
- Pixels unchanged on all 4 sites (Elementor 375 px and eidel /contact moved on the live side: yesterday's capture
  against today's live shots gives the same numbers).
- Capture cost per page: eidel 5.0 → 6.2 s, ma.tt 7.1 → ~11 s, wpbakery 9.9 → 14.3 s, Elementor 18.9 → ~35 s
  (many controls to click; the still wait on every top-level page). Knobs: `STILL_MS`, `CLICKS` in capture.mjs.
