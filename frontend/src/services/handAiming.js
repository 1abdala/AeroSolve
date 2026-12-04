/**
 * Gesture Graph Builder — GB3-A: Hand Aiming
 *
 * Pure, frame-driven aiming for the Graph Builder. It turns the palm centre of
 * each gesture frame into a snapped graph-space target, decides whether that
 * target is reliable enough to act on ("ready"), keeps a short buffer of
 * recent pre-pinch targets and locks the target when a pinch begins.
 *
 * GB3-A only aims: nothing here places, confirms or undoes anything.
 *
 * Coordinate chain (per frame, with the CURRENT viewport, so pan/zoom stay exact):
 *   landmarks (unmirrored, normalised)
 *     -> palm centre (wrist + index/middle/pinky MCPs: barely moves when pinching)
 *     -> mirrored camera unit (matches the mirrored video the student sees)
 *     -> active region mapped to canvas unit [0, 1] (edges reachable without
 *        the hand leaving the camera frame)
 *     -> smoothed canvas unit -> canvas pixels -> screenToWorld -> sticky snap
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { hasUsableLandmarks, computePalmCenter, toMirroredUnit } from './handMotion';
import { isNearFrameEdge } from './gestureCalibration';
import { screenToWorld } from './graphCoordinates';
import { snapValue } from './graphConstruction';

export const AIM_STATUS = Object.freeze({
  NO_HAND: 'NO_HAND', // no confirmed hand: no target
  TRACKING: 'TRACKING', // reliable live target
  UNSTABLE: 'UNSTABLE', // target shown but not reliable enough to act on
  LOCKED: 'LOCKED', // pinch began: target frozen at the pre-pinch position
});

export const AIM_REASONS = Object.freeze({
  NO_HAND: 'NO_HAND',
  STALE_FRAME: 'STALE_FRAME',
  LOW_QUALITY: 'LOW_QUALITY',
  NEAR_EDGE: 'NEAR_EDGE',
  PANNING: 'PANNING',
  NO_VIEW: 'NO_VIEW',
  OUTSIDE_REGION: 'OUTSIDE_REGION', // GB3-B: hand beyond the mapped region (target pinned to the graph edge)
});

export const DEFAULT_AIMING_CONFIG = Object.freeze({
  // Mirrored camera-unit region mapped onto the whole canvas (central 70%)
  region: Object.freeze({ xMin: 0.15, xMax: 0.85, yMin: 0.15, yMax: 0.85 }),
  smoothingAlpha: 0.4, // EMA weight of the newest canvas position
  minQuality: 0.6, // same per-frame quality bar as G3 movement
  edgeMargin: 0.06, // same camera-edge margin as the G3 framing hint
  stickyFraction: 0.2, // snapped value only moves once the aim is this far (in steps) past the midpoint
  bufferMs: 400, // how long recent pre-pinch targets are kept
  lockTimeoutMs: 300, // a pinch seen per-frame must become the active gesture within this time
  regionTolerance: 0.03, // GB3-B: camera units beyond the region still treated as inside
});

function resolveConfig(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const out = { ...DEFAULT_AIMING_CONFIG };
  for (const key of ['smoothingAlpha', 'minQuality', 'edgeMargin', 'stickyFraction', 'bufferMs', 'lockTimeoutMs', 'regionTolerance']) {
    const v = opts[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  out.smoothingAlpha = Math.min(1, Math.max(0.01, out.smoothingAlpha));
  const r = opts.region;
  if (
    r &&
    [r.xMin, r.xMax, r.yMin, r.yMax].every(Number.isFinite) &&
    r.xMin >= 0 &&
    r.yMin >= 0 &&
    r.xMax <= 1 &&
    r.yMax <= 1 &&
    r.xMax - r.xMin > 0.05 &&
    r.yMax - r.yMin > 0.05
  ) {
    out.region = { xMin: r.xMin, xMax: r.xMax, yMin: r.yMin, yMax: r.yMax };
  }
  return out;
}

export function createAimingState(options) {
  return {
    config: resolveConfig(options),
    smoothed: null, // canvas unit position {x, y}
    snapped: null, // last snapped world target {x, y}
    snapStep: 0,
    buffer: [], // [{ ts, world }] of ready, non-pinch frames
    lock: null, // { world, ts, confirmed }
    lockSuppressed: false, // after a lock timeout, wait for a non-pinch frame
    lastTimestampMs: 0,
  };
}

/** Drop all tracking state (hand lost, mode switch, calibration...). */
export function resetAimingState(state) {
  return createAimingState(state && state.config ? state.config : undefined);
}

/**
 * Map a mirrored camera-unit point into canvas unit space through the active
 * region, clamped to [0, 1].
 */
export function mapToCanvasUnit(point, region = DEFAULT_AIMING_CONFIG.region) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const ux = (point.x - region.xMin) / (region.xMax - region.xMin);
  const uy = (point.y - region.yMin) / (region.yMax - region.yMin);
  return { x: Math.min(1, Math.max(0, ux)), y: Math.min(1, Math.max(0, uy)) };
}

/**
 * GB3-B: true when a mirrored camera-unit point lies inside the mapped region
 * (expanded by `tolerance`), i.e. the target is not pinned to a graph edge.
 */
export function isInsideRegion(point, region = DEFAULT_AIMING_CONFIG.region, tolerance = 0) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  return (
    point.x >= region.xMin - tolerance &&
    point.x <= region.xMax + tolerance &&
    point.y >= region.yMin - tolerance &&
    point.y <= region.yMax + tolerance
  );
}

/**
 * Snap one axis with hysteresis: keep the previous snapped value until the
 * aim is more than (0.5 + stickyFraction) steps away from it.
 */
export function stickySnapValue(value, previous, step, stickyFraction = DEFAULT_AIMING_CONFIG.stickyFraction) {
  if (!(step > 0)) return value;
  if (Number.isFinite(previous) && Math.abs(value - previous) <= step * (0.5 + stickyFraction)) return previous;
  return snapValue(value, step);
}

/**
 * Most recent buffered pre-pinch target at or before `beforeMs`.
 */
export function getBufferedTarget(state, beforeMs = Infinity) {
  const buf = state && Array.isArray(state.buffer) ? state.buffer : [];
  for (let i = buf.length - 1; i >= 0; i--) {
    if (buf[i].ts <= beforeMs) return buf[i].world;
  }
  return null;
}

function isValidView(view) {
  return (
    view &&
    view.viewport &&
    view.size &&
    view.size.width > 0 &&
    view.size.height > 0 &&
    [view.viewport.xMin, view.viewport.xMax, view.viewport.yMin, view.viewport.yMax].every(Number.isFinite)
  );
}

function noTarget(state, ts, reason) {
  return {
    state: { ...resetAimingState(state), lastTimestampMs: ts },
    aim: { status: AIM_STATUS.NO_HAND, ready: false, reason, world: null, live: null, cursor: null, snapStep: 0 },
  };
}

/**
 * Advance aiming by one gesture frame.
 *
 * @param {object} state - from createAimingState
 * @param {object} frame - onGestureFrame payload (landmarks, classification,
 *   activeGesture, isConfirmed, isFresh, timestampMs)
 * @param {{ viewport: object, size: {width:number,height:number}, snapStep: number }} view
 * @returns {{ state: object, aim: {
 *   status: string, ready: boolean, reason: string | null,
 *   world: {x:number,y:number} | null,   // target to show/act on (locked or live, snapped)
 *   live: {x:number,y:number} | null,    // live snapped target (follows the hand)
 *   cursor: {x:number,y:number} | null,  // canvas unit position of the hand
 *   snapStep: number,
 * } }}
 */
export function stepAiming(state, frame, view) {
  const prev = state && state.config ? state : createAimingState();
  const cfg = prev.config;
  const f = frame && typeof frame === 'object' ? frame : {};
  const ts =
    Number.isFinite(f.timestampMs) && f.timestampMs >= prev.lastTimestampMs ? f.timestampMs : prev.lastTimestampMs;

  if (!isValidView(view)) return noTarget(prev, ts, AIM_REASONS.NO_VIEW);
  if (f.isConfirmed === false || !hasUsableLandmarks(f.landmarks)) return noTarget(prev, ts, AIM_REASONS.NO_HAND);

  const camera = toMirroredUnit(computePalmCenter(f.landmarks));
  const rawUnit = mapToCanvasUnit(camera, cfg.region);
  if (!rawUnit) return noTarget(prev, ts, AIM_REASONS.NO_HAND);

  // Smooth in canvas space (first frame after (re)acquisition: no lag)
  const a = cfg.smoothingAlpha;
  const smoothed = prev.smoothed
    ? { x: prev.smoothed.x + a * (rawUnit.x - prev.smoothed.x), y: prev.smoothed.y + a * (rawUnit.y - prev.smoothed.y) }
    : rawUnit;

  // Canvas -> world with the current viewport, then sticky snapping
  const { viewport, size } = view;
  const step = Number.isFinite(view.snapStep) && view.snapStep > 0 ? view.snapStep : 0;
  const world = screenToWorld(viewport, size, smoothed.x * size.width, smoothed.y * size.height);
  const sameStep = prev.snapStep === step && prev.snapped;
  const live = {
    x: stickySnapValue(world.x, sameStep ? prev.snapped.x : NaN, step, cfg.stickyFraction),
    y: stickySnapValue(world.y, sameStep ? prev.snapped.y : NaN, step, cfg.stickyFraction),
  };

  // Reliability gates
  const cls = f.classification && typeof f.classification === 'object' ? f.classification : null;
  const quality = cls && Number.isFinite(cls.quality) ? cls.quality : 0;
  let reason = null;
  if (f.isFresh === false) reason = AIM_REASONS.STALE_FRAME;
  else if (quality < cfg.minQuality) reason = AIM_REASONS.LOW_QUALITY;
  else if (isNearFrameEdge(camera, cfg.edgeMargin)) reason = AIM_REASONS.NEAR_EDGE;
  else if (!isInsideRegion(camera, cfg.region, cfg.regionTolerance)) reason = AIM_REASONS.OUTSIDE_REGION;
  else if (f.activeGesture === GESTURE_TYPES.TWO_FINGERS) reason = AIM_REASONS.PANNING;
  const ready = reason === null;

  const framePinch = cls && cls.gesture === GESTURE_TYPES.PINCH;
  const activePinch = f.activeGesture === GESTURE_TYPES.PINCH;
  const pinching = framePinch || activePinch;

  // Pre-pinch buffer: only reliable, non-pinch targets
  let buffer = prev.buffer.filter((e) => ts - e.ts <= cfg.bufferMs);
  if (ready && !pinching) buffer = [...buffer, { ts, world: live }];

  // Lock lifecycle
  let lock = prev.lock;
  let lockSuppressed = prev.lockSuppressed;
  if (!pinching) {
    lock = null;
    lockSuppressed = false;
  } else if (lock) {
    if (activePinch) {
      if (!lock.confirmed) lock = { ...lock, confirmed: true };
    } else if (!lock.confirmed && ts - lock.ts > cfg.lockTimeoutMs) {
      lock = null;
      lockSuppressed = true;
    }
  } else if (!lockSuppressed && f.isFresh !== false) {
    // The current frame is a pinch frame and was not buffered, so this is the
    // last reliable target seen before the pinch began.
    const pre = getBufferedTarget({ buffer }, ts);
    if (pre) lock = { world: pre, ts, confirmed: activePinch };
  }

  const nextState = {
    ...prev,
    smoothed,
    snapped: live,
    snapStep: step,
    buffer,
    lock,
    lockSuppressed,
    lastTimestampMs: ts,
  };

  let status;
  if (lock) status = AIM_STATUS.LOCKED;
  else status = ready ? AIM_STATUS.TRACKING : AIM_STATUS.UNSTABLE;

  return {
    state: nextState,
    aim: {
      status,
      ready: lock ? true : ready,
      reason: lock ? null : reason,
      world: lock ? lock.world : live,
      live,
      cursor: smoothed,
      snapStep: step,
    },
  };
}

/**
 * Small key that changes only when what the UI shows changes.
 */
export function aimUiKey(aim) {
  if (!aim || !aim.world) return `${aim ? aim.status : 'none'}|${aim ? aim.reason : ''}`;
  return `${aim.status}|${aim.reason}|${aim.world.x}|${aim.world.y}|${aim.snapStep}`;
}

const REASON_TEXT = Object.freeze({
  [AIM_REASONS.NO_HAND]: 'Show one hand to the camera to aim.',
  [AIM_REASONS.STALE_FRAME]: 'Tracking briefly lost — hold still.',
  [AIM_REASONS.LOW_QUALITY]: 'Hand pose unclear — open your hand towards the camera.',
  [AIM_REASONS.NEAR_EDGE]: 'Move your hand back towards the centre of the camera view.',
  [AIM_REASONS.PANNING]: 'Panning with two fingers — aiming paused.',
  [AIM_REASONS.NO_VIEW]: 'Graph not ready.',
  [AIM_REASONS.OUTSIDE_REGION]: 'Target is at the graph edge — move your hand back inside.',
});

/** Student-facing description of the aiming state. */
export function describeAim(aim) {
  if (!aim || aim.status === AIM_STATUS.NO_HAND) return REASON_TEXT[(aim && aim.reason) || AIM_REASONS.NO_HAND];
  if (aim.status === AIM_STATUS.LOCKED) return 'Target locked while pinching.';
  if (aim.status === AIM_STATUS.UNSTABLE) return REASON_TEXT[aim.reason] || 'Aiming unstable.';
  return 'Aiming with your palm.';
}
