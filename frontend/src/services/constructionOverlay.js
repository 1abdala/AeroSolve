/**
 * Gesture Graph Builder — GB2: Construction Overlay Geometry
 *
 * Pure helpers that turn construction state into plain drawing data for
 * MathGraph, clip straight lines to the visible viewport, and tell clicks
 * apart from drags. Lines are drawn as straight segments, independently of the
 * function evaluator, so vertical lines (x = c) are supported.
 */

import { CONSTRUCTION_KINDS, formatPoint } from './graphConstruction';
import { computeGridStep } from './graphCoordinates';

export const POINTER_CLICK_THRESHOLD_PX = 4;
export const PREVIEW_COLOR = '#FF8A32';
export const ANIMATION_COLOR = '#FF8A32';

/**
 * Clip an infinite line to the viewport rectangle.
 * @param {{kind:'function', slope:number, intercept:number} | {kind:'vertical', x:number}} line
 * @param {{xMin:number,xMax:number,yMin:number,yMax:number}} vp
 * @returns {{x1:number,y1:number,x2:number,y2:number} | null} world-space segment
 */
export function clipLineToViewport(line, vp) {
  if (!line || !vp) return null;
  if (line.kind === CONSTRUCTION_KINDS.VERTICAL) {
    if (!Number.isFinite(line.x) || line.x < vp.xMin || line.x > vp.xMax) return null;
    return { x1: line.x, y1: vp.yMin, x2: line.x, y2: vp.yMax };
  }
  const m = line.slope;
  const c = line.intercept;
  if (!Number.isFinite(m) || !Number.isFinite(c)) return null;
  if (m === 0) {
    if (c < vp.yMin || c > vp.yMax) return null;
    return { x1: vp.xMin, y1: c, x2: vp.xMax, y2: c };
  }
  // x range where the line is inside [yMin, yMax]
  const xa = (vp.yMin - c) / m;
  const xb = (vp.yMax - c) / m;
  const lo = Math.max(vp.xMin, Math.min(xa, xb));
  const hi = Math.min(vp.xMax, Math.max(xa, xb));
  if (!(lo <= hi)) return null;
  return { x1: lo, y1: m * lo + c, x2: hi, y2: m * hi + c };
}

function lineFromSummary(summary, extra) {
  if (!summary) return null;
  if (summary.kind === CONSTRUCTION_KINDS.VERTICAL) {
    return { kind: CONSTRUCTION_KINDS.VERTICAL, x: summary.xValue, ...extra };
  }
  return {
    kind: CONSTRUCTION_KINDS.FUNCTION,
    slope: summary.slopeValue,
    intercept: summary.interceptValue,
    ...extra,
  };
}

/**
 * Build MathGraph overlay data from construction state and an optional
 * (already snapped) target position.
 *
 * GB4-B: with `animation` = { sourceId, line } (line from getAnimatedLine), the
 * source construction is drawn as a faded dashed "original", the working copy
 * as a bold line, and the fixed intercept (0, c) is marked. `animation.live`
 * (the hand is holding the line) draws the working copy with a glow.
 * @returns {{ lines: Array<object>, points: Array<object>, target: object | null }}
 */
export function buildConstructionOverlay(state, target = null, animation = null) {
  const lines = [];
  const points = [];
  if (state) {
    for (const record of state.constructions || []) {
      const isSource = animation && record.id === animation.sourceId;
      lines.push(
        lineFromSummary(
          record,
          isSource
            ? { id: `c${record.id}`, color: record.color, label: `${record.label} (original): ${record.equation}`, style: 'original' }
            : { id: `c${record.id}`, color: record.color, label: `${record.label}: ${record.equation}`, style: 'solid' }
        )
      );
    }
    if (animation && animation.line) {
      lines.push(
        lineFromSummary(animation.line, {
          id: 'animated',
          color: ANIMATION_COLOR,
          label: animation.live ? `${animation.line.equation}  (hand control)` : animation.line.equation,
          style: animation.live ? 'animated-live' : 'animated', // live: grabbed by the hand
        })
      );
      points.push({
        x: 0,
        y: animation.line.interceptValue,
        label: `c = ${animation.line.interceptText} (fixed)`,
        color: ANIMATION_COLOR,
      });
    }
    if (state.preview) {
      lines.push(lineFromSummary(state.preview, { id: 'preview', color: PREVIEW_COLOR, label: state.preview.equation, style: 'dashed' }));
    }
    (state.points || []).forEach((p, i) => {
      points.push({ x: p.x, y: p.y, label: `P${i + 1} ${formatPoint(p)}`, color: PREVIEW_COLOR });
    });
  }
  const validTarget =
    target && Number.isFinite(target.x) && Number.isFinite(target.y)
      ? { x: target.x, y: target.y, label: formatPoint(target), variant: target.variant || 'mouse' }
      : null;
  return { lines: lines.filter(Boolean), points, target: validTarget };
}

/**
 * Major x-axis grid step MathGraph draws for a viewport and canvas size; the
 * builder derives its snap step from it so snapping follows the visible grid.
 */
export function getMajorGridStep(vp, size) {
  if (!vp || !size || !(size.width > 0)) return 1;
  return computeGridStep(vp.xMax - vp.xMin, Math.max(4, Math.round(size.width / 70)));
}

/**
 * True when a pointer press/release moved less than the click threshold.
 */
export function isPointerClick(dxPx, dyPx, thresholdPx = POINTER_CLICK_THRESHOLD_PX) {
  if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return false;
  return Math.hypot(dxPx, dyPx) < thresholdPx;
}
