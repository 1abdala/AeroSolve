/**
 * Hands-free Math Workspace — gesture controller (pure)
 *
 * Turns G1 gesture frames (classifier + state machine output, as delivered by
 * useHandTracking's onGestureFrame) into ONE-SHOT workspace actions, according
 * to the stage table in workspaceGestureMap.js. It never touches the session
 * state itself: the caller applies the actions with handsFreeSession.js.
 *
 * Safety rules
 *  - Pinch confirm: only while a preview is shown, the preview has been visible
 *    for minPreviewMs, the pinch arm was set by an open hand AFTER the preview
 *    appeared (so the pinch that ended the stroke can never confirm it), and the
 *    pinch START frame is a fresh, classifier-labelled PINCH. Every pinch START
 *    consumes the arm: a held pinch acts once.
 *  - Holds (fist / two fingers / thumbs-up) fire once per pose START, only when
 *    their context was true at the START and stays true; a pose that was already
 *    held when its context appeared never fires.
 *  - Cooldown between actions; stale / no-hand frames never act.
 *  - After a pinch-triggered action the writing lock stays on until a clear open
 *    hand is seen for writingRearmMs, so the confirming pinch cannot start ink.
 *  - Hand loss resets holds and the arm (and closes the palette after a delay);
 *    it never touches the expression, the answer or the preview.
 */

import { GESTURE_TYPES } from './gestureRecognition';
import { GESTURE_EVENT_TYPES } from './gestureStateMachine';
import { computePalmCenter, toMirroredUnit, hasUsableLandmarks } from './handMotion';
import {
  createPinchArm,
  disarmPinch,
  updatePinchArm,
  startHold,
  stepHold,
  frameTimestamp,
  frameHasHand,
  isReliableFrame,
  isConfirmedPinchFrame,
  frameEvents,
} from './gestureArming';
import {
  HANDS_FREE_STAGES as STAGES,
  HOLD_RULES,
  WORKSPACE_ACTIONS as A,
  WORKSPACE_GESTURE_CONFIG,
  PALETTE_BY_STAGE,
} from './workspaceGestureMap';

const COMMAND_POSES = new Set([GESTURE_TYPES.FIST, GESTURE_TYPES.THUMBS_UP, GESTURE_TYPES.TWO_FINGERS]);

function resolveConfig(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const out = { ...WORKSPACE_GESTURE_CONFIG };
  for (const key of Object.keys(WORKSPACE_GESTURE_CONFIG)) {
    const v = opts[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return out;
}

function closedPalette() {
  return { open: false, index: 0, openPalmSinceMs: null, lostSinceMs: null };
}

export function createWorkspaceGestureController(options) {
  return {
    config: resolveConfig(options),
    pinchArm: createPinchArm(),
    previewId: null, // id of the preview currently shown (as last seen)
    previewSeenAtMs: null,
    activeHold: null, // { rule, hold }
    palette: closedPalette(),
    cooldownUntilMs: 0,
    writingLock: false, // set after a pinch-triggered action until an open hand re-arms writing
    writingOpenSinceMs: null,
    lastTimestampMs: 0,
  };
}

export function resetWorkspaceGestureController(state) {
  return createWorkspaceGestureController(state && state.config ? state.config : undefined);
}

function feedback(level, text) {
  return { type: A.FEEDBACK, level, text };
}

/** Context predicates named in HOLD_RULES.when. */
export function contextMatches(when, ctx, paletteOpen) {
  const building = ctx.stage === STAGES.EXPRESSION || ctx.stage === STAGES.ANSWER;
  const idle = building && !ctx.preview && !paletteOpen;
  switch (when) {
    case 'preview':
      return building && Boolean(ctx.preview) && !paletteOpen;
    case 'idleBuilding':
      return idle;
    case 'idleExpression':
      return idle && ctx.stage === STAGES.EXPRESSION;
    case 'idleAnswer':
      return idle && ctx.stage === STAGES.ANSWER;
    case 'correct':
      return ctx.stage === STAGES.CORRECT;
    case 'incorrect':
      return ctx.stage === STAGES.INCORRECT;
    default:
      return false;
  }
}

/** The hold rule a pose START would begin in this context (first match wins), or null. */
export function ruleFor(pose, ctx, paletteOpen) {
  return HOLD_RULES.find((r) => r.pose === pose && contextMatches(r.when, ctx, paletteOpen)) || null;
}

/** Palm-centre x (mirrored, as the student sees it) mapped over the central region to [0, 1]. */
function paletteUnit(frame, region) {
  if (!hasUsableLandmarks(frame.landmarks)) return null;
  const x = toMirroredUnit(computePalmCenter(frame.landmarks)).x;
  const margin = (1 - region) / 2;
  return Math.max(0, Math.min(1, (x - margin) / Math.max(1e-6, region)));
}

/** Highlight index with hysteresis: switch only when clearly inside another item. */
export function selectPaletteIndex(unit, current, count, hysteresis = WORKSPACE_GESTURE_CONFIG.paletteHysteresis) {
  if (count <= 0 || unit === null || !Number.isFinite(unit)) return current;
  const width = 1 / count;
  const raw = Math.min(count - 1, Math.floor(unit * count));
  if (current === null || current < 0 || current >= count) return raw;
  if (raw === current) return current;
  const lo = current * width - hysteresis * width;
  const hi = (current + 1) * width + hysteresis * width;
  return unit < lo || unit > hi ? raw : current;
}

/**
 * Advance by one workspace frame.
 * @param {object} state
 * @param {object} frame - gesture frame from useHandTracking (workspace view)
 * @param {{ stage: string, preview: null | { id: string, confirmable: boolean } }} ctx
 * @returns {{ state: object, actions: Array<object>, ui: object }}
 */
export function stepWorkspaceGestureController(state, frame, ctx = {}) {
  const prev = state && state.config ? state : createWorkspaceGestureController();
  const cfg = prev.config;
  const f = frame && typeof frame === 'object' ? frame : {};
  const c = { stage: ctx.stage || STAGES.EXPRESSION, preview: ctx.preview || null };
  const ts = frameTimestamp(f, prev.lastTimestampMs);
  const s = { ...prev, lastTimestampMs: ts, palette: { ...prev.palette } };
  const actions = [];
  const items = PALETTE_BY_STAGE[c.stage] || [];
  const hand = frameHasHand(f);

  const act = (action) => {
    actions.push(action);
    s.cooldownUntilMs = ts + cfg.cooldownMs;
  };
  const closePalette = (reason) => {
    if (!s.palette.open) return;
    s.palette = closedPalette();
    actions.push({ type: A.CLOSE_PALETTE, reason });
  };

  // 0. Preview bookkeeping: a new preview re-requires an arm made after it appeared
  const pid = c.preview ? c.preview.id : null;
  if (pid !== s.previewId) {
    s.previewId = pid;
    s.previewSeenAtMs = pid ? ts : null;
    if (pid) s.pinchArm = disarmPinch();
  }

  // 1. Context changes close the palette / cancel holds whose context is gone
  if (s.palette.open && (c.preview || items.length === 0)) closePalette('context');
  if (s.activeHold && !contextMatches(s.activeHold.rule.when, c, s.palette.open)) s.activeHold = null;

  // 2. Hand loss: reset holds and the arm, never the student's work
  if (!hand) {
    s.activeHold = null;
    s.pinchArm = createPinchArm();
    s.writingOpenSinceMs = null;
    if (s.palette.open) {
      if (s.palette.lostSinceMs === null) s.palette.lostSinceMs = ts;
      else if (ts - s.palette.lostSinceMs >= cfg.paletteCloseLostMs) closePalette('hand-lost');
    }
  } else if (s.palette.open) {
    s.palette.lostSinceMs = null;
  }

  // 3. Lifecycle events
  for (const evt of frameEvents(f)) {
    if (evt.type === GESTURE_EVENT_TYPES.GESTURE_END) {
      if (s.activeHold && s.activeHold.rule.pose === evt.gesture) s.activeHold = null;
      continue;
    }
    if (evt.type !== GESTURE_EVENT_TYPES.GESTURE_START) continue;

    if (evt.gesture === GESTURE_TYPES.PINCH) {
      const armed = s.pinchArm.armed;
      s.pinchArm = disarmPinch(); // every pinch START consumes the arm
      const cooling = ts < s.cooldownUntilMs;
      if (s.palette.open) {
        if (!armed) actions.push(feedback('info', 'Open your hand for a moment, then pinch to choose.'));
        else if (cooling) actions.push(feedback('info', 'Too fast — pinch again.'));
        else if (!isConfirmedPinchFrame(f, cfg.pinchMinQuality)) actions.push(feedback('error', 'Hand unclear — nothing inserted. Try again.'));
        else {
          const itemId = items[s.palette.index];
          s.palette = closedPalette();
          act({ type: A.INSERT_ITEM, itemId, source: 'palette' });
          s.writingLock = true;
        }
      } else if (c.preview) {
        if (!armed) actions.push(feedback('info', 'Open your hand, then pinch to confirm the digit.'));
        else if (ts - s.previewSeenAtMs < cfg.minPreviewMs) actions.push(feedback('info', 'Check the digit first, then pinch.'));
        else if (!c.preview.confirmable) actions.push(feedback('error', 'Low confidence — hold a fist to discard it, then write the digit again.'));
        else if (cooling) actions.push(feedback('info', 'Too fast — pinch again.'));
        else if (!isConfirmedPinchFrame(f, cfg.pinchMinQuality)) actions.push(feedback('error', 'Hand unclear — digit not added. Try again.'));
        else {
          act({ type: A.CONFIRM_PREVIEW, previewId: c.preview.id });
          s.writingLock = true;
        }
      }
      // otherwise: a writing pinch (air-writing owns it)
      continue;
    }

    if (COMMAND_POSES.has(evt.gesture)) {
      const rule = ruleFor(evt.gesture, c, s.palette.open);
      s.activeHold = rule ? { rule, hold: startHold(ts) } : null;
    }
  }

  // 4. Hold progress (fires once; waits out the cooldown)
  let holdUi = null;
  if (s.activeHold && hand) {
    const { rule } = s.activeHold;
    if (ts >= s.cooldownUntilMs) {
      const r = stepHold(s.activeHold.hold, f, rule.pose, ts, rule.holdMs, cfg.minQuality);
      if (r.hold.startMs === null) {
        s.activeHold = null;
      } else {
        s.activeHold = { rule, hold: r.hold };
        holdUi = { action: rule.action, itemId: rule.itemId || null, hint: rule.hint, progress: r.progress };
        if (r.fire) {
          if (rule.action === A.OPEN_PALETTE) {
            const unit = paletteUnit(f, cfg.paletteRegion);
            s.palette = { ...closedPalette(), open: true, index: selectPaletteIndex(unit, null, items.length, cfg.paletteHysteresis) };
            actions.push({ type: A.OPEN_PALETTE }); // not a committing action: no cooldown before the choice
          } else if (rule.action === A.INSERT_ITEM) {
            act({ type: A.INSERT_ITEM, itemId: rule.itemId, source: 'shortcut' });
          } else if (rule.action === A.DISCARD_PREVIEW) {
            act({ type: A.DISCARD_PREVIEW, previewId: c.preview ? c.preview.id : null });
          } else {
            act({ type: rule.action });
          }
        }
      }
    } else {
      holdUi = { action: rule.action, itemId: rule.itemId || null, hint: rule.hint, progress: 0 };
    }
  }

  // 5. Palette: selection follows the hand on non-pinch frames; open palm held closes it
  if (s.palette.open && hand && f.isFresh !== false) {
    const cls = f.classification && typeof f.classification === 'object' ? f.classification : null;
    const pinching = f.activeGesture === GESTURE_TYPES.PINCH || (cls && cls.gesture === GESTURE_TYPES.PINCH);
    if (!pinching && isReliableFrame(f, cfg.minQuality)) {
      s.palette.index = selectPaletteIndex(paletteUnit(f, cfg.paletteRegion), s.palette.index, items.length, cfg.paletteHysteresis);
    }
    const openPalm = cls && cls.gesture === GESTURE_TYPES.OPEN_PALM && isReliableFrame(f, cfg.minQuality);
    if (openPalm) {
      if (s.palette.openPalmSinceMs === null) s.palette.openPalmSinceMs = ts;
      else if (ts - s.palette.openPalmSinceMs >= cfg.paletteCloseOpenMs) closePalette('open-palm');
    } else {
      s.palette.openPalmSinceMs = null;
    }
  }

  // 6. Pinch arm (after events) and the writing re-arm lock
  s.pinchArm = updatePinchArm(s.pinchArm, f, ts, cfg);
  if (s.writingLock) {
    const cls = f.classification && typeof f.classification === 'object' ? f.classification : null;
    const openHand = hand && cls && cls.gesture === GESTURE_TYPES.OPEN_PALM && isReliableFrame(f, cfg.minQuality);
    if (openHand && f.activeGesture !== GESTURE_TYPES.PINCH) {
      if (s.writingOpenSinceMs === null) s.writingOpenSinceMs = ts;
      if (ts - s.writingOpenSinceMs >= cfg.writingRearmMs) {
        s.writingLock = false;
        s.writingOpenSinceMs = null;
      }
    } else if (hand) {
      s.writingOpenSinceMs = null;
    }
  }

  const ui = {
    handPresent: hand,
    armed: s.pinchArm.armed,
    previewReady: Boolean(c.preview && s.previewSeenAtMs !== null && ts - s.previewSeenAtMs >= cfg.minPreviewMs),
    palette: { open: s.palette.open, items, index: s.palette.index },
    hold: holdUi,
    writingLocked: s.writingLock,
    commandPose: hand && COMMAND_POSES.has(f.activeGesture),
  };
  return { state: s, actions, ui };
}

/** Compact key so React state only updates when something visible changes. */
export function workspaceGestureUiKey(ui) {
  if (!ui) return 'none';
  const h = ui.hold ? `${ui.hold.action}:${Math.round(ui.hold.progress * 10)}` : '-';
  return [
    ui.handPresent ? 1 : 0,
    ui.armed ? 1 : 0,
    ui.previewReady ? 1 : 0,
    ui.palette.open ? `p${ui.palette.index}` : '-',
    h,
    ui.writingLocked ? 1 : 0,
    ui.commandPose ? 1 : 0,
  ].join('|');
}

/**
 * Where a gesture frame from the hand-tracking hook goes. Studio frames go to the
 * graph controllers; workspace frames go to this controller only in hands-free
 * mode; everything else is dropped.
 * @returns {'studio'|'handsfree'|'none'}
 */
export function gestureFrameTarget(activeView, workspaceMode) {
  if (activeView === 'studio') return 'studio';
  if (activeView === 'workspace' && workspaceMode === 'handsfree') return 'handsfree';
  return 'none';
}

/**
 * Air-writing is allowed in hands-free mode only when nothing else owns the
 * pinch: the stage takes digits, no preview is waiting, the palette is closed,
 * a confirm/insert pinch has been released, and no command pose is held.
 */
export function handsFreeWritingAllowed({ stage, previewShowing, gestureUi }) {
  const stageTakesDigits = stage === STAGES.EXPRESSION || stage === STAGES.ANSWER;
  if (!stageTakesDigits || previewShowing) return false;
  if (!gestureUi) return true;
  return !(gestureUi.palette.open || gestureUi.writingLocked || gestureUi.commandPose);
}

/** Options for useHandTracking derived from the view and hands-free state. */
export function handTrackingModeOptions({ activeView, workspaceMode, writingAllowed }) {
  const target = gestureFrameTarget(activeView, workspaceMode);
  return {
    enableGestureRecognition: target !== 'none',
    pauseAirWriting: target === 'studio' || (target === 'handsfree' && !writingAllowed),
  };
}
