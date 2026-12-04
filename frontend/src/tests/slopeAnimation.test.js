/**
 * AeroSolve — Gesture Graph Builder (GB4-A)
 * Discrete slope animation: exact steps, fixed intercept, working copy,
 * start / pause / resume / reset, explicit save or replace.
 */
import { describe, it, expect } from 'vitest';
import {
  createSlopeAnimation,
  getAnimatedLine,
  startAnimation,
  pauseAnimation,
  resumeAnimation,
  toggleAnimation,
  increaseSlope,
  decreaseSlope,
  resetAnimation,
  setAnimationStep,
  toAnimatedSummary,
  parseExactFraction,
  exactLineOf,
  resolveStep,
  ANIMATION_STATUS,
  ANIMATION_ERRORS,
  VERTICAL_ANIMATION_REASON,
} from '../services/slopeAnimation.js';
import {
  createConstructionState,
  placePoint,
  confirmConstruction,
  addDerivedConstruction,
  replaceConstruction,
  toLineSummary,
} from '../services/graphConstructionController.js';
import { constructLineFromPoints, lineContainsPoint } from '../services/graphConstruction.js';
import { analyzeGraphExpression } from '../services/graphFunctionEvaluator.js';

const P = (x, y) => ({ x, y });

function confirmed(a, b) {
  let s = createConstructionState();
  s = confirmConstruction(placePoint(placePoint(s, a, 0.5), b, 0.5));
  return { state: s, record: s.constructions[0] };
}

const running = (record, opts) => startAnimation(createSlopeAnimation(record, opts).state);
const repeat = (state, fn, n) => Array.from({ length: n }).reduce((s) => fn(s), state);

describe('GB4-A: exact helpers', () => {
  it('parses exact "n/d" strings', () => {
    expect(parseExactFraction('6/4')).toEqual({ n: 3n, d: 2n });
    expect(parseExactFraction('-1/3')).toEqual({ n: -1n, d: 3n });
    expect(parseExactFraction('1/0')).toBeNull();
    expect(parseExactFraction('0.5')).toBeNull();
    expect(parseExactFraction(null)).toBeNull();
  });

  it('line summaries carry JSON-safe exact strings', () => {
    const summary = toLineSummary(constructLineFromPoints(P(1, 2), P(4, 3)));
    expect(summary.slopeExact).toBe('1/3');
    expect(summary.interceptExact).toBe('5/3');
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
    const v = toLineSummary(constructLineFromPoints(P(2, 0), P(2, 1)));
    expect(v.xExact).toBe('2/1');
    expect(v.slopeExact).toBeNull();
  });

  it('exactLineOf uses exact strings or falls back to the points', () => {
    const { record } = confirmed(P(1, 2), P(4, 3));
    expect(exactLineOf(record)).toEqual({ m: { n: 1n, d: 3n }, c: { n: 5n, d: 3n } });
    const legacy = { ...record, slopeExact: undefined, interceptExact: undefined };
    expect(exactLineOf(legacy)).toEqual({ m: { n: 1n, d: 3n }, c: { n: 5n, d: 3n } });
  });

  it('validates step sizes', () => {
    expect(resolveStep(0.25)).toEqual({ n: 1n, d: 4n });
    expect(resolveStep(0)).toBeNull();
    expect(resolveStep(-1)).toBeNull();
    expect(resolveStep(NaN)).toBeNull();
    expect(resolveStep(100)).toBeNull();
  });
});

describe('GB4-A: creating an animation', () => {
  it('creates a READY working copy with the default 0.25 step', () => {
    const { record } = confirmed(P(0, 1), P(2, 5));
    const res = createSlopeAnimation(record);
    expect(res.ok).toBe(true);
    expect(res.state).toMatchObject({ sourceId: 1, sourceLabel: 'L1', step: 0.25, status: ANIMATION_STATUS.READY });
    expect(getAnimatedLine(res.state)).toMatchObject({ equation: 'y = 2x + 1', slopeText: '2', interceptText: '1', changed: false });
    expect(JSON.parse(JSON.stringify(res.state))).toEqual(res.state); // JSON-safe, no BigInt
  });

  it('rejects vertical lines with an explanation', () => {
    const { record } = confirmed(P(2, -1), P(2, 3));
    const res = createSlopeAnimation(record);
    expect(res.ok).toBe(false);
    expect(res.error).toBe(ANIMATION_ERRORS.VERTICAL);
    expect(res.message).toBe(VERTICAL_ANIMATION_REASON);
  });

  it('rejects invalid lines and steps', () => {
    expect(createSlopeAnimation(null).error).toBe(ANIMATION_ERRORS.INVALID_LINE);
    const { record } = confirmed(P(0, 0), P(1, 1));
    expect(createSlopeAnimation(record, { step: 0 }).error).toBe(ANIMATION_ERRORS.INVALID_STEP);
  });
});

describe('GB4-A: slope steps', () => {
  it('increases and decreases a positive slope with a fixed intercept', () => {
    const { record } = confirmed(P(0, 1), P(2, 5)); // y = 2x + 1
    let s = running(record);
    s = increaseSlope(s);
    expect(getAnimatedLine(s)).toMatchObject({ slopeText: '2.25', interceptText: '1', equation: 'y = 2.25x + 1' });
    s = decreaseSlope(decreaseSlope(s));
    expect(getAnimatedLine(s)).toMatchObject({ slopeText: '1.75', interceptText: '1', equation: 'y = 1.75x + 1' });
  });

  it('crosses zero (horizontal) and becomes negative', () => {
    const { record } = confirmed(P(0, -2), P(2, -1.5)); // y = 0.25x - 2
    let s = running(record);
    s = decreaseSlope(s);
    expect(getAnimatedLine(s)).toMatchObject({ slopeText: '0', equation: 'y = -2', isHorizontal: true });
    s = decreaseSlope(s);
    expect(getAnimatedLine(s)).toMatchObject({ slopeText: '-0.25', equation: 'y = -0.25x - 2' });
  });

  it('animates a horizontal line', () => {
    const { record } = confirmed(P(-2, 3), P(4, 3)); // y = 3
    let s = increaseSlope(running(record));
    expect(getAnimatedLine(s).equation).toBe('y = 0.25x + 3');
    s = decreaseSlope(decreaseSlope(s));
    expect(getAnimatedLine(s).equation).toBe('y = -0.25x + 3');
  });

  it('keeps non-terminating originals exact (1/3 + 1/4 = 7/12)', () => {
    const { record } = confirmed(P(1, 2), P(4, 3)); // y = (1/3)x + 5/3
    const s = increaseSlope(running(record));
    const line = getAnimatedLine(s);
    expect(line.slopeText).toBe('7/12');
    expect(line.interceptText).toBe('5/3');
    expect(line.equation).toBe('y = (7/12)x + 5/3');
    expect(analyzeGraphExpression(line.expression).status).toBe('valid');
  });

  it('never drifts: 400 steps up and 400 down return exactly to the original', () => {
    const { record } = confirmed(P(0, 0.5), P(3, 1.5));
    let s = running(record, { step: 0.1, maxAbsSlope: 100 });
    s = repeat(s, increaseSlope, 400);
    expect(getAnimatedLine(s).slopeExact).toBe('121/3'); // 1/3 + 40
    s = repeat(s, decreaseSlope, 400);
    expect(getAnimatedLine(s).slopeExact).toBe('1/3');
    expect(getAnimatedLine(s).changed).toBe(false);
    // 0.1 added 3 times is exactly 0.3 (no binary drift)
    const t = repeat(running(confirmed(P(0, 0), P(1, 0)).record, { step: 0.1 }), increaseSlope, 3);
    expect(getAnimatedLine(t).slopeText).toBe('0.3');
  });

  it('uses a configurable step and keeps the slope when the step changes', () => {
    const { record } = confirmed(P(0, 1), P(2, 5));
    let s = increaseSlope(running(record, { step: 0.5 }));
    expect(getAnimatedLine(s).slopeText).toBe('2.5');
    s = increaseSlope(setAnimationStep(s, 1));
    expect(getAnimatedLine(s).slopeText).toBe('3.5');
    expect(setAnimationStep(s, -2).step).toBe(1);
    expect(setAnimationStep(s, -2).message.type).toBe('error');
  });

  it('every point of the working copy has the fixed intercept (0, c)', () => {
    const { record } = confirmed(P(-1, -1), P(3, 5)); // y = 1.5x + 0.5
    let s = running(record);
    for (let i = 0; i < 12; i++) {
      s = i % 3 === 0 ? decreaseSlope(s) : increaseSlope(s);
      const sum = toAnimatedSummary(s);
      expect(sum.interceptExact).toBe('1/2');
      expect(lineContainsPoint(constructLineFromPoints(sum.p1, sum.p2), { x: 0, y: 0.5 })).toBe(true);
    }
  });

  it('refuses to exceed the slope limit', () => {
    const { record } = confirmed(P(0, 0), P(1, 1));
    const s = repeat(running(record, { step: 1, maxAbsSlope: 3 }), increaseSlope, 5);
    expect(getAnimatedLine(s).slopeText).toBe('3');
    expect(s.message.type).toBe('error');
  });
});

describe('GB4-A: start, pause, resume, reset', () => {
  const { record } = confirmed(P(0, 1), P(2, 5));

  it('ignores slope commands until started', () => {
    const s = increaseSlope(createSlopeAnimation(record).state);
    expect(getAnimatedLine(s).slopeText).toBe('2');
    expect(s.message.text).toMatch(/Start/);
  });

  it('pauses and resumes; commands are ignored while paused', () => {
    let s = increaseSlope(running(record));
    s = pauseAnimation(s);
    expect(s.status).toBe(ANIMATION_STATUS.PAUSED);
    s = increaseSlope(s);
    expect(getAnimatedLine(s).slopeText).toBe('2.25');
    s = increaseSlope(resumeAnimation(s));
    expect(getAnimatedLine(s).slopeText).toBe('2.5');
  });

  it('toggle walks READY -> RUNNING -> PAUSED -> RUNNING', () => {
    let s = createSlopeAnimation(record).state;
    s = toggleAnimation(s);
    expect(s.status).toBe(ANIMATION_STATUS.RUNNING);
    s = toggleAnimation(s);
    expect(s.status).toBe(ANIMATION_STATUS.PAUSED);
    s = toggleAnimation(s);
    expect(s.status).toBe(ANIMATION_STATUS.RUNNING);
    expect(startAnimation(s)).toBe(s); // invalid transitions are no-ops
    expect(resumeAnimation(s)).toBe(s);
  });

  it('reset returns the working copy to the original slope', () => {
    const s = resetAnimation(repeat(running(record), increaseSlope, 3));
    expect(getAnimatedLine(s).equation).toBe('y = 2x + 1');
    expect(getAnimatedLine(s).changed).toBe(false);
    expect(s.status).toBe(ANIMATION_STATUS.RUNNING);
  });
});

describe('GB4-A: original immutability, finish, save and replace', () => {
  it('ordinary animation operations never mutate the original construction', () => {
    const { state, record } = confirmed(P(0, 1), P(2, 5));
    const snapshot = JSON.parse(JSON.stringify(state));
    let s = running(record);
    s = repeat(s, increaseSlope, 5);
    s = pauseAnimation(s);
    s = resetAnimation(resumeAnimation(s));
    s = decreaseSlope(s);
    expect(state).toEqual(snapshot);
    expect(record.equation).toBe('y = 2x + 1');
  });

  it('finishing without saving leaves the construction list untouched', () => {
    const { state, record } = confirmed(P(0, 1), P(2, 5));
    const s = repeat(running(record), increaseSlope, 2);
    // "finish" = discard the working copy; the construction state is simply not touched
    expect(getAnimatedLine(s).equation).toBe('y = 2.5x + 1');
    expect(state.constructions[0].equation).toBe('y = 2x + 1');
  });

  it('save as new adds a derived line and keeps the original', () => {
    const { state, record } = confirmed(P(0, 1), P(2, 5));
    const s = repeat(running(record), increaseSlope, 2);
    const saved = addDerivedConstruction(state, toAnimatedSummary(s), record.label);
    expect(saved.constructions).toHaveLength(2);
    expect(saved.constructions[0].equation).toBe('y = 2x + 1');
    expect(saved.constructions[1]).toMatchObject({ label: 'L2', equation: 'y = 2.5x + 1', derivedFrom: 'L1', slopeExact: '5/2' });
    expect(JSON.parse(JSON.stringify(saved))).toEqual(saved);
    // The saved line is itself animatable and plottable
    expect(createSlopeAnimation(saved.constructions[1]).ok).toBe(true);
    expect(analyzeGraphExpression(saved.constructions[1].expression).status).toBe('valid');
  });

  it('explicit replace updates the original in place (same id, label, colour)', () => {
    const { state, record } = confirmed(P(1, 2), P(4, 3));
    const s = increaseSlope(running(record));
    const replaced = replaceConstruction(state, record.id, toAnimatedSummary(s), 'slope changed');
    expect(replaced.constructions).toHaveLength(1);
    expect(replaced.constructions[0]).toMatchObject({
      id: 1,
      label: 'L1',
      color: record.color,
      equation: 'y = (7/12)x + 5/3',
      slopeExact: '7/12',
      interceptExact: '5/3',
    });
    expect(state.constructions[0].equation).toBe('y = (1/3)x + 5/3'); // previous state object untouched
    expect(replaceConstruction(state, 99, toAnimatedSummary(s)).message.type).toBe('error');
  });
});
