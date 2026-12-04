import React from 'react';
import { CONTROL_MODES } from '../services/graphGestureController';
import { CALIBRATION_STATUS } from '../services/gestureCalibration';

const MODE_LABELS = {
  [CONTROL_MODES.IDLE]: 'Not controlling',
  [CONTROL_MODES.PANNING]: 'Panning ✌',
  [CONTROL_MODES.DRAGGING]: 'Dragging point 🤏',
  [CONTROL_MODES.SUSPENDED]: 'Hand lost — paused',
  [CONTROL_MODES.RESET_PENDING]: 'Reset graph?',
};

const FRAMING_HINTS = {
  too_close: 'Hand is much closer than when calibrated — move back a little.',
  too_far: 'Hand is much farther than when calibrated — move closer.',
  edge: 'Hand is near the edge of the camera view — move toward the centre.',
};

function ProgressBar({ value, className, id }) {
  const pct = Math.round(Math.min(1, Math.max(0, value || 0)) * 100);
  return (
    <div className={`ggs-progress ${className || ''}`} id={id} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="ggs-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * GraphGestureStatus (G3-D)
 * Compact strip describing hand control of the graph: mode, calibration,
 * sensitivity, contextual hint, and reset confirmation progress.
 */
export default function GraphGestureStatus({
  cameraActive = false,
  ui = null,
  calibration = null,
  framingHint = null,
  sensitivity = 1,
  onSensitivityChange,
  onCalibrate,
}) {
  const mode = ui?.mode || CONTROL_MODES.IDLE;
  const calStatus = calibration?.status || CALIBRATION_STATUS.IDLE;
  const calibrating = calStatus === CALIBRATION_STATUS.WAITING || calStatus === CALIBRATION_STATUS.HOLDING;
  const isCalibrated = Boolean(calibration?.result);

  let modeLabel = MODE_LABELS[mode];
  let message = ui?.notice || ui?.hint || MODE_LABELS[CONTROL_MODES.IDLE];
  let messageClass = ui?.notice ? 'ggs-message-notice' : '';

  if (!cameraActive) {
    modeLabel = 'Camera off';
    message = 'Start the camera to control the graph with your hand.';
    messageClass = '';
  } else if (calibrating) {
    modeLabel = 'Calibrating';
    message =
      calStatus === CALIBRATION_STATUS.HOLDING
        ? `Hold your open palm still… ${Math.round((calibration.progress || 0) * 100)}%`
        : 'Calibration: show an open palm ✋ in a comfortable spot and hold it still.';
    messageClass = 'ggs-message-calibrating';
  } else if (calStatus === CALIBRATION_STATUS.FAILED && !ui?.notice) {
    message = 'Calibration did not finish (no steady open palm). Press Calibrate to try again.';
    messageClass = 'ggs-message-warning';
  } else if (framingHint && FRAMING_HINTS[framingHint] && !ui?.notice) {
    message = FRAMING_HINTS[framingHint];
    messageClass = 'ggs-message-warning';
  }

  const showArming = cameraActive && !calibrating && mode === CONTROL_MODES.IDLE && (ui?.armProgress || 0) > 0;
  const showReset = cameraActive && !calibrating && mode === CONTROL_MODES.RESET_PENDING;

  return (
    <div className="graph-gesture-status" id="graph-gesture-status" aria-label="Hand control status">
      <div className="ggs-row">
        <span
          className={`ggs-mode-chip mode-${cameraActive ? (calibrating ? 'calibrating' : mode.toLowerCase()) : 'off'}${ui?.frozen ? ' is-frozen' : ''}`}
          id="graph-gesture-mode"
        >
          {modeLabel}
        </span>
        <span
          className={`ggs-cal-badge ${isCalibrated ? 'is-calibrated' : ''}`}
          id="graph-gesture-calibration"
          title={
            isCalibrated
              ? `Dead zone ${calibration.result.deadZone.toFixed(3)} palm widths (measured this session)`
              : 'Using default movement settings'
          }
        >
          {isCalibrated ? 'Calibrated ✓' : 'Not calibrated'}
        </span>
        <button
          type="button"
          className="btn-workspace-action ggs-calibrate-btn"
          id="btn-graph-calibrate"
          onClick={onCalibrate}
          disabled={!cameraActive || calibrating}
          title="Hold an open palm still for about one second"
        >
          {calibrating ? 'Calibrating…' : isCalibrated ? 'Recalibrate' : 'Calibrate'}
        </button>
        <label className="ggs-sensitivity" htmlFor="graph-gesture-sensitivity">
          <span>Sensitivity</span>
          <input
            id="graph-gesture-sensitivity"
            type="range"
            min="0.5"
            max="2"
            step="0.1"
            value={sensitivity}
            onChange={(e) => onSensitivityChange && onSensitivityChange(Number(e.target.value))}
          />
          <span className="ggs-sensitivity-val">{`${Number(sensitivity).toFixed(1)}×`}</span>
        </label>
      </div>

      <div className={`ggs-message ${messageClass}`} id="graph-gesture-message" aria-live="polite">
        {message}
      </div>

      {calibrating && <ProgressBar value={calibration.progress} className="ggs-progress-calibration" id="graph-calibration-progress" />}

      {showArming && (
        <div className="ggs-reset-row">
          <span>Hold fist to request reset</span>
          <ProgressBar value={ui.armProgress} className="ggs-progress-arm" id="graph-reset-arm-progress" />
        </div>
      )}

      {showReset && (
        <div className="ggs-reset-row ggs-reset-pending" id="graph-reset-prompt">
          <span>
            Reset graph? Hold 👍 to confirm · ✋ to cancel ({Math.ceil((ui.resetRemainingMs || 0) / 1000)}s)
          </span>
          <ProgressBar value={ui.confirmProgress} className="ggs-progress-confirm" id="graph-reset-confirm-progress" />
        </div>
      )}
    </div>
  );
}
