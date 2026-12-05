/**
 * Hands-free Math Workspace — end-to-end scenarios A–E.
 *
 * Pipeline, as CameraPreview runs it:
 *   synthetic landmarks -> real gesture observer (classifier + state machine)
 *   -> workspace gesture controller -> hands-free session -> verifyAnswer.
 * Recognition results are given in the predictSymbol result shape, with the
 * status the recognizer's own threshold would assign; previews go through
 * previewFromRecognition, and air-writing ownership through
 * handsFreeWritingAllowed / handTrackingModeOptions (the functions CameraPreview
 * passes to the hand-tracking hook).
 *
 * No webcam is involved: this proves the logic, not real-world recognition.
 */
import { describe, it, expect } from 'vitest';
import { createGestureObserver } from '../services/gestureObserver.js';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';
import {
  createWorkspaceGestureController,
  stepWorkspaceGestureController,
  handsFreeWritingAllowed,
  handTrackingModeOptions,
} from '../services/workspaceGestureController.js';
import { HANDS_FREE_STAGES as S, WORKSPACE_ACTIONS as A, PALETTE_BY_STAGE } from '../services/workspaceGestureMap.js';
import {
  createHandsFreeSession,
  appendDigit,
  applyPaletteItem,
  submitAnswer,
  completeVerification,
  retry,
  newProblem,
  expressionText,
  answerText,
} from '../services/handsFreeSession.js';
import { previewFromRecognition, describeHandsFreeStatus, STATUS_KEYS } from '../services/handsFreeStatus.js';
import { DEFAULT_CONFIDENCE_THRESHOLD } from '../services/symbolRecognizer.js';

/** A predictSymbol-shaped result; status from the recognizer's threshold. */
function recognition(digit, confidence) {
  const runnerUp = digit === '7' ? '1' : '7';
  return {
    topPrediction: digit,
    confidence,
    candidates: [
      { label: digit, score: confidence },
      { label: runnerUp, score: Math.max(0, 1 - confidence - 0.01) },
    ],
    allScores: {},
    status: confidence >= DEFAULT_CONFIDENCE_THRESHOLD ? 'ACCEPTED' : 'UNCERTAIN',
  };
}

const EXPRESSION_ITEMS = PALETTE_BY_STAGE[S.EXPRESSION];
const paletteX = (itemId) => {
  const i = EXPRESSION_ITEMS.indexOf(itemId);
  return 0.15 + 0.7 * ((i + 0.5) / EXPRESSION_ITEMS.length);
};

function createApp() {
  const observer = createGestureObserver({ enabled: true });
  const app = {
    ctrl: createWorkspaceGestureController(),
    session: createHandsFreeSession(),
    strokes: 0, // the air-writing buffer (stroke count)
    recognitionResult: null,
    dismissed: null,
    previewRef: null,
    seq: 0,
    ui: null,
    actions: [],
    ts: 1000,
    log: [],
  };

  app.preview = () => {
    const src =
      app.recognitionResult && app.recognitionResult !== app.dismissed && app.strokes > 0 ? app.recognitionResult : null;
    return previewFromRecognition(src);
  };
  const syncPreviewRef = () => {
    const p = app.preview();
    if (!p) app.previewRef = null;
    else if (!app.previewRef || app.previewRef.source !== app.recognitionResult) {
      app.seq += 1;
      app.previewRef = { id: `hfp_${app.seq}`, source: app.recognitionResult, digit: p.digit, confirmable: p.status === 'ACCEPTED' };
    }
  };
  app.writingAllowed = () =>
    handsFreeWritingAllowed({ stage: app.session.stage, previewShowing: Boolean(app.preview()), gestureUi: app.ui });
  app.hookOptions = () =>
    handTrackingModeOptions({ activeView: 'workspace', workspaceMode: 'handsfree', writingAllowed: app.writingAllowed() });

  const clearWriting = () => {
    app.strokes = 0;
    app.recognitionResult = null;
  };
  const finishPreview = (confirm) => {
    const ref = app.previewRef;
    app.previewRef = null;
    if (ref) app.dismissed = ref.source;
    if (confirm && ref) app.session = appendDigit(app.session, ref.digit);
    clearWriting();
  };
  const apply = (a) => {
    app.actions.push(a);
    if (a.type === A.CONFIRM_PREVIEW && app.previewRef && app.previewRef.id === a.previewId && app.previewRef.confirmable) finishPreview(true);
    else if (a.type === A.DISCARD_PREVIEW && app.previewRef && app.previewRef.id === a.previewId) finishPreview(false);
    else if (a.type === A.INSERT_ITEM) app.session = applyPaletteItem(app.session, a.itemId);
    else if (a.type === A.SUBMIT) {
      app.session = submitAnswer(app.session);
      clearWriting();
    } else if (a.type === A.RETRY) {
      app.session = retry(app.session);
      clearWriting();
    } else if (a.type === A.NEW_PROBLEM) {
      app.session = newProblem(app.session);
      clearWriting();
    }
  };

  /** Feed `ms` of a hand pose (or no hand) through the real observer. */
  app.hand = (pose, ms, { x = 0.5, y = 0.72, present = true } = {}) => {
    const n = Math.max(1, Math.round(ms / 33));
    for (let i = 0; i < n; i++) {
      const landmarks = present ? buildSyntheticHand({ pose, originX: 1 - x, originY: y, scale: 0.6 }) : null;
      const snap = observer.processFrame({ landmarks, isConfirmed: present, timestampMs: app.ts });
      syncPreviewRef();
      const r = stepWorkspaceGestureController(
        app.ctrl,
        {
          timestampMs: app.ts,
          activeGesture: snap.activeGesture,
          classification: snap.classification,
          landmarks,
          isConfirmed: present,
          isFresh: present,
          events: snap.events,
        },
        { stage: app.session.stage, preview: app.previewRef }
      );
      app.ctrl = r.state;
      app.ui = r.ui;
      r.actions.forEach(apply);
      app.ts += 33;
    }
  };

  /** Air-write a digit: only possible when the hook would not pause writing. */
  app.write = (digit, confidence = 0.93) => {
    app.hand('OPEN_PALM', 250); // releases any confirm-pinch lock
    expect(app.hookOptions().pauseAirWriting).toBe(false);
    app.hand('PINCH', 400, { x: 0.45 }); // the writing stroke (ignored by the controller)
    app.strokes += 1;
    app.hand('OPEN_PALM', 50);
    app.recognitionResult = recognition(digit, confidence); // after the 450 ms debounce
    expect(app.hookOptions().pauseAirWriting).toBe(true); // the preview now owns the pinch
  };
  app.confirm = () => {
    app.hand('OPEN_PALM', 350);
    app.hand('PINCH', 200);
    app.hand('OPEN_PALM', 250);
  };
  app.palette = (itemId) => {
    app.hand('OPEN_PALM', 250);
    app.hand('TWO_FINGERS', 600);
    expect(app.ui.palette.open).toBe(true);
    const x = paletteX(itemId);
    app.hand('TWO_FINGERS', 300, { x });
    app.hand('PINCH', 200, { x });
    app.hand('OPEN_PALM', 250);
  };
  app.plus = () => {
    app.hand('OPEN_PALM', 250);
    app.hand('THUMBS_UP', 600);
    app.hand('OPEN_PALM', 250);
  };
  /** Thumbs-up on a result card (600 ms hold rule + classifier entry). */
  app.thumbsUp = () => {
    app.hand('OPEN_PALM', 250);
    app.hand('THUMBS_UP', 900);
    app.hand('OPEN_PALM', 250);
  };
  app.submit = () => {
    app.hand('OPEN_PALM', 250);
    app.hand('FIST', 1100);
    app.hand('OPEN_PALM', 100);
  };
  app.verify = () => {
    expect(app.session.stage).toBe(S.VERIFYING);
    app.session = completeVerification(app.session); // CameraPreview does this after 400 ms
  };
  app.expr = () => expressionText(app.session.tokens);
  app.count = (type) => app.actions.filter((a) => a.type === type).length;
  return app;
}

describe('Scenario A — correct answer: 2 + 3 = 5', () => {
  it('writes, confirms, builds, answers and turns green', () => {
    const app = createApp();
    app.write('2');
    expect(app.expr()).toBe(''); // recognition alone never inserts
    app.confirm();
    expect(app.expr()).toBe('2');
    app.plus();
    expect(app.expr()).toBe('2 +');
    app.write('3');
    app.confirm();
    app.palette('EQUALS');
    expect(app.session.stage).toBe(S.ANSWER);
    app.write('5');
    app.confirm();
    expect(answerText(app.session.answer)).toBe('5');
    app.submit();
    app.verify();
    expect(app.session.stage).toBe(S.CORRECT);
    expect(app.session.result.isCorrect).toBe(true);
    expect(app.session.result.studentEquation).toBe('2 + 3 = 5');
    expect(describeHandsFreeStatus({ session: app.session, preview: null, gestureUi: app.ui, cameraActive: true, handDetected: true }).tone).toBe('success');
    expect(app.count(A.CONFIRM_PREVIEW)).toBe(3);
  });
});

describe('Scenario B — incorrect answer', () => {
  it('2 + 3 answered 6: red, keeps 6, shows 5 with an explanation, and retry works', () => {
    const app = createApp();
    app.write('2');
    app.confirm();
    app.plus();
    app.write('3');
    app.confirm();
    app.palette('EQUALS');
    app.write('6');
    app.confirm();
    app.submit();
    app.verify();
    expect(app.session.stage).toBe(S.INCORRECT);
    const r = app.session.result;
    expect(r.isCorrect).toBe(false);
    expect(r.studentAnswer).toBe('6');
    expect(r.correctAnswer).toBe('5');
    expect(r.studentEquation).toBe('2 + 3 = 6');
    expect(typeof r.explanation).toBe('string');
    expect(r.explanation.length).toBeGreaterThan(0);
    expect(describeHandsFreeStatus({ session: app.session, preview: null, gestureUi: app.ui, cameraActive: true, handDetected: true }).tone).toBe('error');

    // Thumbs-up = retry: same expression, empty answer.
    app.thumbsUp();
    expect(app.session.stage).toBe(S.ANSWER);
    expect(app.expr()).toBe('2 + 3');
    expect(answerText(app.session.answer)).toBe('');
    app.write('5');
    app.confirm();
    app.submit();
    app.verify();
    expect(app.session.stage).toBe(S.CORRECT);
    expect(app.session.attempts).toHaveLength(2);
  });
});

describe('Scenario C — low confidence', () => {
  it('a pinch cannot accept it, a fist discards it, then a rewrite is confirmed', () => {
    const app = createApp();
    app.write('2');
    app.confirm();
    app.plus();
    app.write('3', DEFAULT_CONFIDENCE_THRESHOLD - 0.15); // UNCERTAIN
    expect(app.preview().status).toBe('UNCERTAIN');
    expect(
      describeHandsFreeStatus({ session: app.session, preview: app.preview(), gestureUi: app.ui, cameraActive: true, handDetected: true }).key
    ).toBe(STATUS_KEYS.LOW_CONFIDENCE);
    app.confirm(); // refused
    expect(app.expr()).toBe('2 +');
    expect(app.actions.filter((a) => a.type === A.FEEDBACK).pop().text).toMatch(/Low confidence/);
    app.hand('FIST', 800); // discard
    app.hand('OPEN_PALM', 250);
    expect(app.count(A.DISCARD_PREVIEW)).toBe(1);
    expect(app.preview()).toBeNull();
    expect(app.strokes).toBe(0);
    expect(app.expr()).toBe('2 +');
    app.write('3'); // rewrite, confident
    app.confirm();
    expect(app.expr()).toBe('2 + 3');
  });
});

describe('Scenario D — multi-digit numbers', () => {
  it('12 + 34 = 46 with digits written one at a time', () => {
    const app = createApp();
    app.write('1');
    app.confirm();
    app.write('2');
    app.confirm();
    expect(app.expr()).toBe('12');
    app.plus();
    app.write('3');
    app.confirm();
    app.write('4');
    app.confirm();
    expect(app.expr()).toBe('12 + 34');
    app.palette('EQUALS');
    app.write('4');
    app.confirm();
    app.write('6');
    app.confirm();
    expect(answerText(app.session.answer)).toBe('46');
    app.submit();
    app.verify();
    expect(app.session.stage).toBe(S.CORRECT);
    expect(app.session.result.studentEquation).toBe('12 + 34 = 46');
  });
});

describe('Scenario E — tracking loss keeps everything', () => {
  it('losing the hand mid-problem keeps the expression, answer and the waiting preview', () => {
    const app = createApp();
    app.write('2');
    app.confirm();
    app.plus();
    app.write('3');
    app.confirm();
    app.palette('EQUALS');
    app.write('5');
    // Hand leaves the frame for 2 s with a preview waiting.
    app.hand(null, 2000, { present: false });
    expect(app.ui.handPresent).toBe(false);
    expect(app.expr()).toBe('2 + 3');
    expect(app.session.stage).toBe(S.ANSWER);
    expect(app.preview().digit).toBe('5');
    expect(app.count(A.CONFIRM_PREVIEW)).toBe(2); // 2 and 3 confirmed; 5 still waiting
    expect(
      describeHandsFreeStatus({ session: app.session, preview: app.preview(), gestureUi: app.ui, cameraActive: true, handDetected: false }).key
    ).toBe(STATUS_KEYS.WAITING_PINCH);
    // Hand returns: it must re-arm before the pinch counts, then all continues.
    app.hand('PINCH', 200);
    expect(answerText(app.session.answer)).toBe('');
    app.confirm();
    expect(answerText(app.session.answer)).toBe('5');
    app.submit();
    app.verify();
    expect(app.session.stage).toBe(S.CORRECT);
  });

  it('losing the hand during a hold cancels it (no accidental submit)', () => {
    const app = createApp();
    app.write('2');
    app.confirm();
    app.plus();
    app.write('3');
    app.confirm();
    app.palette('EQUALS');
    app.write('5');
    app.confirm();
    app.hand('FIST', 500);
    app.hand(null, 300, { present: false });
    app.hand('FIST', 500);
    expect(app.session.stage).toBe(S.ANSWER);
    expect(app.count(A.SUBMIT)).toBe(0);
  });
});

describe('Hands-free flow guards', () => {
  it('a correct result continues to a new problem with thumbs-up, keeping the solved list', () => {
    const app = createApp();
    app.write('4');
    app.confirm();
    app.palette('EQUALS');
    app.write('4');
    app.confirm();
    app.submit();
    app.verify();
    expect(app.session.stage).toBe(S.CORRECT);
    app.thumbsUp();
    expect(app.session.stage).toBe(S.EXPRESSION);
    expect(app.session.tokens).toHaveLength(0);
    expect(app.session.completed.map((c) => c.equation)).toEqual(['4 = 4']);
  });

  it('writing is never allowed while verifying or showing a result', () => {
    const app = createApp();
    app.write('1');
    app.confirm();
    app.palette('EQUALS');
    app.write('1');
    app.confirm();
    app.submit();
    expect(app.hookOptions().pauseAirWriting).toBe(true);
    app.verify();
    expect(app.hookOptions().pauseAirWriting).toBe(true);
  });
});
