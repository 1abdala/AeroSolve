/**
 * Gesture Graph Builder — GB3-B: Hand Gesture Placement Controller
 *
 * Pure, frame-driven controller that turns the Builder copy of each gesture
 * frame (plus the GB3-A aim result) into construction commands:
 *
 *   PINCH START (armed)          -> PLACE the locked pre-pinch target
 *   THUMBS_UP held 400 ms        -> CONFIRM the previewed line
 *   FIST held 600 ms             -> UNDO the latest placement
 *
 * It never touches construction state itself: the caller applies PLACE /
 * CONFIRM / UNDO with the GB2 construction functions (the same ones the mouse
 * and buttons use). FEEDBACK actions explain rejected gestures.
 *
 * Safety:
 *  - One placement per pinch: START consumes the arm; re-arming needs an open,
 *    reliable hand for `rearmMs` (also after hand loss).
 *  - Placement uses the GB3-A lock (target frozen before the fingers closed)
 *    and is rejected for stale / low-quality frames or an unreliable aim.
 *  - Confirm / undo fire once per held pose, only if they START when there is
 *    something to confirm / undo.
 *  - A short cooldown after any command blocks a second command from the same
 *    hand movement.
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { GESTURE_EVENT_TYPES } from './gestureStateMachine';
import { AIM_STATUS, describeAim } from './handAiming';
import {
  createPinchArm,
  disarmPinch,
  updatePinchArm,
  createHold,
  startHold,
  stepHold,
  frameTimestamp,
  frameHasHand,
  isConfirmedPinchFrame,
  frameEvents,
  isStartOf,
} from './gestureArming';

export const BUILDER_ACTIONS = Object.freeze({
  PLACE: 'PLACE',
  CONFIRM: 'CONFIRM',
  UNDO: 'UNDO',
  FEEDBACK: 'FEEDBACK',
});

export const PLACEMENT_REJECTIONS = Object.freeze({
  COOLDOWN: 'COOLDOWN',
  NOT_ARMED: 'NOT_ARMED',
  TRACKING: 'TRACKING',
  PREVIEW_PENDING: 'PREVIEW_PENDING',
  NO_TARGET: 'NO_TARGET',
});

export const DEFAULT_BUILDER_GESTURE_CONFIG = Object.freeze({
  rearmMs: 150, // open hand needed before the next pinch can place
  confirmHoldMs: 400, // same thumbs-up hold as the G3 reset confirmation
  undoHoldMs: 600, // same fist hold as the G3 reset arming
  cooldownMs: 350, // no second command right after one
  minQuality: 0.6, // same per-frame quality bar as G3 movement (holds, arming)
  pinchMinQuality: 0.35, // pinch START frame: classifier geometry floor + PINCH label (see gestureArming)
});

function resolveConfig(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const out = { ...DEFAULT_BUILDER_GESTURE_CONFIG };
  for (const key of Object.keys(DEFAULT_BUILDER_GESTURE_CONFIG)) {
    const v = opts[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return out;
}

export function createBuilderGestureController(options) {
  return {
    config: resolveConfig(options),
    pinchArm: createPinchArm(),
    confirm: createHold(),
    undo: createHold(),
    cooldownUntilMs: 0,
    lastTimestampMs: 0,
  };
}

/** Clear all transient gesture state (mode switch, calibration, camera stop). */
export function resetBuilderGestureController(state) {
  return createBuilderGestureController(state && state.config ? state.config : undefined);
}

function feedback(level, text, reason) {
  return { type: BUILDER_ACTIONS.FEEDBACK, level, text, reason };
}

function rejectPlacement(s, frame, aim, ctx, ts) {
  const cfg = s.config;
  if (ts < s.cooldownUntilMs) {
    return feedback('info', 'Too fast — wait a moment, then pinch again.', PLACEMENT_REJECTIONS.COOLDOWN);
  }
  if (!s.pinchArm.armed) {
    return feedback('info', 'Open your hand first, then pinch to place a point.', PLACEMENT_REJECTIONS.NOT_ARMED);
  }
  if (!isConfirmedPinchFrame(frame, cfg.pinchMinQuality)) {
    return feedback('error', 'Tracking is unsteady — point not placed. Hold your hand still and try again.', PLACEMENT_REJECTIONS.TRACKING);
  }
  if (ctx.hasPreview) {
    return feedback(
      'info',
      'Both points are placed. Thumbs-up to confirm the line, or hold a fist to undo.',
      PLACEMENT_REJECTIONS.PREVIEW_PENDING
    );
  }
  if (!aim || aim.status !== AIM_STATUS.LOCKED || !aim.world) {
    const why = aim && aim.status !== AIM_STATUS.LOCKED ? describeAim(aim) : 'Aim with your open hand first.';
    return feedback('error', `Point not placed: ${why}`, PLACEMENT_REJECTIONS.NO_TARGET);
  }
  return null;
}

/**
 * Advance the controller by one Builder frame.
 *
 * @param {object} state
 * @param {object} frame - builderFrame from routeGestureFrame (full gesture frame)
 * @param {object | null} aim - GB3-A aim for the same frame (after stepAiming)
 * @param {{ pointCount: number, hasPreview: boolean }} ctx - current construction
 * @returns {{ state: object, actions: Array<object>, ui: object }}
 */
export function stepBuilderGestureController(state, frame, aim, ctx = {}) {
  const prev = state && state.config ? state : createBuilderGestureController();
  const cfg = prev.config;
  const f = frame && typeof frame === 'object' ? frame : {};
  const ts = frameTimestamp(f, prev.lastTimestampMs);
  const context = { pointCount: Number(ctx.pointCount) || 0, hasPreview: Boolean(ctx.hasPreview) };
  const s = { ...prev, lastTimestampMs: ts };
  const actions = [];

  // 1. Lifecycle events
  for (const evt of frameEvents(f)) {
    if (evt.type === GESTURE_EVENT_TYPES.GESTURE_END) {
      if (evt.gesture === GESTURE_TYPES.THUMBS_UP) s.confirm = createHold();
      if (evt.gesture === GESTURE_TYPES.FIST) s.undo = createHold();
      continue;
    }
    if (isStartOf(evt, GESTURE_TYPES.PINCH)) {
      const rejection = rejectPlacement(s, f, aim, context, ts);
      if (rejection) {
        actions.push(rejection);
      } else {
        actions.push({ type: BUILDER_ACTIONS.PLACE, world: { ...aim.world }, snapStep: aim.snapStep || 0 });
        s.cooldownUntilMs = ts + cfg.cooldownMs;
      }
      // Every pinch START consumes the arm, accepted or not: holding the pinch
      // (or re-detecting it after a dropout) can never place a point.
      s.pinchArm = disarmPinch();
    } else if (isStartOf(evt, GESTURE_TYPES.THUMBS_UP)) {
      if (context.hasPreview) s.confirm = startHold(ts);
      else {
        s.confirm = createHold();
        actions.push(feedback('info', 'Place two points before confirming with a thumbs-up.'));
      }
    } else if (isStartOf(evt, GESTURE_TYPES.FIST)) {
      if (context.pointCount > 0) s.undo = startHold(ts);
      else s.undo = createHold();
    }
  }

  // 2. Hand loss clears holds and the arm
  if (!frameHasHand(f)) {
    s.confirm = createHold();
    s.undo = createHold();
  }
  s.pinchArm = updatePinchArm(s.pinchArm, f, ts, cfg);

  // 3. Hold commands (at most one command per frame)
  const commandAllowed = ts >= s.cooldownUntilMs && !actions.some((a) => a.type !== BUILDER_ACTIONS.FEEDBACK);
  const c = stepHold(s.confirm, f, GESTURE_TYPES.THUMBS_UP, ts, cfg.confirmHoldMs, cfg.minQuality);
  s.confirm = c.hold;
  const u = stepHold(s.undo, f, GESTURE_TYPES.FIST, ts, cfg.undoHoldMs, cfg.minQuality);
  s.undo = u.hold;
  if (commandAllowed && c.fire && context.hasPreview) {
    actions.push({ type: BUILDER_ACTIONS.CONFIRM });
    s.cooldownUntilMs = ts + cfg.cooldownMs;
  } else if (commandAllowed && u.fire && context.pointCount > 0) {
    actions.push({ type: BUILDER_ACTIONS.UNDO });
    s.cooldownUntilMs = ts + cfg.cooldownMs;
  }
  // A hold that completed while blocked is already marked fired by stepHold,
  // so it can never fire later from the same held pose.

  const ui = {
    armed: s.pinchArm.armed,
    confirmProgress: s.confirm.startMs !== null && !s.confirm.fired ? c.progress : 0,
    undoProgress: s.undo.startMs !== null && !s.undo.fired ? u.progress : 0,
  };
  return { state: s, actions, ui };
}

/** Compact key for UI updates (progress in 10% buckets). */
export function builderGestureUiKey(ui) {
  if (!ui) return 'none';
  return `${ui.armed ? 1 : 0}|${Math.round(ui.confirmProgress * 10)}|${Math.round(ui.undoProgress * 10)}`;
}
