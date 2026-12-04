/**
 * Gesture Math Studio — G1-B: Pure Temporal Gesture State Machine & Event Interface
 *
 * Consumes per-frame outputs from classifyHandGesture() and produces stabilized
 * gesture lifecycle transitions and serializable events (GESTURE_START, GESTURE_HOLD,
 * GESTURE_END) without React hooks, timers, browser APIs, or global mutable state.
 */

import { GESTURE_TYPES } from './gestureRecognition';

export const GESTURE_MACHINE_STATES = Object.freeze({
  IDLE: 'IDLE',
  DETECTING: 'DETECTING',
  ACTIVE: 'ACTIVE',
  RELEASED: 'RELEASED',
  LOST: 'LOST',
});

export const GESTURE_EVENT_TYPES = Object.freeze({
  GESTURE_START: 'GESTURE_START',
  GESTURE_HOLD: 'GESTURE_HOLD',
  GESTURE_END: 'GESTURE_END',
});

export const GESTURE_END_REASONS = Object.freeze({
  POSE_CHANGED: 'POSE_CHANGED',
  HAND_LOST: 'HAND_LOST',
  LOW_CONFIDENCE: 'LOW_CONFIDENCE',
  DISABLED: 'DISABLED',
});

export const DEFAULT_STATE_MACHINE_CONFIG = Object.freeze({
  enterFrames: 3,
  switchFrames: 3,
  exitFrames: 3,
  handLossGraceMs: 150,
  holdEventIntervalMs: 100,
});

const RECOGNIZED_POSES = new Set([
  GESTURE_TYPES.PINCH,
  GESTURE_TYPES.OPEN_PALM,
  GESTURE_TYPES.TWO_FINGERS,
  GESTURE_TYPES.THUMBS_UP,
  GESTURE_TYPES.FIST,
]);

/**
 * Resolve and validate state machine configuration options.
 */
function resolveConfig(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const validInt = (val, fallback) =>
    typeof val === 'number' && Number.isFinite(val) && val >= 1 ? Math.floor(val) : fallback;
  const validNonNeg = (val, fallback) =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback;

  return Object.freeze({
    enterFrames: validInt(opts.enterFrames, DEFAULT_STATE_MACHINE_CONFIG.enterFrames),
    switchFrames: validInt(opts.switchFrames, DEFAULT_STATE_MACHINE_CONFIG.switchFrames),
    exitFrames: validInt(opts.exitFrames, DEFAULT_STATE_MACHINE_CONFIG.exitFrames),
    handLossGraceMs: validNonNeg(opts.handLossGraceMs, DEFAULT_STATE_MACHINE_CONFIG.handLossGraceMs),
    holdEventIntervalMs: validNonNeg(
      opts.holdEventIntervalMs,
      DEFAULT_STATE_MACHINE_CONFIG.holdEventIntervalMs
    ),
  });
}

/**
 * Sanitize timestamp to guarantee monotonic non-negative progression.
 */
function sanitizeTimestamp(lastTimestampMs, incomingTimestampMs) {
  const baseline =
    typeof lastTimestampMs === 'number' && Number.isFinite(lastTimestampMs) && lastTimestampMs >= 0
      ? lastTimestampMs
      : 0;

  if (
    typeof incomingTimestampMs !== 'number' ||
    !Number.isFinite(incomingTimestampMs) ||
    incomingTimestampMs < 0
  ) {
    return baseline;
  }

  return incomingTimestampMs < baseline ? baseline : incomingTimestampMs;
}

/**
 * Normalize external classification input safely.
 */
function normalizeClassification(classification) {
  if (!classification || typeof classification !== 'object') {
    return {
      gesture: GESTURE_TYPES.NO_HAND,
      confidence: 0,
      quality: 0,
      reason: 'INVALID_CLASSIFICATION',
    };
  }

  const gesture = typeof classification.gesture === 'string' ? classification.gesture : GESTURE_TYPES.UNKNOWN;
  const confidence =
    typeof classification.confidence === 'number' && Number.isFinite(classification.confidence)
      ? classification.confidence
      : 0;
  const quality =
    typeof classification.quality === 'number' && Number.isFinite(classification.quality)
      ? classification.quality
      : 0;
  const reason = typeof classification.reason === 'string' ? classification.reason : null;

  return { gesture, confidence, quality, reason };
}

/**
 * Create a new immutable initial state for the Gesture State Machine.
 *
 * @param {object} [options]
 * @returns {object}
 */
export function createGestureStateMachine(options = {}) {
  const config = resolveConfig(options);
  return {
    status: GESTURE_MACHINE_STATES.IDLE,
    activeGesture: null,
    activeStartTimestampMs: null,
    lastHoldTimestampMs: null,
    candidateGesture: null,
    candidateCount: 0,
    exitCount: 0,
    missingStartTimestampMs: null,
    lastTimestampMs: null,
    config,
  };
}

/**
 * Advance the gesture state machine by one classification frame.
 * Pure and deterministic: returns { state, events } without mutating inputs.
 *
 * @param {object} state - Current machine state from createGestureStateMachine()
 * @param {object} classification - Output from classifyHandGesture()
 * @param {number} timestampMs - Monotonic frame timestamp in milliseconds
 * @returns {{ state: object, events: Array<object> }}
 */
export function stepGestureStateMachine(state, classification, timestampMs) {
  const prev = state && typeof state === 'object' && state.config ? state : createGestureStateMachine();
  const config = prev.config;
  const safeTs = sanitizeTimestamp(prev.lastTimestampMs, timestampMs);
  const { gesture, confidence, quality, reason } = normalizeClassification(classification);

  const isNoHand = gesture === GESTURE_TYPES.NO_HAND;
  const isRecognizedPose = RECOGNIZED_POSES.has(gesture);
  const isUnknown = !isNoHand && !isRecognizedPose;

  // ---------------------------------------------------------------------------
  // 1. ACTIVE STATE: Maintain, throttle HOLD, or confirm switch / exit / loss
  // ---------------------------------------------------------------------------
  if (prev.status === GESTURE_MACHINE_STATES.ACTIVE && prev.activeGesture) {
    // 1A. Same gesture continues
    if (gesture === prev.activeGesture) {
      const events = [];
      let nextHoldTs = prev.lastHoldTimestampMs;

      if (safeTs - prev.lastHoldTimestampMs >= config.holdEventIntervalMs) {
        nextHoldTs = safeTs;
        events.push({
          type: GESTURE_EVENT_TYPES.GESTURE_HOLD,
          gesture: prev.activeGesture,
          durationMs: safeTs - prev.activeStartTimestampMs,
          confidence,
          quality,
          timestampMs: safeTs,
        });
      }

      return {
        state: {
          ...prev,
          lastHoldTimestampMs: nextHoldTs,
          candidateGesture: null,
          candidateCount: 0,
          exitCount: 0,
          missingStartTimestampMs: null,
          lastTimestampMs: safeTs,
        },
        events,
      };
    }

    // 1B. Different recognized pose: require switchFrames consecutive frames
    if (isRecognizedPose) {
      const nextCount = prev.candidateGesture === gesture ? prev.candidateCount + 1 : 1;

      if (nextCount >= config.switchFrames) {
        const events = [
          {
            type: GESTURE_EVENT_TYPES.GESTURE_END,
            gesture: prev.activeGesture,
            durationMs: safeTs - prev.activeStartTimestampMs,
            reason: GESTURE_END_REASONS.POSE_CHANGED,
            timestampMs: safeTs,
          },
          {
            type: GESTURE_EVENT_TYPES.GESTURE_START,
            gesture,
            confidence,
            quality,
            timestampMs: safeTs,
          },
        ];

        return {
          state: {
            ...prev,
            status: GESTURE_MACHINE_STATES.ACTIVE,
            activeGesture: gesture,
            activeStartTimestampMs: safeTs,
            lastHoldTimestampMs: safeTs,
            candidateGesture: null,
            candidateCount: 0,
            exitCount: 0,
            missingStartTimestampMs: null,
            lastTimestampMs: safeTs,
          },
          events,
        };
      }

      return {
        state: {
          ...prev,
          candidateGesture: gesture,
          candidateCount: nextCount,
          exitCount: 0,
          missingStartTimestampMs: null,
          lastTimestampMs: safeTs,
        },
        events: [],
      };
    }

    // 1C. UNKNOWN pose while active: require exitFrames consecutive frames
    if (isUnknown) {
      const nextExitCount = prev.exitCount + 1;

      if (nextExitCount >= config.exitFrames) {
        const endReason =
          reason === 'LOW_GEOMETRY_QUALITY' || reason === 'LOW_CONFIDENCE'
            ? GESTURE_END_REASONS.LOW_CONFIDENCE
            : GESTURE_END_REASONS.POSE_CHANGED;

        return {
          state: {
            ...prev,
            status: GESTURE_MACHINE_STATES.RELEASED,
            activeGesture: null,
            activeStartTimestampMs: null,
            lastHoldTimestampMs: null,
            candidateGesture: null,
            candidateCount: 0,
            exitCount: 0,
            missingStartTimestampMs: null,
            lastTimestampMs: safeTs,
          },
          events: [
            {
              type: GESTURE_EVENT_TYPES.GESTURE_END,
              gesture: prev.activeGesture,
              durationMs: safeTs - prev.activeStartTimestampMs,
              reason: endReason,
              timestampMs: safeTs,
            },
          ],
        };
      }

      return {
        state: {
          ...prev,
          candidateGesture: null,
          candidateCount: 0,
          exitCount: nextExitCount,
          missingStartTimestampMs: null,
          lastTimestampMs: safeTs,
        },
        events: [],
      };
    }

    // 1D. NO_HAND while active: bridge brief dropouts up to handLossGraceMs (inclusive)
    const missingStart =
      prev.missingStartTimestampMs !== null ? prev.missingStartTimestampMs : safeTs;
    const missingElapsed = safeTs - missingStart;

    if (missingElapsed <= config.handLossGraceMs) {
      return {
        state: {
          ...prev,
          candidateGesture: null,
          candidateCount: 0,
          exitCount: 0,
          missingStartTimestampMs: missingStart,
          lastTimestampMs: safeTs,
        },
        events: [],
      };
    }

    // Hand loss exceeded grace period -> LOST
    return {
      state: {
        ...prev,
        status: GESTURE_MACHINE_STATES.LOST,
        activeGesture: null,
        activeStartTimestampMs: null,
        lastHoldTimestampMs: null,
        candidateGesture: null,
        candidateCount: 0,
        exitCount: 0,
        missingStartTimestampMs: null,
        lastTimestampMs: safeTs,
      },
      events: [
        {
          type: GESTURE_EVENT_TYPES.GESTURE_END,
          gesture: prev.activeGesture,
          durationMs: safeTs - prev.activeStartTimestampMs,
          reason: GESTURE_END_REASONS.HAND_LOST,
          timestampMs: safeTs,
        },
      ],
    };
  }

  // ---------------------------------------------------------------------------
  // 2. INACTIVE STATES (IDLE, DETECTING, RELEASED, LOST)
  // ---------------------------------------------------------------------------
  if (isNoHand) {
    return {
      state: {
        ...prev,
        status:
          prev.status === GESTURE_MACHINE_STATES.LOST
            ? GESTURE_MACHINE_STATES.LOST
            : GESTURE_MACHINE_STATES.IDLE,
        activeGesture: null,
        activeStartTimestampMs: null,
        lastHoldTimestampMs: null,
        candidateGesture: null,
        candidateCount: 0,
        exitCount: 0,
        missingStartTimestampMs: null,
        lastTimestampMs: safeTs,
      },
      events: [],
    };
  }

  if (isUnknown) {
    return {
      state: {
        ...prev,
        status: GESTURE_MACHINE_STATES.IDLE,
        activeGesture: null,
        activeStartTimestampMs: null,
        lastHoldTimestampMs: null,
        candidateGesture: null,
        candidateCount: 0,
        exitCount: 0,
        missingStartTimestampMs: null,
        lastTimestampMs: safeTs,
      },
      events: [],
    };
  }

  // Recognized pose while inactive: accumulate enterFrames
  const nextCount = prev.candidateGesture === gesture ? prev.candidateCount + 1 : 1;

  if (nextCount >= config.enterFrames) {
    return {
      state: {
        ...prev,
        status: GESTURE_MACHINE_STATES.ACTIVE,
        activeGesture: gesture,
        activeStartTimestampMs: safeTs,
        lastHoldTimestampMs: safeTs,
        candidateGesture: null,
        candidateCount: 0,
        exitCount: 0,
        missingStartTimestampMs: null,
        lastTimestampMs: safeTs,
      },
      events: [
        {
          type: GESTURE_EVENT_TYPES.GESTURE_START,
          gesture,
          confidence,
          quality,
          timestampMs: safeTs,
        },
      ],
    };
  }

  return {
    state: {
      ...prev,
      status: GESTURE_MACHINE_STATES.DETECTING,
      activeGesture: null,
      activeStartTimestampMs: null,
      lastHoldTimestampMs: null,
      candidateGesture: gesture,
      candidateCount: nextCount,
      exitCount: 0,
      missingStartTimestampMs: null,
      lastTimestampMs: safeTs,
    },
    events: [],
  };
}

/**
 * Reset the gesture state machine safely.
 * Emits exactly one GESTURE_END if a gesture was ACTIVE; emits nothing if inactive.
 *
 * @param {object} state
 * @param {string} [reason='DISABLED']
 * @param {number} [timestampMs]
 * @returns {{ state: object, events: Array<object> }}
 */
export function resetGestureStateMachine(
  state,
  reason = GESTURE_END_REASONS.DISABLED,
  timestampMs = undefined
) {
  const prev = state && typeof state === 'object' && state.config ? state : createGestureStateMachine();
  const safeTs = sanitizeTimestamp(prev.lastTimestampMs, timestampMs);
  const cleanState = {
    ...createGestureStateMachine(prev.config),
    lastTimestampMs: safeTs,
  };

  if (prev.status === GESTURE_MACHINE_STATES.ACTIVE && prev.activeGesture) {
    return {
      state: cleanState,
      events: [
        {
          type: GESTURE_EVENT_TYPES.GESTURE_END,
          gesture: prev.activeGesture,
          durationMs: safeTs - prev.activeStartTimestampMs,
          reason,
          timestampMs: safeTs,
        },
      ],
    };
  }

  return {
    state: cleanState,
    events: [],
  };
}
