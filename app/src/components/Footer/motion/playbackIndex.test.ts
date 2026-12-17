import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FoundAnimation } from './motionKeyframes'
import { definitions } from './playbackSource'
import { indexPlayback, members, resolveEffect, type Row } from './playbackIndex'
import { planPlayback } from './playbackEdit'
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

  it('keeps a self-declared timeline on its own element instead of an ancestor', () => {
    const rows: Row[] = [
      { key: 'outer', parentKey: null, file: 'p.astro',
        classes: prefix + '[view-timeline-name:--split] ' + prefix + 'animate-split-t1 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
      { key: 'inner', parentKey: 'outer', file: 'p.astro',
        classes: prefix + '[view-timeline-name:--split] ' + prefix + 'animate-split-box ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
      { key: 'child', parentKey: 'inner', file: 'p.astro',
        classes: prefix + 'animate-split-t2 ' + prefix + '[animation-timeline:--split]', tag: 'DIV' },
    ]
    const all = indexPlayback(rows, splitDefs())
    const outer = all.find(b => b.row.key === 'outer')!
    const inner = all.find(b => b.row.key === 'inner')!
    const child = all.find(b => b.row.key === 'child')!
    expect([outer.problem, inner.problem, child.problem]).toEqual([null, null, null])
    expect(outer.group).toBe(JSON.stringify(['p.astro', 'outer', '--split']))
    expect(inner.group).toBe(JSON.stringify(['p.astro', 'inner', '--split']))
    expect(child.group).toBe(inner.group)
    expect(outer.group).not.toBe(inner.group)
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

describe('shadowed direct fallback on a descendant path', () => {
  const chained = 'lg:motion-safe:supports-[animation-timeline:view()]:supports-[scale:calc(1px/1px)]:'
  const guarded = 'lg:motion-safe:supports-[(animation-timeline:view())_and_(scale:calc(1px/1px))]:[&>div>div]:'
  const siteDefs = () => definitions([
    ['tailwind/pages.mjs', readFileSync(join(__dirname, '__fixtures__/landing/tailwind/pages.mjs'), 'utf8')],
    ['tailwind/mocks-fade.mjs', readFileSync(join(__dirname, '__fixtures__/landing/tailwind/mocks-fade.mjs'), 'utf8')],
  ])
  const bind = (name: string, p: string) =>
    [p + 'animate-' + name, p + '[animation-timeline:--split]', p + '[animation-range:' + range + ']'].join(' ')
  const siteRows = (opts: { directPrefix?: string; directExtra?: string; directProblem?: string } = {}): Row[] => {
    const row = (key: string, parentKey: string | null, tag: string, classes: string, problem?: string): Row =>
      ({ key, parentKey, file: 'src/pages/index.astro', classes, tag, ...(problem ? { problem } : {}) })
    const direct = opts.directPrefix ?? chained
    const directClasses = [bind('fade-scene', direct), opts.directExtra]
      .filter(Boolean).join(' ')
    return [
      row('track', null, 'SECTION', prefix + '[view-timeline-name:--split]'),
      row('box', 'track', 'DIV', 'mx-auto ' + bind('split-box', prefix) + ' ' + bind('fx-scene-early', guarded)),
      row('inside', 'box', 'DIV', ''),
      row('scene', 'inside', 'DIV', directClasses, opts.directProblem),
      ...['split-t1', 'split-t2', 'split-t3', 'split-pause-in'].map(n => row(n, 'track', 'DIV', bind(n, prefix))),
    ]
  }

  it('excludes the shadowed direct fallback initially, after a group mode change and on a single detach', () => {
    expect(guarded).toBe(scene)
    const rows = siteRows()
    const all = indexPlayback(rows, siteDefs())
    expect(all.filter(b => b.def.name === 'fade-scene')).toHaveLength(0)
    const box = all.find(b => b.def.name === 'split-box')!
    const group = members(all, box)
    expect(group).toHaveLength(6)
    expect(new Set(group.map(b => b.row.key)).size).toBe(5)
    expect(group.find(b => b.def.name === 'sqm-fx-scene-early')?.prefix).toBe(guarded)

    const once = planPlayback(all, box.id, 'once', 'group')
    expect(once).toHaveLength(5)
    expect(once.map(e => e.key)).not.toContain('scene')
    const onceRows = rows.map(r => ({ ...r, classes: once.find(e => e.key === r.key)?.classes ?? r.classes }))
    expect(onceRows.find(r => r.key === 'scene')?.classes).toBe(rows.find(r => r.key === 'scene')?.classes)
    const timed = indexPlayback(onceRows, siteDefs())
    expect(timed.filter(b => b.def.name === 'fade-scene')).toHaveLength(0)
    const timedBox = timed.find(b => b.def.name === 'split-box')!
    expect(members(timed, timedBox)).toHaveLength(6)
    expect(new Set(members(timed, timedBox).map(b => b.row.key)).size).toBe(5)

    const sceneBinding = all.find(b => b.def.name === 'sqm-fx-scene-early')!
    const detached = planPlayback(all, sceneBinding.id, 'loop', 'detach')
    const detachedRows = rows.map(r => ({ ...r, classes: detached.find(e => e.key === r.key)?.classes ?? r.classes }))
    expect(detachedRows.find(r => r.key === 'scene')?.classes).toBe(rows.find(r => r.key === 'scene')?.classes)
    const solo = indexPlayback(detachedRows, siteDefs())
    expect(solo.filter(b => b.def.name === 'fade-scene')).toHaveLength(0)
    expect(members(solo, solo.find(b => b.def.name === 'sqm-fx-scene-early')!)).toHaveLength(1)
  })

  it('keeps different guards, malformed bindings and important overrides in membership', () => {
    const different = indexPlayback(siteRows({ directPrefix: chained + 'dark:' }), siteDefs())
    expect(different.some(b => b.def.name === 'fade-scene')).toBe(true)
    expect(members(different, different.find(b => b.def.name === 'split-box')!)).toHaveLength(7)

    const malformed = indexPlayback(siteRows({ directProblem: 'Dynamic class expression' }), siteDefs())
    const broken = malformed.find(b => b.def.name === 'fade-scene')
    expect(broken).toBeTruthy()
    expect(broken?.problem).toMatch(/dynamic/i)

    const important = indexPlayback(siteRows({ directExtra: chained + '!animate-fade-scene' }), siteDefs())
    expect(important.some(b => b.def.name === 'fade-scene')).toBe(true)
  })

  it('does not treat a reversed descendant path as shadowing the direct binding', () => {
    const rows = siteRows()
    const reversed = rows.map(r => r.key === 'box'
      ? { ...r, classes: 'mx-auto ' + bind('split-box', prefix) }
      : r.key === 'scene'
        ? { ...r, classes: r.classes + ' ' + bind('fx-scene-early', guarded) }
        : r)
    const all = indexPlayback(reversed, siteDefs())
    expect(all.some(b => b.def.name === 'fade-scene')).toBe(true)
  })

  it('does not hide a direct binding whose named timeline owner or name differs', () => {
    const rows = siteRows()
    rows[0] = { ...rows[0], classes: prefix + '[view-timeline-name:--split] [view-timeline-name:--other]' }
    rows[1] = { ...rows[1], classes: 'mx-auto ' + bind('split-box', prefix) + ' ' + [
      guarded + 'animate-fx-scene-early',
      guarded + '[animation-timeline:--other]',
      guarded + '[animation-range:' + range + ']',
    ].join(' ') }
    const all = indexPlayback(rows, siteDefs())
    expect(all.some(b => b.def.name === 'fade-scene')).toBe(true)
    expect(all.find(b => b.def.name === 'sqm-fx-scene-early')?.problem).toBeNull()
  })

  it('keeps the stronger descendant rule with a distinct range in either row order', () => {
    // Equal guards: the tag-only descendant selector has strictly higher specificity (type selectors),
    // so equal-origin non-important declarations win regardless of source/scan order.
    const distinct = 'exit-crossing_0px_exit-crossing_calc(2*var(--split-step))'
    const build = (reverse: boolean) => {
      const rows = siteRows()
      rows.find(r => r.key === 'scene')!.classes = [
        chained + 'animate-fade-scene',
        chained + '[animation-timeline:--split]',
        chained + '[animation-range:' + distinct + ']',
      ].join(' ')
      return reverse ? [...rows].reverse() : rows
    }
    for (const reverse of [false, true]) {
      const all = indexPlayback(build(reverse), siteDefs())
      expect(all.filter(b => b.def.name === 'fade-scene')).toHaveLength(0)
      const winner = all.find(b => b.def.name === 'sqm-fx-scene-early')!
      expect(winner.range).toBe(range)
      expect(members(all, all.find(b => b.def.name === 'split-box')!)).toHaveLength(6)
    }
  })
})

describe('unpaired timeline references and competing longhands', () => {
  const defs = () => definitions([['x.mjs',
    'export default {animation:{box:"box ease both",spin:"spin 1s linear infinite"}}']])
  const owner = { key: 'owner', file: 'x.astro', parentKey: null, classes: '[view-timeline-name:--a]', tag: 'DIV' }
  const row = (key: string, classes: string, parentKey = 'owner'): Row => ({ ...owner, key, classes, parentKey })
  const box = row('box', 'animate-box [animation-timeline:--a]')
  const cases: [string, RegExp][] = [
    ['[animation-name:third] [animation-timeline:--a]', /unpaired|reference/i],
    ['animate-[third_1s] [animation-timeline:--a]', /unpaired|reference/i],
    ['animate-spin animate-box [animation-timeline:--a]', /multiple animation utilities/i],
    ['animate-spin [animation-timeline:--a] [animation-delay:var(--d)]', /animation-delay|competing longhand/i],
    ['animate-spin [animation-timeline:--a] ![animation-timeline:view()]',
      /^important animation-timeline longhand conflicts with playback: !\[animation-timeline:view\(\)\]$/],
    ['[animation-timeline:--a] md:animate-spin', /unpaired|reference/i],
    ['[--sq-motion-timeline:timeline(--a)]', /unpaired|dormant|reference/i],
  ]

  it('refuses the affected owner group without locking an unrelated owner', () => {
    for (const [otherClasses, expected] of cases) {
      const ownerB = { key: 'ownerB', file: 'y.astro', parentKey: null, classes: '[view-timeline-name:--b]', tag: 'DIV' }
      const rows: Row[] = [
        owner, box, row('other', otherClasses),
        ownerB,
        { ...box, key: 'boxB', parentKey: 'ownerB', file: 'y.astro', classes: 'animate-box [animation-timeline:--b]' },
      ]
      const all = indexPlayback(rows, defs())
      const binding = all.find(b => b.row.key === 'box')!
      expect(binding.problem, otherClasses).toMatch(expected)
      const group = all.filter(b => b.group && b.group === binding.group && !b.detached)
      expect(() => planPlayback(all, binding.id, 'once', group.length === 1 ? 'single' : 'group'), otherClasses).toThrow()
      expect(all.find(b => b.row.key === 'boxB')?.problem, otherClasses).toBeNull()
    }
  })

  it('rejects non-important duration and iteration longhand expressions', () => {
    const all = indexPlayback([
      owner,
      row('duration', 'animate-spin [animation-duration:var(--dur)]'),
      row('iterations', 'animate-spin [animation-iteration-count:var(--iters)]'),
    ], defs())
    expect(all.find(b => b.row.key === 'duration')?.problem)
      .toMatch(/conflicting animation-duration longhand var\(--dur\)/)
    expect(all.find(b => b.row.key === 'iterations')?.problem)
      .toMatch(/conflicting animation-iteration-count longhand var\(--iters\)/)
  })

  it('refuses important-only timeline references on the named owner and keeps unrelated owners editable', () => {
    const ownerB = { key: 'ownerB', file: 'y.astro', parentKey: null, classes: '[view-timeline-name:--b]', tag: 'DIV' }
    const boxB = { ...box, key: 'boxB', parentKey: 'ownerB', file: 'y.astro', classes: 'animate-box [animation-timeline:--b]' }
    const lockedA = indexPlayback([
      owner, box, row('importantA', 'animate-spin ![animation-timeline:--a]'),
      ownerB, boxB,
    ], defs())
    expect(lockedA.find(b => b.row.key === 'box')?.problem)
      .toMatch(/^unpaired important native timeline reference --a/)
    expect(lockedA.find(b => b.row.key === 'boxB')?.problem).toBeNull()

    // Nested ownerB --b above ownerA --a: an important reference to --b locks the named owner B, not --a.
    const ownerA = { ...owner, key: 'ownerA', parentKey: 'ownerB', file: 'y.astro' }
    const boxA = { ...box, key: 'boxA', parentKey: 'ownerA', file: 'y.astro', classes: 'animate-box [animation-timeline:--a]' }
    const conflicting = indexPlayback([
      ownerB, boxB, ownerA, boxA,
      { ...owner, key: 'otherA', parentKey: 'ownerA', file: 'y.astro', classes: 'animate-spin ![animation-timeline:--b]' },
    ], defs())
    expect(conflicting.find(b => b.row.key === 'boxB')?.problem)
      .toMatch(/^unpaired important native timeline reference --b/)
    expect(conflicting.find(b => b.row.key === 'boxA')?.problem).toBeNull()
  })
})
