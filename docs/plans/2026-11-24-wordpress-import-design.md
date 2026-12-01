# WordPress import — design

2026-11-24 · Status: brainstorm validated, nothing built.

## Goal

Agencies with many Elementor / WPBakery sites want them in Starquix, pixel-perfect and editable.
The user pastes a site URL and gets an Astro + Tailwind project. No technical popups.

## The promise

- **1:1 static copy.**
- **Everything interactive → agent.** The import report lists each interactive part with its page and a ready-made prompt for the user's AI agent. Native rebuild: issue #13.

## How it fits today

- Import today copies an Astro folder as-is (`app/src/services/projectImport/createFilesTruthProject.ts`).
  WordPress import only has to produce an Astro folder and hand it to that path.
- `app/src/services/projectImport/processFolder.ts` says an earlier "static converter" was removed in Phase 6.
  Reason not found — check before building so we don't repeat what failed.

## Pipeline

1. **Input:** live URL (v1). No proof of ownership.
2. **Find pages:** sitemap (`wp-sitemap.xml`, Yoast, RankMath), then follow links. Pages nothing links to are missed.
3. **Render** each page in the desktop app's browser (Electron) at the site's own WordPress breakpoints
   (e.g. 767 / 1024 / desktop, or the site's custom Elementor ones). Scroll to load lazy images.
   Also capture hidden content: slides 2+, closed tabs and accordions, the mobile menu.
4. **Encode → IR.** One node per box that draws or lays out something:
   layout (flex / grid, direction, gap, alignment), size, spacing, position, font, colour, border,
   background, image, text, hover styles (forced hover state), `::before` / `::after`.
   Wrapper divs that draw nothing and lay out nothing don't become nodes — this removes the deep nesting.
   The builder (Elementor, WPBakery, anything else) doesn't matter: we read the final rendered result.
5. **Decode IR → Astro + Tailwind.**
   - Exact values (`p-[37px]`). Tidying to the scale (`p-9`) is the editor's job when the user edits.
   - Absolute positioning stays absolute; offsets captured per breakpoint.
   - Values that differ between breakpoints → responsive prefixes.
6. **Structure:**
   - header / footer → shared layout; a header that differs on some pages gets a layout of its own
   - identical sections across pages → components
   - repeated exact values (colours, fonts, …) → variables, with no change to the look
7. **Content:** one collection per WordPress post type.
   - Find types via the sitemap split (`wp-sitemap-posts-<type>-1.xml`), page body classes
     (`single-<type>`, `postid-N`) and the REST API (`/wp-json`) when it's on.
   - Fields = what differs between pages of the same type (also covers ACF custom fields).
   - Post bodies built with Elementor go through the IR like normal pages.
8. **Assets:**
   - images: downloaded exactly, `srcset` sizes kept
   - fonts: only the ones that actually drew the page (`document.fonts`), copied into the project and shown in the font picker.
     Google, uploaded and theme fonts → copy files. Adobe Fonts → keep the kit link and warn (tied to the domain).
     Icon fonts (Font Awesome, eicons) → the icons used become SVG. Licence note, never blocking.
   - embeds (YouTube, maps, iframes): kept as they are
   - tracking scripts (Analytics, GTM, pixels): copied as they are
9. **SEO:** same URL paths; titles, descriptions, Open Graph and canonical links copied.
10. **Proof:** per-page screenshot comparison, old vs new at each breakpoint, shown to the user with a match %.

## Interactive → agent (issue #13)

Menus (dropdowns, hamburger), sliders, tabs, accordions, popups, entrance / scroll animations, forms,
cookie banners, WooCommerce, search, comments.
Each goes in the import report with its page and an agent prompt that includes the captured structure and content.

## Decisions

| Topic | Decision |
|---|---|
| Input | Live URL first; zip with database dump later |
| Ownership | Not checked |
| Runs | In the desktop app |
| Scale | One site at a time (batch later) |
| Afterwards | One-time import; the project is the truth from then on |
| Widths captured | The site's own WordPress breakpoints |
| Positioning | Absolute stays absolute |
| Values | Exact; editor tidies on edit |
| Hover | Copied 1:1 |
| Tracking | Copy all |
| Multilingual | Out of scope v1; warn when detected |

## Out of scope v1

Zip / database import (needs us to run WordPress: PHP + database), multilingual sites, batch import, re-sync.

## Risks and open points

- **Widths between captured breakpoints are guesses.** The editor's 6 viewports will show them.
- **Tracking without consent:** tracking scripts are copied, but the cookie banner goes to the agent.
  Until it's rebuilt, the site tracks EU visitors without consent.
- **Text wrapping** only matches if fonts load exactly the same.
- **Absolute blocks** don't push their neighbours when content is edited.
- **Bot protection** (e.g. Cloudflare) can block the capture.
- **Removed Phase 6 converter:** find out why before building.
- Not checked: how the font picker loads fonts today; whether the editor snaps `37px` → scale on edit.

## Next step

Spike on one real Elementor page from the agency (they offered real sites):
URL → IR → Astro, then measure the screenshot match at each breakpoint and the number of classes per element.
