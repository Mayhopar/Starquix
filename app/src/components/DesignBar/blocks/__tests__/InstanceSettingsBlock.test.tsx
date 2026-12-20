import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

const h = vi.hoisted(() => ({ files: {} as Record<string, string>, read: vi.fn(), accept: vi.fn(), take: vi.fn(), claim: { commit: vi.fn(), stage: vi.fn() }, error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { error: h.error } }));
vi.mock('@/store/hooks', async () => { const { Doc } = await import('yjs'); const doc = new Doc(); return { useEditorDoc: () => doc }; });
vi.mock('@/context/UndoContext', () => ({ useUndoContext: () => ({ takeSnapshot: h.take, claimSnapshot: () => h.claim }) }));
vi.mock('@/utils/localElementSource', () => ({ readLocalFile: (f: string) => h.read(f) }));
vi.mock('@/utils/acceptedSource', () => ({ currentSourceLocation: async (l: unknown) => l, settleAcceptedWrites: async () => {} }));
vi.mock('@/services/durableEdits/propOverrideCommands', () => ({ acceptComponentProp: (...a: unknown[]) => h.accept(...a) }));
vi.mock('@/components/Canvas/reloadPreview', () => ({ requestPreviewReload: vi.fn() }));

import { InstanceSettingsBlock } from '../InstanceSettingsBlock';
import { _resetStructuralWriteInFlightForTests, acquireStructuralWrite, releaseStructuralWrite } from '@/store/structuralWriteGuard';
import type { SettingsTarget } from '../../componentSettingsTarget';

const BTN = 'src/components/Button.astro', PAGE = 'src/pages/index.astro';
const target = (readOnly: SettingsTarget['readOnly'] = null): SettingsTarget =>
  ({ rootKey: `${BTN}:9:1~p00000000000000aa`, component: BTN, usage: { file: PAGE, line: 1, column: 1 }, readOnly });
const show = (readOnly?: SettingsTarget['readOnly']) => render(<InstanceSettingsBlock target={target(readOnly)} scan={1} />);

beforeEach(() => {
  h.files[BTN] = `---\ninterface Props {\n  type?: 'main' | 'stroke';\n  wide?: boolean;\n  label?: string;\n}\nconst { type = 'main', wide = false } = Astro.props;\n---\n<button>{Astro.props.label ?? "Button"}</button>\n`;
  h.files[PAGE] = '<Button type="stroke" />\n';
  for (const f of [h.accept, h.take, h.error]) f.mockReset();
  h.accept.mockResolvedValue(undefined);
  h.read.mockReset().mockImplementation(async (file: string) => h.files[file]);
  _resetStructuralWriteInFlightForTests();
});

describe('InstanceSettingsBlock', () => {
  it('captions each setting and shows the default label', async () => {
    show();
    expect(await screen.findByText('Type')).toBeTruthy();
    expect(screen.getByText('Wide')).toBeTruthy();
    expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe('Button');
  });
  it('picking the default removes the prop, with one undo step', async () => {
    show();
    fireEvent.click(await screen.findByText('main'));
    await waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    expect(h.accept.mock.calls[0][0]).toBeInstanceOf(Y.Doc);
    expect(h.accept.mock.calls[0][1]).toMatchObject({ component: BTN, prop: 'type', value: null });
    expect(h.accept.mock.calls[0][2]).toBe(h.claim);
    expect(h.take).toHaveBeenCalledTimes(1);
  });
  it('picking the value already set writes nothing', async () => {
    show();
    fireEvent.click(await screen.findByText('stroke'));
    await new Promise(r => setTimeout(r, 0));
    expect(h.take).not.toHaveBeenCalled();
    expect(h.accept).not.toHaveBeenCalled();
  });
  it('a prop set by code is a note, not a control', async () => {
    h.files[PAGE] = '<Button type={kind} />\n';
    show();
    expect(await screen.findByText('Type is set in code')).toBeTruthy();
    expect(screen.queryByText('stroke')).toBeNull();
  });
  it('an option the component lost is named', async () => {
    h.files[PAGE] = '<Button type="ghost" />\n';
    show();
    expect(await screen.findByText('Type “ghost” is missing from Button. Pick another.')).toBeTruthy();
  });
  it('a button placed by a layout does not write', async () => {
    show('placed-elsewhere');
    fireEvent.click(await screen.findByText('main'));
    await new Promise(r => setTimeout(r, 0));
    expect(h.accept).not.toHaveBeenCalled();
  });
  it('a component without typed Props shows nothing', async () => {
    h.files[BTN] = '---\nconst { title } = Astro.props;\n---\n<h2>{title}</h2>\n';
    const { container } = show();
    await new Promise(r => setTimeout(r, 0));
    expect(container.textContent).toBe('');
  });
  it('a refused write says why', async () => {
    h.accept.mockRejectedValue(new Error('Source changed before acceptance: x'));
    show();
    fireEvent.click(await screen.findByText('main'));
    await waitFor(() => expect(h.error).toHaveBeenCalledWith('Could not change Button — Source changed before acceptance: x'));
  });
});

// These catch writes prepared from different source than the controls displayed,
// and old async reads restoring a selection or values that the user has left.
describe('settings source freshness', () => {
  it('passes the exact sources displayed to the acceptance check', async () => {
    show();
    fireEvent.click(await screen.findByText('main'));
    await waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    expect(h.accept.mock.calls[0][1].expectedSources).toEqual({ component: h.files[BTN], page: h.files[PAGE] });
  });

  it('does not display the previous target while the next target loads', async () => {
    const view = show();
    await screen.findByText('Type');
    h.read.mockImplementation(() => new Promise(() => {}));
    view.rerender(<InstanceSettingsBlock target={{ ...target(), component: 'src/components/Next.astro' }} scan={2} />);
    expect(screen.queryByText('Type')).toBeNull();
  });

  it('does not let a scan started before a write restore old values', async () => {
    const view = show();
    await screen.findByText('Type');
    let resolvePage!: (source: string) => void;
    h.read.mockImplementationOnce(async () => h.files[BTN])
      .mockImplementationOnce(() => new Promise<string>(resolve => { resolvePage = resolve; }));
    view.rerender(<InstanceSettingsBlock target={target()} scan={2} />);
    h.accept.mockImplementation(async () => { h.files[PAGE] = '<Button />\n'; });
    fireEvent.click(screen.getByText('main'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'main' }).getAttribute('aria-pressed')).toBe('true'));
    await act(async () => resolvePage('<Button type="stroke" />\n'));
    expect(screen.getByRole('button', { name: 'main' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('locks every setting when the tag has a spread', async () => {
    h.files[PAGE] = '<Button {...props} />\n';
    show();
    expect(await screen.findByText('Type is set in code')).toBeTruthy();
    expect(screen.getByText('Wide is set in code')).toBeTruthy();
    expect(screen.queryByLabelText('Label')).toBeNull();
  });

  it('does not queue a second edit while the first is saving', async () => {
    h.accept.mockImplementation(() => new Promise(() => {}));
    show();
    fireEvent.click(await screen.findByText('main'));
    fireEvent.click(screen.getByText('On'));
    await waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    expect(h.take).toHaveBeenCalledTimes(1);
  });
});


describe('unavailable settings', () => {
  it('disables read-only choices for keyboard as well as clicks', async () => {
    show('loop');
    const choice = await screen.findByRole('button', { name: 'main' });
    expect(choice.matches(':disabled')).toBe(true);
  });

  it('abandons a waiting write when the selection is unmounted', async () => {
    await acquireStructuralWrite();
    const view = show();
    fireEvent.click(await screen.findByText('main'));
    view.unmount();
    await act(async () => releaseStructuralWrite());
    expect(h.accept).not.toHaveBeenCalled();
    expect(h.take).not.toHaveBeenCalled();
  });
});

// Decision 6 (plan 2026-12-20, 3.8): a pick with no variant moves the copy to the nearest variant holding it.
describe('a set copy and a missing combination', () => {
  const set = (branches: string[]) => `---\ninterface Props {\n  style?: 'Primary' | 'Plain';\n  size?: 'Medium' | 'Large';\n}\nconst { style = 'Primary', size = 'Medium' } = Astro.props;\n---\n${branches.join('\n')}\n`;
  const branch = (style: string, size: string) => `{style === '${style}' && size === '${size}' && <button>${style} ${size}</button>}`;

  it('switches to the nearest variant that has the picked value, in one write', async () => {
    h.files[BTN] = set([branch('Primary', 'Medium'), branch('Plain', 'Large')]);
    h.files[PAGE] = '<Button />\n';
    show();
    fireEvent.click(await screen.findByText('Large'));
    await waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    expect(h.accept.mock.calls[0][1]).toMatchObject({ prop: 'size', value: 'Large', also: { style: 'Plain' } });
    expect(h.take).toHaveBeenCalledTimes(1);
  });

  it('a pick that has its own variant changes that prop alone', async () => {
    h.files[BTN] = set([branch('Primary', 'Medium'), branch('Primary', 'Large'), branch('Plain', 'Large')]);
    h.files[PAGE] = '<Button />\n';
    show();
    fireEvent.click(await screen.findByText('Large'));
    await waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    expect(h.accept.mock.calls[0][1]).toMatchObject({ prop: 'size', value: 'Large', also: {} });
  });

  it('moving back to a default value removes its attribute', async () => {
    h.files[BTN] = set([branch('Primary', 'Medium'), branch('Plain', 'Large')]);
    h.files[PAGE] = '<Button style="Plain" size="Large" />\n';
    show();
    fireEvent.click(await screen.findByText('Medium'));
    await waitFor(() => expect(h.accept).toHaveBeenCalledTimes(1));
    expect(h.accept.mock.calls[0][1]).toMatchObject({ prop: 'size', value: null, also: { style: null } });
  });
});

describe('source values replace completed drafts', () => {
  const fields = [
    { label: 'Label', original: 'Button', replacement: 'Continue', draft: 'Draft' },
    { label: 'Count', original: '3', replacement: '5', draft: '9' },
  ];
  const withCount = () => {
    h.files[BTN] = h.files[BTN].replace('label?: string;', 'label?: string;\n  count?: number;')
      .replace("wide = false", "wide = false, count = 3");
  };

  it.each(fields)('restores the $label default after clearing an absent prop without writing', async ({ label, original }) => {
    withCount();
    show();
    const field = await screen.findByLabelText(label);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(original);
    expect(h.accept).not.toHaveBeenCalled();
    expect(h.take).not.toHaveBeenCalled();
  });

  it.each(fields)('replaces a $label draft when a scan reads a new component default', async ({ label, replacement, draft }) => {
    withCount();
    const view = show();
    fireEvent.change(await screen.findByLabelText(label), { target: { value: draft } });
    h.files[BTN] = h.files[BTN].replace('"Button"', '"Continue"').replace('count = 3', 'count = 5');
    view.rerender(<InstanceSettingsBlock target={target()} scan={2} />);
    await waitFor(() => expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(replacement));
    expect(h.accept).not.toHaveBeenCalled();
  });
});
