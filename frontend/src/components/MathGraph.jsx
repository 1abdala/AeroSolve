import React, {
  useState,
  useRef,
  useEffect,
  useMemo,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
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
import {
  DEFAULT_TRACE_X,
  evaluateTrace,
  moveTracePoint,
  pixelsToWorldX,
  formatTracePoint,
} from '../services/graphTrace';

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
  trace: '#38bdf8',
  traceGuide: 'rgba(56, 189, 248, 0.35)',
};

function drawGraph(ctx, size, vp, fn, trace) {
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

  if (trace) drawTracePoint(ctx, size, vp, trace);
}

/**
 * G3-A: trace point marker with guides to the axes and an (x, f(x)) label.
 * Skipped when f(x) is undefined or the point is outside the viewport.
 */
function drawTracePoint(ctx, size, vp, trace) {
  if (trace.y === null) return;
  if (trace.x < vp.xMin || trace.x > vp.xMax || trace.y < vp.yMin || trace.y > vp.yMax) return;
  const { px, py } = worldToScreen(vp, size, trace.x, trace.y);
  const axis = worldToScreen(vp, size, 0, 0);
  const axisY = Math.min(Math.max(axis.py, 0), size.height);
  const axisX = Math.min(Math.max(axis.px, 0), size.width);

  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = COLORS.traceGuide;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(px, axisY);
  ctx.moveTo(px, py);
  ctx.lineTo(axisX, py);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = COLORS.trace;
  ctx.strokeStyle = '#202226';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(px, py, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const label = formatTracePoint(trace);
  ctx.font = '12px "JetBrains Mono", monospace';
  const textW = ctx.measureText(label).width;
  const left = px + 10 + textW > size.width - 4;
  const above = py - 22 < 4;
  ctx.textAlign = left ? 'right' : 'left';
  ctx.textBaseline = above ? 'top' : 'bottom';
  ctx.fillStyle = COLORS.trace;
  ctx.fillText(label, left ? px - 10 : px + 10, above ? py + 10 : py - 10);
}

/**
 * MathGraph Component (G2-C, G3-A)
 * Canvas plot of y = f(x) for the Gesture Math Studio. Supports drag-to-pan,
 * wheel / button / keyboard zoom, presets, and safe handling of empty or
 * unsupported expressions (never throws; shows a status message instead).
 */
const MathGraph = forwardRef(function MathGraph(
  { initialExpression = 'x*x', showTracePoint = false, children = null },
  ref
) {
  const [expression, setExpression] = useState(initialExpression);
  const [viewport, setViewport] = useState(DEFAULT_VIEWPORT);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hoverPoint, setHoverPoint] = useState(null);
  const [traceX, setTraceX] = useState(DEFAULT_TRACE_X);

  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const cursorRef = useRef(null);
  const dragRef = useRef(null);
  const sizeRef = useRef(size);
  const viewportRef = useRef(viewport);
  const fnRef = useRef(null);

  useEffect(() => {
    sizeRef.current = size;
  }, [size]);

  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  const { status, fn } = useMemo(() => analyzeGraphExpression(expression), [expression]);

  useEffect(() => {
    fnRef.current = fn;
  }, [fn]);

  const trace = useMemo(
    () => (showTracePoint && fn ? evaluateTrace(fn, traceX) : null),
    [showTracePoint, fn, traceX]
  );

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
      drawGraph(ctx, size, viewport, fn, trace);
    } catch (err) {
      console.warn('MathGraph render failed:', err);
    }
  }, [size, viewport, fn, trace]);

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

  // G3-A: imperative control surface. Callers pass screen-pixel deltas only;
  // the graph has no knowledge of hands, gestures or MediaPipe.
  useImperativeHandle(
    ref,
    () => ({
      panBy(dxPx, dyPx) {
        if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return;
        setViewport((prev) => panViewport(prev, sizeRef.current, dxPx, dyPx));
      },
      zoomBy(factor) {
        zoomBy(factor);
      },
      reset() {
        setViewport(createDefaultViewport(sizeRef.current));
        setTraceX(DEFAULT_TRACE_X);
      },
      moveTraceBy(dxPx) {
        if (!Number.isFinite(dxPx) || dxPx === 0) return;
        const dxWorld = pixelsToWorldX(viewportRef.current, sizeRef.current, dxPx);
        setTraceX((prev) => moveTracePoint(fnRef.current, prev, dxWorld));
      },
      /**
       * Show a pointer at a unit position ({x, y} in [0, 1] of the canvas), or
       * hide it with null. Updates the DOM directly to avoid per-frame renders.
       */
      setHandCursor(position, variant = 'idle') {
        const el = cursorRef.current;
        if (!el) return;
        if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
          el.style.display = 'none';
          return;
        }
        const ux = Math.min(1, Math.max(0, position.x));
        const uy = Math.min(1, Math.max(0, position.y));
        el.style.display = 'block';
        el.style.left = `${(ux * 100).toFixed(2)}%`;
        el.style.top = `${(uy * 100).toFixed(2)}%`;
        el.className = `math-graph-hand-cursor cursor-${variant}`;
      },
    }),
    [zoomBy]
  );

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

      {children}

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
        <div ref={cursorRef} className="math-graph-hand-cursor cursor-idle" style={{ display: 'none' }} aria-hidden="true" />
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
      {showTracePoint && (
        <div className="math-graph-trace-readout" id="math-graph-trace-readout" aria-live="off">
          <span className="trace-dot" aria-hidden="true" />
          Trace point {fn ? formatTracePoint(trace) : '— no function'}
          {trace && trace.y === null && <span className="trace-undefined"> f(x) is undefined here</span>}
        </div>
      )}
    </div>
  );
});

export default MathGraph;
