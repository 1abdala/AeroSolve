/**
 * Gesture Math Studio — G2-B: Graph Coordinate Transformations & Sampling
 *
 * Pure helpers (no DOM access) shared by the MathGraph canvas renderer:
 *   - world <-> screen mapping for a viewport { xMin, xMax, yMin, yMax }
 *   - pan / zoom / aspect fitting with span and center limits
 *   - "nice" grid step selection and tick generation
 *   - function sampling into continuous polyline segments with
 *     asymptote detection (prevents false vertical lines, e.g. 1/x at 0)
 *
 * Screen coordinates are CSS pixels with the origin at the top-left corner;
 * y grows downwards on screen and upwards in world space.
 */

export const DEFAULT_X_HALF_SPAN = 10;
export const MIN_SPAN = 1e-3;
export const MAX_SPAN = 1e6;
export const MAX_CENTER = 1e6;

export const DEFAULT_VIEWPORT = Object.freeze({ xMin: -10, xMax: 10, yMin: -6.25, yMax: 6.25 });

function isValidSize(size) {
  return Boolean(size) && size.width > 0 && size.height > 0;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Default viewport centred on the origin with equal x/y scale for the given size.
 */
export function createDefaultViewport(size) {
  if (!isValidSize(size)) return { ...DEFAULT_VIEWPORT };
  const yHalf = DEFAULT_X_HALF_SPAN * (size.height / size.width);
  return { xMin: -DEFAULT_X_HALF_SPAN, xMax: DEFAULT_X_HALF_SPAN, yMin: -yHalf, yMax: yHalf };
}

/**
 * Keep the x range and the y centre, but resize the y span so one world unit
 * has the same pixel length on both axes.
 */
export function fitViewportToAspect(vp, size) {
  if (!isValidSize(size)) return vp;
  const xSpan = vp.xMax - vp.xMin;
  const ySpan = xSpan * (size.height / size.width);
  const yCenter = (vp.yMin + vp.yMax) / 2;
  return { xMin: vp.xMin, xMax: vp.xMax, yMin: yCenter - ySpan / 2, yMax: yCenter + ySpan / 2 };
}

export function worldToScreen(vp, size, x, y) {
  const px = ((x - vp.xMin) / (vp.xMax - vp.xMin)) * size.width;
  const py = ((vp.yMax - y) / (vp.yMax - vp.yMin)) * size.height;
  return { px, py };
}

export function screenToWorld(vp, size, px, py) {
  const x = vp.xMin + (px / size.width) * (vp.xMax - vp.xMin);
  const y = vp.yMax - (py / size.height) * (vp.yMax - vp.yMin);
  return { x, y };
}

function clampCenter(vp) {
  const cx = (vp.xMin + vp.xMax) / 2;
  const cy = (vp.yMin + vp.yMax) / 2;
  const dx = clamp(cx, -MAX_CENTER, MAX_CENTER) - cx;
  const dy = clamp(cy, -MAX_CENTER, MAX_CENTER) - cy;
  if (dx === 0 && dy === 0) return vp;
  return { xMin: vp.xMin + dx, xMax: vp.xMax + dx, yMin: vp.yMin + dy, yMax: vp.yMax + dy };
}

/**
 * Pan by a pointer drag of (dxPx, dyPx) screen pixels. Content follows the
 * pointer: dragging right reveals smaller x values.
 */
export function panViewport(vp, size, dxPx, dyPx) {
  if (!isValidSize(size)) return vp;
  const dxWorld = (dxPx / size.width) * (vp.xMax - vp.xMin);
  const dyWorld = (dyPx / size.height) * (vp.yMax - vp.yMin);
  return clampCenter({
    xMin: vp.xMin - dxWorld,
    xMax: vp.xMax - dxWorld,
    yMin: vp.yMin + dyWorld,
    yMax: vp.yMax + dyWorld,
  });
}

/**
 * Zoom by `factor` (> 1 zooms in) keeping the world point under the screen
 * anchor (anchorPx, anchorPy) fixed. Spans are clamped to [MIN_SPAN, MAX_SPAN];
 * the same effective factor is applied to both axes to preserve aspect ratio.
 */
export function zoomViewport(vp, size, factor, anchorPx, anchorPy) {
  if (!isValidSize(size) || !(factor > 0) || !Number.isFinite(factor)) return vp;
  const ax = anchorPx ?? size.width / 2;
  const ay = anchorPy ?? size.height / 2;
  const anchor = screenToWorld(vp, size, ax, ay);

  const xSpan = vp.xMax - vp.xMin;
  const ySpan = vp.yMax - vp.yMin;
  let scale = 1 / factor;
  // Clamp using the larger and smaller span so neither axis leaves the limits
  const maxSpan = Math.max(xSpan, ySpan);
  const minSpan = Math.min(xSpan, ySpan);
  if (maxSpan * scale > MAX_SPAN) scale = MAX_SPAN / maxSpan;
  if (minSpan * scale < MIN_SPAN) scale = MIN_SPAN / minSpan;

  const tx = ax / size.width;
  const ty = ay / size.height;
  const newXSpan = xSpan * scale;
  const newYSpan = ySpan * scale;
  const xMin = anchor.x - tx * newXSpan;
  const yMax = anchor.y + ty * newYSpan;
  return clampCenter({ xMin, xMax: xMin + newXSpan, yMin: yMax - newYSpan, yMax });
}

/**
 * Choose a 1 / 2 / 5 × 10^n step that yields roughly `targetDivisions` grid cells.
 */
export function computeGridStep(span, targetDivisions = 10) {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, targetDivisions);
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const normalized = raw / magnitude;
  let nice;
  if (normalized < 1.5) nice = 1;
  else if (normalized < 3.5) nice = 2;
  else if (normalized < 7.5) nice = 5;
  else nice = 10;
  return nice * magnitude;
}

/**
 * All multiples of `step` within [min, max] (inclusive). Values that are zero
 * up to floating-point noise are snapped to exactly 0.
 */
export function generateTicks(min, max, step) {
  if (!(step > 0) || !(max >= min)) return [];
  const ticks = [];
  // Tolerance absorbs float noise such as -0.3 / 0.1 = -2.9999999999999996
  const start = Math.ceil(min / step - 1e-9);
  const end = Math.floor(max / step + 1e-9);
  if (end - start > 1000) return ticks;
  for (let i = start; i <= end; i++) {
    const v = i * step;
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return ticks;
}

/**
 * Format a tick value using as many decimals as the step requires.
 */
export function formatTick(value, step) {
  const decimals = Math.max(0, Math.min(10, -Math.floor(Math.log10(step))));
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e6 || abs < 1e-4)) return value.toExponential(1);
  return value.toFixed(decimals);
}

const MAX_BISECTION_DEPTH = 8;

/**
 * Decide whether the curve between two finite samples is continuous.
 * A jump larger than `threshold` (the visible y span) triggers bisection: a
 * missing/non-finite midpoint, or a midpoint outside the endpoint range, marks
 * an asymptote. Monotone steep pieces (e.g. 100*x) remain connected.
 */
function isContinuousBetween(fn, x0, y0, x1, y1, threshold, depth) {
  if (Math.abs(y1 - y0) <= threshold) return true;
  if (depth <= 0) return true;
  const xm = (x0 + x1) / 2;
  const ym = fn(xm);
  if (ym === null || !Number.isFinite(ym)) return false;
  if (ym < Math.min(y0, y1) || ym > Math.max(y0, y1)) return false;
  return (
    isContinuousBetween(fn, x0, y0, xm, ym, threshold, depth - 1) &&
    isContinuousBetween(fn, xm, ym, x1, y1, threshold, depth - 1)
  );
}

/**
 * Sample `fn` across the viewport's x range and return an array of segments;
 * each segment is an array of { x, y } world points that may be joined by
 * straight lines. Undefined points (null / non-finite) and detected
 * asymptotes split segments.
 *
 * @param {(x: number) => number | null} fn
 * @param {{xMin:number,xMax:number,yMin:number,yMax:number}} vp
 * @param {{width:number,height:number}} size
 * @param {{ samplesPerPixel?: number }} [options]
 */
export function sampleFunction(fn, vp, size, options = {}) {
  if (typeof fn !== 'function' || !isValidSize(size)) return [];
  const samplesPerPixel = options.samplesPerPixel ?? 1;
  const count = Math.max(2, Math.ceil(size.width * samplesPerPixel) + 1);
  const threshold = vp.yMax - vp.yMin;
  const dx = (vp.xMax - vp.xMin) / (count - 1);

  const segments = [];
  let current = [];
  let prev = null;

  const safeEval = (x) => {
    let y;
    try {
      y = fn(x);
    } catch {
      return null;
    }
    return typeof y === 'number' && Number.isFinite(y) ? y : null;
  };

  for (let i = 0; i < count; i++) {
    const x = i === count - 1 ? vp.xMax : vp.xMin + i * dx;
    const y = safeEval(x);
    if (y === null) {
      if (current.length > 0) segments.push(current);
      current = [];
      prev = null;
      continue;
    }
    if (prev && !isContinuousBetween(safeEval, prev.x, prev.y, x, y, threshold, MAX_BISECTION_DEPTH)) {
      if (current.length > 0) segments.push(current);
      current = [];
    }
    const point = { x, y };
    current.push(point);
    prev = point;
  }
  if (current.length > 0) segments.push(current);
  return segments;
}
