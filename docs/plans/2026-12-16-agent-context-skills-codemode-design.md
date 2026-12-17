# Agent context, skills, eyes and code mode: design

Owner ask (2026-12-16): "when I ask it to generate a landing page for it, it completely randomizes the result." The
agent inside the Starquix desktop app must know where it is (Starquix, an Astro website editor; this project, page,
selection), what tools it has (one by one or in code), and how to do the work well (skills), and then carry out the
request.

## Why

Today no agent in the app knows what the site is about:

- Starquix AI's prompt says "an AI assistant built into Starquix, a visual website editor". It never says Astro,
  Tailwind, the project folder, or what the business is (`app/src/ai/prompts/userPrompts.ts`).
- Claude, Codex and OpenCode tabs (ACP) learn about Starquix only from the MCP connect text ("a visual editor for
  Astro + Tailwind sites", `mcp/src/server.ts`) and `get_project` (`app/src/mcp/extraTools.ts`).
- No project has an `AGENTS.md`, and the desktop app reads none. (Only the cloud editor, `studio/src/agent.ts`, does.)
- No agent can see the page. `verify_layout` returns numbers (overlap, overflow, zero size, contrast, sideways scroll).
  The grid overlay and the Option-key spacing lines are screen-only.

So "make a landing page" gets a guess.

## Goals

1. Every agent in the desktop app (Starquix AI and the Claude, Codex, OpenCode tabs) starts knowing: it is inside
   Starquix, an editor for Astro + Tailwind sites; the project, page, selection and width; what the site is about; its
   tools by group; which skills exist and when to use each.
2. What the site is about is learned from the user with as little friction as possible and kept in the project.
3. Skills ship with Starquix, the same for every project. Each skill is **guidance plus checks**: rules the agent
   follows and a command that proves the result.
4. Agents have eyes: they take screenshots of the canvas and judge them, the way a person does. They also get exact
   numbers (gaps, grid placement) to check with.
5. Code mode: an agent writes a script that calls Starquix's tools, so multi-step work (build a section, check three
   widths, fix, re-check) runs in one step with only the useful output coming back.

## Non-goals

- The browser demo (demo.starquix.app) and the cloud editor (`studio/`) are not changed.
- No change to how ACP tabs run the user's CLIs or to the ban-safety rules (`2026-12-13-agent-tabs-design.md`).
- No user-written skills in this version (Starquix ships them; see Left to the builder).
- No outside agent harness (pi's SDK was considered and not picked; see Approaches).

## Anti-goals (a failure even if it works)

- The agent stops to ask business questions on a precise prompt ("make this heading red").
- Starquix files spread through the user's site folder, or overwrite what the user wrote.
- The agent says a section looks good without having looked at it.
- Skills that only say "be accessible" with nothing that checks it.

## Constraints

- Claims match the product: the orientation text and skills describe only what the release can do.
- Never touch the user's own agent config (`~/.claude`, `~/.codex`, their skills folders).
- Files the agent writes must stay editable on the canvas (the existing designGuide rules).
- Plain English in every text the user or the agent reads.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Build it ourselves: a script sandbox, skill loader, `AGENTS.md` reading and image input in today's Starquix AI (`useAIAgent.ts`); the `starquix` command for CLI agents. | Full control, nothing outside to follow; we build code mode and skills from scratch. |
| B | Run Starquix AI on pi's SDK (MIT), which already has code mode, skills, `AGENTS.md` and images; register Starquix tools with it. | Least to build; depends on a fast-moving outside project; tool calls cross from the background process to the editor. |
| C | Code mode only for CLI agents; Starquix AI unchanged. | Dropped: goes against keeping the built-in agent for users without a CLI (agent tabs D2). |

Owner picked A (2026-12-16).

## What gets built

### 1. Context: `AGENTS.md` and `CLAUDE.md` in the project

The only Starquix files in the user's folder. Two parts in `AGENTS.md`:

- **The Starquix part**, between marker comments (`<!-- starquix:begin -->` … `<!-- starquix:end -->`). Written and
  refreshed by the app; same in every project. Holds:
  - Orientation: "You are working in a Starquix project. Starquix is a desktop editor for Astro + Tailwind websites.
    The user sees the live site on a canvas; every file change shows there."
  - The rules: editable formats (from the designGuide), the precise/ambiguous rule (part 2), look after visual changes
    (part 3).
  - The tools by group, and how to call them from the shell and in scripts (part 5). Built from the tool registry
    (`commandRegistry.ts`), so it cannot drift.
  - The skills list: one line each, name, when to use it, where to read it (part 4).
- **About this site**, below the Starquix part: what the business is, who it is for, what visitors should do, tone, facts
  the agent must not invent. Written by the agent with the user (part 2); the user may edit it freely.

`CLAUDE.md` holds one line, `@AGENTS.md`, because Claude Code reads `CLAUDE.md` and not `AGENTS.md`. Codex and OpenCode
read `AGENTS.md` by themselves.

Rules:
- Written on New Project, on Import, and on opening a project that has none.
- The app rewrites only between its markers. Text outside them is the user's and is never changed. An existing
  `AGENTS.md` or `CLAUDE.md` gets the Starquix part added (or the `@AGENTS.md` line), never replaced.
- When the app updates, it refreshes the Starquix part on the next open.

Starquix AI gets the same content: its prompt is built from the project's `AGENTS.md` plus today's per-request state
(page, selection, width, pages, variables, page structure from `autoContext.ts`). Its base prompt starts with the same
orientation. ACP tabs keep sending the canvas selection as text (agent tabs D5), now with the page and width.

### 2. Asking only when it matters

The agent sorts each prompt:

- **Precise**: everything needed is in the prompt, on the page, or in `AGENTS.md`. It does the work.
- **Ambiguous**: a choice that would change the result is open and nothing answers it. It asks one question, the one
  that changes the result most, with a way to skip.
  - About the business (who it is for, what visitors should do, tone): the answers are written into About this site,
    and the agent shows the lines it saved. Asked once per project.
  - About this task only ("make it nicer"): asked, not saved.
- The first question is shaped by the prompt ("a landing page for my yoga studio" → "What should a visitor do: book a
  class, see the schedule, buy a membership?"), then one or two sharper follow-ups built on the answer.
- **Skip**: the agent does the task with its best reading and writes "skipped" in About this site, so it does not ask
  business questions again. The user can fill it in later or ask the agent to.
- **Imported sites**: the agent drafts About this site from the site's pages and asks the user to confirm or fix it.

The agent judges this itself; the rule lives in the Starquix part of `AGENTS.md` and in Starquix AI's prompt. No
separate model.

In Starquix AI the question is a chat message with a Skip button. In ACP tabs it is the CLI's own question.

### 3. Eyes: screenshot and measure

New tools, reachable as editor tools, from the `starquix` command and in scripts:

- `screenshot` — an image of the canvas at a width (375, 640, 768, 1024, 1280, 1536), the whole page or one element,
  optionally with the grid overlay (`--grid`, the project's grid settings, `gridPreferences.ts`) and spacing lines
  around an element (`--measure <key>`, the same lines as holding Option). Saved as a PNG; the path is returned. Starquix
  AI gets the image in its conversation. The app already captures pages this way (`desktop/src/wp-import/capture.mjs`).
- `measure gaps <a> <b>` — the distances between two elements, from `measureGaps` (`Canvas/measureGaps`).
- `measure grid <key>` — which grid column an element starts and ends on and how many pixels it is off, from the
  project's grid settings.

Looking is part of the work: after every visual change the agent takes a screenshot and judges it before it reports.
New sections and pages are checked at phone, tablet and desktop widths; a small precise edit at the width the canvas
is on. If Starquix AI's model cannot take images, it checks with numbers only and says it could not look.

### 4. Skills

Shipped with the app, the same for every project, refreshed on each update into one fixed folder
(`~/.starquix/skills/<name>/`). Each skill:

- `SKILL.md`: a name, a one-line "use when", then the guidance: rules, good and bad examples in Tailwind, the order to
  work in.
- A check: a `starquix check <name>` command that inspects the rendered page and lists what breaks the rules, each with
  the element key and the fix. The skill tells the agent to run it, fix, run it again, then take a screenshot.

First three:

| Skill | Guidance | Check |
|---|---|---|
| Grids | Container widths, column counts per width, gaps from the scale, when to use grid vs flex, aligning to the project grid. | `check grid`: elements off the project grid, uneven columns, containers wider than the page. |
| Spacing and sizing | The spacing scale, section padding per width, rhythm between headings, text and blocks, sizes from the type and size scale. | `check spacing`: values off the scale, uneven gaps between siblings, padding that differs between sections of one kind. |
| Accessibility | Headings in order, alt text, contrast, labels, focus order and visibility, link text, tap target size. | `check a11y`: missing alt, contrast below AA, skipped heading levels, inputs without labels, tap targets under 24px, links without text. |

`verify_layout` stays and is what all three run first.

The agents find skills through the list in `AGENTS.md` (Claude's own skill matching only looks in the project's and
the user's skill folders, which we do not touch). Starquix AI gets the same list in its prompt and a `read_skill` tool.

### 5. Code mode

**For Claude, Codex and OpenCode**: their code mode is the shell. The `starquix` command grows out of the existing
`starquix-mcp` binary, which already drives the open project from any shell (`starquix-mcp tools|call`, `mcp/src/cli.ts`):

- Friendly commands for the common tools: `starquix screenshot`, `starquix measure`, `starquix check`, `starquix
  selection`, `starquix skills`, `starquix skill <name>`.
- `starquix call <tool> '<json>'` for every editor tool (today's `call`).
- A small JavaScript library for scripts run with the bundled Node: `import { tools, screenshot } from 'starquix'`, the
  same tools as functions, so an agent can loop, run calls in parallel and filter output.
- On the PATH in the app's terminal and ACP tabs.
- MCP stays for agents that prefer it.

**For Starquix AI**: a `run_script` tool. The model writes JavaScript that runs in a sandbox (QuickJS) inside the editor
with:

- `tools.<name>(args)` for every editor tool, the same functions the chat calls today.
- `text(value)` and `image(png)` to send output back; only these reach the model.
- `api(query)` to look up a tool's arguments, so the prompt carries the tool groups, not every schema.
- No network, no file system, no timers outside the tools. A time limit per script.

The chat keeps its direct tool calls for small edits; scripts are for multi-step work.

## Build order

Each step is useful on its own:

1. Context: `AGENTS.md`/`CLAUDE.md` writing and refreshing, orientation in Starquix AI's prompt, the
   precise/ambiguous rule and About this site.
2. Eyes: `screenshot` and `measure`, auto-look after visual changes.
3. The `starquix` command: friendly commands, the script library, PATH.
4. Skills: grids, spacing and sizing, accessibility, with their checks.
5. Starquix AI code mode: `run_script` in a sandbox.

## Calls made after the builder check (not yet confirmed by the owner)

- **Screenshots come from the live canvas.** The editor window captures the canvas area (Electron `capturePage` on
  the canvas rect), so the grid overlay and spacing lines are in the picture. For another width the canvas moves there
  and back, as `verify_layout` already does. The project must be open in Starquix, the same as for every editor tool
  today (`NOT_CONNECTED` otherwise); with several project tabs the call goes to the project of the agent's folder
  (as `tabBridge` routes today).
- **Checks run on the live canvas DOM** through the bridge, like `verify_layout`. The scales come from the project:
  its design variables and text styles (`ts-*`), then its Tailwind theme. A project with no grid settings skips the
  grid-placement part of `check grid`.
- **Starquix AI writes About this site with a `save_site_about` tool** that replaces only the text under the
  `## About this site` heading, re-reading the file first so a user edit is not lost. "Skipped" is one line there
  (`Skipped: the user chose not to describe the site.`); the agent reads the section to know whether to ask.
- **`AGENTS.md` and `CLAUDE.md` are ordinary project files**, committed with the site like any other (owner,
  2026-12-16: "we need to put only agents.md inside"). No `.gitignore` entry. A running agent session keeps the text
  it started with; the refresh reaches the next session.
- **Skills are also printed by the command** (`starquix skill <name>`), so a CLI that will not read files outside the
  project still gets them. Step 3 starts by checking, in each of Claude, Codex and OpenCode as the app runs them,
  that `starquix` can run and reach the app, including Codex's sandbox. If one cannot, that CLI uses MCP for the
  tools; we never change the user's CLI settings to allow it. The user's own CLI may ask once to allow `starquix`.
- **Scripts for CLI agents run with `starquix run <file>`**, on the Node Starquix brings (`desktop/runtime`), with the
  tools as globals (`tools`, `screenshot`, `text`), not an `import`, so a project's own `node_modules` cannot get in
  the way.
- **Starquix AI needs to know which models take images.** There is no such flag today: add one per provider and model
  (with a user override for custom endpoints). Without images the agent checks with numbers and says it could not
  look.

## Left to the builder

- Exact wording of the orientation text and the skills (plain English, matching the release).
- Undo: whether one script is one ⌘Z step or one per tool call (today one per call).
- The image format and size sent to models, and how many screenshots a run may take.
- Exact thresholds in the checks beyond those named above.
- The QuickJS package and how the sandbox is hosted in the editor.
- Whether users can add their own skills later (not in this version).
