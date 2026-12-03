import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DfdActionsContext } from '../editorContext';
import { Position } from '@xyflow/react';
import { FlowEdge, FlowLabelAttachment } from './FlowEdge';

vi.mock('@xyflow/react', async importOriginal => ({ ...await importOriginal<typeof import('@xyflow/react')>(),
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => createPortal(children, document.body),
  useStore: () => 2,
  useReactFlow: () => ({ getZoom: () => 2, screenToFlowPosition: ({ x, y }: { x: number; y: number }, options: { snapToGrid: boolean }) => {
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
  vi.clearAllMocks();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function grip() {
  const handle = screen.getByRole('slider', { name: 'Label attachment for Transfer' });
  Object.assign(handle, { setPointerCapture: vi.fn() });
  return handle;
}

const start = { pointerId: 7, button: 0, clientX: 100, clientY: 0 };
const end = { ...start, clientX: 207, clientY: 100 };

function LabelFixture({ text = 'Transfer' }: { text?: string }) {
  return <DfdActionsContext.Provider value={actions}><svg><FlowEdge id="flow1" source="a" target="b" label={text}
    sourceX={0} sourceY={0} targetX={100} targetY={100} sourcePosition={Position.Right} targetPosition={Position.Left}
    data={{ labelOffset: { x: -40, y: 30 }, labelAnchor: 0.7 }} /></svg></DfdActionsContext.Provider>;
}

function renderLabel() {
  render(<LabelFixture />);
  const label = screen.getByRole('button', { name: 'Transfer' });
  Object.assign(label, { setPointerCapture: vi.fn() });
  return label;
}

describe('Flow text box', () => {
  it('discards canceled drags and zero-net movement without recording history', () => {
    const label = renderLabel();
    const original = label.parentElement!.style.transform;
    for (const abort of [() => fireEvent.pointerCancel(label, end), () => fireEvent.lostPointerCapture(label, end), () => fireEvent.keyDown(label, { key: 'Escape' }), () => fireEvent.pointerUp(label, start)]) {
      fireEvent.pointerDown(label, start); fireEvent.pointerMove(label, end);
      expect(label.parentElement!.style.transform).not.toBe(original);
      abort(); fireEvent.pointerUp(label, end);
      expect(label.parentElement!.style.transform).toBe(original);
    }
    expect(actions.beginEdit).not.toHaveBeenCalled();
    expect(actions.setEdgeLabelOffset).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it('commits only the initiating pointer release once at the final position', () => {
    const label = renderLabel();
    fireEvent.pointerDown(label, start); fireEvent.pointerMove(label, end);
    fireEvent.pointerUp(label, { ...end, pointerId: 8 });
    expect(actions.beginEdit).not.toHaveBeenCalled();
    fireEvent.pointerUp(label, { ...end, clientX: 200 }); fireEvent.lostPointerCapture(label, end);
    expect(actions.setEdgeLabelOffset.mock.calls).toEqual([['flow1', { x: 10, y: 80 }]]);
    expect(actions.beginEdit).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
  });

  it('records only a changed inline rename, not Escape, untouched blur or a second blur after Enter', () => {
    renderLabel();
    const edit = () => { fireEvent.doubleClick(screen.getByRole('button', { name: 'Transfer' })); return screen.getByRole('textbox'); };
    const canceled = edit(); fireEvent.change(canceled, { target: { value: 'Draft' } }); fireEvent.keyDown(canceled, { key: 'Escape' }); fireEvent.blur(canceled);
    fireEvent.blur(edit());
    expect(actions.beginEdit).not.toHaveBeenCalled();
    expect(actions.renameEdge).not.toHaveBeenCalled();
    const renamed = edit(); fireEvent.change(renamed, { target: { value: '  Signed request  ' } }); fireEvent.keyDown(renamed, { key: 'Enter' }); fireEvent.blur(renamed);
    expect(actions.beginEdit).toHaveBeenCalledTimes(1);
    expect(actions.renameEdge.mock.calls).toEqual([['flow1', 'Signed request']]);
  });

  it('does not overwrite a newer host label when an untouched draft loses focus', () => {
    const view = render(<LabelFixture />);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Transfer' }));
    view.rerender(<LabelFixture text="Renamed in source" />);
    fireEvent.blur(screen.getByRole('textbox'));
    expect(screen.getByRole('button', { name: 'Renamed in source' })).toBeDefined();
    expect(actions.renameEdge).not.toHaveBeenCalled();
    expect(actions.beginEdit).not.toHaveBeenCalled();
  });
});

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
