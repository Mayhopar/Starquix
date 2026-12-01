---
name: starquix-studio
description: Use when building a client website with Starquix that the client will later edit from Telegram, or when the user asks to "hand off" a site to a client, set up the Telegram studio bot, or add a site to it.
---

# Starquix studio: sites a client edits from Telegram

After handoff the client never opens Starquix or Cloudflare. They write to the builder's Telegram bot ("change the
title", "post about our new menu" + photo), get a preview, and tap **Publish**. A Workers AI agent does the edit and
reads **`AGENTS.md`** in the site; that file is its only map. Build every site so a small model can find things.

## While building the site

- **Astro, static output.** No server routes or SSR adapters: the site deploys as an assets-only Worker.
- **Blog = Markdown content collection** in `src/content/blog/*.md`, with a schema in `src/content.config.ts`. One
  file per post, date-prefixed slug (`2026-11-22-new-menu.md`).
- **Editable text in obvious places.** Page copy lives in the page or in `src/data/site.json` (name, phone, address,
  opening hours, social links). Never bury copy inside layout components.
- **Images the client sends** go to `public/uploads/` and are used as `/uploads/<file>`. Keep that folder.
- **One layout** (`src/layouts/Base.astro`) with the header and footer. Pages pass titles and descriptions as props.
- Don't put secrets in the repo: it becomes the client's editable source.

## Before handoff: write AGENTS.md

Start from `skill/AGENTS.template.md` in this package. Fill in the real paths, the blog frontmatter fields with an
example, where each kind of text lives, and what the bot must not touch. Keep it short and concrete. Commit it.

## Setting up (run these for the builder)

1. **Once per builder:** `npx starquix-studio init`. It logs into Cloudflare (needs Workers Paid), asks for a BotFather
   token, deploys the agent, and prints a link the builder opens to register as the escalation contact.
2. **Per client site:** commit everything, then `npx starquix-studio add <site-dir>`. It writes `wrangler.jsonc` if
   missing, creates the Artifacts repo, pushes, deploys once, and prints:
   - one dashboard step for the builder (Builds → Connect → Artifacts repo, turn on preview builds), and
   - the client's pairing link. The builder sends it to the client.
3. `npx starquix-studio link <site-id>` gives a fresh pairing link (another person, or an expired one).

## After handoff

- The repo on Cloudflare is the source of truth. The builder edits locally and runs `git push studio main`, which deploys.
- Don't use the desktop app's **Publish → Cloudflare** on a studio site: it deploys to a different Worker.
- If the bot escalates ("preview didn't build"), look at the Worker's Builds tab in the Cloudflare dashboard.
