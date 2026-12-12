/** #141: italic lives in the weight dropdown, as the font's styles (Figma): Regular, Italic, Medium, Medium Italic… */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/assets/icons', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map(k => [k, () => null]));
});
vi.mock('@/store/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/hooks')>();
  const Y = await import('yjs');
  const doc = new Y.Doc();
  return { ...actual, useEditorDoc: () => doc, useYjsValue: <T,>(selector: (d: import('yjs').Doc) => T) => selector(doc), useDispatch: () => () => true };
});

import { TypographyBlock } from '../TypographyBlock';

const weight = () => screen.getByLabelText('Font weight') as HTMLInputElement;

const pick = (classes: string, label: string) => {
  const spy = vi.fn();
  render(<TypographyBlock classes={classes} onClassesChange={spy} />);
  fireEvent.click(screen.getByLabelText('Font weight options'));
  fireEvent.click(screen.getByText(label));
  return spy.mock.calls.at(-1);
};

const type = (classes: string, text: string) => {
  const spy = vi.fn();
  render(<TypographyBlock classes={classes} onClassesChange={spy} />);
  weight().focus();
  fireEvent.change(weight(), { target: { value: text } });
  fireEvent.keyDown(weight(), { key: 'Enter' });
  return spy.mock.calls.at(-1)?.[0] as string | undefined;
};

const sorted = (classes?: string) => classes?.split(' ').sort();

describe('TypographyBlock: italic in the weight dropdown', () => {
  it('lists each weight and its italic, in the font-style order', () => {
    render(<TypographyBlock classes="" onClassesChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Font weight options'));
    const items = screen.getAllByRole('menuitem').map(i => i.textContent);
    expect(items.slice(0, 6)).toEqual(['Thin', 'Thin Italic', 'Light', 'Light Italic', 'Regular', 'Italic']);
    expect(items.at(-1)).toBe('Black Italic');
  });

  it('Bold Italic writes the weight and italic, keeping the other classes; owns both', () => {
    const [classes, owns] = pick('text-lg p-4', 'Bold Italic')!;
    expect(sorted(classes)).toEqual(['font-bold', 'italic', 'p-4', 'text-lg']);
    expect(owns('font-bold')).toBe(true);
    expect(owns('italic')).toBe(true);
    expect(owns('underline')).toBe(false);
  });

  it('Italic is Regular Italic: no weight token', () => expect(pick('font-bold', 'Italic')![0]).toBe('italic'));

  it('an upright weight drops italic', () => expect(sorted(pick('font-bold italic', 'Medium')![0])).toEqual(['font-medium']));

  it('an upright weight keeps not-italic (it cancels an inherited italic)', () =>
    expect(sorted(pick('not-italic', 'Bold')![0])).toEqual(['font-bold', 'not-italic']));

  it('italic replaces not-italic', () => expect(pick('not-italic', 'Italic')![0]).toBe('italic'));

  it.each([
    ['font-bold italic', 'Bold Italic'],
    ['italic', 'Italic'],
    ['font-[650] italic', '650 Italic'],
    ['font-[650]', '650'],
    ['not-italic font-bold', 'Bold'],
  ])('%s reads as %s', (classes, label) => {
    render(<TypographyBlock classes={classes} onClassesChange={vi.fn()} />);
    expect(weight().value).toBe(label);
  });

  it.each([
    ['', 'bold italic', 'font-bold italic'],
    ['', '650 italic', 'font-[650] italic'],
    ['italic', '650', 'font-[650]'],   // what you type is what you get
  ])('%s: typing %s writes %s', (classes, text, written) => expect(sorted(type(classes, text))).toEqual(sorted(written)));

  it('↑/↓ on a typed weight keeps its italic', () => {
    const spy = vi.fn();
    render(<TypographyBlock classes="font-[650] italic" onClassesChange={spy} />);
    weight().focus();
    fireEvent.keyDown(weight(), { key: 'ArrowUp' });
    expect(sorted(spy.mock.calls.at(-1)?.[0])).toEqual(['font-[651]', 'italic']);
  });
});
