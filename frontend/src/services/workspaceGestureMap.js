/**
 * Hands-free Math Workspace — gesture mapping and timings (single source of truth)
 *
 * The G1 classifier recognises only PINCH, OPEN_PALM, TWO_FINGERS, THUMBS_UP and
 * FIST (an "OK sign" is read as PINCH, thumbs-down / crossed fingers are not
 * recognised), so operators come from an on-screen PALETTE: hold two fingers to
 * open it, move the hand left/right to highlight an item, pinch to insert.
 *
 * Every stage-dependent gesture meaning is declared here; the controller and the
 * UI read this table instead of hard-coding meanings.
 */

import { GESTURE_TYPES } from './gestureRecognition';

/** Interaction stages of a hands-free session. */
export const HANDS_FREE_STAGES = Object.freeze({
  EXPRESSION: 'EXPRESSION', // building the expression (digits, operators)
  ANSWER: 'ANSWER', // '=' entered; building the answer
  VERIFYING: 'VERIFYING', // answer submitted, being checked
  CORRECT: 'CORRECT',
  INCORRECT: 'INCORRECT',
});

/** Palette items (what an inserted item does is implemented by handsFreeSession). */
export const PALETTE_ITEMS = Object.freeze({
  PLUS: { id: 'PLUS', label: '+', title: 'Add +', kind: 'operator', value: '+' },
  MINUS: { id: 'MINUS', label: '−', title: 'Add −', kind: 'operator', value: '-' },
  TIMES: { id: 'TIMES', label: '×', title: 'Add ×', kind: 'operator', value: '*' },
  DIVIDE: { id: 'DIVIDE', label: '÷', title: 'Add ÷', kind: 'operator', value: '/' },
  EQUALS: { id: 'EQUALS', label: '=', title: 'Finish the expression (=)', kind: 'equals' },
  BACKSPACE: { id: 'BACKSPACE', label: '⌫', title: 'Remove the last item', kind: 'backspace' },
  TOGGLE_SIGN: { id: 'TOGGLE_SIGN', label: '±', title: 'Make the answer negative / positive', kind: 'sign' },
  DECIMAL: { id: 'DECIMAL', label: '.', title: 'Add a decimal point', kind: 'decimal' },
  BACK_TO_EXPRESSION: { id: 'BACK_TO_EXPRESSION', label: '←expr', title: 'Go back to editing the expression', kind: 'back' },
});

/** Palette contents per stage (left to right). */
export const PALETTE_BY_STAGE = Object.freeze({
  [HANDS_FREE_STAGES.EXPRESSION]: Object.freeze(['PLUS', 'MINUS', 'TIMES', 'DIVIDE', 'EQUALS', 'BACKSPACE']),
  [HANDS_FREE_STAGES.ANSWER]: Object.freeze(['TOGGLE_SIGN', 'DECIMAL', 'BACKSPACE', 'BACK_TO_EXPRESSION']),
});

export function paletteItemsFor(stage) {
  return (PALETTE_BY_STAGE[stage] || []).map((id) => PALETTE_ITEMS[id]);
}

/** Gesture-level actions the controller can emit. */
export const WORKSPACE_ACTIONS = Object.freeze({
  CONFIRM_PREVIEW: 'CONFIRM_PREVIEW',
  DISCARD_PREVIEW: 'DISCARD_PREVIEW',
  OPEN_PALETTE: 'OPEN_PALETTE',
  CLOSE_PALETTE: 'CLOSE_PALETTE',
  INSERT_ITEM: 'INSERT_ITEM', // { itemId }
  SUBMIT: 'SUBMIT',
  RETRY: 'RETRY',
  NEW_PROBLEM: 'NEW_PROBLEM',
  FEEDBACK: 'FEEDBACK', // { level, text }
});

/**
 * Hold gestures: which pose, held how long, does what, and when.
 * `when` names a context predicate evaluated by the controller:
 *   'preview'        a digit preview is shown
 *   'idleBuilding'   EXPRESSION / ANSWER stage, no preview, palette closed
 *   'idleExpression' EXPRESSION stage, no preview, palette closed
 *   'idleAnswer'     ANSWER stage, no preview, palette closed
 *   'correct' / 'incorrect' result stages
 * The first matching rule (in order) owns the pose.
 */
export const HOLD_RULES = Object.freeze([
  { pose: GESTURE_TYPES.FIST, when: 'preview', holdMs: 600, action: WORKSPACE_ACTIONS.DISCARD_PREVIEW, hint: 'Hold a fist to discard this digit' },
  { pose: GESTURE_TYPES.FIST, when: 'idleAnswer', holdMs: 800, action: WORKSPACE_ACTIONS.SUBMIT, hint: 'Hold a fist to submit your answer' },
  { pose: GESTURE_TYPES.TWO_FINGERS, when: 'idleBuilding', holdMs: 400, action: WORKSPACE_ACTIONS.OPEN_PALETTE, hint: 'Hold two fingers to open the operators' },
  { pose: GESTURE_TYPES.THUMBS_UP, when: 'idleExpression', holdMs: 400, action: WORKSPACE_ACTIONS.INSERT_ITEM, itemId: 'PLUS', hint: 'Thumbs-up adds +' },
  { pose: GESTURE_TYPES.THUMBS_UP, when: 'correct', holdMs: 600, action: WORKSPACE_ACTIONS.NEW_PROBLEM, hint: 'Thumbs-up for a new problem' },
  { pose: GESTURE_TYPES.THUMBS_UP, when: 'incorrect', holdMs: 600, action: WORKSPACE_ACTIONS.RETRY, hint: 'Thumbs-up to try again' },
]);

/** Timings and thresholds (all in one place). */
export const WORKSPACE_GESTURE_CONFIG = Object.freeze({
  rearmMs: 150, // open hand before a pinch may act (confirm / palette insert)
  minQuality: 0.6, // holds, arming, palette selection
  pinchMinQuality: 0.35, // pinch START frame: classifier floor + PINCH label
  minPreviewMs: 250, // a preview must be visible this long before a pinch confirms it
  cooldownMs: 350, // between two actions
  paletteCloseOpenMs: 300, // open palm held this long closes the palette
  paletteCloseLostMs: 1000, // hand lost this long closes the palette
  writingRearmMs: 150, // open hand after a confirm before air-writing resumes
  paletteRegion: 0.7, // central fraction of the camera width used for palette selection
  paletteHysteresis: 0.25, // fraction of an item width needed to switch the highlight
});

/** Digit recognition: a preview is only confirmable when the recognizer ACCEPTED it. */
export const RECOGNITION_POLICY = Object.freeze({
  // Uses the recognizer's own threshold (symbolRecognizer DEFAULT_CONFIDENCE_THRESHOLD = 0.45):
  // ACCEPTED (>= 0.45) is confirmable; UNCERTAIN is shown but refused; REJECTED is cleared.
  confirmableStatus: 'ACCEPTED',
  rejectedAutoClearMs: 1500,
});
