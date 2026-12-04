/**
 * AeroSolve — Gesture Math Studio (G1-C)
 * Integration Tests for Gesture Observer Coordinator & Tracking Pipeline Isolation
 */

import { describe, it, expect } from 'vitest';
import { GESTURE_TYPES } from '../services/gestureRecognition';
import {
  GESTURE_EVENT_TYPES,
  GESTURE_MACHINE_STATES,
  GESTURE_END_REASONS,
} from '../services/gestureStateMachine';
import {
  createGestureObserver,
  TRACKED_GESTURE_KEYS,
  createInitialGestureMonitorState,
  applyGestureEventsToMonitor,
} from '../services/gestureObserver';

function buildOpenPalm(originX = 0.5, originY = 0.72) {
  const p = (dx, dy) => ({ x: originX + dx, y: originY + dy, z: 0 });
  const lm = new Array(21);
  lm[0] = p(0, 0);
  lm[1] = p(-0.06, -0.04);
  lm[2] = p(-0.105, -0.09);
  lm[3] = p(-0.145, -0.135);
  lm[4] = p(-0.185, -0.175);
  lm[5] = p(-0.065, -0.165);
  lm[6] = p(-0.07, -0.23);
  lm[7] = p(-0.073, -0.27);
  lm[8] = p(-0.075, -0.31);
  lm[9] = p(-0.02, -0.18);
  lm[10] = p(-0.02, -0.245);
  lm[11] = p(-0.02, -0.285);
  lm[12] = p(-0.02, -0.325);
  lm[13] = p(0.025, -0.17);
  lm[14] = p(0.03, -0.235);
  lm[15] = p(0.033, -0.275);
  lm[16] = p(0.035, -0.315);
  lm[17] = p(0.07, -0.15);
  lm[18] = p(0.08, -0.215);
  lm[19] = p(0.086, -0.255);
  lm[20] = p(0.09, -0.295);
  return lm;
}

describe('G1-C: Gesture Observer Integration & Lifecycle Safety', () => {
  it('performs zero classification work when observer is disabled', () => {
    const observer = createGestureObserver({ enabled: false });
    const hand = buildOpenPalm();

    for (let i = 0; i < 5; i++) {
      const res = observer.processFrame({
        landmarks: hand,
        handedness: 'Right',
        isConfirmed: true,
        timestampMs: 100 + i * 33,
      });
      expect(res).toBeNull();
    }

    const snap = observer.getSnapshot();
    expect(snap.enabled).toBe(false);
    expect(snap.classificationCalls).toBe(0);
    expect(snap.status).toBe(GESTURE_MACHINE_STATES.IDLE);
  });

  it('ignores unconfirmed landmarks so F3.1 acquisition gate blocks spurious gestures', () => {
    const observer = createGestureObserver({ enabled: true });
    const hand = buildOpenPalm();

    for (let i = 0; i < 4; i++) {
      const res = observer.processFrame({
        landmarks: hand,
        handedness: 'Right',
        isConfirmed: false,
        timestampMs: 100 + i * 33,
      });
      expect(res.classification.gesture).toBe(GESTURE_TYPES.NO_HAND);
      expect(res.status).toBe(GESTURE_MACHINE_STATES.IDLE);
      expect(res.events).toEqual([]);
    }

    expect(observer.getSnapshot().classificationCalls).toBe(0);
  });

  it('routes confirmed landmarks to classifier and emits GESTURE_START, HOLD, and END events', () => {
    const observer = createGestureObserver({ enabled: true });
    const hand = buildOpenPalm();

    // 3 confirmation frames -> GESTURE_START
    const r1 = observer.processFrame({ landmarks: hand, handedness: 'Right', isConfirmed: true, timestampMs: 100 });
    const r2 = observer.processFrame({ landmarks: hand, handedness: 'Right', isConfirmed: true, timestampMs: 133 });
    const r3 = observer.processFrame({ landmarks: hand, handedness: 'Right', isConfirmed: true, timestampMs: 166 });

    expect(r1.events).toEqual([]);
    expect(r2.events).toEqual([]);
    expect(r3.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(r3.activeGesture).toBe(GESTURE_TYPES.OPEN_PALM);
    expect(r3.events).toHaveLength(1);
    expect(r3.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_START);
    expect(observer.getSnapshot().classificationCalls).toBe(3);

    // Hold beyond 100ms -> GESTURE_HOLD
    const rHold = observer.processFrame({ landmarks: hand, handedness: 'Right', isConfirmed: true, timestampMs: 270 });
    expect(rHold.events).toHaveLength(1);
    expect(rHold.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_HOLD);

    // Loss beyond 150ms -> GESTURE_END(HAND_LOST)
    observer.processFrame({ landmarks: null, isConfirmed: false, timestampMs: 300 });
    const rLost = observer.processFrame({ landmarks: null, isConfirmed: false, timestampMs: 460 });
    expect(rLost.status).toBe(GESTURE_MACHINE_STATES.LOST);
    expect(rLost.events).toHaveLength(1);
    expect(rLost.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_END);
    expect(rLost.events[0].reason).toBe(GESTURE_END_REASONS.HAND_LOST);
  });

  it('resets state cleanly and emits one GESTURE_END(DISABLED) when disabled while active', () => {
    const observer = createGestureObserver({ enabled: true });
    const hand = buildOpenPalm();

    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 100 });
    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 133 });
    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 166 });
    expect(observer.getSnapshot().status).toBe(GESTURE_MACHINE_STATES.ACTIVE);

    const disableSnap = observer.setEnabled(false, 250);
    expect(disableSnap.enabled).toBe(false);
    expect(disableSnap.status).toBe(GESTURE_MACHINE_STATES.IDLE);
    expect(disableSnap.activeGesture).toBeNull();
    expect(disableSnap.events).toHaveLength(1);
    expect(disableSnap.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_END);
    expect(disableSnap.events[0].reason).toBe(GESTURE_END_REASONS.DISABLED);

    // Repeated disable emits nothing
    const repeatDisable = observer.setEnabled(false, 300);
    expect(repeatDisable.events).toEqual([]);
  });

  it('cleans up gesture state on camera stop (reset HAND_LOST)', () => {
    const observer = createGestureObserver({ enabled: true });
    const hand = buildOpenPalm();

    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 100 });
    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 133 });
    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 166 });

    const stopSnap = observer.reset(GESTURE_END_REASONS.HAND_LOST, 300);
    expect(stopSnap.status).toBe(GESTURE_MACHINE_STATES.IDLE);
    expect(stopSnap.activeGesture).toBeNull();
    expect(stopSnap.classification).toBeNull();
    expect(stopSnap.events).toHaveLength(1);
    expect(stopSnap.events[0].reason).toBe(GESTURE_END_REASONS.HAND_LOST);
  });

  it('handles multiple enable/disable cycles cleanly without duplicate processing or stale state', () => {
    const observer = createGestureObserver({ enabled: false });
    const hand = buildOpenPalm();

    // Cycle 1: enable -> 2 frames (incomplete) -> disable
    observer.setEnabled(true, 100);
    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 110 });
    observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 143 });
    const d1 = observer.setEnabled(false, 176);
    expect(d1.events).toEqual([]); // Was only DETECTING, not ACTIVE

    // Cycle 2: re-enable -> must start fresh and require full 3 frames (not 1 frame!)
    observer.setEnabled(true, 200);
    const c2f1 = observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 210 });
    expect(c2f1.status).toBe(GESTURE_MACHINE_STATES.DETECTING);
    expect(c2f1.events).toEqual([]);

    const c2f2 = observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 243 });
    expect(c2f2.status).toBe(GESTURE_MACHINE_STATES.DETECTING);

    const c2f3 = observer.processFrame({ landmarks: hand, isConfirmed: true, timestampMs: 276 });
    expect(c2f3.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(c2f3.events).toHaveLength(1);
    expect(c2f3.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_START);
  });
});

describe('G1-D: Gesture Studio Monitor Event Aggregation', () => {
  it('initializes all five tracked gesture counters to zero with an empty event log', () => {
    const initial = createInitialGestureMonitorState();
    expect(TRACKED_GESTURE_KEYS).toEqual([
      GESTURE_TYPES.PINCH,
      GESTURE_TYPES.OPEN_PALM,
      GESTURE_TYPES.TWO_FINGERS,
      GESTURE_TYPES.THUMBS_UP,
      GESTURE_TYPES.FIST,
    ]);
    for (const key of TRACKED_GESTURE_KEYS) {
      expect(initial.counts[key]).toBe(0);
    }
    expect(initial.events).toEqual([]);
  });

  it('increments gesture counters once per GESTURE_START and never on GESTURE_HOLD or GESTURE_END', () => {
    let state = createInitialGestureMonitorState();

    state = applyGestureEventsToMonitor(state, [
      { type: GESTURE_EVENT_TYPES.GESTURE_START, gesture: GESTURE_TYPES.PINCH, timestampMs: 1000 },
    ]);
    expect(state.counts[GESTURE_TYPES.PINCH]).toBe(1);
    expect(state.events).toHaveLength(1);
    expect(state.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_START);

    // Hold events must NOT increment counters or clutter the start/end log
    state = applyGestureEventsToMonitor(state, [
      { type: GESTURE_EVENT_TYPES.GESTURE_HOLD, gesture: GESTURE_TYPES.PINCH, timestampMs: 1033 },
      { type: GESTURE_EVENT_TYPES.GESTURE_HOLD, gesture: GESTURE_TYPES.PINCH, timestampMs: 1066 },
    ]);
    expect(state.counts[GESTURE_TYPES.PINCH]).toBe(1);
    expect(state.events).toHaveLength(1);

    // End event is logged without incrementing count
    state = applyGestureEventsToMonitor(state, [
      {
        type: GESTURE_EVENT_TYPES.GESTURE_END,
        gesture: GESTURE_TYPES.PINCH,
        timestampMs: 1400,
        durationMs: 400,
        reason: GESTURE_END_REASONS.RELEASED,
      },
    ]);
    expect(state.counts[GESTURE_TYPES.PINCH]).toBe(1);
    expect(state.events).toHaveLength(2);
    expect(state.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_END);
    expect(state.events[0].durationMs).toBe(400);
    expect(state.events[1].type).toBe(GESTURE_EVENT_TYPES.GESTURE_START);
  });

  it('caps the event log at maxLogEntries while preserving newest events first', () => {
    let state = createInitialGestureMonitorState();
    for (let i = 0; i < 6; i += 1) {
      state = applyGestureEventsToMonitor(
        state,
        [{ type: GESTURE_EVENT_TYPES.GESTURE_START, gesture: GESTURE_TYPES.OPEN_PALM, timestampMs: 100 + i * 50 }],
        4
      );
    }
    expect(state.counts[GESTURE_TYPES.OPEN_PALM]).toBe(6);
    expect(state.events).toHaveLength(4);
    expect(state.events[0].timestampMs).toBe(350);
    expect(state.events[3].timestampMs).toBe(200);
  });
});
