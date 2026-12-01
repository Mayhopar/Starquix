# Starquix studio (experiment)

Clients change their site from Telegram: they write a request, get a preview, and tap **Publish**. It runs in the
builder's own Cloudflare account; Starquix runs nothing.
Design: [`docs/plans/2026-11-22-telegram-studio-design.md`](../docs/plans/2026-11-22-telegram-studio-design.md) ·
plan: [`…-plan.md`](../docs/plans/2026-11-22-telegram-studio-plan.md).

## Setup (builder)

```bash
npx starquix-studio init          # once: Cloudflare login (Workers Paid), BotFather token, deploy, register yourself
npx starquix-studio add ./my-site # per client: repo + site Worker + pairing link (+ one dashboard step it prints)
npx starquix-studio link my-site  # a fresh pairing link
npx starquix-studio update        # redeploy the agent
```

The Claude Code skill (`skill/SKILL.md`) tells Claude how to structure sites for this and how to run these commands.

## How it works

| Piece | File |
|---|---|
| Webhook + admin API | `src/worker.ts` |
| Pairing, user → site, dedupe | `src/directory.ts` (Durable Object) |
| The change state machine: idle → working → building → preview → publishing → idle (+ undo) | `src/site.ts` (Durable Object, alarms) |
| Edit loop (Workers AI tool calling) | `src/agent.ts` |
| Git in memory against Artifacts | `src/repo.ts`, `src/memory-fs.ts` |
| Telegram Bot API | `src/telegram.ts` |
| CLI | `cli/studio.mjs`, `cli/lib.mjs` |

- **Previews:** the agent pushes branch `c-<id>`. Workers Builds builds it, and the agent polls
  `<preview-url>/sq-build.txt` until it shows the pushed commit.
- **Publish:** fast-forwards `main` to that commit, but only if `main` hasn't moved; otherwise the change is redone
  on the new `main`.
- **Undo:** reverts the published commit while it is still `main`.

## Dev

```bash
npm install
npm test           # vitest: repo tests run against a local `git http-backend`
npm run typecheck
```

## Not verified on real Cloudflare yet

- The preview hostname (`<branch>-<worker>.<sub>.workers.dev`).
- Whether `wrangler preview` runs `build.command`.
- isomorphic-git shallow clone and push against Artifacts.
- The `wrangler artifacts … --json` field names.
- Whether the `starquix` namespace is created implicitly.
- The `browser` binding key.
- Edit quality of `@cf/zai-org/glm-5.3`.

See the spikes S1–S4 in the design doc.
