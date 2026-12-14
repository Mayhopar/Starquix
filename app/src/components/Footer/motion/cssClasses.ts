/**
 * A key point's CSS as Tailwind classes, so the Design bar shows it while recording (design:
 * docs/plans/2026-12-14-motion-v3-design.md, section 4). A property maps to its class prefix with an arbitrary value
 * (max-height 28px is max-h-[28px]); a keyword maps to its named class (visibility hidden is invisible); any other
 * property becomes an arbitrary property ([mix-blend-mode:multiply]). Custom properties are left out: they stay
 * read-only (decision 5).
 */
import { parseClasses } from '@/components/DesignBar/utils';
import { VARIANT_LEAD } from '@/components/DesignBar/variantCell';
import { getPropertyGroup } from '@/core/classes/properties';
import type { Css } from './motionKeyframes';

const PREFIX: Record<string, string> = {
  width: 'w', height: 'h', 'min-width': 'min-w', 'max-width': 'max-w', 'min-height': 'min-h', 'max-height': 'max-h',
  'padding-top': 'pt', 'padding-right': 'pr', 'padding-bottom': 'pb', 'padding-left': 'pl',
  'margin-top': 'mt', 'margin-right': 'mr', 'margin-bottom': 'mb', 'margin-left': 'ml',
  'row-gap': 'gap-y', 'column-gap': 'gap-x', top: 'top', right: 'right', bottom: 'bottom', left: 'left', 'z-index': 'z',
  opacity: 'opacity', 'background-color': 'bg', 'background-image': 'bg', color: 'text',
  'border-top-color': 'border-t', 'border-right-color': 'border-r', 'border-bottom-color': 'border-b', 'border-left-color': 'border-l',
  'border-top-width': 'border-t', 'border-right-width': 'border-r', 'border-bottom-width': 'border-b', 'border-left-width': 'border-l',
  'border-top-left-radius': 'rounded-tl', 'border-top-right-radius': 'rounded-tr',
  'border-bottom-right-radius': 'rounded-br', 'border-bottom-left-radius': 'rounded-bl',
  'font-size': 'text', 'font-weight': 'font', 'font-family': 'font', 'line-height': 'leading', 'letter-spacing': 'tracking',
  'box-shadow': 'shadow', 'flex-grow': 'grow', 'flex-shrink': 'shrink', order: 'order',
  'grid-template-columns': 'grid-cols', 'grid-template-rows': 'grid-rows', 'text-decoration-color': 'decoration',
  fill: 'fill', stroke: 'stroke',
};
const KEYWORD: Record<string, Record<string, string>> = {
  visibility: { visible: 'visible', hidden: 'invisible', collapse: 'collapse' },
  display: { block: 'block', 'inline-block': 'inline-block', inline: 'inline', flex: 'flex', 'inline-flex': 'inline-flex',
    grid: 'grid', 'inline-grid': 'inline-grid', contents: 'contents', none: 'hidden', table: 'table' },
  position: { static: 'static', relative: 'relative', absolute: 'absolute', fixed: 'fixed', sticky: 'sticky' },
  'font-style': { italic: 'italic', normal: 'not-italic' },
  'text-align': { left: 'text-left', center: 'text-center', right: 'text-right', justify: 'text-justify', start: 'text-start', end: 'text-end' },
};
/** Tailwind 3.4 reads text-[var(--x)] and border-t-[var(--x)] as colors (core/classes/constants.ts): a length needs the hint. */
const LENGTH_HINT = new Set(['font-size', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width']);
const arbitrary = (v: string) => v.trim().replace(/,\s+/g, ',').replace(/\s+/g, '_');

/** Each class for a key point's CSS, and the property it shows. */
export function cssToClasses(css: Css): Map<string, string> {
  const out = new Map<string, string>();
  for (const [prop, value] of Object.entries(css)) {
    if (prop.startsWith('--') || prop === 'animation-timing-function') continue;
    const named = KEYWORD[prop]?.[value.trim()];
    const prefix = PREFIX[prop];
    const v = LENGTH_HINT.has(prop) && value.includes('var(') ? `length:${value}` : value;
    out.set(named ?? (prefix ? `${prefix}-[${arbitrary(v)}]` : `[${prop}:${arbitrary(v)}]`), prop);
  }
  return out;
}

/** A class split at its variant lead (lg:, hover:, [@supports...]:). */
export const split = (t: string) => { const lead = VARIANT_LEAD.exec(t)![1]; return { lead, base: t.slice(lead.length) }; };

/**
 * The classes the Design bar shows while recording: the element's own, with the key point's on the canvas breakpoint
 * (`lg:` at lg, none at xs) in place of that breakpoint's classes for the same properties. `props`: overlay class to
 * the CSS property it shows.
 */
export function overlayClasses(base: string, css: Css, breakpoint: string): { classes: string; props: Map<string, string> } {
  const lead = breakpoint === 'xs' ? '' : `${breakpoint}:`;
  const own = cssToClasses(css);
  const groups = new Set([...own.keys()].map(getPropertyGroup));
  const kept = parseClasses(base).filter(t => { const s = split(t); return !(s.lead === lead && groups.has(getPropertyGroup(s.base))); });
  const props = new Map([...own].map(([t, p]) => [lead + t, p]));
  return { classes: [...kept, ...props.keys()].join(' '), props };
}

/**
 * What a Design bar write means for the key point. `add`: new classes without their breakpoint, for the bridge to
 * resolve. `drop`: properties whose overlay class went away. A removed own class changes nothing: the element keeps it.
 * `refused`: classes on another variant (hover:, dark:, another breakpoint), which a key point cannot hold.
 * `breakpoint` is the canvas breakpoint name; at xs ('xs') only unprefixed classes count.
 */
export function recordDiff(shown: string, next: string, props: Map<string, string>, breakpoint: string): { add: string[]; drop: string[]; refused: string[] } {
  const before = new Set(parseClasses(shown));
  const after = parseClasses(next);
  const add: string[] = [];
  const refused: string[] = [];
  for (const t of after.filter(x => !before.has(x))) {
    const s = split(t);
    if (s.lead === '' || s.lead === `${breakpoint}:`) add.push(s.base); else refused.push(t);
  }
  const drop = [...before].filter(t => !after.includes(t) && props.has(t)).map(t => props.get(t)!);
  return { add, drop, refused };
}
