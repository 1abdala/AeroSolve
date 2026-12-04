import React from 'react';
import { GESTURE_TYPES } from '../services/gestureRecognition';
import { TRACKED_GESTURE_KEYS } from '../services/gestureObserver';

const GESTURE_LABELS = {
  [GESTURE_TYPES.PINCH]: 'PINCH',
  [GESTURE_TYPES.OPEN_PALM]: 'OPEN PALM',
  [GESTURE_TYPES.TWO_FINGERS]: 'TWO FINGERS',
  [GESTURE_TYPES.THUMBS_UP]: 'THUMBS UP',
  [GESTURE_TYPES.FIST]: 'FIST',
  [GESTURE_TYPES.UNKNOWN]: 'UNKNOWN',
  [GESTURE_TYPES.NO_HAND]: 'NO HAND',
};

function formatGestureLabel(gestureKey) {
  return GESTURE_LABELS[gestureKey] || 'NO HAND';
}

function formatTimeMs(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return '0.00s';
  return `${(ts / 1000).toFixed(2)}s`;
}

/**
 * GestureStudioPreview Component (G1-D)
 * Displays live gesture classification, state-machine status, separate confidence &
 * geometry quality metrics, per-gesture detection counters, and recent event log.
 */
export default function GestureStudioPreview({
  cameraState = 'idle',
  gestureState,
  monitorState,
  onResetMonitor,
}) {
  const isEnabled = Boolean(gestureState?.enabled);
  const machineStatus = gestureState?.status || 'IDLE';
  const classification = gestureState?.classification || null;

  // Never display a stale gesture as active after release or hand loss
  let displayGesture = GESTURE_TYPES.NO_HAND;
  if (isEnabled && cameraState === 'active') {
    if (machineStatus === 'ACTIVE' && gestureState?.activeGesture) {
      displayGesture = gestureState.activeGesture;
    } else if (machineStatus === 'DETECTING' && gestureState?.candidateGesture) {
      displayGesture = gestureState.candidateGesture;
    } else if (machineStatus === 'LOST' || machineStatus === 'RELEASED') {
      displayGesture = GESTURE_TYPES.NO_HAND;
    } else if (classification?.gesture) {
      displayGesture = classification.gesture;
    }
  }

  const confidencePct =
    isEnabled && classification && typeof classification.confidence === 'number'
      ? Math.round(classification.confidence * 100)
      : 0;
  const qualityPct =
    isEnabled && classification && typeof classification.quality === 'number'
      ? Math.round(classification.quality * 100)
      : 0;

  let stabilizationText = 'Waiting for confirmed hand';
  if (!isEnabled) {
    stabilizationText = 'Recognition paused';
  } else if (cameraState !== 'active') {
    stabilizationText = 'Start camera to begin';
  } else if (machineStatus === 'DETECTING') {
    stabilizationText = `Stabilizing: ${gestureState?.candidateCount || 1} / 3 frames`;
  } else if (machineStatus === 'ACTIVE') {
    stabilizationText = 'Confirmed & Held (3/3)';
  } else if (machineStatus === 'RELEASED') {
    stabilizationText = 'Gesture Released';
  } else if (machineStatus === 'LOST') {
    stabilizationText = 'Hand Lost';
  } else if (displayGesture === GESTURE_TYPES.UNKNOWN) {
    stabilizationText = classification?.reason || 'Ambiguous Pose';
  }

  const counts = monitorState?.counts || {};
  const events = monitorState?.events || [];

  return (
    <div className="gesture-monitor-card" id="gesture-studio-monitor" aria-label="Gesture Recognition Monitor">
      {/* Header */}
      <div className="gesture-monitor-header">
        <div className="gesture-monitor-title-group">
          <span className="workspace-icon" aria-hidden="true">✋</span>
          <h3 className="workspace-title">Gesture Recognition Monitor</h3>
        </div>
        <span
          className={`gesture-enabled-badge ${isEnabled ? 'badge-enabled' : 'badge-disabled'}`}
          id="gesture-status-badge"
        >
          {isEnabled ? 'Recognition Enabled' : 'Recognition Disabled'}
        </span>
      </div>

      {/* Primary Gesture & State Display */}
      <div className={`gesture-current-card status-${machineStatus.toLowerCase()}`} id="gesture-current-card">
        <div className="gesture-primary-row">
          <div className="gesture-label-block">
            <span className="gesture-field-caption">Current Gesture</span>
            <div className="gesture-current-label" id="gesture-current-label">
              {formatGestureLabel(displayGesture)}
            </div>
          </div>

          <div className="gesture-state-block">
            <span className="gesture-field-caption">State</span>
            <span
              className={`gesture-state-pill state-${machineStatus.toLowerCase()}`}
              id="gesture-machine-state"
            >
              {machineStatus}
            </span>
          </div>
        </div>

        <div className="gesture-stabilization-row" id="gesture-stabilization-progress">
          <span className="stabilization-label">Stabilization:</span>
          <span className="stabilization-value">{stabilizationText}</span>
        </div>

        {/* Separate Confidence & Geometry Quality Meters */}
        <div className="gesture-meters-grid">
          <div className="gesture-meter-item">
            <div className="meter-header">
              <span>Classification Confidence</span>
              <strong id="gesture-confidence-val">{`${confidencePct}%`}</strong>
            </div>
            <div className="meter-track">
              <div className="meter-fill meter-confidence" style={{ width: `${confidencePct}%` }} />
            </div>
          </div>

          <div className="gesture-meter-item">
            <div className="meter-header">
              <span>Landmark Quality</span>
              <strong id="gesture-quality-val">{`${qualityPct}%`}</strong>
            </div>
            <div className="meter-track">
              <div className="meter-fill meter-quality" style={{ width: `${qualityPct}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* Per-Gesture Detection Counters (Incremented once per GESTURE_START) */}
      <div className="gesture-counters-section">
        <div className="gesture-section-header">
          <span className="gesture-section-title">Detection Counts (per activation)</span>
          <button
            type="button"
            className="btn-workspace-action"
            onClick={onResetMonitor}
            id="btn-reset-gesture-monitor"
            title="Reset gesture detection counts and event log"
          >
            Reset Counters
          </button>
        </div>
        <div className="gesture-counters-grid" id="gesture-counters-grid">
          {TRACKED_GESTURE_KEYS.map((key) => (
            <div
              key={key}
              className={`gesture-counter-chip ${displayGesture === key && machineStatus === 'ACTIVE' ? 'counter-active' : ''}`}
              id={`gesture-counter-${key.toLowerCase()}`}
            >
              <span className="counter-gesture-name">{formatGestureLabel(key)}</span>
              <span className="counter-gesture-val">{counts[key] || 0}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Timestamped Gesture Event Log */}
      <div className="gesture-events-section">
        <div className="gesture-section-header">
          <span className="gesture-section-title">Recent Gesture Events</span>
          <span className="gesture-events-count">{`${events.length} logged`}</span>
        </div>
        <div className="gesture-event-log" id="gesture-event-log" aria-live="polite">
          {events.length === 0 ? (
            <div className="gesture-log-empty">
              No gesture events recorded yet. Hold a gesture for 3 frames to activate.
            </div>
          ) : (
            events.map((evt) => (
              <div key={evt.id} className={`gesture-event-row event-${evt.type.toLowerCase()}`}>
                <span className="gesture-evt-time">{formatTimeMs(evt.timestampMs)}</span>
                <span className={`gesture-evt-type type-${evt.type === 'GESTURE_START' ? 'start' : 'end'}`}>
                  {evt.type === 'GESTURE_START' ? 'START' : 'END'}
                </span>
                <span className="gesture-evt-name">{formatGestureLabel(evt.gesture)}</span>
                <span className="gesture-evt-meta">
                  {evt.type === 'GESTURE_END'
                    ? `${evt.durationMs ?? 0}ms (${evt.reason || 'ENDED'})`
                    : 'Confirmed'}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
