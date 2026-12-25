/** Owner 2026-12-25: holding ↑ in the size field saved every step; the file writes that followed locked the panel for seconds.
 *  Every stepping field of the panel paints each step and saves the burst ONCE. */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/assets/icons', async (importOriginal) => {
  const mocked: Record<string, unknown> = {};
  for (const key of Object.keys(await importOriginal<Record<string, unknown>>())) mocked[key] = () => null;
  return mocked;
});
vi.mock('@/store/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/hooks')>();
  const Y = await import('yjs');
  const doc = new Y.Doc();
  return { ...actual, useEditorDoc: () => doc, useYjsValue: <T,>(selector: (d: import('yjs').Doc) => T) => selector(doc), useDispatch: () => () => true };
});

import { TypographyBlock } from '../TypographyBlock';
import { LayoutAppearanceBlock } from '../LayoutAppearanceBlock';
import { GestureHostContext, STEP_COMMIT_IDLE_MS, getGestureScope, type GestureHost } from '@/components/ui/valueGesture';

let calls: Array<{ scope: string; classes: string }>;
let saved: string;
const commits = () => calls.filter(c => c.scope === 'commit').map(c => c.classes);
/** The class store: a preview and a save both show at once; an abort shows the saved classes. */
function Panel({ block, start }: { block: 'type' | 'layout'; start: string }) {
  const [classes, setClasses] = useState(start);
  const [host] = useState<GestureHost>(() => ({ pin: 'k', hold: () => () => {}, undo: vi.fn(), abort: () => setClasses(saved) }));
  const change = (next: string) => {
    const scope = getGestureScope(); calls.push({ scope, classes: next });
    if (scope === 'commit') saved = next;
    if (scope !== 'stash') setClasses(next);
  };
  return <GestureHostContext.Provider value={host}>{block === 'type'
    ? <TypographyBlock classes={classes} onClassesChange={change} />
    : <LayoutAppearanceBlock classes={classes} onClassesChange={change} isGridChild parentGridCols={12} parentGridRows={12} />}</GestureHostContext.Provider>;
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const idle = () => act(() => { vi.advanceTimersByTime(STEP_COMMIT_IDLE_MS + 5); });
beforeEach(() => { vi.useFakeTimers(); calls = []; });
afterEach(() => { vi.useRealTimers(); });

describe('an arrow burst is one save', () => {
  it.each([
    ['type', 'Font size', 'text-[42px]', 'text-[47px]'],
    ['type', 'Font weight', 'font-[650]', 'font-[655]'],
    ['type', 'Line height', 'leading-[20px]', 'leading-[25px]'],
    ['type', 'Letter spacing', 'tracking-[2px]', 'tracking-[7px]'],
    ['layout', 'Max width', 'max-w-[300px]', 'max-w-[305px]'],
    ['layout', 'Grid columns', 'grid grid-cols-2', 'grid grid-cols-7'],
    ['layout', 'Column start', 'col-start-2', 'col-start-7'],
  ] as const)('%s: %s', (block, label, start, end) => {
    saved = start;
    render(<Panel block={block} start={start} />);
    field(label).focus();
    for (let i = 0; i < 5; i++) fireEvent.keyDown(field(label), { key: 'ArrowUp' });
    expect(calls.map(c => c.scope)).toEqual(Array(5).fill('preview'));
    idle();
    expect(commits()).toHaveLength(1);
    for (const token of end.split(' ')) expect(commits()[0].split(' ')).toContain(token);
    fireEvent.blur(field(label));
    idle();
    expect(commits()).toHaveLength(1);
  });

  it('size: steps walk the presets and the px between them, in the field too', () => {
    saved = 'text-base';
    render(<Panel block="type" start="text-base" />);
    field('Font size').focus();
    fireEvent.keyDown(field('Font size'), { key: 'ArrowUp' });
    expect(field('Font size').value).toBe('17');
    fireEvent.keyDown(field('Font size'), { key: 'ArrowUp' });
    expect(field('Font size').value).toBe('18');
    fireEvent.keyDown(field('Font size'), { key: 'Enter' });
    expect(commits()).toEqual(['text-lg']);
  });

  it('size: an arrow steps from the typed number; typing after a step wins', () => {
    saved = 'text-base';
    render(<Panel block="type" start="text-base" />);
    field('Font size').focus();
    fireEvent.change(field('Font size'), { target: { value: '30' } });
    fireEvent.keyDown(field('Font size'), { key: 'ArrowUp' });
    expect(field('Font size').value).toBe('31');
    fireEvent.change(field('Font size'), { target: { value: '50' } });
    fireEvent.keyDown(field('Font size'), { key: 'Enter' });
    idle();
    expect(saved).toBe('text-[50px]');
  });

  it('size: Esc puts the stepped value back and saves nothing', () => {
    saved = 'text-[42px]';
    render(<Panel block="type" start="text-[42px]" />);
    field('Font size').focus();
    fireEvent.keyDown(field('Font size'), { key: 'ArrowUp' });
    fireEvent.keyDown(field('Font size'), { key: 'Escape' });
    idle();
    expect(field('Font size').value).toBe('42');
    expect(commits()).toEqual([]);
  });
});
