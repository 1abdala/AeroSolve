/**
 * Gesture Math Studio — G3-D: Neutral-Hand Calibration
 *
 * A short guided step: the user holds a steady open palm for about a second.
 * From fresh frames it records the neutral palm position and size, and the
 * still-hand noise level, which sets the movement dead zone for this camera
 * and hand. Pure and millisecond-based; no timers.
 *
 * This measures the current session only. It does not tune the G1 pose
 * thresholds and does not by itself prove recognition accuracy.
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { extractHandAnchor, DEFAULT_FRAME_ASPECT } from './handMotion';

export const CALIBRATION_STATUS = Object.freeze({
  IDLE: 'IDLE',
  WAITING: 'WAITING',
  HOLDING: 'HOLDING',
  DONE: 'DONE',
  FAILED: 'FAILED',
});

export const DEFAULT_CALIBRATION_CONFIG = Object.freeze({
  holdMs: 1000, // steady open palm needed
  timeoutMs: 10000, // give up if no steady palm in this time
  maxDrift: 0.25, // palm widths of movement that restarts the hold
  minSamples: 8,
  noiseMultiplier: 3, // dead zone = noise RMS × multiplier ...
  minDeadZone: 0.03, // ... clamped to this range (palm widths)
  maxDeadZone: 0.1,
});

export function createIdleCalibration() {
  return { status: CALIBRATION_STATUS.IDLE, result: null, failure: null, progress: 0 };
}

export function startCalibration(timestampMs, options = {}) {
  const config = { ...DEFAULT_CALIBRATION_CONFIG };
  for (const key of Object.keys(DEFAULT_CALIBRATION_CONFIG)) {
    const v = options && options[key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) config[key] = v;
  }
  return {
    status: CALIBRATION_STATUS.WAITING,
    config,
    startedAtMs: Number.isFinite(timestampMs) ? timestampMs : 0,
    holdStartMs: null,
    samples: [],
    result: null,
    failure: null,
    progress: 0,
  };
}

export function isCalibrationActive(cal) {
  return Boolean(cal) && (cal.status === CALIBRATION_STATUS.WAITING || cal.status === CALIBRATION_STATUS.HOLDING);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function meanPoint(samples) {
  let x = 0;
  let y = 0;
  for (const s of samples) {
    x += s.x;
    y += s.y;
  }
  return { x: x / samples.length, y: y / samples.length };
}

/**
 * Advance calibration with one gesture frame (same shape as onGestureFrame).
 */
export function stepCalibration(cal, frame) {
  if (!isCalibrationActive(cal)) return cal;
  const f = frame && typeof frame === 'object' ? frame : {};
  const ts = Number.isFinite(f.timestampMs) ? f.timestampMs : cal.startedAtMs;
  const cfg = cal.config;

  if (ts - cal.startedAtMs > cfg.timeoutMs) {
    return { ...cal, status: CALIBRATION_STATUS.FAILED, failure: 'TIMEOUT', progress: 0, samples: [] };
  }

  const aspect = Number.isFinite(f.frameAspect) && f.frameAspect > 0 ? f.frameAspect : DEFAULT_FRAME_ASPECT;
  const isOpenPalm =
    f.isFresh !== false &&
    f.classification &&
    f.classification.gesture === GESTURE_TYPES.OPEN_PALM;
  const anchor = isOpenPalm ? extractHandAnchor(f.landmarks, 'pan', aspect) : null;

  if (!anchor) {
    return { ...cal, status: CALIBRATION_STATUS.WAITING, holdStartMs: null, samples: [], progress: 0 };
  }

  const sample = { x: anchor.point.x, y: anchor.point.y, scale: anchor.palmScale };
  let samples = [...cal.samples, sample];
  let holdStartMs = cal.holdStartMs === null ? ts : cal.holdStartMs;

  // Restart the hold if the hand drifted too far from the running centre
  const centre = meanPoint(samples);
  const scale = median(samples.map((s) => s.scale));
  if (Math.hypot(sample.x - centre.x, sample.y - centre.y) / scale > cfg.maxDrift) {
    samples = [sample];
    holdStartMs = ts;
  }

  const elapsed = ts - holdStartMs;
  if (elapsed >= cfg.holdMs && samples.length >= cfg.minSamples) {
    const neutral = meanPoint(samples);
    const palmScale = median(samples.map((s) => s.scale));
    const rms = Math.sqrt(
      samples.reduce((acc, s) => acc + ((s.x - neutral.x) ** 2 + (s.y - neutral.y) ** 2), 0) / samples.length
    );
    const noise = rms / palmScale;
    const deadZone = Math.min(cfg.maxDeadZone, Math.max(cfg.minDeadZone, noise * cfg.noiseMultiplier));
    return {
      ...cal,
      status: CALIBRATION_STATUS.DONE,
      samples: [],
      holdStartMs: null,
      progress: 1,
      result: { neutral, palmScale, noise, deadZone, sampleCount: samples.length, completedAtMs: ts },
    };
  }

  return {
    ...cal,
    status: CALIBRATION_STATUS.HOLDING,
    samples,
    holdStartMs,
    progress: Math.min(1, Math.max(0, elapsed / cfg.holdMs)),
  };
}

/**
 * Compare the current hand size with the calibrated one.
 * @returns {'ok' | 'too_close' | 'too_far' | 'unknown'}
 */
export function assessHandDistance(result, palmScale) {
  if (!result || !(result.palmScale > 0) || !(palmScale > 0)) return 'unknown';
  const ratio = palmScale / result.palmScale;
  if (ratio > 1.8) return 'too_close';
  if (ratio < 0.55) return 'too_far';
  return 'ok';
}

/**
 * Warn when the hand is near the edge of the camera frame, where tracking is
 * most likely to drop. `cursor` is the mirrored unit position.
 */
export function isNearFrameEdge(cursor, margin = 0.06) {
  if (!cursor || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return false;
  return cursor.x < margin || cursor.x > 1 - margin || cursor.y < margin || cursor.y > 1 - margin;
}
