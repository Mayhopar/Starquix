import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  renameFile: vi.fn(), refresh: vi.fn(), pushFileReplay: vi.fn(),
  addText: vi.fn(), removeText: vi.fn(), bindText: vi.fn(), detachText: vi.fn(),
  addBoolean: vi.fn(), removeBoolean: vi.fn(), renameProp: vi.fn(), changeDefault: vi.fn(), bindBoolean: vi.fn(), detachBoolean: vi.fn(),
  files: {} as Record<string, string>, take: vi.fn(), snapshot: { commit: vi.fn(), stage: vi.fn() }, error: vi.fn(),
  rename: vi.fn(), renameValue: vi.fn(), add: vi.fn(), remove: vi.fn(), toast: vi.fn(), addVariant: vi.fn(),
}));
vi.mock('@/hooks/useComponentFileOps', () => ({ useComponentFileOps: () => ({ renameWithHistory: h.renameFile }) }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(h.toast, { error: h.error }) }));
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({
  takeSnapshot: h.take, claimSnapshot: () => h.snapshot, pushFileReplay: h.pushFileReplay,
}) }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async (_: string, file: string) => h.files[file] ?? null }));
vi.mock('@/utils/acceptedSource', () => ({ currentSourceLocation: async (l: unknown) => l }));
vi.mock('@/services/durableEdits/componentSetProperties', async (original) => ({
  ...await original<typeof import('@/services/durableEdits/componentSetProperties')>(),
  renamePropertyOnSet: h.rename, renamePropertyValueOnSet: h.renameValue, addPropertyOnSet: h.add,
  removePropertyOnSet: h.remove,
}));

vi.mock('@/services/durableEdits/componentProperties', async (original) => ({
  ...await original<typeof import('@/services/durableEdits/componentProperties')>(),
  addTextPropertyOnComponent: h.addText, removeTextPropertyOnComponent: h.removeText,
  bindTextOnComponent: h.bindText, unbindTextOnComponent: h.detachText,
  addBooleanPropertyOnComponent: h.addBoolean, removeBooleanPropertyOnComponent: h.removeBoolean,
  renameComponentProperty: h.renameProp, setComponentPropertyDefault: h.changeDefault,
  bindBooleanOnComponent: h.bindBoolean, unbindBooleanOnComponent: h.detachBoolean,
}));

import { ApplyProperty, ComponentBlock } from '../ComponentBlock';

const BTN = 'src/components/Button.astro';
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
const target = { projectId: 'p1', projectPath: '/projects/p1', componentPath: BTN };
const args = { ...target, snapshot: h.snapshot };
const showSet = () => render(<ComponentBlock target={target} scan={1} />);
const showMain = () => {
  h.files[BTN] = '---\nconst { class: className } = Astro.props;\n---\n<button>A</button>\n';
  render(<ComponentBlock target={target} scan={1} onAddVariant={h.addVariant} />);
};
const openMenu = async () => fireEvent.click(await screen.findByRole('button', { name: 'Add property' }));

beforeEach(() => {
  h.files = { [BTN]: SET };
  h.renameFile.mockReset();
  h.pushFileReplay.mockClear();
  h.snapshot.commit.mockClear();
  h.refresh.mockClear();
  for (const f of [h.addText, h.removeText, h.bindText, h.detachText, h.addBoolean, h.removeBoolean, h.renameProp, h.changeDefault, h.bindBoolean, h.detachBoolean, h.take, h.error, h.rename, h.renameValue, h.add, h.remove, h.toast, h.addVariant]) f.mockReset().mockResolvedValue({ ok: true });
});

describe('Component name', () => {
  const edit = async (value: string, key = 'Enter') => {
    fireEvent.click(await screen.findByText('Button'));
    const field = screen.getByLabelText('Component name');
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key });
  };

  it('renames from the set and registers a single reversible file operation', async () => {
    const operation = { reverse: vi.fn(), forward: vi.fn() };
    h.renameFile.mockImplementationOnce(async (_path, _name, record) => { record(operation); return operation; });
    render(<ComponentBlock target={target} scan={1} onRenamed={h.refresh} />);
    await edit('Card2');
    await waitFor(() => expect(h.pushFileReplay).toHaveBeenCalledTimes(1));
    expect(h.renameFile).toHaveBeenCalledWith(BTN, 'Card2', expect.any(Function));
    expect(h.pushFileReplay).toHaveBeenCalledWith({ ...operation, onSuccess: h.refresh });
    expect(h.take).not.toHaveBeenCalled();
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it('cancels, rejects invalid names and explains a refused rename without undo', async () => {
    showMain();
    await edit('Card', 'Escape');
    await edit('');
    expect(screen.getByRole('alert').textContent).toContain('Enter a component name');
    await edit('lower');
    expect(screen.getByRole('alert').textContent).toMatch(/uppercase/);
    expect(h.renameFile).not.toHaveBeenCalled();
    h.renameFile.mockResolvedValueOnce(null);
    await edit('Taken');
    expect((await screen.findByRole('alert')).textContent).toContain('Taken');
    expect(h.pushFileReplay).not.toHaveBeenCalled();
    expect(h.take).not.toHaveBeenCalled();
  });
});

describe('Properties block (3.5)', () => {
  it('shows one row per property with its values, and a +', async () => {
    showSet();
    expect(await screen.findByText('style')).toBeTruthy();
    expect(screen.getByText('· Primary, Plain', { exact: false })).toBeTruthy();
    expect(screen.getByText('· Medium, Large', { exact: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add property' })).toBeTruthy();
  });

  it('keeps the name, Properties and add button on a plain main', async () => {
    showMain();
    expect(await screen.findByText('Button')).toBeTruthy();
    expect(screen.getByText('Properties')).toBeTruthy();
    expect(screen.getByTitle('Add property')).toBeTruthy();
    expect(screen.queryByTitle('Edit property')).toBeNull();
  });

  it('lists four kinds with Instance swap disabled and captioned', async () => {
    showMain();
    await openMenu();
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      'Variant', 'Boolean', 'Text', 'Instance swapSoon',
    ]);
    const swap = screen.getByRole('menuitem', { name: /Instance swap/ });
    expect(swap.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(swap);
    expect(h.take).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('routes Variant on a plain main to its placement gesture', async () => {
    showMain();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Variant' }));
    expect(h.addVariant).toHaveBeenCalledTimes(1);
    expect(h.add).not.toHaveBeenCalled();
  });

  it('Variant on a frame adds a property in one undo step and opens its editor', async () => {
    h.add.mockImplementationOnce(async () => {
      h.files[BTN] = SET.replace('  class?', "  Property1?: 'Default';\n  class?")
        .replaceAll('{style ===', "{Property1 === 'Default' && style ===");
      return { ok: true };
    });
    showSet();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Variant' }));
    expect((await screen.findByLabelText('Property name') as HTMLInputElement).value).toBe('Property1');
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

const withBoolean = SET.replace('  size?', '  Property1?: boolean;\n  size?')
  .replace('const {', 'const { Property1 = true,');
const layer = { file: BTN, line: 9, column: 1 };

describe('Boolean properties', () => {
  it('adds On, opens the editor and commits Off in a second gesture', async () => {
    h.addBoolean.mockImplementationOnce(async () => {
      h.files[BTN] = withBoolean;
      return { ok: true };
    });
    h.changeDefault.mockImplementationOnce(async () => {
      h.files[BTN] = withBoolean.replace('= true', '= false');
      return { ok: true };
    });
    showMain();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Boolean' }));
    expect(await screen.findByTestId('edit-boolean-property')).toBeTruthy();
    expect(h.addBoolean).toHaveBeenCalledWith(args, 'Property1');
    expect(screen.getByTestId('set-properties').textContent).toMatch(/style.*Property1 · On.*size/s);
    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    await screen.findByText('· Off');
    expect(h.changeDefault).toHaveBeenCalledWith(args, 'Property1', false);
    expect(h.take).toHaveBeenCalledTimes(2);
  });

  it('renames inline and routes removal to the boolean gesture', async () => {
    h.files[BTN] = withBoolean;
    showSet();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Property1' }));
    const name = screen.getByLabelText('Property name');
    fireEvent.change(name, { target: { value: 'Visible' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(h.renameProp).toHaveBeenCalledWith(args, 'Property1', 'Visible'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Property1' }));
    await waitFor(() => expect(h.removeBoolean).toHaveBeenCalledWith(args, 'Property1'));
    expect(h.remove).not.toHaveBeenCalled();
  });

  it('offers only booleans and can create and bind in a single gesture', async () => {
    h.files[BTN] = withBoolean;
    render(<ApplyProperty target={target} location={layer} scan={1} kind="boolean" />);
    fireEvent.click(await screen.findByTitle('Apply property'));
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Property1', 'New property']);
    fireEvent.click(screen.getByText('New property'));
    await waitFor(() => expect(h.bindBoolean).toHaveBeenCalledWith(args, layer, 'Property2', true));
    expect(h.take).toHaveBeenCalledTimes(1);
  });
});

const withText = withBoolean.replace('  style?', '  Property2?: string;\n  style?')
  .replace('const {', "const { Property2 = '',");

describe('Text properties', () => {
  it('opens with an empty default, commits text on Enter and preserves file order across kinds', async () => {
    h.files[BTN] = withBoolean;
    h.addText.mockImplementationOnce(async () => {
      h.files[BTN] = withText;
      return { ok: true };
    });
    h.changeDefault.mockImplementationOnce(async () => {
      h.files[BTN] = withText.replace("= ''", "= 'Type here'");
      return { ok: true };
    });
    showSet();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Text' }));
    const field = await screen.findByLabelText('Default text') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(h.addText).toHaveBeenCalledWith(args, 'Property2');
    expect((screen.getByLabelText('Property name') as HTMLInputElement).value).toBe('Property2');
    field.focus();
    fireEvent.change(field, { target: { value: 'Type here' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByText('· Type here');
    expect(h.changeDefault).toHaveBeenCalledWith(args, 'Property2', 'Type here');
    expect(screen.getByTestId('set-properties').textContent).toMatch(/Property2 · Type here.*style.*Property1 · On.*size/s);
    expect(h.take).toHaveBeenCalledTimes(2);
  });

  it('cancels the draft on Escape and removes via the text gesture', async () => {
    h.files[BTN] = withText;
    showSet();
    fireEvent.click(await screen.findByText('Property2'));
    const field = screen.getByLabelText('Default text');
    fireEvent.change(field, { target: { value: 'discard' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.blur(field);
    expect(h.changeDefault).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Property2' }));
    await waitFor(() => expect(h.removeText).toHaveBeenCalledWith(args, 'Property2'));
  });

  it('filters the picker by kind and binds existing text with one snapshot', async () => {
    h.files[BTN] = withText;
    render(<ApplyProperty target={target} location={layer} scan={1} kind="text" />);
    fireEvent.click(await screen.findByTitle('Apply property'));
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Property2', 'New property']);
    fireEvent.click(screen.getByText('Property2'));
    await waitFor(() => expect(h.bindText).toHaveBeenCalledWith(args, layer, 'Property2', false));
    expect(h.take).toHaveBeenCalledTimes(1);
  });
});

describe('Assets variants', () => {
  it('exposes Add variant directly on a main and on an existing variant', async () => {
    const view = render(<ComponentBlock target={target} scan={1} onAddVariant={h.addVariant} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add variant' }));
    expect(h.addVariant).toHaveBeenCalledTimes(1);
    view.unmount();
    showMain();
    fireEvent.click(await screen.findByRole('button', { name: 'Add variant' }));
    expect(h.addVariant).toHaveBeenCalledTimes(2);
  });
  it('labels the internal variant property Property 1 and renames its internal key', async () => {
    h.files[BTN] = SET.replace('---', '---\n// @sq-versions').replaceAll('style', 'variant');
    showSet();
    fireEvent.click(await screen.findByText('Property 1'));
    const input = await screen.findByLabelText('Property name');
    fireEvent.change(input, { target: { value: 'Tone' } });
    fireEvent.blur(input);
    await waitFor(() => expect(h.rename).toHaveBeenCalledWith(args, 'variant', 'Tone'));
  });
});
