# Shared Motion Triggers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an author change playback for a whole shared scroll sequence or detach one animation in the Design bar, with reversible source edits and one undo per gesture.

**Architecture:** Read literal Tailwind animation definitions and Astro class tokens into a page-scoped index, using the active frame to identify the selected effect. A pure edit operation produces one class change per source element, revalidated inside the existing class acceptance queue. The editor refreshes both surfaces from the resulting source and frame report.

**Tech Stack:** TypeScript, React, Astro, Tailwind CSS, Vitest, Testing Library, Yjs, Dexie, Electron and Playwright. Use installed dependencies.

**Spec:** [Editable playback for shared Motion triggers](../specs/2026-12-17-motion-shared-triggers-design.md) at `6e9b72d`. Read it alongside this plan.

## Global Constraints

- **While scrolling**, **Once on page load** and **Loop** only. **Edit group**, **Detach** and **Cancel** for shared playback.
- No project conversion on open, separate manifest, runtime script or additional stylesheet.
- Keep existing Motion-authored `sq-*` animations working through their current format.
- Detach separates playback only. Preserve the shared-keyframe warning, all stop percentages, layout, pause behavior, selector prefixes, accessibility guards and expressions.
- A scroll group without a clock defaults to **1,000 ms**. A supported clock moving to scroll uses **0–50%** cover, zero delay and normal direction.
- One class batch and one undo snapshot. A failed write must never undo a previous gesture.
- Use only an isolated site copy for acceptance. Keep the owner’s live site, running builds, `LeftSidebar.tsx`, `tpg.mdx` and `wp.mdx` untouched. No screen control.
- No automatic migration or AI tool registration in this change. Record unsupported cases for those separate projects.

---

## Execution and file map

Start at the repository root containing `app/`, `desktop/` and `docs/`. Base execution on the branch containing this plan, the spec and `7de66b3` (the pending-undo fix). Keep the plan and execution commits separate from unrelated work. If the undo fix was squash-merged separately, base the feature on the equivalent merged code and exclude that fix from its diff. For a fresh worktree, use the repository’s normal dependency setup. Run the following in each shell. All paths below are root-relative. In TypeScript examples, import the named exports from the files listed with the task and the test functions from Vitest.

```sh
M=app/src/components/Footer/motion
D=app/src/components/DesignBar/blocks
C=app/src/context
run_motion_tests() { (cd app && ../node_modules/.bin/vitest run --maxWorkers=2 "$@"); }
git status --short --branch
git log -3 --oneline
```

| Task | Files and responsibility |
| --- | --- |
| 1 | `$M/playbackSource.ts` reads literal definitions, shorthands and prefixed utility tokens. |
| 2 | `$M/playbackIndex.ts` resolves source owners, group members and selected effects. `$M/__fixtures__/split.ts` supplies the six-binding case. |
| 3 | `$M/playbackEdit.ts` plans scoped class edits and restores authored playback. |
| 4 | `$C/ClassStoreContext.tsx`, `$C/UndoContext.tsx`, `app/src/services/inFlightClassEdits.ts` validate and undo a group as one operation. |
| 5 | `$M/usePlayback.ts` and `$M/useMotion.ts` join the reader and writer, refresh both surfaces and preserve progress. |
| 6 | `$D/PlaybackField.tsx` and `$D/AnimationsBlock.tsx` expose the choice and specific refusal reasons. |
| 7 | `desktop/e2e/motion-shared.spec.mjs` and a small Astro fixture verify generated CSS and actual playback. |

Each task includes its tests. In the owner’s delegated workflow, use **sq-worker-flash** for one task at a time, **sq-reviewer** for each task’s spec and code review, then **sq-reviewer-opus** for the whole branch. Resolve findings and rerun affected tests before advancing. Use these roles only when executing the plan. Each checklist item is one action. Keep local task commits for review. Squash only the feature changes before shipping, respecting the weekday push guard and separate shipping authorization.

### Task 1 — Read a playback definition without evaluating site JavaScript

**Files:** Create `$M/playbackSource.ts` and `$M/playbackSource.test.ts`. Read `$M/objectLiteral.ts:1-18,68`, `$M/keyframeSources.ts:37-55` and `$M/__fixtures__/landing/tailwind/pages.mjs:42-53`.

**Interfaces:** Consume `readObject(src: string, open: number): LitObject` and ordered pairs from the existing `partFiles` loader. Export the following types, `definitions(files: [string, string | null][]): Map<string, Definition>` keyed by utility suffix, and `splitToken(token: string): [string, string]` returning a prefix including the final colon and the utility.

```ts
export type Mode = 'scroll' | 'once' | 'loop'
export type Definition = {
  file: string
  text: string
  name: string
  ms: number | null
  delay: number
  iterations: number
  easing: string
  direction: string
  fill: string
  problem: string | null
}
```

- [ ] **1.1** Add this red test and the malformed cases below. Use the existing fixture as data, never import its code.

```ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const file = 'tailwind/pages.mjs'
const src = readFileSync(join(__dirname, '__fixtures__/landing', file), 'utf8')
it('retains the selector and resolves an alias with no clock', () => {
  const p = 'lg:motion-safe:supports-[animation-timeline:view()]:[&>div>div]:'
  expect(splitToken(p + 'animate-fx-scene-early')).toEqual([p, 'animate-fx-scene-early'])
  expect(definitions([[file, src]]).get('fx-scene-early')).toMatchObject({
    file, name: 'sqm-fx-scene-early', ms: null, easing: 'step-end', fill: 'both', problem: null
  })
})
it('distinguishes function commas from multiple animations', () => {
  const text = "const animation={a:'fade .4s cubic-bezier(0,0,1,1) both',b:'a 1s, b 2s',c:'spin var(--t) linear'}"
  const d = definitions([[file, text]])
  expect(d.get('a')).toMatchObject({name:'fade', ms:400, delay:0, problem:null})
  expect(d.get('b')?.problem).toMatch(/multiple/i)
  expect(d.get('c')?.problem).toContain('var(--t)')
})
```

- [ ] **1.2** Run `run_motion_tests playbackSource.test.ts`. Confirm failure on the missing source reader.
- [ ] **1.3** Implement balanced token splitting. Ignore delimiters inside brackets, functions, quotes and escapes. Reuse this scanner for top-level whitespace and commas in shorthands.

```ts
export function splitToken(token: string): [string, string] {
  let depth = 0, cut = 0, quote = ''
  for (let i = 0; i < token.length; i++) {
    const c = token[i]
    if (c === '\\') { i++; continue }
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (c === ':' && depth === 0) cut = i + 1
  }
  return [token.slice(0, cut), token.slice(cut)]
}
```

- [ ] **1.4** Read literal `animation: {` and `const animation = {` maps using `readObject`. Visit parts in merge order. For each string retain `src.slice(entry.start, entry.end)`. Decode the first time as duration and second as delay. Use CSS defaults of one iteration, ease, normal and none. Preserve `ms: null` for an omitted clock. Mark an unresolved name, code value, ambiguous spread, unknown token or list unsafe. Never run config code. Unit-test the following conversions inside the reader.

```ts
export const millis = (t: string) => /^-?(?:\d+\.?\d*|\.\d+)m?s$/.test(t)
  ? parseFloat(t) * (t.endsWith('ms') ? 1 : 1000) : null
// In playbackSource.test.ts, import millis from playbackSource.
expect(millis('1.25s')).toBe(1250)
expect(millis('250ms')).toBe(250)
expect(millis('calc(1s + 2s)')).toBeNull()
```

- [ ] **1.5** Run `run_motion_tests playbackSource.test.ts keyframeSources.test.ts objectLiteral.test.ts`. Expect all green, including the alias and dynamic timing cases.
- [ ] **1.6** Commit and request task review.

```sh
git add "$M/playbackSource.ts" "$M/playbackSource.test.ts"
git commit -m "Read Tailwind playback definitions and preserve nested variants"
```

### Task 2 — Resolve scoped membership from the page

**Files:** Create `$M/playbackIndex.ts`, `$M/playbackIndex.test.ts`, `$M/__fixtures__/split.ts`. Read `$C/SelectionContext.tsx:55-94`, `app/src/vite-plugin/ast-updater.ts:467-489,1257-1266`, `app/src/bridge/parts/geometry.ts:129-155` and `$M/motionKeyframes.ts:34-37,418-453`.

**Interfaces:** Consume Task 1 and `FoundAnimation`. Export these types and `indexPlayback(rows: Row[], defs: Map<string, Definition>): Binding[]`, `members(all: Binding[], b: Binding): Binding[]`, `resolveEffect(all: Binding[], rows: Row[], effect: FoundAnimation): Binding | null`.

```ts
export type Row = {
  key: string, parentKey: string | null, file: string, classes: string,
  tag: string, problem?: string
}
export type Binding = {
  id: string, row: Row, prefix: string, utility: string, def: Definition,
  mode: Mode, timeline: string | null, range: string | null,
  group: string | null, detached: boolean, problem: string | null,
  clock: number | null, generatedScroll: boolean
}
```

- [ ] **2.1** Create this fixture with literal names. Put `splitRows`, `splitDefs`, `prefix`, `scene` and `range` in the fixture module. Avoid importing the live project. Use the checked-in pages part for definitions.

```ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { definitions } from '../playbackSource'
import type { Row } from '../playbackIndex'
export const prefix = 'lg:motion-safe:supports-[animation-timeline:view()]:'
export const scene = 'lg:motion-safe:supports-[(animation-timeline:view())_and_(scale:calc(1px/1px))]:[&>div>div]:'
export const range = 'exit-crossing_0px_exit-crossing_calc(3*var(--split-step))'
export function splitRows(): Row[] {
  const row = (key: string, classes: string, parentKey: string | null = 'track'): Row =>
    ({ key, parentKey, classes, tag:'DIV', file:'src/pages/index.astro' })
  const bind = (name: string, p = prefix) =>
    [p+'animate-'+name,p+'[animation-timeline:--split]',p+'[animation-range:'+range+']'].join(' ')
  return [
    row('track', prefix+'[view-timeline-name:--split] '+prefix+'[view-timeline-inset:var(--split-top)_0px]', null),
    row('box', 'mx-auto '+bind('split-box')+' '+bind('fx-scene-early', scene)),
    ...['split-t1','split-t2','split-t3','split-pause-in'].map(n => row(n, bind(n)))
  ]
}
export const splitDefs = () => definitions([['tailwind/pages.mjs',
  readFileSync(join(__dirname,'landing/tailwind/pages.mjs'),'utf8')]])
```

- [ ] **2.2** Add the following tests. Use an empty active report for the first case to prove inactive declarations are counted.

```ts
it('counts six declarations on five carriers, separately for each owner', () => {
  const other = splitRows().map(r => ({...r,key:'b-'+r.key,parentKey:r.parentKey && 'b-'+r.parentKey}))
  const all = indexPlayback([...splitRows(), ...other], splitDefs())
  const group = members(all, all.find(b => b.def.name === 'split-box')!)
  expect(group).toHaveLength(6)
  expect(new Set(group.map(b => b.row.key)).size).toBe(5)
  expect(group.find(b => b.prefix === scene)?.def.name).toBe('sqm-fx-scene-early')
  expect(group.every(b => b.range === range && !b.problem)).toBe(true)
})
it('blocks incomplete groups', () => {
  const rows = splitRows()
  rows[2].problem = 'Dynamic class expression'
  const all = indexPlayback(rows, splitDefs())
  expect(all.find(b => b.def.name === 'split-box')?.problem).toMatch(/dynamic/i)
})
```

- [ ] **2.3** Run `run_motion_tests playbackIndex.test.ts`. Confirm missing resolver failure.
- [ ] **2.4** Partition a row’s tokens by exact prefix with `splitToken`. Bind each `animate-<suffix>` to its definition. Retain the unmodified timeline and range payloads. Treat the nearest unambiguous ancestor defining the named timeline as its owner, using the row’s parent chain with cycle detection. Scope the index to one page and project. Exclude anonymous `view()` and independent time effects from shared grouping. Carry an unresolved member as a refusal for its group. Never merge by keyframe name.

```ts
const bindingId = (row: Row, prefix: string, utility: string) =>
  JSON.stringify([row.file, row.key, prefix, utility])
const groupId = (owner: Row, name: string) => JSON.stringify([owner.file, owner.key, name])
export function members(all: Binding[], b: Binding): Binding[] {
  return b.group && !b.detached
    ? all.filter(x => x.group === b.group && !x.detached) : [b]
}
```

- [ ] **2.5** Resolve the selected effect by its target key and animation name. For `[&>div>div]`, verify the two DIVs and walk up to the carrier. When direct and descendant utilities both exist, match only the correct prefix. Lock ambiguous, pseudo-element and unresolvable targets with an explanation. Keep any unresolved unrelated section independent.

```ts
it('maps the rendered scene to the box without selecting its own animation', () => {
  const rows = splitRows()
  rows.push({...rows[1],key:'inside',parentKey:'box',classes:''},
            {...rows[1],key:'timer',parentKey:'inside',classes:''})
  const effect: FoundAnimation = {key:'timer',name:'sqm-fx-scene-early',pseudo:null,
    axis:'scroll',start:0,end:100,loop:false,approx:true}
  expect(resolveEffect(indexPlayback(rows,splitDefs()), rows, effect)?.prefix).toBe(scene)
})
```

- [ ] **2.6** Run `run_motion_tests playbackIndex.test.ts motionKeyframes.test.ts`. Expect six bindings per owner, intact ranges and an explicit refusal for ambiguous input.
- [ ] **2.7** Commit and request task review.

```sh
git add "$M/playbackIndex.ts" "$M/playbackIndex.test.ts" "$M/__fixtures__/split.ts"
git commit -m "Resolve shared playback by timeline owner and source selector"
```

### Task 3 — Encode reversible edits and detach a single binding

**Files:** Create `$M/playbackEdit.ts`, `$M/playbackEdit.test.ts`. Modify `$M/playbackIndex.ts` to recognize saved modes. Keep the token codec in `$M/playbackTokens.ts`, shared by the reader and writer.

**Interfaces:** Consume `Binding`, `members`, `Mode` and `splitToken`. Export `type Scope = 'group' | 'detach' | 'single'`, `type Edit = {key:string, classes:string}`, `planPlayback(all: Binding[], id: string, mode: Mode, scope: Scope): Edit[]`. Export `decodeTokens(tokens: string[], def: Definition): Pick<Binding,'mode'|'timeline'|'range'|'detached'|'clock'|'generatedScroll'|'problem'>` (tokens without prefixes) and `rewriteTokens(classes:string, b:Binding, mode:Mode, detach:boolean):string`. Use type-only imports across the codec boundary.

- [ ] **3.1** Start with these tests using the fixture from Task 2.

```ts
const replace = (rows: Row[], edits: Edit[]) => rows.map(r => ({
  ...r, classes: edits.find(e => e.key === r.key)?.classes ?? r.classes
}))
it('writes five class edits, then restores every original token', () => {
  const rows = splitRows(), all = indexPlayback(rows,splitDefs())
  const box = all.find(b => b.def.name === 'split-box')!
  const edits = planPlayback(all,box.id,'once','group')
  expect(edits).toHaveLength(5)
  const timed = replace(rows,edits)
  expect(timed[1].classes).toContain(scene+'[--sq-motion-timeline:timeline(--split)]')
  expect(timed[1].classes).toContain(prefix+'![animation-duration:1000ms]')
  const reopened = indexPlayback(timed,splitDefs())
  expect(reopened.filter(b => b.mode === 'once')).toHaveLength(6)
  expect(replace(timed,planPlayback(reopened,box.id,'scroll','group'))).toEqual(rows)
})
it('detaches the direct animation while leaving the descendant byte-for-byte intact', () => {
  const rows = splitRows(), all = indexPlayback(rows,splitDefs())
  const box = all.find(b => b.def.name === 'split-box')!
  const edits = planPlayback(all,box.id,'loop','detach')
  expect(edits.map(e => e.key)).toEqual(['box'])
  expect(edits[0].classes).toContain(prefix+'[--sq-motion-detached:1]')
  expect(edits[0].classes).toContain(prefix+'![animation-iteration-count:infinite]')
  expect(edits[0].classes.split(scene)).toEqual([expect.any(String), ...rows[1].classes.split(scene).slice(1)])
  const next = indexPlayback(replace(rows,edits), splitDefs())
  expect(members(next,next.find(b => b.prefix === scene)!)).toHaveLength(5)
})
```

- [ ] **3.2** Run `run_motion_tests playbackEdit.test.ts`. Confirm the missing edit operation.
- [ ] **3.3** Implement the codec as a complete-set decoder. Match whole tokens only inside the binding’s prefix. Recognize reserved tokens only with a valid marker and matching override values. Reject duplicates, partial bundles, an existing conflicting longhand, and unsupported expressions with a reason. Keep the shorthand, easing, fill, layout and keyframes untouched. Preserve unrelated whitespace by patching token spans from right to left, replacing the timeline and range in their original slots and inserting owned overrides immediately after the utility. Remove exactly that inserted space plus each override on reversal.

```ts
const clockTokens = (mode: Mode, ms: number) => [
  '[--sq-motion-play:'+mode+']',
  '![animation-duration:'+(mode === 'scroll' ? 'auto' : ms+'ms')+']',
  '![animation-iteration-count:'+(mode === 'loop' ? 'infinite' : '1')+']'
]
const remember = (payload: string) => '[--sq-motion-timeline:timeline('+payload+')]'
const savedRange = (payload: string) => '[--sq-motion-range:'+payload+']'
const generated = ['[animation-timeline:view()]','[animation-range:cover_0%_cover_50%]']
```

- [ ] **3.4** Implement both directions. For an authored scroll binding, retain the original range payload and use the explicit positive duration or 1000 ms. On return restore its tokens and retain only a valid detached marker. For a clock authored with one or infinite iterations, return to its literal shorthand when choosing the original mode. Require zero delay, positive duration and normal direction for generated scroll. Remove the generated pair when returning to time. Distinguish generated scroll from an authored anonymous view timeline by the complete marker set. Test both a fresh reader and a second conversion.

```ts
it('round trips a timed utility and refuses conflicting overrides', () => {
  const defs = definitions([['site.mjs',"const animation={slide:'slide 400ms ease-in both'}"]])
  const rows = [{...splitRows()[1],parentKey:null,classes:'animate-slide'}]
  const all = indexPlayback(rows,defs)
  const scroll = replace(rows, planPlayback(all,all[0].id,'scroll','single'))
  expect(scroll[0].classes).toContain('[animation-range:cover_0%_cover_50%]')
  const again = indexPlayback(scroll,defs)
  expect(replace(scroll,planPlayback(again,again[0].id,'once','single'))).toEqual(rows)
  rows[0].classes += ' [--sq-motion-play:loop]'
  expect(indexPlayback(rows,defs)[0].problem).toBeTruthy()
})
```

- [ ] **3.5** Coalesce members by source carrier. Re-tokenize after each replacement to avoid using stale offsets on the box. Block incomplete groups before computing any changes. Validate scope even for callers outside the UI.

```ts
export function planPlayback(all: Binding[], id: string, mode: Mode, scope: Scope): Edit[] {
  const b = all.find(x => x.id === id)
  if (!b) throw new Error('Animation changed. Select it again.')
  if (b.mode === mode) return []
  const group = members(all,b)
  if (group.length > 1 ? scope === 'single' : scope !== 'single') throw new Error('Trigger membership changed.')
  const unsafe = group.find(x => x.problem)
  if (unsafe) throw new Error(unsafe.problem!)
  const changes = new Map<string,string>()
  for (const x of scope === 'group' ? group : [b]) {
    const key = x.row.key
    changes.set(key,rewriteTokens(changes.get(key) ?? x.row.classes,x,mode,scope === 'detach'))
  }
  return Array.from(changes, ([key,classes]) => ({key,classes}))
}
```

- [ ] **3.6** Extend the detach test from 3.1 with the following assertions. After a detached box returns to scroll, a group edit must leave its direct prefix unchanged. Check same-value requests yield zero edits.

```ts
const restored = indexPlayback(replace(replace(rows,edits),
  planPlayback(next,box.id,'scroll','single')),splitDefs())
const independent = restored.find(b => b.id === box.id)!
expect(members(restored,independent)).toEqual([independent])
expect(planPlayback(restored,box.id,'scroll','single')).toEqual([])
const changed = planPlayback(restored,restored.find(b => b.prefix === scene)!.id,'once','group')
expect(changed.find(e => e.key === 'box')?.classes).toContain(prefix+'[animation-timeline:--split]')
```

- [ ] **3.7** Run `run_motion_tests playbackEdit.test.ts playbackIndex.test.ts keyframeWrite.test.ts`. Expect reversible source and unchanged keyframe writer tests.
- [ ] **3.8** Commit and request task review.

```sh
git add "$M/playbackEdit.ts" "$M/playbackEdit.test.ts" "$M/playbackIndex.ts" "$M/playbackTokens.ts"
git commit -m "Plan reversible group and detached playback edits on Astro classes"
```

### Task 4 — Revalidate in the class queue and protect immediate Undo

**Files:** Modify `$C/ClassStoreContext.tsx:119-128,510-580,664-669`, `app/src/services/inFlightClassEdits.ts`, `$C/UndoContext.tsx:1329-1348`. Test in `$C/__tests__/ClassStoreContext.draftPaint.test.tsx` using its real project harness.

**Interfaces:** Extend the existing `setClassesMany(edits: readonly {key: ElementKey, classes:string}[], check?: () => Promise<void>): Promise<boolean>`. Change `awaitClassEditsInFlight(projectId: string | null | undefined): Promise<boolean>` to report whether the last pending class gesture succeeded. Preserve the existing synchronous fast path for idle history.

- [ ] **4.1** Add the following regression to the existing harness. Keep the two separate `act` calls so React can render the stack before the waiting press resolves.

```ts
it('a refused group with an immediate undo leaves the preceding edit alone', async () => {
  await mount()
  expect(await set('p-2')).toBe(true)
  let undo!: Promise<void> | void
  await act(async () => {
    const save = storeApi.setClassesMany([{key:KEY,classes:'p-3'},{key:KEY2,classes:'p-4'}],
      async () => { throw new Error('Timeline changed') })
    undo = undoApi.undo()
    expect(await save).toBe(false)
  })
  await act(async () => { await undo })
  expect(docClass()).toBe('p-2')
  expect(docClass(KEY2)).toBe('w-full rounded')
  expect(undoApi.canUndo).toBe(true)
  expect(stashEntries(projectId)).toHaveLength(0)
})
```

- [ ] **4.2** Run `run_motion_tests ClassStoreContext.draftPaint.test.tsx`. Expect the ignored check to allow the group initially. After adding the check alone, confirm the prior gesture is incorrectly undone.
- [ ] **4.3** Thread the optional check through the public type and both callbacks. Call it first inside the serialized `prepare`, before preparing members. Preserve synchronous registration of the pending promise. Keep optimistic rollback and the existing single snapshot. Disable superseding for a guarded edit so a detached gesture cannot disappear behind a later edit.

```ts
// In setClassesManyNow, accept the optional check as the second argument.
supersedeKey: !check && members.length === 1
  ? members[0].key + '\u0000' + JSON.stringify(origin) : undefined,
// At the beginning of prepare, before acceptedRevision is assigned:
await check?.()
// Public callback body:
trackClassEdit(projectId, setClassesManyNow(edits, check))
```

- [ ] **4.4** Capture the pending promises before waiting. A rejection or false result for the most recently started pending edit consumes the waiting press. Preserve existing behavior for an empty set. In `queuePress` use the boolean alongside the raw write result. Never append a failed press to `pressesRef`.

```ts
// awaitClassEditsInFlight
if (!projectId) return true
const pending = [...inFlight.get(projectId) ?? []]
if (!pending.length) return true
const settled = await Promise.allSettled(pending)
const last = settled[settled.length - 1]
return last.status === 'fulfilled' && last.value !== false

// queuePress, within the Promise.all success callback destructuring [result, classSaved]
if (!classSaved || (result && (!result.changed || result.created))) { done(); return }
```

- [ ] **4.5** Add a successful immediate undo and redo with both keys. Add a second refusal using `vi.spyOn(store,'acceptStoredEdit').mockRejectedValueOnce(new Error('quota'))` after seeding the prior gesture. Both failures must preserve it.

```ts
it('undo during guarded acceptance restores both members, then redo restores both changes', async () => {
  await mount()
  let undo!: Promise<void> | void
  await act(async () => {
    const save = storeApi.setClassesMany([{key:KEY,classes:'p-3'},{key:KEY2,classes:'p-4'}],
      async () => {})
    undo = undoApi.undo()
    expect(await save).toBe(true)
  })
  await act(async () => { await undo })
  expect([docClass(),docClass(KEY2)]).toEqual(['w-full rounded','w-full rounded'])
  await act(async () => { await undoApi.redo() })
  expect([docClass(),docClass(KEY2)]).toEqual(['p-3','p-4'])
})
```

- [ ] **4.6** Run `run_motion_tests ClassStoreContext.draftPaint.test.tsx ClassStoreContext.undoRepaint.test.tsx UndoContext.rawFile.test.tsx UndoContext.structural.test.tsx`. Require all tests green, including the earlier raw-write race and unguarded class edits.
- [ ] **4.7** Commit and request task review.

```sh
git add "$C/ClassStoreContext.tsx" "$C/UndoContext.tsx" "$C/__tests__/ClassStoreContext.draftPaint.test.tsx" app/src/services/inFlightClassEdits.ts
git commit -m "Recheck grouped class edits before acceptance and protect earlier undo steps"
```

### Task 5 — Connect selection, refresh and acceptance

**Files:** Create `$M/usePlayback.ts` and `$M/usePlayback.test.ts`. Modify `$M/useMotion.ts:65-110,132-158,248-278` and `$M/useMotion.found.test.tsx`. Read `app/src/services/durableEdits/projectedSource.ts:21-32`, `app/src/utils/localPendingSelection.ts` and `$M/motionQuery.ts`.

**Interfaces:** Consume Tasks 1–4, `ScannedElement`, `readOpeningTag`, `extractClassAtPosition`, `readProjectedSourceState`, `readLocalFile`, `askFrames` and `setMotionUi`. Export `usePlayback(input: {target:FoundAnimation | null, rows:readonly ScannedElement[], revision:number, refresh:(mode:Mode)=>Promise<void>}): Playback | null` from `usePlayback.ts`. Supply the active effect, full scan, `filesVersion` and frame refresh from `useMotion.ts`. Avoid a circular import by keeping `setMotionUi` and the progress update in `useMotion.ts`. Export `type Snapshot = {selected:string, id:string, all:Binding[], revision:string}`, `assertFresh(shown:Snapshot, current:Snapshot):void`, `remap(at:number, from:readonly [number,number], to:readonly [number,number]):number`, and the playback value below from `useSelectedMotion()` as `playback: Playback | null`.

```ts
export type Playback = {
  revision:string, name:string, labels:string[], reason:string | null, busy:boolean,
  change:(mode:Mode,scope:Scope) => Promise<void>
}
```

- [ ] **5.1** Write red tests for drift and relative progress. Use the same values for source revision only when the relevant inputs agree.

```ts
it('rejects a stale definition or a different selection', () => {
  const all = indexPlayback(splitRows(),splitDefs())
  const s = {selected:'box', id:all[0].id, all, revision:'one'}
  expect(() => assertFresh(s,{...s,revision:'two'})).toThrow(/changed/i)
  expect(() => assertFresh(s,{...s,selected:'inside'})).toThrow(/changed/i)
})
it('maps progress including delay and clamps outside the span', () => {
  expect(remap(33,[0,100],[0,1000])).toBe(330)
  expect(remap(300,[100,500],[0,50])).toBe(25)
  expect(remap(-1,[0,100],[50,250])).toBe(50)
})
```

- [ ] **5.2** Run `run_motion_tests usePlayback.test.ts`. Confirm missing module failure. Implement the pure checks.

```ts
export function assertFresh(a:Snapshot,b:Snapshot) {
  if (a.selected !== b.selected || a.id !== b.id || a.revision !== b.revision)
    throw new Error('Animation changed. Review the refreshed group and try again.')
}
export function remap(at:number,[a,b]:readonly [number,number],[x,y]:readonly [number,number]) {
  const t = b > a ? Math.min(1,Math.max(0,(at-a)/(b-a))) : 0
  return x + (y-x)*t
}
```

- [ ] **5.3** Add a source adapter. Read the full unfiltered scan, including parent keys and inactive variant tokens. Locate each literal with its source location. Read each distinct Astro file once per pass. Check source for additional named timeline references missing from the scan. Count each reference with its prefix and owner, including dormant markers. Refuse incomplete coverage, dynamic class carriers, repeated instances with ambiguous ownership and conflicting selectors. Keep unresolved sections isolated. Read the config and all relevant definition and keyframe slices fresh for the commit check. Use original source for this check because the class store has already painted the draft. Skip irrelevant tags without playback tokens. Use `readLocalFile` on Tailwind parts and the config. Reject missing relevant files. Do not send Tailwind files through the durable source journal.

```ts
// Inside the serialized check, with the captured projectId and current scan.
const text = await readProjectedSourceState(projectId, loc.file)
if (text == null) throw new Error('Animation source is unavailable.')
const opening = readOpeningTag(text,loc)
const classes = extractClassAtPosition(text,loc)
if (!classes || /\bclass(?:Name|:list)?\s*=\s*\{/.test(opening))
  throw new Error('This animation uses a dynamic class expression.')
```

- [ ] **5.4** Build the snapshot from the current page identity, selected key, binding ID, scoped owner tokens, sorted membership, exact source classes, original shorthand and keyframe text. Include relevant configuration order and missing definitions. Use deterministic JSON serialization. Before acceptance reconstruct from current sources and selection, then compare. Never store disk paths or expression text in a second project file. Capture the displayed snapshot when the user opens the chooser. A changed revision invalidates it.

```ts
// Body of savePlayback, called synchronously at the start of change(mode, scope).
const edits = planPlayback(shown.all,shown.id,mode,scope)
if (!edits.length) return true
return setClassesMany(edits, async () => {
  const current = await readSnapshot()
  assertFresh(shown,current)
})
```

Here `readSnapshot(): Promise<Snapshot>` is the adapter from 5.3 closed over the latest scan and active project. Register one class operation before awaiting the guard. On false or throw, refresh, set the panel problem and keep the playhead. Clear busy in `finally`. Never call `writeFound`, `takeSnapshot` or `rewriteLocalFile` for playback.

- [ ] **5.5** Integrate the reader in `useSelectedMotion`. Run the hook unconditionally with a nullable target. Derive labels from actual animation names. Refresh shared frame data on class-store changes, accepted edits, undo, redo, relevant `sq:files-changed`, existing `sq:raw-file-changed` and breakpoint changes. Coalesce invalidations, discard older responses by generation and schedule a trailing refresh when a read is already in flight. Use a matching post-save frame report to remap the old span exactly once. Never move a newly selected element’s playhead.

```ts
// After the new report matches the expected mode and the selection is still current.
setMotionUi({axis:updated.axis, at:remap(previousAt,span(previous),span(updated)),recording:false})
```

- [ ] **5.6** Extend the existing hook harness with a controllable class batch and deferred frame answers. Assert the batch size, stale guard, no Tailwind write and refresh. Factor the exact submission in 5.4 into `savePlayback(shown:Snapshot, mode:Mode, scope:Scope, readSnapshot:()=>Promise<Snapshot>, setClassesMany:(edits:Edit[],check:()=>Promise<void>)=>Promise<boolean>):Promise<boolean>` for this test. Return true for a no-op without calling the store. A stale-source exception propagates from the test double. The production class store catches it and returns false, so capture the guard’s message for the panel before rethrowing.

```ts
it('hands the whole group to one guarded operation', async () => {
  const all = indexPlayback(splitRows(),splitDefs())
  const shown = {selected:'box',id:all[0].id,all,revision:'v1'}
  const batch = vi.fn(async (edits:Edit[],check:()=>Promise<void>) => {
    expect(edits).toHaveLength(5)
    await check()
    return true
  })
  expect(await savePlayback(shown,'once','group',async()=>shown,batch)).toBe(true)
  expect(batch).toHaveBeenCalledTimes(1)
  await expect(savePlayback(shown,'loop','group',async()=>({...shown,revision:'v2'}),batch))
    .rejects.toThrow(/changed/i)
})
```

- [ ] **5.7** Run `run_motion_tests usePlayback.test.ts useMotion.found.test.tsx MotionTimeline.test.tsx motionQuery.test.ts`. Confirm existing key-point edits still rewrite only the Tailwind part. Check a delayed response for the old breakpoint cannot replace the current one.
- [ ] **5.8** Commit and request task review.

```sh
git add "$M/usePlayback.ts" "$M/usePlayback.test.ts" "$M/useMotion.ts" "$M/useMotion.found.test.tsx"
git commit -m "Connect shared playback to selection, guarded saving and frame refresh"
```

### Task 6 — Expose playback scope in the Design bar

**Files:** Create `$D/PlaybackField.tsx`, `$D/__tests__/PlaybackField.test.tsx`. Modify `$D/AnimationsBlock.tsx:17-33,98-112` and `$D/__tests__/AnimationsBlock.found.test.tsx`. Retain `$D/__tests__/AnimationsBlock.test.tsx` as the existing Motion path regression.

**Interfaces:** Consume `Playback`, `Mode` and `Scope`. Export `PlaybackField({mode, playback}:{mode:Mode, playback:Playback})`. Use existing `Field` and `Button` controls.

- [ ] **6.1** Add this parameterized red test with Testing Library. Also render a single-member playback and a locked binding with a visible source explanation.

```tsx
it.each([['Edit group','group'],['Detach','detach'],['Cancel',null]] as const)(
  '%s only commits the requested scope', async (action,scope) => {
    const change = vi.fn(async () => {})
    const playback = {revision:'one',name:'--split',labels:['box','scene','one','two','three','pause'],
      reason:null,busy:false,change}
    render(<PlaybackField mode="scroll" playback={playback} />)
    expect(screen.getByText('Shared trigger · 6 animations')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Plays'),{target:{value:'once'}})
    expect(change).not.toHaveBeenCalled()
    expect(screen.getByText(/below the fold/i)).toBeVisible()
    fireEvent.click(screen.getByRole('button',{name:action}))
    if (scope) expect(change).toHaveBeenCalledWith('once',scope)
    else expect(change).not.toHaveBeenCalled()
  })
```

- [ ] **6.2** Run `run_motion_tests PlaybackField.test.tsx`. Confirm missing control failure.
- [ ] **6.3** Move the three existing `PLAYS` options into a shared export from `PlaybackField.tsx`. Preserve the existing `onAxis` path for Motion-authored animations. For found effects render the new component, keyed by selection and revision. If playback is unavailable, keep Plays disabled with a reason. Keep the existing users warning, pose and easing fields independent of that reason.

```tsx
const [pending,setPending] = React.useState<Mode | null>(null)
const shared = playback.labels.length > 1
function choose(next:Mode) {
  if (playback.busy || playback.reason || next === mode) return
  if (shared) setPending(next)
  else void playback.change(next,'single')
}
function confirm(scope:Scope) {
  if (!pending || playback.busy) return
  setPending(null)
  void playback.change(pending,scope)
}
```

- [ ] **6.4** Show the pending choice inline next to Plays, with the scoped name and all labels. Wrap the field and the action group in the same Escape handler, since focus can stay on Plays. Disable repeated submissions. Escape and Cancel reset only local state. Clear the chooser on selection or revision change. Returning to the current mode cancels a pending choice. Render the page-load explanation for independent playback as well.

```tsx
<div onKeyDown={e => { if (pending && e.key === 'Escape') { e.stopPropagation(); setPending(null) } }}>
<Field as="select" aria-label="Plays" options={PLAYS} value={pending ?? mode}
  disabled={playback.busy || !!playback.reason}
  onChange={v => v === mode ? setPending(null) : choose(v as Mode)} />
{playback.reason && <span>{playback.reason}</span>}
{shared && <span>Shared trigger · {playback.labels.length} animations</span>}
{(pending ?? mode) === 'once' && <span>Playback starts on page load, even below the fold.</span>}
{pending && <div role="group" aria-label="Change shared trigger">
  <span>{playback.name} · {playback.labels.join(', ')}</span>
  <Button label="Edit group" onClick={() => confirm('group')} />
  <Button label="Detach" onClick={() => confirm('detach')} />
  <Button label="Cancel" onClick={() => setPending(null)} />
</div>}
</div>
```

- [ ] **6.5** Add a locked case to the existing found test with `playback.reason = 'Timing depends on var(--t).'` and assert `expect(screen.getByText('Timing depends on var(--t).')).toBeVisible()`. Verify the original editable opacity, read-only calc, easing and shared users checks remain. Test busy, Escape, same value and changing selection with the chooser open.
- [ ] **6.6** Run `run_motion_tests PlaybackField.test.tsx AnimationsBlock motionKeyframes.test.ts` and `(cd app && ../node_modules/.bin/tsc --noEmit)`. Expect all green and no diagnostics.
- [ ] **6.7** Commit and request task review.

```sh
git add "$D/PlaybackField.tsx" "$D/__tests__/PlaybackField.test.tsx" "$D/AnimationsBlock.tsx" "$D/__tests__/AnimationsBlock.found.test.tsx"
git commit -m "Offer group and detached playback in the Design bar"
```

### Task 7 — Prove the round trip in a packaged preview

**Files:** Create `desktop/e2e/motion-shared.spec.mjs` and `desktop/e2e/fixtures/motion/index.astro`. Reuse `desktop/e2e/helpers.mjs:33-42,57-82,99-106`, `app/e2e/fixtures/release-project/{package.json,astro.config.mjs}` and `$M/__fixtures__/landing/tailwind/pages.mjs`. Use a disposable test process only. No desktop automation against the owner’s session.

**Interfaces:** Consume `setupEnv(temp)`, `launch(env)`, `importFixture(page,name,dir)`, `preview(page)`, `select(page,element)` and the accessible labels from Task 6. Produce a repeatable Playwright test with no private site dependency. A separate opt-in check uses `SQ_MOTION_SITE` pointing to an isolated local export.

- [ ] **7.1** Build a minimal six-effect fixture with literal classes. Keep both bindings on the box. Use a selector that applies the second one to its grandchild.

```astro
<html lang="en"><head><title>Motion sequence</title></head><body>
<section data-split-track class="h-[400vh] [--split-step:100vh] [--split-cw:360px] [--split-w9:300px] [--split-d:30px] lg:motion-safe:supports-[animation-timeline:view()]:[view-timeline-name:--split] lg:motion-safe:supports-[animation-timeline:view()]:[view-timeline-inset:0px_0px]">
  <div data-split-stage class="sticky top-0 h-screen">
    <div id="box" class="absolute left-1/2 top-1/2 h-40 w-80 bg-red-500 lg:motion-safe:supports-[animation-timeline:view()]:animate-split-box lg:motion-safe:supports-[animation-timeline:view()]:[animation-timeline:--split] lg:motion-safe:supports-[animation-timeline:view()]:[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))] lg:motion-safe:supports-[(animation-timeline:view())_and_(scale:calc(1px/1px))]:[&>div>div]:animate-fx-scene-early lg:motion-safe:supports-[(animation-timeline:view())_and_(scale:calc(1px/1px))]:[&>div>div]:[animation-timeline:--split] lg:motion-safe:supports-[(animation-timeline:view())_and_(scale:calc(1px/1px))]:[&>div>div]:[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]">
      <div class="pointer-events-none"><div id="scene"></div></div>
    </div>
    <p class="lg:motion-safe:supports-[animation-timeline:view()]:animate-split-t1 lg:motion-safe:supports-[animation-timeline:view()]:[animation-timeline:--split] lg:motion-safe:supports-[animation-timeline:view()]:[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]">One</p>
    <p class="lg:motion-safe:supports-[animation-timeline:view()]:animate-split-t2 lg:motion-safe:supports-[animation-timeline:view()]:[animation-timeline:--split] lg:motion-safe:supports-[animation-timeline:view()]:[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]">Two</p>
    <p class="lg:motion-safe:supports-[animation-timeline:view()]:animate-split-t3 lg:motion-safe:supports-[animation-timeline:view()]:[animation-timeline:--split] lg:motion-safe:supports-[animation-timeline:view()]:[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]">Three</p>
    <button class="lg:motion-safe:supports-[animation-timeline:view()]:animate-split-pause-in lg:motion-safe:supports-[animation-timeline:view()]:[animation-timeline:--split] lg:motion-safe:supports-[animation-timeline:view()]:[animation-range:exit-crossing_0px_exit-crossing_calc(3*var(--split-step))]">Pause</button>
  </div>
</section>
</body></html>
```

- [ ] **7.2** Create the temporary import folder. The landing fixture config references several absent parts, so use a single imported part. In the spec import `fs` from `node:fs/promises`, `os`, `path`, Playwright’s `test, expect` and the named helpers from `./helpers.mjs`.

```js
async function makeSite(temp) {
  const dir = path.join(temp,'site')
  await fs.mkdir(path.join(dir,'src/pages'),{recursive:true})
  await fs.mkdir(path.join(dir,'tailwind'))
  for (const f of ['package.json','astro.config.mjs'])
    await fs.copyFile(path.join(fixture,f),path.join(dir,f))
  await fs.copyFile(path.join(import.meta.dirname,'fixtures/motion/index.astro'),path.join(dir,'src/pages/index.astro'))
  await fs.copyFile(path.resolve(import.meta.dirname,
    '../../app/src/components/Footer/motion/__fixtures__/landing/tailwind/pages.mjs'),path.join(dir,'tailwind/pages.mjs'))
  await fs.writeFile(path.join(dir,'tailwind.config.mjs'),
    "import pages from './tailwind/pages.mjs';\nexport default {content:['./src/**/*.astro'],theme:{extend:{animation:pages.animation,keyframes:pages.keyframes}}};\n")
  return dir
}
```

- [ ] **7.3** Add the first packaged test. Run it against a disposable build of the pre-feature code once. Verify that the six effects render on a desktop frame before attributing failure to locked Plays. The plan fixture was compiled with the installed Tailwind CLI during planning. It emitted six animation declarations, both scoped ranges and the named timeline. Runtime behavior remains to be tested. Use a frame at least 1024 CSS px wide. Open the Design panel if collapsed, using its existing accessible control. Set the test timeout to accommodate packaging separately from the test.

```js
test('six effects change together and restore after reload', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'sq-shared-motion-'))
  const {app,page} = await launch(setupEnv(temp))
  try {
    const id = await importFixture(page,'Motion sequence',await makeSite(temp))
    const project = path.join(temp,'projects',id)
    const source = () => fs.readFile(path.join(project,'src/pages/index.astro'),'utf8')
    const part = () => fs.readFile(path.join(project,'tailwind/pages.mjs'),'utf8')
    const box = preview(page).locator('#box')
    await expect(box).toBeVisible({timeout:BOOT})
    await expect(box).toHaveCSS('animation-timeline','--split')
    const before = await source(), keyframes = await part()
    await select(page,box)
    const plays = page.getByLabel('Plays',{exact:true})
    await expect(page.getByText('Shared trigger · 6 animations')).toBeVisible()
    await plays.selectOption('once')
    await page.getByRole('button',{name:'Cancel',exact:true}).click()
    expect(await source()).toBe(before)
    await plays.selectOption('once')
    await page.getByRole('button',{name:'Edit group',exact:true}).click()
    await expect.poll(async () => (await source()).split('[--sq-motion-play:once]').length-1).toBe(6)
    await expect(box).toHaveCSS('animation-duration','1s')
    await expect(box).toHaveCSS('animation-timeline','auto')
    await page.reload()
    await expect(box).toBeVisible({timeout:BOOT})
    await select(page,box)
    await expect(plays).toHaveValue('once')
    await plays.selectOption('scroll')
    await page.getByRole('button',{name:'Edit group',exact:true}).click()
    await expect.poll(source).toBe(before)
    await expect(box).toHaveCSS('animation-timeline','--split')
    expect(await part()).toBe(keyframes)
  } finally { await app.close() }
})
```

- [ ] **7.4** Add a second test with a fresh temp profile, import, `box`, `plays` and selection as in 7.3. After detaching verify only the direct effect changes. Wait for the accepted edit before testing history. Assert that undo and redo swap both the computed effect and persisted class marker. Repeat after reloading the project, checking the detached state rather than assuming history persists across sessions.

```js
await plays.selectOption('loop')
await page.getByRole('button',{name:'Detach',exact:true}).click()
const scene = preview(page).locator('#scene')
await expect(box).toHaveCSS('animation-iteration-count','infinite')
await expect(scene).toHaveCSS('animation-timeline','--split')
await expect.poll(source).toContain('[--sq-motion-detached:1]')
await page.keyboard.press('ControlOrMeta+z')
await expect.poll(source).toBe(before)
await expect(box).toHaveCSS('animation-timeline','--split')
await page.keyboard.press('ControlOrMeta+Shift+z')
await expect.poll(source).toContain('[--sq-motion-detached:1]')
await expect(scene).toHaveCSS('animation-timeline','--split')
```

- [ ] **7.5** Run the new tests using a **fresh** packaged artifact built from the feature checkout. Reuse prepared desktop runtime dependencies, MCP and agent only when current. Keep output separate from running applications. The command below targets the owner’s arm64 Mac. In CI supply the packaged executable through `SQ_E2E_APP`. On other platforms use the corresponding packaging recipe in `desktop/RELEASE.md`.

```sh
(
  set -e
  cd desktop
  npm run editor
  out=$(mktemp -d "$PWD/dist/motion-test.XXXXXX")
  CSC_IDENTITY_AUTO_DISCOVERY=false ./node_modules/.bin/electron-builder --mac --arm64 --dir \
    -c.directories.output="$out" -c.mac.icon=build/icon-test.png
  bundle="$out/mac-arm64/Starquix.app"
  codesign --force --deep --sign - "$bundle"
  codesign --verify --deep --strict "$bundle"
  SQ_E2E_APP="$bundle/Contents/MacOS/Starquix" ./node_modules/.bin/playwright test e2e/motion-shared.spec.mjs --reporter=line
)
```

- [ ] **7.6** Add an opt-in real-site test guarded by `test.skip(!process.env.SQ_MOTION_SITE, 'Requires a disposable site export')` inside that test. Use `importFixture` into `setupEnv(temp)` with the supplied export, never sync it over a booted blank project. Require the homepage’s `split-box`, scene keyframes and fonts on cold start and after live reload. Use the actual frame’s width and reduced-motion setting. Record raw computed results, never screenshots. Compare the same samples before and after the group round trip.

```js
const samples = await preview(page).locator('[data-split-track]').evaluate(async track => {
  await document.fonts.ready
  const box = track.querySelector('[class~="lg:motion-safe:supports-[animation-timeline:view()]:animate-split-box"]')
  if (!box) throw new Error('Missing split box')
  const rows = []
  const start = scrollY + track.getBoundingClientRect().top -
    parseFloat(getComputedStyle(track.querySelector('[data-split-stage]')).top)
  for (const p of [19.9,20,20.1,32.9,33,33.1,33.3,53.3,66.6,86.6]) {
    scrollTo(0,start + 3 * innerHeight * p / 100)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const effect = box.getAnimations().find(a => a.animationName === 'split-box')
    const scene = box.getAnimations({subtree:true}).find(a => a.animationName === 'sqm-fx-scene-early')
    rows.push({p, progress:effect?.effect.getComputedTiming().progress,
      translate:getComputedStyle(box).translate, width:getComputedStyle(box).width,
      height:scene && getComputedStyle(scene.effect.target).height})
  }
  return rows
})
expect(samples.every(r => Number.isFinite(r.progress) && r.height != null)).toBe(true)
```

Use the scroll samples on desktop with motion allowed. Read the actual computed `--split-step` if the site changes from `100vh`. On the isolated test page use `page.emulateMedia({reducedMotion:'reduce'})` for the preference check. Set the preview iframe width to 390 px for the mobile case, wait for the media query to settle and verify its `innerWidth` before testing. Restore the original width and preference afterward. Compare progress within 0.01 and each scene height on either side of the actual boundary. The bundled fixture uses 33.3%, the inspected export uses 33%. Read each site’s authored stops and preserve all seven. Check mobile below 1024 CSS px and reduced motion separately, expecting the original stacked layout and no active split effect. Confirm the pause control still pauses its intended nested animations. Verify font responses and `fade-scene` rules on reload. List any unsupported triggers with the exact file, animation and reason. If no export is present, explicitly record this check as outstanding.

- [ ] **7.7** Run the repository checks in the execution worktree. Require a zero exit for each. Check the diff for generated bundles and unrelated files. Review each task’s commit and resolve any remaining failures before the final branch review.

```sh
git diff --check
(cd app && ../node_modules/.bin/tsc --noEmit)
npm run test:run --workspace=app
npm --prefix desktop test
git status --short
```

- [ ] **7.8** Commit and request the task and whole-branch reviews. The end state is a reviewed feature branch with the packaged results, any skipped real-site checks and compatibility inventory reported to the owner.

```sh
git add desktop/e2e/motion-shared.spec.mjs desktop/e2e/fixtures/motion/index.astro
git commit -m "Exercise shared playback, detachment and restoration in packaged Electron"
git diff --check 6e9b72d..HEAD
```

## Acceptance map

| Requirement | Evidence |
| --- | --- |
| Source precedence, aliases, expression fidelity, refusal reasons | 1, 2, 3, 6 |
| Scope across nested selectors and inactive variants, equal names in different owners | 2, 3 |
| Reversible modes, no-op, detach, reopen, unchanged keyframes | 3, 6, 7 |
| Stale guards, failure, immediate undo, redo, single snapshot | 4, 5, 7 |
| Design bar and timeline agreement, delayed frame answers and selection | 5, 6 |
| Packaged styling, responsive fallback, motion preference, pause, real-site inventory | 7 |
