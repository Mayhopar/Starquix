/**
 * Web demo, the sample (?sample=1, webTour.ts): a guided first edit in three steps. Click the big heading, change it,
 * see the change in Source. The card is components/Canvas/SampleGuide.tsx; this file holds its rules, so they are tested
 * without a canvas. It reads only state the editor already has (the selection, the scanned elements, the design panel's
 * tab) and adds nothing to the canvas or the bridge.
 *
 * The sample (starquix-cloud web-demo/sample/) has exactly one <h1>, written in src/pages/index.astro itself; nothing
 * here names its text, so swapping the sample needs no change here.
 */
import { useSyncExternalStore } from 'react';
import { trackDemo, type DemoEvent } from './desktopApp';

/** localStorage: the guide's state, so a reload keeps the step and no step is counted twice. */
export const GUIDE_KEY = 'sq-web-guide';

export type GuideStep = 1 | 2 | 3 | 'done' | 'closed';
/** `heading`: the <h1>'s text when step 1 was done; step 2 is done once it differs. */
export interface GuideState { step: GuideStep; heading?: string }

/** What the guide reads from the editor. `heading` is null while unknown or while its text is being typed. */
export interface GuideView { selectedIsHeading: boolean; heading: string | null; sourceTab: boolean }

const EVENTS: Record<1 | 2 | 3, DemoEvent> = { 1: 'Guide heading clicked', 2: 'Guide text changed', 3: 'Guide source seen' };
const PAGE = /(^|\/)src\/pages\/index\.astro$/;

/** The selection is the sample's heading: an <h1> written in src/pages/index.astro. */
export const isPageHeading = (tagName: string | null | undefined, at: { file: string } | null | undefined): boolean =>
  tagName?.toLowerCase() === 'h1' && !!at && PAGE.test(at.file);

/** The text of the sample's heading among the scanned elements, or null. */
export function pageHeading(elements: ReadonlyArray<{ tagName: string; sourceLocation?: { file: string }; textContent?: string }>): string | null {
  return elements.find(el => isPageHeading(el.tagName, el.sourceLocation))?.textContent ?? null;
}

/** One step forward when the current one is done, else the same state. Steps only go forward. */
function advance(s: GuideState, v: GuideView): GuideState {
  if (s.step === 1 && v.selectedIsHeading && v.heading !== null) return { step: 2, heading: v.heading };
  if (s.step === 2 && v.heading !== null && v.heading !== s.heading) return { step: 3 };
  if (s.step === 3 && v.selectedIsHeading && v.sourceTab) return { step: 'done' };
  return s;
}

let memory: GuideState = { step: 1 }; // storage blocked: the guide still works for this page load

export function loadGuide(): GuideState {
  try {
    const saved = JSON.parse(localStorage.getItem(GUIDE_KEY) ?? 'null') as GuideState | null;
    if (saved === null) return memory;
    return [1, 2, 3, 'done', 'closed'].includes(saved.step) ? saved : { step: 1 };
  } catch (error) {
    return error instanceof SyntaxError ? { step: 1 } : memory;
  }
}

function save(s: GuideState): GuideState {
  memory = s;
  try { localStorage.setItem(GUIDE_KEY, JSON.stringify(s)); } catch { /* blocked: memory only */ }
  return s;
}

/** Moves the saved guide on when its step is done, and counts that step once (saved first, then counted). Reads the
 *  saved state, not the caller's, so StrictMode's second effect run counts nothing again. */
export function advanceGuide(v: GuideView): GuideState {
  const s = loadGuide();
  const next = advance(s, v);
  if (next === s) return s;
  save(next);
  trackDemo(EVENTS[s.step as 1 | 2 | 3]);
  return next;
}

/** × at any step: closed for good, the editor is a normal editor. */
export const closeGuide = (): GuideState => save({ step: 'closed' });

// The design panel's tab is DesignBar's own state; it reports it here (setDesignTab), the guide reads it.
let tab: string | null = null;
const listeners = new Set<() => void>();
export function setDesignTab(next: string | null): void {
  if (next === tab) return;
  tab = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useSourceTab = (): boolean => useSyncExternalStore(subscribe, () => tab === 'source');
