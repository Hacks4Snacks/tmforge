import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DfdActionsContext } from '../editorContext';
import { FlowLabelAttachment } from './FlowEdge';

vi.mock('@xyflow/react', () => ({ EdgeLabelRenderer: ({ children }: { children: ReactNode }) => createPortal(children, document.body),
  useStore: () => 2,
  useReactFlow: () => ({ screenToFlowPosition: ({ x, y }: { x: number; y: number }, options: { snapToGrid: boolean }) => {
    expect(options.snapToGrid).toBe(false);
    return { x: x / 2, y: y / 2 };
  } }),
}));

const commit = vi.fn();
const actions = { beginEdit: vi.fn(), renameNode: vi.fn(), renameEdge: vi.fn(), setEdgeLabelOffset: vi.fn(), setEdgeLabelAnchor: commit };

function Fixture({ width = 100, value, editable = true }: { width?: number; value?: number; editable?: boolean }) {
  const pathGroup = useRef<SVGGElement>(null);
  const labelBox = useRef<HTMLDivElement>(null);
  const route = `M0 0 H${width} V100`;
  return <DfdActionsContext.Provider value={actions}><div ref={labelBox}>Transfer</div><svg>
    <g ref={pathGroup}><path d={route} className="react-flow__edge-path" ref={path => {
      if (path) Object.assign(path, { getTotalLength: () => width + 100,
        getPointAtLength: (length: number) => ({ x: Math.min(width, length), y: Math.max(0, length - width) }) });
    }} /></g>
    <FlowLabelAttachment id="flow1" name="Transfer" route={route} pathGroup={pathGroup} labelBox={labelBox}
      autoX={50} autoY={0} textX={50} textY={-35} value={value} editable={editable} />
  </svg></DfdActionsContext.Provider>;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  commit.mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function grip() {
  const handle = screen.getByRole('slider', { name: 'Label attachment for Transfer' });
  Object.assign(handle, { setPointerCapture: vi.fn() });
  return handle;
}

const start = { pointerId: 7, button: 0, clientX: 100, clientY: 0 };
const end = { ...start, clientX: 207, clientY: 100 };

describe('Flow label attachment', () => {
  it('projects onto a bent route at non-unit zoom, commits once on release and never moves the label', () => {
    render(<Fixture />);
    const handle = grip();
    expect(handle.getAttribute('aria-valuetext')).toBe('Automatic, 25% from source');
    expect(handle.style.transform).toContain('scale(0.5)');
    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, end);
    expect(document.querySelector('.edge-leader')?.getAttribute('d')).toBe('M100,50 L50,-35');
    expect(commit).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, end);
    expect(commit.mock.calls).toEqual([['flow1', 0.75]]);
    expect(actions.setEdgeLabelOffset).not.toHaveBeenCalled();
  });

  it('does not commit a click, pointer cancellation, lost capture, Escape or selection loss', () => {
    const view = render(<Fixture />);
    const handle = grip();
    fireEvent.pointerDown(handle, start); fireEvent.pointerUp(handle, start);
    for (const abort of [() => fireEvent.pointerCancel(handle, end), () => fireEvent.lostPointerCapture(handle, end), () => fireEvent.keyDown(handle, { key: 'Escape' })]) {
      fireEvent.pointerDown(handle, start); fireEvent.pointerMove(handle, end);
      expect(handle.getAttribute('aria-valuenow')).toBe('75');
      abort(); fireEvent.pointerUp(handle, end);
      expect(handle.getAttribute('aria-valuenow')).toBe('25');
    }
    fireEvent.pointerDown(handle, start); fireEvent.pointerMove(handle, end);
    view.rerender(<Fixture editable={false} />); view.rerender(<Fixture />);
    expect(grip().getAttribute('aria-valuenow')).toBe('25');
    expect(commit).not.toHaveBeenCalled();
  });

  it('supports both keyboard endpoints and fine/coarse adjustments without stepping beyond an endpoint', () => {
    const view = render(<Fixture />);
    const handle = grip();
    for (const key of ['Home', 'End', 'ArrowRight', 'ArrowDown']) fireEvent.keyDown(handle, { key });
    fireEvent.keyDown(handle, { key: 'ArrowUp', shiftKey: true });
    expect(commit.mock.calls.map(call => call[1])).toEqual([0, 1, 0.26, 0.24, 0.35]);
    view.rerender(<Fixture value={0} />);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(commit).toHaveBeenCalledTimes(5);
  });

  it.each([[0, 0, 0], [1, 100, 100]])('keeps the handle clear of the actual port at %s', (value, x, y) => {
    render(<Fixture value={value} />);
    const handle = grip();
    expect(Math.hypot(parseFloat(handle.style.left) - x, parseFloat(handle.style.top) - y) * 2).toBeGreaterThan(24);
    expect(document.querySelector('.edge-leader')?.getAttribute('d')).toBe(`M${x},${y} L50,-35`);
  });

  it('renders a saved fraction on the new route in a read-only view without editing controls', () => {
    const view = render(<Fixture value={0.75} editable={false} />);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(document.querySelector('.edge-leader')?.getAttribute('d')).toBe('M100,50 L50,-35');
    view.rerender(<Fixture width={200} value={0.75} editable={false} />);
    expect(document.querySelector('.edge-leader')?.getAttribute('d')).toBe('M200,25 L50,-35');
  });
});
