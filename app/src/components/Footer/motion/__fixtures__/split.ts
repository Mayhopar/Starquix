import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { definitions } from '../playbackSource'
import type { Row } from '../playbackIndex'

export const prefix = 'lg:motion-safe:supports-[animation-timeline:view()]:'
export const scene = 'lg:motion-safe:supports-[(animation-timeline:view())_and_(scale:calc(1px/1px))]:[&>div>div]:'
export const range = 'exit-crossing_0px_exit-crossing_calc(3*var(--split-step))'

export function splitRows(): Row[] {
  const row = (key: string, classes: string, parentKey: string | null = 'track'): Row =>
    ({ key, parentKey, classes, tag: 'DIV', file: 'src/pages/index.astro' })
  const bind = (name: string, p = prefix) =>
    [p + 'animate-' + name, p + '[animation-timeline:--split]', p + '[animation-range:' + range + ']'].join(' ')
  return [
    row('track', prefix + '[view-timeline-name:--split] ' + prefix + '[view-timeline-inset:var(--split-top)_0px]', null),
    row('box', 'mx-auto ' + bind('split-box') + ' ' + bind('fx-scene-early', scene)),
    ...['split-t1', 'split-t2', 'split-t3', 'split-pause-in'].map(n => row(n, bind(n))),
  ]
}

export const splitDefs = () => definitions([['tailwind/pages.mjs',
  readFileSync(join(__dirname, 'landing/tailwind/pages.mjs'), 'utf8')]])
