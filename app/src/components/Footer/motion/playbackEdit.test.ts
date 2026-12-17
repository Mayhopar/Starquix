import { describe, expect, it } from 'vitest'
import { definitions } from './playbackSource'
import { indexPlayback, members, type Row } from './playbackIndex'
import { planPlayback, type Edit } from './playbackEdit'
import { prefix, scene, splitDefs, splitRows } from './__fixtures__/split'

const replace = (rows: Row[], edits: Edit[]) => rows.map(r => ({
  ...r, classes: edits.find(e => e.key === r.key)?.classes ?? r.classes
}))

it('writes five class edits, then restores every original token', () => {
  const rows = splitRows(), all = indexPlayback(rows, splitDefs())
  const box = all.find(b => b.def.name === 'split-box')!
  const edits = planPlayback(all, box.id, 'once', 'group')
  expect(edits).toHaveLength(5)
  const timed = replace(rows, edits)
  expect(timed[1].classes).toContain(scene + '[--sq-motion-timeline:timeline(--split)]')
  expect(timed[1].classes).toContain(prefix + '![animation-duration:1000ms]')
  const reopened = indexPlayback(timed, splitDefs())
  expect(reopened.filter(b => b.mode === 'once')).toHaveLength(6)
  expect(replace(timed, planPlayback(reopened, box.id, 'scroll', 'group'))).toEqual(rows)
})

it('detaches the direct animation while leaving the descendant byte-for-byte intact', () => {
  const rows = splitRows(), all = indexPlayback(rows, splitDefs())
  const box = all.find(b => b.def.name === 'split-box')!
  const edits = planPlayback(all, box.id, 'loop', 'detach')
  expect(edits.map(e => e.key)).toEqual(['box'])
  expect(edits[0].classes).toContain(prefix + '[--sq-motion-detached:1]')
  expect(edits[0].classes).toContain(prefix + '![animation-iteration-count:infinite]')
  expect(edits[0].classes.split(scene)).toEqual([expect.any(String), ...rows[1].classes.split(scene).slice(1)])
  const next = indexPlayback(replace(rows, edits), splitDefs())
  expect(members(next, next.find(b => b.prefix === scene)!)).toHaveLength(5)

  const restored = indexPlayback(replace(replace(rows, edits),
    planPlayback(next, box.id, 'scroll', 'single')), splitDefs())
  const independent = restored.find(b => b.id === box.id)!
  expect(members(restored, independent)).toEqual([independent])
  expect(planPlayback(restored, box.id, 'scroll', 'single')).toEqual([])
  const changed = planPlayback(restored, restored.find(b => b.prefix === scene)!.id, 'once', 'group')
  expect(changed.find(e => e.key === 'box')?.classes).toContain(prefix + '[animation-timeline:--split]')
})

it('round trips a timed utility and refuses conflicting overrides', () => {
  const defs = definitions([['site.mjs', "const animation={slide:'slide 400ms ease-in both'}"]])
  const rows = [{ ...splitRows()[1], parentKey: null, classes: 'animate-slide' }]
  const all = indexPlayback(rows, defs)
  const scroll = replace(rows, planPlayback(all, all[0].id, 'scroll', 'single'))
  expect(scroll[0].classes).toContain('[animation-range:cover_0%_cover_50%]')
  const again = indexPlayback(scroll, defs)
  expect(replace(scroll, planPlayback(again, again[0].id, 'once', 'single'))).toEqual(rows)
  rows[0].classes += ' [--sq-motion-play:loop]'
  expect(indexPlayback(rows, defs)[0].problem).toBeTruthy()
})

describe('playback token codec', () => {
  it('distinguishes an authored anonymous view timeline from generated scroll', () => {
    const defs = definitions([['site.mjs', "const animation={slide:'slide 400ms ease-in both'}"]])
    const rows = [{ ...splitRows()[1], parentKey: null, classes: 'animate-slide' }]
    const timedRows = indexPlayback(rows, defs)
    const generated = replace(rows, planPlayback(timedRows, timedRows[0].id, 'scroll', 'single'))
    expect(indexPlayback(generated, defs)[0]).toMatchObject({ mode: 'scroll', generatedScroll: true, problem: null })

    const authored = [{ ...rows[0], classes: 'animate-slide [animation-timeline:view()] [animation-range:cover_0%_cover_50%]' }]
    const all = indexPlayback(authored, defs)
    expect(all[0]).toMatchObject({ mode: 'scroll', generatedScroll: false, problem: null })
    const timed = replace(authored, planPlayback(all, all[0].id, 'once', 'single'))
    expect(timed[0].classes).toContain('[--sq-motion-timeline:timeline(view())]')
    const back = indexPlayback(timed, defs)
    expect(replace(timed, planPlayback(back, back[0].id, 'scroll', 'single'))).toEqual(authored)
  })

  it('rejects partial bundles and conflicting longhands but ignores unrelated custom vars', () => {
    const defs = definitions([['site.mjs', "const animation={slide:'slide 400ms ease-in both', spin:'spin infinite linear'}"]])
    const row = (classes: string) => [{ ...splitRows()[1], parentKey: null, classes }]
    expect(indexPlayback(row('animate-slide [--sq-motion-play:once] ![animation-duration:400ms]'), defs)[0].problem).toBeTruthy()
    expect(indexPlayback(row('animate-slide ![animation-duration:400ms] ![animation-iteration-count:1]'), defs)[0].problem).toBeTruthy()
    expect(indexPlayback(row('animate-slide [animation-duration:2s]'), defs)[0].problem).toBeTruthy()
    expect(indexPlayback(row('animate-slide [--split-step:100vh]'), defs)[0].problem).toBeNull()
    expect(indexPlayback(row('animate-slide [--sq-motion-detached:0]'), defs)[0].problem).toBeTruthy()
  })

  it('round trips a loop through its literal shorthand and time overrides', () => {
    const defs = definitions([['site.mjs', "const animation={slide:'slide 400ms ease-in both', spin:'spin infinite linear'}"]])
    const rows = [{ ...splitRows()[1], parentKey: null, classes: 'animate-spin' }]
    const all = indexPlayback(rows, defs)
    expect(all[0].mode).toBe('loop')
    const once = replace(rows, planPlayback(all, all[0].id, 'once', 'single'))
    expect(once[0].classes).toContain('![animation-iteration-count:1]')
    const reopened = indexPlayback(once, defs)
    expect(replace(once, planPlayback(reopened, reopened[0].id, 'loop', 'single'))).toEqual(rows)
  })

  it('uses an explicit clock for authored scroll and refuses an unsupported generated scroll', () => {
    const defs = definitions([['site.mjs', "const animation={slide:'slide 400ms ease-in both', slow:'slow 400ms 100ms ease-in both'}"]])
    const base = splitRows()[0]
    const timed = [{ ...splitRows()[1], classes: prefix + 'animate-slide ' + prefix + '[animation-timeline:--split]' }]
    const rows = [base, ...timed]
    const all = indexPlayback(rows, defs)
    const edit = planPlayback(all, all.find(b => b.utility === 'animate-slide')!.id, 'once', 'single')
    expect(edit[0].classes).toContain(prefix + '![animation-duration:400ms]')

    const delayed = [{ ...splitRows()[1], parentKey: null, classes: 'animate-slow' }]
    const blocked = indexPlayback(delayed, defs)
    expect(() => planPlayback(blocked, blocked[0].id, 'scroll', 'single')).toThrow(/delay/i)
  })
})
