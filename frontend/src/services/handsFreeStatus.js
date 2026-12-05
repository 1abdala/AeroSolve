/**
 * Hands-free Math Workspace — what the student sees (pure)
 *
 * One status line that always answers: what did the camera see, what happens
 * next, which stage am I in. Plus the list of gestures available right now
 * (derived from the HOLD_RULES table, so hints never disagree with behaviour).
 */

import { HANDS_FREE_STAGES as S, HOLD_RULES, PALETTE_ITEMS } from './workspaceGestureMap';
import { contextMatches } from './workspaceGestureController';
import { expressionText, answerText } from './handsFreeSession';

export const STATUS_KEYS = Object.freeze({
  CAMERA_OFF: 'camera-off',
  NO_HAND: 'no-hand',
  WRITING: 'writing',
  RECOGNIZING: 'recognizing',
  PREVIEW_READY: 'preview-ready',
  WAITING_PINCH: 'waiting-pinch',
  LOW_CONFIDENCE: 'low-confidence',
  NOT_RECOGNISED: 'not-recognised',
  PALETTE: 'palette',
  EXPRESSION: 'expression',
  ANSWER: 'answer',
  VERIFYING: 'verifying',
  CORRECT: 'correct',
  INCORRECT: 'incorrect',
});

export const STAGE_STEPS = Object.freeze([
  { id: 'build', label: 'Build the expression', stages: [S.EXPRESSION] },
  { id: 'answer', label: 'Write your answer', stages: [S.ANSWER] },
  { id: 'check', label: 'Check', stages: [S.VERIFYING, S.CORRECT, S.INCORRECT] },
]);

export function stageStepIndex(stage) {
  return Math.max(0, STAGE_STEPS.findIndex((s) => s.stages.includes(stage)));
}

/**
 * @param {object} p
 * @param {object} p.session          handsFreeSession state
 * @param {object|null} p.preview     { digit, confidence, status } or null
 * @param {object|null} p.gestureUi   controller ui or null
 * @param {boolean} p.cameraActive
 * @param {boolean} p.handDetected    the tracker currently sees a hand
 * @param {boolean} p.drawing         a writing stroke is in progress
 * @param {boolean} p.recognizing     strokes are waiting for recognition
 * @returns {{ key: string, tone: 'neutral'|'active'|'ready'|'warning'|'success'|'error', title: string, detail: string }}
 */
export function describeHandsFreeStatus({ session, preview, gestureUi, cameraActive, handDetected, drawing, recognizing }) {
  const stage = session.stage;
  if (stage === S.VERIFYING) return { key: STATUS_KEYS.VERIFYING, tone: 'active', title: 'Verifying…', detail: 'Checking your answer with the math engine.' };
  if (stage === S.CORRECT) {
    return { key: STATUS_KEYS.CORRECT, tone: 'success', title: 'Correct!', detail: 'Thumbs-up (or the button) for a new expression.' };
  }
  if (stage === S.INCORRECT) {
    return { key: STATUS_KEYS.INCORRECT, tone: 'error', title: 'Not correct', detail: 'Thumbs-up (or Try again) to write a new answer.' };
  }
  if (!cameraActive) return { key: STATUS_KEYS.CAMERA_OFF, tone: 'neutral', title: 'Start the camera', detail: 'Hands-free mode needs the camera. The buttons below always work.' };

  if (preview) {
    if (preview.status === 'REJECTED') {
      return { key: STATUS_KEYS.NOT_RECOGNISED, tone: 'warning', title: 'Not recognised', detail: 'That did not look like a digit. It clears in a moment — or hold a fist to discard it now.' };
    }
    if (preview.status !== 'ACCEPTED') {
      return {
        key: STATUS_KEYS.LOW_CONFIDENCE,
        tone: 'warning',
        title: `Not sure — is it ${preview.digit}?`,
        detail: 'Confidence is too low to add. Hold a fist to discard it, then write the digit again.',
      };
    }
    const armed = Boolean(gestureUi && gestureUi.armed && gestureUi.previewReady);
    return armed
      ? { key: STATUS_KEYS.PREVIEW_READY, tone: 'ready', title: `Recognised ${preview.digit} — pinch to add it`, detail: 'Wrong digit? Hold a fist to discard it.' }
      : { key: STATUS_KEYS.WAITING_PINCH, tone: 'ready', title: `Recognised ${preview.digit}`, detail: 'Open your hand, then pinch to add it.' };
  }
  if (gestureUi && gestureUi.palette && gestureUi.palette.open) {
    const id = gestureUi.palette.items[gestureUi.palette.index];
    const item = PALETTE_ITEMS[id];
    return { key: STATUS_KEYS.PALETTE, tone: 'active', title: item ? `${item.label} selected` : 'Choose an item', detail: 'Move your hand left / right, then pinch to insert. Open palm closes the palette.' };
  }
  if (drawing) return { key: STATUS_KEYS.WRITING, tone: 'active', title: 'Writing…', detail: 'Release the pinch when the digit is complete.' };
  if (recognizing) return { key: STATUS_KEYS.RECOGNIZING, tone: 'active', title: 'Recognising your digit…', detail: 'Add another stroke now, or wait for the preview.' };
  if (!handDetected) return { key: STATUS_KEYS.NO_HAND, tone: 'neutral', title: 'Show your hand', detail: 'Hold your hand up in front of the camera. Your work is kept.' };

  if (stage === S.ANSWER) {
    const typed = answerText(session.answer);
    return {
      key: STATUS_KEYS.ANSWER,
      tone: 'neutral',
      title: `${expressionText(session.tokens)} = ${typed || '?'}`,
      detail: typed ? 'Write another digit, or hold a fist to submit.' : 'Pinch and write your answer in the air.',
    };
  }
  return {
    key: STATUS_KEYS.EXPRESSION,
    tone: 'neutral',
    title: session.tokens.length ? expressionText(session.tokens) : 'Write the first number',
    detail: session.tokens.length ? 'Write a digit, or hold two fingers for operators and =.' : 'Pinch and write a digit in the air.',
  };
}

/**
 * Map a predictSymbol result onto the hands-free preview. Only single digits can
 * be previews of a digit; anything else is shown as "not recognised".
 * @returns {{ digit: string, confidence: number, status: 'ACCEPTED'|'UNCERTAIN'|'REJECTED', candidates: Array }|null}
 */
export function previewFromRecognition(result) {
  if (!result) return null;
  const digit = result.topPrediction != null ? String(result.topPrediction) : '';
  const status = result.status === 'ACCEPTED' || result.status === 'UNCERTAIN' ? result.status : 'REJECTED';
  return {
    digit,
    confidence: result.confidence,
    status: /^[0-9]$/.test(digit) ? status : 'REJECTED',
    candidates: Array.isArray(result.candidates) ? result.candidates : [],
  };
}

const POSE_ICONS = { FIST: '✊', TWO_FINGERS: '✌️', THUMBS_UP: '👍', PINCH: '🤏', OPEN_PALM: '🖐️' };

/**
 * Gestures available right now, with the active hold's progress.
 * @returns {Array<{ id: string, icon: string, text: string, progress: number, active: boolean }>}
 */
export function gestureHints({ session, preview, gestureUi }) {
  const paletteOpen = Boolean(gestureUi && gestureUi.palette && gestureUi.palette.open);
  const ctx = { stage: session.stage, preview: preview || null };
  const hints = [];
  if (ctx.preview && preview.status === 'ACCEPTED') hints.push({ id: 'pinch-confirm', icon: POSE_ICONS.PINCH, text: 'Pinch to add the digit', progress: 0, active: false });
  if (paletteOpen) hints.push({ id: 'pinch-insert', icon: POSE_ICONS.PINCH, text: 'Pinch to insert', progress: 0, active: false });
  if (paletteOpen) hints.push({ id: 'palm-close', icon: POSE_ICONS.OPEN_PALM, text: 'Open palm to close', progress: 0, active: false });
  if (!ctx.preview && !paletteOpen && (session.stage === S.EXPRESSION || session.stage === S.ANSWER)) {
    hints.push({ id: 'pinch-write', icon: POSE_ICONS.PINCH, text: 'Pinch and move to write', progress: 0, active: false });
  }
  for (const rule of HOLD_RULES) {
    if (!contextMatches(rule.when, ctx, paletteOpen)) continue;
    const hold = gestureUi && gestureUi.hold && gestureUi.hold.action === rule.action && gestureUi.hold.hint === rule.hint ? gestureUi.hold : null;
    hints.push({
      id: `${rule.pose}-${rule.action}`,
      icon: POSE_ICONS[rule.pose] || '•',
      text: rule.hint,
      progress: hold ? hold.progress : 0,
      active: Boolean(hold),
    });
  }
  return hints;
}
