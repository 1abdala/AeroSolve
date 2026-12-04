/**
 * AeroSolve — Gesture Math Studio (G3-A)
 * Trace point helpers and MathGraph trace rendering (SSR).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { compileExpression } from '../services/graphFunctionEvaluator.js';
import {
  DEFAULT_TRACE_X,
  evaluateTrace,
  moveTracePoint,
  pixelsToWorldX,
  formatTracePoint,
} from '../services/graphTrace.js';
import MathGraph from '../components/MathGraph';

describe('G3-A: trace point helpers', () => {
  const square = compileExpression('x*x');
  const recip = compileExpression('1/x');

  it('evaluates (x, f(x)) and keeps the point on the curve', () => {
    expect(evaluateTrace(square, 3)).toEqual({ x: 3, y: 9 });
    expect(evaluateTrace(recip, 0)).toEqual({ x: 0, y: null });
    expect(evaluateTrace(null, 2)).toEqual({ x: 2, y: null });
  });

  it('moves by dx and the y value follows f', () => {
    const x = moveTracePoint(square, 1, 0.5);
    expect(x).toBeCloseTo(1.5);
    expect(evaluateTrace(square, x).y).toBeCloseTo(2.25);
  });

  it('steps past an undefined point in the direction of travel', () => {
    const x = moveTracePoint(recip, -1, 1); // lands exactly on 0
    expect(x).toBeGreaterThan(0);
    expect(evaluateTrace(recip, x).y).not.toBeNull();
    const back = moveTracePoint(recip, 1, -1);
    expect(back).toBeLessThan(0);
  });

  it('stays put when no defined destination exists and ignores bad deltas', () => {
    const never = () => null;
    expect(moveTracePoint(never, 2, 1)).toBe(2);
    expect(moveTracePoint(square, 2, NaN)).toBe(2);
    expect(moveTracePoint(square, NaN, 0)).toBe(DEFAULT_TRACE_X);
    expect(moveTracePoint(null, 2, 1)).toBe(3);
  });

  it('clamps extreme positions', () => {
    expect(moveTracePoint(square, 0, 1e9)).toBe(1e6);
  });

  it('converts pixels to world x and formats readouts', () => {
    expect(pixelsToWorldX({ xMin: -10, xMax: 10 }, { width: 400 }, 40)).toBeCloseTo(2);
    expect(pixelsToWorldX({ xMin: -10, xMax: 10 }, { width: 0 }, 40)).toBe(0);
    expect(formatTracePoint({ x: 1.5, y: 2.25 })).toBe('(1.50, 2.250)');
    expect(formatTracePoint({ x: 0, y: null })).toBe('(0.00, undefined)');
    expect(formatTracePoint(null)).toBe('');
  });
});

describe('G3-A: MathGraph trace readout and slots', () => {
  it('shows the live trace readout when enabled', () => {
    const html = renderToString(React.createElement(MathGraph, { showTracePoint: true }));
    expect(html).toContain('id="math-graph-trace-readout"');
    expect(html).toContain('(1.00, 1.000)');
  });

  it('hides the trace readout by default and renders a hidden hand cursor', () => {
    const html = renderToString(React.createElement(MathGraph));
    expect(html).not.toContain('math-graph-trace-readout');
    expect(html).toContain('math-graph-hand-cursor');
  });

  it('reports undefined f(x) and tolerates invalid expressions', () => {
    const recip = renderToString(
      React.createElement(MathGraph, { showTracePoint: true, initialExpression: '1/(x-1)' })
    );
    expect(recip).toContain('f(x) is undefined here');
    const invalid = renderToString(
      React.createElement(MathGraph, { showTracePoint: true, initialExpression: 'x^2' })
    );
    expect(invalid).toContain('no function');
  });

  it('renders children inside the card', () => {
    const html = renderToString(
      React.createElement(MathGraph, null, React.createElement('div', { id: 'slot-probe' }))
    );
    expect(html).toContain('id="slot-probe"');
  });
});
