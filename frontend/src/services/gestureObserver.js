/**
 * Gesture Math Studio — G1-C: Gesture Observer Coordinator
 *
 * Bridges confirmed, smoothed 21-point landmarks from useHandTracking
 * into the G1-A classifier and G1-B state machine.
 *
 * Isolation guarantees:
 * - Zero classification work when disabled.
 * - Unconfirmed landmarks never trigger gesture classification or activation.
 * - Clean state machine reset on disable, camera stop, or unmount.
 */

import { classifyHandGesture, GESTURE_TYPES } from './gestureRecognition';
import {
  createGestureStateMachine,
  stepGestureStateMachine,
  resetGestureStateMachine,
  GESTURE_MACHINE_STATES,
  GESTURE_END_REASONS,
} from './gestureStateMachine';

const UNCONFIRMED_CLASSIFICATION = Object.freeze({
  gesture: GESTURE_TYPES.NO_HAND,
  confidence: 0,
  quality: 0,
  handedness: null,
  metrics: null,
  reason: 'UNCONFIRMED_HAND',
});

/**
 * Create an isolated, non-React gesture observer instance.
 *
 * @param {object} [options]
 * @param {boolean} [options.enabled=false]
 * @param {object} [options.classifierOptions]
 * @param {object} [options.stateMachineOptions]
 */
export function createGestureObserver(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  let enabled = Boolean(opts.enabled);
  const classifierOptions = opts.classifierOptions || {};
  const stateMachineOptions = opts.stateMachineOptions || {};

  let machineState = createGestureStateMachine(stateMachineOptions);
  let latestClassification = null;
  let classificationCalls = 0;

  const getSnapshot = (events = []) => ({
    enabled,
    status: machineState.status,
    activeGesture: machineState.activeGesture,
    candidateGesture: machineState.candidateGesture,
    candidateCount: machineState.candidateCount,
    classification: latestClassification,
    events,
    classificationCalls,
  });

  return {
    isEnabled() {
      return enabled;
    },

    getSnapshot() {
      return getSnapshot([]);
    },

    /**
     * Enable or disable gesture observation.
     * Disabling resets the state machine cleanly and returns any GESTURE_END event.
     */
    setEnabled(nextEnabled, timestampMs = 0) {
      const target = Boolean(nextEnabled);
      if (target === enabled) {
        return getSnapshot([]);
      }

      enabled = target;
      if (!enabled) {
        const resetRes = resetGestureStateMachine(
          machineState,
          GESTURE_END_REASONS.DISABLED,
          timestampMs
        );
        machineState = resetRes.state;
        latestClassification = null;
        return getSnapshot(resetRes.events);
      }

      // Fresh state when enabling
      machineState = createGestureStateMachine(stateMachineOptions);
      latestClassification = null;
      return getSnapshot([]);
    },

    /**
     * Process one tracking frame.
     * Returns null immediately when disabled (zero classification work).
     */
    processFrame({ landmarks = null, handedness = null, isConfirmed = false, timestampMs = 0 } = {}) {
      if (!enabled) {
        return null;
      }

      const prevStatus = machineState.status;
      const prevActive = machineState.activeGesture;
      const prevCandidate = machineState.candidateGesture;
      const prevCandidateCount = machineState.candidateCount;

      let classification;
      if (!isConfirmed || !landmarks) {
        classification = UNCONFIRMED_CLASSIFICATION;
      } else {
        classificationCalls += 1;
        classification = classifyHandGesture(landmarks, {
          ...classifierOptions,
          handedness: handedness || null,
        });
      }

      latestClassification = classification;
      const stepRes = stepGestureStateMachine(machineState, classification, timestampMs);
      machineState = stepRes.state;

      const stateChanged =
        machineState.status !== prevStatus ||
        machineState.activeGesture !== prevActive ||
        machineState.candidateGesture !== prevCandidate ||
        machineState.candidateCount !== prevCandidateCount ||
        stepRes.events.length > 0;

      return {
        ...getSnapshot(stepRes.events),
        stateChanged,
      };
    },

    /**
     * Reset the observer (e.g., on camera stop or unmount).
     */
    reset(reason = GESTURE_END_REASONS.DISABLED, timestampMs = 0) {
      const resetRes = resetGestureStateMachine(machineState, reason, timestampMs);
      machineState = resetRes.state;
      latestClassification = null;
      return getSnapshot(resetRes.events);
    },
  };
}

export { GESTURE_MACHINE_STATES, GESTURE_END_REASONS };

export const TRACKED_GESTURE_KEYS = Object.freeze([
  GESTURE_TYPES.PINCH,
  GESTURE_TYPES.OPEN_PALM,
  GESTURE_TYPES.TWO_FINGERS,
  GESTURE_TYPES.THUMBS_UP,
  GESTURE_TYPES.FIST,
]);

/**
 * Create initial counter & event log state for Gesture Studio Monitor.
 */
export function createInitialGestureMonitorState() {
  return {
    counts: {
      [GESTURE_TYPES.PINCH]: 0,
      [GESTURE_TYPES.OPEN_PALM]: 0,
      [GESTURE_TYPES.TWO_FINGERS]: 0,
      [GESTURE_TYPES.THUMBS_UP]: 0,
      [GESTURE_TYPES.FIST]: 0,
    },
    events: [],
  };
}

/**
 * Pure reducer applying emitted state-machine events to monitor counters and log.
 * Increments counters strictly once per GESTURE_START (never on GESTURE_HOLD).
 * Logs GESTURE_START and GESTURE_END events cleanly.
 */
export function applyGestureEventsToMonitor(prevState, incomingEvents = [], maxLogEntries = 25) {
  const base = prevState || createInitialGestureMonitorState();
  if (!Array.isArray(incomingEvents) || incomingEvents.length === 0) {
    return base;
  }

  let nextCounts = null;
  const newLogEntries = [];

  for (const evt of incomingEvents) {
    if (!evt || typeof evt !== 'object') continue;

    if (evt.type === 'GESTURE_START' && evt.gesture) {
      if (!nextCounts) {
        nextCounts = { ...base.counts };
      }
      if (nextCounts[evt.gesture] !== undefined) {
        nextCounts[evt.gesture] += 1;
      }
      newLogEntries.push({
        id: `gevt_${evt.timestampMs}_${evt.type}_${evt.gesture}_${Math.random().toString(36).slice(2, 6)}`,
        type: evt.type,
        gesture: evt.gesture,
        durationMs: null,
        reason: null,
        timestampMs: evt.timestampMs,
      });
    } else if (evt.type === 'GESTURE_END' && evt.gesture) {
      newLogEntries.push({
        id: `gevt_${evt.timestampMs}_${evt.type}_${evt.gesture}_${Math.random().toString(36).slice(2, 6)}`,
        type: evt.type,
        gesture: evt.gesture,
        durationMs: typeof evt.durationMs === 'number' ? Math.round(evt.durationMs) : null,
        reason: evt.reason || null,
        timestampMs: evt.timestampMs,
      });
    }
  }

  if (!nextCounts && newLogEntries.length === 0) {
    return base;
  }

  return {
    counts: nextCounts || base.counts,
    events: [...newLogEntries.reverse(), ...base.events].slice(0, maxLogEntries),
  };
}
