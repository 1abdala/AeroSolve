/**
 * AeroSolve — Gesture Math Studio (G2-B / G2-C)
 * Coordinate transforms, pan/zoom, grid ticks and curve sampling.
 */
import { describe, it, expect } from 'vitest';
import { compileExpression } from '../services/graphFunctionEvaluator.js';
import {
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
  MIN_SPAN,
  MAX_SPAN,
} from '../services/graphCoordinates.js';

const SIZE = { width: 400, height: 300 };
const VP = { xMin: -10, xMax: 10, yMin: -7.5, yMax: 7.5 };

describe('G2-B: world <-> screen transforms', () => {
  it('maps viewport corners and origin to the right pixels', () => {
    expect(worldToScreen(VP, SIZE, -10, 7.5)).toEqual({ px: 0, py: 0 });
    expect(worldToScreen(VP, SIZE, 10, -7.5)).toEqual({ px: 400, py: 300 });
    expect(worldToScreen(VP, SIZE, 0, 0)).toEqual({ px: 200, py: 150 });
  });

  it('inverts y (world up = screen up)', () => {
    expect(worldToScreen(VP, SIZE, 0, 5).py).toBeLessThan(150);
  });

  it('round-trips points exactly (within float tolerance)', () => {
    for (const [x, y] of [[0, 0], [3.3, -2.1], [-9.99, 7.4], [123, -456]]) {
      const { px, py } = worldToScreen(VP, SIZE, x, y);
      const back = screenToWorld(VP, SIZE, px, py);
      expect(back.x).toBeCloseTo(x, 9);
      expect(back.y).toBeCloseTo(y, 9);
    }
  });

  it('default viewport has equal x/y pixel scale', () => {
    const vp = createDefaultViewport(SIZE);
    expect((vp.xMax - vp.xMin) / SIZE.width).toBeCloseTo((vp.yMax - vp.yMin) / SIZE.height, 12);
    expect(vp.xMin).toBe(-10);
    expect(vp.yMin + vp.yMax).toBeCloseTo(0, 12);
  });

  it('fitViewportToAspect keeps x range and y centre', () => {
    const vp = fitViewportToAspect({ xMin: 0, xMax: 20, yMin: 1, yMax: 3 }, { width: 200, height: 100 });
    expect(vp.xMin).toBe(0);
    expect(vp.xMax).toBe(20);
    expect(vp.yMax - vp.yMin).toBeCloseTo(10);
    expect((vp.yMin + vp.yMax) / 2).toBeCloseTo(2);
  });

  it('ignores invalid sizes', () => {
    expect(fitViewportToAspect(VP, { width: 0, height: 0 })).toBe(VP);
    expect(panViewport(VP, null, 10, 10)).toBe(VP);
  });
});

describe('G2-B: pan & zoom', () => {
  it('pan moves content with the pointer', () => {
    const before = worldToScreen(VP, SIZE, 1, 1);
    const vp = panViewport(VP, SIZE, 40, -20);
    const after = worldToScreen(vp, SIZE, 1, 1);
    expect(after.px - before.px).toBeCloseTo(40);
    expect(after.py - before.py).toBeCloseTo(-20);
    expect(vp.xMax - vp.xMin).toBeCloseTo(20);
  });

  it('zoom keeps the anchor world point fixed', () => {
    const anchor = { px: 300, py: 80 };
    const worldBefore = screenToWorld(VP, SIZE, anchor.px, anchor.py);
    const vp = zoomViewport(VP, SIZE, 2, anchor.px, anchor.py);
    const worldAfter = screenToWorld(vp, SIZE, anchor.px, anchor.py);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 9);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 9);
    expect(vp.xMax - vp.xMin).toBeCloseTo(10);
    expect(vp.yMax - vp.yMin).toBeCloseTo(7.5);
  });

  it('zoom defaults to the canvas centre and zoom-out is inverse of zoom-in', () => {
    const vp = zoomViewport(zoomViewport(VP, SIZE, 1.25), SIZE, 1 / 1.25);
    expect(vp.xMin).toBeCloseTo(VP.xMin, 9);
    expect(vp.yMax).toBeCloseTo(VP.yMax, 9);
  });

  it('clamps zoom to span limits and preserves aspect', () => {
    const tiny = zoomViewport(VP, SIZE, 1e12);
    expect(Math.min(tiny.xMax - tiny.xMin, tiny.yMax - tiny.yMin)).toBeCloseTo(MIN_SPAN, 12);
    expect((tiny.xMax - tiny.xMin) / (tiny.yMax - tiny.yMin)).toBeCloseTo(20 / 15, 6);
    const huge = zoomViewport(VP, SIZE, 1e-12);
    expect(Math.max(huge.xMax - huge.xMin, huge.yMax - huge.yMin)).toBeCloseTo(MAX_SPAN, 3);
  });

  it('rejects invalid zoom factors', () => {
    expect(zoomViewport(VP, SIZE, 0)).toBe(VP);
    expect(zoomViewport(VP, SIZE, NaN)).toBe(VP);
    expect(zoomViewport(VP, SIZE, Infinity)).toBe(VP);
  });
});

describe('G2-B: grid steps & ticks', () => {
  it('picks 1/2/5 × 10^n steps', () => {
    expect(computeGridStep(20, 10)).toBe(2);
    expect(computeGridStep(10, 10)).toBe(1);
    expect(computeGridStep(50, 10)).toBe(5);
    expect(computeGridStep(0.2, 10)).toBeCloseTo(0.02);
    expect(computeGridStep(0, 10)).toBe(1);
  });

  it('generates ticks on step multiples including exact zero', () => {
    expect(generateTicks(-5, 5, 2)).toEqual([-4, -2, 0, 2, 4]);
    const t = generateTicks(-0.3, 0.3, 0.1);
    expect(t).toContain(0);
    expect(t.length).toBe(7);
    expect(generateTicks(0, 1, 0)).toEqual([]);
  });

  it('formats ticks with step-appropriate precision', () => {
    expect(formatTick(2, 1)).toBe('2');
    expect(formatTick(0.5, 0.1)).toBe('0.5');
    expect(formatTick(2e7, 1e6)).toBe('2.0e+7');
  });
});

describe('G2-C: function sampling', () => {
  const size = { width: 600, height: 400 };
  const vp = createDefaultViewport(size);

  it('x*x renders as one continuous parabola', () => {
    const segs = sampleFunction(compileExpression('x*x'), vp, size);
    expect(segs.length).toBe(1);
    const pts = segs[0];
    expect(pts.length).toBe(601);
    expect(pts[0].x).toBe(vp.xMin);
    expect(pts[pts.length - 1].x).toBe(vp.xMax);
    const minPt = pts.reduce((a, b) => (b.y < a.y ? b : a));
    expect(Math.abs(minPt.x)).toBeLessThan(0.05);
    expect(pts[0].y).toBeCloseTo(100);
  });

  it('2*x - 3 renders as a straight line with correct values', () => {
    const segs = sampleFunction(compileExpression('2*x - 3'), vp, size);
    expect(segs.length).toBe(1);
    for (const p of segs[0]) expect(p.y).toBeCloseTo(2 * p.x - 3, 9);
    const zeroCross = segs[0].find((p) => Math.abs(p.y) < 0.05);
    expect(zeroCross.x).toBeCloseTo(1.5, 1);
  });

  it('1/x splits at the asymptote (no false vertical line)', () => {
    const segs = sampleFunction(compileExpression('1/x'), vp, size);
    expect(segs.length).toBe(2);
    expect(segs[0].every((p) => p.x < 0)).toBe(true);
    expect(segs[1].every((p) => p.x > 0)).toBe(true);
  });

  it('1/x splits even when no sample lands exactly on x = 0', () => {
    const offset = { xMin: -10.013, xMax: 9.987, yMin: -6, yMax: 6 };
    const segs = sampleFunction(compileExpression('1/x'), offset, size);
    expect(segs.length).toBe(2);
    for (const seg of segs) {
      const signs = new Set(seg.map((p) => Math.sign(p.x)));
      expect(signs.size).toBe(1);
    }
  });

  it('1/(x*x) splits at an even-order pole', () => {
    const offset = { xMin: -10.013, xMax: 9.987, yMin: -6, yMax: 6 };
    expect(sampleFunction(compileExpression('1/(x*x)'), offset, size).length).toBe(2);
  });

  it('1/(x-2) splits at x = 2', () => {
    const segs = sampleFunction(compileExpression('1/(x-2)'), vp, size);
    expect(segs.length).toBe(2);
    expect(segs[0][segs[0].length - 1].x).toBeLessThanOrEqual(2);
    expect(segs[1][0].x).toBeGreaterThanOrEqual(2);
  });

  it('keeps steep but continuous functions connected', () => {
    expect(sampleFunction(compileExpression('1000*x'), vp, size).length).toBe(1);
    expect(sampleFunction(compileExpression('x*x*x*x*x'), vp, size).length).toBe(1);
  });

  it('returns no segments for invalid input and survives throwing functions', () => {
    expect(sampleFunction(null, vp, size)).toEqual([]);
    expect(sampleFunction(compileExpression('x*x'), vp, { width: 0, height: 0 })).toEqual([]);
    const throwing = () => {
      throw new Error('boom');
    };
    expect(sampleFunction(throwing, vp, size)).toEqual([]);
  });
});
