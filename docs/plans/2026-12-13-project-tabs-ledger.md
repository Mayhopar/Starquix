# Project tabs: design and ledger (owner 2026-12-13)

Owner's ask: tabs in the very top bar, one pill per open project with its name. Hovering a pill shows an X over a
gradient that covers the end of the name. A tab opens one way: pick or create a project on Home (owner 2026-12-13 dropped
the + button after seeing it). A project's agents keep working while the user is on Home or in another tab. A tab whose agent works shows its
name with the chat's working gradient (`.sq-text-shimmer`, theme.css).

Owner decisions (2026-12-13): one Electron view per tab, kept running (picked over hidden editors in one page and over
"terminal agents only"). Tabs build on the top bar from `feat/titlebar-home-publish` once it is committed.

## Why one view per tab

Today leaving a project unmounts `Editor`, which holds the Starquix AI chat (`AIProvider`) and the MCP session that
outside agents drive the editor through. `sessions.start` calls `terminals.keepOnly(id)` and `watchers.keepOnly(id)`, so
opening a second project kills the first project's shell and Claude Code in it. A hidden second editor in the same page
would share 11+ window-level key listeners, so Delete or Undo could reach a hidden project. A separate page per project
has its own globals, so nothing in the editor changes for it to run in the background.

## Shape

- Main window: a `BrowserWindow` whose own page is Home (`/`). Each tab is a `WebContentsView` on top of it, loading
  `/editor/<id>`, with `backgroundThrottling: false`. The active tab's view is visible; the rest are hidden. Home is
  shown by hiding every tab view.
- `desktop/src/tabs.mjs` (new): the tab list `{ tabs: [{ id, name, working }], active: id | null }`, open, close,
  activate, home, report. Main broadcasts it on `sq:tabs` to Home and every tab view.
- Every page draws the same strip in its `TitleBar` from that state: Home button, then the pills. Switching swaps the view
  under an identical strip.
- Route loaders (`app/src/routes/index.tsx`) run before a route changes: `/editor/<id>` from Home or another tab opens
  that project's tab, `/` from a tab brings Home forward. The asking page keeps its route, so Home never loads an
  editor and a tab's editor never remounts. Every existing `navigate` and `Link` goes through them unchanged.
- Main records which page started each project's session (`start`). A page's reload, navigation or crash releases
  only those sessions (30 s grace, as a reload today); events about a project go to that page only.
- A tab page learns its project from main's `--sq-tab=<id>` argument (preload), with no blocking IPC at startup.
- Main routes `terminal-output`, `disk-changed` and `state` to the view whose project id they carry. `mcp-code`,
  `update` and `tabs` go to every page.
- Terminals and watchers keep every open project's shell and watcher. `keepOnly` becomes `keep`.
- The relay (`mcp/src`) holds one editor per project id. The stdio server finds its project from its folder: the nearest
  folder holding `.sq/seed-complete.json` (every desktop project has it, named by its id). It sends that id with
  `/status`, `/tools` and `/call`, so an agent started in a project's folder (the app's terminal starts there) reaches
  that project only. No shim or env change: agents filter the env they give MCP servers (Codex keeps a short list).

## Ledger

### Opening

| Case | Behavior |
| --- | --- |
| Pick a project on Home, no tab for it | New tab at the end of the strip, active. Home view hides. |
| Pick a project on Home that already has a tab | That tab becomes active. No second view for one project. |
| Pick the sample or tour on Home | Same as any project: its id opens a tab. |
| Project id has no project on disk (stale) | The tab's `EditorPage` reports missing; main closes that tab and shows Home. |
| Tab view fails to load the editor URL | Main closes the tab, shows Home, and Home shows "Couldn't open <name>. Try again." |
| First launch / relaunch | Home, no tabs. Tabs are not restored (owner: left out). |

### Switching and Home

| Case | Behavior |
| --- | --- |
| Click an inactive pill | Its view shows and takes keyboard focus. Others keep running hidden. |
| Click the active pill | Nothing. |
| Home button in a tab | Capture the canvas cover (today's `handleBackToProjects`), then main shows Home. The tab stays open and running. |
| Home button on Home | Shown pressed; click does nothing. |
| Home becomes visible | Projects list reloads (names, covers changed while away). |
| Window resize | Every view's bounds follow the window's content size. |
| Preview mode (Esc / ⏸) in a tab | Per page, as today. Strip stays in the title bar. |

### Closing

| Case | Behavior |
| --- | --- |
| X on a pill | Main asks that page to flush held input (`sq:flush-for-quit`, at most 2 s), destroys the view, stops its session. The shell and Claude Code in it end with the session, as leaving a project does today. |
| X on a tab whose agent is working | Same as above, no confirm (owner: X stops its chat, terminal and dev server). |
| Close the active tab | The tab to its right becomes active, else the one to its left, else Home. |
| Close an inactive tab | Active tab unchanged. |
| Delete a project on Home that has a tab | Close its tab first (as X), wait for its session to stop, then delete. |
| Window red button / Cmd-Q | Flush every page (Home and each tab) in parallel, then quit, as today's single-window flush. |
| Cmd-W | Unchanged: closes the window with the flush above. Follow-up: Cmd-W closes the active tab. |

### Working indicator

| Case | Behavior |
| --- | --- |
| Starquix AI chat generating (`AIContext.isGenerating`) | Tab's name gets `.sq-text-shimmer`. |
| Outside agent tool call or file edit (`agentPresence`, fades after 4 s) | Same shimmer. |
| Both stop | Name back to plain text. |
| Reduced motion | theme.css already drops the animation and shows the name in the secondary text color. |
| Page reports often (every token) | A leaf component (`TabWorkingReport`) reads the chat state, so a token re-renders only it; it sends `working` only when the boolean changes. |
| Tab page crashed | Working is false until the reloaded page reports. |

### Pills

| Case | Behavior |
| --- | --- |
| Long name, emoji, RTL | One line, ellipsis at the end, full name in the `title` tooltip. |
| Empty name | "Untitled". |
| Project renamed in its tab | The page reports the new name; every strip updates. |
| Project renamed on Home while its tab is open | Home names that tab by id; every strip updates. Home cannot set a tab's working state. |
| Hover a pill | X shows at the right end over a gradient from transparent to the pill's background, covering the end of the name. |
| Pill look (owner 2026-12-13) | House radius (`rounded-inner`). The open tab is a step lighter than the bar (`--color-tab-active`: stone-700 dark, stone-50 light). Other pills have no fill; hover shows half of the open tab's fill over the bar. |
| Pill position (owner 2026-12-13) | The pills span the canvas: from the left panel's edge to the right panel's (`--sq-panel-left/right`, written on the editor frame). Resizing a panel moves them. Panels hidden: they keep clear of Home (8rem) and the right-hand buttons (9rem). Home has no panels: it uses the left panel's saved width, so a switch doesn't move the pills. |
| Many tabs | Pills shrink to a minimum width, then the strip scrolls sideways (scrollbar hidden). No tab cap. |
| macOS title bar | Pills and Home are `no-drag`; the empty strip still drags the window. |
| Keyboard | Pills and X are buttons: Tab reaches them, Enter activates or closes. X has `aria-label="Close <name>"`. |
| Web build (browser, web demo) | No strip. Home navigates in the same page as today. |
| Windows / Linux desktop | Strip in the editor's and Home's top bar under the native title bar. |

### Agents and the relay

| Case | Behavior |
| --- | --- |
| Two projects open, both editors dial the relay | Relay keeps both, keyed by project id. A second editor for the same id replaces the first (today's `CLOSE_REPLACED`, now per project). |
| Agent in project A's terminal calls a tool | Routed to A's editor (its folder is A's). |
| Agent started outside any project folder | Routed to the editor that paired most recently, today's single-tab behavior. |
| Agent in A's folder, started outside the app | Same as in the app's terminal: A's editor. |
| Project A's tab closed while its agent runs | Calls fail `NOT_CONNECTED`: "<name> isn't open in Starquix. Open it to continue." Never routed to another project. |
| `starquix_status` | Reports the agent's project (its folder), else the tab that paired last. `/status` lists every paired project. |
| An older relay daemon from a previous app version is running | The new CLI sees an older daemon version in `/status`, shuts it down and starts its own. Editors reconnect on their own (disconnect is not `CLOSE_REPLACED`). |
| An older CLI (sends no project) talks to the new daemon | Most recently paired editor, as above. |
| An older CLI meets a newer daemon | Left alone: only an older daemon version is replaced. |
| An older editor (no change in hello) dials the new daemon | Works; it already sends its project id. |

### Main process

| Case | Behavior |
| --- | --- |
| IPC from Home or any tab view | `validateSender` accepts any of the window's pages (main frame, editor origin). Anything else stays refused. |
| A tab page reloads (Cmd-R) | That project's leases are released with today's 30 s grace; the reloaded page adopts the instance and the shell. |
| A tab page crashes | Same release, then main reloads that view. Other tabs untouched. |
| Home page crashes | Main reloads Home. Tabs untouched. |
| Downloads, permissions | Session-wide handlers already cover every view (one default session). |
| Spare Astro instance | Unchanged: one spare, taken by the next opened tab. |

## Tensions

- No tab cap: each tab is one renderer plus one Astro dev server. Ten tabs may use several GB. Accepted for now; a cap or
  sleeping idle tabs is a follow-up if users hit it.
- Playwright's Electron `firstWindow()` sees Home only. e2e that opens a project must use the tab view's page.
- `feat/agent-tabs` (unmerged) adds Claude/Codex agents to the footer. Their working state joins the indicator when it lands.

## Left out (owner)

Tabs in the web build, restoring tabs after relaunch, drag to reorder.
