import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  files: {} as Record<string, string>, take: vi.fn(), snapshot: { commit: vi.fn(), stage: vi.fn() }, error: vi.fn(),
  rename: vi.fn(), setValue: vi.fn(),
}));
vi.mock('react-hot-toast', () => ({ default: { error: h.error } }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: h.take, claimSnapshot: () => h.snapshot }) }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async (_: string, file: string) => h.files[file] ?? null }));
vi.mock('@/utils/acceptedSource', () => ({ currentSourceLocation: async (l: unknown) => l }));
vi.mock('@/services/durableEdits/componentSetProperties', async (original) => ({
  ...await original<typeof import('@/services/durableEdits/componentSetProperties')>(),
  renamePropertyOnSet: h.rename, setVariantValueOnComponentPage: h.setValue,
}));

import { CurrentVariantBlock } from '../ComponentSetBlocks';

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
const showVariant = () => render(<CurrentVariantBlock target={target} pageFile={PAGE} usage={usage} scan={1} />);

beforeEach(() => {
  h.files = { [BTN]: SET, [PAGE]: PAGE_SOURCE };
  for (const f of [h.take, h.error, h.rename, h.setValue]) f.mockReset().mockResolvedValue({ ok: true });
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
