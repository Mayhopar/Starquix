import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  files: {} as Record<string, string>, take: vi.fn(), snapshot: { commit: vi.fn(), stage: vi.fn() }, error: vi.fn(),
  rename: vi.fn(), renameValue: vi.fn(), add: vi.fn(), remove: vi.fn(), setValue: vi.fn(),
}));
vi.mock('react-hot-toast', () => ({ default: { error: h.error } }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: h.take, claimSnapshot: () => h.snapshot }) }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async (_: string, file: string) => h.files[file] ?? null }));
vi.mock('@/utils/acceptedSource', () => ({ currentSourceLocation: async (l: unknown) => l }));
vi.mock('@/services/durableEdits/componentSetProperties', async (original) => ({
  ...await original<typeof import('@/services/durableEdits/componentSetProperties')>(),
  renamePropertyOnSet: h.rename, renamePropertyValueOnSet: h.renameValue, addPropertyOnSet: h.add,
  removePropertyOnSet: h.remove, setVariantValueOnComponentPage: h.setValue,
}));

import { CurrentVariantBlock, PropertiesBlock } from '../ComponentSetBlocks';

const BTN = 'src/components/Button.astro', PAGE = 'src/component-pages/Page1.astro';
const SET = `---
interface Props {
  style?: 'Primary' | 'Plain';
  size?: 'Medium' | 'Large';
  class?: string;
}
const { style = 'Primary', size = 'Medium', class: className } = Astro.props;
---
{style === 'Primary' && size === 'Medium' && <button class="a">A</button>}
{style === 'Plain' && size === 'Large' && <button class="b">B</button>}
`;
const PAGE_SOURCE = `---
import Button from '../components/Button.astro';
---
<div data-sq-set="Button" class="relative">
  <Button style="Primary" size="Medium" class="absolute left-[16px] top-[16px]" />
  <Button style="Plain" size="Large" class="absolute left-[16px] top-[80px]" />
</div>
`;
const target = { projectId: 'p1', projectPath: '/projects/p1', componentPath: BTN };
const args = { ...target, snapshot: h.snapshot };
const usage = { file: PAGE, line: 5, column: 3 };
const showSet = () => render(<PropertiesBlock target={target} scan={1} />);
const showVariant = () => render(<CurrentVariantBlock target={target} pageFile={PAGE} usage={usage} scan={1} />);

beforeEach(() => {
  h.files = { [BTN]: SET, [PAGE]: PAGE_SOURCE };
  for (const f of [h.take, h.error, h.rename, h.renameValue, h.add, h.remove, h.setValue]) f.mockReset().mockResolvedValue({ ok: true });
});

describe('Properties block (3.5)', () => {
  it('shows one row per property with its values, and a +', async () => {
    showSet();
    expect(await screen.findByText('style')).toBeTruthy();
    expect(screen.getByText('· Primary, Plain', { exact: false })).toBeTruthy();
    expect(screen.getByText('· Medium, Large', { exact: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add property' })).toBeTruthy();
  });

  it('shows nothing for a component that is not a set', async () => {
    h.files[BTN] = '---\n---\n<button>A</button>\n';
    const { container } = showSet();
    await new Promise(r => setTimeout(r, 0));
    expect(container.textContent).toBe('');
  });

  it('"+" adds a property in one undo step and opens its editor', async () => {
    showSet();
    fireEvent.click(await screen.findByRole('button', { name: 'Add property' }));
    await waitFor(() => expect(h.add).toHaveBeenCalledWith(args, 'Property1', 'Default'));
    expect(h.take).toHaveBeenCalledTimes(1);
  });

  it('"−" removes the property; a refusal shows the model\'s reason', async () => {
    h.remove.mockResolvedValue({ ok: false, reason: 'A set keeps at least one property' });
    showSet();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove size' }));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith(args, 'size'));
    expect(h.error).toHaveBeenCalledWith('A set keeps at least one property');
  });

  it('names the variants that hold the same values', async () => {
    h.files[BTN] = SET.replace("style === 'Plain' && size === 'Large'", "style === 'Primary' && size === 'Medium'");
    showSet();
    expect(await screen.findByText(/Some variants have the same values: Primary, Medium\./)).toBeTruthy();
  });
});

describe('Edit variant property popover (3.6)', () => {
  const open = async () => {
    showSet();
    fireEvent.click(await screen.findByText('style'));
    return screen.findByTestId('edit-variant-property');
  };

  it('a row opens the popover with the name and each value', async () => {
    await open();
    expect((screen.getByLabelText('Property name') as HTMLInputElement).value).toBe('style');
    expect((screen.getByLabelText('Value Primary') as HTMLInputElement).value).toBe('Primary');
    expect((screen.getByLabelText('Value Plain') as HTMLInputElement).value).toBe('Plain');
  });

  it('Enter on a value renames it with the old and the new value', async () => {
    await open();
    const field = screen.getByLabelText('Value Plain');
    fireEvent.change(field, { target: { value: 'Outline' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    await waitFor(() => expect(h.renameValue).toHaveBeenCalledWith(args, 'style', 'Plain', 'Outline'));
    expect(h.renameValue).toHaveBeenCalledTimes(1);
  });

  it('blur on the name renames the property', async () => {
    await open();
    const field = screen.getByLabelText('Property name');
    fireEvent.change(field, { target: { value: 'kind' } });
    fireEvent.blur(field);
    await waitFor(() => expect(h.rename).toHaveBeenCalledWith(args, 'style', 'kind'));
  });

  it('an unchanged field writes nothing', async () => {
    await open();
    fireEvent.blur(screen.getByLabelText('Property name'));
    await new Promise(r => setTimeout(r, 0));
    expect(h.rename).not.toHaveBeenCalled();
    expect(h.take).not.toHaveBeenCalled();
  });

  it('a refused name shows the model\'s reason under the field', async () => {
    const reason = 'A property name uses only letters and digits, and starts with a letter';
    h.rename.mockResolvedValue({ ok: false, reason });
    await open();
    const field = screen.getByLabelText('Property name');
    fireEvent.change(field, { target: { value: 'my style' } });
    fireEvent.blur(field);
    expect(await screen.findByText(reason)).toBeTruthy();
  });

  it('"Remove property" removes it', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Remove property' }));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith(args, 'style'));
  });
});

describe('Current variant block (3.7)', () => {
  const variantArgs = { ...args, pageFile: PAGE, usage };

  it('shows one row per property with this variant\'s value', async () => {
    showVariant();
    expect(((await screen.findByRole('textbox', { name: 'style' })) as HTMLInputElement).value).toBe('Primary');
    expect((screen.getByRole('textbox', { name: 'size' }) as HTMLInputElement).value).toBe('Medium');
  });

  it('picking a value changes this variant', async () => {
    showVariant();
    fireEvent.click(await screen.findByRole('textbox', { name: 'style' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Plain' }));
    await waitFor(() => expect(h.setValue).toHaveBeenCalledWith(variantArgs, 'style', 'Plain'));
    expect(h.take).toHaveBeenCalledTimes(1);
  });

  it('a typed new value is taken on Enter', async () => {
    showVariant();
    const field = await screen.findByRole('textbox', { name: 'size' });
    fireEvent.change(field, { target: { value: 'Small' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    await waitFor(() => expect(h.setValue).toHaveBeenCalledWith(variantArgs, 'size', 'Small'));
    expect(h.setValue).toHaveBeenCalledTimes(1);
  });

  it('a click on a name renames the property', async () => {
    showVariant();
    fireEvent.click(await screen.findByText('style'));
    const input = await screen.findByLabelText('Rename style');
    fireEvent.change(input, { target: { value: 'kind' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(h.rename).toHaveBeenCalledWith(args, 'style', 'kind'));
  });

  it('a refused value shows the model\'s reason', async () => {
    h.setValue.mockResolvedValue({ ok: false, reason: 'A value cannot be empty' });
    showVariant();
    fireEvent.click(await screen.findByRole('textbox', { name: 'style' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Plain' }));
    await waitFor(() => expect(h.error).toHaveBeenCalledWith('A value cannot be empty'));
  });

  it('marks a variant that holds the same values as another', async () => {
    h.files[BTN] = SET.replace("style === 'Plain' && size === 'Large'", "style === 'Primary' && size === 'Medium'");
    showVariant();
    expect(await screen.findByText(/Another variant has these same values/)).toBeTruthy();
  });

  it('a variant whose values come from code says so', async () => {
    h.files[PAGE] = PAGE_SOURCE.replace('style="Primary"', 'style={kind}');
    showVariant();
    expect(await screen.findByText('This variant gets its values from code. Change it in the Source tab')).toBeTruthy();
  });
});
