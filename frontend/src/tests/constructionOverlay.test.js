/**
 * AeroSolve — Gesture Graph Builder (GB2)
 * Overlay geometry, line clipping, click detection and canvas <-> graph
 * coordinate mapping (including after pan and zoom).
 */
import { describe, it, expect } from 'vitest';
import {
  clipLineToViewport,
  buildConstructionOverlay,
  isPointerClick,
  getMajorGridStep,
  PREVIEW_COLOR,
} from '../services/constructionOverlay.js';
import {
  createConstructionState,
  placePoint,
  confirmConstruction,
} from '../services/graphConstructionController.js';
import {
  createDefaultViewport,
  screenToWorld,
  worldToScreen,
  panViewport,
  zoomViewport,
} from '../services/graphCoordinates.js';
import { resolveSnapStep } from '../services/graphConstruction.js';

const VP = { xMin: -10, xMax: 10, yMin: -5, yMax: 5 };
const fnLine = (slope, intercept) => ({ kind: 'function', slope, intercept });
const vLine = (x) => ({ kind: 'vertical', x });
const inside = (vp, x, y, eps = 1e-9) =>
  x >= vp.xMin - eps && x <= vp.xMax + eps && y >= vp.yMin - eps && y <= vp.yMax + eps;

describe('GB2: clipLineToViewport', () => {
  it('clips a horizontal line to the full visible width', () => {
    expect(clipLineToViewport(fnLine(0, 3), VP)).toEqual({ x1: -10, y1: 3, x2: 10, y2: 3 });
  });

  it('hides a horizontal line outside the visible y range', () => {
    expect(clipLineToViewport(fnLine(0, 6), VP)).toBeNull();
  });

  it('clips a vertical line to the full visible height', () => {
    expect(clipLineToViewport(vLine(2), VP)).toEqual({ x1: 2, y1: -5, x2: 2, y2: 5 });
    expect(clipLineToViewport(vLine(-12), VP)).toBeNull();
  });

  it('clips a steep line at the top and bottom edges', () => {
    const seg = clipLineToViewport(fnLine(2, 1), VP);
    expect(seg.x1).toBeCloseTo(-3, 12);
    expect(seg.y1).toBeCloseTo(-5, 12);
    expect(seg.x2).toBeCloseTo(2, 12);
    expect(seg.y2).toBeCloseTo(5, 12);
  });

  it('clips a shallow line at the left and right edges', () => {
    const seg = clipLineToViewport(fnLine(0.25, 0), VP);
    expect(seg).toEqual({ x1: -10, y1: -2.5, x2: 10, y2: 2.5 });
  });

  it('clips negative slopes correctly (endpoints ordered by x)', () => {
    const seg = clipLineToViewport(fnLine(-1, 0), VP);
    expect(seg).toEqual({ x1: -5, y1: 5, x2: 5, y2: -5 });
  });

  it('returns null for a line that misses the viewport entirely', () => {
    expect(clipLineToViewport(fnLine(1, 30), VP)).toBeNull();
  });

  it('keeps every clipped endpoint inside the viewport across many lines', () => {
    for (let m = -6; m <= 6; m += 0.75) {
      for (let c = -12; c <= 12; c += 1.5) {
        const seg = clipLineToViewport(fnLine(m, c), VP);
        if (!seg) continue;
        expect(inside(VP, seg.x1, seg.y1)).toBe(true);
        expect(inside(VP, seg.x2, seg.y2)).toBe(true);
        expect(seg.y1).toBeCloseTo(m * seg.x1 + c, 9);
        expect(seg.x1).toBeLessThanOrEqual(seg.x2);
      }
    }
  });

  it('rejects invalid input', () => {
    expect(clipLineToViewport(null, VP)).toBeNull();
    expect(clipLineToViewport(fnLine(NaN, 0), VP)).toBeNull();
    expect(clipLineToViewport(vLine(Infinity), VP)).toBeNull();
  });
});

describe('GB2: buildConstructionOverlay', () => {
  it('is empty for a fresh state and no target', () => {
    expect(buildConstructionOverlay(createConstructionState(), null)).toEqual({ lines: [], points: [], target: null });
  });

  it('includes placed points with labels and the target marker', () => {
    const s = placePoint(createConstructionState(), { x: 1, y: 2 }, 0.5);
    const o = buildConstructionOverlay(s, { x: 3, y: -1 });
    expect(o.points).toEqual([{ x: 1, y: 2, label: 'P1 (1, 2)', color: PREVIEW_COLOR }]);
    expect(o.target).toEqual({ x: 3, y: -1, label: '(3, -1)', variant: 'mouse' });
    expect(buildConstructionOverlay(s, { x: 3, y: -1, variant: 'hand-locked' }).target.variant).toBe('hand-locked');
    expect(o.lines).toEqual([]);
  });

  it('draws the preview as a dashed line and confirmed lines as solid', () => {
    let s = createConstructionState();
    s = placePoint(placePoint(s, { x: 0, y: 0 }, 0.5), { x: 1, y: 1 }, 0.5);
    s = confirmConstruction(s);
    s = placePoint(placePoint(s, { x: 2, y: -1 }, 0.5), { x: 2, y: 3 }, 0.5);
    const o = buildConstructionOverlay(s, null);
    expect(o.lines).toHaveLength(2);
    expect(o.lines[0]).toMatchObject({ id: 'c1', kind: 'function', slope: 1, intercept: 0, style: 'solid' });
    expect(o.lines[0].label).toBe('L1: y = x');
    expect(o.lines[1]).toMatchObject({ id: 'preview', kind: 'vertical', x: 2, style: 'dashed' });
    expect(o.points.map((p) => p.label)).toEqual(['P1 (2, -1)', 'P2 (2, 3)']);
  });

  it('produces horizontal and vertical overlay lines that clip to the viewport', () => {
    let s = createConstructionState();
    s = confirmConstruction(placePoint(placePoint(s, { x: -2, y: 3 }, 0.5), { x: 4, y: 3 }, 0.5));
    s = confirmConstruction(placePoint(placePoint(s, { x: -4, y: 0 }, 0.5), { x: -4, y: 1 }, 0.5));
    const [h, v] = buildConstructionOverlay(s, null).lines;
    expect(clipLineToViewport(h, VP)).toEqual({ x1: -10, y1: 3, x2: 10, y2: 3 });
    expect(clipLineToViewport(v, VP)).toEqual({ x1: -4, y1: -5, x2: -4, y2: 5 });
  });

  it('drops an invalid target', () => {
    expect(buildConstructionOverlay(null, { x: NaN, y: 1 }).target).toBeNull();
  });
});

describe('GB2: click vs drag', () => {
  it('treats tiny movements as a click and larger ones as a drag', () => {
    expect(isPointerClick(0, 0)).toBe(true);
    expect(isPointerClick(2, 2)).toBe(true);
    expect(isPointerClick(4, 0)).toBe(false);
    expect(isPointerClick(10, -3)).toBe(false);
    expect(isPointerClick(NaN, 0)).toBe(false);
  });
});

describe('GB2: canvas <-> graph coordinate mapping', () => {
  const size = { width: 800, height: 500 };

  const roundTrip = (vp) => {
    for (const [px, py] of [
      [0, 0],
      [800, 500],
      [400, 250],
      [123.4, 456.7],
      [799, 1],
    ]) {
      const w = screenToWorld(vp, size, px, py);
      const back = worldToScreen(vp, size, w.x, w.y);
      expect(back.px).toBeCloseTo(px, 6);
      expect(back.py).toBeCloseTo(py, 6);
    }
  };

  it('maps canvas corners and centre to the viewport bounds', () => {
    const vp = createDefaultViewport(size);
    expect(screenToWorld(vp, size, 0, 0)).toEqual({ x: vp.xMin, y: vp.yMax });
    const c = screenToWorld(vp, size, 400, 250);
    expect(c.x).toBeCloseTo((vp.xMin + vp.xMax) / 2, 12);
    expect(c.y).toBeCloseTo((vp.yMin + vp.yMax) / 2, 12);
  });

  it('round-trips in the default view', () => roundTrip(createDefaultViewport(size)));

  it('round-trips after panning', () => roundTrip(panViewport(createDefaultViewport(size), size, 137, -64)));

  it('round-trips after zooming in and out around an anchor', () => {
    const vp = createDefaultViewport(size);
    roundTrip(zoomViewport(vp, size, 0.37, 210, 90));
    roundTrip(zoomViewport(vp, size, 4.2, 600, 400));
    roundTrip(zoomViewport(panViewport(vp, size, -300, 120), size, 0.5, 50, 50));
  });

  it('places a clicked point within half a snap step of the click, after pan and zoom', () => {
    let vp = createDefaultViewport(size);
    vp = zoomViewport(panViewport(vp, size, 90, -40), size, 0.6, 300, 200);
    const majorStep = getMajorGridStep(vp, size);
    const step = resolveSnapStep(majorStep);
    expect(step).toBeGreaterThan(0);
    for (const [px, py] of [
      [100, 100],
      [612.3, 77.7],
      [400, 420],
    ]) {
      const world = screenToWorld(vp, size, px, py);
      const s = placePoint(createConstructionState(), world, step);
      const placed = s.points[0];
      expect(Math.abs(placed.x - world.x)).toBeLessThanOrEqual(step / 2 + 1e-9);
      expect(Math.abs(placed.y - world.y)).toBeLessThanOrEqual(step / 2 + 1e-9);
      // The drawn marker lands within half a snap step (in pixels) of the click
      const drawn = worldToScreen(vp, size, placed.x, placed.y);
      const pxPerUnit = size.width / (vp.xMax - vp.xMin);
      expect(Math.abs(drawn.px - px)).toBeLessThanOrEqual((step / 2) * pxPerUnit + 1e-6);
    }
  });

  it('getMajorGridStep follows zoom and falls back safely', () => {
    const vp = createDefaultViewport(size);
    expect(getMajorGridStep(vp, size)).toBeGreaterThan(0);
    // zoomViewport: factor > 1 zooms in (smaller span), factor < 1 zooms out
    expect(getMajorGridStep(zoomViewport(vp, size, 10), size)).toBeLessThan(getMajorGridStep(vp, size));
    expect(getMajorGridStep(zoomViewport(vp, size, 0.1), size)).toBeGreaterThan(getMajorGridStep(vp, size));
    expect(getMajorGridStep(null, size)).toBe(1);
    expect(getMajorGridStep(vp, { width: 0, height: 0 })).toBe(1);
  });
});
