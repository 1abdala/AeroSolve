/**
 * Hands-free Math Workspace — Phase 2: workspace gesture controller.
 * Synthetic gesture frames (builderSim) plus the real classifier / state machine.
 */
import { describe, it, expect } from 'vitest';
import {
  createWorkspaceGestureController,
  resetWorkspaceGestureController,
  stepWorkspaceGestureController,
  selectPaletteIndex,
  contextMatches,
  ruleFor,
  workspaceGestureUiKey,
} from '../services/workspaceGestureController.js';
import { HANDS_FREE_STAGES as S, WORKSPACE_ACTIONS as A, WORKSPACE_GESTURE_CONFIG as CFG } from '../services/workspaceGestureMap.js';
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
import { createGestureObserver } from '../services/gestureObserver.js';
import { createGestureScript } from './helpers/builderSim.js';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';

/**
 * Workspace pipeline as CameraPreview runs it: controller -> session, with the
 * digit preview owned by the "recognizer" (set by the test).
 */
function createWorkspace({ options } = {}) {
  const w = {
    ctrl: createWorkspaceGestureController(options),
    session: createHandsFreeSession(),
    preview: null, // { id, digit, confirmable }
    actions: [],
    ui: null,
    seq: 0,
  };
  w.showPreview = (digit, confirmable = true) => {
    w.seq += 1;
    w.preview = { id: `p${w.seq}`, digit, confirmable };
  };
  w.feed = (frames) => {
    for (const f of [].concat(frames)) {
      const r = stepWorkspaceGestureController(w.ctrl, f, {
        stage: w.session.stage,
        preview: w.preview ? { id: w.preview.id, confirmable: w.preview.confirmable } : null,
      });
      w.ctrl = r.state;
      w.ui = r.ui;
      for (const a of r.actions) {
        w.actions.push(a);
        if (a.type === A.CONFIRM_PREVIEW && w.preview && a.previewId === w.preview.id) {
          w.session = appendDigit(w.session, w.preview.digit);
          w.preview = null;
        } else if (a.type === A.DISCARD_PREVIEW) w.preview = null;
        else if (a.type === A.INSERT_ITEM) w.session = applyPaletteItem(w.session, a.itemId);
        else if (a.type === A.SUBMIT) w.session = completeVerification(submitAnswer(w.session));
        else if (a.type === A.RETRY) w.session = retry(w.session);
        else if (a.type === A.NEW_PROBLEM) w.session = newProblem(w.session);
      }
    }
  };
  w.count = (type) => w.actions.filter((a) => a.type === type).length;
  w.texts = () => w.actions.filter((a) => a.type === A.FEEDBACK).map((a) => a.text);
  w.expr = () => expressionText(w.session.tokens);
  return w;
}

/** Open hand long enough to arm, then pinch (one START). */
function openThenPinch(sim, w, openMs = 300, pinchMs = 100) {
  sim.pose('OPEN_PALM');
  w.feed(sim.hold(openMs));
  sim.pose('PINCH');
  w.feed(sim.hold(pinchMs));
}

function holdPose(sim, w, pose, ms, opts) {
  sim.pose(pose);
  w.feed(sim.hold(ms, opts));
}

/** Confirm a digit the normal way: preview appears, open hand, pinch. */
function writeAndConfirm(sim, w, digit) {
  sim.pose('OPEN_PALM');
  w.showPreview(digit);
  w.feed(sim.hold(300));
  sim.pose('PINCH');
  w.feed(sim.hold(100));
  sim.pose('OPEN_PALM');
  w.feed(sim.hold(250)); // releases the writing lock
}

/** Open the palette, move to the item, pinch it. */
function choose(sim, w, itemIndex, count) {
  holdPose(sim, w, 'TWO_FINGERS', 450, { x: 0.5 });
  const x = 0.15 + 0.7 * ((itemIndex + 0.5) / count);
  w.feed(sim.hold(250, { x }));
  sim.pose('PINCH');
  w.feed(sim.hold(100));
  sim.pose('OPEN_PALM');
  w.feed(sim.hold(250, { x: 0.5 }));
}

describe('Workspace gestures: pinch confirms a digit preview', () => {
  it('confirms once with an arm made after the preview appeared', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '7');
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(1);
    expect(w.expr()).toBe('7');
    expect(w.preview).toBeNull();
  });

  it('an arm from BEFORE the preview does not count (the stroke-ending pinch cannot confirm)', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(400)); // armed
    expect(w.ui.armed).toBe(true);
    w.showPreview('3'); // preview appears -> arm reset
    w.feed(sim.frame());
    expect(w.ui.armed).toBe(false);
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
    expect(w.texts().pop()).toMatch(/Open your hand/);
  });

  it('a pinch held from before the preview never confirms, and a too-quick re-pinch is refused', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    sim.pose('PINCH'); // still holding the writing pinch
    w.feed(sim.hold(100));
    w.showPreview('4');
    w.feed(sim.hold(500));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(66)); // < rearm 150 ms
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
  });

  it('a held pinch confirms exactly once (no duplicate digits)', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    w.showPreview('2');
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(300));
    sim.pose('PINCH');
    w.feed(sim.hold(3000));
    w.showPreview('2'); // even if a new preview appears while still pinching
    w.feed(sim.hold(1000));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(1);
    expect(w.session.tokens).toHaveLength(1);
  });

  it('the preview must be visible for the minimum time', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    sim.pose('OPEN_PALM');
    w.feed(sim.frame());
    w.showPreview('5');
    w.feed(sim.hold(200)); // 6 frames (165 ms): armed (>= 150 ms) but < 250 ms visible
    sim.pose('PINCH');
    w.feed(sim.frame());
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
    expect(w.texts().pop()).toMatch(/Check the digit first/);
  });

  it('every pinch START consumes the arm: a refused pinch needs a fresh open hand before the next one', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    sim.pose('OPEN_PALM');
    w.feed(sim.frame());
    w.showPreview('5');
    w.feed(sim.hold(200)); // armed, preview not yet visible long enough
    sim.pose('PINCH');
    w.feed(sim.hold(100)); // refused: too early, arm consumed
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(66)); // too short to re-arm
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
    expect(w.texts().pop()).toMatch(/Open your hand/);
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(200));
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(1);
  });

  it('a low-confidence preview is refused with guidance', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    w.showPreview('9', false);
    openThenPinch(sim, w);
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
    expect(w.texts().pop()).toMatch(/Low confidence/);
    expect(w.preview).not.toBeNull();
  });

  it('answer stage: a fist on a non-confirmable (rejected) preview discards it and never submits', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    for (const ch of '2+3=') {
      w.session = /\d/.test(ch) ? appendDigit(w.session, ch) : applyPaletteItem(w.session, ch === '+' ? 'PLUS' : 'EQUALS');
    }
    w.session = appendDigit(w.session, '5');
    expect(w.session.stage).toBe('ANSWER');
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(100));
    w.showPreview('1', false);
    holdPose(sim, w, 'FIST', 1200);
    expect(w.count(A.DISCARD_PREVIEW)).toBe(1);
    expect(w.count(A.SUBMIT)).toBe(0);
    expect(w.session.stage).toBe('ANSWER');
  });

  it('stale or poor pinch frames are refused', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    w.showPreview('1');
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(300));
    sim.pose('PINCH');
    w.feed(sim.frame({ fresh: false }));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(300));
    sim.pose('PINCH');
    w.feed(sim.frame({ quality: 0.2 }));
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(0);
  });

  it('a pinch with no preview is a writing pinch: no workspace action', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    openThenPinch(sim, w, 300, 600);
    expect(w.actions).toEqual([]);
  });

  it('the writing lock holds after a confirm until an open hand is seen', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    w.showPreview('8');
    openThenPinch(sim, w, 300, 400);
    expect(w.ui.writingLocked).toBe(true);
    holdPose(sim, w, 'FIST', 300);
    expect(w.ui.writingLocked).toBe(true);
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(100));
    expect(w.ui.writingLocked).toBe(true);
    w.feed(sim.hold(100));
    expect(w.ui.writingLocked).toBe(false);
  });
});

describe('Workspace gestures: fist discards a preview or submits an answer', () => {
  it('a 600 ms fist discards the preview once and keeps the expression', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    w.showPreview('6', false);
    holdPose(sim, w, 'FIST', 400);
    expect(w.count(A.DISCARD_PREVIEW)).toBe(0);
    w.feed(sim.hold(300));
    expect(w.count(A.DISCARD_PREVIEW)).toBe(1);
    expect(w.preview).toBeNull();
    expect(w.expr()).toBe('2');
  });

  it('the fist that discarded a preview never goes on to submit', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    choose(sim, w, 4, 6); // '='
    expect(w.session.stage).toBe(S.ANSWER);
    writeAndConfirm(sim, w, '2');
    w.showPreview('3');
    holdPose(sim, w, 'FIST', 3000);
    expect(w.count(A.DISCARD_PREVIEW)).toBe(1);
    expect(w.count(A.SUBMIT)).toBe(0);
    expect(w.session.stage).toBe(S.ANSWER);
  });

  it('a fist held 800 ms in answer entry submits once; shorter does nothing', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    choose(sim, w, 4, 6);
    writeAndConfirm(sim, w, '2');
    holdPose(sim, w, 'FIST', 600);
    expect(w.count(A.SUBMIT)).toBe(0);
    holdPose(sim, w, 'OPEN_PALM', 200);
    holdPose(sim, w, 'FIST', 2000);
    expect(w.count(A.SUBMIT)).toBe(1);
    expect(w.session.stage).toBe(S.CORRECT);
  });

  it('a fist in expression stage (no preview) does nothing', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '4');
    holdPose(sim, w, 'FIST', 2000);
    expect(w.actions.filter((a) => a.type !== A.CONFIRM_PREVIEW && a.type !== A.FEEDBACK)).toEqual([]);
  });

  it('a pose already held when its context appears never fires', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    holdPose(sim, w, 'FIST', 200);
    w.showPreview('5');
    w.feed(sim.hold(2000));
    expect(w.count(A.DISCARD_PREVIEW)).toBe(0);
  });

  it('a hold is cancelled when its context disappears mid-hold', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    w.showPreview('5');
    holdPose(sim, w, 'FIST', 300);
    w.preview = null; // e.g. the recognizer cleared it
    w.feed(sim.hold(1000));
    expect(w.count(A.DISCARD_PREVIEW)).toBe(0);
  });
});

describe('Workspace gestures: operator palette', () => {
  it('two fingers held 400 ms opens it; hand x highlights items', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    holdPose(sim, w, 'TWO_FINGERS', 300, { x: 0.2 });
    expect(w.ui.palette.open).toBe(false);
    w.feed(sim.hold(150));
    expect(w.ui.palette.open).toBe(true);
    expect(w.ui.palette.items).toEqual(['PLUS', 'MINUS', 'TIMES', 'DIVIDE', 'EQUALS', 'BACKSPACE']);
    expect(w.ui.palette.index).toBe(0);
    w.feed(sim.hold(100, { x: 0.8 }));
    expect(w.ui.palette.index).toBe(5);
  });

  it('pinch inserts the highlighted operator once and closes the palette', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    choose(sim, w, 2, 6); // ×
    expect(w.expr()).toBe('2 ×');
    expect(w.ui.palette.open).toBe(false);
    expect(w.count(A.INSERT_ITEM)).toBe(1);
  });

  it('moving while pinching does not change the chosen item', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    holdPose(sim, w, 'TWO_FINGERS', 450, { x: 0.2 }); // PLUS
    w.feed(sim.hold(200, { x: 0.2 }));
    sim.classifyAs('PINCH'); // fingers closing: pinch frames before START
    w.feed(sim.frame({ x: 0.8 }));
    sim.pose('PINCH');
    w.feed(sim.hold(100, { x: 0.8 }));
    expect(w.expr()).toBe('2 +');
  });

  it('the palette pinch needs an arm (open / two-finger frames first)', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    holdPose(sim, w, 'TWO_FINGERS', 450, { x: 0.2 });
    // pinch straight after a pinch-like gap: arm still set by two-finger frames -> allowed once
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(w.count(A.INSERT_ITEM)).toBe(1);
    // a second pinch without re-arming inserts nothing (palette closed anyway)
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(60));
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(w.count(A.INSERT_ITEM)).toBe(1);
  });

  it('= from the palette moves to answer entry (or explains why not)', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    choose(sim, w, 0, 6); // +
    choose(sim, w, 4, 6); // = refused: ends with an operator
    expect(w.session.stage).toBe(S.EXPRESSION);
    expect(w.session.message.text).toMatch(/ends with an operator/);
    writeAndConfirm(sim, w, '3');
    choose(sim, w, 4, 6);
    expect(w.session.stage).toBe(S.ANSWER);
    holdPose(sim, w, 'TWO_FINGERS', 450, { x: 0.5 });
    expect(w.ui.palette.items).toEqual(['TOGGLE_SIGN', 'DECIMAL', 'BACKSPACE', 'BACK_TO_EXPRESSION']);
  });

  it('open palm held 300 ms closes it; a short open palm does not', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    holdPose(sim, w, 'TWO_FINGERS', 450);
    holdPose(sim, w, 'OPEN_PALM', 200);
    expect(w.ui.palette.open).toBe(true);
    w.feed(sim.hold(150));
    expect(w.ui.palette.open).toBe(false);
    expect(w.count(A.INSERT_ITEM)).toBe(0);
  });

  it('losing the hand for 1 s closes it; a brief loss does not', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    holdPose(sim, w, 'TWO_FINGERS', 450);
    sim.lose();
    w.feed(sim.hold(500, { present: false }));
    expect(w.ui.palette.open).toBe(true);
    w.feed(sim.hold(600, { present: false }));
    expect(w.ui.palette.open).toBe(false);
  });

  it('a preview appearing closes the palette', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    holdPose(sim, w, 'TWO_FINGERS', 450);
    w.showPreview('1');
    w.feed(sim.frame());
    expect(w.ui.palette.open).toBe(false);
  });

  it('selectPaletteIndex uses hysteresis at item borders', () => {
    expect(selectPaletteIndex(0.05, null, 6)).toBe(0);
    expect(selectPaletteIndex(0.17, 0, 6)).toBe(0); // just over the border: stays
    expect(selectPaletteIndex(0.25, 0, 6)).toBe(1); // clearly inside item 1
    expect(selectPaletteIndex(1, 2, 6)).toBe(5);
    expect(selectPaletteIndex(null, 3, 6)).toBe(3);
    expect(selectPaletteIndex(0.5, 0, 0)).toBe(0);
  });
});

describe('Workspace gestures: thumbs-up by stage', () => {
  it('adds + while building the expression', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '9');
    holdPose(sim, w, 'THUMBS_UP', 600);
    expect(w.expr()).toBe('9 +');
    holdPose(sim, w, 'OPEN_PALM', 200);
    holdPose(sim, w, 'THUMBS_UP', 600); // second + refused by the session
    expect(w.expr()).toBe('9 +');
  });

  it('does nothing in answer entry; retries after INCORRECT; new problem after CORRECT', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    holdPose(sim, w, 'THUMBS_UP', 600);
    writeAndConfirm(sim, w, '3');
    choose(sim, w, 4, 6);
    holdPose(sim, w, 'THUMBS_UP', 600);
    expect(w.session.stage).toBe(S.ANSWER);
    expect(answerText(w.session.answer)).toBe('');
    writeAndConfirm(sim, w, '6');
    holdPose(sim, w, 'FIST', 1000);
    expect(w.session.stage).toBe(S.INCORRECT);
    holdPose(sim, w, 'THUMBS_UP', 700);
    expect(w.session.stage).toBe(S.ANSWER);
    expect(w.expr()).toBe('2 + 3');
    writeAndConfirm(sim, w, '5');
    holdPose(sim, w, 'FIST', 1000);
    expect(w.session.stage).toBe(S.CORRECT);
    holdPose(sim, w, 'THUMBS_UP', 700);
    expect(w.session.stage).toBe(S.EXPRESSION);
    expect(w.session.completed).toEqual([{ equation: '2 + 3 = 5' }]);
  });
});

describe('Workspace gestures: cooldown, tracking loss, context helpers', () => {
  it('actions are separated by the cooldown', () => {
    const sim = createGestureScript();
    const w = createWorkspace({ options: { cooldownMs: 1000 } });
    writeAndConfirm(sim, w, '9'); // confirm at ~t, cooldown 1 s
    holdPose(sim, w, 'THUMBS_UP', 450); // would fire at 400 ms but waits
    const tooEarly = w.count(A.INSERT_ITEM);
    w.feed(sim.hold(600));
    expect(tooEarly).toBe(0);
    expect(w.count(A.INSERT_ITEM)).toBe(1);
  });

  it('hand loss keeps the expression, the answer and the preview; resets holds and the arm', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    writeAndConfirm(sim, w, '2');
    choose(sim, w, 4, 6);
    writeAndConfirm(sim, w, '1');
    w.showPreview('4');
    holdPose(sim, w, 'FIST', 300);
    sim.lose();
    w.feed(sim.hold(1500, { present: false }));
    expect(w.ui.handPresent).toBe(false);
    expect(w.ui.armed).toBe(false);
    expect(w.ui.hold).toBeNull();
    expect(w.preview).not.toBeNull();
    expect(w.expr()).toBe('2');
    expect(answerText(w.session.answer)).toBe('1');
    // reacquire: continue normally
    sim.pose('OPEN_PALM');
    w.feed(sim.hold(300));
    sim.pose('PINCH');
    w.feed(sim.hold(100));
    expect(answerText(w.session.answer)).toBe('14');
  });

  it('commandPose is reported while a command pose is active', () => {
    const sim = createGestureScript();
    const w = createWorkspace();
    holdPose(sim, w, 'FIST', 100);
    expect(w.ui.commandPose).toBe(true);
    holdPose(sim, w, 'OPEN_PALM', 100);
    expect(w.ui.commandPose).toBe(false);
  });

  it('context predicates and rule lookup', () => {
    const exprNoPreview = { stage: S.EXPRESSION, preview: null };
    expect(contextMatches('idleExpression', exprNoPreview, false)).toBe(true);
    expect(contextMatches('idleExpression', exprNoPreview, true)).toBe(false);
    expect(contextMatches('preview', { stage: S.ANSWER, preview: { id: 'x' } }, false)).toBe(true);
    expect(contextMatches('preview', { stage: S.CORRECT, preview: { id: 'x' } }, false)).toBe(false);
    expect(ruleFor('FIST', { stage: S.ANSWER, preview: null }, false).action).toBe(A.SUBMIT);
    expect(ruleFor('FIST', { stage: S.ANSWER, preview: { id: 'x' } }, false).action).toBe(A.DISCARD_PREVIEW);
    expect(ruleFor('FIST', exprNoPreview, false)).toBeNull();
    expect(ruleFor('OPEN_PALM', exprNoPreview, false)).toBeNull();
  });

  it('reset keeps configuration; the ui key ignores invisible changes', () => {
    const c = createWorkspaceGestureController({ cooldownMs: 900 });
    const r = resetWorkspaceGestureController({ ...c, writingLock: true });
    expect(r.writingLock).toBe(false);
    expect(r.config.cooldownMs).toBe(900);
    expect(CFG.cooldownMs).toBe(350);
    const ui = { handPresent: true, armed: true, previewReady: false, palette: { open: false, items: [], index: 0 }, hold: null, writingLocked: false, commandPose: false };
    expect(workspaceGestureUiKey(ui)).toBe(workspaceGestureUiKey({ ...ui }));
    expect(workspaceGestureUiKey(ui)).not.toBe(workspaceGestureUiKey({ ...ui, armed: false }));
  });
});

describe('Workspace gestures: real classifier and state machine', () => {
  function createReal() {
    const observer = createGestureObserver({ enabled: true });
    const w = createWorkspace();
    let ts = 1000;
    w.real = (pose, ms, { x = 0.5, y = 0.72 } = {}) => {
      const n = Math.max(1, Math.round(ms / 33));
      for (let i = 0; i < n; i++) {
        const landmarks = buildSyntheticHand({ pose, originX: 1 - x, originY: y, scale: 0.6 });
        const snap = observer.processFrame({ landmarks, isConfirmed: true, timestampMs: ts });
        w.feed({
          timestampMs: ts,
          activeGesture: snap.activeGesture,
          classification: snap.classification,
          landmarks,
          isConfirmed: true,
          isFresh: true,
          events: snap.events,
        });
        ts += 33;
      }
    };
    return w;
  }

  it('preview -> open palm -> pinch confirms; two fingers opens the palette; fist submits', () => {
    const w = createReal();
    w.showPreview('2');
    w.real('OPEN_PALM', 400);
    w.real('PINCH', 200);
    expect(w.expr()).toBe('2');
    w.real('OPEN_PALM', 300);
    w.real('THUMBS_UP', 600);
    expect(w.expr()).toBe('2 +');
    w.real('OPEN_PALM', 300);
    w.showPreview('3');
    w.real('OPEN_PALM', 400);
    w.real('PINCH', 200);
    w.real('OPEN_PALM', 300);
    w.real('TWO_FINGERS', 600);
    expect(w.ui.palette.open).toBe(true);
    w.real('TWO_FINGERS', 300, { x: 0.15 + 0.7 * (4.5 / 6) }); // '='
    w.real('PINCH', 200, { x: 0.15 + 0.7 * (4.5 / 6) });
    expect(w.session.stage).toBe(S.ANSWER);
    w.real('OPEN_PALM', 300);
    w.showPreview('5');
    w.real('OPEN_PALM', 400);
    w.real('PINCH', 200);
    w.real('OPEN_PALM', 300);
    w.real('FIST', 1200);
    expect(w.session.stage).toBe(S.CORRECT);
    expect(w.session.result.studentEquation).toBe('2 + 3 = 5');
    expect(w.count(A.CONFIRM_PREVIEW)).toBe(3);
  });
});
