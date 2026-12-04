import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { analyzeGraphExpression } from '../services/graphFunctionEvaluator';
import {
  DEFAULT_VIEWPORT,
  createDefaultViewport,
  fitViewportToAspect,
  worldToScreen,
  screenToWorld,
  panViewport,
  zoomViewport,
  computeGridStep,
  generateTicks,
  formatTick,
  sampleFunction,
} from '../services/graphCoordinates';

const PRESETS = ['x*x', '2*x - 3', '1/x', 'x*x*x - 3*x'];
const ZOOM_STEP = 1.25;
const KEY_PAN_PX = 40;
const MAX_CANVAS_COORD = 1e6;

const COLORS = {
  background: '#202226',
  gridMinor: 'rgba(255, 255, 255, 0.05)',
  gridMajor: 'rgba(255, 255, 255, 0.11)',
  axis: 'rgba(242, 242, 242, 0.55)',
  label: '#9EA3AC',
  curve: '#FF8A32',
};

function drawGraph(ctx, size, vp, fn) {
  const { width, height } = size;
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, height);

  const xStep = computeGridStep(vp.xMax - vp.xMin, Math.max(4, Math.round(width / 70)));
  const yStep = computeGridStep(vp.yMax - vp.yMin, Math.max(4, Math.round(height / 70)));
  const xTicks = generateTicks(vp.xMin, vp.xMax, xStep);
  const yTicks = generateTicks(vp.yMin, vp.yMax, yStep);

  // Minor grid (fifths of a major step)
  ctx.lineWidth = 1;
  ctx.strokeStyle = COLORS.gridMinor;
  ctx.beginPath();
  for (const x of generateTicks(vp.xMin, vp.xMax, xStep / 5)) {
    const { px } = worldToScreen(vp, size, x, 0);
    ctx.moveTo(Math.round(px) + 0.5, 0);
    ctx.lineTo(Math.round(px) + 0.5, height);
  }
  for (const y of generateTicks(vp.yMin, vp.yMax, yStep / 5)) {
    const { py } = worldToScreen(vp, size, 0, y);
    ctx.moveTo(0, Math.round(py) + 0.5);
    ctx.lineTo(width, Math.round(py) + 0.5);
  }
  ctx.stroke();

  // Major grid
  ctx.strokeStyle = COLORS.gridMajor;
  ctx.beginPath();
  for (const x of xTicks) {
    const { px } = worldToScreen(vp, size, x, 0);
    ctx.moveTo(Math.round(px) + 0.5, 0);
    ctx.lineTo(Math.round(px) + 0.5, height);
  }
  for (const y of yTicks) {
    const { py } = worldToScreen(vp, size, 0, y);
    ctx.moveTo(0, Math.round(py) + 0.5);
    ctx.lineTo(width, Math.round(py) + 0.5);
  }
  ctx.stroke();

  // Axes (only when the origin lines are visible)
  const origin = worldToScreen(vp, size, 0, 0);
  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (origin.py >= 0 && origin.py <= height) {
    ctx.moveTo(0, origin.py);
    ctx.lineTo(width, origin.py);
  }
  if (origin.px >= 0 && origin.px <= width) {
    ctx.moveTo(origin.px, 0);
    ctx.lineTo(origin.px, height);
  }
  ctx.stroke();

  // Tick labels: pinned to the axes, or to the canvas edges when off-screen
  ctx.fillStyle = COLORS.label;
  ctx.font = '11px "JetBrains Mono", monospace';
  const xLabelY = Math.min(Math.max(origin.py + 4, 4), height - 16);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const x of xTicks) {
    if (x === 0) continue;
    const { px } = worldToScreen(vp, size, x, 0);
    ctx.fillText(formatTick(x, xStep), px, xLabelY);
  }
  const yLabelX = Math.min(Math.max(origin.px - 6, 34), width - 4);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const y of yTicks) {
    if (y === 0) continue;
    const { py } = worldToScreen(vp, size, 0, y);
    ctx.fillText(formatTick(y, yStep), yLabelX, py);
  }
  if (origin.px >= 0 && origin.px <= width && origin.py >= 0 && origin.py <= height) {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('0', origin.px - 4, origin.py + 4);
  }

  if (!fn) return;

  // Function curve: one polyline per continuous segment
  const segments = sampleFunction(fn, vp, size, { samplesPerPixel: 1 });
  ctx.strokeStyle = COLORS.curve;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const segment of segments) {
    ctx.beginPath();
    segment.forEach((pt, i) => {
      const { px, py } = worldToScreen(vp, size, pt.x, pt.y);
      const cy = Math.max(-MAX_CANVAS_COORD, Math.min(MAX_CANVAS_COORD, py));
      if (i === 0) ctx.moveTo(px, cy);
      else ctx.lineTo(px, cy);
    });
    if (segment.length === 1) {
      const { px, py } = worldToScreen(vp, size, segment[0].x, segment[0].y);
      ctx.lineTo(px + 0.01, py);
    }
    ctx.stroke();
  }
}

/**
 * MathGraph Component (G2-C)
 * Canvas plot of y = f(x) for the Gesture Math Studio. Supports drag-to-pan,
 * wheel / button / keyboard zoom, presets, and safe handling of empty or
 * unsupported expressions (never throws; shows a status message instead).
 */
export default function MathGraph({ initialExpression = 'x*x' }) {
  const [expression, setExpression] = useState(initialExpression);
  const [viewport, setViewport] = useState(DEFAULT_VIEWPORT);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hoverPoint, setHoverPoint] = useState(null);

  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const sizeRef = useRef(size);

  useEffect(() => {
    sizeRef.current = size;
  }, [size]);

  const { status, fn } = useMemo(() => analyzeGraphExpression(expression), [expression]);

  // Track container size; keep equal x/y scale when the canvas is resized
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let first = true;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      const next = { width: Math.round(rect.width), height: Math.round(rect.height) };
      if (next.width <= 0 || next.height <= 0) return;
      setSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
      setViewport((prev) => (first ? createDefaultViewport(next) : fitViewportToAspect(prev, next)));
      first = false;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width <= 0 || size.height <= 0) return;
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const pixelW = Math.round(size.width * dpr);
    const pixelH = Math.round(size.height * dpr);
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    try {
      drawGraph(ctx, size, viewport, fn);
    } catch (err) {
      console.warn('MathGraph render failed:', err);
    }
  }, [size, viewport, fn]);

  // Wheel zoom needs a non-passive listener to prevent page scroll
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0015);
      const ax = e.clientX - rect.left;
      const ay = e.clientY - rect.top;
      setViewport((prev) => zoomViewport(prev, sizeRef.current, factor, ax, ay));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const handlePointerDown = useCallback((e) => {
    if (e.button !== undefined && e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, []);

  const handlePointerMove = useCallback((e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const drag = dragRef.current;
    if (drag && drag.id === e.pointerId) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      setViewport((prev) => panViewport(prev, sizeRef.current, dx, dy));
    }
    setHoverPoint({ px, py });
  }, []);

  const endDrag = useCallback((e) => {
    if (dragRef.current && dragRef.current.id === e.pointerId) dragRef.current = null;
  }, []);

  const zoomBy = useCallback((factor) => {
    setViewport((prev) => zoomViewport(prev, sizeRef.current, factor));
  }, []);

  const resetView = useCallback(() => {
    setViewport(createDefaultViewport(sizeRef.current));
  }, []);

  const handleKeyDown = useCallback(
    (e) => {
      const s = sizeRef.current;
      const keyMap = {
        ArrowLeft: () => setViewport((p) => panViewport(p, s, KEY_PAN_PX, 0)),
        ArrowRight: () => setViewport((p) => panViewport(p, s, -KEY_PAN_PX, 0)),
        ArrowUp: () => setViewport((p) => panViewport(p, s, 0, KEY_PAN_PX)),
        ArrowDown: () => setViewport((p) => panViewport(p, s, 0, -KEY_PAN_PX)),
        '+': () => zoomBy(ZOOM_STEP),
        '=': () => zoomBy(ZOOM_STEP),
        '-': () => zoomBy(1 / ZOOM_STEP),
        '0': resetView,
      };
      const action = keyMap[e.key];
      if (action) {
        e.preventDefault();
        action();
      }
    },
    [zoomBy, resetView]
  );

  // Hover readout derived from the current viewport (stays correct while panning)
  const hoverWorld =
    hoverPoint && size.width > 0 ? screenToWorld(viewport, size, hoverPoint.px, hoverPoint.py) : null;
  const hoverY = hoverWorld && fn ? fn(hoverWorld.x) : null;

  let statusText;
  if (status === 'empty') statusText = 'Enter a function of x to plot.';
  else if (status === 'invalid')
    statusText = 'Unsupported expression. Use x, numbers, + − * / and parentheses (e.g. x*x).';
  else statusText = `y = ${expression.trim()}`;

  return (
    <div className="math-graph-card" id="math-graph-card" aria-label="Function Graph">
      <div className="math-graph-header">
        <div className="gesture-monitor-title-group">
          <span className="workspace-icon" aria-hidden="true">📈</span>
          <h3 className="workspace-title">Function Graph</h3>
        </div>
        <div className="math-graph-zoom-controls">
          <button type="button" className="btn-workspace-action" onClick={() => zoomBy(ZOOM_STEP)} id="btn-graph-zoom-in" title="Zoom in">+</button>
          <button type="button" className="btn-workspace-action" onClick={() => zoomBy(1 / ZOOM_STEP)} id="btn-graph-zoom-out" title="Zoom out">−</button>
          <button type="button" className="btn-workspace-action" onClick={resetView} id="btn-graph-reset" title="Reset view">Reset</button>
        </div>
      </div>

      <div className="math-graph-input-row">
        <label className="math-graph-input-label" htmlFor="math-graph-expression">y =</label>
        <input
          id="math-graph-expression"
          className={`math-graph-input ${status === 'invalid' ? 'input-invalid' : ''}`}
          type="text"
          value={expression}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setExpression(e.target.value)}
          aria-invalid={status === 'invalid'}
          aria-describedby="math-graph-status"
        />
      </div>

      <div className="math-graph-presets" role="group" aria-label="Example functions">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            className={`math-graph-preset ${expression === p ? 'preset-active' : ''}`}
            onClick={() => setExpression(p)}
          >
            {p}
          </button>
        ))}
      </div>

      <div className="math-graph-canvas-wrap" ref={containerRef}>
        <canvas
          ref={canvasRef}
          className="math-graph-canvas"
          id="math-graph-canvas"
          tabIndex={0}
          role="img"
          aria-label={status === 'valid' ? `Graph of y = ${expression.trim()}` : 'Empty graph'}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={() => setHoverPoint(null)}
          onKeyDown={handleKeyDown}
        />
        {status !== 'valid' && (
          <div className="math-graph-overlay-msg">
            {status === 'empty' ? 'No function' : 'Cannot plot this expression'}
          </div>
        )}
      </div>

      <div className="math-graph-footer">
        <span
          className={`math-graph-status status-${status}`}
          id="math-graph-status"
          aria-live="polite"
        >
          {statusText}
        </span>
        <span className="math-graph-readout">
          {hoverWorld
            ? `x ${hoverWorld.x.toFixed(2)}, ${hoverY === null ? 'y undefined' : `y ${hoverY.toFixed(3)}`}`
            : 'Drag to pan · scroll to zoom'}
        </span>
      </div>
    </div>
  );
}
