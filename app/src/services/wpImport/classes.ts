/**
 * WordPress import: one computed declaration → one Tailwind class, exact value. The editor tidies values to the
 * scale when the user edits. Anything without a utility (or a bare keyword like `normal`, which Tailwind's scale
 * would misread) becomes an arbitrary property `[prop:value]`.
 */
const KEYWORD: Record<string, Record<string, string>> = {
  display: { block: 'block', flex: 'flex', grid: 'grid', inline: 'inline', 'inline-block': 'inline-block', 'inline-flex': 'inline-flex',
    'inline-grid': 'inline-grid', none: 'hidden', contents: 'contents', 'list-item': 'list-item', table: 'table',
    'table-row': 'table-row', 'table-cell': 'table-cell' },
  position: { static: 'static', relative: 'relative', absolute: 'absolute', fixed: 'fixed', sticky: 'sticky' },
  'flex-direction': { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' },
  'flex-wrap': { wrap: 'flex-wrap', nowrap: 'flex-nowrap', 'wrap-reverse': 'flex-wrap-reverse' },
  'justify-content': { 'flex-start': 'justify-start', start: 'justify-start', center: 'justify-center', 'flex-end': 'justify-end',
    end: 'justify-end', 'space-between': 'justify-between', 'space-around': 'justify-around', 'space-evenly': 'justify-evenly' },
  'align-items': { 'flex-start': 'items-start', start: 'items-start', center: 'items-center', 'flex-end': 'items-end', end: 'items-end',
    baseline: 'items-baseline', stretch: 'items-stretch' },
  'align-self': { auto: 'self-auto', 'flex-start': 'self-start', start: 'self-start', center: 'self-center', 'flex-end': 'self-end',
    end: 'self-end', stretch: 'self-stretch', baseline: 'self-baseline' },
  'align-content': { 'flex-start': 'content-start', center: 'content-center', 'flex-end': 'content-end',
    'space-between': 'content-between', 'space-around': 'content-around', stretch: 'content-stretch' },
  'text-align': { left: 'text-left', start: 'text-start', center: 'text-center', right: 'text-right', end: 'text-end', justify: 'text-justify' },
  'text-transform': { uppercase: 'uppercase', lowercase: 'lowercase', capitalize: 'capitalize', none: 'normal-case' },
  'font-style': { italic: 'italic', normal: 'not-italic' },
  'text-decoration-line': { underline: 'underline', 'line-through': 'line-through', overline: 'overline', none: 'no-underline' },
  'white-space': { normal: 'whitespace-normal', nowrap: 'whitespace-nowrap', pre: 'whitespace-pre', 'pre-line': 'whitespace-pre-line',
    'pre-wrap': 'whitespace-pre-wrap' },
  'overflow-x': { visible: 'overflow-x-visible', hidden: 'overflow-x-hidden', auto: 'overflow-x-auto', scroll: 'overflow-x-scroll', clip: 'overflow-x-clip' },
  'overflow-y': { visible: 'overflow-y-visible', hidden: 'overflow-y-hidden', auto: 'overflow-y-auto', scroll: 'overflow-y-scroll', clip: 'overflow-y-clip' },
  'object-fit': { contain: 'object-contain', cover: 'object-cover', fill: 'object-fill', none: 'object-none', 'scale-down': 'object-scale-down' },
  visibility: { visible: 'visible', hidden: 'invisible' },
  'box-sizing': { 'border-box': 'box-border', 'content-box': 'box-content' },
  'background-repeat': { repeat: 'bg-repeat', 'no-repeat': 'bg-no-repeat', 'repeat-x': 'bg-repeat-x', 'repeat-y': 'bg-repeat-y' },
  'background-size': { cover: 'bg-cover', contain: 'bg-contain', auto: 'bg-auto' },
  width: { auto: 'w-auto', '100%': 'w-full' },
  height: { auto: 'h-auto', '100%': 'h-full', '100vh': 'h-screen' },
  'min-height': { '100vh': 'min-h-screen' },
  'margin-top': { auto: 'mt-auto' }, 'margin-right': { auto: 'mr-auto' }, 'margin-bottom': { auto: 'mb-auto' }, 'margin-left': { auto: 'ml-auto' },
  'flex-basis': { auto: 'basis-auto' },
  'font-variant-numeric': { 'tabular-nums': 'tabular-nums', 'proportional-nums': 'proportional-nums', normal: 'normal-nums' },
};
const ARBITRARY: Record<string, string> = {
  top: 'top', right: 'right', bottom: 'bottom', left: 'left', 'z-index': 'z',
  'padding-top': 'pt', 'padding-right': 'pr', 'padding-bottom': 'pb', 'padding-left': 'pl',
  'margin-top': 'mt', 'margin-right': 'mr', 'margin-bottom': 'mb', 'margin-left': 'ml',
  'row-gap': 'gap-y', 'column-gap': 'gap-x',
  width: 'w', height: 'h', 'min-width': 'min-w', 'min-height': 'min-h', 'max-width': 'max-w', 'max-height': 'max-h',
  'flex-grow': 'grow', 'flex-shrink': 'shrink', 'flex-basis': 'basis', order: 'order',
  'font-size': 'text', 'line-height': 'leading', 'letter-spacing': 'tracking', 'font-weight': 'font',
  color: 'text', 'background-color': 'bg', 'background-image': 'bg', opacity: 'opacity', 'box-shadow': 'shadow',
  'border-top-width': 'border-t', 'border-right-width': 'border-r', 'border-bottom-width': 'border-b', 'border-left-width': 'border-l',
  'border-top-color': 'border-t', 'border-right-color': 'border-r', 'border-bottom-color': 'border-b', 'border-left-color': 'border-l',
  'border-top-left-radius': 'rounded-tl', 'border-top-right-radius': 'rounded-tr',
  'border-bottom-right-radius': 'rounded-br', 'border-bottom-left-radius': 'rounded-bl',
  'grid-template-columns': 'grid-cols', 'grid-template-rows': 'grid-rows', 'grid-column-start': 'col-start', 'grid-column-end': 'col-end',
  'grid-row-start': 'row-start', 'grid-row-end': 'row-end', 'object-position': 'object',
};
const isKeyword = (v: string) => /^[a-z-]+$/i.test(v);

function escapeArbitrary(value: string): string {
  return value.trim().replace(/"/g, "'").replace(/,\s+/g, ',').replace(/_/g, '\\_').replace(/\s+/g, '_');
}

export function classFor(prop: string, value: string): string {
  const keyword = KEYWORD[prop]?.[value];
  if (keyword) return keyword;
  const prefix = ARBITRARY[prop];
  if (prefix && !isKeyword(value)) return `${prefix}-[${escapeArbitrary(value)}]`;
  return `[${prop}:${escapeArbitrary(value)}]`;
}
