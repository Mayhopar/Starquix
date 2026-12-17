/**
 * Motion editing shared by the right panel's Animations section and the footer timeline
 * (design: docs/plans/2026-12-14-motion-keyframes-design.md). Keyframes are written to the element's .astro file
 * through rewriteLocalFile (one durable write, one ⌘Z), the class through the class store. Previews go to every
 * canvas frame through MOTION_PREVIEW (forwarded by ViewportFrame).
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSelectedElement, useScannedElements, type ScannedElement } from '@/context/SelectionContext';
import { useClassStore } from '@/context/ClassStoreContext';
import { useUndoContext } from '@/context/UndoContext';
import { readLocalFile, rewriteLocalFile } from '@/utils/localElementSource';
import { parseSourceLocationFromKey } from '@/utils/sourceLocationKey';
import { getGestureScope } from '@/components/ui/valueGesture';
import BreakpointContext from '@/context/BreakpointContext';
import type { MotionPreviewMessage } from '@/bridge/types';
import { getActiveSaveProjectId } from '@/services/pendingProjectMutations';
import { getDurableEditStatus, subscribeDurableEditStatus } from '@/services/durableEdits/status';
import {
  findKeyframes, foundOrder, keyframesCss, newName, previewOf, previewTime, readElementMotion, setPose, upsertKeyframes,
  writeMotionClasses, type ElementMotion, type FoundAnimation, type Motion, type MotionAxis, type Pose,
} from './motionKeyframes';
import { askFrames } from './motionQuery';
import { CONFIG_FILES, mergeSources, partFiles, type SourceKeyframe } from './keyframeSources';
import { writeFound } from './keyframeWrite';
import { usePlayback, remap, type Playback } from './usePlayback';
import type { Mode } from './playbackSource';
import type { Scope } from './playbackEdit';

// ── Shared state: the timeline's axis and playhead, and each file's keyframes ──

/** `at`: the playhead, in ms (time) or % of the element's trip (scroll). `open`: the Motion tab is showing.
 *  `recording`: a ◆ was clicked; Design bar edits go into the key point at `at` (useMotionRecorder). */
export interface MotionUi { axis: MotionAxis; at: number; open: boolean; recording: boolean }
let ui: MotionUi = { axis: 'time', at: 0, open: false, recording: false };
const files = new Map<string, ReturnType<typeof findKeyframes>>();
let filesVersion = 0;
/** Reads in flight: the panel and the timeline both ask for a file on each scan. */
const reading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const emit = () => listeners.forEach(l => l());

export function setMotionUi(patch: Partial<MotionUi>) {
  // Moving the playhead leaves the key point being recorded, unless the same patch starts recording there.
  const next = 'at' in patch && patch.at !== ui.at && !('recording' in patch) ? { ...patch, recording: false } : patch;
  // A scrub sends a patch per pointer move; the snapped playhead changes on few of them.
  if ((Object.keys(next) as (keyof MotionUi)[]).every(k => ui[k] === next[k])) return;
  ui = { ...ui, ...next };
  emit();
}
export const useMotionUi = () => useSyncExternalStore(subscribe, () => ui);
/** The playhead while a ◆ records, else null: the Design bar re-renders on a scrub only while it records. */
export const useRecordingAt = () => useSyncExternalStore(subscribe, () => (ui.open && ui.recording ? ui.at : null));

/** The element whose key point records, and the writer that saves it. The timeline sets it while a ◆ records;
 *  useMotionRecorder reads it, so the Design bar needs no Motion context of its own. */
export interface RecordTarget { item: MotionItem; write: (item: MotionItem, next: Motion) => Promise<string | null> }
let recordTarget: RecordTarget | null = null;
export function setRecordTarget(target: RecordTarget | null) {
  if (target === recordTarget) return;
  recordTarget = target;
  emit();
}
export const useRecordTarget = () => useSyncExternalStore(subscribe, () => recordTarget);

function setKeyframes(file: string, keyframes: ReturnType<typeof findKeyframes>) { files.set(file, keyframes); filesVersion++; emit(); }
const setFile = (file: string, source: string | null) => setKeyframes(file, findKeyframes(source ?? ''));
function loadFile(file: string) {
  if (!reading.has(file)) {
    reading.set(file, readLocalFile(file).then(s => setFile(file, s), () => setFile(file, null)).finally(() => reading.delete(file)));
  }
  return reading.get(file)!;
}

const fileOfKey = (key: string) => parseSourceLocationFromKey(key)?.file ?? key;

/** The page's CSS animations by element key (null = not reported yet), from the frame on the canvas breakpoint. */
let animations: Map<string, FoundAnimation[]> | null = null;
/** The Tailwind config and parts: each file's text in merge order, and their keyframes (null = not read yet). */
let parts: { files: string[]; texts: Map<string, string | null>; merged: Map<string, SourceKeyframe> } | null = null;
let activeBreakpoint = 'xs';

/** The last report as JSON: a rescan that reports the same animations keeps the read, so rows do not re-read. */
let animationsJson = '';

type FrameJob = { breakpoint: string; force: boolean; generation: number };
let frameGeneration = 0;
let frameActive: FrameJob | null = null;
let frameRequested: FrameJob | null = null;
let frameWaiters: Array<() => void> = [];
let pendingRemap: { run: () => boolean } | null = null;

function checkPendingRemap() {
  if (!pendingRemap) return;
  if (pendingRemap.run()) pendingRemap = null;
}

function applyAnimations(list: FoundAnimation[] | null, force: boolean) {
  const json = JSON.stringify(list ?? []);
  if (json === animationsJson && !force) return;
  if (json !== animationsJson) {
    const next = new Map<string, FoundAnimation[]>();
    for (const a of list ?? []) next.set(a.key, [...next.get(a.key) ?? [], a]);
    animations = next; animationsJson = json;
  }
  filesVersion++; emit();
  checkPendingRemap();
}

function startFrameJob(job: FrameJob) {
  frameActive = job;
  frameRequested = null;
  const finish = (list: FoundAnimation[] | null, ok: boolean) => {
    if (frameActive !== job) return;
    frameActive = null;
    if (ok && job.generation === frameGeneration) applyAnimations(list, job.force);
    if (frameRequested) { const next = frameRequested; frameRequested = null; startFrameJob(next); }
    else { const waiters = frameWaiters; frameWaiters = []; waiters.forEach(resolve => resolve()); }
  };
  askFrames<FoundAnimation[]>({ kind: 'animations' }, job.breakpoint)
    .then(list => finish(list, true), () => finish(null, false));
}

/** Coalesces invalidations; a superseding breakpoint request starts at once, other invalidations trail the read. */
function queueFrameRefresh(breakpoint: string, force = false, supersede = false): Promise<void> {
  const job: FrameJob = { breakpoint, force, generation: ++frameGeneration };
  const waiter = new Promise<void>(resolve => frameWaiters.push(resolve));
  if (!frameActive || supersede) {
    if (supersede) frameRequested = null;
    startFrameJob(job);
  } else {
    frameRequested = job;
  }
  return waiter;
}

const merge = (files: string[], texts: Map<string, string | null>) => mergeSources(files.map(f => [f, texts.get(f) ?? null]));

type PartsJob = { force: boolean; generation: number };
let partsGeneration = 0;
let partsActive: PartsJob | null = null;
let partsRequested: PartsJob | null = null;
let partsWaiters: Array<() => void> = [];

async function readPartsData() {
  const read = (f: string) => readLocalFile(f).catch(() => null);
  // The first config that exists wins (CONFIG_FILES order).
  const configs = await Promise.all(CONFIG_FILES.map(read));
  const i = configs.findIndex(t => t !== null);
  const files = i < 0 ? [] : partFiles(CONFIG_FILES[i], configs[i]!);
  const texts = new Map<string, string | null>(i < 0 ? [] : [[CONFIG_FILES[i], configs[i]], ...await Promise.all(files.slice(1).map(async f => [f, await read(f)] as const))]);
  return { files, texts };
}

function applyParts(data: { files: string[]; texts: Map<string, string | null> }, force: boolean) {
  const { files, texts } = data;
  // Unchanged files keep the read, so a rescan does not re-read every row.
  if (parts && files.join() === parts.files.join() && files.every(f => texts.get(f) === parts!.texts.get(f))) {
    if (force) { filesVersion++; emit(); }
    return;
  }
  parts = { files, texts, merged: merge(files, texts) };
  filesVersion++; emit();
}

function startPartsJob(job: PartsJob) {
  partsActive = job;
  partsRequested = null;
  void readPartsData().then((data) => {
    if (partsActive !== job) return;
    partsActive = null;
    if (job.generation === partsGeneration) applyParts(data, job.force);
    if (partsRequested) { const next = partsRequested; partsRequested = null; startPartsJob(next); }
    else { const waiters = partsWaiters; partsWaiters = []; waiters.forEach(resolve => resolve()); }
  });
}

function queuePartsRefresh(force = false): Promise<void> {
  const job: PartsJob = { force, generation: ++partsGeneration };
  const waiter = new Promise<void>(resolve => partsWaiters.push(resolve));
  if (!partsActive) startPartsJob(job);
  else partsRequested = job;
  return waiter;
}

function storeStateSignature(store: Record<string, unknown> | null | undefined): string {
  if (!store) return '';
  const entries = Object.entries(store);
  const parts = new Array<string>(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const [key, entry] = entries[i];
    const classes = typeof entry === 'string' ? entry : (entry as { classes?: string } | null)?.classes ?? '';
    parts[i] = `${key}\u0000${classes}`;
  }
  return parts.join('\u0001');
}

function setPartText(file: string, text: string) {
  if (!parts) return;
  parts.texts.set(file, text);
  parts = { ...parts, merged: merge(parts.files, parts.texts) };
  filesVersion++; emit();
}

/** How many elements edit each found keyframe (decision 12), counted over the whole page. */
function usersOf(list: Map<string, FoundAnimation[]>): Map<string, number> {
  const users = new Map<string, number>();
  for (const found of list.values()) {
    const name = foundOrder(found)[0]?.name;
    if (name) users.set(name, (users.get(name) ?? 0) + 1);
  }
  return users;
}

export interface MotionItem { element: ScannedElement; classes: string; read: ElementMotion }

/** Every scanned element's motion, or only the element keyed `only`. Files with Motion classes are read on each scan
 *  (a scan follows each page reload, an agent's edits included); a write updates its file at once. */
export function useMotionItems(only?: string | null): MotionItem[] {
  const { scannedElements: all } = useScannedElements();
  const scannedElements = useMemo(() => (only === undefined ? all : all.filter(e => e.key === only)), [all, only]);
  const { state: store, getStoredClasses } = useClassStore();
  const version = useSyncExternalStore(subscribe, () => filesVersion);
  // The frame on screen answers: lg: classes, and the animations they start, only run there. No provider: the base frame.
  const breakpoint = useContext(BreakpointContext)?.viewportBreakpoint ?? 'xs';
  useEffect(() => {
    const wanted = new Set(scannedElements.filter(e => (getStoredClasses(e.key) ?? e.classes).includes('animate-[sq-')).map(e => fileOfKey(e.key)));
    wanted.forEach(f => void loadFile(f));
  }, [scannedElements]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each scan asks again: a scan follows each page reload, an agent's edits included. A selection change does not.
  useEffect(() => {
    const changed = activeBreakpoint !== breakpoint;
    activeBreakpoint = breakpoint;
    void queueFrameRefresh(breakpoint, false, changed);
    void queuePartsRefresh(false);
  }, [all, breakpoint]);
  // Class-store changes (a write, undo or redo) can change the running animations: invalidate the frame report.
  const storeSignature = useMemo(() => storeStateSignature(store), [store]);
  const lastStoreSignature = useRef(storeSignature);
  useEffect(() => {
    if (lastStoreSignature.current === storeSignature) return;
    lastStoreSignature.current = storeSignature;
    void queueFrameRefresh(activeBreakpoint, true);
  }, [storeSignature]);
  const scanFiles = useMemo(() => {
    const set = new Set<string>();
    for (const el of all) {
      const file = el.sourceLocation?.file ?? parseSourceLocationFromKey(el.key)?.file;
      if (file) set.add(file);
    }
    for (const file of parts?.files ?? []) set.add(file);
    for (const file of CONFIG_FILES) set.add(file);
    return set;
  }, [all, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const scanFilesRef = useRef(scanFiles);
  scanFilesRef.current = scanFiles;
  const partsFilesRef = useRef<string[]>([]);
  partsFilesRef.current = parts?.files ?? [];
  // Accepted durable edits, undo/redo and outside file changes invalidate the shared frame and source reads.
  useEffect(() => {
    const isRelevant = (file: string) => scanFilesRef.current.has(file);
    const touchesParts = (files: string[]) => files.some(file => partsFilesRef.current.includes(file) || CONFIG_FILES.includes(file));
    const onFilesChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ files?: string[]; gone?: string[]; projectId?: string }>).detail;
      const active = getActiveSaveProjectId();
      if (detail?.projectId && active && detail.projectId !== active) return;
      const files = [...(detail?.files ?? []), ...(detail?.gone ?? [])];
      if (!files.some(isRelevant)) return;
      if (touchesParts(files)) void queuePartsRefresh(true);
      void queueFrameRefresh(activeBreakpoint, true);
    };
    const onRawFileChanged = (e: Event) => {
      const files = (e as CustomEvent<{ files?: string[] }>).detail?.files ?? [];
      if (!files.some(isRelevant)) return;
      if (touchesParts(files)) void queuePartsRefresh(true);
      void queueFrameRefresh(activeBreakpoint, true);
    };
    window.addEventListener('sq:files-changed', onFilesChanged);
    window.addEventListener('sq:raw-file-changed', onRawFileChanged);
    const observed = new Map<string, number>();
    const current = getActiveSaveProjectId();
    if (current) observed.set(current, getDurableEditStatus(current).acceptedRevision);
    const offAccepted = subscribeDurableEditStatus(() => {
      const projectId = getActiveSaveProjectId();
      if (!projectId) return;
      const status = getDurableEditStatus(projectId);
      const previous = observed.get(projectId) ?? 0;
      if (status.acceptedRevision <= previous) return;
      observed.set(projectId, status.acceptedRevision);
      if (status.phase === 'accepted') void queueFrameRefresh(activeBreakpoint, true);
    });
    return () => {
      window.removeEventListener('sq:files-changed', onFilesChanged);
      window.removeEventListener('sq:raw-file-changed', onRawFileChanged);
      offAccepted();
    };
  }, []);
  return useMemo(() => {
    const users = animations ? usersOf(animations) : new Map<string, number>();
    return scannedElements.map((element) => {
      const classes = getStoredClasses(element.key) ?? element.classes;
      const found = animations ? animations.get(element.key) ?? [] : null;
      const read = readElementMotion(classes, files.get(fileOfKey(element.key)), element.tagName, found, parts?.merged);
      const name = read.motion?.found?.source.name;
      return { element, classes, read: name ? { ...read, users: users.get(name) } : read };
    });
    // `store` and `version` re-run the read after a class write, a file read or an animation report.
  }, [scannedElements, getStoredClasses, store, version]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ── Canvas preview ──

export function postPreview(payload: MotionPreviewMessage['payload']) {
  window.postMessage({ type: 'SYNC_MOTION_PREVIEW', payload }, '*');
}

/** Plays the motion on the element from its start, or stops its preview when there is none. */
export function playMotion(key: string, motion: Motion | null) {
  postPreview(motion ? { key, action: 'play', ...previewOf(motion) } : { key, action: 'stop' });
}

/** Holds the element at the playhead. No motion holds it at its own look. */
export function seekMotion(key: string, motion: Motion | null, at: number) {
  const timing = motion ? previewOf(motion) : { keyframes: [], duration: 1, delay: 0, iterations: 1, pseudo: null };
  postPreview({ key, action: 'seek', ...timing, time: motion ? previewTime(motion.axis, at) : 0 });
}

// ── Writing ──

/** A motion with one key point at the element's own look, for a first drag. */
const emptyMotion = (tag: string, axis: MotionAxis): Motion =>
  ({ name: newName(tag), axis, loop: false, points: [{ at: 0, css: {}, ease: 'out' }] });

/**
 * Writes an element's motion (null removes it); resolves to an error message or null. The class goes first: the class
 * store refuses a write whose file changed since the last scan, and the keyframes write changes it. The new keyframes
 * are cached before the class lands, so the element never reads as custom in between.
 */
export function useMotionWriter() {
  const { setClasses } = useClassStore();
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  return async (item: Pick<MotionItem, 'element' | 'classes' | 'read'>, next: Motion | null): Promise<string | null> => {
    // A found motion lives in its Tailwind part: only its stops change, never the element's classes (design section 3).
    const found = next?.found ?? item.read.motion?.found;
    if (found) {
      if (!next) return 'Animations from the site\'s Tailwind files cannot be removed here.';
      try {
        takeSnapshot();
        await rewriteLocalFile(found.source.file, (before) => {
          const after = writeFound(before ?? '', next);
          setPartText(found.source.file, after);
          return after;
        }, claimSnapshot());
        return null;
      } catch (e) {
        void queuePartsRefresh();
        return e instanceof Error ? e.message : String(e);
      }
    }
    const file = fileOfKey(item.element.key);
    if (!file.endsWith('.astro')) return `Animations need an .astro file. This element is in ${file}.`;
    const name = next?.name ?? item.read.motion?.name;
    const classes = writeMotionClasses(item.classes, next);
    try {
      if (next) setKeyframes(file, new Map([...files.get(file) ?? [], ...findKeyframes(keyframesCss(next))]));
      if (classes !== item.classes && !await setClasses(item.element.key, classes)) {
        void loadFile(file);
        return 'The class change was not saved.';
      }
      if (name) {
        takeSnapshot();
        await rewriteLocalFile(file, (before) => {
          const after = upsertKeyframes(before ?? '', name, next ? keyframesCss(next) : null);
          setFile(file, after);
          return after;
        }, claimSnapshot());
      }
      return null;
    } catch (e) {
      void loadFile(file);
      return e instanceof Error ? e.message : String(e);
    }
  };
}

/** Auto-key: the pose at the playhead changes, on its key point or a new one there. */
export function autoKey(item: MotionItem, at: number, axis: MotionAxis, patch: Partial<Pose>): Motion {
  return setPose(item.read.motion ?? emptyMotion(item.element.tagName, axis), at, patch);
}

const playbackModeOf = (effect: FoundAnimation): Mode =>
  effect.axis === 'scroll' ? 'scroll' : effect.loop ? 'loop' : 'once';

/** The selected element's motion and the actions on it. */
export function useSelectedMotion() {
  const { key } = useSelectedElement();
  const { scannedElements: fullScan } = useScannedElements();
  const item = useMotionItems(key)[0] ?? null;
  const write = useMotionWriter();
  const motionUi = useMotionUi();
  const revision = useSyncExternalStore(subscribe, () => filesVersion);
  const [problemState, setProblemState] = useState<{ key: string | null; message: string | null }>({ key: null, message: null });
  useEffect(() => { setProblemState({ key, message: null }); }, [key]);
  const keyRef = useRef(key);
  keyRef.current = key;
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const changeStart = useRef<{ key: string | null; effect: FoundAnimation | null } | null>(null);
  const submittingRef = useRef(false);

  // A matching post-save frame report remaps the old span once. A mismatch keeps waiting for a later report
  // (without polling); selection changes drop it and a scrub during the save is preserved.
  const refreshPlayback = useCallback(async (mode: Mode, changed = true) => {
    const captured = changeStart.current;
    changeStart.current = null;
    const selectedKey = keyRef.current;
    if (!changed || !captured || !aliveRef.current || captured.key === null || captured.key !== selectedKey) {
      await queueFrameRefresh(activeBreakpoint, true);
      return;
    }
    const before = captured.effect;
    const originKey = captured.key;
    if (!before) { await queueFrameRefresh(activeBreakpoint, true); return; }
    if (playbackModeOf(before) === mode) {
      await queueFrameRefresh(activeBreakpoint, true);
      return;
    }
    const expected = mode;
    pendingRemap = {
      run: () => {
        if (!aliveRef.current || keyRef.current !== originKey) return true;
        const after = foundOrder(animations?.get(originKey) ?? [])
          .find(a => a.name === before.name && a.pseudo === before.pseudo);
        if (!after || playbackModeOf(after) !== expected) return false;
        const previousAt = ui.at;
        setMotionUi({
          axis: after.axis,
          at: remap(previousAt, [before.start, before.end], [after.start, after.end]),
          recording: false,
        });
        return true;
      },
    };
    await queueFrameRefresh(activeBreakpoint, true);
  }, []);

  const found = item?.read.motion?.found;
  const effects = key ? animations?.get(key) : undefined;
  const target = found && effects ? foundOrder(effects)[0] ?? null : null;
  const reportProblem = useCallback((message: string | null, originKey?: string | null) => {
    setProblemState({ key: originKey ?? keyRef.current, message });
  }, []);
  const rawPlayback: Playback | null = usePlayback({
    target, rows: fullScan, revision, refresh: refreshPlayback, onProblem: reportProblem,
  });
  const playback: Playback | null = rawPlayback && {
    ...rawPlayback,
    change: async (mode: Mode, scope: Scope) => {
      if (rawPlayback.busy || submittingRef.current || changeStart.current) return;
      submittingRef.current = true;
      const selectedKey = keyRef.current;
      const token = {
        key: selectedKey,
        effect: selectedKey ? foundOrder(animations?.get(selectedKey) ?? [])[0] ?? null : null,
      };
      changeStart.current = token;
      pendingRemap = null;
      try { await rawPlayback.change(mode, scope); }
      finally {
        submittingRef.current = false;
        if (changeStart.current === token) changeStart.current = null;
      }
    },
  };

  const apply = async (next: Motion | null) => {
    if (!item) return;
    // With the timeline open the playhead hold shows the change; otherwise the animation plays once.
    if (!motionUi.open) playMotion(item.element.key, next);
    const message = await write(item, next);
    setProblemState({ key: item.element.key, message });
  };
  return {
    key, item, problem: problemState.key === key ? problemState.message : null, ui: motionUi, apply, playback,
    motion: item?.read.motion ?? null,
    // A field commits once per gesture: arrow ticks only preview, a half-typed value ('stash') does nothing.
    setPose: (patch: Partial<Pose>) => {
      if (!item) return;
      const next = autoKey(item, motionUi.at, motionUi.axis, patch);
      const scope = getGestureScope();
      if (scope === 'commit') void apply(next);
      else if (scope === 'preview') seekMotion(item.element.key, next, motionUi.at);
    },
    play: () => { if (item) playMotion(item.element.key, item.read.motion); },
  };
}
