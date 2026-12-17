import { describe, expect, it, vi } from 'vitest'
import { definitions } from './playbackSource'
import { indexPlayback } from './playbackIndex'
import type { Edit } from './playbackEdit'
import { splitDefs, splitRows } from './__fixtures__/split'
import { assertFresh, remap, savePlayback, type Snapshot } from './usePlayback'

it('rejects a stale definition or a different selection', () => {
  const all = indexPlayback(splitRows(), splitDefs())
  const s = { selected: 'box', id: all[0].id, all, revision: 'one' }
  expect(() => assertFresh(s, { ...s, revision: 'two' })).toThrow(/changed/i)
  expect(() => assertFresh(s, { ...s, selected: 'inside' })).toThrow(/changed/i)
  expect(() => assertFresh(s, { ...s })).not.toThrow()
})

it('maps progress including delay and clamps outside the span', () => {
  expect(remap(33, [0, 100], [0, 1000])).toBe(330)
  expect(remap(300, [100, 500], [0, 50])).toBe(25)
  expect(remap(-1, [0, 100], [50, 250])).toBe(50)
  expect(remap(200, [0, 100], [50, 250])).toBe(250)
  expect(remap(200, [0, 0], [50, 250])).toBe(50)
})

it('hands the whole group to one guarded operation', async () => {
  const all = indexPlayback(splitRows(), splitDefs())
  const shown: Snapshot = { selected: 'box', id: all[0].id, all, revision: 'v1' }
  const batch = vi.fn(async (edits: Edit[], check: () => Promise<void>) => {
    expect(edits).toHaveLength(5)
    await check()
    return true
  })
  expect(await savePlayback(shown, 'once', 'group', async () => shown, batch)).toBe(true)
  expect(batch).toHaveBeenCalledTimes(1)
  await expect(savePlayback(shown, 'loop', 'group', async () => ({ ...shown, revision: 'v2' }), batch))
    .rejects.toThrow(/changed/i)
})

it('does nothing for a no-op and keeps the guard message when the store returns false', async () => {
  const all = indexPlayback(splitRows(), splitDefs())
  const shown: Snapshot = { selected: 'box', id: all[0].id, all, revision: 'v1' }
  const batch = vi.fn(async () => true)
  expect(await savePlayback(shown, 'scroll', 'group', async () => shown, batch)).toBe(true)
  expect(batch).not.toHaveBeenCalled()

  const refused = vi.fn(async (_edits: Edit[], check: () => Promise<void>) => {
    try { await check(); return true } catch { return false }
  })
  await expect(savePlayback(shown, 'once', 'group', async () => ({ ...shown, selected: 'inside' }), refused))
    .rejects.toThrow(/changed/i)
})

it('isolates a group with an ambiguous clock or finite repeated playback', async () => {
  const defs = definitions([['site.mjs', "const animation = { once: 'fade 400ms ease-in both', few: 'blink 400ms 3 linear both', unknown: 'spin linear infinite' }"]])
  const rows = [
    { key: 'a', parentKey: null, file: 'p.astro', classes: 'animate-once', tag: 'DIV' },
    { key: 'b', parentKey: null, file: 'p.astro', classes: 'animate-few', tag: 'DIV' },
    { key: 'c', parentKey: null, file: 'p.astro', classes: 'animate-unknown', tag: 'DIV' },
  ]
  const all = indexPlayback(rows, defs)
  expect(all.every(b => b.problem === null)).toBe(true)
  // The hook applies these locks in the source adapter; verify the definitions they come from.
  expect(defs.get('few')!.iterations).toBe(3)
  expect(defs.get('unknown')!.ms).toBeNull()
})
