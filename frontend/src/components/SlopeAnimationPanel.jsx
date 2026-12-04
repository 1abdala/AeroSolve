import React, { useEffect, useRef, useState } from 'react';
import {
  ANIMATION_STATUS,
  SLOPE_STEP_OPTIONS,
  getAnimatedLine,
  slopeKeyCommand,
} from '../services/slopeAnimation';
import { describeHandControl } from '../services/slopeGestureController';

const STATUS_TEXT = {
  [ANIMATION_STATUS.READY]: 'Ready — press Start',
  [ANIMATION_STATUS.RUNNING]: 'Running',
  [ANIMATION_STATUS.PAUSED]: 'Paused',
};

const TOGGLE_LABEL = {
  [ANIMATION_STATUS.READY]: 'Start',
  [ANIMATION_STATUS.RUNNING]: 'Pause',
  [ANIMATION_STATUS.PAUSED]: 'Resume',
};

/**
 * SlopeAnimationPanel (GB4-B / GB4-C)
 * Slope animation of a working copy of a confirmed line: live hand control
 * (pinch and move) plus discrete buttons/keys. The original construction is
 * only changed by the explicit Save / Replace actions.
 */
export default function SlopeAnimationPanel({
  animation,
  cameraActive = false,
  gestureUi = null,
  onToggle,
  onIncrease,
  onDecrease,
  onReset,
  onFinish,
  onSaveNew,
  onReplace,
  onStepChange,
}) {
  const panelRef = useRef(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  // Focus the panel on entry so keyboard shortcuts work immediately
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  if (!animation) return null;
  const line = getAnimatedLine(animation);
  const running = animation.status === ANIMATION_STATUS.RUNNING;
  const label = animation.sourceLabel || 'line';

  const handlers = {
    increase: onIncrease,
    decrease: onDecrease,
    toggle: onToggle,
    reset: onReset,
    finish: onFinish,
  };

  const handleKeyDown = (e) => {
    if (e.target && e.target !== e.currentTarget && e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) {
      return; // let focused buttons handle their own activation
    }
    const command = slopeKeyCommand(e.key);
    if (!command || !handlers[command]) return;
    e.preventDefault();
    handlers[command]();
  };

  const hand = describeHandControl(gestureUi, animation.status);
  const disp = gestureUi && Number.isFinite(gestureUi.displacement) ? Math.max(-1, Math.min(1, gestureUi.displacement / 2)) : 0;

  return (
    <div
      className="slope-animation-panel"
      id="slope-animation-panel"
      role="group"
      aria-label={`Slope animation of ${label}`}
      tabIndex={0}
      ref={panelRef}
      onKeyDown={handleKeyDown}
    >
      <div className="gcp-header">
        <h3 className="workspace-title">{`Slope Animation · ${label}`}</h3>
        <span className={`sap-status sap-status-${animation.status.toLowerCase()}`} id="slope-animation-status">
          {STATUS_TEXT[animation.status]}
        </span>
      </div>

      <dl className="gcp-values">
        <div className="gcp-equation-row">
          <dt>Original (unchanged)</dt>
          <dd id="slope-animation-original">{animation.sourceEquation}</dd>
        </div>
        <div className="gcp-equation-row">
          <dt>Working copy</dt>
          <dd
            id="slope-animation-equation"
            key={`eq-${animation.stepsTaken}`}
            className={`has-equation ${animation.stepsTaken > 0 ? 'sap-pulse' : ''}`}
          >
            {line.equation}
          </dd>
        </div>
        <div>
          <dt>Slope m</dt>
          <dd id="slope-animation-slope">{line.slopeText}</dd>
        </div>
        <div>
          <dt>Original m</dt>
          <dd id="slope-animation-original-slope">{line.originalSlopeText}</dd>
        </div>
        <div>
          <dt>Intercept c (fixed)</dt>
          <dd id="slope-animation-intercept">{line.interceptText}</dd>
        </div>
        <div>
          <dt>Step</dt>
          <dd id="slope-animation-step">{line.stepText}</dd>
        </div>
      </dl>

      <div className="sap-steps" role="group" aria-label="Slope step size">
        {SLOPE_STEP_OPTIONS.map((step) => (
          <button
            key={step}
            type="button"
            className={`math-graph-preset ${animation.step === step ? 'preset-active' : ''}`}
            id={`btn-slope-step-${String(step).replace('.', '_')}`}
            aria-pressed={animation.step === step}
            onClick={() => onStepChange && onStepChange(step)}
          >
            {`±${step}`}
          </button>
        ))}
      </div>

      {animation.message && (
        <div className={`gcp-message gcp-message-${animation.message.type}`} id="slope-animation-message" role="status">
          {animation.message.text}
        </div>
      )}

      <div className="gcp-actions">
        <button type="button" className="btn-workspace-action gcp-confirm" id="btn-slope-toggle" onClick={onToggle}>
          {TOGGLE_LABEL[animation.status]}
        </button>
        <button
          type="button"
          className="btn-workspace-action"
          id="btn-slope-decrease"
          onClick={onDecrease}
          disabled={!running}
          aria-label="Decrease slope by one step"
        >
          − Slope
        </button>
        <button
          type="button"
          className="btn-workspace-action"
          id="btn-slope-increase"
          onClick={onIncrease}
          disabled={!running}
          aria-label="Increase slope by one step"
        >
          + Slope
        </button>
        <button type="button" className="btn-workspace-action" id="btn-slope-reset" onClick={onReset} disabled={!line.changed}>
          Reset
        </button>
      </div>

      <div className="gcp-actions sap-save-actions">
        <button
          type="button"
          className="btn-workspace-action"
          id="btn-slope-save-new"
          onClick={onSaveNew}
          disabled={!line.changed}
        >
          Save as new line
        </button>
        {confirmReplace ? (
          <>
            <button
              type="button"
              className="btn-workspace-action sap-danger"
              id="btn-slope-replace-confirm"
              onClick={() => {
                setConfirmReplace(false);
                if (onReplace) onReplace();
              }}
            >
              {`Yes, replace ${label}`}
            </button>
            <button
              type="button"
              className="btn-workspace-action"
              id="btn-slope-replace-cancel"
              onClick={() => setConfirmReplace(false)}
            >
              Keep original
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn-workspace-action"
            id="btn-slope-replace"
            onClick={() => setConfirmReplace(true)}
            disabled={!line.changed}
          >
            {`Replace ${label}…`}
          </button>
        )}
        <button type="button" className="btn-workspace-action" id="btn-slope-finish" onClick={onFinish}>
          Finish (don't save)
        </button>
      </div>

      {cameraActive && (
        <div className="gcp-gestures" id="slope-animation-gestures" aria-label="Hand gestures">
          <span
            className={`gcp-gesture-chip sap-hand sap-hand-${hand.key} ${hand.key === 'ready' || hand.key === 'grabbed' ? 'is-ready' : ''}`}
            id="sap-hand-status"
            role="status"
          >
            {hand.text}
            <span className="sap-flick-meter" aria-hidden="true">
              <span className={disp < 0 ? 'is-down' : 'is-up'} style={{ height: `${Math.round(Math.abs(disp) * 100)}%` }} />
            </span>
          </span>
          <span className="gcp-gesture-chip" id="sap-gesture-pause">
            {`Fist: ${TOGGLE_LABEL[animation.status].toLowerCase()}`}
            <span className="gcp-hold-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((gestureUi?.toggleProgress || 0) * 100)}%` }} />
            </span>
          </span>
        </div>
      )}

      <p className="sap-keys" id="slope-animation-keys">
        {cameraActive ? 'Hand: open palm, then pinch and hold to grab the line; move up / down to change the slope live. ' : ''}
        Keys (when this panel is focused): ↑ / + increase · ↓ / − decrease · Space start / pause · R reset · Esc finish
      </p>
    </div>
  );
}
