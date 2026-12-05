import React from 'react';
import { HANDS_FREE_STAGES as S, PALETTE_ITEMS, PALETTE_BY_STAGE } from '../services/workspaceGestureMap';
import { answerText } from '../services/handsFreeSession';
import { describeHandsFreeStatus, gestureHints, STAGE_STEPS, stageStepIndex } from '../services/handsFreeStatus';

/**
 * Hands-free Math Workspace panel.
 *
 * Gestures are the primary input (driven by CameraPreview through the workspace
 * gesture controller); every action also has a button so the panel works with
 * the camera off.
 */
export default function HandsFreeWorkspace({
  session,
  preview = null, // { digit, confidence, status, candidates }
  gestureUi = null,
  cameraActive = false,
  handDetected = false,
  drawing = false,
  recognizing = false,
  onConfirmPreview,
  onDiscardPreview,
  onInsertItem,
  onDigit,
  onSubmit,
  onRetry,
  onNewProblem,
  onClear,
}) {
  if (!session) return null;
  const stage = session.stage;
  const building = stage === S.EXPRESSION || stage === S.ANSWER;
  const status = describeHandsFreeStatus({ session, preview, gestureUi, cameraActive, handDetected, drawing, recognizing });
  const hints = cameraActive ? gestureHints({ session, preview, gestureUi }) : [];
  const stepIndex = stageStepIndex(stage);
  const paletteIds = PALETTE_BY_STAGE[stage] || [];
  const paletteOpen = Boolean(gestureUi && gestureUi.palette && gestureUi.palette.open);
  const highlighted = paletteOpen ? gestureUi.palette.index : -1;
  const typedAnswer = answerText(session.answer);
  const result = session.result;
  const confidencePct = preview && Number.isFinite(preview.confidence) ? Math.round(preview.confidence * 100) : null;

  return (
    <div className="hf-workspace" id="hands-free-workspace" aria-label="Hands-free math workspace">
      <ol className="hf-steps" aria-label="Progress">
        {STAGE_STEPS.map((step, i) => (
          <li
            key={step.id}
            className={`hf-step ${i === stepIndex ? 'is-current' : ''} ${i < stepIndex ? 'is-done' : ''}`}
            aria-current={i === stepIndex ? 'step' : undefined}
            id={`hf-step-${step.id}`}
          >
            <span className="hf-step-num">{i < stepIndex ? '✓' : i + 1}</span>
            <span className="hf-step-label">{step.label}</span>
          </li>
        ))}
      </ol>

      <div className={`hf-status hf-tone-${status.tone}`} id="hf-status" data-status={status.key} role="status" aria-live="polite">
        <strong className="hf-status-title">{status.title}</strong>
        <span className="hf-status-detail">{status.detail}</span>
      </div>

      {/* Expression (and, separately, the answer being written) */}
      <div className="hf-equation" id="hf-equation" aria-label="Expression">
        {session.tokens.length === 0 ? (
          <span className="hf-placeholder">Your expression appears here</span>
        ) : (
          session.tokens.map((t) => (
            <span key={t.id} className={`token-chip ${t.type === 'operator' ? 'token-chip-operator' : 'token-chip-digit'}`}>
              <span className="token-chip-val">{t.display}</span>
            </span>
          ))
        )}
        {stage !== S.EXPRESSION && <span className="token-chip token-chip-operator hf-equals">=</span>}
        {(stage === S.ANSWER || stage === S.VERIFYING) && (
          <span className={`hf-answer ${typedAnswer ? '' : 'is-empty'}`} id="hf-answer" aria-label="Your answer">
            {typedAnswer || '?'}
          </span>
        )}
        {(stage === S.CORRECT || stage === S.INCORRECT) && result && (
          <span className={`hf-answer ${result.isCorrect ? 'is-correct' : 'is-incorrect'}`} id="hf-answer">
            {result.studentAnswer}
          </span>
        )}
      </div>

      {/* Digit preview: recognition is not confirmation */}
      {building && preview && (
        <div className={`hf-preview hf-preview-${preview.status.toLowerCase()}`} id="hf-preview" aria-label="Recognised digit preview">
          <div className="hf-preview-digit" aria-hidden="true">{preview.status === 'REJECTED' ? '?' : preview.digit}</div>
          <div className="hf-preview-body">
            <div className="hf-preview-title">
              {preview.status === 'ACCEPTED' && `Recognised “${preview.digit}”`}
              {preview.status === 'UNCERTAIN' && `Low confidence: “${preview.digit}”?`}
              {preview.status === 'REJECTED' && 'Not recognised'}
              <span className="hf-preview-target">{stage === S.ANSWER ? ' → answer' : ' → expression'}</span>
            </div>
            {confidencePct !== null && preview.status !== 'REJECTED' && (
              <div className="hf-confidence" aria-label={`Confidence ${confidencePct}%`}>
                <span className="hf-confidence-bar">
                  <span style={{ width: `${confidencePct}%` }} />
                </span>
                <span className="hf-confidence-value">{`${confidencePct}%`}</span>
              </div>
            )}
            {Array.isArray(preview.candidates) && preview.candidates.length > 1 && preview.status !== 'REJECTED' && (
              <div className="hf-candidates">
                {'Also possible: '}
                {preview.candidates
                  .slice(1, 3)
                  .map((c) => `${c.label} (${Math.round(c.score * 100)}%)`)
                  .join(', ')}
              </div>
            )}
            <div className="hf-preview-actions">
              <button
                type="button"
                className="btn-workspace-action hf-primary"
                id="btn-hf-confirm"
                onClick={onConfirmPreview}
                disabled={preview.status !== 'ACCEPTED'}
              >
                Add {preview.status === 'ACCEPTED' ? preview.digit : ''}
              </button>
              <button type="button" className="btn-workspace-action" id="btn-hf-discard" onClick={onDiscardPreview}>
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Operator palette (gesture-controlled; buttons work too) */}
      {building && (
        <div className={`hf-palette ${paletteOpen ? 'is-open' : ''}`} id="hf-palette" role="toolbar" aria-label={stage === S.ANSWER ? 'Answer tools' : 'Operators'}>
          {paletteIds.map((id, i) => {
            const item = PALETTE_ITEMS[id];
            return (
              <button
                key={id}
                type="button"
                className={`hf-palette-item ${i === highlighted ? 'is-highlighted' : ''}`}
                id={`btn-hf-item-${id.toLowerCase()}`}
                title={item.title}
                aria-pressed={i === highlighted}
                onClick={() => onInsertItem && onInsertItem(id)}
                disabled={Boolean(preview)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Gesture hints with hold progress */}
      {hints.length > 0 && (
        <ul className="hf-hints" id="hf-hints" aria-label="Available hand gestures">
          {hints.map((h) => (
            <li key={h.id} className={`hf-hint ${h.active ? 'is-active' : ''}`} id={`hf-hint-${h.id}`}>
              <span className="hf-hint-icon" aria-hidden="true">{h.icon}</span>
              <span className="hf-hint-text">{h.text}</span>
              {h.active && (
                <span className="hf-hint-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round(h.progress * 100)}%` }} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Verification */}
      {stage === S.VERIFYING && (
        <div className="hf-result hf-result-verifying" id="hf-result" role="status">
          <span className="hf-spinner" aria-hidden="true" />
          Verifying your answer…
        </div>
      )}
      {stage === S.CORRECT && result && (
        <div className="hf-result hf-result-correct" id="hf-result" role="status">
          <div className="hf-result-head">✓ Correct</div>
          <div className="hf-result-equation" id="hf-result-equation">{result.studentEquation}</div>
          <button type="button" className="btn-workspace-action hf-primary" id="btn-hf-new" onClick={onNewProblem}>
            New expression
          </button>
        </div>
      )}
      {stage === S.INCORRECT && result && (
        <div className="hf-result hf-result-incorrect" id="hf-result" role="status">
          <div className="hf-result-head">✗ Incorrect</div>
          <dl className="hf-result-grid">
            <div>
              <dt>Your answer</dt>
              <dd id="hf-student-answer">{result.studentAnswer}</dd>
            </div>
            <div>
              <dt>Correct answer</dt>
              <dd id="hf-correct-answer">{result.correctAnswer}</dd>
            </div>
          </dl>
          {result.explanation && (
            <p className="hf-explanation" id="hf-explanation">
              {result.categoryLabel && <strong>{`${result.categoryLabel}: `}</strong>}
              {result.explanation}
            </p>
          )}
          <div className="hf-preview-actions">
            <button type="button" className="btn-workspace-action hf-primary" id="btn-hf-retry" onClick={onRetry}>
              Try again
            </button>
            <button type="button" className="btn-workspace-action" id="btn-hf-new" onClick={onNewProblem}>
              New expression
            </button>
          </div>
        </div>
      )}

      {session.message && building && (
        <div className={`gcp-message gcp-message-${session.message.type}`} id="hf-message" role="status">
          {session.message.text}
        </div>
      )}

      {/* Fallback controls (mouse / keyboard; never required with the camera on) */}
      {building && (
        <div className="hf-fallback" aria-label="Button controls">
          <div className="hf-digit-pad" role="group" aria-label="Digit buttons">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) => (
              <button
                key={d}
                type="button"
                className="hf-digit-btn"
                id={`btn-hf-digit-${d}`}
                onClick={() => onDigit && onDigit(d)}
                disabled={Boolean(preview)}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="hf-preview-actions">
            {stage === S.EXPRESSION && (
              <button type="button" className="btn-workspace-action" id="btn-hf-clear" onClick={onClear} disabled={session.tokens.length === 0}>
                Clear
              </button>
            )}
            {stage === S.ANSWER && (
              <button type="button" className="btn-workspace-action hf-primary" id="btn-hf-submit" onClick={onSubmit} disabled={!typedAnswer}>
                Submit answer
              </button>
            )}
          </div>
        </div>
      )}

      {session.completed.length > 0 && (
        <div className="hf-completed" id="hf-completed">
          <span className="hf-completed-label">Solved:</span>
          {session.completed.slice(-5).map((c, i) => (
            <span key={`${c.equation}-${i}`} className="hf-completed-item">{c.equation}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Compact stage + preview overlay for the camera view. */
export function HandsFreeCameraStatus({ session, preview = null, gestureUi = null, handDetected = false }) {
  if (!session) return null;
  const stageLabel = STAGE_STEPS[stageStepIndex(session.stage)].label;
  return (
    <div className="hf-camera-status" id="hf-camera-status" aria-hidden="true">
      <span className="hf-camera-stage">{stageLabel}</span>
      <span className={`hf-camera-hand ${handDetected ? 'is-on' : ''}`}>{handDetected ? 'Hand detected' : 'No hand'}</span>
      {gestureUi && gestureUi.hold && <span className="hf-camera-hold">{gestureUi.hold.hint}</span>}
      {preview && preview.status !== 'REJECTED' && (
        <span className={`hf-camera-digit ${preview.status === 'ACCEPTED' ? 'is-ready' : 'is-low'}`}>{preview.digit}</span>
      )}
    </div>
  );
}
