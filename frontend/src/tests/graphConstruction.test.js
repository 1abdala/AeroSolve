/**
 * AeroSolve — Gesture Graph Builder (GB1)
 * Pure two-point line construction engine.
 */
import { describe, it, expect } from 'vitest';
import { compileExpression } from '../services/graphFunctionEvaluator.js';
import {
  CONSTRUCTION_KINDS,
  CONSTRUCTION_ERRORS,
  DEFAULT_SNAP_POLICY,
  resolveSnapStep,
  snapValue,
  snapPoint,
  makeFraction,
  fractionFromNumber,
  fractionSub,
  fractionMul,
  fractionDiv,
  fractionEquals,
  fractionToNumber,
  formatFraction,
  formatCoordinate,
  formatPoint,
  formatSlopeInterceptEquation,
  formatVerticalEquation,
  toGraphExpression,
  constructLineFromPoints,
  lineContainsPoint,
} from '../services/graphConstruction.js';

const F = (n, d = 1) => makeFraction(BigInt(n), BigInt(d));
const P = (x, y) => ({ x, y });

describe('GB1: snapping', () => {
  it('resolves an adaptive half-major-grid step by default', () => {
    expect(DEFAULT_SNAP_POLICY.mode).toBe('adaptive');
    expect(resolveSnapStep(2)).toBe(1);
    expect(resolveSnapStep(1)).toBe(0.5);
    expect(resolveSnapStep(0.2)).toBe(0.1);
    expect(resolveSnapStep(5)).toBe(2.5);
  });

  it('supports fixed, none and custom divisor policies', () => {
    expect(resolveSnapStep(2, { mode: 'fixed', fixedStep: 0.25 })).toBe(0.25);
    expect(resolveSnapStep(2, { mode: 'none' })).toBe(0);
    expect(resolveSnapStep(1, { divisor: 4 })).toBe(0.25);
    expect(resolveSnapStep(1, { divisor: -1 })).toBe(0.5); // invalid divisor -> default
    expect(resolveSnapStep(0)).toBe(0);
    expect(resolveSnapStep(NaN)).toBe(0);
    expect(resolveSnapStep(2, { mode: 'fixed', fixedStep: -1 })).toBe(0);
  });

  it('snaps values to the nearest multiple without float noise', () => {
    expect(snapValue(1.26, 0.5)).toBe(1.5);
    expect(snapValue(1.24, 0.5)).toBe(1);
    expect(snapValue(-2.74, 0.5)).toBe(-2.5);
    expect(snapValue(0.3000001, 0.1)).toBe(0.3);
    expect(snapValue(0.7, 0.1)).toBe(0.7);
    expect(snapValue(0.123456, 0.002)).toBe(0.124);
    expect(Object.is(snapValue(-0.1, 0.5), 0)).toBe(true); // no negative zero
    expect(snapValue(3.3, 0)).toBe(3.3); // no snapping
    expect(snapValue(3.3, NaN)).toBe(3.3);
    expect(snapValue(4e-8, 1e-7)).toBe(0);
  });

  it('snaps points on both axes', () => {
    expect(snapPoint(P(1.9, -0.6), 0.5)).toEqual(P(2, -0.5));
  });
});

describe('GB1: snapping ties round away from zero', () => {
  it.each([
    [0.25, 0.5, 0.5],
    [-0.25, 0.5, -0.5],
    [0.75, 0.5, 1],
    [-0.75, 0.5, -1],
    [1.25, 0.5, 1.5],
    [-1.25, 0.5, -1.5],
    [1000.25, 0.5, 1000.5],
    [-1000.25, 0.5, -1000.5],
  ])('exact binary tie %d with step %d -> %d', (value, step, expected) => {
    expect(snapValue(value, step)).toBe(expected);
  });

  it.each([
    [0.15, 0.1, 0.2],
    [-0.15, 0.1, -0.2],
    [0.35, 0.1, 0.4],
    [-0.35, 0.1, -0.4],
    [0.05, 0.1, 0.1],
    [-0.05, 0.1, -0.1],
    [1.15, 0.1, 1.2],
    [-1.15, 0.1, -1.2],
    [0.45, 0.1, 0.5],
    [0.0015, 0.001, 0.002],
    [-0.0015, 0.001, -0.002],
    [12.5, 5, 15],
    [-12.5, 5, -15],
  ])('decimal tie %d with step %d -> %d (consistent despite binary representation)', (value, step, expected) => {
    expect(snapValue(value, step)).toBe(expected);
  });

  it('is symmetric: snap(-v) === -snap(v) for ties and non-ties', () => {
    for (const step of [0.5, 0.1, 0.25, 2]) {
      for (const value of [0.25, 0.75, 0.15, 0.35, 0.05, 1.3, 2.6, 0.125, 1, 3]) {
        const pos = snapValue(value, step);
        const neg = snapValue(-value, step);
        expect(neg === 0 ? 0 : -neg).toBe(pos);
      }
    }
  });

  it('values just below a halfway boundary are not treated as ties', () => {
    expect(snapValue(0.25 - 1e-9, 0.5)).toBe(0);
    expect(snapValue(-(0.25 - 1e-9), 0.5)).toBe(0);
    expect(snapValue(0.75 - 1e-9, 0.5)).toBe(0.5);
    expect(snapValue(-(0.75 - 1e-9), 0.5)).toBe(-0.5);
    expect(snapValue(0.15 - 1e-9, 0.1)).toBe(0.1);
    expect(snapValue(-(0.15 - 1e-9), 0.1)).toBe(-0.1);
    expect(snapValue(1000.25 - 1e-9, 0.5)).toBe(1000);
  });

  it('values just above a halfway boundary round away from zero normally', () => {
    expect(snapValue(0.25 + 1e-9, 0.5)).toBe(0.5);
    expect(snapValue(-(0.25 + 1e-9), 0.5)).toBe(-0.5);
    expect(snapValue(0.35 + 1e-9, 0.1)).toBe(0.4);
    expect(snapValue(-(0.35 + 1e-9), 0.1)).toBe(-0.4);
  });

  it('the tie window is only a few ULPs wide (scale-aware, not a broad epsilon)', () => {
    // 1e-14 below the tie is ~45 ULPs of the ratio away: a genuine non-tie
    expect(snapValue(0.25 - 1e-14, 0.5)).toBe(0);
    expect(snapValue(-(0.25 - 1e-14), 0.5)).toBe(0);
    // Division noise of 1-2 ULPs is still a tie
    expect(0.15 / 0.1).not.toBe(1.5);
    expect(snapValue(0.15, 0.1)).toBe(0.2);
    // Large magnitudes: tolerance scales with the ratio, still far below 1e-9
    expect(snapValue(123456.75 - 1e-9, 0.5)).toBe(123456.5);
    expect(snapValue(123456.75, 0.5)).toBe(123457);
  });

  it('never returns negative zero', () => {
    for (const value of [-0, -0.1, -0.24, -0.2499, -1e-9, -0.04]) {
      const snapped = snapValue(value, 0.5);
      expect(Object.is(snapped, -0)).toBe(false);
      expect(snapped).toBe(0);
    }
    expect(Object.is(snapValue(-0.04, 0.1), -0)).toBe(false);
  });
});

describe('GB1: exact fractions', () => {
  it('reduces and normalizes sign', () => {
    expect(F(6, 8)).toEqual({ n: 3n, d: 4n });
    expect(F(3, -9)).toEqual({ n: -1n, d: 3n });
    expect(F(0, 5)).toEqual({ n: 0n, d: 1n });
    expect(() => F(1, 0)).toThrow(RangeError);
  });

  it('converts decimals exactly', () => {
    expect(fractionFromNumber(0.1)).toEqual({ n: 1n, d: 10n });
    expect(fractionFromNumber(-2.5)).toEqual({ n: -5n, d: 2n });
    expect(fractionFromNumber(0.1 + 0.2)).toEqual({ n: 3n, d: 10n });
    expect(fractionFromNumber(7)).toEqual({ n: 7n, d: 1n });
    expect(fractionFromNumber(1e-7)).toEqual({ n: 1n, d: 10000000n });
    expect(() => fractionFromNumber(Infinity)).toThrow(RangeError);
  });

  it('performs exact arithmetic', () => {
    expect(fractionSub(F(1, 2), F(1, 3))).toEqual(F(1, 6));
    expect(fractionMul(F(2, 3), F(9, 4))).toEqual(F(3, 2));
    expect(fractionDiv(F(1, 3), F(2, 3))).toEqual(F(1, 2));
    expect(() => fractionDiv(F(1), F(0))).toThrow(RangeError);
    expect(fractionEquals(F(2, 4), F(1, 2))).toBe(true);
    expect(fractionToNumber(F(1, 4))).toBe(0.25);
  });

  it('formats integers, short terminating decimals and fractions', () => {
    expect(formatFraction(F(4))).toBe('4');
    expect(formatFraction(F(-1, 2))).toBe('-0.5');
    expect(formatFraction(F(3, 8))).toBe('0.375');
    expect(formatFraction(F(1, 16))).toBe('1/16'); // 0.0625 needs 4 decimals
    expect(formatFraction(F(1, 16), 4)).toBe('0.0625');
    expect(formatFraction(F(1, 3))).toBe('1/3');
    expect(formatFraction(F(-5, 3))).toBe('-5/3');
    expect(formatFraction(F(1, 20))).toBe('0.05');
  });

  it('formats coordinates and points without float noise', () => {
    expect(formatCoordinate(0.1 + 0.2)).toBe('0.3');
    expect(formatCoordinate(-0)).toBe('0');
    expect(formatCoordinate(-1.5)).toBe('-1.5');
    expect(formatPoint(P(2, -0.5))).toBe('(2, -0.5)');
    expect(formatPoint(null)).toBe('');
  });
});

describe('GB1: equation and expression formatting', () => {
  const cases = [
    [F(2), F(-3), 'y = 2x - 3', '2*x - 3'],
    [F(1), F(0), 'y = x', 'x'],
    [F(-1), F(1), 'y = -x + 1', '-x + 1'],
    [F(1, 2), F(2), 'y = 0.5x + 2', '0.5*x + 2'],
    [F(1, 3), F(5, 3), 'y = (1/3)x + 5/3', '(1/3)*x + 5/3'],
    [F(-1, 3), F(-5, 3), 'y = -(1/3)x - 5/3', '-(1/3)*x - 5/3'],
    [F(-2, 7), F(0), 'y = -(2/7)x', '-(2/7)*x'],
    [F(0), F(4), 'y = 4', '4'],
    [F(0), F(-2, 3), 'y = -2/3', '-2/3'],
    [F(0), F(0), 'y = 0', '0'],
    [F(1, 16), F(1, 16), 'y = (1/16)x + 1/16', '0.0625*x + 0.0625'],
  ];

  it.each(cases)('m=%o c=%o -> %s / %s', (m, c, equation, expression) => {
    expect(formatSlopeInterceptEquation(m, c)).toBe(equation);
    expect(toGraphExpression(m, c)).toBe(expression);
  });

  it('every generated expression compiles with the existing evaluator and matches m·x + c', () => {
    for (const [m, c, , expression] of cases) {
      const fn = compileExpression(expression);
      expect(fn).not.toBeNull();
      for (const x of [-7, -1.5, 0, 2, 9.25]) {
        expect(fn(x)).toBeCloseTo(fractionToNumber(m) * x + fractionToNumber(c), 9);
      }
    }
  });

  it('formats vertical equations', () => {
    expect(formatVerticalEquation(F(2))).toBe('x = 2');
    expect(formatVerticalEquation(F(-3, 2))).toBe('x = -1.5');
    expect(formatVerticalEquation(F(1, 3))).toBe('x = 1/3');
  });
});

describe('GB1: two-point line construction', () => {
  it('constructs y = 2x - 3 from (1, -1) and (3, 3)', () => {
    const line = constructLineFromPoints(P(1, -1), P(3, 3));
    expect(line.ok).toBe(true);
    expect(line.kind).toBe(CONSTRUCTION_KINDS.FUNCTION);
    expect(line.slope).toEqual(F(2));
    expect(line.intercept).toEqual(F(-3));
    expect(line.equation).toBe('y = 2x - 3');
    expect(line.expression).toBe('2*x - 3');
    expect(line.plottable).toBe(true);
    expect(line.isHorizontal).toBe(false);
  });

  it('handles negative coordinates and fractional slopes exactly', () => {
    const line = constructLineFromPoints(P(-2, -1), P(1, 0));
    expect(line.slope).toEqual(F(1, 3));
    expect(line.intercept).toEqual(F(-1, 3));
    expect(line.equation).toBe('y = (1/3)x - 1/3');

    const steep = constructLineFromPoints(P(-0.5, 4), P(0.5, -4));
    expect(steep.slope).toEqual(F(-8));
    expect(steep.intercept).toEqual(F(0));
    expect(steep.equation).toBe('y = -8x');
  });

  it('is exact for decimal inputs that are inexact in binary', () => {
    const line = constructLineFromPoints(P(0.1, 0.2), P(0.3, 0.7));
    expect(line.slope).toEqual(F(5, 2));
    expect(line.intercept).toEqual(F(-1, 20));
    expect(line.equation).toBe('y = 2.5x - 0.05');
  });

  it('point order does not change the line', () => {
    const a = constructLineFromPoints(P(-3, 2), P(4, -5));
    const b = constructLineFromPoints(P(4, -5), P(-3, 2));
    expect(a.equation).toBe(b.equation);
    expect(a.equation).toBe('y = -x - 1');
  });

  it('recognises horizontal lines as y = c', () => {
    const line = constructLineFromPoints(P(-4, 2.5), P(3, 2.5));
    expect(line.kind).toBe(CONSTRUCTION_KINDS.FUNCTION);
    expect(line.isHorizontal).toBe(true);
    expect(line.slope).toEqual(F(0));
    expect(line.equation).toBe('y = 2.5');
    expect(line.expression).toBe('2.5');
    const zero = constructLineFromPoints(P(-1, 0), P(5, 0));
    expect(zero.equation).toBe('y = 0');
  });

  it('recognises vertical lines as x = c, not a function', () => {
    const line = constructLineFromPoints(P(2, -1), P(2, 3));
    expect(line.ok).toBe(true);
    expect(line.kind).toBe(CONSTRUCTION_KINDS.VERTICAL);
    expect(line.equation).toBe('x = 2');
    expect(line.xIntercept).toEqual(F(2));
    expect(line.xValue).toBe(2);
    expect(line.slope).toBeNull();
    expect(line.expression).toBeNull();
    expect(line.plottable).toBe(false);
    expect(constructLineFromPoints(P(-1.5, 0), P(-1.5, 7)).equation).toBe('x = -1.5');
  });

  it('rejects identical points', () => {
    const res = constructLineFromPoints(P(1, 2), P(1, 2));
    expect(res.ok).toBe(false);
    expect(res.error).toBe(CONSTRUCTION_ERRORS.IDENTICAL_POINTS);
    expect(res.message).toMatch(/same/);
  });

  it('rejects points that become identical after snapping', () => {
    const res = constructLineFromPoints(P(1.1, 2.2), P(0.9, 1.9), { snapStep: 0.5 });
    expect(res.ok).toBe(false);
    expect(res.error).toBe(CONSTRUCTION_ERRORS.IDENTICAL_POINTS);
    // Without snapping they are distinct
    expect(constructLineFromPoints(P(1.1, 2.2), P(0.9, 1.9)).ok).toBe(true);
  });

  it('snaps before constructing and reports the snapped points', () => {
    const line = constructLineFromPoints(P(0.96, 1.04), P(3.1, 4.9), { snapStep: 0.5 });
    expect(line.p1).toEqual(P(1, 1));
    expect(line.p2).toEqual(P(3, 5));
    expect(line.equation).toBe('y = 2x - 1');
  });

  it('treats -0 and 0 as the same coordinate', () => {
    const res = constructLineFromPoints(P(-0, 1), P(0, 1));
    expect(res.ok).toBe(false);
    expect(res.error).toBe(CONSTRUCTION_ERRORS.IDENTICAL_POINTS);
  });

  it('rejects invalid points', () => {
    for (const bad of [null, undefined, {}, P(NaN, 1), P(1, Infinity), P(2e12, 0), 'p']) {
      const res = constructLineFromPoints(bad, P(0, 0));
      expect(res.ok).toBe(false);
      expect(res.error).toBe(CONSTRUCTION_ERRORS.INVALID_POINT);
    }
    expect(constructLineFromPoints(P(0, 0), null).error).toBe(CONSTRUCTION_ERRORS.INVALID_POINT);
  });

  it('ignores invalid snap steps', () => {
    const line = constructLineFromPoints(P(0.3, 0.3), P(1.7, 0.9), { snapStep: -1 });
    expect(line.p1).toEqual(P(0.3, 0.3));
  });
});

describe('GB1: generated lines pass through both points', () => {
  const pairs = [
    [P(1, -1), P(3, 3)],
    [P(-2, -1), P(1, 0)],
    [P(-7.5, 3), P(2.5, -2)],
    [P(0, 0), P(1, 1)],
    [P(-4, 2.5), P(3, 2.5)],
    [P(0.1, 0.2), P(0.3, 0.7)],
    [P(-1000, 250), P(500, -125)],
    [P(1, 2), P(4, 3)],
    [P(-0.25, -0.75), P(0.5, 1.25)],
    [P(6, -6), P(-3, 9)],
    [P(0.002, 0.004), P(0.006, -0.002)],
  ];

  it.each(pairs)('line through %o and %o', (p1, p2) => {
    const line = constructLineFromPoints(p1, p2);
    expect(line.ok).toBe(true);
    expect(line.kind).toBe(CONSTRUCTION_KINDS.FUNCTION);
    // Through the exported numeric slope/intercept
    expect(lineContainsPoint(line, p1)).toBe(true);
    expect(lineContainsPoint(line, p2)).toBe(true);
    // Through the existing graph evaluator
    const fn = compileExpression(line.expression);
    expect(fn).not.toBeNull();
    expect(Math.abs(fn(p1.x) - p1.y)).toBeLessThan(1e-9);
    expect(Math.abs(fn(p2.x) - p2.y)).toBeLessThan(1e-9);
  });

  it('vertical lines contain both points and reject others', () => {
    const line = constructLineFromPoints(P(2, -1), P(2, 3));
    expect(lineContainsPoint(line, P(2, 100))).toBe(true);
    expect(lineContainsPoint(line, P(2.1, 0))).toBe(false);
  });

  it('lineContainsPoint rejects bad input', () => {
    const line = constructLineFromPoints(P(0, 0), P(1, 1));
    expect(lineContainsPoint(line, P(5, 6))).toBe(false);
    expect(lineContainsPoint(null, P(0, 0))).toBe(false);
    expect(lineContainsPoint({ ok: false }, P(0, 0))).toBe(false);
    expect(lineContainsPoint(line, null)).toBe(false);
  });
});
