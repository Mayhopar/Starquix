/**
 * Motion tab canvas drag: while motionDragStore holds a target, a press on the selection box drags the element's pose
 * (in page px, one move per frame) in place of the flow reorder; a press without a move still clicks into the iframe.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { SelectionOverlay } from '../SelectionOverlay';
import { motionDragStore } from '../motionDragStore';

const rect = { top: 10, left: 10, width: 100, height: 50 };
let frames: Array<() => void>;
let target: { move: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(() => cb(0)));
  vi.stubGlobal('cancelAnimationFrame', () => { frames.pop(); });
  const iframe = document.createElement('iframe');
  iframe.setAttribute('data-viewport', 'true');
  document.body.appendChild(iframe);
  target = { move: vi.fn(), end: vi.fn() };
});
afterEach(() => {
  act(() => motionDragStore.set(null));
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function mount(onFlowDragStart = vi.fn()) {
  const { container } = render(
    <SelectionOverlay selectedRect={rect} scale={2} containerOffset={{ x: 0, y: 0 }} isFlowDraggable
      onFlowDragStart={onFlowDragStart} onFlowDragMove={vi.fn()} onFlowDragEnd={vi.fn()} />,
  );
  return container.querySelector('.z-\\[1000\\]') as HTMLElement;
}

describe('Motion tab drag on the selection box', () => {
  it('moves the pose by the page offset and ends with it; no reorder starts', () => {
    const onFlowDragStart = vi.fn();
    const box = mount(onFlowDragStart);
    act(() => motionDragStore.set(target));
    expect(box.style.cursor).toBe('move');
    fireEvent.mouseDown(box, { clientX: 50, clientY: 30 });
    fireEvent.mouseMove(document, { clientX: 70, clientY: 30 });
    fireEvent.mouseMove(document, { clientX: 90, clientY: 10 });
    frames.splice(0).forEach(f => f());
    expect(target.move).toHaveBeenCalledTimes(1);
    expect(target.move).toHaveBeenCalledWith(20, -10); // 40 and -20 screen px at scale 2
    fireEvent.mouseUp(document, { clientX: 90, clientY: 10 });
    expect(target.end).toHaveBeenCalledWith(20, -10);
    expect(onFlowDragStart).not.toHaveBeenCalled();
  });

  it('a press without a move forwards a click to the iframe', () => {
    const box = mount();
    act(() => motionDragStore.set(target));
    const post = vi.spyOn(document.querySelector('iframe')!.contentWindow!, 'postMessage');
    fireEvent.mouseDown(box, { clientX: 50, clientY: 30 });
    fireEvent.mouseUp(document, { clientX: 51, clientY: 30 });
    expect(target.end).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'SIMULATE_CLICK', payload: expect.objectContaining({ x: 25.5, y: 15 }) }), '*');
  });

  it('with no target the box keeps its flow drag', () => {
    const onFlowDragStart = vi.fn();
    const box = mount(onFlowDragStart);
    fireEvent.mouseDown(box, { clientX: 50, clientY: 30 });
    fireEvent.mouseMove(document, { clientX: 70, clientY: 30 });
    fireEvent.mouseUp(document, { clientX: 70, clientY: 30 });
    expect(onFlowDragStart).toHaveBeenCalled();
    expect(target.move).not.toHaveBeenCalled();
  });
});

it('forwards a click through a movable relative wrapper to its nested child', () => {
  const onMove = vi.fn();
  const { container } = render(<SelectionOverlay selectedRect={rect} scale={2} containerOffset={{ x: 0, y: 0 }} isMovable onMove={onMove} />);
  const box = container.querySelector('.z-\\[1000\\]') as HTMLElement;
  const post = vi.spyOn(document.querySelector('iframe')!.contentWindow!, 'postMessage');
  fireEvent.mouseDown(box, { clientX: 50, clientY: 30 });
  fireEvent.mouseUp(document, { clientX: 50, clientY: 30 });
  expect(onMove).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'SIMULATE_CLICK' }), '*');
});

it('does not forward a stationary press on a nonmovable selection', () => {
  const { container } = render(<SelectionOverlay selectedRect={rect} scale={2} containerOffset={{ x: 0, y: 0 }} onMove={vi.fn()} />);
  const box = container.querySelector('.z-\\[1000\\]') as HTMLElement;
  const post = vi.spyOn(document.querySelector('iframe')!.contentWindow!, 'postMessage');
  fireEvent.mouseDown(box, { clientX: 50, clientY: 30 });
  fireEvent.mouseUp(document, { clientX: 50, clientY: 30 });
  expect(post).not.toHaveBeenCalled();
});
