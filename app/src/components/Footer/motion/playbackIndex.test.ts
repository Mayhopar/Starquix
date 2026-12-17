import { describe, expect, it } from 'vitest'
import type { FoundAnimation } from './motionKeyframes'
import { definitions } from './playbackSource'
import { indexPlayback, members, resolveEffect, type Row } from './playbackIndex'
import { prefix, range, scene, splitDefs, splitRows } from './__fixtures__/split'

it('counts six declarations on five carriers, separately for each owner', () => {
  // No active frame report is used: inactive declarations are counted from source.
  const other = splitRows().map(r => ({ ...r, key: 'b-' + r.key, parentKey: r.parentKey && 'b-' + r.parentKey }))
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

it('maps the rendered scene to the box without selecting its own animation', () => {
  const rows = splitRows()
  rows.push({ ...rows[1], key: 'inside', parentKey: 'box', classes: '' },
    { ...rows[1], key: 'timer', parentKey: 'inside', classes: '' })
  const effect: FoundAnimation = {
    key: 'timer', name: 'sqm-fx-scene-early', pseudo: null,
    axis: 'scroll', start: 0, end: 100, loop: false, approx: true,
  }
  expect(resolveEffect(indexPlayback(rows, splitDefs()), rows, effect)?.prefix).toBe(scene)
})

describe('playback index edges', () => {
  it('refuses a missing definition and propagates definition problems', () => {
    const defs = definitions([['site.mjs', "const animation = { bad: 'var(--name) linear', ok: 'ok 1s' }"]])
    const rows = [
      { key: 'a', parentKey: null, file: 'p.astro', classes: `${prefix}animate-bad`, tag: 'DIV' },
      { key: 'b', parentKey: null, file: 'p.astro', classes: `${prefix}animate-absent`, tag: 'DIV' },
      { key: 'c', parentKey: null, file: 'p.astro', classes: `${prefix}animate-ok`, tag: 'DIV' },
    ]
    const all = indexPlayback(rows, defs)
    expect(all.find(b => b.utility === 'animate-bad')?.problem).toMatch(/name/i)
    expect(all.find(b => b.utility === 'animate-absent')?.problem).toMatch(/missing/i)
    expect(all.find(b => b.utility === 'animate-ok')?.problem).toBeNull()
  })

  it('keeps anonymous view and time effects out of shared grouping and detects owner cycles', () => {
    const defs = definitions([['site.mjs', "const animation = { ok: 'ok 1s' }"]])
    const rows = [
      { key: 'root', parentKey: 'child', file: 'p.astro', classes: '[view-timeline-name:--other]', tag: 'DIV' },
      { key: 'child', parentKey: 'root', file: 'p.astro', classes: 'animate-ok [animation-timeline:--x]', tag: 'DIV' },
      { key: 'anon', parentKey: null, file: 'p.astro', classes: 'animate-ok [animation-timeline:view()]', tag: 'DIV' },
      { key: 'timed', parentKey: null, file: 'p.astro', classes: 'animate-ok', tag: 'DIV' },
    ]
    const all = indexPlayback(rows, defs)
    expect(all.find(b => b.row.key === 'child')?.problem).toMatch(/cycle/i)
    expect(all.find(b => b.row.key === 'anon')?.group).toBeNull()
    expect(all.find(b => b.row.key === 'timed')?.group).toBeNull()
    expect(all.find(b => b.row.key === 'timed')?.mode).toBe('once')
  })

  it('locks pseudo-element, ambiguous and unresolvable targets with an explanation', () => {
    const rows = splitRows()
    rows.push({ ...rows[1], key: 'inside', parentKey: 'box', classes: '' },
      { ...rows[1], key: 'timer', parentKey: 'inside', classes: '' })
    const all = indexPlayback(rows, splitDefs())
    const base: FoundAnimation = {
      key: 'timer', name: 'sqm-fx-scene-early', pseudo: null,
      axis: 'scroll', start: 0, end: 100, loop: false, approx: true,
    }
    const before = all.map(b => b.problem)
    const first = resolveEffect(all, rows, { ...base, pseudo: '::before' })
    const second = resolveEffect(all, rows, { ...base, pseudo: '::before' })
    expect(first?.problem).toMatch(/pseudo/i)
    expect(first?.problem).toBe(second?.problem)
    expect(all.map(b => b.problem)).toEqual(before)

    const defs = definitions([['site.mjs', "const animation = { dup: 'dup 1s' }"]])
    const dupRows = [
      { key: 'carrier', parentKey: null, file: 'p.astro', classes: 'animate-dup md:animate-dup', tag: 'DIV' },
    ]
    const dup = indexPlayback(dupRows, defs)
    const effect: FoundAnimation = { key: 'carrier', name: 'dup', pseudo: null, axis: 'time', start: 0, end: 1000, loop: false }
    expect(resolveEffect(dup, dupRows, effect)?.problem).toMatch(/ambiguous/i)

    const weirdRows = [
      { key: 'carrier', parentKey: null, file: 'p.astro', classes: '[&_span]:animate-dup', tag: 'DIV' },
    ]
    const weird = indexPlayback(weirdRows, defs)
    expect(resolveEffect(weird, weirdRows, effect)?.problem).toMatch(/selector/i)
  })

  it('resolves parents across .astro files by unique scan key', () => {
    const rows: Row[] = [
      { key: 'track', parentKey: null, file: 'src/pages/index.astro', classes: prefix + '[view-timeline-name:--split]', tag: 'DIV' },
      { key: 'box', parentKey: 'track', file: 'src/pages/index.astro',
        classes: [scene + 'animate-fx-scene-early', scene + '[animation-timeline:--split]', scene + '[animation-range:' + range + ']'].join(' '), tag: 'DIV' },
      { key: 'inside', parentKey: 'box', file: 'src/components/EditorMockFade.astro', classes: '', tag: 'DIV' },
      { key: 'timer', parentKey: 'inside', file: 'src/components/EditorMockFade.astro', classes: '', tag: 'DIV' },
      { key: 'other', parentKey: 'track', file: 'src/components/EditorMockFade.astro',
        classes: prefix + 'animate-split-t1 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
    ]
    const all = indexPlayback(rows, splitDefs())
    const sceneBinding = all.find(b => b.prefix === scene)!
    const otherBinding = all.find(b => b.utility === 'animate-split-t1')!
    expect(sceneBinding.group).toBe(otherBinding.group)
    expect(sceneBinding.problem).toBeNull()
    const effect: FoundAnimation = {
      key: 'timer', name: 'sqm-fx-scene-early', pseudo: null,
      axis: 'scroll', start: 0, end: 100, loop: false,
    }
    expect(resolveEffect(all, rows, effect)?.prefix).toBe(scene)
  })

  it('blocks plausible owner groups for broken and cyclic chains without mixing distinct sections', () => {
    const rows: Row[] = [
      { key: 'trackA', parentKey: 'missing', file: 'p.astro',
        classes: prefix + '[view-timeline-name:--split] ' + prefix + 'animate-split-box ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
      { key: 'childA', parentKey: 'trackA', file: 'p.astro',
        classes: prefix + 'animate-split-t1 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
      { key: 'trackC', parentKey: 'childC', file: 'p.astro',
        classes: prefix + '[view-timeline-name:--split] ' + prefix + 'animate-split-box ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
      { key: 'childC', parentKey: 'trackC', file: 'p.astro',
        classes: prefix + 'animate-split-t1 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
      { key: 'trackB', parentKey: null, file: 'p.astro', classes: prefix + '[view-timeline-name:--split]', tag: 'DIV' },
      { key: 'boxB', parentKey: 'trackB', file: 'p.astro',
        classes: prefix + 'animate-split-t2 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
    ]
    const all = indexPlayback(rows, splitDefs())
    expect(all.find(b => b.row.key === 'trackA')?.problem).toMatch(/owner/i)
    expect(all.find(b => b.row.key === 'childA')?.problem).toMatch(/owner/i)
    expect(all.find(b => b.row.key === 'trackC')?.problem).toMatch(/cycle/i)
    expect(all.find(b => b.row.key === 'childC')?.problem).toMatch(/cycle/i)
    expect(all.find(b => b.row.key === 'boxB')?.problem).toBeNull()
  })

  it('refuses duplicate scan keys and ambiguous timeline declarations', () => {
    const defs = definitions([['site.mjs', "const animation = { ok: 'ok 1s' }"]])
    const rows: Row[] = [
      { key: 'dup', parentKey: null, file: 'a.astro', classes: 'animate-ok', tag: 'DIV' },
      { key: 'dup', parentKey: null, file: 'b.astro', classes: 'animate-ok', tag: 'DIV' },
    ]
    const all = indexPlayback(rows, defs)
    expect(all).toHaveLength(2)
    expect(all.every(b => /duplicate/i.test(b.problem ?? ''))).toBe(true)
    const before = all.map(b => b.problem)
    const effect: FoundAnimation = { key: 'dup', name: 'ok', pseudo: null, axis: 'time', start: 0, end: 1000, loop: false }
    expect(resolveEffect(all, rows, effect)?.problem).toMatch(/duplicate/i)
    expect(all.map(b => b.problem)).toEqual(before)

    const ambiguous = indexPlayback([
      { key: 'track', parentKey: null, file: 'p.astro',
        classes: prefix + '[view-timeline-name:--split] ' + prefix + '[view-timeline-name:--split]', tag: 'DIV' },
      { key: 'child', parentKey: 'track', file: 'p.astro',
        classes: prefix + 'animate-split-t1 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
    ], splitDefs())
    expect(ambiguous.find(b => b.row.key === 'child')?.problem).toMatch(/ambiguous/i)
    const dupToken = indexPlayback([
      { key: 'x', parentKey: null, file: 'p.astro', classes: 'animate-ok [animation-timeline:view()] [animation-timeline:view()]', tag: 'DIV' },
    ], defs)
    expect(dupToken[0].problem).toMatch(/duplicate/i)
  })

  it('does not lock an unrelated binding and rejects a tag-mismatched selector target', () => {
    const defs = definitions([['site.mjs', "const animation = { ok: 'ok 1s' }"]])
    const rows: Row[] = [
      { key: 'other', parentKey: null, file: 'p.astro', classes: 'animate-ok', tag: 'DIV' },
      { key: 'target', parentKey: null, file: 'p.astro', classes: '', tag: 'DIV' },
    ]
    const all = indexPlayback(rows, defs)
    const pseudo: FoundAnimation = { key: 'target', name: 'ok', pseudo: '::before', axis: 'time', start: 0, end: 1000, loop: false }
    expect(resolveEffect(all, rows, pseudo)).toBeNull()
    expect(all[0].problem).toBeNull()

    const mismatchRows: Row[] = [
      { key: 'carrier', parentKey: null, file: 'p.astro', classes: scene + 'animate-fx-scene-early', tag: 'DIV' },
      { key: 'inside', parentKey: 'carrier', file: 'p.astro', classes: '', tag: 'SPAN' },
      { key: 'timer', parentKey: 'inside', file: 'p.astro', classes: '', tag: 'DIV' },
    ]
    const mismatch = indexPlayback(mismatchRows, splitDefs())
    const effect: FoundAnimation = { key: 'timer', name: 'sqm-fx-scene-early', pseudo: null, axis: 'scroll', start: 0, end: 100, loop: false }
    expect(resolveEffect(mismatch, mismatchRows, effect)).toBeNull()
  })
})
