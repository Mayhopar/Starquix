# WordPress import — structure (collections + components)

2026-11-24 · Status: agreed in chat, building on `experiment/wordpress-import`.

## Goal

The import emits what the editor already models: posts are collection entries, shared markup is components and a layout,
lists render from collections. No page is a standalone copy unless nothing else fits, and fidelity stays ≈0 % pixel mismatch
(compare loop: live page vs the built copy, all pages, 375 / 768 / 1440).

## Decisions

| Topic | Decision |
|---|---|
| Post bodies | `.mdx`, Markdown, styled by one generated prose block (`@apply` of each tag's most common classes, scoped to the body container, `@layer components`); an element that doesn't match its tag's style stays as HTML with its classes |
| Post types | URL groups (`/posts/*`, `/topics/*`) whose pages share one template |
| Fields | What differs between a group's pages outside the body: flat frontmatter (text, date, url, image, list) |
| Chrome | Leading/trailing parts of the page column identical on every page → `SiteHeader` / `SiteFooter` in `src/layouts/SiteLayout.astro` (the editor's SEO hook: `title`, `description` on the layout tag). A part that differs only by which link is highlighted → one component with a `current` prop |
| Post page | The editor's own route shape: `src/pages/<collection>/[slug].astro`, `getStaticPaths` + `render(post)` + `<Content />`, bindings `{post.data.<field>}` |
| Lists | Canonical BlogSlot + `<Collection>Card` (pass 2) |
| Repeated sections | Components with props (pass 2) |

## Template inference

Align a group's decoded trees node by node. Same tag + classes → template node; differing text or href/src → a field;
differing child count → a variable region. Variable regions:

1. the one with the most text → the entry body (`<Content />`);
2. a list of items that align with each other → an item component; items that link to another collection's entries →
   a list of slugs; items with their own body → a child collection;
3. anything else → that page stays a standalone page (logged), so fidelity never drops.

## Passes

1. Layout + header/footer components; collections with template route, MDX bodies, scalar fields, item regions.
2. Lists → BlogSlot + cards; repeated sections → components with props; relationships (post → topic) as references.

Each pass: compare loop on all pages ≈0 %, unit tests per rule, editor-shape checks (route, `content.config.ts`, layout
detection) against the conventions in `app/src/core/collections`, `utils/blogBinding.ts`, `utils/detectPageLayout.ts`.

## Pass 2 plan (2026-11-24)

Editor constraints found (verified): no `reference()` anywhere (field types text/date/image/url/boolean/list); a BlogSlot
parses only `getCollection('c')` + one of four exact sorts (`date`/`title`, asc/desc) + `.slice(0, N)` + one boolean filter;
component instances override only text/class/src/alt (`Astro.props.<tag><Kind> ?? default`), not href.
Decision (user): relationships are **slug lists** (`posts: ["a", "b"]`), resolved in the route; no copied titles/dates.

1. **Every post an entry.** Find why 4 eidel posts don't rebuild from the template; fix the rule, not the site.
2. **Facts lists show about an entry are the entry's fields.** A value every list shows alike for an entry (date, excerpt)
   becomes that entry's field (`date` when free — BlogSlot sorts need that name).
3. **Lists of entries inside entries → slug list + `<Collection>Card`.** The card is the item template bound to
   `post.data.*`; kept only if every item rebuilds exactly from its linked entry (else the list keeps its arrays).
4. **Lists of entries on pages → canonical BlogSlot + card.** Kept only if the list equals one query the editor parses
   (sort/limit/boolean filter) and every item rebuilds.
5. **Repeated sections on pages → components with props** (text/src/alt/class overrides; sections whose links differ stay).

Each step: red→green unit test on fixtures, eidel/ma.tt/wpbakery/elementor rounds vs the last numbers, gate, commit.
