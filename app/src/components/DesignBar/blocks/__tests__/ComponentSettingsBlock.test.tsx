/**
 * task-207 Task 4: manifest → controls. F-rows of the ledger.
 */
import { describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { ComponentSettingsBlock } from '../ComponentSettingsBlock';
import type { Manifest } from '@/core/manifest/types';

const MANIFEST: Manifest = {
  props: [
    { name: 'align', label: 'Align', control: { kind: 'enum', values: ['left', 'right'] } },
    { name: 'gap', label: 'Gap', control: { kind: 'number', unit: 'px' } },
    { name: 'caption', label: 'Caption', control: { kind: 'text' } },
  ],
};

const setup = (over: Partial<Parameters<typeof ComponentSettingsBlock>[0]> = {}) => {
  const onChange = vi.fn();
  render(
    <ComponentSettingsBlock
      name="Credit" manifest={MANIFEST} values={{ align: 'left', gap: 24 }}
      readOnly={false} onChange={onChange} {...over}
    />,
  );
  return onChange;
};

describe('ComponentSettingsBlock', () => {
  it('titles the block with the COMPONENT name, not "Media" (F4)', () => {
    setup();
    expect(screen.getByText('Credit')).toBeTruthy();
  });

  it('enum → segmented control; clicking emits the value', () => {
    const onChange = setup();
    fireEvent.click(screen.getByText('right'));
    expect(onChange).toHaveBeenCalledWith('align', 'right');
  });

  it('number → numeric field, emits a NUMBER on blur', () => {
    const onChange = setup();
    const gap = screen.getByLabelText('Gap');
    fireEvent.change(gap, { target: { value: '32' } });
    fireEvent.blur(gap);
    expect(onChange).toHaveBeenCalledWith('gap', 32);
  });

  it('clearing a numeric field emits null — removes the attr (B5)', () => {
    const onChange = setup();
    const gap = screen.getByLabelText('Gap');
    fireEvent.change(gap, { target: { value: '' } });
    fireEvent.blur(gap);
    expect(onChange).toHaveBeenCalledWith('gap', null);
  });

  /**
   * A `type="number"` input CANNOT hold "abc" — the browser (and jsdom) report
   * value "" — so the reachable outcome is the same as clearing: remove the
   * attr (B5). What must never happen is a NaN reaching the file write.
   */
  it('a non-numeric entry never emits a non-number', () => {
    const onChange = setup();
    const gap = screen.getByLabelText('Gap');
    fireEvent.change(gap, { target: { value: 'abc' } });
    fireEvent.blur(gap);
    for (const [, v] of onChange.mock.calls) {
      expect(v === null || Number.isFinite(v)).toBe(true);
    }
  });

  it('a text field emits the string on blur, and null when emptied', () => {
    const onChange = setup();
    const cap = screen.getByLabelText('Caption');
    fireEvent.change(cap, { target: { value: 'Hi' } });
    fireEvent.blur(cap);
    expect(onChange).toHaveBeenCalledWith('caption', 'Hi');
    fireEvent.change(cap, { target: { value: '' } });
    fireEvent.blur(cap);
    expect(onChange).toHaveBeenCalledWith('caption', null);
  });

  it('an out-of-enum current value leaves no segment active and stays live (B10)', () => {
    const onChange = setup({ values: { align: 'middle' } });
    fireEvent.click(screen.getByText('left'));
    expect(onChange).toHaveBeenCalledWith('align', 'left');
  });

  it('a numeric enum emits a NUMBER, not the stringified segment (A9)', () => {
    const onChange = setup({
      manifest: { props: [{ name: 'cols', label: 'Cols', control: { kind: 'enum', values: [1, 2, 3] } }] },
      values: {},
    });
    fireEvent.click(screen.getByText('2'));
    expect(onChange).toHaveBeenCalledWith('cols', 2);
  });

  it('an enum with more than 6 values is a select, not a segmented control (A8)', () => {
    const values = [1, 2, 3, 4, 5, 6, 7];
    const onChange = setup({
      manifest: { props: [{ name: 'cols', label: 'Cols', control: { kind: 'enum', values } }] },
      values: {},
    });
    const select = screen.getByLabelText('Cols');
    expect(select.tagName).toBe('SELECT');
    fireEvent.change(select, { target: { value: '7' } });
    expect(onChange).toHaveBeenCalledWith('cols', 7);
  });

  it('a boolean renders an On/Off pair and emits a real boolean', () => {
    const onChange = setup({
      manifest: { props: [{ name: 'wide', label: 'Wide', control: { kind: 'boolean' } }] },
      values: {},
    });
    fireEvent.click(screen.getByText('On'));
    expect(onChange).toHaveBeenCalledWith('wide', true);
  });

  it('slot/slots controls are NOT rendered here — the owner keeps them', () => {
    const { container } = render(
      <ComponentSettingsBlock
        name="Credit" values={{}} readOnly={false} onChange={vi.fn()}
        manifest={{ props: [{ name: 'items', label: 'Items', control: { kind: 'slots' } }] }}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('readOnly disables every control and emits nothing', () => {
    const onChange = setup({ readOnly: true });
    fireEvent.click(screen.getByText('right'));
    expect(onChange).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Gap') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Caption') as HTMLInputElement).disabled).toBe(true);
  });

  it('an empty manifest renders NOTHING — not an empty panel (A15)', () => {
    const { container } = render(
      <ComponentSettingsBlock name="Credit" manifest={{ props: [] }} values={{}}
        readOnly={false} onChange={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('resetting one option', () => {
  const OPTIONS: Manifest = {
    props: [
      { name: 'size', label: 'Size', control: { kind: 'enum', values: ['S', 'L'] } },
      { name: 'cols', label: 'Cols', control: { kind: 'enum', values: [1, 2, 3, 4, 5, 6, 7] } },
      { name: 'icon', label: 'Icon', control: { kind: 'boolean' } },
      { name: 'label', label: 'Label', control: { kind: 'text' } },
      { name: 'count', label: 'Count', control: { kind: 'number', unit: 'px' } },
    ],
  };
  const all = new Set(OPTIONS.props.map(p => p.name));
  const resets = () => screen.queryAllByRole('button', { name: /^Reset / }).map(b => b.getAttribute('aria-label'));

  it('stands beside each changed option and nowhere else', () => {
    setup({ manifest: OPTIONS, onReset: vi.fn(), changed: new Set(['size']) });
    expect(resets()).toEqual(['Reset Size']);
  });
  it('is there for every kind of option', () => {
    setup({ manifest: OPTIONS, onReset: vi.fn(), changed: all });
    expect(resets()).toEqual(['Reset Size', 'Reset Cols', 'Reset Icon', 'Reset Label', 'Reset Count']);
  });
  it('a click takes back that one, once', () => {
    const onReset = vi.fn();
    const onChange = setup({ manifest: OPTIONS, onReset, changed: all });
    fireEvent.click(screen.getByRole('button', { name: 'Reset Size' }));
    expect(onReset.mock.calls).toEqual([['size']]);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('is absent for an option set in code, in a read-only panel, and where nobody asks for it', () => {
    setup({ manifest: OPTIONS, onReset: vi.fn(), changed: all, locked: new Set(['size']) });
    expect(resets()).not.toContain('Reset Size');
    cleanup();
    setup({ manifest: OPTIONS, onReset: vi.fn(), changed: all, readOnly: true });
    expect(resets()).toEqual([]);
    cleanup();
    setup({ manifest: OPTIONS });
    expect(resets()).toEqual([]);
  });
  it('a press keeps the focus in its own half-typed field, which would otherwise be written first', () => {
    setup({ manifest: OPTIONS, onReset: vi.fn(), changed: all });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Half' } });
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Reset Label' }))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Reset Size' }))).toBe(true);
  });
  it('keepEmptyText: a cleared text field stays empty instead of going back to the default', () => {
    const onChange = setup({ manifest: OPTIONS, values: { label: 'Buy' }, keepEmptyText: true });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Label'));
    expect(onChange.mock.calls).toEqual([['label', '']]);
  });
});
