/** Owner 2026-12-25: a file write landing threw the user out of the field he was in — each capability check disabled the panel
 *  until it answered. Only a definite refusal locks; a check in flight or 'stale-source' keeps the last answer. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import * as Y from 'yjs';

const PAGE_ID = 'page-1';
const KEY = 'src/components/Header.astro:12:3';

/** The live class attribute of the selected heading. */
const RICH =
  'font-sans text-2xl font-bold leading-tight tracking-tight text-stone-800 sm:text-3xl lg:tracking-[-1.44px]';

const h = vi.hoisted(() => ({
  doc: null as unknown,
  storeClasses: null as string | null,
  setClasses: vi.fn(),
  previewClasses: vi.fn(),
  abortClassesPreview: vi.fn(),
  undo: vi.fn(),
  dispatch: vi.fn(),
  additional: [] as Array<{ key: string }>,
  version: 'v1',
  answers: [] as Array<(value: unknown) => void>,
}));

vi.mock('@/store/hooks', () => ({
  useEditorDoc: () => h.doc,
  useYjsValue: (sel: (doc: unknown) => unknown) => sel(h.doc),
  useDispatch: () => h.dispatch,
}));

vi.mock('@/context/SelectionContext', () => {
  const scan = () => ({
    scannedByKey: new Map([[KEY, { key: KEY, classes: RICH, parentKey: null, sourceLocation: { file: 'src/components/Header.astro', line: 12, column: 3, sourceVersion: h.version } }]]),
  });
  return ({
  useSelectedElement: () => ({
    key: KEY,
    sourceLocation: { file: 'src/components/Header.astro', line: 12, column: 3 },
    tagName: 'h2',
    // The DOM truth the bridge sent with ELEMENT_CLICK.
    classes: RICH,
    computedStyles: null,
    parentDisplay: null,
    linkHref: null, linkTarget: null, linkAriaLabel: null,
    imageSrc: null, imageAlt: null, imagePreviewDataUrl: null,
    postSlug: null,
    hasSelection: true,
    isEditingText: false,
  }),
  useSelectionContext: () => ({ additionalSelections: h.additional, selectedSourceLocation: { file: 'src/components/Header.astro', line: 12, column: 3, sourceVersion: 'v1' } }),
  useTextSelection: () => ({
    hasTextSelection: false, isInsideLink: false,
    isLinkInteracting: false, setLinkInteracting: vi.fn(),
  }),
  useScannedElements: scan,
  useScannedElementsRef: () => ({ scannedByKeyRef: { current: scan().scannedByKey } }),
});
});

vi.mock('@/services/editability/selectionCapabilities', () => ({ loadSelectionCapabilities: () => new Promise(r => { h.answers.push(r); }) }));
vi.mock('@/context/ClassStoreContext', () => ({
  useClassStore: () => ({ setClasses: h.setClasses, previewClasses: h.previewClasses, abortClassesPreview: h.abortClassesPreview, getClassesFromYjs: () => h.storeClasses }),
  useElementClasses: () => h.storeClasses,
}));
vi.mock('@/context/StateContext', () => ({
  useActiveState: () => ({ activeState: 'default', isEditingState: false }),
}));
vi.mock('@/context/BreakpointContext', () => ({
  useActiveBreakpoint: () => ({ activeBreakpoint: 'xs', isEditingBreakpoint: false }),
  PRIMARY_BREAKPOINT: 'xs',
}));
vi.mock('@/context/ThemeContext', () => ({
  useActiveTheme: () => ({ activeTheme: 'light', isEditingDark: false }),
}));
vi.mock('@/context/UndoContext', () => ({
  useUndoContext: () => ({ takeSnapshot: vi.fn(), undo: h.undo }),
}));
vi.mock('@/context/PostEditorContext', () => ({
  usePostEditor: () => ({ openPost: vi.fn(), previewPost: vi.fn() }),
}));
vi.mock('@/hooks/useSourceHtml', () => ({
  useSourceHtml: () => ({ sourceHtml: '', refetchSourceHtml: vi.fn(), setSourceHtml: vi.fn() }),
}));
vi.mock('@/hooks/useComponentLibrary', () => ({
  useComponentLibrary: () => ({ builtIn: [], userProject: [], refresh: vi.fn() }),
}));
vi.mock('@/hooks/useBlogSlotContext', () => ({
  useBlogSlotContext: () => ({ isInsideBlogSlot: false, blogSlotKey: null }),
}));
vi.mock('@/hooks/useLayoutLibrary', () => ({
  useLayoutLibrary: () => ({ layouts: [], isLoading: false, error: null, refresh: () => {} }),
}));

vi.mock('@/assets/icons', async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(actual)) out[k] = () => null;
  return out;
});

// A block reduced to the three things a number field does: a settled commit, a stepper tick, a typed keystroke.
vi.mock('../blocks/TypographyBlock', async () => {
  const { GestureHostContext, runInGestureScope } = await import('@/components/ui/valueGesture');
  const React = await import('react');
  return {
    TypographyBlock: ({ classes, onClassesChange }: { classes: string; onClassesChange: (c: string) => void }) => {
      const host = React.useContext(GestureHostContext);
      const withWidth = (width: string) => `${classes.replace(/\bw-\[\d+px\]/g, '').trim()} ${width}`.trim();
      return (
        <div>
          <button data-testid="commit" onClick={() => onClassesChange(withWidth('w-[300px]'))} />
          <button data-testid="tick" onClick={() => runInGestureScope('preview', () => onClassesChange(withWidth('w-[101px]')))} />
          <button data-testid="key" onClick={() => runInGestureScope('stash', () => onClassesChange(withWidth('w-[3px]')))} />
          <button data-testid="abort" onClick={() => host?.abort()} />
          <span data-testid="pin">{host?.pin}</span>
        </div>
      );
    },
  };
});

// The multi panel reduced to the gesture host it is rendered under.
vi.mock('../multi/MultiDesignPanel', async () => {
  const { GestureHostContext } = await import('@/components/ui/valueGesture');
  const React = await import('react');
  return { MultiDesignPanel: () => <span data-testid="multi-host">{React.useContext(GestureHostContext) === null ? 'none' : 'host'}</span> };
});

vi.mock('../blocks/PositionBlock', () => ({ PositionBlock: () => null }));
vi.mock('../blocks/AppearanceBlock', () => ({ AppearanceBlock: () => null }));
// The Layout block reduced to its grid-count writer (DesignBar.handleGridTemplateChange, from fix/grid-snap).
vi.mock('../blocks/LayoutAppearanceBlock', async () => {
  const { runInGestureScope } = await import('@/components/ui/valueGesture');
  return {
    LayoutAppearanceBlock: ({ onGridTemplateChange }: { onGridTemplateChange?: (axis: 'col' | 'row', count: number | null) => void }) => (
      <div>
        <button data-testid="grid-key" onClick={() => runInGestureScope('stash', () => onGridTemplateChange?.('col', 3))} />
        <button data-testid="grid-commit" onClick={() => onGridTemplateChange?.('col', 3)} />
      </div>
    ),
  };
});
vi.mock('../blocks/SpacingBlock', () => ({ SpacingBlock: () => null }));
vi.mock('../blocks/ImageBlock', () => ({ ImageBlock: () => null }));
vi.mock('../blocks/FillBlock', () => ({ FillBlock: () => null }));
vi.mock('../blocks/StrokeBlock', () => ({ StrokeBlock: () => null }));
vi.mock('../blocks/EffectsBlock', () => ({ EffectsBlock: () => null }));
vi.mock('../blocks/LinkBlock', () => ({ LinkBlock: () => null }));
vi.mock('../blocks/SlotBlock', () => ({ SlotBlock: () => null }));
vi.mock('../blocks/SlotTargetBlock', () => ({ SlotTargetBlock: () => null }));
vi.mock('../inputs/ContentFieldPickerPair', () => ({ ContentFieldPickerPair: () => null }));
vi.mock('../tabs/index', () => ({ ClassesTab: () => null, SourceTab: () => null }));
vi.mock('../BlockOverridePills', async (orig) => {
  const actual = await orig<typeof import('../BlockOverridePills')>();
  return { ...actual, BlockOverridePills: () => null };
});

import { DesignBar } from '../DesignBar';
import { _resetGestureStashForTests, stashEntries } from '@/services/gestureStash';

function buildDoc(): Y.Doc {
  const doc = new Y.Doc();
  doc.transact(() => {
    doc.getMap('meta').set('currentPageId', PAGE_ID);
    doc.getMap('meta').set('projectId', 'browser_gesture_phase');
    const pages = doc.getMap('pages');
    const yPage = new Y.Map();
    yPage.set('id', PAGE_ID);
    yPage.set('name', 'Home');
    yPage.set('rootElementIds', new Y.Array());
    yPage.set('children', new Y.Array());
    pages.set(PAGE_ID, yPage);
  }, 'sync');
  return doc;
}

beforeEach(() => {
  h.doc = buildDoc(); h.storeClasses = RICH; h.additional = [];
  for (const fn of [h.setClasses, h.previewClasses, h.abortClassesPreview, h.undo, h.dispatch]) fn.mockClear();
  _resetGestureStashForTests();
});
const stashed = () => stashEntries('browser_gesture_phase');


const caps = (classes: unknown) => ({ fields: { classes }, operations: {} });
const open = caps({ writable: true, writer: 'literal', grammar: 'class-literal', spans: [] });
const refuse = (code: string) => caps({ writable: false, code, reason: code });
const answer = (value: unknown) => act(async () => { h.answers.shift()!(value); });
const control = () => screen.getByTestId('commit');

describe('DesignBar: when the panel locks', () => {
  beforeEach(() => { h.answers = []; h.version = 'v1'; h.additional = []; h.storeClasses = RICH; h.doc = new Y.Doc(); });

  it('stays usable, and mounted, while checks run and while the source is moving', async () => {
    const view = render(<DesignBar />);
    const first = control();
    expect(first).not.toBeDisabled();
    first.focus();
    await answer(open);
    h.version = 'v2'; view.rerender(<DesignBar />); // a file write landed: a new check runs
    expect(h.answers).toHaveLength(1);
    expect(control()).not.toBeDisabled();
    await answer(refuse('stale-source'));
    expect(control()).not.toBeDisabled();
    expect(control()).toBe(first);
    expect(document.activeElement).toBe(first);
  });

  it('a definite refusal locks, and a check in flight does not unlock it', async () => {
    const view = render(<DesignBar />);
    await answer(refuse('dynamic-expression'));
    expect(control()).toBeDisabled();
    h.version = 'v2'; view.rerender(<DesignBar />);
    expect(control()).toBeDisabled();
    await answer(open);
    expect(control()).not.toBeDisabled();
  });
});
