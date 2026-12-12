/** Issue #149: Typography's Text style picker applies a ts-* class from Variables. */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DesignBarProvider, type DesignBarContextValue } from '../../DesignBarContext';

vi.mock('@/assets/icons', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map(k => [k, () => null]));
});
vi.mock('@/store/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/hooks')>();
  const Y = await import('yjs');
  const { applyCommand } = await import('@/store/commands');
  const doc = new Y.Doc();
  const style = { type: 'text' as const, fontFamily: '', fontSize: '48px', fontWeight: '', lineHeight: '', letterSpacing: '' };
  applyCommand(doc, { type: 'ADD_VARIABLE_COLLECTION', collection: { id: 'c', name: 'V', modes: [{ id: 'm', name: 'Light', isDefault: true }], variables: [
    { id: 'a', name: 'h1', type: 'text', values: { m: style } },
    { id: 'b', name: 'body', type: 'text', values: { m: style } },
  ] } });
  return { ...actual, useEditorDoc: () => doc, useYjsValue: <T,>(sel: (d: import('yjs').Doc) => T) => sel(doc), useDispatch: () => () => true };
});

import { TypographyBlock } from '../TypographyBlock';

const tokens = (classes: string) => classes.split(/\s+/).filter(Boolean).sort();
const picker = () => screen.getByLabelText('Text style') as HTMLSelectElement;

describe('Typography → Text style', () => {
  it('lists the project text styles and shows the applied one', () => {
    render(<TypographyBlock classes="ts-h1 text-red-500" computedStyles={null} onClassesChange={vi.fn()} />);
    expect([...picker().options].map(o => o.text)).toEqual(['No text style', 'h1', 'body']);
    expect(picker().value).toBe('ts-h1');
  });

  it('applying a style drops the old one and the font/size/weight/leading/tracking utilities, keeps the rest', () => {
    const spy = vi.fn();
    render(<TypographyBlock classes="ts-h1 font-bold text-[56px] leading-tight tracking-wide font-['Inter'] text-red-500 mb-4" computedStyles={null} onClassesChange={spy} />);
    fireEvent.change(picker(), { target: { value: 'ts-body' } });
    expect(tokens(spy.mock.calls.at(-1)![0])).toEqual(tokens('ts-body text-red-500 mb-4'));
  });

  it('"No text style" removes only the ts-* class', () => {
    const spy = vi.fn();
    render(<TypographyBlock classes="ts-h1 font-bold" computedStyles={null} onClassesChange={spy} />);
    fireEvent.change(picker(), { target: { value: '' } });
    expect(tokens(spy.mock.calls.at(-1)![0])).toEqual(['font-bold']);
  });

  it('names a class whose style was deleted', () => {
    render(<TypographyBlock classes="ts-gone" computedStyles={null} onClassesChange={vi.fn()} />);
    expect(picker().selectedOptions[0].text).toBe('gone (missing)');
  });

  it('is hidden on a breakpoint/dark/state layer (md:ts-x would be a dead class)', () => {
    const ctx = { breakpointOverrides: {}, activeBreakpoint: 'md', isEditingBreakpoint: true, isEditingVariant: true,
      onRemoveBreakpointOverride: () => {}, descriptor: {} as DesignBarContextValue['descriptor'] };
    render(<DesignBarProvider value={ctx}><TypographyBlock classes="" computedStyles={null} onClassesChange={vi.fn()} /></DesignBarProvider>);
    expect(screen.queryByLabelText('Text style')).toBeNull();
  });
});
