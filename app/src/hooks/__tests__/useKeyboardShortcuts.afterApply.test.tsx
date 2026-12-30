/**
 * A key pressed right after Apply, on real files. Apply disables itself in its click, and the browser takes the focus
 * off a disabled control only with the next frame: until then the keyboard is on a control that keeps no keys.
 */
import 'fake-indexeddb/auto';
import type { ReactNode } from 'react';
import * as Y from 'yjs';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClassesTab } from '@/components/DesignBar/tabs/ClassesTab';
import { SelectionProvider, useScannedElements, useSelectionContext, type ScannedElement } from '@/context/SelectionContext';
import { UndoProvider } from '@/context/UndoContext';
import { db } from '@/db';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { acceptFileChanges } from '@/services/durableEdits/fileAcceptance';
import { trackClassEdit } from '@/services/inFlightClassEdits';
import { flushAccepted, freshLocalProjectId, PAGE_FILE, startLocalDeleteRuntime, stopLocalDeleteRuntime } from './localDeleteRuntime';

const h = vi.hoisted(() => ({ doc: null as unknown as Y.Doc }));
vi.mock('@/store/EditorContext', () => ({ useEditorDoc: () => h.doc }));
vi.mock('@/store/hooks', () => ({ useDispatch: () => vi.fn(() => true), useYjsValue: () => null, useEditorDoc: () => h.doc }));
vi.mock('@/context', () => ({ useClassStore: () => ({}), useTool: () => ({ activeTool: 'select', setActiveTool: vi.fn(), isPreview: false, setPreview: vi.fn() }) }));
vi.mock('@/hooks/useComponentLibrary', () => ({ projectComponentNames: () => ['Card'] }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const CARD = 'src/components/Card.astro', KEY = `${CARD}:1:1~p1111111111111111`;
const source = "---\nimport Card from '../components/Card.astro';\n---\n<Card />\n";
const coloured = source.replace('<Card />', '<Card divClass="bg-red-500" />');
const layer = { key: KEY, tagName: 'div', parentKey: null, classes: 'bg-blue-100', rect: { top: 0, left: 0, width: 1, height: 1 },
  sourceLocation: { file: CARD, line: 1, column: 1 }, usageLocation: { file: PAGE_FILE, line: 4, column: 1 } } as unknown as ScannedElement;

let projectId: string;
let runtime: Awaited<ReturnType<typeof startLocalDeleteRuntime>>;
beforeEach(async () => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  projectId = freshLocalProjectId('after_apply');
  h.doc = new Y.Doc(); h.doc.getMap('meta').set('projectId', projectId);
  runtime = await startLocalDeleteRuntime(projectId, { [PAGE_FILE]: source, [CARD]: '<div class={Astro.props.divClass ?? "bg-blue-100"}>Hi</div>\n' });
});
afterEach(async () => { cleanup(); await stopLocalDeleteRuntime(runtime, projectId); h.doc.destroy(); });

it('⌥⌘B in the same moment as Apply detaches the instance, the new colour in it', async () => {
  const { result } = renderHook(() => { useKeyboardShortcuts(); return { ...useSelectionContext(), ...useScannedElements() }; },
    { wrapper: ({ children }: { children: ReactNode }) => <UndoProvider><SelectionProvider>{children}</SelectionProvider></UndoProvider> });
  act(() => result.current.setScannedElements([layer]));
  act(() => result.current.select(KEY));
  render(<ClassesTab classes="bg-blue-100" onClassesChange={() => {
    void trackClassEdit(projectId, acceptFileChanges(`wc://${projectId}`, [{ file: PAGE_FILE, beforeSource: source, afterSource: coloured }]));
  }} />);
  fireEvent.change(screen.getByPlaceholderText('Enter Tailwind classes...'), { target: { value: 'bg-red-500' } });
  const apply = screen.getByRole('button', { name: 'Apply' });
  apply.focus();
  fireEvent.click(apply);
  expect(apply).toBeDisabled();
  expect(apply).toHaveFocus(); // what the browser reports until its next frame

  fireEvent.keyDown(apply, { key: '∫', code: 'KeyB', metaKey: true, altKey: true });
  await vi.waitFor(async () => expect(await db.durableEdits.count()).toBe(2)); // the colour, then the detach
  await flushAccepted(projectId);
  expect(runtime.read(PAGE_FILE)).toBe('---\n---\n<div class="bg-red-500">Hi</div>\n');
});
