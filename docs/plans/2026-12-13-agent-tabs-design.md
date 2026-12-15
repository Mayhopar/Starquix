# Agent tabs in the AI tab: design

Owner ask (2026-12-13): "combine terminal and AI chat in one, like Paradev does", with many tabs, and a setup under
which no user's Claude account gets banned. Plan: `2026-12-13-agent-tabs-plan.md`.

## What ships

The Footer's AI tab holds a strip of session tabs. The "+" menu opens five kinds:

| Tab | Engine |
|---|---|
| Claude | `@agentclientprotocol/claude-agent-acp` over ACP, run on the user's installed `claude` (`CLAUDE_CODE_EXECUTABLE`) |
| Codex | `@agentclientprotocol/codex-acp` over ACP, run on the user's installed `codex` (`CODEX_PATH`) |
| OpenCode | `opencode acp` (built into OpenCode, no adapter) |
| Terminal | a shell in the project folder (today's Terminal tab, one per tab now) |
| Starquix AI | the built-in API-key agent, unchanged |

Each agent tab has a Chat/Terminal toggle on the same session: `claude --resume <id>`, `codex resume <id>`,
`opencode -s <id>` (all three checked against the installed CLIs on 2026-12-13). The Footer's separate Terminal
segment goes away: terminals live in the AI tab.

## Ban-safety rules (why each holds)

| Rule | Source |
|---|---|
| Starquix runs the vendor's own unmodified program, signed in by the user. | Anthropic legal page: the rules do not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". |
| Starquix shows no Claude sign-in UI. A not-signed-in tab says "open a Terminal tab, run `claude`, type /login". | Same page: developers may not "offer Claude.ai login into their own applications". The adapter's terminal-login methods stay off (Starquix never sends `clientCapabilities.auth.terminal`). |
| Starquix never reads, stores or forwards tokens (`~/.claude`, keychain, `~/.codex/auth.json`). | Same page: developers may not "collect, store, or intermediate Claude.ai credentials or session tokens". Enforced by `desktop/test/ban-safety.test.mjs`. |
| No Starquix server between the user and a vendor. | Same page: no routing requests "on behalf of their users". |
| The `claude` and `codex` binaries bundled in the adapters' npm packages are stripped from the app. | Starquix runs only what the user installed. |

Evidence that this setup is allowed today:

- Anthropic help center, 2026-10-30: "Claude Agent SDK, `claude -p`, and third-party app usage still draw from your
  subscription limits." (support.claude.com/en/articles/15036540)
- Paradev and Feega ship the same adapter (`claude-agent-acp`, seen running on the owner's Mac). Zed ships it too.
- OpenAI documents the Codex App Server (which `codex-acp` starts) for "a deep integration inside your own product",
  ChatGPT sign-in included (developers.openai.com/codex/app-server).

Residual risk: the Agent SDK overview still says third parties may not offer "claude.ai login or rate limits" for
their products "unless previously approved", and Anthropic may enforce "without prior notice". Expected worst case
(inferred): ACP usage gets blocked or billed separately. The Terminal toggle keeps working either way.

OpenCode signed in with a Claude Pro/Max login is the "third-party harness" case Anthropic bills as extra usage since
2026-04-04. Starquix never sets that login up.

## Decisions

| # | Decision | Rejected |
|---|---|---|
| D1 | ACP chat + Terminal toggle | Chat drawn from transcript files: no streaming, approvals typed in the terminal |
| D2 | Built-in agent stays as one tab kind | Replace it: users without an agent CLI lose AI |
| D3 | All tabs share the open project folder | Worktree per tab: the canvas cannot show a tab's edits |
| D4 | Tabs restore on reopen; agent chats reload through ACP `session/load` | Start empty each time |
| D5 | Canvas selection goes to agents as text, same format as the built-in agent | Plain prompt only |
| D6 | Starquix's own ~60-line JSON-RPC client | `@agentclientprotocol/sdk`: its client API changed between 1.x and 2.x (`ClientSideConnection` removed); the wire protocol (version 1) did not |
| D7 | Claude, Codex, OpenCode | Claude only |

## Known limits

- Built-in AI chats were never persisted (`AIContext.tsx:145`, plain `useState`). A restored Starquix AI tab comes
  back empty.
- Two tabs editing one file: last write wins; `watch.mjs` refreshes the canvas.
- A project closed during a run loses the unfinished turn.
