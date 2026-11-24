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
