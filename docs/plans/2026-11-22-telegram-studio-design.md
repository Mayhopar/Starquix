# Telegram studio — client edits by chat (design)

Goal: after handoff, the client changes their site from a Telegram chat. They write "change the title" or "write a
post about X", get a preview link, tap **Publish**, and it is live. The client sets up nothing. The builder sets it up
in minutes, and Starquix stays backend-free.

Status: design agreed 2026-11-22 (brainstorm). Not built. Platform facts were checked 2026-11-21/22; anything marked
**unverified** must pass a spike first (see Risks).

## Decisions

| # | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Everything runs in the **builder's** Cloudflare account. One Workers Paid plan ($5/mo) covers all of the builder's clients. | One deployment to maintain, one bill, no account cap. The client needs no account. | One account per client: $5/mo each, a cap of 5 extra Free accounts per user, N agents to update, and a billing/Super Admin handoff on day one. |
| D2 | **One Telegram bot per builder** (e.g. `@JaneStudioBot`) serves all their clients. | No BotFather step per client. The bot carries the builder's studio brand. | One bot per client (moves to v2, together with "move to client's account"). |
| D3 | The agent runs on **Workers AI** (GLM / Kimi). | One Cloudflare bill, no extra key. | Claude via the builder's API key: better quality, but a second bill. Revisit if spike S1 fails. |
| D4 | The builder sets everything up with a **Claude Code skill + CLI** (`npx starquix studio …`). | It logs in through wrangler (Cloudflare's own CLI, all scopes), so it needs neither our unverified OAuth client nor new scopes. Fastest to ship. | A desktop-app panel: needs new OAuth scopes and the OAuth client made public (`desktop/src/cloudflare.mjs:8-9`: still private). Later. |
| D5 | **Git flow:** branch per change → Workers Builds preview → Publish = merge to `main` → Workers Builds deploys. | Matches how builders already think. Built only from documented products. | A Sandbox container per task (builds and checks itself, instant publish): newer infrastructure, unverified. Kept as the fallback for S2/S3. |
| D6 | Only the **Publish / Undo buttons** change `main`. The model never does. | The live site never depends on how the model reads "ok". | Free-text "deploy it" read by the model. |

## Client experience

1. The builder sends one link: `t.me/JaneStudioBot?start=<code>`. The client taps it and is paired with their site.
2. The client writes a request; photos are fine.
3. The bot replies with a screenshot, a one-line summary, the preview link, and **[Publish] [Change something]**.
4. **Publish** → "Live ✅ acme.com" with **[Undo]**.

## Architecture (builder's Cloudflare account)

- **`studio` Worker (the agent):** receives the Telegram webhook and checks the `X-Telegram-Bot-Api-Secret-Token`
  header. It answers Telegram with 200 at once and hands the update to the site's Durable Object.
- **`Site` Durable Object, one per client site (Agents SDK).** It holds:
  - the paired Telegram user ids,
  - short chat history,
  - the open change (branch, base commit, head commit, preview URL),
  - the daily AI budget,
  - Telegram `update_id`s already seen, so retries aren't processed twice,
  - the builder's chat id for escalations.
- **Artifacts:** one git repo per site; `main` is the live site. The agent gets a token scoped to that one repo, so
  one client's chat can never touch another client's site.
- **Site Worker + Workers Builds, one per site:**
  - A push to `main` runs `wrangler deploy`.
  - A push to any other branch runs `wrangler preview` and creates a preview URL.
  - The site Worker is assets-only, as Starquix publishes today (`desktop/src/cloudflare.mjs:23-24`).
- **Workers AI:** the model, with tool calling.
- **Browser Rendering:** screenshots the preview for the Telegram message.

## Change flow

1. A message (text plus optional photos) reaches the site's Durable Object.
2. The agent makes a shallow, single-branch clone of `main` in memory (isomorphic-git) and creates branch
   `c-<random>`. The random name keeps preview URLs hard to guess.
3. The model edits in a loop, following the repo's `AGENTS.md`.
   - Tools: `list_files`, `read_file`, `write_file`, `delete_file`, `search`, `add_photo` (Telegram `getFile` → a
     commit into the image folder), `done(summary)`.
   - Steps per request are capped.
4. Commit and push the branch. The Durable Object polls on an alarm for the build result and the preview URL.
5. **Build failed:** the log goes back to the model, which fixes and pushes again. After 2 failures the client gets
   "Passed to <builder>" and the builder gets the request and the log in their Telegram.
6. **Preview ready:** screenshot, summary, link, **[Publish] [Change something]**.
7. **Follow-up messages before Publish** add a new commit on the same branch, which produces a new preview. Each
   preview's buttons are tied to that preview's commit, so old buttons answer "this preview is outdated".
8. **[Publish]:**
   - If `main` is still at the base commit, push the head commit to `main` (fast-forward) and Workers Builds deploys.
   - If `main` has moved (the builder pushed), rebase the branch and build a new preview, then ask again. If the
     rebase conflicts, the agent redoes the request on the new `main`.
   - When the deploy is up: "Live ✅" with **[Undo]**.
9. **[Undo]:** revert that commit on `main` and push, which redeploys the previous state.

## Builder setup

**Once (~5 min): `npx starquix studio init`**
1. `wrangler login`, then check that the account is on Workers Paid (Artifacts requires it).
2. The builder creates a bot with BotFather (`/newbot`) and pastes the token. It is stored as a Worker secret.
3. Deploy the `studio` Worker from the published template at a pinned version, then call `setWebhook` with a random
   secret.
4. The builder messages the bot once, which records them as the builder (escalation target).

**Per client (~2 min): Claude, via the skill, runs `npx starquix studio add <site-dir>`**
1. Create an Artifacts repo and push the local git history to it.
2. Write `wrangler.jsonc` (assets-only) if missing. Create the site Worker.
3. Open the dashboard page to connect the repo to Workers Builds and turn on "Builds for Preview branches". There is
   no API for this (checked in the docs), so it is the one manual step, about 1 minute. The CLI waits until the first
   build succeeds.
4. Print the pairing link and the live URL.

Other commands:
- `studio link <site>`: a new pairing link (another person on the client's side).
- `studio update`: redeploy the agent at a newer template version. The agent does not update itself.

**The builder's own edits:** a local clone with the Artifacts repo as a git remote; push to `main` = deploy. Do not
use the desktop **Publish → Cloudflare** on a studio site: it uploads to a Worker of its own choosing
(`desktop/src/git/ops.mjs:54-62`), not to the studio site Worker. Making desktop Publish push to the Artifacts repo
is v2.

## The Starquix skill (Claude Code)

An instruction file, not code:
- Build sites the Starquix way: blog as Markdown content collections, images in one folder, text in obvious places.
- Write `AGENTS.md` into the site: what lives where, frontmatter fields, the image folder, what not to touch. It is
  the Telegram agent's only map of the site.
- Run the `studio` commands above.

## Security and edge cases

- **Unpaired Telegram user:** "This bot is private." Nothing else happens.
- **Pairing codes:** 128-bit, single use, expire after 7 days, stored hashed.
- **A Telegram user paired to two sites:** v1 keeps the latest pairing. Choosing between sites is v2.
- **Secrets:** the bot token, webhook secret and Artifacts tokens are Worker secrets in the builder's own account.
- **Budget:** a daily cap per site. When it's reached, the client gets "back tomorrow" and the builder is told.
- **Preview links are public** (unguessable, not private). That's acceptable for site content; Access gating is v2.
- **The client goes quiet with a change open:** the branch waits; the next message continues it, and "start over"
  drops it.
- **Telegram retries:** the Durable Object ignores `update_id`s it has already seen.
- **Prompt injection:** the only input is the paired client, and they act only on their own site through a token
  scoped to one repo. The agent has no web tool.

## Costs (builder pays, charges the client)

- Workers Paid: $5/mo per builder, which includes 6,000 Builds minutes/mo
  ([Builds limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/)).
- Artifacts: billed since 2026-11-19. 10k operations/mo and 1 GB-month are included, then $0.15 per 1k operations
  and $0.50 per GB-month ([pricing](https://developers.cloudflare.com/artifacts/platform/pricing/)).
- Workers AI: 10k neurons/day free, then billed. Heavy models return 403 on Free
  ([changelog](https://developers.cloudflare.com/changelog/post/2026-07-28-models-require-workers-paid/)); the
  builder is on Paid. **Cost per edit is unmeasured** (S1).

## Platform facts

Confirmed (docs, 2026-11-21/22):
- Artifacts writes go only through the git protocol; the binding and REST API read files (`readFile`, `readTree`).
  The official isomorphic-git example pushes from a Worker
  ([binding](https://developers.cloudflare.com/artifacts/api/workers-binding/)).
- Artifacts limits: 1 GB per repo, 32 MiB per file, 64 MiB per push. Workers Paid only
  ([limits](https://developers.cloudflare.com/artifacts/platform/limits/)).
- Workers Builds ↔ Artifacts: connected in the dashboard only; only `main` can be production; preview builds need a
  toggle ([integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/artifacts-integration/)).
- Durable Objects run on Free and Paid (SQLite backend)
  ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).
- Telegram bot ownership can be transferred via BotFather. The recipient must message the bot first; this is from
  secondary sources ([guide](https://help.bothelp.io/en/change-owner-of-telegram-bot)). Needed only in v2.

## Risks and spikes (in order)

| # | Spike | Pass | If it fails |
|---|---|---|---|
| S1 | Run 10 typical requests (title, new post with photo, fix a typo, add a section) with Workers AI on a real Starquix site | ≥ 8/10 previews right the first time; cost per edit noted | Switch D3 to Claude via the builder's key (same agent, different model call) |
| S2 | isomorphic-git shallow clone + push inside a Worker on an image-heavy site | Fits in 128 MB; under 20 s | Read through the binding (`readTree`/`readFile`) and push only new objects, or fall back to a Sandbox container |
| S3 | Get a branch's build status and preview URL by API | Polled from the Durable Object | Container fallback (D5), or derive the URL from the branch name if the format is stable |
| S4 | Confirm there is still no API to connect Builds to Artifacts | — | If an API appears, drop the manual step |

The claim most likely to be wrong: **S1**. Workers AI models editing real Astro sites without seeing the page is the
least proven part.

## Out of scope (v2+)

- Moving a site to the client's own Cloudflare account (repo clone, dedicated bot, BotFather transfer, zone move).
- A desktop app panel for setup; desktop Publish pushing to the Artifacts repo.
- Voice messages, choosing between several sites, gating previews with Access, instant publish of the previewed
  version (`wrangler versions deploy`).

## Answers to the original open questions

- **How the project travels:** it doesn't. It lives in the builder's Artifacts repo; the client only gets a Telegram
  link.
- **Where the source lives:** Artifacts (git) in the builder's account.
- **Inviting the builder / membership:** not needed in v1 (the builder owns the account).
- **Builder and client editing at once:** git. The bot works on a branch and rebases on Publish if `main` moved.
- **The client's agent:** Workers AI in the builder's account.
- **The Starquix skill:** site structure rules, `AGENTS.md`, and the `studio` commands.
- **Domain:** a Workers custom domain needs the zone in the builder's account. The builder attaches it to the
  studio site Worker once, at handoff, in the dashboard. The desktop "Get a domain" flow attaches to its own Worker,
  not this one, so it doesn't apply here.
- **The client never opens the link:** the code expires in 7 days; `studio link` makes a new one.
- **The client wants to leave:** v2 move to their own account; the git repo can always be cloned out.
