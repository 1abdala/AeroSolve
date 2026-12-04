/**
 * Gesture Graph Builder — GB4-A: Discrete Slope Animation (pure)
 *
 * For a confirmed line y = m·x + c, animate a separate WORKING COPY whose slope
 * changes in discrete steps while the intercept c stays fixed:
 *
 *     m_current = m_original + offset,   offset = (sum of ±step)
 *
 * All arithmetic is exact (BigInt fractions from GB1); the state itself stores
 * only JSON-safe values ("n/d" strings and numbers), so it can live in React
 * state without leaking BigInt. The original construction is never mutated —
 * saving is a separate, explicit operation (toAnimatedSummary + the GB2
 * addDerivedConstruction / replaceConstruction functions).
 *
 * Independent of React, MediaPipe and gesture input.
 */

import {
  makeFraction,
  fractionFromNumber,
  fractionToNumber,
  formatFraction,
  formatSlopeInterceptEquation,
  toGraphExpression,
  isZeroFraction,
  constructLineFromPoints,
  CONSTRUCTION_KINDS,
} from './graphConstruction';
import { fractionToExactString } from './graphConstructionController';

export const ANIMATION_STATUS = Object.freeze({
  READY: 'READY', // entered, not started: slope commands are ignored
  RUNNING: 'RUNNING', // slope commands are accepted
  PAUSED: 'PAUSED', // slope commands are ignored until resumed
});

export const ANIMATION_ERRORS = Object.freeze({
  VERTICAL: 'VERTICAL',
  INVALID_LINE: 'INVALID_LINE',
  INVALID_STEP: 'INVALID_STEP',
});

export const SLOPE_STEP_OPTIONS = Object.freeze([0.1, 0.25, 0.5, 1]);

export const DEFAULT_SLOPE_ANIMATION_CONFIG = Object.freeze({
  step: 0.25,
  maxAbsSlope: 20, // keeps the line drawable and the equation readable
  maxStep: 10,
  liveResolution: 0.01, // live hand control: the working slope sits on this grid
});

export const VERTICAL_ANIMATION_REASON =
  'Vertical lines (x = c) have no slope m to change, so slope animation is not available for them.';

const EXACT_PATTERN = /^-?\d+\/\d+$/;

/** Parse an "n/d" string into an exact fraction, or null. */
export function parseExactFraction(text) {
  if (typeof text !== 'string' || !EXACT_PATTERN.test(text)) return null;
  const [n, d] = text.split('/');
  if (BigInt(d) === 0n) return null;
  return makeFraction(BigInt(n), BigInt(d));
}

export function fractionAdd(a, b) {
  return makeFraction(a.n * b.d + b.n * a.d, a.d * b.d);
}

function fractionNeg(a) {
  return makeFraction(-a.n, a.d);
}

function fractionAbsGreaterThan(a, limit) {
  const abs = a.n < 0n ? -a.n : a.n;
  return abs > BigInt(limit) * a.d;
}

/**
 * Exact {m, c} of a confirmed construction record (plain summary), or null for
 * vertical / invalid lines. Uses the exact strings when present, otherwise
 * recomputes from the record's two points with the GB1 engine.
 */
export function exactLineOf(record) {
  if (!record || record.kind !== CONSTRUCTION_KINDS.FUNCTION) return null;
  const m = parseExactFraction(record.slopeExact);
  const c = parseExactFraction(record.interceptExact);
  if (m && c) return { m, c };
  if (!record.p1 || !record.p2) return null;
  const line = constructLineFromPoints(record.p1, record.p2);
  return line.ok && line.kind === CONSTRUCTION_KINDS.FUNCTION ? { m: line.slope, c: line.intercept } : null;
}

/** Validate a step size; returns the exact step fraction or null. */
export function resolveStep(step, maxStep = DEFAULT_SLOPE_ANIMATION_CONFIG.maxStep) {
  if (typeof step !== 'number' || !Number.isFinite(step) || !(step > 0) || step > maxStep) return null;
  try {
    const f = fractionFromNumber(step);
    return isZeroFraction(f) ? null : f;
  } catch {
    return null;
  }
}

function withMessage(state, type, text) {
  return { ...state, message: { type, text } };
}

/**
 * Start a slope animation for a confirmed construction.
 * @returns {{ ok: true, state: object } | { ok: false, error: string, message: string }}
 */
export function createSlopeAnimation(record, options = {}) {
  if (record && record.kind === CONSTRUCTION_KINDS.VERTICAL) {
    return { ok: false, error: ANIMATION_ERRORS.VERTICAL, message: VERTICAL_ANIMATION_REASON };
  }
  const exact = exactLineOf(record);
  if (!exact) return { ok: false, error: ANIMATION_ERRORS.INVALID_LINE, message: 'This line cannot be animated.' };
  const opts = options && typeof options === 'object' ? options : {};
  const maxStep = Number.isFinite(opts.maxStep) && opts.maxStep > 0 ? opts.maxStep : DEFAULT_SLOPE_ANIMATION_CONFIG.maxStep;
  const step = opts.step === undefined ? DEFAULT_SLOPE_ANIMATION_CONFIG.step : opts.step;
  if (!resolveStep(step, maxStep)) {
    return { ok: false, error: ANIMATION_ERRORS.INVALID_STEP, message: 'The slope step must be a positive number.' };
  }
  const maxAbsSlope =
    Number.isFinite(opts.maxAbsSlope) && opts.maxAbsSlope > 0 ? opts.maxAbsSlope : DEFAULT_SLOPE_ANIMATION_CONFIG.maxAbsSlope;
  return {
    ok: true,
    state: {
      sourceId: record.id ?? null,
      sourceLabel: record.label ?? null,
      sourceColor: record.color ?? null,
      sourceEquation: record.equation ?? formatSlopeInterceptEquation(exact.m, exact.c),
      baseSlopeExact: fractionToExactString(exact.m),
      interceptExact: fractionToExactString(exact.c),
      offsetExact: '0/1',
      step,
      maxStep,
      maxAbsSlope,
      status: ANIMATION_STATUS.READY,
      stepsTaken: 0,
      message: null,
    },
  };
}

function exactParts(state) {
  const base = parseExactFraction(state.baseSlopeExact);
  const c = parseExactFraction(state.interceptExact);
  const offset = parseExactFraction(state.offsetExact) || makeFraction(0n);
  return { base, c, offset, m: fractionAdd(base, offset) };
}

/**
 * Plain description of the current working copy (and the original).
 */
export function getAnimatedLine(state) {
  const { base, c, m, offset } = exactParts(state);
  return {
    kind: CONSTRUCTION_KINDS.FUNCTION,
    slopeExact: fractionToExactString(m),
    interceptExact: fractionToExactString(c),
    slopeText: formatFraction(m),
    interceptText: formatFraction(c),
    slopeValue: fractionToNumber(m),
    interceptValue: fractionToNumber(c),
    equation: formatSlopeInterceptEquation(m, c),
    expression: toGraphExpression(m, c),
    isHorizontal: isZeroFraction(m),
    plottable: true,
    changed: !isZeroFraction(offset),
    originalSlopeText: formatFraction(base),
    originalSlopeValue: fractionToNumber(base),
    stepText: formatFraction(resolveStep(state.step, state.maxStep) || makeFraction(0n)),
  };
}

export function startAnimation(state) {
  if (state.status !== ANIMATION_STATUS.READY) return state;
  return { ...state, status: ANIMATION_STATUS.RUNNING, message: { type: 'info', text: 'Animation started.' } };
}

export function pauseAnimation(state) {
  if (state.status !== ANIMATION_STATUS.RUNNING) return state;
  return { ...state, status: ANIMATION_STATUS.PAUSED, message: { type: 'info', text: 'Paused.' } };
}

export function resumeAnimation(state) {
  if (state.status !== ANIMATION_STATUS.PAUSED) return state;
  return { ...state, status: ANIMATION_STATUS.RUNNING, message: { type: 'info', text: 'Resumed.' } };
}

/** Start, pause or resume — whichever applies. */
export function toggleAnimation(state) {
  if (state.status === ANIMATION_STATUS.READY) return startAnimation(state);
  if (state.status === ANIMATION_STATUS.RUNNING) return pauseAnimation(state);
  return resumeAnimation(state);
}

/**
 * Change the slope by exactly one step (direction +1 or -1). Only while running;
 * the intercept never changes. Refuses to exceed ±maxAbsSlope.
 */
export function stepSlope(state, direction) {
  if (direction !== 1 && direction !== -1) return state;
  if (state.status !== ANIMATION_STATUS.RUNNING) {
    const text =
      state.status === ANIMATION_STATUS.PAUSED ? 'Paused — resume to change the slope.' : 'Press Start to change the slope.';
    return withMessage(state, 'info', text);
  }
  const step = resolveStep(state.step, state.maxStep);
  if (!step) return withMessage(state, 'error', 'Invalid slope step.');
  const { base, offset } = exactParts(state);
  const delta = direction === 1 ? step : fractionNeg(step);
  const nextOffset = fractionAdd(offset, delta);
  const nextM = fractionAdd(base, nextOffset);
  if (fractionAbsGreaterThan(nextM, state.maxAbsSlope)) {
    return withMessage(state, 'error', `Slope limit reached (|m| ≤ ${state.maxAbsSlope}).`);
  }
  const next = { ...state, offsetExact: fractionToExactString(nextOffset), stepsTaken: state.stepsTaken + 1 };
  const line = getAnimatedLine(next);
  const verb = direction === 1 ? 'increased' : 'decreased';
  return { ...next, message: { type: 'success', text: `Slope ${verb} to ${line.slopeText}: ${line.equation}` } };
}

export const increaseSlope = (state) => stepSlope(state, 1);
export const decreaseSlope = (state) => stepSlope(state, -1);

/**
 * Live (continuous) hand control: set the working slope to `slope`, clamped to
 * |m| <= maxAbsSlope and rounded to the 0.01 grid (so the equation stays readable),
 * intercept unchanged. Only while RUNNING. Returns the SAME object when nothing
 * changes, so React skips the re-render. No message: the panel shows the live
 * value; messages are reserved for grab / release / tracking transitions.
 */
export function setLiveSlope(state, slope) {
  if (!state || state.status !== ANIMATION_STATUS.RUNNING) return state;
  if (typeof slope !== 'number' || !Number.isFinite(slope)) return state;
  const limit = state.maxAbsSlope;
  const clamped = Math.max(-limit, Math.min(limit, slope));
  const res = DEFAULT_SLOPE_ANIMATION_CONFIG.liveResolution;
  const rounded = Number((Math.round(clamped / res) * res).toFixed(2));
  const { base, m } = exactParts(state);
  const target = fractionFromNumber(rounded === 0 ? 0 : rounded);
  if (target.n * m.d === m.n * target.d) return state;
  const offset = fractionAdd(target, fractionNeg(base));
  return { ...state, offsetExact: fractionToExactString(offset) };
}

/** Return the working copy to the original slope (status unchanged). */
export function resetAnimation(state) {
  return { ...state, offsetExact: '0/1', message: { type: 'info', text: 'Slope reset to the original.' } };
}

/** Change the step size; the current slope is kept. */
export function setAnimationStep(state, step) {
  if (!resolveStep(step, state.maxStep)) return withMessage(state, 'error', 'The slope step must be a positive number.');
  return { ...state, step, message: { type: 'info', text: `Step size set to ${step}.` } };
}

/**
 * Plain line summary of the working copy, ready for addDerivedConstruction /
 * replaceConstruction. Display points are (0, c) and (1, m + c).
 */
export function toAnimatedSummary(state) {
  const line = getAnimatedLine(state);
  const { m, c } = exactParts(state);
  return {
    kind: CONSTRUCTION_KINDS.FUNCTION,
    p1: { x: 0, y: fractionToNumber(c) },
    p2: { x: 1, y: fractionToNumber(fractionAdd(m, c)) },
    equation: line.equation,
    expression: line.expression,
    plottable: true,
    isHorizontal: line.isHorizontal,
    slopeText: line.slopeText,
    interceptText: line.interceptText,
    slopeValue: line.slopeValue,
    interceptValue: line.interceptValue,
    xValue: null,
    slopeExact: line.slopeExact,
    interceptExact: line.interceptExact,
    xExact: null,
  };
}

/**
 * Map a keyboard event to a slope animation command (panel-scoped shortcuts).
 * @returns {'increase'|'decrease'|'toggle'|'reset'|'finish'|null}
 */
export function slopeKeyCommand(key) {
  switch (key) {
    case 'ArrowUp':
    case '+':
    case '=':
      return 'increase';
    case 'ArrowDown':
    case '-':
    case '_':
      return 'decrease';
    case ' ':
    case 'p':
    case 'P':
      return 'toggle';
    case 'r':
    case 'R':
      return 'reset';
    case 'Escape':
      return 'finish';
    default:
      return null;
  }
}
