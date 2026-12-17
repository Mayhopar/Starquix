/**
 * Motion editing shared by the right panel's Animations section and the footer timeline
 * (design: docs/plans/2026-12-14-motion-keyframes-design.md). Keyframes are written to the element's .astro file
 * through rewriteLocalFile (one durable write, one ⌘Z), the class through the class store. Previews go to every
 * canvas frame through MOTION_PREVIEW (forwarded by ViewportFrame).
 */
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useSelectedElement, useScannedElements, type ScannedElement } from '@/context/SelectionContext';
import { useClassStore } from '@/context/ClassStoreContext';
import { useUndoContext } from '@/context/UndoContext';
import { readLocalFile, rewriteLocalFile } from '@/utils/localElementSource';
import { parseSourceLocationFromKey } from '@/utils/sourceLocationKey';
import { getGestureScope } from '@/components/ui/valueGesture';
import BreakpointContext from '@/context/BreakpointContext';
import type { MotionPreviewMessage } from '@/bridge/types';
import {
  findKeyframes, foundOrder, keyframesCss, newName, previewOf, previewTime, readElementMotion, setPose, upsertKeyframes,
  writeMotionClasses, type ElementMotion, type FoundAnimation, type Motion, type MotionAxis, type Pose,
} from './motionKeyframes';
import { askFrames } from './motionQuery';
import { CONFIG_FILES, mergeSources, partFiles, type SourceKeyframe } from './keyframeSources';
import { writeFound } from './keyframeWrite';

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
let askingAnimations: Promise<void> | null = null;
let readingParts: Promise<void> | null = null;

/** The last report as JSON: a rescan that reports the same animations keeps the read, so rows do not re-read. */
let animationsJson = '';

function loadAnimations(breakpoint: string) {
  askingAnimations ??= askFrames<FoundAnimation[]>({ kind: 'animations' }, breakpoint).then((list) => {
    const json = JSON.stringify(list ?? []);
    if (animations && json === animationsJson) return;
    const next = new Map<string, FoundAnimation[]>();
    for (const a of list ?? []) next.set(a.key, [...next.get(a.key) ?? [], a]);
    animations = next; animationsJson = json; filesVersion++; emit();
  }).finally(() => { askingAnimations = null; });
  return askingAnimations;
}

const merge = (files: string[], texts: Map<string, string | null>) => mergeSources(files.map(f => [f, texts.get(f) ?? null]));

function loadParts() {
  readingParts ??= (async () => {
    const read = (f: string) => readLocalFile(f).catch(() => null);
    // The first config that exists wins (CONFIG_FILES order).
    const configs = await Promise.all(CONFIG_FILES.map(read));
    const i = configs.findIndex(t => t !== null);
    const files = i < 0 ? [] : partFiles(CONFIG_FILES[i], configs[i]!);
    const texts = new Map<string, string | null>(i < 0 ? [] : [[CONFIG_FILES[i], configs[i]], ...await Promise.all(files.slice(1).map(async f => [f, await read(f)] as const))]);
    // Unchanged files keep the read, so a rescan does not re-read every row.
    if (parts && files.join() === parts.files.join() && files.every(f => texts.get(f) === parts!.texts.get(f))) return;
    parts = { files, texts, merged: merge(files, texts) };
    filesVersion++; emit();
  })().finally(() => { readingParts = null; });
  return readingParts;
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
  useEffect(() => { void loadAnimations(breakpoint); void loadParts(); }, [all, breakpoint]);
  // A raw-file undo/redo (Tailwind config and parts) changes the keyframe source: re-read it.
  useEffect(() => {
    const onRawFileChanged = (e: Event) => {
      const files = (e as CustomEvent<{ files?: string[] }>).detail?.files ?? [];
      if (files.some(file => parts?.files.includes(file))) void Promise.resolve(readingParts).finally(() => loadParts());
    };
    window.addEventListener('sq:raw-file-changed', onRawFileChanged);
    return () => window.removeEventListener('sq:raw-file-changed', onRawFileChanged);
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
        void loadParts();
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

/** The selected element's motion and the actions on it. */
export function useSelectedMotion() {
  const { key } = useSelectedElement();
  const item = useMotionItems(key)[0] ?? null;
  const write = useMotionWriter();
  const motionUi = useMotionUi();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [key]);

  const apply = async (next: Motion | null) => {
    if (!item) return;
    // With the timeline open the playhead hold shows the change; otherwise the animation plays once.
    if (!motionUi.open) playMotion(item.element.key, next);
    setProblem(await write(item, next));
  };
  return {
    key, item, problem, ui: motionUi, apply,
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
