import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { definitions, millis, splitToken } from './playbackSource'

const file = 'tailwind/pages.mjs'
const src = readFileSync(join(__dirname, '__fixtures__/landing', file), 'utf8')

it('retains the selector and resolves an alias with no clock', () => {
  const p = 'lg:motion-safe:supports-[animation-timeline:view()]:[&>div>div]:'
  expect(splitToken(p + 'animate-fx-scene-early')).toEqual([p, 'animate-fx-scene-early'])
  expect(definitions([[file, src]]).get('fx-scene-early')).toMatchObject({
    file, name: 'sqm-fx-scene-early', ms: null, easing: 'step-end', fill: 'both', problem: null
  })
})

describe('splitToken', () => {
  it('ignores colons inside brackets, functions, quotes and escapes', () => {
    expect(splitToken('hover:[&:hover]:animate-spin')).toEqual(['hover:[&:hover]:', 'animate-spin'])
    expect(splitToken('supports-[selector(:has(*))]:animate-x')).toEqual(['supports-[selector(:has(*))]:', 'animate-x'])
    expect(splitToken('a\\:b:c')).toEqual(['a\\:b:', 'c'])
    expect(splitToken('content-[\'a:b\']:animate-x')).toEqual(['content-[\'a:b\']:', 'animate-x'])
    expect(splitToken('animate-x')).toEqual(['', 'animate-x'])
  })
})

describe('millis', () => {
  it('converts seconds and milliseconds and rejects expressions', () => {
    expect(millis('1.25s')).toBe(1250)
    expect(millis('1.001s')).toBe(1001)
    expect(millis('0.0005s')).toBe(0.5)
    expect(millis('0.5ms')).toBe(0.5)
    expect(millis('250ms')).toBe(250)
    expect(millis('calc(1s + 2s)')).toBeNull()
    expect(millis('-0.5s')).toBe(-500)
    expect(millis('2')).toBeNull()
    expect(millis('var(--t)')).toBeNull()
  })
})

it('distinguishes function commas from multiple animations', () => {
  const text = "const animation={a:'fade .4s cubic-bezier(0,0,1,1) both',b:'a 1s, b 2s',c:'spin var(--t) linear'}"
  const d = definitions([[file, text]])
  expect(d.get('a')).toMatchObject({name:'fade', ms:400, delay:0, problem:null})
  expect(d.get('b')?.problem).toMatch(/multiple/i)
  expect(d.get('c')?.problem).toContain('var(--t)')
})

describe('definitions', () => {
  it('uses CSS defaults and decodes the first two times', () => {
    const text = "const animation = {a:'fade', d:'fade 2s 300ms 2 ease-in reverse forwards', e:'fade 1s infinite alternate'}"
    const d = definitions([['p.mjs', text]])
    expect(d.get('a')).toMatchObject({
      name: 'fade', ms: null, delay: 0, iterations: 1, easing: 'ease', direction: 'normal', fill: 'none', problem: null
    })
    expect(d.get('d')).toMatchObject({
      ms: 2000, delay: 300, iterations: 2, easing: 'ease-in', direction: 'reverse', fill: 'forwards', problem: null
    })
    expect(d.get('e')).toMatchObject({ ms: 1000, iterations: Infinity, direction: 'alternate', problem: null })
    expect(d.get('d')!.text).toBe("d:'fade 2s 300ms 2 ease-in reverse forwards'")
  })

  it('reads the fixture animation map without running its module', () => {
    const d = definitions([[file, src]])
    expect(d.get('split-box')).toMatchObject({
      file, name: 'split-box', ms: null, easing: 'ease-in-out', fill: 'both', problem: null
    })
    expect(d.get('dl-sat')?.problem).toMatch(/multiple/i)
    expect(d.get('dl-sat-b')?.problem).toContain('var(--dl-t)')
  })

  it('marks unknown tokens, unresolved names, empty values and extra times unsafe', () => {
    const text = "const animation = {u:'fade 1s wobble', n:'var(--name) linear', e:'', t:'fade 1s 2s 3s'}"
    const d = definitions([['p.mjs', text]])
    expect(d.get('u')!.problem).toMatch(/unknown/i)
    expect(d.get('u')!.problem).toContain('wobble')
    expect(d.get('n')!.problem).toMatch(/name/i)
    expect(d.get('n')!.problem).toContain('var(--name)')
    expect(d.get('e')!.problem).toMatch(/name/i)
    expect(d.get('t')!.problem).toMatch(/time/i)
  })

  it('marks a code value as built by code', () => {
    const d = definitions([['p.mjs', "export default { animation: { a: build('fade'), b: 'fade 1s' } }"]])
    expect(d.get('a')!.problem).toMatch(/code/i)
    expect(d.get('b')!.problem).toBeNull()
  })

  it('marks definitions before an ambiguous spread unsafe but keeps later literals', () => {
    const d = definitions([['p.mjs', "const animation = { a: 'fade 1s', ...other, b: 'spin 2s', ...more }"]])
    expect(d.get('a')!.problem).toMatch(/spread/i)
    expect(d.get('b')!.problem).toMatch(/spread/i)
    const e = definitions([['p.mjs', "const animation = { ...other, c: 'fade 1s' }"]])
    expect(e.get('c')!.problem).toBeNull()
  })

  it('visits parts in merge order and skips missing files', () => {
    const d = definitions([
      ['first.mjs', "const animation = { a: 'first 1s', b: 'first 2s' }"],
      ['missing.mjs', null],
      ['second.mjs', "const animation = { a: 'second 3s' }"],
    ])
    expect(d.get('a')).toMatchObject({ file: 'second.mjs', name: 'second', ms: 3000 })
    expect(d.get('b')).toMatchObject({ file: 'first.mjs', name: 'first', ms: 2000 })
  })

  it('marks earlier definitions shadowed by a malformed map', () => {
    const crossFile = definitions([
      ['first.mjs', "const animation = { a: 'fade 1s', b: 'spin 2s' }"],
      ['broken.mjs', "const animation = { c: 'fade 1s'"],
    ])
    expect(crossFile.get('a')!.problem).toMatch(/malformed animation map/i)
    expect(crossFile.get('b')!.problem).toMatch(/malformed animation map/i)
    expect(crossFile.get('c')).toBeUndefined()
    const sameFile = definitions([
      ['p.mjs', "const animation = { a: 'fade 1s' }\nconst animation = { b: "],
    ])
    expect(sameFile.get('a')!.problem).toMatch(/malformed animation map/i)
  })

  it('ignores candidate maps inside comments and strings and reads a quoted key map', () => {
    const text = [
      "// const animation = { c: 'fade 1s' }",
      "/* animation: { d: 'spin 2s' } */",
      'const note = "animation: { e: \'fade 1s\' }"',
      "const template = `animation: { f: 'fade 1s' }`",
      "export default { 'animation': { a: 'fade 1s' } }",
      "const animation = { g: 'spin 2s' }",
    ].join('\n')
    const d = definitions([['p.mjs', text]])
    expect([...d.keys()]).toEqual(['a', 'g'])
    expect(d.get('a')).toMatchObject({ name: 'fade', ms: 1000, problem: null })
    expect(d.get('g')).toMatchObject({ name: 'spin', ms: 2000, problem: null })
  })
})
