import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useReactFlow, useStore, type EdgeProps, type XYPosition } from '@xyflow/react';
import { DfdActionsContext, DfdReadOnlyContext, useInlineLabelEdit } from '../editorContext';
import type { DfdEdge } from '../types';

/**
 * A smoothstep data-flow edge. Its label is renamed in place on double-click and can be dragged off
 * the line — a persisted per-edge offset (with a faint leader back to the line) — so that parallel
 * flows sharing a path don't stack their labels on top of one another.
 */
export function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  markerEnd,
  style,
  data,
  selected,
}: EdgeProps<DfdEdge>) {
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });
  const actions = useContext(DfdActionsContext);
  const readOnly = useContext(DfdReadOnlyContext);
  const reviewPathId = useId();
  const pathGroup = useRef<SVGGElement>(null);
  const labelBox = useRef<HTMLDivElement>(null);
  const { getZoom } = useReactFlow();
  const text = typeof label === 'string' ? label : '';
  const rename = useInlineLabelEdit(text, value => actions.renameEdge(id, value), 'data flow');

  // Keep the text relative to the router's label point, independent of the leader attachment.
  const committed = data?.labelOffset ?? { x: 0, y: 0 };
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ pointer: number; startX: number; startY: number } | null>(null);
  const offsetX = committed.x + (drag?.x ?? 0);
  const offsetY = committed.y + (drag?.y ?? 0);
  const moved = offsetX !== 0 || offsetY !== 0;

  const onLabelPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (rename.editing || event.button !== 0 || dragRef.current) {
      return;
    }
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    dragRef.current = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const labelDelta = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current;
    if (!state || state.pointer !== event.pointerId) return null;
    const dx = event.clientX - state.startX, dy = event.clientY - state.startY;
    if (Math.hypot(dx, dy) < 3) return null;
    const zoom = getZoom() || 1;
    return { x: dx / zoom, y: dy / zoom };
  };

  const cancelDrag = (button: HTMLButtonElement) => {
    const pointer = dragRef.current?.pointer;
    dragRef.current = null;
    setDrag(null);
    if (pointer !== undefined && button.hasPointerCapture?.(pointer)) button.releasePointerCapture(pointer);
  };

  const onLabelPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointer !== event.pointerId) return;
    const delta = labelDelta(event);
    cancelDrag(event.currentTarget);
    if (delta) {
      const offset = { x: Math.round(committed.x + delta.x), y: Math.round(committed.y + delta.y) };
      if (offset.x !== Math.round(committed.x) || offset.y !== Math.round(committed.y)) {
        actions.beginEdit();
        actions.setEdgeLabelOffset(id, offset);
      }
    }
  };
  const onLabelCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointer === event.pointerId) cancelDrag(event.currentTarget);
  };

  return (
    <>
      <g ref={pathGroup}><BaseEdge id={readOnly ? reviewPathId : id} path={edgePath} markerEnd={markerEnd} style={style} /></g>
      <EdgeLabelRenderer>
        <div
          ref={labelBox}
          className="edge-label-wrap nodrag nopan"
          style={{ transform: `translate(-50%, -50%) translate(${labelX + offsetX}px, ${labelY + offsetY}px)` }}
        >
          {readOnly ? (
            <span className="edge-label">{text || 'data flow'}</span>
          ) : rename.editing ? (
            <input className="edge-label-input" autoFocus {...rename.input} />
          ) : (
            <button
              className={`edge-label${drag ? ' dragging' : ''}`}
              onDoubleClick={rename.start}
              onPointerDown={onLabelPointerDown}
              onPointerMove={event => { if (dragRef.current?.pointer === event.pointerId) setDrag(labelDelta(event)); }}
              onPointerUp={onLabelPointerUp}
              onPointerCancel={onLabelCancel}
              onLostPointerCapture={onLabelCancel}
              onKeyDown={event => {
                if (event.key === 'Escape' && dragRef.current) {
                  event.preventDefault(); event.stopPropagation(); cancelDrag(event.currentTarget);
                }
              }}
              title="Drag to move · double-click to rename"
            >
              {text || 'data flow'}
            </button>
          )}
        </div>
      </EdgeLabelRenderer>
      {(moved || data?.labelAnchor !== undefined || (selected && !readOnly)) &&
        <FlowLabelAttachment id={id} name={text || 'data flow'} route={edgePath} pathGroup={pathGroup} labelBox={labelBox}
          autoX={labelX} autoY={labelY} textX={labelX + offsetX} textY={labelY + offsetY}
          value={data?.labelAnchor} editable={Boolean(selected && !readOnly && !rename.editing)} />}
    </>
  );
}

type Track = { path: SVGPathElement; length: number; samples: XYPosition[] };

function fraction(value: number): number {
  return Math.max(0, Math.min(1, Math.round(value * 10000) / 10000));
}

function nearest(track: Track, point: XYPosition): number {
  const distance = (other: XYPosition) => (other.x - point.x) ** 2 + (other.y - point.y) ** 2;
  const intervals = track.samples.length - 1;
  let best = 0;
  let closest = Infinity;
  track.samples.forEach((sample, index) => {
    const squared = distance(sample);
    if (squared < closest) { closest = squared; best = index / intervals; }
  });
  for (let step = 0.5 / intervals; step * track.length > 0.025; step /= 2) {
    for (const candidate of [Math.max(0, best - step), Math.min(1, best + step)]) {
      const squared = distance(track.path.getPointAtLength(candidate * track.length));
      if (squared < closest) { closest = squared; best = candidate; }
    }
  }
  return fraction(best);
}

function clearPort(point: XYPosition, samples: XYPosition[] | undefined, zoom: number): XYPosition {
  if (!samples || samples.length < 2) return point;
  const last = samples.length - 1;
  const distance = (other: XYPosition) => Math.hypot(point.x - other.x, point.y - other.y);
  const atSource = distance(samples[0]) < distance(samples[last]);
  const port = samples[atSource ? 0 : last];
  if (distance(port) > 18 / zoom) return point;
  const inside = samples[atSource ? 1 : last - 1];
  const dx = inside.x - port.x, dy = inside.y - port.y;
  const along = Math.max(22 / zoom, 12 + 12 / zoom);
  return Math.abs(dx) >= Math.abs(dy)
    ? { x: port.x + Math.sign(dx) * along, y: port.y - 16 / zoom }
    : { x: port.x + 16 / zoom, y: port.y + Math.sign(dy) * along };
}

interface AttachmentProps {
  id: string;
  name: string;
  route: string;
  pathGroup: RefObject<SVGGElement | null>;
  labelBox: RefObject<HTMLDivElement | null>;
  autoX: number;
  autoY: number;
  textX: number;
  textY: number;
  value?: number;
  editable: boolean;
}

export function FlowLabelAttachment({ id, name, route, pathGroup, labelBox, autoX, autoY, textX, textY, value, editable }: AttachmentProps) {
  const { setEdgeLabelAnchor } = useContext(DfdActionsContext);
  const { screenToFlowPosition } = useReactFlow();
  const zoom = useStore(state => editable ? state.transform[2] : 1);
  const [geometry, setGeometry] = useState<{ route: string; track: Track; automatic: number }>();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ pointer: number; x: number; y: number; moved: boolean } | null>(null);
  const measured = editable || value !== undefined;
  useLayoutEffect(() => {
    const path = pathGroup.current?.querySelector<SVGPathElement>('.react-flow__edge-path');
    const length = measured ? path?.getTotalLength?.() : 0;
    if (!path || !length || !Number.isFinite(length)) { setGeometry(undefined); return; }
    const count = editable ? Math.min(128, Math.max(16, Math.ceil(length / 12))) : 0;
    const samples = count ? Array.from({ length: count + 1 }, (_, index) => path.getPointAtLength(length * index / count)) : [];
    const track = { path, length, samples };
    setGeometry({ route, track, automatic: editable ? nearest(track, { x: autoX, y: autoY }) : 0 });
  }, [pathGroup, route, autoX, autoY, measured, editable]);
  useLayoutEffect(() => {
    const label = labelBox.current;
    if (!editable || !label) { drag.current = null; setPreview(undefined); return; }
    const measure = () => setBox({ width: label.offsetWidth, height: label.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(label);
    return () => observer.disconnect();
  }, [labelBox, editable]);

  const current = geometry?.route === route ? geometry : undefined;
  const position = preview ?? value;
  const anchor = current && position !== undefined ? current.track.path.getPointAtLength(position * current.track.length) : { x: autoX, y: autoY };
  const percentage = Math.round((position ?? current?.automatic ?? 0.5) * 100);
  const grip = clearPort(anchor, current?.track.samples, zoom);
  const covered = Math.abs(grip.x - textX) < box.width / 2 + 8 / zoom && Math.abs(grip.y - textY) < box.height / 2 + 8 / zoom;
  const gripY = covered ? textY - box.height / 2 - 12 / zoom : grip.y;
  const project = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!current || !state || state.pointer !== event.pointerId) return undefined;
    if (!state.moved && Math.hypot(event.clientX - state.x, event.clientY - state.y) < 3) return undefined;
    state.moved = true;
    return nearest(current.track, screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
  };
  const cancel = () => { drag.current = null; setPreview(undefined); };

  return <>
    {(Math.abs(anchor.x - textX) > 0.01 || Math.abs(anchor.y - textY) > 0.01) &&
      <path className="edge-leader" d={`M${anchor.x},${anchor.y} L${textX},${textY}`} />}
    {editable && <>
      {(grip.x !== anchor.x || gripY !== anchor.y) && <path className="edge-anchor-stem" d={`M${anchor.x},${anchor.y} L${grip.x},${gripY}`} />}
      <EdgeLabelRenderer><button type="button" role="slider" className="edge-anchor-grip nodrag nopan nokey"
        style={{ left: grip.x, top: gripY, transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
        aria-label={`Label attachment for ${name}`} aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={percentage} aria-valuetext={`${position === undefined ? 'Automatic, ' : ''}${percentage}% from source`}
        title="Move label attachment along connector" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          event.stopPropagation(); event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        }} onPointerMove={event => { const next = project(event); if (next !== undefined) setPreview(next); }}
        onPointerUp={event => {
          if (drag.current?.pointer !== event.pointerId) return;
          const next = project(event);
          cancel();
          if (next !== undefined && next !== (value ?? current?.automatic)) setEdgeLabelAnchor(id, next);
        }} onPointerCancel={event => { if (drag.current?.pointer === event.pointerId) cancel(); }}
        onLostPointerCapture={event => { if (drag.current?.pointer === event.pointerId) cancel(); }}
        onKeyDown={event => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          const base = value ?? current?.automatic ?? 0.5;
          const step = event.shiftKey ? 0.1 : 0.01;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1
            : ['ArrowRight', 'ArrowUp'].includes(event.key) ? fraction(base + step)
            : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? fraction(base - step) : undefined;
          if (next === undefined && !['Escape', 'Delete', 'Backspace', ' ', 'Enter'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'Escape') cancel();
          else if (next !== undefined && !drag.current && next !== base) setEdgeLabelAnchor(id, next);
        }} /></EdgeLabelRenderer>
    </>}
  </>;
}
