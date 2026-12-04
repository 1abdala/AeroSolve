/**
 * AeroSolve — Gesture Math Studio (G1-B)
 * Comprehensive Unit Tests for Pure Temporal Gesture State Machine & Event Interface
 */

import { describe, it, expect } from 'vitest';
import { GESTURE_TYPES } from '../services/gestureRecognition';
import {
  GESTURE_MACHINE_STATES,
  GESTURE_EVENT_TYPES,
  GESTURE_END_REASONS,
  DEFAULT_STATE_MACHINE_CONFIG,
  createGestureStateMachine,
  stepGestureStateMachine,
  resetGestureStateMachine,
} from '../services/gestureStateMachine';

const pose = (gesture, confidence = 0.91, quality = 0.88, reason = null) => ({
  gesture,
  confidence,
  quality,
  handedness: null,
  metrics: null,
  reason,
});

describe('G1-B: Gesture State Machine — Initialization & Stabilization', () => {
  it('starts in IDLE state with no active gesture and default config', () => {
    const sm = createGestureStateMachine();
    expect(sm.status).toBe(GESTURE_MACHINE_STATES.IDLE);
    expect(sm.activeGesture).toBeNull();
    expect(sm.config).toEqual(DEFAULT_STATE_MACHINE_CONFIG);
  });

  it('rejects a 1-frame false positive without activating or emitting events', () => {
    let sm = createGestureStateMachine();
    let res = stepGestureStateMachine(sm, pose(GESTURE_TYPES.PINCH), 100);
    sm = res.state;
    expect(sm.status).toBe(GESTURE_MACHINE_STATES.DETECTING);
    expect(res.events).toEqual([]);

    res = stepGestureStateMachine(sm, pose(GESTURE_TYPES.NO_HAND, 0, 0), 133);
    expect(res.state.status).toBe(GESTURE_MACHINE_STATES.IDLE);
    expect(res.state.activeGesture).toBeNull();
    expect(res.events).toEqual([]);
  });

  it('rejects a 2-frame flicker when 3 confirmation frames are required', () => {
    let sm = createGestureStateMachine({ enterFrames: 3 });
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 100).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 133).state;
    expect(sm.status).toBe(GESTURE_MACHINE_STATES.DETECTING);
    expect(sm.candidateCount).toBe(2);

    const dropped = stepGestureStateMachine(sm, pose(GESTURE_TYPES.UNKNOWN, 0.4, 0.7), 166);
    expect(dropped.state.status).toBe(GESTURE_MACHINE_STATES.IDLE);
    expect(dropped.events).toEqual([]);
  });

  it('activates on the 3rd consecutive matching frame and emits exactly one GESTURE_START', () => {
    let sm = createGestureStateMachine();
    const r1 = stepGestureStateMachine(sm, pose(GESTURE_TYPES.TWO_FINGERS, 0.87, 0.92), 100);
    const r2 = stepGestureStateMachine(r1.state, pose(GESTURE_TYPES.TWO_FINGERS, 0.89, 0.93), 133);
    const r3 = stepGestureStateMachine(r2.state, pose(GESTURE_TYPES.TWO_FINGERS, 0.94, 0.95), 166);

    expect(r1.events).toEqual([]);
    expect(r2.events).toEqual([]);
    expect(r3.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(r3.state.activeGesture).toBe(GESTURE_TYPES.TWO_FINGERS);
    expect(r3.events).toHaveLength(1);
    expect(r3.events[0]).toEqual({
      type: GESTURE_EVENT_TYPES.GESTURE_START,
      gesture: GESTURE_TYPES.TWO_FINGERS,
      confidence: 0.94,
      quality: 0.95,
      timestampMs: 166,
    });
  });

  it('maintains stable ACTIVE state without repeating GESTURE_START and throttles GESTURE_HOLD', () => {
    let sm = createGestureStateMachine({ enterFrames: 3, holdEventIntervalMs: 100 });
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.FIST), 100).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.FIST), 133).state;
    const startRes = stepGestureStateMachine(sm, pose(GESTURE_TYPES.FIST), 166);
    sm = startRes.state;
    expect(startRes.events).toHaveLength(1);

    // Within 100ms hold interval -> no HOLD yet, no duplicate START
    const h1 = stepGestureStateMachine(sm, pose(GESTURE_TYPES.FIST), 200);
    expect(h1.events).toEqual([]);
    const h2 = stepGestureStateMachine(h1.state, pose(GESTURE_TYPES.FIST), 250);
    expect(h2.events).toEqual([]);

    // At >= 100ms since start (166 + 100 = 266) -> emits 1 GESTURE_HOLD
    const h3 = stepGestureStateMachine(h2.state, pose(GESTURE_TYPES.FIST, 0.9, 0.85), 266);
    expect(h3.events).toEqual([
      {
        type: GESTURE_EVENT_TYPES.GESTURE_HOLD,
        gesture: GESTURE_TYPES.FIST,
        durationMs: 100,
        confidence: 0.9,
        quality: 0.85,
        timestampMs: 266,
      },
    ]);
  });
});

describe('G1-B: Switching, UNKNOWN Exit, Grace Period & Reacquisition', () => {
  const activate = (gesture, startTs = 100) => {
    let sm = createGestureStateMachine();
    sm = stepGestureStateMachine(sm, pose(gesture), startTs).state;
    sm = stepGestureStateMachine(sm, pose(gesture), startTs + 33).state;
    return stepGestureStateMachine(sm, pose(gesture), startTs + 66).state;
  };

  it('requires switchFrames consecutive frames to switch from one active gesture to another', () => {
    let sm = activate(GESTURE_TYPES.OPEN_PALM, 100); // Active at 166

    // 1-2 frames of PINCH do not switch immediately
    const s1 = stepGestureStateMachine(sm, pose(GESTURE_TYPES.PINCH), 200);
    expect(s1.state.activeGesture).toBe(GESTURE_TYPES.OPEN_PALM);
    expect(s1.events).toEqual([]);

    const s2 = stepGestureStateMachine(s1.state, pose(GESTURE_TYPES.PINCH), 233);
    expect(s2.state.activeGesture).toBe(GESTURE_TYPES.OPEN_PALM);
    expect(s2.events).toEqual([]);

    // 3rd frame confirms switch: emits GESTURE_END(OPEN_PALM) + GESTURE_START(PINCH)
    const s3 = stepGestureStateMachine(s2.state, pose(GESTURE_TYPES.PINCH, 0.92, 0.9), 266);
    expect(s3.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(s3.state.activeGesture).toBe(GESTURE_TYPES.PINCH);
    expect(s3.events).toEqual([
      {
        type: GESTURE_EVENT_TYPES.GESTURE_END,
        gesture: GESTURE_TYPES.OPEN_PALM,
        durationMs: 100,
        reason: GESTURE_END_REASONS.POSE_CHANGED,
        timestampMs: 266,
      },
      {
        type: GESTURE_EVENT_TYPES.GESTURE_START,
        gesture: GESTURE_TYPES.PINCH,
        confidence: 0.92,
        quality: 0.9,
        timestampMs: 266,
      },
    ]);
  });

  it('tolerates brief UNKNOWN frames and emits exactly one GESTURE_END after exitFrames', () => {
    let sm = activate(GESTURE_TYPES.THUMBS_UP, 100); // Active at 166

    const u1 = stepGestureStateMachine(sm, pose(GESTURE_TYPES.UNKNOWN, 0.3, 0.7, 'AMBIGUOUS_POSE'), 200);
    const u2 = stepGestureStateMachine(u1.state, pose(GESTURE_TYPES.UNKNOWN, 0.3, 0.7, 'AMBIGUOUS_POSE'), 233);
    expect(u1.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(u2.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(u2.events).toEqual([]);

    // 3rd UNKNOWN triggers RELEASED + single GESTURE_END
    const u3 = stepGestureStateMachine(u2.state, pose(GESTURE_TYPES.UNKNOWN, 0.2, 0.3, 'LOW_GEOMETRY_QUALITY'), 266);
    expect(u3.state.status).toBe(GESTURE_MACHINE_STATES.RELEASED);
    expect(u3.state.activeGesture).toBeNull();
    expect(u3.events).toEqual([
      {
        type: GESTURE_EVENT_TYPES.GESTURE_END,
        gesture: GESTURE_TYPES.THUMBS_UP,
        durationMs: 100,
        reason: GESTURE_END_REASONS.LOW_CONFIDENCE,
        timestampMs: 266,
      },
    ]);

    // Subsequent UNKNOWN does not emit duplicate GESTURE_END
    const u4 = stepGestureStateMachine(u3.state, pose(GESTURE_TYPES.UNKNOWN, 0.3, 0.7), 300);
    expect(u4.events).toEqual([]);
  });

  it('allows a new confirmed gesture to activate normally after release', () => {
    let sm = activate(GESTURE_TYPES.FIST, 100);
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.UNKNOWN), 200).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.UNKNOWN), 233).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.UNKNOWN), 266).state;
    expect(sm.status).toBe(GESTURE_MACHINE_STATES.RELEASED);

    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 300).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 333).state;
    const act = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 366);
    expect(act.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(act.state.activeGesture).toBe(GESTURE_TYPES.OPEN_PALM);
    expect(act.events).toHaveLength(1);
    expect(act.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_START);
  });

  it('bridges brief hand loss within exact handLossGraceMs boundary (150ms) and ends at 151ms', () => {
    let sm = activate(GESTURE_TYPES.PINCH, 100); // Active at 166

    // First NO_HAND at t=200 (missingStart = 200, elapsed = 0 <= 150)
    const m1 = stepGestureStateMachine(sm, pose(GESTURE_TYPES.NO_HAND, 0, 0), 200);
    expect(m1.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(m1.events).toEqual([]);

    // Exact boundary: t = 350 -> elapsed = 150ms <= 150ms -> still within grace!
    const mBoundary = stepGestureStateMachine(m1.state, pose(GESTURE_TYPES.NO_HAND, 0, 0), 350);
    expect(mBoundary.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(mBoundary.events).toEqual([]);

    // Recover before exceeding grace
    const recovered = stepGestureStateMachine(mBoundary.state, pose(GESTURE_TYPES.PINCH), 360);
    expect(recovered.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(recovered.state.missingStartTimestampMs).toBeNull();
    expect(recovered.events.some((e) => e.type === GESTURE_EVENT_TYPES.GESTURE_END)).toBe(false);

    // Now lose hand beyond grace: first missed at 400, exceeded at 551 (elapsed = 151 > 150)
    const l1 = stepGestureStateMachine(recovered.state, pose(GESTURE_TYPES.NO_HAND, 0, 0), 400);
    const l2 = stepGestureStateMachine(l1.state, pose(GESTURE_TYPES.NO_HAND, 0, 0), 551);
    expect(l2.state.status).toBe(GESTURE_MACHINE_STATES.LOST);
    expect(l2.state.activeGesture).toBeNull();
    expect(l2.events).toEqual([
      {
        type: GESTURE_EVENT_TYPES.GESTURE_END,
        gesture: GESTURE_TYPES.PINCH,
        durationMs: 385,
        reason: GESTURE_END_REASONS.HAND_LOST,
        timestampMs: 551,
      },
    ]);

    // Subsequent NO_HAND frames in LOST must not emit duplicate GESTURE_END
    const l3 = stepGestureStateMachine(l2.state, pose(GESTURE_TYPES.NO_HAND, 0, 0), 600);
    expect(l3.state.status).toBe(GESTURE_MACHINE_STATES.LOST);
    expect(l3.events).toEqual([]);

    // Reacquisition after LOST restarts stabilization (requires 3 frames)
    const r1 = stepGestureStateMachine(l3.state, pose(GESTURE_TYPES.PINCH), 650);
    const r2 = stepGestureStateMachine(r1.state, pose(GESTURE_TYPES.PINCH), 683);
    expect(r2.state.status).toBe(GESTURE_MACHINE_STATES.DETECTING);
    const r3 = stepGestureStateMachine(r2.state, pose(GESTURE_TYPES.PINCH), 716);
    expect(r3.state.status).toBe(GESTURE_MACHINE_STATES.ACTIVE);
    expect(r3.events[0].type).toBe(GESTURE_EVENT_TYPES.GESTURE_START);
  });
});

describe('G1-B: Reset, Timestamp Safety, Determinism & Isolation', () => {
  it('emits exactly one GESTURE_END(DISABLED) when resetting an active machine, and none on repeated/inactive resets', () => {
    let sm = createGestureStateMachine();
    // Reset while IDLE -> no events
    const idleReset = resetGestureStateMachine(sm, GESTURE_END_REASONS.DISABLED, 100);
    expect(idleReset.events).toEqual([]);
    expect(idleReset.state.status).toBe(GESTURE_MACHINE_STATES.IDLE);

    // Activate PINCH
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.PINCH), 100).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.PINCH), 133).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.PINCH), 166).state;

    // Reset while ACTIVE -> 1 GESTURE_END
    const activeReset = resetGestureStateMachine(sm, GESTURE_END_REASONS.DISABLED, 250);
    expect(activeReset.state.status).toBe(GESTURE_MACHINE_STATES.IDLE);
    expect(activeReset.state.activeGesture).toBeNull();
    expect(activeReset.events).toEqual([
      {
        type: GESTURE_EVENT_TYPES.GESTURE_END,
        gesture: GESTURE_TYPES.PINCH,
        durationMs: 84,
        reason: GESTURE_END_REASONS.DISABLED,
        timestampMs: 250,
      },
    ]);

    // Repeated reset -> no duplicate end event
    const secondReset = resetGestureStateMachine(activeReset.state, GESTURE_END_REASONS.DISABLED, 300);
    expect(secondReset.events).toEqual([]);
  });

  it('handles invalid and backward timestamps without negative durations or duplicate events', () => {
    let sm = createGestureStateMachine({ holdEventIntervalMs: 100 });
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 100).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 133).state;
    sm = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 166).state;

    // Backward timestamp (50 < 166) and NaN timestamp -> clamped to 166
    const b1 = stepGestureStateMachine(sm, pose(GESTURE_TYPES.OPEN_PALM), 50);
    expect(b1.state.lastTimestampMs).toBe(166);
    expect(b1.events).toEqual([]);

    const b2 = stepGestureStateMachine(b1.state, pose(GESTURE_TYPES.OPEN_PALM), NaN);
    expect(b2.state.lastTimestampMs).toBe(166);
    expect(b2.events).toEqual([]);
  });

  it('is deterministic and keeps separate machine instances completely isolated', () => {
    const smA = createGestureStateMachine();
    const smB = createGestureStateMachine();

    const a1 = stepGestureStateMachine(smA, pose(GESTURE_TYPES.PINCH), 100);
    const a2 = stepGestureStateMachine(a1.state, pose(GESTURE_TYPES.PINCH), 133);

    const b1 = stepGestureStateMachine(smB, pose(GESTURE_TYPES.FIST), 100);

    expect(a2.state.candidateGesture).toBe(GESTURE_TYPES.PINCH);
    expect(b1.state.candidateGesture).toBe(GESTURE_TYPES.FIST);

    // Determinism check
    const replay1 = stepGestureStateMachine(smA, pose(GESTURE_TYPES.PINCH), 100);
    expect(replay1).toEqual(a1);
  });
});
