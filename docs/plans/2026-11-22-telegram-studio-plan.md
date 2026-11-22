# Telegram studio — implementation plan

> **For Claude:** implements `docs/plans/2026-11-22-telegram-studio-design.md` on branch `experiment/telegram-studio`.

**Goal:** a builder-run Cloudflare Worker that lets a paired client change their Astro site from Telegram
(request → branch → preview → Publish/Undo), plus a CLI and a Claude Code skill to set it up.

**Architecture:** a standalone package `studio/` (own package.json and lockfile, like `desktop/`; not a root workspace,
so CI and the root lockfile are untouched).
- One Worker, `starquix-studio`, with two Durable Objects:
  - `Directory`: pairing codes, Telegram user → site, the builder's chat, update dedupe.
  - `Site`, one per site: the change state machine, run from alarms.
- Git runs on isomorphic-git with an in-memory filesystem, against Artifacts.
- The model is Workers AI with tool calling.
- Previews are built by Workers Builds and found by polling `/sq-build.txt`.

**Tech:** TypeScript Worker (wrangler bundles it), isomorphic-git, vitest (node), Node CLI (`.mjs`).

## Deviations from the design (API facts checked 2026-11-22)

| Design | Now | Why |
|---|---|---|
| A build failure's log goes back to the model, which fixes it | A failed or missing build → escalate to the builder after a timeout (10 min) | Workers Builds has no documented logs endpoint, and events carry no log. |
| Build status from Builds | Poll `https://<host>/sq-build.txt` until it equals the pushed commit | Every build writes `$WORKERS_CI_COMMIT_SHA` there (`build.command` in the site's `wrangler.jsonc`). No API token, no Queue subscription. |
| Rebase when `main` moved | Redo the request on the new `main` | isomorphic-git has no rebase. Redo is already a code path, and the client approves the new preview anyway. |
| Undo after later changes | Undo only while `main` is still the published commit | A revert on top of other changes needs a 3-way merge. Otherwise the client is told to ask the builder. |
| GLM-5.2 / Kimi K2.7 | `@cf/zai-org/glm-5.3` (var `MODEL`) | Both were deprecated 2026-11-20; GLM-5.3 supports tool calling. |

## Unverified (each one is a single function, flagged in code)

- The preview hostname is `<branch>-<worker>.<subdomain>.workers.dev` (`previewUrl()` in `src/site.ts`). Docs:
  `<preview-name>-<worker-name>…`, but how the preview name comes from the branch is undocumented.
- Whether `wrangler preview` runs `build.command` the way `wrangler deploy` does.
- A shallow clone plus a push of a new branch and a fast-forward of `main` against Artifacts. Tested against
  `git http-backend` locally; Artifacts itself is unverified.
- Whether the Artifacts namespace `starquix` exists implicitly (there is no `namespaces create` command), and the
  JSON field names from `wrangler artifacts … --json`.
- The wrangler config key for the browser binding (`browser`).

## Tasks

1. **Scaffold** `studio/`: package.json (bin `starquix-studio`), tsconfig (workers-types), vitest config,
   `wrangler.jsonc` (AI, BROWSER, ARTIFACTS `starquix`, DOs `Site`/`Directory`, sqlite migration, `nodejs_compat`,
   `limits.cpu_ms`).
2. **`src/memory-fs.ts` + `src/repo.ts`:**
   - Clone a ref (depth 1, or 2 for undo); list, read, write, delete and search files with a path guard.
   - Commit; push a branch; fast-forward `main` (only from the expected base); read the remote `main`; make a revert
     commit.
   - Test: `src/repo.test.ts` against a local `git http-backend` server (`src/test/git-server.ts`).
3. **`src/agent.ts`:**
   - The tool loop over `env.AI.run`; both response shapes (OpenAI `choices[].message.tool_calls` and the legacy
     `tool_calls`).
   - Step cap, budget callback, photos written to `public/uploads/`.
   - Test: `src/agent.test.ts` with a scripted fake AI.
4. **`src/telegram.ts`:** thin Bot API client (send, photo, buttons, answer callback, file download).
5. **`src/directory.ts`:** codes (hashed, single use, 7 days), routing, `update_id` dedupe, builder chat.
   Test: `src/directory.test.ts`.
6. **`src/site.ts`:** the state machine:
   - States: idle, working, building, preview, publishing, undoing; plus a queue.
   - Behaviour: alarm polling, stale-button guard, budget, escalation.
   - Test: `src/site.test.ts` with fake storage and fake deps.
7. **`src/worker.ts`:** `/tg` (secret header), `/admin/*` (bearer `ADMIN_SECRET`). Test: `src/worker.test.ts`.
8. **`cli/studio.mjs` + `cli/lib.mjs`:** `init`, `add`, `link`, `update`. Test: `cli/lib.test.mjs` (pure helpers).
9. **`skill/SKILL.md`, `skill/AGENTS.template.md`, `studio/README.md`.**
10. **Gate:** `npm test` and `npx tsc --noEmit` in `studio/`; the app suite is unaffected (no shared files). Commit
    to the branch.

**Live verification (needs the builder's accounts; not done by Claude):** a Workers Paid account
(`wrangler login`), a BotFather token, and the Builds dashboard connection. Run spikes S1–S4 from the design doc.
