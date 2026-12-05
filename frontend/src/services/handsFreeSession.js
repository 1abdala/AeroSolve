/**
 * Hands-free Math Workspace — session state machine (pure, JSON-safe)
 *
 *   EXPRESSION --'=' (valid)--> ANSWER --submit--> VERIFYING --> CORRECT | INCORRECT
 *        ^                        |                                 |         |
 *        +------ backToExpression +        newProblem <-------------+  retry -+--> ANSWER
 *
 * Expression tokens, the answer buffer, and the verification result are kept
 * as separate fields; the answer is never appended to the expression until it
 * has been verified correct. '=' is a stage change, not a token (the parser does
 * not support '='). The existing math engine decides correctness:
 * parseExpression / evaluateExpression / verifyAnswer are reused unchanged.
 *
 * Digit previews are NOT part of this state (they live with the recognizer and
 * the gesture controller); this module only receives confirmed digits.
 */

import { parseExpression, ParseError } from './expressionParser';
import { evaluateExpression, EvaluationError } from './expressionEvaluator';
import { verifyAnswer } from './solutionVerifier';
import { translateCategoryLabel } from './educationalFeedback';
import { HANDS_FREE_STAGES, PALETTE_ITEMS } from './workspaceGestureMap';

const STAGES = HANDS_FREE_STAGES;
const DISPLAY = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const OPERATORS = new Set(['+', '-', '*', '/']);

function msg(state, type, text) {
  return { ...state, message: { type, text } };
}

export function createHandsFreeSession(completed = []) {
  return {
    stage: STAGES.EXPRESSION,
    tokens: [], // { id, type: 'digit' | 'operator', value, display }
    answer: { sign: '+', chars: [] }, // chars: digits and at most one '.'
    pendingResult: null, // set while VERIFYING
    result: null, // last verification result (CORRECT / INCORRECT)
    attempts: [], // answers already submitted for this expression
    completed: Array.isArray(completed) ? completed : [], // verified equations
    message: null,
    nextId: 1,
  };
}

function token(state, type, value) {
  const t = { id: `hf_${state.nextId}`, type, value, display: DISPLAY[value] || value };
  return { tokens: [...state.tokens, t], nextId: state.nextId + 1 };
}

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

/** "12 + 3 × 4" (adjacent digits form one number). */
export function expressionText(tokens) {
  let out = '';
  let prevDigit = false;
  for (const t of tokens || []) {
    if (t.type === 'digit') {
      out += prevDigit || out === '' ? t.display : ` ${t.display}`;
      prevDigit = true;
    } else {
      out += `${out === '' ? '' : ' '}${t.display}`;
      prevDigit = false;
    }
  }
  return out;
}

/** The answer as typed, e.g. "-2.5" (empty string when nothing entered). */
export function answerText(answer) {
  const a = answer || { sign: '+', chars: [] };
  const body = a.chars.join('');
  return `${a.sign === '-' ? '-' : ''}${body}`;
}

function lastToken(state) {
  return state.tokens[state.tokens.length - 1] || null;
}

// ---------------------------------------------------------------------------
// Expression building
// ---------------------------------------------------------------------------

export function appendDigit(state, digit) {
  const d = String(digit);
  if (!/^[0-9]$/.test(d)) return msg(state, 'error', `"${d}" is not a digit.`);
  if (state.stage === STAGES.EXPRESSION) {
    return { ...state, ...token(state, 'digit', d), message: { type: 'success', text: `Added ${d}.` } };
  }
  if (state.stage === STAGES.ANSWER) {
    const answer = { ...state.answer, chars: [...state.answer.chars, d] };
    return { ...state, answer, message: { type: 'success', text: `Answer: ${answerText(answer)}` } };
  }
  return msg(state, 'info', 'Finish or retry this problem first.');
}

export function appendOperator(state, value) {
  if (!OPERATORS.has(value)) return msg(state, 'error', 'Unsupported operator.');
  if (state.stage !== STAGES.EXPRESSION) return msg(state, 'info', 'Operators can only be added while building the expression.');
  const last = lastToken(state);
  if (!last) return msg(state, 'error', `Write a number before ${DISPLAY[value]}.`);
  if (last.type === 'operator') {
    return msg(state, 'error', `Two operators in a row are not allowed — use ⌫ to change ${last.display}.`);
  }
  return { ...state, ...token(state, 'operator', value), message: { type: 'success', text: `Added ${DISPLAY[value]}.` } };
}

/** ⌫: last expression token, or last answer character. */
export function backspace(state) {
  if (state.stage === STAGES.EXPRESSION) {
    if (state.tokens.length === 0) return msg(state, 'info', 'The expression is already empty.');
    const removed = lastToken(state);
    return { ...state, tokens: state.tokens.slice(0, -1), message: { type: 'info', text: `Removed ${removed.display}.` } };
  }
  if (state.stage === STAGES.ANSWER) {
    if (state.answer.chars.length === 0) {
      if (state.answer.sign === '-') return { ...state, answer: { sign: '+', chars: [] }, message: { type: 'info', text: 'Removed −.' } };
      return msg(state, 'info', 'The answer is empty — choose ←expr to edit the expression.');
    }
    return { ...state, answer: { ...state.answer, chars: state.answer.chars.slice(0, -1) }, message: null };
  }
  return state;
}

export function clearExpression(state) {
  if (state.stage !== STAGES.EXPRESSION) return state;
  return { ...state, tokens: [], message: { type: 'info', text: 'Expression cleared.' } };
}

const PARSE_MESSAGES = {
  EMPTY_EXPRESSION: 'Write an expression first.',
  UNEXPECTED_END: 'The expression ends with an operator — add a number.',
  CONSECUTIVE_OPERATORS: 'Two operators in a row are not allowed.',
  UNEXPECTED_OPERATOR: 'The expression cannot start with an operator.',
  UNSUPPORTED_UNARY: 'Negative numbers cannot be written inside the expression.',
};

/** Check whether the expression can take an answer; returns { ok, error }. */
export function checkExpressionReady(tokens) {
  if (!tokens || tokens.length === 0) return { ok: false, error: PARSE_MESSAGES.EMPTY_EXPRESSION };
  try {
    parseExpression(tokens);
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: PARSE_MESSAGES[e.code] || `The expression is not complete (${e.message}).` };
    return { ok: false, error: 'The expression could not be read.' };
  }
  try {
    evaluateExpression(tokens);
  } catch (e) {
    if (e instanceof EvaluationError && e.code === 'DIVISION_BY_ZERO') {
      return { ok: false, error: 'This expression has no value (division by zero) — change it before adding =.' };
    }
    return { ok: false, error: 'This expression cannot be evaluated.' };
  }
  return { ok: true, error: null };
}

/** '=': validate, then move to answer entry. */
export function enterEquals(state) {
  if (state.stage !== STAGES.EXPRESSION) return state;
  const ready = checkExpressionReady(state.tokens);
  if (!ready.ok) return msg(state, 'error', ready.error);
  return {
    ...state,
    stage: STAGES.ANSWER,
    answer: { sign: '+', chars: [] },
    attempts: [],
    result: null,
    message: { type: 'info', text: `${expressionText(state.tokens)} = ? — now write your answer.` },
  };
}

// ---------------------------------------------------------------------------
// Answer entry
// ---------------------------------------------------------------------------

export function toggleSign(state) {
  if (state.stage !== STAGES.ANSWER) return state;
  const sign = state.answer.sign === '-' ? '+' : '-';
  return { ...state, answer: { ...state.answer, sign }, message: null };
}

export function addDecimal(state) {
  if (state.stage !== STAGES.ANSWER) return state;
  if (state.answer.chars.includes('.')) return msg(state, 'error', 'The answer already has a decimal point.');
  const chars = state.answer.chars.length === 0 ? ['0', '.'] : [...state.answer.chars, '.'];
  return { ...state, answer: { ...state.answer, chars }, message: null };
}

export function backToExpression(state) {
  if (state.stage !== STAGES.ANSWER) return state;
  return {
    ...state,
    stage: STAGES.EXPRESSION,
    answer: { sign: '+', chars: [] },
    attempts: [],
    message: { type: 'info', text: 'Back to the expression — add = again when it is ready.' },
  };
}

/** Number of decimals the student typed (0 when none). */
function typedDecimals(answer) {
  const i = answer.chars.indexOf('.');
  return i < 0 ? 0 : answer.chars.length - i - 1;
}

/**
 * Comparison tolerance. Integers compare exactly (verifier policy). For an
 * answer typed with >= 2 decimals, accept the correctly rounded value of a
 * non-terminating result (e.g. 10 ÷ 3 -> 3.33): |answer - exact| <= half a unit
 * in the last typed place. Otherwise the verifier default (1e-6) applies.
 */
export function answerTolerance(answer) {
  const d = typedDecimals(answer);
  return d >= 2 ? 0.5 * 10 ** -d + 1e-12 : undefined;
}

/** Submit: validate the buffer, verify with the existing engine, enter VERIFYING. */
export function submitAnswer(state) {
  if (state.stage !== STAGES.ANSWER) return msg(state, 'info', 'Add = and write an answer before submitting.');
  const digits = state.answer.chars.filter((c) => c !== '.');
  if (digits.length === 0) return msg(state, 'error', 'Write your answer before submitting.');
  const candidate = answerText(state.answer);
  const tolerance = answerTolerance(state.answer);
  const res = verifyAnswer(state.tokens, candidate, tolerance === undefined ? {} : { tolerance });

  if (res.status === 'INVALID_CANDIDATE') {
    return msg(state, 'error', 'That answer is not a number — check it and try again.');
  }
  if (res.status === 'EVALUATION_ERROR') {
    return msg(state, 'error', res.error && res.error.message ? res.error.message : 'The expression could not be evaluated.');
  }
  const expr = expressionText(state.tokens);
  const diag = res.heuristicDiagnostic || null;
  const result = {
    isCorrect: Boolean(res.isCorrect),
    status: res.status,
    expression: expr,
    studentAnswer: candidate,
    correctAnswer: res.reference ? res.reference.formatted : null,
    studentEquation: `${expr} = ${candidate}`,
    correctEquation: res.reference ? `${expr} = ${res.reference.formatted}` : null,
    explanation: !res.isCorrect && diag && diag.message ? diag.message : null,
    categoryLabel: !res.isCorrect && diag ? translateCategoryLabel(diag.category) || null : null,
  };
  return {
    ...state,
    stage: STAGES.VERIFYING,
    pendingResult: result,
    attempts: [...state.attempts, { answer: candidate, isCorrect: result.isCorrect }],
    message: { type: 'info', text: 'Verifying…' },
  };
}

/** Leave VERIFYING (called after the minimum display time). */
export function completeVerification(state) {
  if (state.stage !== STAGES.VERIFYING || !state.pendingResult) return state;
  const r = state.pendingResult;
  if (r.isCorrect) {
    return {
      ...state,
      stage: STAGES.CORRECT,
      result: r,
      pendingResult: null,
      completed: [...state.completed, { equation: r.studentEquation }],
      message: { type: 'success', text: `Correct! ${r.studentEquation}` },
    };
  }
  return {
    ...state,
    stage: STAGES.INCORRECT,
    result: r,
    pendingResult: null,
    message: { type: 'error', text: `Not correct: ${r.studentAnswer}. The correct answer is ${r.correctAnswer}.` },
  };
}

/** INCORRECT -> ANSWER with an empty answer; the expression and past attempts are kept. */
export function retry(state) {
  if (state.stage !== STAGES.INCORRECT) return state;
  return {
    ...state,
    stage: STAGES.ANSWER,
    answer: { sign: '+', chars: [] },
    message: { type: 'info', text: `Try again: ${expressionText(state.tokens)} = ?` },
  };
}

/** Start a new expression; verified equations are kept. */
export function newProblem(state) {
  return { ...createHandsFreeSession(state.completed), nextId: state.nextId, message: { type: 'info', text: 'New expression — write the first number.' } };
}

/** Apply a palette item (or the thumbs-up "+" shortcut). */
export function applyPaletteItem(state, itemId) {
  const item = PALETTE_ITEMS[itemId];
  if (!item) return msg(state, 'error', 'Unknown palette item.');
  switch (item.kind) {
    case 'operator':
      return appendOperator(state, item.value);
    case 'equals':
      return enterEquals(state);
    case 'backspace':
      return backspace(state);
    case 'sign':
      return toggleSign(state);
    case 'decimal':
      return addDecimal(state);
    case 'back':
      return backToExpression(state);
    default:
      return state;
  }
}

/** Is the session in a stage where digits can be written and previewed? */
export function acceptsDigits(state) {
  return state.stage === STAGES.EXPRESSION || state.stage === STAGES.ANSWER;
}
