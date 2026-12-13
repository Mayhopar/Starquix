# Scheduled posts (design)

Goal: generate hundreds of MDX posts (by hand or with an AI agent), select many in the Content tab, and spread their
go-live dates on a cadence. Each post appears on the live site on its date, with no click from the user that day.

Status: agreed with the owner 2026-12-13 (brainstorm). Not built. Items marked **unverified** need a check before they
are built on. The plan, [`2026-12-13-scheduled-posts.md`](2026-12-13-scheduled-posts.md), changes 4 points: the cron
moves to its own `starquix-schedule.yml`, the gate is applied only by the Schedule action, the `github` host takes a
deploy hook, and the date field must be named `date`.

## Decisions

| Question | Decision | Why the others lost |
|---|---|---|
| Audience | Starquix product feature, for every user | An internal script would only serve starquix.app |
| Go-live mechanism | Pages skip future-dated posts in production builds; a daily rebuild shows them | App-publishes-on-date needs the app running for every host; a Starquix cloud queue needs accounts, GitHub auth and a job runner |
| Date assignment | Spread on a cadence: start date, weekdays, posts per day, in list order | One date for all dumps hundreds of posts on one day |
| Hosts in v1 | All 5: GitHub Pages, Netlify, Vercel, GitHub push, Cloudflare | The owner chose all 5 over Pages only |
| Cloudflare | Starquix catches up: rebuilds the last published commit and uploads when a post is due, plus "Open at login" | GitHub Actions upload needs a hand-made Cloudflare API token; Cloudflare git builds would change publishing for every user |

## Code facts this design rests on (read 2026-12-13, main at 3d8fe7a)

- The Content tab opens one post per click. There is no multi-select (`app/src/components/CollectionsPanel/CollectionTree.tsx:56`).
- Default collection fields include `date` (required) and `draft` (`app/src/core/collections/types.ts:49,52`).
- Blog list pages filter only on the Blog Settings boolean (`app/src/utils/blogBinding.ts:187`). Post routes call
  `getCollection` with no filter (`app/src/core/post/postLayoutSource.ts:154`). Nothing filters by date.
- `update_post` merges frontmatter, so agents can already set `date` (`app/src/ai/tools/commandRegistry.ts:836`).
- The GitHub Pages workflow Starquix writes runs on `push` and `workflow_dispatch` only (`desktop/src/git/pages.mjs:30`).
- Netlify and Vercel build from their own repo link. Starquix holds no token for them (`desktop/src/git/ops.mjs:291`).
- Cloudflare publish saves a commit, builds the working folder on the Mac and uploads an assets-only Worker
  (`desktop/src/git/ops.mjs:390`, `desktop/src/cloudflare.mjs:164`).
- Closing the last window quits the app (`desktop/src/main.mjs:267`). The only timer is the hourly update check
  (`desktop/src/update-check.mjs:50`).

## 1. Selecting and scheduling

- Each post in the Content tab gets a checkbox. Shift-click selects a range. Each collection gets "Select all".
- A selection bar shows "Schedule 200 posts…".
- The dialog asks for a start date, weekdays (Mon to Sun toggles) and posts per day (default 1).
- Posts take dates in list order. The dialog previews each post with its date, plus the last date
  ("Mon+Thu, 2 a day → last post 2027-12-09").
- Apply writes each post's existing `date` field. Readers see the go-live date as the post date. One ⌘Z undoes the batch.
- A post dated after today shows "Scheduled · Dec 20" in the Content tab. Setting the date to today unschedules it.
- A collection without a date-type field disables Schedule with "Add a date field to schedule posts."
- `draft` stays separate. A draft never goes live, whatever its date.
- AI agents need no new tool: `create_post` and `update_post` already set `date`.

## 2. Going live

- `emitPostsExpression` and `postRouteSource` add a date filter that applies in production builds only:
  `!import.meta.env.PROD || data.date <= new Date()`.
- The canvas runs the dev server, so future posts stay visible and editable there.
- Scheduling changes local files only. One Publish after scheduling sends every post. Each appears on its date.
- GitHub Pages: `workflowYaml()` gains `schedule: - cron: '0 6 * * *'`. Each daily run rebuilds the site.
- Netlify and Vercel: the user copies a deploy hook URL from the host dashboard once and saves it as the
  `STARQUIX_DEPLOY_HOOK` secret on GitHub's page, which Starquix opens. Starquix checks the secret exists and writes a
  daily cron workflow that calls it. No package: writing a secret through GitHub's API needs an encryption library.
- Cloudflare: Starquix checks on launch, hourly, and on wake from sleep. When a post's date passed after the last upload,
  it rebuilds the last published commit in a temporary git worktree and uploads it. Unpublished edits in the working
  folder never ship. The last published commit must be recorded at publish time (today only the Worker tag is kept).
- Settings gains "Open at login": Starquix starts hidden with a menu bar icon. Without it, a due Cloudflare post waits
  for the next launch.
- The go-live hour lives in one place: the cron line `0 6 * * *` in the workflow templates.

## 3. Edge cases

- Pages that list a collection without the date filter block scheduling. Examples: pages Starquix wrote before this
  change, imported theme pages, an RSS feed file. The dialog names each file. Starquix's own pages are regenerated
  with the filter. This stops a future post from going live early.
- GitHub turns off scheduled workflows in public repos after 60 days with no repo activity (**unverified**, from
  GitHub's docs). On launch Starquix checks the workflow state and re-enables it through the API. The Content tab warns
  if that fails.
- A live post that links to a post not yet live sends readers to a 404. The Schedule dialog lists these links before
  Apply. This is the same rule `feega-playbook/check_posts.py` enforces for the owner's partner posts.
- Future posts sit in the GitHub repo before their date. For a public repo, the dialog says so. Cloudflare uploads only
  posts that are due.
- Deleting a scheduled post leaves a gap. Running Schedule again on the remaining posts spreads them again.
- A failed Cloudflare catch-up (signed out, build error) shows in the Publish panel and retries the next hour.
- Dates carry no time. `z.coerce.date()` reads `2026-12-20` as midnight UTC.
- `@astrojs/sitemap` lists only built routes, so future posts stay out of it (**unverified**).

## 4. Testing

- Unit: the cadence function, from start date, weekdays and posts per day to a list of dates.
- Unit: the date filter in both page generators, and the cron line in `workflowYaml()`.
- Build: a fixture site with posts dated yesterday, today and tomorrow. The production build holds 2 posts and the
  canvas shows 3.
- Cloudflare: a fake clock drives the "post due since last upload" check, and a temporary git worktree rebuilds the
  last published commit.
- Manual: a real GitHub Pages site with a post dated tomorrow, checked the next day. Netlify and Vercel: run the hook
  workflow by hand with `workflow_dispatch`.

## Out of scope for v1

- A `schedule_posts` AI tool. Agents set `date` through `update_post`.
- Times of day per post. One daily go-live hour for every site.
- Automatic re-spreading after a delete.
