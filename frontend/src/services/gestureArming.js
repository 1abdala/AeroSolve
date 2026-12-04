/**
 * Gesture Graph Builder — shared one-shot gesture primitives (GB3-B / GB4-C)
 *
 * Pure helpers that turn the G1 gesture lifecycle into commands that fire at
 * most once per deliberate gesture:
 *
 *  - Pinch arming: a pinch may only act when the hand was seen open (any
 *    non-pinch pose) with good, fresh tracking for `rearmMs` beforehand. A pinch
 *    START consumes the arm, so holding a pinch, or a pinch that "restarts"
 *    after a brief hand loss, cannot act twice.
 *  - Hold commands: a pose (e.g. thumbs-up, fist) fires once after being held
 *    for `holdMs` from its START; it cannot fire again until that pose ENDs and
 *    STARTs anew.
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { GESTURE_EVENT_TYPES } from './gestureStateMachine';
import { hasUsableLandmarks } from './handMotion';

export const DEFAULT_ARMING_CONFIG = Object.freeze({
  rearmMs: 150,
  minQuality: 0.6,
  // A real pinch bends the thumb and index finger (and often the relaxed other
  // fingers) into "in-between" states, and the classifier subtracts 0.1 quality
  // per such finger, so genuine pinches commonly score 0.5-0.6. Pinch frames are
  // therefore checked against the classifier's own geometry floor (it reports
  // UNKNOWN below 0.35) plus an explicit PINCH label; positions are never taken
  // from pinch frames (placement uses the pre-pinch target from >= minQuality frames).
  pinchMinQuality: 0.35,
});

/** Frame-level helpers shared by the Builder controllers. */
export function frameTimestamp(frame, lastTs) {
  const ts = frame && Number.isFinite(frame.timestampMs) ? frame.timestampMs : lastTs;
  return ts >= lastTs ? ts : lastTs;
}

export function frameHasHand(frame) {
  return Boolean(frame && frame.isConfirmed !== false && hasUsableLandmarks(frame.landmarks));
}

export function frameQuality(frame) {
  const cls = frame && frame.classification && typeof frame.classification === 'object' ? frame.classification : null;
  return cls && Number.isFinite(cls.quality) ? cls.quality : 0;
}

/** True for a fresh frame with a hand and classifier quality >= minQuality. */
export function isReliableFrame(frame, minQuality = DEFAULT_ARMING_CONFIG.minQuality) {
  return frameHasHand(frame) && frame.isFresh !== false && frameQuality(frame) >= minQuality;
}

/**
 * True for a fresh frame with a hand that the classifier itself labels PINCH
 * with at least `pinchMinQuality` geometry quality.
 */
export function isConfirmedPinchFrame(frame, pinchMinQuality = DEFAULT_ARMING_CONFIG.pinchMinQuality) {
  if (!frameHasHand(frame) || frame.isFresh === false) return false;
  const cls = frame.classification && typeof frame.classification === 'object' ? frame.classification : null;
  return Boolean(cls && cls.gesture === GESTURE_TYPES.PINCH && frameQuality(frame) >= pinchMinQuality);
}

export function frameEvents(frame) {
  return (frame && Array.isArray(frame.events) ? frame.events : []).filter((e) => e && typeof e === 'object');
}

export function isStartOf(evt, gesture) {
  return evt.type === GESTURE_EVENT_TYPES.GESTURE_START && evt.gesture === gesture;
}

export function isEndOf(evt, gesture) {
  return evt.type === GESTURE_EVENT_TYPES.GESTURE_END && evt.gesture === gesture;
}

// ---------------------------------------------------------------------------
// Pinch arming
// ---------------------------------------------------------------------------

export function createPinchArm() {
  return { armed: false, openSinceMs: null };
}

export function disarmPinch() {
  return createPinchArm();
}

/**
 * Advance the arm with one frame (call AFTER handling this frame's events).
 *  - No hand: disarm.
 *  - Stale (bridged) frame: unchanged (the 150 ms grace must not re-arm or disarm).
 *  - Pinching (active or per-frame): keep `armed` as is, restart the open timer.
 *  - Open hand with good quality: arm after `rearmMs`.
 */
export function updatePinchArm(arm, frame, ts, config = DEFAULT_ARMING_CONFIG) {
  const a = arm || createPinchArm();
  if (!frameHasHand(frame)) return createPinchArm();
  if (frame.isFresh === false) return a;
  const cls = frame.classification && typeof frame.classification === 'object' ? frame.classification : null;
  const pinching = frame.activeGesture === GESTURE_TYPES.PINCH || (cls && cls.gesture === GESTURE_TYPES.PINCH);
  if (pinching) return a.openSinceMs === null ? a : { ...a, openSinceMs: null };
  if (frameQuality(frame) < config.minQuality) return a;
  const openSinceMs = a.openSinceMs === null ? ts : a.openSinceMs;
  const armed = a.armed || ts - openSinceMs >= config.rearmMs;
  return armed === a.armed && openSinceMs === a.openSinceMs ? a : { armed, openSinceMs };
}

// ---------------------------------------------------------------------------
// Hold commands
// ---------------------------------------------------------------------------

export function createHold() {
  return { startMs: null, fired: false };
}

/** Begin timing a hold (on the pose's START). */
export function startHold(ts) {
  return { startMs: ts, fired: false };
}

/**
 * @returns {{ hold: object, fire: boolean, progress: number }}
 * Fires once when the pose is still active, the frame is reliable and the hold
 * time has elapsed.
 */
export function stepHold(hold, frame, gesture, ts, holdMs, minQuality = DEFAULT_ARMING_CONFIG.minQuality) {
  const h = hold || createHold();
  if (h.startMs === null || h.fired) return { hold: h, fire: false, progress: h.fired ? 1 : 0 };
  if (!frame || frame.activeGesture !== gesture) return { hold: createHold(), fire: false, progress: 0 };
  const progress = Math.min(1, Math.max(0, (ts - h.startMs) / holdMs));
  if (progress >= 1 && isReliableFrame(frame, minQuality)) {
    return { hold: { ...h, fired: true }, fire: true, progress: 1 };
  }
  return { hold: h, fire: false, progress: Math.min(progress, 0.99) };
}
