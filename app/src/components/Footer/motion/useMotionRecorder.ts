/**
 * Recording (design: docs/plans/2026-12-14-motion-v3-design.md, section 1): while a key point is selected in the Motion
 * tab, the Design bar shows that point's CSS as classes and its writes go into the point. The element's own classes
 * stay as they are. A new class's CSS comes from the bridge (MOTION_QUERY 'resolve'), read on a hidden copy of the
 * element; a removed overlay class drops its property.
 */
import { useEffect, useMemo, useState } from 'react';
import { parseClasses } from '@/components/DesignBar/utils';
import { getPropertyGroup } from '@/core/classes/properties';
import { overlayClasses, recordDiff } from './cssClasses';
import { askFrames } from './motionQuery';
import { pointIndexAt, setCss, type Css } from './motionKeyframes';
import { useMotionUi, useRecordTarget } from './useMotion';

export interface MotionRecorder {
  /** The classes the Design bar shows. */
  overlay: string;
  index: number;
  total: number;
  problem: string | null;
  setClasses: (key: string, classes: string) => Promise<boolean>;
  previewClasses: (key: string, classes: string) => void;
}

/**
 * `breakpoint`: the Design bar's editing layer ('xs' or 'lg'), where the point's classes show. `frame`: the canvas
 * frame's breakpoint, which resolves new classes (lg: rules only run in the lg frame).
 */
export function useMotionRecorder(key: string | null, base: string, breakpoint: string, frame = breakpoint): MotionRecorder | null {
  const ui = useMotionUi();
  const target = useRecordTarget();
  const [problem, setProblem] = useState<string | null>(null);
  const motion = target?.item.read.motion ?? null;
  const index = motion && ui.open && ui.recording && key === target!.item.element.key ? pointIndexAt(motion, ui.at) : -1;
  const point = index >= 0 ? motion!.points[index] : null;
  useEffect(() => setProblem(null), [key, point?.at]);

  return useMemo(() => {
    if (!point || !motion || !key) return null;
    const shown = overlayClasses(base, point.css, breakpoint);
    return {
      overlay: shown.classes, index, total: motion.points.length, problem,
      // shortcut: a stepper tick shows nothing until the commit; preview through MOTION_PREVIEW if asked.
      previewClasses: () => {},
      setClasses: async (_key: string, classes: string) => {
        const { add, drop, refused } = recordDiff(shown.classes, classes, shown.props, breakpoint);
        if (refused.length) {
          setProblem(`A key point holds the element's default look. ${refused.join(' ')} cannot be recorded.`);
          return false;
        }
        let set: Css = {};
        if (add.length) {
          const groups = new Set(add.map(getPropertyGroup));
          const own = parseClasses(base).filter(t => !groups.has(getPropertyGroup(t.replace(/^(?:[\w/-]+:)*/, ''))));
          const resolved = await askFrames<Css>({ kind: 'resolve', key, base: own, add }, frame);
          if (!resolved || !Object.keys(resolved).length) {
            setProblem(`${add.join(' ')} sets no CSS here, so nothing was saved.`);
            return false;
          }
          set = resolved;
        }
        const failed = await target!.write(target!.item, setCss(motion, point.at, set, drop.filter(p => !(p in set))));
        setProblem(failed);
        return !failed;
      },
    };
  }, [point, motion, key, base, breakpoint, frame, index, problem, target]);
}
