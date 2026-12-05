/**
 * Hands-free Math Workspace — panel rendering, status text and the third tab.
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import HandsFreeWorkspace, { HandsFreeCameraStatus } from '../components/HandsFreeWorkspace';
import ExpressionWorkspace from '../components/ExpressionWorkspace';
import {
  createHandsFreeSession,
  appendDigit,
  appendOperator,
  enterEquals,
  submitAnswer,
  completeVerification,
} from '../services/handsFreeSession';
import { describeHandsFreeStatus, gestureHints, STATUS_KEYS, stageStepIndex } from '../services/handsFreeStatus';
import { HANDS_FREE_STAGES as S, HOLD_RULES } from '../services/workspaceGestureMap';

const html = (props) => renderToString(React.createElement(HandsFreeWorkspace, props));
const text = (markup) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

function built(expr, answer) {
  let s = createHandsFreeSession();
  for (const ch of expr) s = /\d/.test(ch) ? appendDigit(s, ch) : appendOperator(s, ch);
  if (answer === undefined) return s;
  s = enterEquals(s);
  for (const ch of answer) s = appendDigit(s, ch);
  return s;
}
const finished = (expr, answer) => completeVerification(submitAnswer(built(expr, answer)));
const accepted = (digit, confidence = 0.92) => ({ digit, confidence, status: 'ACCEPTED', candidates: [{ label: digit, score: confidence }, { label: '7', score: 0.05 }] });
const armedUi = { handPresent: true, armed: true, previewReady: true, palette: { open: false, items: [], index: 0 }, hold: null, writingLocked: false, commandPose: null };

describe('Hands-free status line', () => {
  const base = { preview: null, gestureUi: null, cameraActive: true, handDetected: true, drawing: false, recognizing: false };

  it('asks for the camera when it is off, but still shows results', () => {
    expect(describeHandsFreeStatus({ ...base, session: createHandsFreeSession(), cameraActive: false }).key).toBe(STATUS_KEYS.CAMERA_OFF);
    expect(describeHandsFreeStatus({ ...base, session: finished('2+3', '5'), cameraActive: false }).key).toBe(STATUS_KEYS.CORRECT);
  });

  it('distinguishes no hand, writing, recognising and the idle stages', () => {
    const s = built('2+3');
    expect(describeHandsFreeStatus({ ...base, session: s, handDetected: false }).key).toBe(STATUS_KEYS.NO_HAND);
    expect(describeHandsFreeStatus({ ...base, session: s, drawing: true }).key).toBe(STATUS_KEYS.WRITING);
    expect(describeHandsFreeStatus({ ...base, session: s, recognizing: true }).key).toBe(STATUS_KEYS.RECOGNIZING);
    const idle = describeHandsFreeStatus({ ...base, session: s });
    expect(idle.key).toBe(STATUS_KEYS.EXPRESSION);
    expect(idle.title).toBe('2 + 3');
    const ans = describeHandsFreeStatus({ ...base, session: built('2+3', '') });
    expect(ans.key).toBe(STATUS_KEYS.ANSWER);
    expect(ans.title).toBe('2 + 3 = ?');
  });

  it('a preview is "waiting" until armed, then "pinch to add"; low confidence and rejection say so', () => {
    const s = built('2');
    expect(describeHandsFreeStatus({ ...base, session: s, preview: accepted('3') }).key).toBe(STATUS_KEYS.WAITING_PINCH);
    expect(describeHandsFreeStatus({ ...base, session: s, preview: accepted('3'), gestureUi: armedUi }).key).toBe(STATUS_KEYS.PREVIEW_READY);
    const low = describeHandsFreeStatus({ ...base, session: s, preview: { digit: '3', confidence: 0.3, status: 'UNCERTAIN' }, gestureUi: armedUi });
    expect(low.key).toBe(STATUS_KEYS.LOW_CONFIDENCE);
    expect(low.detail).toMatch(/fist/);
    expect(describeHandsFreeStatus({ ...base, session: s, preview: { digit: '3', confidence: 0.1, status: 'REJECTED' } }).key).toBe(STATUS_KEYS.NOT_RECOGNISED);
  });

  it('the palette status names the highlighted item', () => {
    const ui = { ...armedUi, palette: { open: true, items: ['PLUS', 'MINUS', 'TIMES', 'DIVIDE', 'EQUALS', 'BACKSPACE'], index: 2 } };
    const st = describeHandsFreeStatus({ ...base, session: built('2'), gestureUi: ui });
    expect(st.key).toBe(STATUS_KEYS.PALETTE);
    expect(st.title).toMatch(/×/);
  });

  it('maps every stage onto the three progress steps', () => {
    expect(stageStepIndex(S.EXPRESSION)).toBe(0);
    expect(stageStepIndex(S.ANSWER)).toBe(1);
    expect(stageStepIndex(S.VERIFYING)).toBe(2);
    expect(stageStepIndex(S.CORRECT)).toBe(2);
    expect(stageStepIndex(S.INCORRECT)).toBe(2);
  });
});

describe('Hands-free gesture hints come from the rule table', () => {
  it('every hint text matches a HOLD_RULES entry or a pinch/palm hint', () => {
    const hints = gestureHints({ session: built('2'), preview: null, gestureUi: armedUi });
    const ruleHints = new Set(HOLD_RULES.map((r) => r.hint));
    for (const h of hints) {
      if (!h.id.startsWith('pinch-') && !h.id.startsWith('palm-')) expect(ruleHints.has(h.text)).toBe(true);
    }
  });

  it('a preview offers pinch-to-add and fist-to-discard, nothing that edits the expression', () => {
    const hints = gestureHints({ session: built('2'), preview: accepted('3'), gestureUi: armedUi });
    const ids = hints.map((h) => h.id);
    expect(ids).toContain('pinch-confirm');
    expect(ids).toContain('FIST-DISCARD_PREVIEW');
    expect(ids.some((id) => id.startsWith('TWO_FINGERS') || id.startsWith('THUMBS_UP'))).toBe(false);
  });

  it('a low-confidence preview does not offer pinch-to-add', () => {
    const ids = gestureHints({ session: built('2'), preview: { digit: '3', confidence: 0.3, status: 'UNCERTAIN' }, gestureUi: armedUi }).map((h) => h.id);
    expect(ids).not.toContain('pinch-confirm');
    expect(ids).toContain('FIST-DISCARD_PREVIEW');
  });

  it('the active hold shows progress on its own chip only', () => {
    const rule = HOLD_RULES.find((r) => r.action === 'SUBMIT');
    const ui = { ...armedUi, hold: { action: rule.action, itemId: null, hint: rule.hint, progress: 0.5 } };
    const hints = gestureHints({ session: built('2+3', '5'), preview: null, gestureUi: ui });
    const active = hints.filter((h) => h.active);
    expect(active).toHaveLength(1);
    expect(active[0].progress).toBe(0.5);
  });

  it('results offer only thumbs-up continuation', () => {
    const ok = gestureHints({ session: finished('2+3', '5'), preview: null, gestureUi: armedUi }).map((h) => h.id);
    expect(ok).toEqual(['THUMBS_UP-NEW_PROBLEM']);
    const bad = gestureHints({ session: finished('2+3', '6'), preview: null, gestureUi: armedUi }).map((h) => h.id);
    expect(bad).toEqual(['THUMBS_UP-RETRY']);
  });
});

describe('HandsFreeWorkspace panel', () => {
  it('renders the stages, the expression chips and the operator palette', () => {
    const m = html({ session: built('12+3'), cameraActive: true, handDetected: true });
    expect(m).toContain('id="hf-step-build"');
    expect(m).toMatch(/<li[^>]*aria-current="step"[^>]*id="hf-step-build"/);
    const t = text(m);
    expect(t).toContain('12');
    expect(t).toContain('+');
    expect(m).toContain('id="btn-hf-item-plus"');
    expect(m).toContain('id="btn-hf-item-equals"');
    expect(m).not.toContain('id="btn-hf-submit"');
  });

  it('answer stage shows the typed answer, answer tools and Submit', () => {
    const m = html({ session: built('2+3', '5'), cameraActive: true });
    expect(m).toContain('id="hf-answer"');
    expect(text(m)).toMatch(/=\s+5/);
    expect(m).toContain('id="btn-hf-item-toggle_sign"');
    expect(m).toContain('id="btn-hf-submit"');
    expect(m).not.toContain('id="btn-hf-item-plus"');
  });

  it('an accepted preview shows the digit, confidence, alternatives and an enabled Add button', () => {
    const m = html({ session: built('2'), preview: accepted('3'), cameraActive: true, gestureUi: armedUi });
    expect(m).toContain('id="hf-preview"');
    expect(m).toContain('hf-preview-accepted');
    expect(m).toContain('92%');
    expect(text(m)).toContain('Also possible: 7 (5%)');
    expect(m).not.toMatch(/id="btn-hf-confirm"[^>]*disabled/);
    // Digit and palette buttons are locked while a preview waits.
    expect(m).toMatch(/id="btn-hf-digit-1"[^>]*disabled/);
  });

  it('a low-confidence preview cannot be added', () => {
    const m = html({ session: built('2'), preview: { digit: '3', confidence: 0.3, status: 'UNCERTAIN', candidates: [] }, cameraActive: true });
    expect(m).toContain('hf-preview-uncertain');
    expect(m).toMatch(/id="btn-hf-confirm"[^>]*disabled/);
  });

  it('correct result: green card with the full equation', () => {
    const m = html({ session: finished('2+3', '5'), cameraActive: true });
    expect(m).toContain('hf-result-correct');
    expect(text(m)).toContain('2 + 3 = 5');
    expect(m).toContain('id="btn-hf-new"');
    expect(m).not.toContain('id="hf-preview"');
    expect(m).not.toContain('id="hf-palette"');
  });

  it('incorrect result: red card keeps the student answer and shows the correct one with an explanation', () => {
    const m = html({ session: finished('2+3', '6'), cameraActive: true });
    expect(m).toContain('hf-result-incorrect');
    expect(m).toMatch(/id="hf-student-answer"[^>]*>6</);
    expect(m).toMatch(/id="hf-correct-answer"[^>]*>5</);
    expect(m).toContain('id="hf-explanation"');
    expect(m).toContain('id="btn-hf-retry"');
  });

  it('verifying shows a spinner card', () => {
    const m = html({ session: submitAnswer(built('2+3', '5')), cameraActive: true });
    expect(m).toContain('hf-result-verifying');
  });

  it('camera status overlay shows stage, hand and the preview digit', () => {
    const m = renderToString(React.createElement(HandsFreeCameraStatus, { session: built('2+3', ''), preview: accepted('5'), handDetected: true }));
    expect(text(m)).toContain('Write your answer');
    expect(text(m)).toContain('Hand detected');
    expect(m).toContain('hf-camera-digit is-ready');
  });
});

describe('ExpressionWorkspace third tab', () => {
  const baseProps = { tokens: [], onBackspace: () => {}, onClearAll: () => {} };

  it('without a hands-free panel only Solver and Practice tabs exist', () => {
    const m = renderToString(React.createElement(ExpressionWorkspace, baseProps));
    expect(m).toContain('tab-mode-solver');
    expect(m).toContain('tab-mode-practice');
    expect(m).not.toContain('tab-mode-handsfree');
  });

  it('with a panel, the Hands-free tab appears; in that mode only the panel replaces the editor', () => {
    const panel = React.createElement('div', { id: 'hf-probe' }, 'probe');
    const solver = renderToString(React.createElement(ExpressionWorkspace, { ...baseProps, handsFreePanel: panel, mode: 'solver' }));
    expect(solver).toContain('tab-mode-handsfree');
    expect(solver).not.toContain('hf-probe');
    expect(solver).toContain('id="btn-expr-backspace"');

    const hf = renderToString(React.createElement(ExpressionWorkspace, { ...baseProps, handsFreePanel: panel, mode: 'handsfree' }));
    expect(hf).toContain('hf-probe');
    expect(hf).toMatch(/<button[^>]*aria-selected="true"[^>]*id="tab-mode-handsfree"/);
    expect(hf).not.toContain('id="btn-expr-backspace"');
    expect(hf).not.toContain('practice-workspace-section');
    expect(hf).not.toContain('btn-solve-expression');
  });
});

describe('rejected scribbles', () => {
  it('offer fist-to-discard (never fist-to-submit) in the answer stage', () => {
    const ids = gestureHints({ session: built('2+3', '5'), preview: { digit: '1', confidence: 0.1, status: 'REJECTED' }, gestureUi: armedUi }).map((h) => h.id);
    expect(ids).toContain('FIST-DISCARD_PREVIEW');
    expect(ids).not.toContain('FIST-SUBMIT');
    expect(ids).not.toContain('pinch-confirm');
  });
});
