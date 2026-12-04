/**
 * AeroSolve — Gesture Math Studio (G3-A)
 * Hand motion primitives: anchors, mirroring, normalization, smoothing,
 * dead zone, jump rejection.
 */
import { describe, it, expect } from 'vitest';
import {
  hasUsableLandmarks,
  toDisplaySpace,
  toMirroredUnit,
  computePalmCenter,
  computePinchPoint,
  computeDisplayPalmScale,
  extractHandAnchor,
  createMotionTracker,
  stepMotionTracker,
  DEFAULT_MOTION_CONFIG,
} from '../services/handMotion.js';
import { makeHand, makeNoise } from './helpers/handFixtures.js';


describe('G3-A: anchors and coordinate spaces', () => {
  it('validates landmark arrays', () => {
    expect(hasUsableLandmarks(makeHand())).toBe(true);
    expect(hasUsableLandmarks(null)).toBe(false);
    expect(hasUsableLandmarks([])).toBe(false);
    const bad = makeHand();
    bad[9] = { x: NaN, y: 0 };
    expect(hasUsableLandmarks(bad)).toBe(false);
  });

  it('mirrors x so that moving right on screen is positive', () => {
    expect(toMirroredUnit({ x: 0.2, y: 0.3 })).toEqual({ x: 0.8, y: 0.3 });
    const a = toDisplaySpace({ x: 0.6, y: 0.5 }, 1);
    const b = toDisplaySpace({ x: 0.4, y: 0.5 }, 1); // raw x decreased = hand moved right on mirrored video
    expect(b.x).toBeGreaterThan(a.x);
  });

  it('applies frame aspect so x and y units match in pixels', () => {
    expect(toDisplaySpace({ x: 0, y: 0.5 }, 16 / 9).x).toBeCloseTo(16 / 9);
    expect(toDisplaySpace({ x: 0, y: 0.5 }, -1).x).toBeCloseTo(4 / 3); // invalid aspect -> default
  });

  it('computes palm centre and pinch point', () => {
    const hand = makeHand(0.5, 0.5, 0.1);
    const c = computePalmCenter(hand);
    expect(c.x).toBeCloseTo(0.5);
    expect(c.y).toBeCloseTo(0.5, 5);
    const p = computePinchPoint(hand);
    expect(p.x).toBeCloseTo(0.46);
    expect(p.y).toBeCloseTo(0.435);
  });

  it('palm scale grows with hand size / proximity', () => {
    const near = computeDisplayPalmScale(makeHand(0.5, 0.5, 0.2), 1);
    const far = computeDisplayPalmScale(makeHand(0.5, 0.5, 0.1), 1);
    expect(near / far).toBeCloseTo(2, 5);
  });

  it('extractHandAnchor selects the right anchor and rejects bad input', () => {
    const hand = makeHand(0.5, 0.5, 0.1);
    const pan = extractHandAnchor(hand, 'pan', 1);
    const drag = extractHandAnchor(hand, 'drag', 1);
    expect(pan.point.x).toBeCloseTo(0.5);
    expect(drag.point.x).toBeCloseTo(1 - 0.46);
    expect(pan.palmScale).toBeGreaterThan(0);
    expect(extractHandAnchor(null, 'pan')).toBeNull();
  });
});

describe('G3-A: motion tracker', () => {
  const S = 0.1; // palm scale (display units)

  function run(points, startTs = 0, dtMs = 33, options) {
    let st = createMotionTracker();
    let total = { dx: 0, dy: 0 };
    let rejected = 0;
    points.forEach((p, i) => {
      const r = stepMotionTracker(st, p, S, startTs + i * dtMs, options);
      st = r.state;
      total = { dx: total.dx + r.dx, dy: total.dy + r.dy };
      if (r.rejected) rejected += 1;
    });
    return { total, rejected, state: st };
  }

  it('first sample only anchors (no movement)', () => {
    const r = stepMotionTracker(createMotionTracker(), { x: 0.5, y: 0.5 }, S, 0);
    expect(r.dx).toBe(0);
    expect(r.dy).toBe(0);
    expect(r.state.filtered).toEqual({ x: 0.5, y: 0.5 });
  });

  it('a still hand with ±0.02 palm noise produces zero movement for 5 s', () => {
    const noise = makeNoise(11);
    const pts = Array.from({ length: 150 }, () => ({
      x: 0.5 + noise() * 0.02 * S,
      y: 0.5 + noise() * 0.02 * S,
    }));
    const { total } = run(pts);
    expect(total.dx).toBe(0);
    expect(total.dy).toBe(0);
  });

  it('steady movement of N palm widths yields N palm widths of output within 2%', () => {
    const steps = 60;
    const travel = 3; // palm widths
    const pts = [];
    for (let i = 0; i <= steps; i++) pts.push({ x: 0.5 + (i / steps) * travel * S, y: 0.5 });
    for (let i = 0; i < 30; i++) pts.push({ x: 0.5 + travel * S, y: 0.5 }); // settle
    const { total } = run(pts);
    expect(total.dx).toBeGreaterThan(travel * 0.98);
    expect(total.dx).toBeLessThan(travel * 1.02);
    expect(Math.abs(total.dy)).toBeLessThan(1e-9);
  });

  it('movement is normalized by palm size (distance invariant)', () => {
    const near = stepSeq(0.2);
    const far = stepSeq(0.1);
    expect(near).toBeCloseTo(far, 6);
    function stepSeq(scale) {
      let st = createMotionTracker();
      let total = 0;
      for (let i = 0; i <= 90; i++) {
        const x = 0.5 + Math.min(i, 60) / 60 * 2 * scale; // 2 palm widths
        const r = stepMotionTracker(st, { x, y: 0.5 }, scale, i * 33);
        st = r.state;
        total += r.dx;
      }
      return total;
    }
  });

  it('dead zone suppresses tiny deliberate shifts', () => {
    const pts = [{ x: 0.5, y: 0.5 }];
    for (let i = 0; i < 40; i++) pts.push({ x: 0.5 + 0.04 * S, y: 0.5 }); // below 0.05 dead zone
    const { total } = run(pts);
    expect(total.dx).toBe(0);
  });

  it('rejects a single-frame jump and re-anchors without moving', () => {
    const pts = [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5 + 2 * S, y: 0.5 }, { x: 0.5 + 2 * S, y: 0.5 }];
    const { total, rejected, state } = run(pts);
    expect(rejected).toBe(1);
    expect(total.dx).toBe(0);
    expect(state.filtered.x).toBeCloseTo(0.5 + 2 * S);
  });

  it('re-engages the dead zone after the hand has been still', () => {
    let st = createMotionTracker();
    let ts = 0;
    const step = (x) => {
      const r = stepMotionTracker(st, { x, y: 0.5 }, S, ts);
      st = r.state;
      ts += 33;
      return r;
    };
    step(0.5);
    for (let i = 1; i <= 20; i++) step(0.5 + i * 0.01 * S * 5); // move 1 palm
    expect(st.moving).toBe(true);
    for (let i = 0; i < 40; i++) step(0.5 + 1 * S); // hold still > stillMs
    expect(st.moving).toBe(false);
  });

  it('invalid samples reset the tracker safely', () => {
    const r = stepMotionTracker(createMotionTracker(), { x: NaN, y: 0 }, S, 0);
    expect(r.state.filtered).toBeNull();
    expect(stepMotionTracker(null, { x: 0.5, y: 0.5 }, 0, 0).dx).toBe(0);
  });

  it('honours custom configuration and ignores invalid values', () => {
    const pts = [{ x: 0.5, y: 0.5 }];
    for (let i = 0; i < 20; i++) pts.push({ x: 0.5 + 0.04 * S, y: 0.5 });
    expect(run(pts, 0, 33, { deadZone: 0.01 }).total.dx).toBeGreaterThan(0);
    expect(run(pts, 0, 33, { deadZone: -5 }).total.dx).toBe(0); // falls back to default
    expect(DEFAULT_MOTION_CONFIG.deadZone).toBe(0.05);
  });
});
