/** Do the menus offer Detach? The planner is asked, again after each scan. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ScannedElement } from '@/context/SelectionContext';
import { useCanDetach } from '../useCanDetach';

const { files } = vi.hoisted(() => ({ files: {} as Record<string, string | null> }));
vi.mock('@/services/durableEdits/projectedSource', () => ({ readProjectedSourceState: async (_: string, file: string) => {
  if (files[file] === undefined) throw new Error('unreadable');
  return files[file];
} }));

const LAB = 'src/component-pages/Lab.astro', BUTTON = 'src/components/Button.astro', KEY = `${BUTTON}:4:1~p1111111111111111`;
const PLAIN = '---\nconst { class: className } = Astro.props;\n---\n<button class:list={["p-2", className]}>Buy</button>\n';
const CODE = '---\nconst items = [1, 2];\n---\n<ul>{items.map(i => <li>{i}</li>)}</ul>\n';
const SET = "---\ninterface Props {\n  size?: 'S' | 'L';\n}\nconst { size = 'S', class: className } = Astro.props;\n---\n{size === 'S' && <p class={className}>s</p>}\n{size === 'L' && <p class={className}>l</p>}\n";
const page = (body: string) => `---\nimport Btn from '../components/Button.astro';\n// @sq-main Btn\n---\n${body}\n`;
const scan = (line = 5, file = BUTTON, setName?: string) => new Map([
  ['frame', { key: 'frame', parentKey: null, setName }],
  [KEY, { key: KEY, parentKey: 'frame', sourceLocation: { file, line: 4, column: 1 }, usageLocation: { file: LAB, line, column: 1 } }],
]) as unknown as ReadonlyMap<string, ScannedElement>;
const start = (scanned = scan(), key: string | null = KEY) =>
  renderHook(props => useCanDetach('p1', props.key ? [props.key] : [], props.scanned, LAB), { initialProps: { key, scanned } });

describe('T11b.3 useCanDetach of a main', () => {
  beforeEach(() => { files[LAB] = page('<Btn class="absolute left-[4px]" />'); files[BUTTON] = PLAIN; });

  it('hidden until the planner answered, then offered', async () => {
    const { result } = start();
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
  });

  it.each([['code of its own', CODE], ['a set', SET], ['no file', null]])('not for %s', async (_, component) => {
    files[BUTTON] = component;
    const { result, rerender } = start();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(result.current).toBe(false);
    files[BUTTON] = PLAIN;
    rerender({ key: KEY, scanned: scan() });
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('goes after a scan when the component got code, and with the selection at once', async () => {
    const { result, rerender } = start();
    await waitFor(() => expect(result.current).toBe(true));
    files[BUTTON] = CODE;
    rerender({ key: KEY, scanned: scan() });
    await waitFor(() => expect(result.current).toBe(false));
    files[BUTTON] = PLAIN;
    rerender({ key: KEY, scanned: scan() });
    await waitFor(() => expect(result.current).toBe(true));
    rerender({ key: null, scanned: scan() });
    expect(result.current).toBe(false);
  });

  it('a main alone in the frame of an older page still has it', async () => {
    files[LAB] = `---\nimport Btn from '../components/Button.astro';\n---\n<div data-sq-set="Btn" class="absolute left-[4px] top-[4px]">\n<Btn />\n</div>\n`;
    const { result } = start(scan(5, BUTTON, 'Btn'));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('a page that cannot be read: not offered, and logged', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    delete files[LAB];
    const { result } = start();
    await waitFor(() => expect(log).toHaveBeenCalled());
    expect(result.current).toBe(false);
    log.mockRestore();
  });
});

describe('useCanDetach of instances', () => {
  const SITE = 'src/pages/index.astro', ICON = 'src/components/Icon.astro', LIST = 'src/components/List.astro';
  /** Button's tag on line 5, List's on line 6. */
  const site = (tail = '') => `---\nimport Button from '../components/Button.astro';\nimport List from '../components/List.astro';\n---\n<Button />\n<List />\n${tail}`;
  const LIST_KEY = `${LIST}:4:1~p2222222222222222`;
  const scanned = new Map([[KEY, BUTTON, 5], [LIST_KEY, LIST, 6]].map(([key, file, line]) =>
    [key, { key, parentKey: null, sourceLocation: { file, line: 4, column: 1 }, usageLocation: { file: SITE, line, column: 1 } }])) as unknown as ReadonlyMap<string, ScannedElement>;
  const ask = (...keys: string[]) => renderHook(props => useCanDetach('p1', props.keys, scanned, SITE), { initialProps: { keys } });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  beforeEach(() => { files[SITE] = site(); files[BUTTON] = PLAIN; files[LIST] = CODE; });

  it('one that can, one that cannot, and both together', async () => {
    const can = [ask(KEY), ask(LIST_KEY), ask(LIST_KEY, KEY)];
    await settle();
    expect(can.map(c => c.result.current)).toEqual([true, false, true]);
  });

  it('one that is plain only thanks to the component inside it', async () => {
    files[BUTTON] = "---\nimport Icon from './Icon.astro';\n---\n<div><Icon /></div>\n";
    files[SITE] = site('<style>\n  .x { color: red; }\n</style>\n');
    files[ICON] = '<svg class="h-6"></svg>\n';
    const can = ask(KEY);
    await settle();
    expect(can.result.current).toBe(true);
    files[ICON] = null;
    const cannot = ask(KEY);
    await settle();
    expect(cannot.result.current).toBe(false);
  });

  it('an answer that comes after the selection moved on does not count', async () => {
    const { result, rerender } = ask(KEY);
    rerender({ keys: [LIST_KEY] });
    expect(result.current).toBe(false);
    await settle();
    expect(result.current).toBe(false);
    rerender({ keys: [KEY] });
    await settle();
    expect(result.current).toBe(true);
    rerender({ keys: [LIST_KEY] });
    expect(result.current).toBe(false);
  });
});
