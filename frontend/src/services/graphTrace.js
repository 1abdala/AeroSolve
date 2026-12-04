/**
 * Gesture Math Studio — G3-A: Trace Point on the Active Function
 *
 * Pure helpers keeping a trace point on y = f(x). The graph engine owns the
 * trace x value; these helpers only decide where a requested move may land.
 */

export const DEFAULT_TRACE_X = 1;
export const MAX_TRACE_ABS_X = 1e6;

function safeEval(fn, x) {
  if (typeof fn !== 'function') return null;
  let y;
  try {
    y = fn(x);
  } catch {
    return null;
  }
  return typeof y === 'number' && Number.isFinite(y) ? y : null;
}

/**
 * @returns {{ x: number, y: number | null }}
 */
export function evaluateTrace(fn, x) {
  return { x, y: safeEval(fn, x) };
}

/**
 * Move the trace x by dxWorld while keeping the point on the curve.
 * If the destination is undefined (e.g. x = 0 for 1/x) the point steps just
 * past it in the direction of travel; if that is also undefined it stays put.
 * Without a valid function the x value moves freely.
 */
export function moveTracePoint(fn, x, dxWorld) {
  const start = Number.isFinite(x) ? x : DEFAULT_TRACE_X;
  if (!Number.isFinite(dxWorld) || dxWorld === 0) return start;
  const clampX = (v) => Math.max(-MAX_TRACE_ABS_X, Math.min(MAX_TRACE_ABS_X, v));
  const target = clampX(start + dxWorld);
  if (typeof fn !== 'function') return target;
  if (safeEval(fn, target) !== null) return target;
  const eps = Math.max(Math.abs(dxWorld) * 0.01, 1e-6) * Math.sign(dxWorld);
  const nudged = clampX(target + eps);
  if (safeEval(fn, nudged) !== null) return nudged;
  return start;
}

/**
 * Convert a horizontal pixel distance into world units for a viewport/size.
 */
export function pixelsToWorldX(vp, size, dxPx) {
  if (!size || !(size.width > 0)) return 0;
  return (dxPx / size.width) * (vp.xMax - vp.xMin);
}

/**
 * Format the trace readout "(x, f(x))".
 */
export function formatTracePoint(point) {
  if (!point || !Number.isFinite(point.x)) return '';
  const fx = point.x.toFixed(2);
  return point.y === null ? `(${fx}, undefined)` : `(${fx}, ${point.y.toFixed(3)})`;
}
