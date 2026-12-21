/**
 * Position Block - Tailwind version
 *
 * Controls for CSS position and inset values (top/right/bottom/left).
 * Note: z-index is in AppearanceBlock.
 */

import React, { useState, useEffect, useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import { GestureHostContext } from '@/components/ui/valueGesture';
import { findClass, setClass, utilityPattern, splitLength, lengthProps } from '../utils';
import { resolveToClass } from '@/core/classes/vocabulary';
import { SegmentedControl } from '@/components/ui';
import { Field, Row } from '@/components/ui';
import { InsetTopIcon, InsetBottomIcon, InsetLeftIcon, InsetRightIcon } from '@/assets/icons';
import { useMixedValue, ownsGroups, type Owns } from '../multi/mixed';
import { useSelectedKeyOptional } from '@/context/SelectionContext';
import { dragOffsetStore } from '@/components/Canvas/dragOffsetStore';

// ============================================================================
// Constants
// ============================================================================

/** One undo step per typed value: a keystroke burst quieter than this commits
 *  once. Long enough to bridge normal typing, short enough to feel live. */
const INSET_COMMIT_DEBOUNCE_MS = 500;

const POSITION_OPTIONS = [
  { label: 'Static', value: 'static' },
  {
    label: 'Other',
    value: 'other',
    dropdown: [
      { label: 'Relative', value: 'relative' },
      { label: 'Absolute', value: 'absolute' },
      { label: 'Fixed', value: 'fixed' },
      { label: 'Sticky', value: 'sticky' }
    ]
  }
];

// ============================================================================
// Helpers
// ============================================================================

const parsePosition = (classes: string): string => {
  const token = findClass(classes, /^(static|relative|absolute|fixed|sticky)$/);
  return token || 'static';
};

type Side = 'top' | 'right' | 'bottom' | 'left';
const INSET_UNITS = ['px', '%', 'rem', 'vw', 'vh'];

// The field reads, an edit replaces and a multi edit owns one token: utilityPattern(side), -top-2 included.
const parseInset = (classes: string, side: Side): string => {
  const pattern = utilityPattern(side);
  const token = classes.split(/\s+/).reverse().find(token => pattern.test(token));

  if (!token) return '';

  const match = token.match(pattern);
  if (!match) return '';

  const [, sign, value] = match;

  // Arbitrary values keep their unit: [10px], [2rem], [50%]
  const arbitrary = value.match(/^\[(-?\d*\.?\d+)([a-z%]*)\]$/);
  if (arbitrary) {
    return `${sign}${arbitrary[1]}${arbitrary[2] || 'px'}`;
  }

  // Handle numeric scale values (top-4 = 16px) — strict: top-1/2 is the fraction below, not 1
  const num = Number(value);
  if (!isNaN(num)) {
    return `${sign}${num * 4}`;
  }

  // Handle special values
  if (value === 'full') return `${sign}100%`;
  if (value === 'auto') return 'auto';
  if (value === '0') return '0';
  if (value === 'px') return `${sign}1`;

  // Handle fractions
  const fraction = value.match(/^(\d+)\/(\d+)$/);
  if (fraction) {
    return `${sign}${Math.round((parseInt(fraction[1]) / parseInt(fraction[2])) * 100)}%`;
  }

  return '';
};

// ============================================================================
// Several selected — each control's own reader ("Mixed", design C6) and what
// each write owns (only those tokens change on every member, design §2)
// ============================================================================

const INSET_READERS: Record<Side, (classes: string) => string> = {
  top: c => parseInset(c, 'top'), right: c => parseInset(c, 'right'),
  bottom: c => parseInset(c, 'bottom'), left: c => parseInset(c, 'left'),
};
const OWNS = {
  position: ownsGroups('standalone:position'),
  /** The regex parseInset reads: both signs and the important form (`!top-4`). */
  inset: (side: Side): Owns => {
    const re = utilityPattern(side);
    return token => re.test(token);
  },
};

// ============================================================================
// Component
// ============================================================================

interface PositionBlockProps {
  classes: string;
  /** Usage-file moves can refresh the scan before the master class cache. Display only. */
  displayClasses?: string;
  /** `owns` = the tokens this write owns (multi-select: only they change on each member). */
  onClassesChange: (classes: string, owns?: Owns) => void;
}

export const PositionBlock: React.FC<PositionBlockProps> = ({
  classes,
  displayClasses = classes,
  onClassesChange
}) => {
  const [position, setPosition] = useState<string>('static');
  const [top, setTop] = useState<string>('');
  const [right, setRight] = useState<string>('');
  const [bottom, setBottom] = useState<string>('');
  const [left, setLeft] = useState<string>('');
  // Several selected: each control compares its OWN reader across members (design C6). A Mixed inset
  // being typed shows the typed value until its debounced commit lands (else each keystroke restarts
  // from the empty "Mixed" field).
  const mixed = {
    position: useMixedValue(parsePosition),
    top: useMixedValue(INSET_READERS.top),
    right: useMixedValue(INSET_READERS.right),
    bottom: useMixedValue(INSET_READERS.bottom),
    left: useMixedValue(INSET_READERS.left),
  };
  const [typing, setTyping] = useState<Side | null>(null);
  const insetMixed = (side: Side) => mixed[side] && typing !== side;

  // D5 (plan 2026-12-20): the dragged place while THIS element is being dragged. Its own subscription, so the rest of the
  // right panel does not render once per frame. Display only — no class write reads the store.
  const selectedKey = useSelectedKeyOptional();
  const live = useSyncExternalStore(dragOffsetStore.subscribe, dragOffsetStore.get);
  const liveOffset = live && live.key === selectedKey ? live : null;
  /** What a field shows: its own value plus the live offset, for a px length. */
  const shown = (value: string, opposite: string, delta: number) => {
    if (!liveOffset) return value;
    if ((!value || value === 'auto') && position === 'relative') {
      const other = splitLength(opposite);
      if (!opposite || opposite === 'auto') return `${delta}px`;
      if (other?.unit === 'px') return `${-Number(other.num) + delta}px`;
      return value; // A non-pixel opposite cannot be displayed as a pixel offset.
    }
    const length = splitLength(value);
    return length && length.unit === 'px' ? `${Number(length.num) + delta}px` : value;
  };

  // Sync from classes
  useEffect(() => {
    setTyping(null);
    setPosition(parsePosition(displayClasses));
    setTop(parseInset(displayClasses, 'top'));
    setRight(parseInset(displayClasses, 'right'));
    setBottom(parseInset(displayClasses, 'bottom'));
    setLeft(parseInset(displayClasses, 'left'));
  }, [displayClasses]);

  const handlePositionChange = useCallback((newPosition: string) => {
    setPosition(newPosition);

    let newClasses = setClass(classes, /^(static|relative|absolute|fixed|sticky)$/, null);

    if (newPosition !== 'static') {
      newClasses = newClasses + ` ${newPosition}`;
    }

    onClassesChange(newClasses.trim(), OWNS.position);
  }, [classes, onClassesChange]);

  // C7 (2026-08-26): committing per keystroke made typing "200" three undo
  // steps in BOTH runtimes (each intermediate value snapshotted / on disk).
  // A typing burst coalesces into ONE commit per side; the latest `classes` /
  // `onClassesChange` are read through refs at fire time so the debounced
  // commit never composes against a stale prop.
  const classesRef = useRef(classes);
  classesRef.current = classes;
  const onClassesChangeRef = useRef(onClassesChange);
  onClassesChangeRef.current = onClassesChange;
  const pendingInset = useRef<{
    side: 'top' | 'right' | 'bottom' | 'left';
    value: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const commitInset = useCallback((side: Side, value: string) => {
    // Remove old inset class for this side
    let newClasses = setClass(classesRef.current, utilityPattern(side), null);

    // Add new class if value is set
    const length = splitLength(value);
    if (length) newClasses += ' ' + resolveToClass(side, Number(length.num), length.unit);

    onClassesChangeRef.current(newClasses.trim(), OWNS.inset(side));
  }, []);

  const flushPendingInset = useCallback(() => {
    const p = pendingInset.current;
    if (!p) return;
    pendingInset.current = null;
    clearTimeout(p.timer);
    commitInset(p.side, p.value);
  }, [commitInset]);

  // Deselecting (or closing the panel) right after typing must not lose the
  // edit — flush whatever is still pending on unmount.
  useEffect(() => flushPendingInset, [flushPendingInset]);

  // Under a value gesture host (every DesignBar) the number field itself coalesces: typed text settles into ONE commit, a stepper
  // burst into one, and the class sink routes each call by scope. A second 500 ms coalescer on top would delay the commit
  // by half a second. Without a host (a bare block) the legacy coalescer below stays.
  const gestureHost = useContext(GestureHostContext);

  const handleInsetChange = useCallback((side: Side, value: string) => {
    // Update local state (instant echo — only the COMMIT is coalesced)
    setTyping(side);
    switch (side) {
      case 'top': setTop(value); break;
      case 'right': setRight(value); break;
      case 'bottom': setBottom(value); break;
      case 'left': setLeft(value); break;
    }
    if (gestureHost) { commitInset(side, value); return; }

    const p = pendingInset.current;
    if (p && p.side !== side) {
      flushPendingInset(); // a different side's burst ends now, in order
    } else if (p) {
      clearTimeout(p.timer);
    }
    pendingInset.current = {
      side,
      value,
      timer: setTimeout(() => {
        pendingInset.current = null;
        commitInset(side, value);
      }, INSET_COMMIT_DEBOUNCE_MS),
    };
  }, [commitInset, flushPendingInset, gestureHost]);

  const isPositioned = position !== 'static';

  return (
    <div className="space-y-1 pr-8 pb-2">
      {/* Position Type - Segmented Control */}
      <SegmentedControl
        options={POSITION_OPTIONS}
        value={position}
        mixed={mixed.position}
        onChange={handlePositionChange}
      />

      {/* Inset Values (only show when positioned) */}
      {isPositioned && (
        <div>
          <Row title="Inset" size="sm" />
          <div className="grid grid-cols-2 gap-1 pb-2">
            {/* Left column: Top and Bottom (vertical insets) */}
            <Field
              aria-label="Top inset"
              mixed={insetMixed('top')}
              icon={<InsetTopIcon className="w-4 h-4" />}
              {...lengthProps(shown(top, bottom, liveOffset?.dy ?? 0), INSET_UNITS, (v) => handleInsetChange('top', v))}
              type="number"
              placeholder="-"
            />
            <Field
              aria-label="Left inset"
              mixed={insetMixed('left')}
              icon={<InsetLeftIcon className="w-4 h-4" />}
              {...lengthProps(shown(left, right, liveOffset?.dx ?? 0), INSET_UNITS, (v) => handleInsetChange('left', v))}
              type="number"
              placeholder="-"
            />
            <Field
              aria-label="Bottom inset"
              mixed={insetMixed('bottom')}
              icon={<InsetBottomIcon className="w-4 h-4" />}
              {...lengthProps(bottom, INSET_UNITS, (v) => handleInsetChange('bottom', v))}
              type="number"
              placeholder="-"
            />
            <Field
              aria-label="Right inset"
              mixed={insetMixed('right')}
              icon={<InsetRightIcon className="w-4 h-4" />}
              {...lengthProps(right, INSET_UNITS, (v) => handleInsetChange('right', v))}
              type="number"
              placeholder="-"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default PositionBlock;
