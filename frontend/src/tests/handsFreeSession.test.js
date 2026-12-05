/**
 * Hands-free Math Workspace — Phase 1: session state machine and gesture map.
 * Pure logic; the existing parser / evaluator / verifier decide correctness.
 */
import { describe, it, expect } from 'vitest';
import {
  createHandsFreeSession,
  appendDigit,
  appendOperator,
  backspace,
  clearExpression,
  enterEquals,
  checkExpressionReady,
  toggleSign,
  addDecimal,
  backToExpression,
  submitAnswer,
  completeVerification,
  retry,
  newProblem,
  applyPaletteItem,
  acceptsDigits,
  expressionText,
  answerText,
  answerTolerance,
} from '../services/handsFreeSession.js';
import {
  HANDS_FREE_STAGES as S,
  PALETTE_ITEMS,
  PALETTE_BY_STAGE,
  paletteItemsFor,
  HOLD_RULES,
  WORKSPACE_ACTIONS,
  WORKSPACE_GESTURE_CONFIG,
  RECOGNITION_POLICY,
} from '../services/workspaceGestureMap.js';
import { GESTURE_TYPES } from '../services/gestureRecognition.js';
import { DEFAULT_CONFIDENCE_THRESHOLD } from '../services/symbolRecognizer.js';

/** Build an expression from a compact string such as "12+3*4". */
function build(text, state = createHandsFreeSession()) {
  let s = state;
  for (const ch of text) s = /[0-9]/.test(ch) ? appendDigit(s, ch) : appendOperator(s, ch);
  return s;
}

function answer(s, text) {
  let out = s;
  for (const ch of text) {
    if (ch === '-') out = toggleSign(out);
    else if (ch === '.') out = addDecimal(out);
    else out = appendDigit(out, ch);
  }
  return out;
}

function solve(text, ans) {
  return completeVerification(submitAnswer(answer(enterEquals(build(text)), ans)));
}

describe('Hands-free session: expression building', () => {
  it('starts empty in EXPRESSION', () => {
    const s = createHandsFreeSession();
    expect(s.stage).toBe(S.EXPRESSION);
    expect(s.tokens).toEqual([]);
    expect(acceptsDigits(s)).toBe(true);
  });

  it('appends digits and operators; adjacent digits read as one number', () => {
    const s = build('12+3*4');
    expect(s.tokens.map((t) => t.value)).toEqual(['1', '2', '+', '3', '*', '4']);
    expect(expressionText(s.tokens)).toBe('12 + 3 × 4');
    expect(new Set(s.tokens.map((t) => t.id)).size).toBe(6);
  });

  it('rejects non-digits', () => {
    const s = appendDigit(createHandsFreeSession(), 'x');
    expect(s.tokens).toEqual([]);
    expect(s.message.type).toBe('error');
  });

  it('refuses an operator first or after another operator, with an explanation', () => {
    const first = appendOperator(createHandsFreeSession(), '+');
    expect(first.tokens).toEqual([]);
    expect(first.message.text).toMatch(/number before/);
    const twice = appendOperator(build('2+'), '*');
    expect(twice.tokens.map((t) => t.value)).toEqual(['2', '+']);
    expect(twice.message.text).toMatch(/Two operators/);
    expect(appendOperator(build('2'), '^').tokens).toHaveLength(1);
  });

  it('backspace and clear', () => {
    expect(backspace(build('23')).tokens.map((t) => t.value)).toEqual(['2']);
    expect(backspace(createHandsFreeSession()).message.text).toMatch(/already empty/);
    expect(clearExpression(build('2+3')).tokens).toEqual([]);
  });

  it('operators are only accepted while building the expression', () => {
    const s = enterEquals(build('2+3'));
    expect(appendOperator(s, '+').tokens).toHaveLength(3);
  });
});

describe('Hands-free session: equals and stage transition', () => {
  it('a valid expression moves to ANSWER with an empty answer', () => {
    const s = enterEquals(build('2+3'));
    expect(s.stage).toBe(S.ANSWER);
    expect(s.answer).toEqual({ sign: '+', chars: [] });
    expect(s.message.text).toBe('2 + 3 = ? — now write your answer.');
  });

  it('refuses = for empty, unfinished or zero-division expressions', () => {
    expect(enterEquals(createHandsFreeSession()).stage).toBe(S.EXPRESSION);
    const dangling = enterEquals(build('2+'));
    expect(dangling.stage).toBe(S.EXPRESSION);
    expect(dangling.message.text).toMatch(/ends with an operator/);
    const div0 = enterEquals(build('8/0'));
    expect(div0.stage).toBe(S.EXPRESSION);
    expect(div0.message.text).toMatch(/division by zero/);
    expect(checkExpressionReady(build('7').tokens)).toEqual({ ok: true, error: null });
  });

  it('←expr returns to the expression keeping the tokens', () => {
    const s = backToExpression(answer(enterEquals(build('2+3')), '5'));
    expect(s.stage).toBe(S.EXPRESSION);
    expect(expressionText(s.tokens)).toBe('2 + 3');
    expect(s.answer.chars).toEqual([]);
  });
});

describe('Hands-free session: answer entry', () => {
  it('builds multi-digit, decimal and negative answers separately from the expression', () => {
    let s = enterEquals(build('2+3'));
    s = answer(s, '-12.5');
    expect(answerText(s.answer)).toBe('-12.5');
    expect(s.tokens).toHaveLength(3); // the expression is untouched
  });

  it('decimal rules: leading 0, only one point', () => {
    let s = addDecimal(enterEquals(build('1/2')));
    expect(s.answer.chars).toEqual(['0', '.']);
    s = addDecimal(appendDigit(s, '5'));
    expect(s.message.text).toMatch(/already has a decimal/);
    expect(answerText(s.answer)).toBe('0.5');
  });

  it('answer backspace removes characters, then the sign, then explains', () => {
    let s = answer(enterEquals(build('2+3')), '-5');
    s = backspace(s);
    expect(answerText(s.answer)).toBe('-');
    s = backspace(s);
    expect(answerText(s.answer)).toBe('');
    expect(backspace(s).message.text).toMatch(/←expr/);
  });
});

describe('Hands-free session: submission and verification', () => {
  it('rejects empty or meaningless answers', () => {
    const s = enterEquals(build('2+3'));
    expect(submitAnswer(s).stage).toBe(S.ANSWER);
    expect(submitAnswer(s).message.text).toMatch(/Write your answer/);
    expect(submitAnswer(toggleSign(s)).stage).toBe(S.ANSWER); // only "-"
    expect(submitAnswer(toggleSign(s)).message.text).toMatch(/Write your answer/);
    // a lone decimal point becomes "0." (a real number), so it may be submitted
    expect(answerText(addDecimal(s).answer)).toBe('0.');
    expect(submitAnswer(addDecimal(s)).stage).toBe(S.VERIFYING);
  });

  it('cannot submit outside ANSWER', () => {
    expect(submitAnswer(build('2+3')).stage).toBe(S.EXPRESSION);
  });

  it('submission enters VERIFYING, then CORRECT with green equation and records it', () => {
    const v = submitAnswer(answer(enterEquals(build('2+3')), '5'));
    expect(v.stage).toBe(S.VERIFYING);
    expect(v.message.text).toBe('Verifying…');
    const c = completeVerification(v);
    expect(c.stage).toBe(S.CORRECT);
    expect(c.result).toMatchObject({ isCorrect: true, studentEquation: '2 + 3 = 5', correctAnswer: '5' });
    expect(c.completed).toEqual([{ equation: '2 + 3 = 5' }]);
    expect(c.tokens).toHaveLength(3); // expression itself never mutated
  });

  it('an incorrect answer keeps the student answer and shows the correct one with an explanation', () => {
    const r = solve('2+3*4', '20'); // left-to-right mistake
    expect(r.stage).toBe(S.INCORRECT);
    expect(r.result.studentAnswer).toBe('20');
    expect(r.result.correctAnswer).toBe('14');
    expect(r.result.correctEquation).toBe('2 + 3 × 4 = 14');
    expect(r.result.explanation).toBeTruthy();
    expect(r.result.categoryLabel).toBe('Order of Operations');
    expect(r.completed).toEqual([]);
    expect(r.message.text).toMatch(/correct answer is 14/);
  });

  it('retry keeps the expression and previous attempts; a correct retry completes it', () => {
    let s = solve('2+3', '6');
    s = retry(s);
    expect(s.stage).toBe(S.ANSWER);
    expect(s.answer.chars).toEqual([]);
    expect(expressionText(s.tokens)).toBe('2 + 3');
    s = completeVerification(submitAnswer(answer(s, '5')));
    expect(s.stage).toBe(S.CORRECT);
    expect(s.attempts).toEqual([{ answer: '6', isCorrect: false }, { answer: '5', isCorrect: true }]);
  });

  it('new problem starts fresh but keeps verified equations', () => {
    const s = newProblem(solve('2+3', '5'));
    expect(s.stage).toBe(S.EXPRESSION);
    expect(s.tokens).toEqual([]);
    expect(s.completed).toEqual([{ equation: '2 + 3 = 5' }]);
    const again = appendDigit(s, '1');
    expect(again.tokens[0].id).not.toBe('hf_1'); // ids never repeat within a session
  });

  it('negative and decimal results', () => {
    expect(solve('3-10', '-7').stage).toBe(S.CORRECT);
    expect(solve('10/4', '2.5').stage).toBe(S.CORRECT);
    expect(solve('3-10', '7').stage).toBe(S.INCORRECT);
  });

  it('non-terminating results accept a correctly rounded answer with >= 2 decimals only', () => {
    expect(solve('10/3', '3.33').stage).toBe(S.CORRECT);
    expect(solve('10/3', '3.333').stage).toBe(S.CORRECT);
    expect(solve('2/3', '0.67').stage).toBe(S.CORRECT);
    expect(solve('2/3', '0.66').stage).toBe(S.INCORRECT); // not correctly rounded
    expect(solve('10/3', '3.3').stage).toBe(S.INCORRECT); // one decimal is not enough
    expect(solve('10/3', '3').stage).toBe(S.INCORRECT);
    expect(answerTolerance({ sign: '+', chars: ['5'] })).toBeUndefined();
    expect(answerTolerance({ sign: '+', chars: ['3', '.', '3', '3'] })).toBeCloseTo(0.005, 9);
  });

  it('integers still compare exactly', () => {
    expect(solve('2+3', '5.00').stage).toBe(S.CORRECT);
    expect(solve('2+3', '5.001').stage).toBe(S.INCORRECT);
  });

  it('completeVerification is a no-op outside VERIFYING; retry only from INCORRECT', () => {
    const s = build('2');
    expect(completeVerification(s)).toBe(s);
    expect(retry(s)).toBe(s);
  });

  it('digits are refused while verifying or showing a result', () => {
    const v = submitAnswer(answer(enterEquals(build('2+3')), '5'));
    expect(acceptsDigits(v)).toBe(false);
    expect(appendDigit(v, '1').answer.chars).toEqual(['5']);
  });

  it('state stays JSON-safe', () => {
    const s = solve('10/3', '3.33');
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe('Hands-free session: palette items', () => {
  it('expression palette: operators, =, ⌫', () => {
    let s = build('2');
    s = applyPaletteItem(s, 'TIMES');
    expect(expressionText(s.tokens)).toBe('2 ×');
    s = applyPaletteItem(s, 'BACKSPACE');
    s = applyPaletteItem(appendOperator(s, '+'), 'MINUS'); // refused: two operators
    expect(s.message.text).toMatch(/Two operators/);
    s = applyPaletteItem(appendDigit(s, '3'), 'EQUALS');
    expect(s.stage).toBe(S.ANSWER);
  });

  it('answer palette: ±, decimal, ⌫, ←expr', () => {
    let s = enterEquals(build('1-3'));
    s = applyPaletteItem(appendDigit(applyPaletteItem(s, 'TOGGLE_SIGN'), '2'), 'DECIMAL');
    expect(answerText(s.answer)).toBe('-2.');
    s = applyPaletteItem(s, 'BACKSPACE');
    expect(answerText(s.answer)).toBe('-2');
    s = applyPaletteItem(s, 'BACK_TO_EXPRESSION');
    expect(s.stage).toBe(S.EXPRESSION);
    expect(applyPaletteItem(s, 'NOPE').message.type).toBe('error');
  });
});

describe('Hands-free gesture map (configuration)', () => {
  it('palette contents per stage reference defined items', () => {
    for (const ids of Object.values(PALETTE_BY_STAGE)) for (const id of ids) expect(PALETTE_ITEMS[id]).toBeDefined();
    expect(paletteItemsFor(S.EXPRESSION).map((i) => i.label)).toEqual(['+', '−', '×', '÷', '=', '⌫']);
    expect(paletteItemsFor(S.ANSWER).map((i) => i.label)).toEqual(['±', '.', '⌫', '←expr']);
    expect(paletteItemsFor(S.CORRECT)).toEqual([]);
  });

  it('only gestures the classifier actually recognises are mapped', () => {
    const supported = new Set([GESTURE_TYPES.FIST, GESTURE_TYPES.TWO_FINGERS, GESTURE_TYPES.THUMBS_UP]);
    for (const r of HOLD_RULES) {
      expect(supported.has(r.pose)).toBe(true);
      expect(Object.values(WORKSPACE_ACTIONS)).toContain(r.action);
      expect(r.holdMs).toBeGreaterThan(0);
    }
    // open palm (rest / re-arm pose) and pinch (writing / confirm) never act through a hold
    expect(HOLD_RULES.some((r) => r.pose === GESTURE_TYPES.OPEN_PALM || r.pose === GESTURE_TYPES.PINCH)).toBe(false);
  });

  it('each pose has at most one meaning per context', () => {
    const keys = HOLD_RULES.map((r) => `${r.pose}|${r.when}`);
    expect(new Set(keys).size).toBe(keys.length);
    // fist: discard needs a preview, submit needs answer stage without a preview
    const fist = HOLD_RULES.filter((r) => r.pose === GESTURE_TYPES.FIST).map((r) => r.when);
    expect(fist).toEqual(['preview', 'idleAnswer']);
  });

  it('uses the recognizer threshold and sane timings', () => {
    expect(DEFAULT_CONFIDENCE_THRESHOLD).toBe(0.45);
    expect(RECOGNITION_POLICY.confirmableStatus).toBe('ACCEPTED');
    expect(WORKSPACE_GESTURE_CONFIG.minQuality).toBe(0.6);
    expect(WORKSPACE_GESTURE_CONFIG.pinchMinQuality).toBe(0.35);
    expect(WORKSPACE_GESTURE_CONFIG.rearmMs).toBe(150);
  });
});
