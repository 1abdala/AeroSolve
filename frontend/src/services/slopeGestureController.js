/**
 * Gesture Graph Builder — GB4-C (revised): LIVE hand control of the slope
 *
 * Interaction (continuous, not discrete steps):
 *
 *   OPEN hand (reliable, >= rearmMs)  -> armed
 *   PINCH START (armed, running)      -> GRAB the working line at the current slope
 *   while the pinch is held           -> slope follows the palm's vertical
 *                                        displacement from the grab point, frame by frame
 *   clear open hand / pinch released  -> RELEASE immediately, slope kept
 *   hand lost                         -> control ends, slope frozen ("lost")
 *   FIST held 600 ms (not grabbing)   -> TOGGLE start / pause / resume
 *   THUMBS_UP                         -> no action (saving is button-only)
 *
 * Mapping (palm centre, display space, in palm widths so it is distance-independent):
 *
 *   dy      = (y_grab - y_now) / palmScale_grab          (up = positive)
 *   dyS     = EMA(dy, smoothingAlpha)                    (jitter smoothing)
 *   eff     = sign(dyS) * max(0, |dyS| - deadZone)       (dead zone around the grab point)
 *   slope   = clamp(slope_grab + sensitivity * eff, ±maxAbsSlope)
 *
 * The slope is absolute (relative to the grab), so there is no drift and no
 * accumulated error; the caller applies it with setLiveSlope (GB4-A), which
 * rounds to the 0.01 grid and keeps the intercept fixed.
 *
 * Robustness (root cause of the field failure): at webcam distance a relaxed
 * pinch scores close to the classifier's floor, so while the hand moves the
 * pinch label can drop out for a few frames; the state machine then ENDs and
 * re-STARTs the pinch. A grab therefore survives a pinch END for up to
 * `regrabWindowMs` WITHOUT a clear open hand in between (slope frozen meanwhile)
 * and resumes from the current slope, re-anchored so nothing jumps. A clear open
 * hand releases at once. Non-pinch / ambiguous / stale frames never move the slope.
 *
 * Pure: no React, MediaPipe or DOM.
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { GESTURE_EVENT_TYPES } from './gestureStateMachine';
import { extractHandAnchor, DEFAULT_FRAME_ASPECT } from './handMotion';
import { ANIMATION_STATUS } from './slopeAnimation';
import {
  createPinchArm,
  disarmPinch,
  updatePinchArm,
  createHold,
  startHold,
  stepHold,
  frameTimestamp,
  frameHasHand,
  frameQuality,
  isConfirmedPinchFrame,
  frameEvents,
  isStartOf,
} from './gestureArming';

export const SLOPE_ACTIONS = Object.freeze({
  SET_SLOPE: 'SET_SLOPE', // { slope } — live, absolute working slope
  TOGGLE: 'TOGGLE',
  FEEDBACK: 'FEEDBACK',
});

export const SLOPE_CONTROL_PHASES = Object.freeze({
  IDLE: 'IDLE', // not grabbing
  GRABBED: 'GRABBED', // pinch held, slope follows the hand
  HOLDING: 'HOLDING', // grabbed, but this frame is unclear: slope frozen
  RELEASED: 'RELEASED', // just released; slope kept
  LOST: 'LOST', // tracking lost while grabbing; slope frozen
});

export const DEFAULT_SLOPE_GESTURE_CONFIG = Object.freeze({
  rearmMs: 150, // open hand time before a pinch can grab
  minQuality: 0.6, // open-hand arming, release detection, fist hold
  pinchMinQuality: 0.35, // pinch frames: classifier floor + PINCH label (see gestureArming)
  sensitivity: 1.5, // slope units per palm width of vertical movement
  deadZone: 0.12, // palm widths around the grab point that do nothing
  smoothingAlpha: 0.35, // EMA weight of the newest displacement (0..1]
  maxJumpPalms: 0.6, // single-frame palm jump treated as a glitch and ignored
  regrabWindowMs: 400, // pinch dropout tolerated without releasing the grab
  toggleHoldMs: 600, // fist hold for start / pause / resume
  cooldownMs: 400, // after a toggle
  maxAbsSlope: 20, // safety clamp (the animation state clamps as well)
});

// Poses that mean "fingers apart": releasing the pinch. (A fist or an ambiguous
// pose while grabbing only freezes the slope.)
const RELEASE_POSES = new Set([GESTURE_TYPES.OPEN_PALM, GESTURE_TYPES.TWO_FINGERS]);

function resolveConfig(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const out = { ...DEFAULT_SLOPE_GESTURE_CONFIG };
  for (const key of Object.keys(DEFAULT_SLOPE_GESTURE_CONFIG)) {
    const v = opts[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  out.smoothingAlpha = Math.min(1, Math.max(0.01, out.smoothingAlpha));
  return out;
}

export function createSlopeGestureController(options) {
  return {
    config: resolveConfig(options),
    pinchArm: createPinchArm(),
    grab: null, // { anchor:{x,y}, palmScale, baseSlope, lastDy, smoothedDy, slope, suspendedSinceMs }
    phase: SLOPE_CONTROL_PHASES.IDLE,
    toggle: createHold(),
    cooldownUntilMs: 0,
    lastTimestampMs: 0,
  };
}

export function resetSlopeGestureController(state) {
  return createSlopeGestureController(state && state.config ? state.config : undefined);
}

function feedback(level, text) {
  return { type: SLOPE_ACTIONS.FEEDBACK, level, text };
}

function fmt(slope) {
  return Number(slope.toFixed(2)).toString();
}

/** Dead zone + sensitivity: palm-width displacement -> slope change. */
export function displacementToSlopeDelta(dy, config = DEFAULT_SLOPE_GESTURE_CONFIG) {
  if (!Number.isFinite(dy)) return 0;
  const mag = Math.abs(dy) - config.deadZone;
  return mag > 0 ? Math.sign(dy) * mag * config.sensitivity : 0;
}

function clampSlope(slope, limit) {
  return Math.max(-limit, Math.min(limit, slope));
}

function roundLive(slope) {
  const r = Number((Math.round(slope * 100) / 100).toFixed(2));
  return r === 0 ? 0 : r;
}

/** A fresh, reliable frame whose own pose is clearly an open hand (immediate release). */
function isClearOpenFrame(f, minQuality) {
  const cls = f.classification && typeof f.classification === 'object' ? f.classification : null;
  return Boolean(cls && f.isFresh !== false && RELEASE_POSES.has(cls.gesture) && frameQuality(f) >= minQuality);
}

/**
 * Advance by one Animate-mode frame.
 * @param {object} state
 * @param {object} frame - builderFrame (full gesture frame)
 * @param {{ running: boolean, slope: number, maxAbsSlope?: number }} ctx
 *   running: live control is accepted; slope: the CURRENT working slope (used at grab time)
 * @returns {{ state: object, actions: Array<object>, ui: object }}
 */
export function stepSlopeGestureController(state, frame, ctx = {}) {
  const prev = state && state.config ? state : createSlopeGestureController();
  const cfg = prev.config;
  const f = frame && typeof frame === 'object' ? frame : {};
  const ts = frameTimestamp(f, prev.lastTimestampMs);
  const aspect = Number.isFinite(f.frameAspect) && f.frameAspect > 0 ? f.frameAspect : DEFAULT_FRAME_ASPECT;
  const running = Boolean(ctx.running);
  const currentSlope = Number.isFinite(ctx.slope) ? ctx.slope : 0;
  const limit = Number.isFinite(ctx.maxAbsSlope) && ctx.maxAbsSlope > 0 ? Math.min(ctx.maxAbsSlope, cfg.maxAbsSlope) : cfg.maxAbsSlope;
  const s = { ...prev, lastTimestampMs: ts };
  const actions = [];
  if (s.phase === SLOPE_CONTROL_PHASES.RELEASED || s.phase === SLOPE_CONTROL_PHASES.LOST) {
    // transient phases stay visible until the next grab or a clear open hand re-arms
    if (s.pinchArm.armed) s.phase = SLOPE_CONTROL_PHASES.IDLE;
  }

  const endGrab = (phase, text) => {
    const slope = s.grab ? s.grab.slope : currentSlope;
    s.grab = null;
    s.phase = phase;
    if (text) actions.push(feedback(phase === SLOPE_CONTROL_PHASES.LOST ? 'error' : 'info', text.replace('{m}', fmt(slope))));
  };

  const beginGrab = (baseSlope) => {
    const anchor = extractHandAnchor(f.landmarks, 'pan', aspect);
    if (!anchor) return false;
    s.grab = {
      anchor: anchor.point,
      palmScale: anchor.palmScale,
      baseSlope,
      lastDy: 0,
      smoothedDy: 0,
      slope: baseSlope,
      suspendedSinceMs: null,
    };
    s.phase = SLOPE_CONTROL_PHASES.GRABBED;
    return true;
  };

  // 1. Hand loss: control ends at once, slope frozen
  if (!frameHasHand(f)) {
    if (s.grab) endGrab(SLOPE_CONTROL_PHASES.LOST, 'Tracking lost — slope frozen at m = {m}. Open your hand, then pinch to continue.');
    s.toggle = createHold();
  }

  // 2. Lifecycle events
  for (const evt of frameEvents(f)) {
    if (evt.type === GESTURE_EVENT_TYPES.GESTURE_END) {
      if (evt.gesture === GESTURE_TYPES.PINCH && s.grab && s.grab.suspendedSinceMs === null) {
        s.grab = { ...s.grab, suspendedSinceMs: ts }; // may be a dropout: wait for regrab window
      }
      if (evt.gesture === GESTURE_TYPES.FIST) s.toggle = createHold();
      continue;
    }
    if (isStartOf(evt, GESTURE_TYPES.PINCH)) {
      if (s.grab && s.grab.suspendedSinceMs !== null && ts - s.grab.suspendedSinceMs <= cfg.regrabWindowMs) {
        // Same grab continuing after a brief pinch dropout: re-anchor at the current slope
        if (!running || !isConfirmedPinchFrame(f, cfg.pinchMinQuality) || !beginGrab(s.grab.slope)) {
          endGrab(SLOPE_CONTROL_PHASES.RELEASED, null);
        }
        continue;
      }
      const wasArmed = s.pinchArm.armed;
      s.pinchArm = disarmPinch(); // every new grab consumes the arm
      if (s.grab) endGrab(SLOPE_CONTROL_PHASES.RELEASED, null);
      if (!wasArmed) {
        actions.push(feedback('info', 'Open your hand for a moment, then pinch to grab the line.'));
      } else if (!running) {
        actions.push(feedback('info', 'Start the animation first (Start button, Space, or hold a fist).'));
      } else if (!isConfirmedPinchFrame(f, cfg.pinchMinQuality)) {
        actions.push(feedback('error', 'Tracking is unsteady — open your hand and try again.'));
      } else if (beginGrab(clampSlope(currentSlope, limit))) {
        actions.push(feedback('success', 'Line grabbed — move your hand up or down to change the slope; open your hand to let go.'));
      }
    } else if (isStartOf(evt, GESTURE_TYPES.FIST) && !s.grab) {
      s.toggle = startHold(ts);
    }
  }

  // 3. Live control
  let displacement = 0;
  if (s.grab) {
    if (!running) {
      endGrab(SLOPE_CONTROL_PHASES.RELEASED, 'Paused — slope kept at m = {m}.');
    } else if (isClearOpenFrame(f, cfg.minQuality)) {
      endGrab(SLOPE_CONTROL_PHASES.RELEASED, 'Released — slope kept at m = {m}.');
    } else if (s.grab.suspendedSinceMs !== null) {
      if (ts - s.grab.suspendedSinceMs > cfg.regrabWindowMs) {
        endGrab(SLOPE_CONTROL_PHASES.RELEASED, 'Released — slope kept at m = {m}.');
      } else {
        s.phase = SLOPE_CONTROL_PHASES.HOLDING;
      }
    } else if (isConfirmedPinchFrame(f, cfg.pinchMinQuality) && f.activeGesture === GESTURE_TYPES.PINCH) {
      const anchor = extractHandAnchor(f.landmarks, 'pan', aspect);
      const g = s.grab;
      const dy = anchor ? (g.anchor.y - anchor.point.y) / g.palmScale : NaN;
      if (!Number.isFinite(dy) || Math.abs(dy - g.lastDy) > cfg.maxJumpPalms) {
        s.phase = SLOPE_CONTROL_PHASES.HOLDING; // glitch: ignore this frame
      } else {
        const smoothedDy = g.smoothedDy + cfg.smoothingAlpha * (dy - g.smoothedDy);
        const slope = roundLive(clampSlope(g.baseSlope + displacementToSlopeDelta(smoothedDy, cfg), limit));
        displacement = smoothedDy;
        s.grab = { ...g, lastDy: dy, smoothedDy, slope };
        s.phase = SLOPE_CONTROL_PHASES.GRABBED;
        if (slope !== g.slope) actions.push({ type: SLOPE_ACTIONS.SET_SLOPE, slope });
      }
    } else {
      s.phase = SLOPE_CONTROL_PHASES.HOLDING; // unclear / stale frame: freeze
    }
  }

  s.pinchArm = updatePinchArm(s.pinchArm, f, ts, cfg);

  // 4. Fist hold toggles start / pause / resume (never while grabbing)
  let toggleProgress = 0;
  if (!s.grab) {
    const t = stepHold(s.toggle, f, GESTURE_TYPES.FIST, ts, cfg.toggleHoldMs, cfg.minQuality);
    s.toggle = t.hold;
    toggleProgress = s.toggle.startMs !== null && !s.toggle.fired ? t.progress : 0;
    if (t.fire && ts >= s.cooldownUntilMs) {
      actions.push({ type: SLOPE_ACTIONS.TOGGLE });
      s.cooldownUntilMs = ts + cfg.cooldownMs;
    }
  } else {
    s.toggle = createHold();
  }

  const ui = {
    armed: s.pinchArm.armed,
    phase: s.phase,
    grabbed: Boolean(s.grab),
    displacement: s.grab ? displacement || s.grab.smoothedDy : 0,
    atLimit: Boolean(s.grab && Math.abs(s.grab.slope) >= limit),
    toggleProgress,
  };
  return { state: s, actions, ui };
}

export function slopeGestureUiKey(ui) {
  if (!ui) return 'none';
  return `${ui.armed ? 1 : 0}|${ui.phase}|${Math.round(Math.max(-1, Math.min(1, ui.displacement / 2)) * 10)}|${ui.atLimit ? 1 : 0}|${Math.round(ui.toggleProgress * 10)}`;
}

/** Live hand-control status line (GB4-C). */
export function describeHandControl(gestureUi, status) {
  if (status !== ANIMATION_STATUS.RUNNING) {
    return { key: 'off', text: 'Hand control is off — press Start (or hold a fist) to enable it.' };
  }
  const phase = gestureUi ? gestureUi.phase : SLOPE_CONTROL_PHASES.IDLE;
  if (phase === SLOPE_CONTROL_PHASES.GRABBED) {
    return {
      key: 'grabbed',
      text: gestureUi.atLimit
        ? 'Holding the line — slope limit reached.'
        : 'Holding the line — move your hand up or down; open your hand to let go.',
    };
  }
  if (phase === SLOPE_CONTROL_PHASES.HOLDING) return { key: 'holding', text: 'Holding — hand unclear, slope frozen.' };
  if (phase === SLOPE_CONTROL_PHASES.LOST) return { key: 'lost', text: 'Tracking lost — slope frozen. Show your open hand.' };
  if (phase === SLOPE_CONTROL_PHASES.RELEASED) return { key: 'released', text: 'Released — slope kept.' };
  return gestureUi && gestureUi.armed
    ? { key: 'ready', text: 'Ready — pinch to grab the line.' }
    : { key: 'arming', text: 'Open your hand for a moment to get ready.' };
}
