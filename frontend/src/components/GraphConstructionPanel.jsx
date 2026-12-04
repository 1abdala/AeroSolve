import React from 'react';
import { formatPoint, formatCoordinate, CONSTRUCTION_KINDS } from '../services/graphConstruction';
import { CONSTRUCTION_STEPS, getConstructionStep } from '../services/graphConstructionController';
import { describeAim } from '../services/handAiming';
import { VERTICAL_ANIMATION_REASON } from '../services/slopeAnimation';

const INSTRUCTIONS = {
  [CONSTRUCTION_STEPS.PLACE_P1]: 'Click the graph to place the first point (P1).',
  [CONSTRUCTION_STEPS.PLACE_P2]: 'Click a different spot to place the second point (P2).',
  [CONSTRUCTION_STEPS.CONFIRM]: 'Check the dashed line, then press Confirm line — or Undo / Restart.',
};

// GB3-B: hand-first instructions while the camera is on (mouse still works)
const HAND_INSTRUCTIONS = {
  [CONSTRUCTION_STEPS.PLACE_P1]: 'Aim with your open palm, then pinch to place P1 (or click the graph).',
  [CONSTRUCTION_STEPS.PLACE_P2]: 'Move to the second point, open your hand, then pinch again to place P2.',
  [CONSTRUCTION_STEPS.CONFIRM]: 'Hold a thumbs-up to confirm the line — or hold a fist to undo P2.',
};

const STEP_LABELS = {
  [CONSTRUCTION_STEPS.PLACE_P1]: 'Step 1 of 3',
  [CONSTRUCTION_STEPS.PLACE_P2]: 'Step 2 of 3',
  [CONSTRUCTION_STEPS.CONFIRM]: 'Step 3 of 3',
};

const VERTICAL_PLOT_REASON = 'Vertical lines (x = c) are not functions of x, so they cannot be plotted as y = f(x).';

/**
 * GraphConstructionPanel (GB2)
 * Points, slope, equation, next step, actions and the session construction list.
 */
export default function GraphConstructionPanel({
  construction,
  target = null,
  snapStep = 0,
  handAim = null,
  cameraActive = false,
  gestureUi = null,
  onConfirm,
  onUndo,
  onRestart,
  onExit,
  onPlot,
  onAnimate,
}) {
  const state = construction || { points: [], preview: null, message: null, constructions: [] };
  const step = getConstructionStep(state);
  const [p1, p2] = state.points;
  const preview = state.preview;

  let slopeText = '—';
  if (preview) {
    slopeText = preview.kind === CONSTRUCTION_KINDS.VERTICAL ? 'undefined (vertical line)' : preview.slopeText;
  }

  return (
    <div className="graph-construction-panel" id="graph-construction-panel" aria-label="Graph construction">
      <div className="gcp-header">
        <h3 className="workspace-title">Two-Point Line</h3>
        <span className="gcp-step" id="graph-construction-step">{STEP_LABELS[step]}</span>
      </div>

      <p className="gcp-instruction" id="graph-construction-instruction">
        {cameraActive ? HAND_INSTRUCTIONS[step] : INSTRUCTIONS[step]}
      </p>

      <div
        className={`gcp-aim gcp-aim-${cameraActive && handAim ? handAim.status.toLowerCase() : 'off'}`}
        id="graph-construction-aim"
        role="status"
      >
        <span className="gcp-aim-dot" aria-hidden="true" />
        <span className="gcp-aim-label">Hand aiming</span>
        <span className="gcp-aim-text">
          {cameraActive ? describeAim(handAim) : 'Start the camera to aim with your hand.'}
        </span>
      </div>

      {cameraActive && (
        <div className="gcp-gestures" id="graph-construction-gestures" aria-label="Hand gestures">
          <span className={`gcp-gesture-chip ${gestureUi && gestureUi.armed ? 'is-ready' : ''}`} id="gcp-gesture-pinch">
            {gestureUi && gestureUi.armed ? 'Pinch: ready to place' : 'Pinch: open your hand to re-arm'}
          </span>
          <span className="gcp-gesture-chip" id="gcp-gesture-confirm">
            Thumbs-up: confirm
            <span className="gcp-hold-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((gestureUi?.confirmProgress || 0) * 100)}%` }} />
            </span>
          </span>
          <span className="gcp-gesture-chip" id="gcp-gesture-undo">
            Fist: undo
            <span className="gcp-hold-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((gestureUi?.undoProgress || 0) * 100)}%` }} />
            </span>
          </span>
        </div>
      )}

      <dl className="gcp-values">
        <div>
          <dt>{target && target.variant && target.variant !== 'mouse' ? 'Target (hand)' : 'Target'}</dt>
          <dd id="graph-construction-target">{target ? formatPoint(target) : '—'}</dd>
        </div>
        <div>
          <dt>Snap</dt>
          <dd id="graph-construction-snap">{snapStep > 0 ? formatCoordinate(snapStep) : 'off'}</dd>
        </div>
        <div>
          <dt>P1</dt>
          <dd id="graph-construction-p1">{p1 ? formatPoint(p1) : '—'}</dd>
        </div>
        <div>
          <dt>P2</dt>
          <dd id="graph-construction-p2">{p2 ? formatPoint(p2) : '—'}</dd>
        </div>
        <div>
          <dt>Slope</dt>
          <dd id="graph-construction-slope">{slopeText}</dd>
        </div>
        <div className="gcp-equation-row">
          <dt>Equation</dt>
          <dd id="graph-construction-equation" className={preview ? 'has-equation' : ''}>
            {preview ? preview.equation : '—'}
          </dd>
        </div>
      </dl>

      {state.message && (
        <div className={`gcp-message gcp-message-${state.message.type}`} id="graph-construction-message" role="status">
          {state.message.text}
        </div>
      )}

      <div className="gcp-actions">
        <button
          type="button"
          className="btn-workspace-action gcp-confirm"
          id="btn-construction-confirm"
          onClick={onConfirm}
          disabled={!preview}
        >
          Confirm line
        </button>
        <button
          type="button"
          className="btn-workspace-action"
          id="btn-construction-undo"
          onClick={onUndo}
          disabled={state.points.length === 0}
        >
          Undo
        </button>
        <button
          type="button"
          className="btn-workspace-action"
          id="btn-construction-restart"
          onClick={onRestart}
          disabled={state.points.length === 0}
        >
          Restart
        </button>
        <button type="button" className="btn-workspace-action" id="btn-construction-exit" onClick={onExit}>
          Exit Builder
        </button>
      </div>

      <div className="gcp-session">
        <div className="gcp-session-header">
          <span className="gesture-section-title">Confirmed this session</span>
          <span className="gcp-session-count">{`${state.constructions.length}`}</span>
        </div>
        {state.constructions.length === 0 ? (
          <div className="gcp-session-empty">No confirmed lines yet.</div>
        ) : (
          <ul className="gcp-session-list" id="graph-construction-list">
            {state.constructions.map((record) => {
              const vertical = record.kind === CONSTRUCTION_KINDS.VERTICAL;
              return (
                <li key={record.id} className="gcp-session-item" id={`graph-construction-item-${record.id}`}>
                  <span className="gcp-swatch" style={{ background: record.color }} aria-hidden="true" />
                  <span className="gcp-session-label">{record.label}</span>
                  <span className="gcp-session-eq">{record.equation}</span>
                  <span className="gcp-session-points">
                    {record.derivedFrom
                      ? `slope changed from ${record.derivedFrom}`
                      : `${formatPoint(record.p1)} → ${formatPoint(record.p2)}`}
                  </span>
                  <button
                    type="button"
                    className="btn-workspace-action gcp-plot"
                    id={`btn-construction-plot-${record.id}`}
                    onClick={() => onPlot && onPlot(record)}
                    disabled={vertical || !record.plottable}
                    title={vertical ? VERTICAL_PLOT_REASON : 'Replace the plotted function with this line'}
                  >
                    Plot as function
                  </button>
                  <button
                    type="button"
                    className="btn-workspace-action gcp-animate"
                    id={`btn-construction-animate-${record.id}`}
                    onClick={() => onAnimate && onAnimate(record)}
                    disabled={vertical}
                    title={vertical ? VERTICAL_ANIMATION_REASON : 'Change the slope of a working copy step by step'}
                  >
                    Animate slope
                  </button>
                  {vertical && (
                    <span className="gcp-plot-note">{`${VERTICAL_PLOT_REASON} ${VERTICAL_ANIMATION_REASON}`}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
