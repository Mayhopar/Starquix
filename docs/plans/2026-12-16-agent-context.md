# Agent context (part 1 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every agent in the desktop app starts knowing it is in Starquix (an Astro + Tailwind editor), the project,
page and width, what the site is about, and its tools by group; and it asks only when a prompt is ambiguous, saving
what it learns about the business in the project's `AGENTS.md`.

**Architecture:** One renderer module (`app/src/ai/agentFiles/`) builds the Starquix part of `AGENTS.md` from the tool
registry and merges it into the project's `AGENTS.md` and `CLAUDE.md` when a desktop project opens. Starquix AI reads
the About this site part into its prompt each request and gets two tools: `save_site_about` and `ask_user` (which shows
a Skip button). The MCP connect text and the ACP prompt get the same orientation.

**Tech Stack:** TypeScript, React, Vitest, Zod, Vercel AI SDK (existing).

**Spec:** `docs/plans/2026-12-16-agent-context-skills-codemode-design.md` (part 1 "Context" and part 2 "Asking only
when it matters"). Parts 3–5 (eyes, `starquix` command, skills, code mode) get their own plans, in the spec's build
order.

## Global Constraints

- The only Starquix files in the user's folder are `AGENTS.md` and `CLAUDE.md`.
- The app rewrites only between `<!-- starquix:begin -->` and `<!-- starquix:end -->`. Text outside them is the user's
  and is never changed by the app (only `save_site_about`, on the agent's call, changes the About this site section).
- `CLAUDE.md` gets exactly one line from us: `@AGENTS.md`.
- Written only in the desktop app (`isDesktop()`) for files-truth projects (`isLocalProjectId`). The browser demo is
  unchanged.
- Never touch `~/.claude`, `~/.codex` or any user agent config.
- Claims match the product: the Starquix part mentions only tools the release has.
- Plain English in every text the user or the agent reads.

## Review Focus

1. **An existing `AGENTS.md` the user wrote** (no markers): their text stays word for word; the Starquix part is added
   above it. → Task 1 test `keeps a user AGENTS.md word for word`.
2. **`CLAUDE.md` is a symlink to, or a copy of, `AGENTS.md`**: reading it shows the Starquix markers; we must not append
   `@AGENTS.md` (that would write into `AGENTS.md` through the link). → Task 1 test `leaves a CLAUDE.md that already
   carries the Starquix part`.
3. **Opening the same project again, or two windows opening it**: no write when nothing changed, so the watcher does
   not loop and git shows no change. → Task 2 test `writes nothing when both files are current`.
4. **The agent saves About this site while the user has edited `AGENTS.md`**: the save re-reads the file and replaces
   only the section, keeping the user's other edits. → Task 4 test `keeps user edits outside the section`.
5. **A precise prompt in a project with no About this site**: the agent must not ask. The prompt must say so in words,
   not only "ask when ambiguous". → Task 3 test `asking rule names precise prompts as do-not-ask`.

---

### Task 1: The `AGENTS.md` and `CLAUDE.md` text

**Files:**
- Create: `app/src/ai/agentFiles/agentFiles.ts`
- Test: `app/src/ai/agentFiles/__tests__/agentFiles.test.ts`

**Interfaces:**
- Consumes: `commandRegistry`, `CommandCategory` (`app/src/ai/tools/commandRegistry.ts`); `EDITABLE_COMPONENTS_RULE`
  (`app/src/ai/prompts/userPrompts.ts`).
- Produces:
  - `STARQUIX_BEGIN = '<!-- starquix:begin -->'`, `STARQUIX_END = '<!-- starquix:end -->'`
  - `ABOUT_HEADING = '## About this site'`
  - `ABOUT_PLACEHOLDER = 'Not written yet. When a request needs facts about the business, ask the user, then save the answers here.'`
  - `ASKING_RULE: string` (the precise/ambiguous rule, text in Step 3)
  - `toolGroups(): string`
  - `starquixPart(): string` (begins with `STARQUIX_BEGIN`, ends with `STARQUIX_END`)
  - `mergeAgentsMd(existing: string | null, part: string): string`
  - `mergeClaudeMd(existing: string | null): string`
  - `siteAbout(agentsMd: string | null): string` (text outside the markers, trimmed; `''` if none)
  - `replaceAbout(agentsMd: string, about: string): string`

- [ ] **Step 1: Write the failing tests**

```ts
describe('mergeAgentsMd', () => {
  it('creates the Starquix part then an About this site placeholder', () => {
    const out = mergeAgentsMd(null, starquixPart());
    expect(out.startsWith(STARQUIX_BEGIN)).toBe(true);
    expect(out).toContain(`${STARQUIX_END}\n\n${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}\n`);
  });
  it('replaces only between the markers', () => {
    const old = `${STARQUIX_BEGIN}\nold\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery in Lyon.\n`;
    const out = mergeAgentsMd(old, `${STARQUIX_BEGIN}\nnew\n${STARQUIX_END}`);
    expect(out).toBe(`${STARQUIX_BEGIN}\nnew\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery in Lyon.\n`);
  });
  it('keeps a user AGENTS.md word for word', () => {
    const mine = '# My rules\n\nUse British spelling.\n';
    const out = mergeAgentsMd(mine, starquixPart());
    expect(out.endsWith(mine)).toBe(true);
    expect(out.startsWith(STARQUIX_BEGIN)).toBe(true);
    expect(out).not.toContain(ABOUT_PLACEHOLDER); // the user's file has no About heading: we add none
  });
  it('is stable: merging twice gives the same text', () => {
    const once = mergeAgentsMd(null, starquixPart());
    expect(mergeAgentsMd(once, starquixPart())).toBe(once);
  });
});

describe('mergeClaudeMd', () => {
  it('creates a one-line file', () => expect(mergeClaudeMd(null)).toBe('@AGENTS.md\n'));
  it('appends the line to a user file', () => expect(mergeClaudeMd('# Mine\n')).toBe('# Mine\n\n@AGENTS.md\n'));
  it('leaves a file that already imports AGENTS.md', () => expect(mergeClaudeMd('x\n@AGENTS.md\n')).toBe('x\n@AGENTS.md\n'));
  it('leaves a CLAUDE.md that already carries the Starquix part', () => {
    const same = mergeAgentsMd(null, starquixPart());
    expect(mergeClaudeMd(same)).toBe(same);
  });
});

describe('siteAbout / replaceAbout', () => {
  const file = `${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n\n## Notes\n\nMine.\n`;
  it('reads everything outside the markers', () => expect(siteAbout(file)).toBe(`${ABOUT_HEADING}\n\nA bakery.\n\n## Notes\n\nMine.`));
  it('is empty without a file or with only the Starquix part', () => {
    expect(siteAbout(null)).toBe('');
    expect(siteAbout(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n`)).toBe('');
  });
  it('replaces only the About section, up to the next ## heading', () => {
    expect(replaceAbout(file, 'A bakery in Lyon for office workers.'))
      .toBe(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery in Lyon for office workers.\n\n## Notes\n\nMine.\n`);
  });
  it('adds the section after the Starquix part when missing', () => {
    expect(replaceAbout(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n# Mine\n`, 'A bakery.'))
      .toBe(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n\n# Mine\n`);
  });
});

describe('starquixPart', () => {
  it('orients the agent and lists every tool once, by group', () => {
    const p = starquixPart();
    expect(p).toContain('Starquix is a desktop editor for Astro + Tailwind websites');
    expect(p).toContain(ASKING_RULE);
    expect(p).toContain(toolGroups());
    const groups = toolGroups();
    for (const name of Object.keys(commandRegistry)) expect(groups.split(`\`${name}\``).length - 1).toBe(1);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx vitest run src/ai/agentFiles`
Expected: FAIL, cannot resolve `../agentFiles`.

- [ ] **Step 3: Implement `app/src/ai/agentFiles/agentFiles.ts`**

`toolGroups()` lists each `CommandCategory` as `- <label>: \`a\`, \`b\`…` in registry order, with labels: element
"Edit elements", structure "Page structure", page "Pages and files", layout "Layouts", instance "Components", project
"Project", link "Links", image "Images", seo "SEO", history "Undo and redo", read "Read", variable "Design variables",
blog "Content and posts". Entries without a category are not in the registry today; if one appears, list it under
"Other".

`starquixPart()` is, between the markers, this copy followed by `toolGroups()` and `EDITABLE_COMPONENTS_RULE`:

```md
# Working in this Starquix project

Starquix is a desktop editor for Astro + Tailwind websites. The user sees this site live on a canvas next to you; every
change to these files shows there and is saved. Starquix wrote this part and keeps it up to date; write your own notes
outside it.

- Before your first change, call the `starquix` MCP tool `get_project`: the open page, the selected element, the width
  and the design rules.
- Prefer Starquix's tools to your own file edits: they keep the canvas in sync and ⌘Z undoes them.
- Read "About this site" below before writing any text for the site. Never invent facts (prices, addresses, dates,
  names, links).

<ASKING_RULE>

## Starquix tools, by group
```

`ASKING_RULE`:

```md
## When to ask
- A precise request has everything it needs in the request, on the page or in this file ("make this heading red",
  "link the footer to /contact"). Do it. Do not ask, even when About this site is empty.
- An ambiguous request leaves open a choice that would change the result, and nothing answers it ("make a landing
  page" with no word on who it is for). Ask ONE question, the one that changes the result most, shaped by the request,
  and say the user can skip it. After an answer, ask at most two sharper follow-ups.
- Answers about the business (who it is for, what visitors should do, tone, facts) go into About this site. Show the
  user the lines you saved. Answers about one task only are not saved.
- If the user skips, do the work with your best reading and write in About this site:
  "Skipped: the user chose not to describe the site." Then do not ask business questions again.
- If About this site is empty and the site already has pages with real text, draft About this site from them and ask
  the user to confirm or fix it.
```

`mergeAgentsMd`: null → part + `\n\n` + heading + placeholder; markers present → replace from `STARQUIX_BEGIN` to
`STARQUIX_END` inclusive; else part + `\n\n` + existing.

- [ ] **Step 4: Run to verify they pass**

Run: `cd app && npx vitest run src/ai/agentFiles`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/ai/agentFiles && git commit -m "agentFiles: AGENTS.md and CLAUDE.md text for Starquix projects" -- app/src/ai/agentFiles
```

---

### Task 2: Write the files when a desktop project opens

**Files:**
- Create: `app/src/ai/agentFiles/ensureAgentFiles.ts`
- Create: `app/src/ai/agentFiles/useAgentFiles.ts`
- Modify: `app/src/ai/AIContext.tsx` (call `useAgentFiles(projectId)` next to `const desktop = …`, line ~237)
- Test: `app/src/ai/agentFiles/__tests__/ensureAgentFiles.test.ts`

**Interfaces:**
- Consumes: Task 1 `starquixPart`, `mergeAgentsMd`, `mergeClaudeMd`; `readLocalFile`, `rewriteLocalFile`
  (`app/src/utils/localElementSource.ts`); `isDesktop` (`app/src/services/desktopDriver.ts`); `isLocalProjectId`
  (`app/src/utils/localMode.ts`).
- Produces:
  - `type AgentFilesIo = { read(file: string): Promise<string | null>; write(file: string, text: string): Promise<void> }`
  - `ensureAgentFiles(io: AgentFilesIo): Promise<string[]>` (the files it wrote, in order `AGENTS.md`, `CLAUDE.md`)
  - `useAgentFiles(projectId: string | null): void`

- [ ] **Step 1: Write the failing tests** (an in-memory `io` over a `Map`)

```ts
it('creates both files in a new project', async () => {
  const io = mem({});
  expect(await ensureAgentFiles(io)).toEqual(['AGENTS.md', 'CLAUDE.md']);
  expect(io.files.get('CLAUDE.md')).toBe('@AGENTS.md\n');
  expect(io.files.get('AGENTS.md')).toBe(mergeAgentsMd(null, starquixPart()));
});
it('writes nothing when both files are current', async () => {
  const io = mem({ 'AGENTS.md': mergeAgentsMd(null, starquixPart()), 'CLAUDE.md': '@AGENTS.md\n' });
  expect(await ensureAgentFiles(io)).toEqual([]);
  expect(io.writes).toBe(0);
});
it('refreshes an old Starquix part and keeps About this site', async () => {
  const io = mem({ 'AGENTS.md': `${STARQUIX_BEGIN}\nold\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n`, 'CLAUDE.md': '@AGENTS.md\n' });
  expect(await ensureAgentFiles(io)).toEqual(['AGENTS.md']);
  expect(io.files.get('AGENTS.md')).toContain('A bakery.');
});
it('reads CLAUDE.md after writing AGENTS.md (a symlinked CLAUDE.md sees the markers)', async () => {
  const io = linked(); // test helper: an io whose 'CLAUDE.md' reads and writes the 'AGENTS.md' entry, like a symlink
  await ensureAgentFiles(io);
  expect(io.files.get('AGENTS.md')).not.toContain('@AGENTS.md');
});
it('a failed write does not throw', async () => {
  const io = { read: async () => null, write: async () => { throw new Error('disk'); } };
  await expect(ensureAgentFiles(io)).resolves.toEqual([]);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx vitest run src/ai/agentFiles/__tests__/ensureAgentFiles.test.ts`
Expected: FAIL, cannot resolve `../ensureAgentFiles`.

- [ ] **Step 3: Implement**

`ensureAgentFiles`: read `AGENTS.md`, merge, write if changed; then read `CLAUDE.md`, merge, write if changed. A
failure is logged with `console.warn('[agent files]', e)` and that file is left out of the result. `useAgentFiles`
runs `ensureAgentFiles` once per `projectId` in an effect, only when `isDesktop() && isLocalProjectId(projectId)`, with
`io.read = f => readLocalFile(f).catch(() => null)` and `io.write = (f, t) => rewriteLocalFile(f, () => t).then(() => {})`.

- [ ] **Step 4: Run to verify they pass**

Run: `cd app && npx vitest run src/ai/agentFiles`
Expected: PASS.

- [ ] **Step 5: Check the file route admits root files**

Run the desktop app (`npm run dev` in `app`, or the packaged build), open a project, then `ls ~/Starquix/<project>/`.
Expected: `AGENTS.md` and `CLAUDE.md` exist with the text above; reopening changes neither (`git -C … status` clean
after a commit). If the local file route refuses root files, widen its allow-list for exactly these two names and add
that case to its existing test.

- [ ] **Step 6: Commit**

```bash
git add -- app/src/ai/agentFiles app/src/ai/AIContext.tsx && git commit -m "Write AGENTS.md and CLAUDE.md when a desktop project opens" -- app/src/ai/agentFiles app/src/ai/AIContext.tsx
```

---

### Task 3: Starquix AI's prompt: orientation, asking rule, About this site

**Files:**
- Create: `app/src/ai/prompts/composeSystemPrompt.ts`
- Modify: `app/src/ai/prompts/userPrompts.ts` (first line of `DEFAULT_SYSTEM_PROMPT`)
- Modify: `app/src/ai/hooks/useAIAgent.ts` (lines ~221–235: use `composeSystemPrompt`; read `AGENTS.md`)
- Modify: `app/src/mcp/extraTools.ts` (`get_project` designGuide adds `ASKING_RULE`; result adds `about`)
- Test: `app/src/ai/prompts/__tests__/composeSystemPrompt.test.ts`

**Interfaces:**
- Consumes: Task 1 `ASKING_RULE`, `siteAbout`, `ABOUT_HEADING`.
- Produces:
  - `aboutSection(agentsMd: string | null): string`
  - `composeSystemPrompt(p: { base: string; rules: string[]; style: string | null; about: string; changing: string[] }): { prompt: string; stableChars: number }`

- [ ] **Step 1: Write the failing tests**

```ts
it('asking rule names precise prompts as do-not-ask', () => {
  expect(ASKING_RULE).toMatch(/precise request[^]*Do not ask, even when About this site is empty/);
});
it('aboutSection returns the user part, or says it is not written', () => {
  expect(aboutSection(`${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nA bakery.\n`)).toBe(`${ABOUT_HEADING}\n\nA bakery.`);
  expect(aboutSection(null)).toBe(`${ABOUT_HEADING}\n\n${ABOUT_PLACEHOLDER}`);
});
it('keeps the stable part first and About this site after it', () => {
  const { prompt, stableChars } = composeSystemPrompt({ base: 'B', rules: ['R1', ASKING_RULE], style: null, about: 'A', changing: ['C'] });
  expect(prompt.slice(0, stableChars)).toBe(`B\n\nR1\n\n${ASKING_RULE}`);
  expect(prompt.slice(stableChars)).toBe('\n\nA\n\nC');
});
it('the default prompt says Starquix edits Astro + Tailwind sites', () => {
  expect(DEFAULT_SYSTEM_PROMPT.split('\n')[0]).toBe('You are the AI agent inside Starquix, a desktop editor for Astro + Tailwind websites. The user sees the site live on a canvas next to this chat.');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx vitest run src/ai/prompts`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `useAIAgent`, `rules` = `[EDITABLE_COMPONENTS_RULE, CONFIRM_RULE, ASKING_RULE]`, `style` = the active style section,
`about` = `aboutSection(await readLocalFile('AGENTS.md').catch(() => null))` (desktop files-truth projects only; `''`
elsewhere, and `composeSystemPrompt` drops empty parts), `changing` = today's auto context, variables, blog, page
structure blocks in today's order. `ASKING_RULE` sits outside the user-editable base prompt, like `CONFIRM_RULE`.
`get_project` adds `ASKING_RULE` to `designGuide` and returns `about` (same `aboutSection` text).

- [ ] **Step 4: Run to verify they pass, plus the existing prompt tests**

Run: `cd app && npx vitest run src/ai`
Expected: PASS (including `promptCache.test.ts` and `AISettings.guidance.test.tsx`).

- [ ] **Step 5: Commit**

```bash
git add -- app/src/ai/prompts app/src/ai/hooks/useAIAgent.ts app/src/mcp/extraTools.ts && git commit -m "Starquix AI knows it is in Starquix and reads About this site" -- app/src/ai/prompts app/src/ai/hooks/useAIAgent.ts app/src/mcp/extraTools.ts
```

---

### Task 4: `save_site_about` tool

**Files:**
- Modify: `app/src/ai/tools/commandRegistry.ts` (`projectCommands`)
- Modify: `app/src/ai/tools/commandTools.ts` (execution next to `edit_file`/`write_file`, line ~1152)
- Test: `app/src/ai/tools/__tests__/saveSiteAbout.test.ts` (mocks as in `localSourceTools.test.ts`)

**Interfaces:**
- Consumes: Task 1 `replaceAbout`, `mergeAgentsMd`, `starquixPart`; `rewriteLocalFile`.
- Produces: registry entry `save_site_about`, schema `{ about: z.string().min(1).max(4000) }`, category `'project'`.
  Description: `'Save what the user told you about their site and business (who it is for, what visitors should do,
  tone, facts) into the About this site section of AGENTS.md, which every agent in this project reads. Pass the whole
  new section text in plain words. Then show the user the lines you saved.'`

- [ ] **Step 1: Write the failing tests**

```ts
it('writes the section through rewriteLocalFile on AGENTS.md', async () => { /* result.success true; rewriteLocalFile called with 'AGENTS.md' */ });
it('keeps user edits outside the section', async () => {
  // compute() given `${STARQUIX_BEGIN}\nx\n${STARQUIX_END}\n\n${ABOUT_HEADING}\n\nold\n\n## Notes\n\nMine.\n`
  // returns the same file with 'A bakery.' in place of 'old' and '## Notes\n\nMine.' kept
});
it('creates AGENTS.md with the Starquix part when it is missing', async () => {
  // compute(null) starts with STARQUIX_BEGIN and contains `${ABOUT_HEADING}\n\nA bakery.`
});
it('refuses outside a files-truth project', async () => { /* success false, message contains 'files-truth' */ });
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx vitest run src/ai/tools/__tests__/saveSiteAbout.test.ts`
Expected: FAIL, unknown tool.

- [ ] **Step 3: Implement**

`compute(before) = replaceAbout(mergeAgentsMd(before, starquixPart()), about)`, so it re-reads the current file inside
the write. Result message: `Saved About this site in AGENTS.md.`

- [ ] **Step 4: Run to verify they pass, plus the registry tests**

Run: `cd app && npx vitest run src/ai/tools src/ai/agentFiles`
Expected: PASS (Task 1's "every tool once" test now also covers `save_site_about`).

- [ ] **Step 5: Commit**

```bash
git add -- app/src/ai/tools && git commit -m "save_site_about: the agent saves what it learns about the site" -- app/src/ai/tools
```

---

### Task 5: `ask_user` tool and the Skip button

**Files:**
- Modify: `app/src/ai/tools/commandRegistry.ts`, `app/src/ai/tools/commandTools.ts`
- Modify: `app/src/ai/types.ts` (`AIMessage.asks?: 'site' | 'task'`)
- Modify: `app/src/ai/hooks/useAIAgent.ts` (`onToolCall`: when `toolName === 'ask_user'`, set `asks` on the assistant message)
- Modify: `app/src/components/Footer/AIChat.tsx` (`Reply` shows Skip; new prop `onSkip`)
- Modify: `app/src/components/Footer/Footer.tsx` (`onSkip` next to `handleContinue`, line ~547)
- Test: `app/src/ai/tools/__tests__/askUser.test.ts`, `app/src/components/Footer/__tests__/AIChat.skip.test.tsx`

**Interfaces:**
- Produces:
  - registry entry `ask_user`, schema `{ question: z.string().min(1).max(500), about: z.enum(['site', 'task']) }`,
    category `'project'`, `noSnapshot: true`. Description: `'Ask the user ONE question when the request is ambiguous
    (see When to ask). Put the same question in your reply text, then end your turn: do not call other tools after
    it. about = "site" for facts about the business, "task" for this request only.'`
  - Execution result: `{ success: true, message: 'Asked. End your reply with the question and wait for the answer.' }`
  - `SKIP_PROMPT = 'Skip. Do it with your best reading.'` (exported from `AIChat.tsx`)

- [ ] **Step 1: Write the failing tests**

```ts
// askUser.test.ts
it('returns at once and changes nothing', async () => { /* success true; no dispatch, no file write */ });
// AIChat.skip.test.tsx
it('shows Skip on the last reply that asked, and sends the skip prompt', () => {
  // render AIChat with messages [user, assistant{asks:'site', status:'complete'}]; click "Skip"; expect onSkip called once
});
it('hides Skip while generating and on earlier replies', () => { /* isGenerating true → no Skip; asks on a non-last reply → no Skip */ });
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd app && npx vitest run src/ai/tools/__tests__/askUser.test.ts src/components/Footer/__tests__/AIChat.skip.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

`Reply` renders `<Button variant="ghost" size="sm" label="Skip" …/>` under the last assistant message when
`m.asks && !isGenerating`, the same way it renders Continue. Footer's `onSkip` calls `submitAgentPrompt(SKIP_PROMPT)`
for Starquix AI tabs and is `undefined` for agent tabs (their CLI asks in its own way).

- [ ] **Step 4: Run to verify they pass**

Run: `cd app && npx vitest run src/ai src/components/Footer`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- app/src/ai app/src/components/Footer && git commit -m "ask_user: one question with a Skip button" -- app/src/ai app/src/components/Footer
```

---

### Task 6: MCP connect text and the ACP "where you are" line

**Files:**
- Modify: `mcp/src/server.ts` (`SERVER_INSTRUCTIONS` first line)
- Modify: `app/src/ai/utils/contextPrompt.ts` (add `withWhere`)
- Modify: `app/src/ai/AIContext.tsx` (`sendAgentPrompt`, line ~288: `withWhere(withContextElements(text, elements), …)`)
- Test: `mcp/src/server.test.ts`, `app/src/ai/utils/__tests__/contextPrompt.test.ts`

**Interfaces:**
- Consumes: `buildAutoContext` (`app/src/ai/tools/autoContext.ts`), `BREAKPOINTS` (`app/src/store/types.ts`).
- Produces: `withWhere(prompt: string, w: { page: { name: string; href: string | null } | null; breakpoint: string; width: number }): string`

- [ ] **Step 1: Write the failing tests**

```ts
// server.test.ts
expect(SERVER_INSTRUCTIONS.split('\n')[0]).toBe('You are working in a Starquix project. Starquix is a desktop editor for Astro + Tailwind websites; the user sees the site live on a canvas. Read AGENTS.md in the project folder (About this site, When to ask). The user keeps editing everything you write in it, so only formats it reads work.');
// contextPrompt.test.ts
expect(withWhere('Hi', { page: { name: 'Home', href: '/' }, breakpoint: 'md', width: 768 }))
  .toBe('## Where you are\nStarquix, page Home (/), canvas width md (768px).\n\nHi');
expect(withWhere('Hi', { page: null, breakpoint: 'base', width: 375 }))
  .toBe('## Where you are\nStarquix, canvas width base (375px).\n\nHi');
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mcp && npx vitest run src/server.test.ts && cd ../app && npx vitest run src/ai/utils`
Expected: FAIL.

- [ ] **Step 3: Implement** the two functions and the call in `sendAgentPrompt` (page and breakpoint from
`buildAutoContext(doc, null)`, width from `BREAKPOINTS`).

- [ ] **Step 4: Run to verify they pass, then the full suites**

Run: `cd mcp && npx vitest run && cd ../app && npm run test:run && cd ../desktop && npm test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add -- mcp/src app/src/ai && git commit -m "MCP and agent tabs: tell the agent it is in Starquix and where" -- mcp/src app/src/ai
```

---

### Task 7: Check it end to end

- [ ] **Step 1:** In the desktop app, open a new project. Expected: `AGENTS.md` (Starquix part, About placeholder) and
  `CLAUDE.md` (`@AGENTS.md`).
- [ ] **Step 2:** Starquix AI tab: "make this heading red" with a heading selected. Expected: done, no question.
- [ ] **Step 3:** Starquix AI tab: "make a landing page". Expected: one question shaped by the prompt, with Skip. Answer
  it. Expected: the agent shows the saved lines; `AGENTS.md` About this site holds them; the page uses them.
- [ ] **Step 4:** New project, same prompt, click Skip. Expected: the page gets built; About this site reads
  `Skipped: the user chose not to describe the site.`; a second ambiguous prompt asks only about the task.
- [ ] **Step 5:** Claude tab (if `claude` is installed): "what is this project and where am I?". Expected: it names
  Starquix, the page and width, and quotes About this site.
- [ ] **Step 6:** Write what was and was not checked in the PR description.
