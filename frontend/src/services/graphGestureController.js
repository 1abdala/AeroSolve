/**
 * Gesture Math Studio — G3: Gesture-to-Graph Interaction Controller
 *
 * Pure, deterministic mapping from per-frame gesture data (G1 output delivered
 * by useHandTracking's onGestureFrame) to plain graph actions:
 *   { type: 'PAN', dxPx, dyPx } | { type: 'TRACE', dxPx } | { type: 'RESET' }
 * The graph engine (G2) never sees landmarks or gesture names.
 *
 * All interaction timing is in milliseconds taken from frame timestamps.
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { GESTURE_EVENT_TYPES } from './gestureStateMachine';
import { createMotionTracker, stepMotionTracker, extractHandAnchor, hasUsableLandmarks, toMirroredUnit, computePalmCenter, computePinchPoint, DEFAULT_FRAME_ASPECT } from './handMotion';

export const CONTROL_MODES = Object.freeze({
  IDLE: 'IDLE',
  PANNING: 'PANNING',
  DRAGGING: 'DRAGGING',
  SUSPENDED: 'SUSPENDED',
  RESET_PENDING: 'RESET_PENDING',
});

export const DEFAULT_CONTROLLER_CONFIG = Object.freeze({
  gainPxPerPalm: 240, // graph pixels per palm width of hand travel (at sensitivity 1)
  sensitivity: 1,
  minQuality: 0.6, // per-frame classifier quality required for movement
  resumeWindowMs: 1000, // time to resume an interaction after the hand is lost
  fistArmMs: 600, // fist hold that arms a reset request
  resetConfirmWindowMs: 5000, // time allowed to confirm an armed reset
  confirmHoldMs: 400, // thumbs-up hold that confirms
  resetCooldownMs: 1500, // no new reset request right after a reset
  noticeMs: 2000, // how long transient notices stay visible
  motion: {},
});

const CONTINUOUS_GESTURE_FOR_MODE = Object.freeze({
  [CONTROL_MODES.PANNING]: GESTURE_TYPES.TWO_FINGERS,
  [CONTROL_MODES.DRAGGING]: GESTURE_TYPES.PINCH,
});

const MODE_FOR_GESTURE = Object.freeze({
  [GESTURE_TYPES.TWO_FINGERS]: CONTROL_MODES.PANNING,
  [GESTURE_TYPES.PINCH]: CONTROL_MODES.DRAGGING,
});

function resolveConfig(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const out = { ...DEFAULT_CONTROLLER_CONFIG, motion: { ...(opts.motion || {}) } };
  for (const key of Object.keys(DEFAULT_CONTROLLER_CONFIG)) {
    if (key === 'motion') continue;
    const v = opts[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return out;
}

function initialInteractionState() {
  return {
    mode: CONTROL_MODES.IDLE,
    motion: createMotionTracker(),
    frozen: false,
    suspendedMode: null,
    suspendedUntilMs: null,
    fistStartMs: null,
    thumbStartMs: null,
    resetDeadlineMs: null,
  };
}

export function createGraphGestureController(options = {}) {
  return {
    config: resolveConfig(options),
    ...initialInteractionState(),
    cooldownUntilMs: 0,
    notice: null,
    lastTimestampMs: 0,
  };
}

/**
 * Return to a safe idle state (e.g. camera stopped, view left, monitor reset)
 * while keeping configuration.
 */
export function resetGraphGestureController(state) {
  const prev = state && state.config ? state : createGraphGestureController();
  return { ...prev, ...initialInteractionState(), notice: null };
}

/**
 * Update user-adjustable settings (sensitivity, motion overrides such as a
 * calibrated dead zone) without interrupting the current interaction.
 */
export function updateGraphGestureSettings(state, settings = {}) {
  const prev = state && state.config ? state : createGraphGestureController();
  const merged = {
    ...prev.config,
    ...settings,
    motion: { ...prev.config.motion, ...((settings && settings.motion) || {}) },
  };
  return { ...prev, config: resolveConfig(merged) };
}

function modeGesture(mode) {
  return CONTINUOUS_GESTURE_FOR_MODE[mode] || null;
}

function isContinuous(mode) {
  return mode === CONTROL_MODES.PANNING || mode === CONTROL_MODES.DRAGGING;
}

function setNotice(s, text, ts) {
  s.notice = { text, untilMs: ts + s.config.noticeMs };
}

function beginContinuous(s, mode) {
  s.mode = mode;
  s.motion = createMotionTracker();
  s.frozen = false;
  s.suspendedMode = null;
  s.suspendedUntilMs = null;
  s.resetDeadlineMs = null;
  s.thumbStartMs = null;
}

function toIdle(s) {
  s.mode = CONTROL_MODES.IDLE;
  s.motion = createMotionTracker();
  s.frozen = false;
  s.suspendedMode = null;
  s.suspendedUntilMs = null;
  s.resetDeadlineMs = null;
  s.thumbStartMs = null;
}

function suspend(s, ts) {
  s.suspendedMode = s.mode;
  s.mode = CONTROL_MODES.SUSPENDED;
  s.suspendedUntilMs = ts + s.config.resumeWindowMs;
  s.motion = createMotionTracker();
  s.frozen = true;
}

function handleStart(s, gesture, ts) {
  const targetMode = MODE_FOR_GESTURE[gesture];
  if (targetMode) {
    if (s.mode === CONTROL_MODES.RESET_PENDING) setNotice(s, 'Reset cancelled', ts);
    beginContinuous(s, targetMode);
    return;
  }
  if (gesture === GESTURE_TYPES.OPEN_PALM) {
    if (s.mode === CONTROL_MODES.RESET_PENDING) setNotice(s, 'Reset cancelled', ts);
    else if (isContinuous(s.mode) || s.mode === CONTROL_MODES.SUSPENDED) setNotice(s, 'Released', ts);
    toIdle(s);
    s.fistStartMs = null;
    return;
  }
  if (gesture === GESTURE_TYPES.FIST) {
    if (isContinuous(s.mode) || s.mode === CONTROL_MODES.SUSPENDED) toIdle(s);
    // Arming requires a fresh START after any cooldown, never a continuing hold
    s.fistStartMs = s.mode !== CONTROL_MODES.RESET_PENDING && ts >= s.cooldownUntilMs ? ts : null;
    return;
  }
  if (gesture === GESTURE_TYPES.THUMBS_UP) {
    if (isContinuous(s.mode) || s.mode === CONTROL_MODES.SUSPENDED) toIdle(s);
    // Confirmation only counts when the thumbs-up starts after the reset was armed
    s.thumbStartMs = s.mode === CONTROL_MODES.RESET_PENDING ? ts : null;
  }
}

function handleEnd(s, evt, batchHasStart, ts) {
  if (evt.gesture === GESTURE_TYPES.FIST) s.fistStartMs = null;
  if (evt.gesture === GESTURE_TYPES.THUMBS_UP) s.thumbStartMs = null;
  if (!isContinuous(s.mode) || evt.gesture !== modeGesture(s.mode)) return;

  if (evt.reason === 'DISABLED') {
    toIdle(s);
  } else if (batchHasStart) {
    // The following START decides what happens next (switch, release, ...)
    toIdle(s);
  } else {
    // Hand lost, low confidence or a brief unknown pose: keep the interaction
    // resumable instead of dropping it.
    suspend(s, ts);
  }
}

/**
 * Advance the controller by one frame.
 * @returns {{ state: object, actions: Array<object>, ui: object }}
 */
export function stepGraphGestureController(state, frame) {
  const prev = state && state.config ? state : createGraphGestureController();
  const s = { ...prev };
  const cfg = s.config;
  const actions = [];
  const f = frame && typeof frame === 'object' ? frame : {};
  const ts =
    Number.isFinite(f.timestampMs) && f.timestampMs >= prev.lastTimestampMs ? f.timestampMs : prev.lastTimestampMs;
  s.lastTimestampMs = ts;
  const events = (Array.isArray(f.events) ? f.events : []).filter((e) => e && typeof e === 'object');
  const batchHasStart = events.some((e) => e.type === GESTURE_EVENT_TYPES.GESTURE_START);

  // 1. Lifecycle events (in emission order: END before START on a switch)
  for (const evt of events) {
    if (evt.type === GESTURE_EVENT_TYPES.GESTURE_END) handleEnd(s, evt, batchHasStart, ts);
    else if (evt.type === GESTURE_EVENT_TYPES.GESTURE_START) handleStart(s, evt.gesture, ts);
  }

  // 2. Millisecond timers
  if (s.mode === CONTROL_MODES.SUSPENDED && ts > s.suspendedUntilMs) {
    toIdle(s);
    setNotice(s, 'Control released (hand lost)', ts);
  }

  if (
    s.fistStartMs !== null &&
    f.activeGesture === GESTURE_TYPES.FIST &&
    ts - s.fistStartMs >= cfg.fistArmMs &&
    s.mode === CONTROL_MODES.IDLE
  ) {
    s.mode = CONTROL_MODES.RESET_PENDING;
    s.resetDeadlineMs = ts + cfg.resetConfirmWindowMs;
    s.fistStartMs = null;
    s.thumbStartMs = null;
  }

  if (s.mode === CONTROL_MODES.RESET_PENDING) {
    if (
      s.thumbStartMs !== null &&
      f.activeGesture === GESTURE_TYPES.THUMBS_UP &&
      ts - s.thumbStartMs >= cfg.confirmHoldMs
    ) {
      actions.push({ type: 'RESET' });
      toIdle(s);
      s.cooldownUntilMs = ts + cfg.resetCooldownMs;
      setNotice(s, 'Graph reset', ts);
    } else if (ts > s.resetDeadlineMs) {
      toIdle(s);
      setNotice(s, 'Reset cancelled (timed out)', ts);
    }
  }

  // 3. Continuous movement — only from fresh, matching, good-quality frames
  const aspect = Number.isFinite(f.frameAspect) && f.frameAspect > 0 ? f.frameAspect : DEFAULT_FRAME_ASPECT;
  if (isContinuous(s.mode)) {
    const expected = modeGesture(s.mode);
    const cls = f.classification && typeof f.classification === 'object' ? f.classification : null;
    const quality = cls && Number.isFinite(cls.quality) ? cls.quality : 0;
    const anchor =
      f.isConfirmed !== false && f.isFresh !== false
        ? extractHandAnchor(f.landmarks, s.mode === CONTROL_MODES.DRAGGING ? 'drag' : 'pan', aspect)
        : null;
    const usable =
      anchor &&
      f.activeGesture === expected &&
      cls &&
      cls.gesture === expected &&
      quality >= cfg.minQuality;

    if (!usable) {
      // Freeze: no movement, and re-anchor on the next usable frame (no jump)
      s.frozen = true;
      s.motion = createMotionTracker();
    } else {
      s.frozen = false;
      const res = stepMotionTracker(s.motion, anchor.point, anchor.palmScale, ts, cfg.motion);
      s.motion = res.state;
      const gain = cfg.gainPxPerPalm * cfg.sensitivity;
      if (res.dx !== 0 || res.dy !== 0) {
        if (s.mode === CONTROL_MODES.PANNING) {
          actions.push({ type: 'PAN', dxPx: res.dx * gain, dyPx: res.dy * gain });
        } else {
          actions.push({ type: 'TRACE', dxPx: res.dx * gain });
        }
      }
    }
  }

  if (s.notice && ts > s.notice.untilMs) s.notice = null;

  return { state: s, actions, ui: buildUi(s, f, ts) };
}

const HINTS = Object.freeze({
  [CONTROL_MODES.IDLE]: '✌ Two fingers to pan · 🤏 Pinch to move the trace point · ✊ Hold a fist to reset',
  [CONTROL_MODES.PANNING]: 'Panning — open palm ✋ to release',
  [CONTROL_MODES.DRAGGING]: 'Moving the trace point — open palm ✋ to release',
  [CONTROL_MODES.SUSPENDED]: 'Hand lost — show the same gesture again to resume',
  [CONTROL_MODES.RESET_PENDING]: 'Reset the graph? Hold 👍 to confirm · ✋ to cancel',
});

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

function buildUi(s, f, ts) {
  const cfg = s.config;
  let cursor = null;
  if (hasUsableLandmarks(f.landmarks)) {
    const raw =
      s.mode === CONTROL_MODES.DRAGGING ? computePinchPoint(f.landmarks) : computePalmCenter(f.landmarks);
    cursor = toMirroredUnit(raw);
  }
  let cursorVariant = 'idle';
  if (isContinuous(s.mode)) cursorVariant = s.frozen ? 'frozen' : 'active';
  else if (s.mode === CONTROL_MODES.SUSPENDED) cursorVariant = 'frozen';

  const armProgress =
    s.fistStartMs !== null && f.activeGesture === GESTURE_TYPES.FIST
      ? clamp01((ts - s.fistStartMs) / cfg.fistArmMs)
      : 0;
  const confirmProgress =
    s.mode === CONTROL_MODES.RESET_PENDING && s.thumbStartMs !== null && f.activeGesture === GESTURE_TYPES.THUMBS_UP
      ? clamp01((ts - s.thumbStartMs) / cfg.confirmHoldMs)
      : 0;

  return {
    mode: s.mode,
    controlling: isContinuous(s.mode),
    suspendedMode: s.suspendedMode,
    gesture: f.activeGesture || null,
    frozen: s.frozen,
    cursor,
    cursorVariant,
    armProgress,
    confirmProgress,
    resetRemainingMs:
      s.mode === CONTROL_MODES.RESET_PENDING ? Math.max(0, s.resetDeadlineMs - ts) : 0,
    suspendedRemainingMs:
      s.mode === CONTROL_MODES.SUSPENDED ? Math.max(0, s.suspendedUntilMs - ts) : 0,
    notice: s.notice ? s.notice.text : null,
    hint: HINTS[s.mode],
  };
}

/**
 * Compact key of the UI fields that matter for rendering (cursor excluded,
 * timers bucketed) so callers can skip React updates when nothing changed.
 */
export function graphGestureUiKey(ui) {
  if (!ui) return '';
  return [
    ui.mode,
    ui.gesture,
    ui.frozen ? 1 : 0,
    Math.round(ui.armProgress * 10),
    Math.round(ui.confirmProgress * 10),
    Math.ceil(ui.resetRemainingMs / 1000),
    Math.ceil(ui.suspendedRemainingMs / 250),
    ui.notice || '',
  ].join('|');
}
