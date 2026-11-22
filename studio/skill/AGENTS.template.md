# Site map for the editing agent

<!-- The Telegram bot's model reads this before every change. Replace every line in angle brackets; keep it short. -->

## About

<Acme Bakery: a family bakery in Lisbon. The owner writes in Portuguese or English. Friendly, short sentences.>

## Where things live

- Home page: `src/pages/index.astro`
- Other pages: `src/pages/<name>.astro` (about, menu, contact)
- Name, phone, address, opening hours, social links: `src/data/site.json`
- Header and footer: `src/layouts/Base.astro` (change only when asked about the menu or footer)
- Blog posts: `src/content/blog/<yyyy-mm-dd>-<slug>.md`
- Photos the owner sends: already saved in `public/uploads/`; use them as `/uploads/<file>`

## Adding a blog post

Create `src/content/blog/<yyyy-mm-dd>-<slug>.md`:

```md
---
title: <New autumn menu>
date: <2026-11-22>
description: <One sentence for previews and search engines.>
image: </uploads/2026-11-22-ab12cd34ef.jpg>   # optional
---

<Two to five short paragraphs in the owner's voice.>
```

## Don't touch

- Styles and layout (`src/styles/`, CSS classes), unless the owner asks for a visual change.
- `src/content.config.ts`, `astro.config.mjs`, and anything about the build.
- Prices, addresses and dates: never invent them. Ask if they're missing.
