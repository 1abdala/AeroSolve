/**
 * AeroSolve — Gesture Math Studio (G3-D)
 * Neutral-hand calibration (pure, millisecond-based).
 */
import { describe, it, expect } from 'vitest';
import {
  CALIBRATION_STATUS,
  createIdleCalibration,
  startCalibration,
  stepCalibration,
  isCalibrationActive,
  assessHandDistance,
  isNearFrameEdge,
} from '../services/gestureCalibration.js';
import { makeHand, makeNoise } from './helpers/handFixtures.js';

const S = 0.1;

function frame(ts, { gesture = 'OPEN_PALM', cx = 0.5, cy = 0.5, s = S, fresh = true, present = true } = {}) {
  return {
    timestampMs: ts,
    classification: present ? { gesture, quality: 0.9 } : null,
    landmarks: present ? makeHand(cx, cy, s) : null,
    isFresh: fresh,
    frameAspect: 1,
  };
}

function runFrames(cal, startTs, count, opts = {}, dt = 33, perFrame) {
  let c = cal;
  let ts = startTs;
  for (let i = 0; i < count; i++) {
    c = stepCalibration(c, frame(ts, perFrame ? perFrame(i) : opts));
    ts += dt;
  }
  return { cal: c, ts };
}

describe('G3-D: neutral-hand calibration', () => {
  it('starts idle and becomes active when started', () => {
    expect(isCalibrationActive(createIdleCalibration())).toBe(false);
    const cal = startCalibration(0);
    expect(cal.status).toBe(CALIBRATION_STATUS.WAITING);
    expect(isCalibrationActive(cal)).toBe(true);
  });

  it('completes after ~1 s of a steady open palm with a measured dead zone', () => {
    const noise = makeNoise(5);
    const { cal } = runFrames(startCalibration(0), 0, 40, {}, 33, () => ({
      cx: 0.5 + noise() * 0.01 * S,
      cy: 0.5 + noise() * 0.01 * S,
    }));
    expect(cal.status).toBe(CALIBRATION_STATUS.DONE);
    expect(cal.result.palmScale).toBeGreaterThan(0);
    expect(cal.result.deadZone).toBeGreaterThanOrEqual(0.03);
    expect(cal.result.deadZone).toBeLessThanOrEqual(0.1);
    expect(cal.result.neutral.x).toBeCloseTo(0.5, 2);
    expect(cal.result.completedAtMs).toBeGreaterThanOrEqual(1000);
    expect(isCalibrationActive(cal)).toBe(false);
  });

  it('reports progress while holding', () => {
    const { cal } = runFrames(startCalibration(0), 0, 16);
    expect(cal.status).toBe(CALIBRATION_STATUS.HOLDING);
    expect(cal.progress).toBeGreaterThan(0.4);
    expect(cal.progress).toBeLessThan(0.6);
  });

  it('noisier hands get a larger (clamped) dead zone', () => {
    const quiet = makeNoise(9);
    const loud = makeNoise(9);
    const a = runFrames(startCalibration(0), 0, 40, {}, 33, () => ({ cx: 0.5 + quiet() * 0.005 * S })).cal;
    const b = runFrames(startCalibration(0), 0, 40, {}, 33, () => ({ cx: 0.5 + loud() * 0.04 * S })).cal;
    expect(b.result.deadZone).toBeGreaterThan(a.result.deadZone);
    expect(a.result.deadZone).toBe(0.03); // clamped minimum
  });

  it('restarts the hold when the hand drifts', () => {
    let { cal, ts } = runFrames(startCalibration(0), 0, 20);
    ({ cal } = runFrames(cal, ts, 1, { cx: 0.5 - 0.5 * S }));
    expect(cal.status).toBe(CALIBRATION_STATUS.HOLDING);
    expect(cal.samples).toHaveLength(1);
    expect(cal.progress).toBe(0);
  });

  it('only counts fresh open-palm frames', () => {
    let { cal } = runFrames(startCalibration(0), 0, 60, { gesture: 'TWO_FINGERS' });
    expect(cal.status).toBe(CALIBRATION_STATUS.WAITING);
    ({ cal } = runFrames(startCalibration(0), 0, 60, { fresh: false }));
    expect(cal.status).toBe(CALIBRATION_STATUS.WAITING);
    ({ cal } = runFrames(startCalibration(0), 0, 60, { present: false }));
    expect(cal.status).toBe(CALIBRATION_STATUS.WAITING);
  });

  it('a break in the open palm restarts the hold', () => {
    let { cal, ts } = runFrames(startCalibration(0), 0, 20);
    ({ cal, ts } = runFrames(cal, ts, 1, { gesture: 'UNKNOWN' }));
    expect(cal.status).toBe(CALIBRATION_STATUS.WAITING);
    ({ cal } = runFrames(cal, ts, 20));
    expect(cal.status).toBe(CALIBRATION_STATUS.HOLDING);
  });

  it('fails after the timeout with no steady palm', () => {
    const { cal } = runFrames(startCalibration(0), 0, 320, { gesture: 'FIST' });
    expect(cal.status).toBe(CALIBRATION_STATUS.FAILED);
    expect(cal.failure).toBe('TIMEOUT');
    expect(stepCalibration(cal, frame(99999))).toBe(cal); // terminal
  });

  it('is millisecond-based (15 fps still completes in ~1 s)', () => {
    const { cal } = runFrames(startCalibration(0), 0, 17, {}, 66);
    expect(cal.status).toBe(CALIBRATION_STATUS.DONE);
  });

  it('tolerates malformed input', () => {
    expect(() => stepCalibration(startCalibration(0), null)).not.toThrow();
    expect(stepCalibration(null, frame(0))).toBeNull();
  });

  it('assesses hand distance and frame-edge proximity', () => {
    const result = { palmScale: 0.1 };
    expect(assessHandDistance(result, 0.1)).toBe('ok');
    expect(assessHandDistance(result, 0.2)).toBe('too_close');
    expect(assessHandDistance(result, 0.05)).toBe('too_far');
    expect(assessHandDistance(null, 0.1)).toBe('unknown');
    expect(isNearFrameEdge({ x: 0.5, y: 0.5 })).toBe(false);
    expect(isNearFrameEdge({ x: 0.02, y: 0.5 })).toBe(true);
    expect(isNearFrameEdge({ x: 0.5, y: 0.97 })).toBe(true);
    expect(isNearFrameEdge(null)).toBe(false);
  });
});
