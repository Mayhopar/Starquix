/**
 * Animations section of the right panel, after Figma Motion's (design: docs/plans/2026-12-14-motion-keyframes-design.md).
 * It edits the selected element's key points at the timeline's playhead: position, opacity, scale, rotation, blur,
 * and the easing to the next point. A changed value writes a key point at the playhead (auto-key), the same as dragging
 * the element on the canvas while the footer's Motion tab is open. An agent's keyframes show up here the same way.
 */
import React from 'react';
import { Row, Button, Field, type SelectOption } from '@/components/ui';
import { PlusIcon, MinusIcon, PlayIcon, OpacityIcon, ScaleIcon, BlurIcon, AngleIcon, ChevronRightIcon } from '@/assets/icons';
import { useTool } from '@/context/ToolContext';
import { useSelectedMotion, setMotionUi } from '@/components/Footer/motion/useMotion';
import { EASES, type MotionEase } from '@/components/Footer/motion/motionClasses';
import {
  defaultMotion, ends, formatAt, pointIndexAt, poseAt, rawPoseProps, PROP_OF, type Motion, type MotionAxis, type Pose,
} from '@/components/Footer/motion/motionKeyframes';
import { PLAYS, PlaybackField } from './PlaybackField';
/** Every easing to pick; 'From code' (an unnamed curve the site wrote) only on the point that has it. */
const easeOptions = (current: MotionEase): SelectOption[] => (Object.keys(EASES) as MotionEase[])
  .filter(e => e !== 'code' || current === 'code').map(e => ({ value: e, label: EASES[e].label }));
const LABEL = 'text-xs text-text-secondary w-14 shrink-0';
const NOTE = 'text-xs text-text-secondary';

/** The same key points on the other axis: time spreads them over 0 to 50% of the trip, scroll gives 10 ms per %. */
function onAxis(m: Motion, axis: MotionAxis): Motion {
  if (m.axis === axis) return m;
  const [first, last] = ends(m);
  const span = last - first || 1;
  const at = (v: number) => (axis === 'scroll' ? Math.round(((v - first) / span) * 500) / 10 : Math.round(v * 10));
  return { ...m, axis, loop: false, points: m.points.map(p => ({ ...p, at: at(p.at) })) };
}

export function AnimationsSection() {
  const m = useSelectedMotion();
  const { setPreview } = useTool();
  if (!m.item) return null;
  const { item, motion, ui, playback } = m;
  const custom = item.read.custom;
  const axis = motion?.axis ?? ui.axis;
  const index = motion ? pointIndexAt(motion, ui.at) : -1;
  const pose = poseAt(motion?.points ?? [], ui.at);
  const found = motion?.found;
  const frameMode = motion?.axis === 'scroll' ? 'scroll' : motion?.loop ? 'loop' : 'once';
  const mode = playback?.mode ?? frameMode;
  const raw = index >= 0 ? rawPoseProps(motion!.points[index].css) : [];
  const add = () => {
    if (motion || custom.length) return;
    setMotionUi({ at: 0 });
    void m.apply(defaultMotion(item.element.tagName, ui.axis));
  };
  const jump = (dir: -1 | 1) => {
    const target = dir < 0 ? motion?.points.filter(p => p.at < ui.at).pop() : motion?.points.find(p => p.at > ui.at);
    if (target) setMotionUi({ at: target.at });
  };

  const field = (f: keyof Pose, label: string, unit: string, slot: { icon?: React.ReactNode; label?: string }) => (
    raw.includes(PROP_OF[f])
      // A calc() or var() value: kept as written until the element is dragged (decision 8).
      ? <Field type="text" aria-label={label} value={motion!.points[index].css[PROP_OF[f]]} {...slot} containerClassName="flex-1 min-w-0"
        disabled title="Written as code. Drag the element to replace it." onChange={() => {}} />
      : <Field type="number" aria-label={label} value={pose[f]} unit={unit} {...slot} containerClassName="flex-1 min-w-0"
        disabled={!!found?.pseudo}
        onChange={(v) => { const n = Number(v); if (v.trim() !== '' && Number.isFinite(n)) m.setPose({ [f]: n }); }} />
  );

  return (
    <div data-testid="animations-section">
      <Row
        title="Animations"
        hover={false}
        className="pl-1 pr-0"
        onClick={add}
        right={<div className="flex items-center">
          {motion && <Button variant="ghost" size="md" iconOnly title="Play" aria-label="Play animation"
            onClick={(e) => { e.stopPropagation(); m.play(); }}>
            <PlayIcon className="w-4 h-4" />
          </Button>}
          {motion
            ? !found && <Button variant="ghost" size="md" iconOnly title="Remove animation" aria-label="Remove animation"
              onClick={(e) => { e.stopPropagation(); void m.apply(null); }}>
              <MinusIcon className="w-4 h-4" />
            </Button>
            : !custom.length && <Button variant="ghost" size="md" iconOnly title="Add animation" aria-label="Add animation"
              onClick={(e) => { e.stopPropagation(); add(); }}>
              <PlusIcon className="w-4 h-4" />
            </Button>}
        </div>}
      />

      {custom.length > 0 && (
        <div className="flex flex-col gap-1 pb-2 pr-1">
          <span className={NOTE} title={custom.join(' ')}>Custom animation from code: {custom.join(' ')}</span>
          <Button variant="outline" size="sm" label="Open preview" icon={<PlayIcon className="w-4 h-4" />} onClick={() => setPreview(true)} />
        </div>
      )}
      {item.read.loading && <span className={NOTE}>Reading the animation…</span>}

      {motion && (
        <div className="flex flex-col gap-1 pb-2 pr-1">
          {found && (item.read.users ?? 0) > 1 && <span className={NOTE}>Used by {item.read.users} elements. An edit changes all of them.</span>}
          {item.read.others?.length ? <span className={NOTE}>Also runs: {item.read.others.join(', ')}</span> : null}
          {found ? (playback ? (
            <PlaybackField key={`${m.key}:${playback.revision}`} mode={mode} playback={playback} />
          ) : (
            <div className="flex flex-col gap-1 pr-8" title="Timing comes from the site's code">
              <div className="flex items-center gap-1">
                <span className={LABEL}>Plays</span>
                <Field as="select" aria-label="Plays" value={mode} options={PLAYS} disabled
                  containerClassName="flex-1 min-w-0" onChange={() => {}} />
              </div>
              <span className={NOTE}>Reading playback…</span>
            </div>
          )) : (
            <div className="flex items-center gap-1 pr-8">
              <span className={LABEL}>Plays</span>
              <Field as="select" aria-label="Plays" value={mode} options={PLAYS}
                containerClassName="flex-1 min-w-0" onChange={(v) => {
                  const next = onAxis(motion, v === 'scroll' ? 'scroll' : 'time');
                  setMotionUi({ axis: next.axis, at: next.points[0].at });
                  void m.apply({ ...next, loop: v === 'loop' });
                }} />
            </div>
          )}

          <div className="flex items-center gap-1" data-testid="animation-key-point">
            <span className={LABEL}>Key point</span>
            <Button variant="ghost" size="sm" iconOnly aria-label="Previous key point" onClick={() => jump(-1)}>
              <ChevronRightIcon className="w-4 h-4 rotate-180" />
            </Button>
            <span className="text-xs tabular-nums text-text flex-1 text-center">
              {index >= 0 ? `◆ ${index + 1} of ${motion.points.length} · ` : ''}{formatAt(axis, ui.at)}
            </span>
            <Button variant="ghost" size="sm" iconOnly aria-label="Next key point" onClick={() => jump(1)}>
              <ChevronRightIcon className="w-4 h-4" />
            </Button>
            {index >= 0
              ? <Button variant="ghost" size="sm" iconOnly aria-label="Remove key point" disabled={motion.points.length < 2}
                onClick={() => void m.apply({ ...motion, points: motion.points.filter((_, i) => i !== index) })}>
                <MinusIcon className="w-4 h-4" />
              </Button>
              : <Button variant="ghost" size="sm" iconOnly aria-label="Add key point" onClick={() => m.setPose({})}
                disabled={!!found && (ui.at < found.start || ui.at > found.end)}>
                <PlusIcon className="w-4 h-4" />
              </Button>}
          </div>

          <div className="flex flex-col gap-1 pr-8" data-testid="animation-pose">
            <div className="flex gap-1">{field('x', 'X', 'px', { label: 'X' })}{field('y', 'Y', 'px', { label: 'Y' })}</div>
            <div className="flex gap-1">
              {field('opacity', 'Opacity', '%', { icon: <OpacityIcon className="w-4 h-4" /> })}
              {field('scale', 'Scale', '%', { icon: <ScaleIcon className="w-4 h-4" /> })}
            </div>
            <div className="flex gap-1">
              {field('rotate', 'Rotation', '°', { icon: <AngleIcon className="w-4 h-4" /> })}
              {field('blur', 'Blur', 'px', { icon: <BlurIcon className="w-4 h-4" /> })}
            </div>
          </div>

          {index >= 0 && index < motion.points.length - 1 && (
            <div className="flex items-center gap-1 pr-8">
              <span className={LABEL}>Easing</span>
              <Field as="select" aria-label="Easing" value={motion.points[index].ease} options={easeOptions(motion.points[index].ease)} containerClassName="flex-1 min-w-0"
                onChange={v => void m.apply({ ...motion, points: motion.points.map((p, i) => (i === index ? { ...p, ease: v as MotionEase } : p)) })} />
            </div>
          )}

          <span className={NOTE}>
            {index < 0 ? `No key point at ${formatAt(axis, ui.at)}. A change here adds one. ` : ''}
            {ui.open ? 'Drag the element on the canvas to move it here.' : 'Open the Motion tab below to drag the element and scrub.'}
          </span>
          {motion.axis === 'scroll' && <span className={NOTE}>{motion.found?.approx
            ? 'The site sets this scroll range in px, so the ruler shows it across the whole trip.'
            : '0% is when the element enters at the bottom of the screen, 100% when it leaves at the top.'}</span>}
        </div>
      )}

      {m.problem && <span className="text-xs text-error pb-2">{m.problem}</span>}
    </div>
  );
}
