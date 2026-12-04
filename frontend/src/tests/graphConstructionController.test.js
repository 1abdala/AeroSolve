/**
 * AeroSolve — Gesture Graph Builder (GB2)
 * Construction state: point placement, duplicate rejection, preview,
 * confirmation, undo / restart, session list and JSON-safe summaries.
 */
import { describe, it, expect } from 'vitest';
import {
  createConstructionState,
  placePoint,
  undoPlacement,
  restartConstruction,
  confirmConstruction,
  exitConstruction,
  getConstructionStep,
  toLineSummary,
  CONSTRUCTION_STEPS,
} from '../services/graphConstructionController.js';
import { constructLineFromPoints, CONSTRUCTION_KINDS } from '../services/graphConstruction.js';
import { analyzeGraphExpression } from '../services/graphFunctionEvaluator.js';

const P = (x, y) => ({ x, y });
const place = (state, ...points) => points.reduce((s, p) => placePoint(s, p, 0.5), state);

describe('GB2: toLineSummary (BigInt boundary)', () => {
  it('converts a function line to plain, JSON-serialisable data', () => {
    const line = constructLineFromPoints(P(1, 2), P(4, 3));
    expect(() => JSON.stringify(line)).toThrow(TypeError); // raw GB1 result holds BigInt
    const summary = toLineSummary(line);
    const json = JSON.stringify(summary);
    expect(JSON.parse(json)).toEqual(summary);
    expect(summary).toMatchObject({
      kind: CONSTRUCTION_KINDS.FUNCTION,
      equation: 'y = (1/3)x + 5/3',
      expression: '(1/3)*x + 5/3',
      slopeText: '1/3',
      interceptText: '5/3',
      plottable: true,
      xValue: null,
    });
    for (const value of Object.values(summary)) expect(typeof value).not.toBe('bigint');
  });

  it('converts a vertical line without slope text', () => {
    const summary = toLineSummary(constructLineFromPoints(P(2, -1), P(2, 3)));
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
    expect(summary).toMatchObject({ kind: CONSTRUCTION_KINDS.VERTICAL, equation: 'x = 2', xValue: 2, plottable: false });
    expect(summary.slopeText).toBeNull();
  });

  it('returns null for failed constructions', () => {
    expect(toLineSummary(constructLineFromPoints(P(1, 1), P(1, 1)))).toBeNull();
    expect(toLineSummary(null)).toBeNull();
  });
});

describe('GB2: two-point placement', () => {
  it('starts at P1 with an empty session list', () => {
    const s = createConstructionState();
    expect(getConstructionStep(s)).toBe(CONSTRUCTION_STEPS.PLACE_P1);
    expect(s.points).toEqual([]);
    expect(s.constructions).toEqual([]);
  });

  it('places P1 then P2 (snapped) and builds a preview line', () => {
    let s = placePoint(createConstructionState(), P(0.9, 2.2), 0.5);
    expect(s.points).toEqual([P(1, 2)]);
    expect(getConstructionStep(s)).toBe(CONSTRUCTION_STEPS.PLACE_P2);
    s = placePoint(s, P(3.1, 5.9), 0.5);
    expect(s.points).toEqual([P(1, 2), P(3, 6)]);
    expect(getConstructionStep(s)).toBe(CONSTRUCTION_STEPS.CONFIRM);
    expect(s.preview.equation).toBe('y = 2x');
    expect(s.preview.slopeText).toBe('2');
    expect(s.constructions).toEqual([]); // preview only, not yet confirmed
  });

  it('places unsnapped points when the snap step is 0', () => {
    const s = placePoint(createConstructionState(), P(0.9, 2.2), 0);
    expect(s.points).toEqual([P(0.9, 2.2)]);
  });

  it('rejects a duplicate second point and keeps P1', () => {
    const s1 = placePoint(createConstructionState(), P(1, 1), 0.5);
    const s2 = placePoint(s1, P(1.1, 0.9), 0.5); // snaps onto P1
    expect(s2.points).toEqual([P(1, 1)]);
    expect(s2.preview).toBeNull();
    expect(s2.message.type).toBe('error');
    expect(s2.message.text).toMatch(/same|identical|different/i);
    // A different point still works afterwards
    expect(placePoint(s2, P(2, 3), 0.5).preview.equation).toBe('y = 2x - 1');
  });

  it('rejects invalid positions', () => {
    const s = placePoint(createConstructionState(), P(NaN, 1), 0.5);
    expect(s.points).toEqual([]);
    expect(s.message.type).toBe('error');
  });

  it('ignores further clicks while a preview awaits confirmation', () => {
    const s = place(createConstructionState(), P(0, 0), P(1, 1));
    const s2 = placePoint(s, P(4, 4), 0.5);
    expect(s2.points).toEqual(s.points);
    expect(s2.preview).toEqual(s.preview);
    expect(s2.message.type).toBe('info');
  });

  it('previews horizontal and vertical lines', () => {
    const h = place(createConstructionState(), P(-2, 3), P(4, 3));
    expect(h.preview.equation).toBe('y = 3');
    expect(h.preview.isHorizontal).toBe(true);
    const v = place(createConstructionState(), P(2, -1), P(2, 3));
    expect(v.preview.kind).toBe(CONSTRUCTION_KINDS.VERTICAL);
    expect(v.preview.equation).toBe('x = 2');
  });
});

describe('GB2: confirm, undo, restart', () => {
  it('confirms the preview into the session list and starts a new construction', () => {
    const s = confirmConstruction(place(createConstructionState(), P(0, 1), P(2, 5)));
    expect(s.points).toEqual([]);
    expect(s.preview).toBeNull();
    expect(s.constructions).toHaveLength(1);
    expect(s.constructions[0]).toMatchObject({ id: 1, label: 'L1', equation: 'y = 2x + 1' });
    expect(s.message.type).toBe('success');
    expect(JSON.parse(JSON.stringify(s))).toEqual(s); // whole state is JSON-safe
  });

  it('does nothing useful when confirming without a preview', () => {
    const s = confirmConstruction(placePoint(createConstructionState(), P(1, 1), 0.5));
    expect(s.constructions).toEqual([]);
    expect(s.points).toEqual([P(1, 1)]);
  });

  it('keeps multiple confirmed constructions with distinct ids and colours', () => {
    let s = createConstructionState();
    s = confirmConstruction(place(s, P(0, 0), P(1, 1)));
    s = confirmConstruction(place(s, P(2, -1), P(2, 3)));
    s = confirmConstruction(place(s, P(-1, 2), P(3, 2)));
    expect(s.constructions.map((c) => c.label)).toEqual(['L1', 'L2', 'L3']);
    expect(s.constructions.map((c) => c.equation)).toEqual(['y = x', 'x = 2', 'y = 2']);
    expect(new Set(s.constructions.map((c) => c.color)).size).toBe(3);
  });

  it('undo removes P2 first, then P1', () => {
    const s = place(createConstructionState(), P(0, 0), P(1, 2));
    const u1 = undoPlacement(s);
    expect(u1.points).toEqual([P(0, 0)]);
    expect(u1.preview).toBeNull();
    const u2 = undoPlacement(u1);
    expect(u2.points).toEqual([]);
    expect(undoPlacement(u2).points).toEqual([]);
  });

  it('undo and restart never remove confirmed constructions', () => {
    let s = confirmConstruction(place(createConstructionState(), P(0, 0), P(1, 1)));
    s = place(s, P(3, 3), P(4, 1));
    expect(undoPlacement(undoPlacement(undoPlacement(s))).constructions).toHaveLength(1);
    const r = restartConstruction(s);
    expect(r.points).toEqual([]);
    expect(r.preview).toBeNull();
    expect(r.constructions).toHaveLength(1);
  });

  it('exit clears the active construction but keeps the session list', () => {
    let s = confirmConstruction(place(createConstructionState(), P(0, 0), P(1, 1)));
    s = placePoint(s, P(5, 5), 0.5);
    const e = exitConstruction(s);
    expect(e.points).toEqual([]);
    expect(e.message).toBeNull();
    expect(e.constructions).toHaveLength(1);
  });
});

describe('GB2: plot as function', () => {
  it('confirmed non-vertical expressions are accepted by the graph evaluator', () => {
    let s = createConstructionState();
    for (const [a, b] of [
      [P(1, 2), P(4, 3)],
      [P(-1, 2), P(3, 2)],
      [P(0, 0), P(2, -3)],
      [P(0.5, 0.5), P(2.5, -1)],
    ]) {
      s = confirmConstruction(place(s, a, b));
    }
    for (const record of s.constructions) {
      expect(record.plottable).toBe(true);
      const { status, fn } = analyzeGraphExpression(record.expression);
      expect(status).toBe('valid');
      expect(fn(record.p1.x)).toBeCloseTo(record.p1.y, 9);
      expect(fn(record.p2.x)).toBeCloseTo(record.p2.y, 9);
    }
  });

  it('vertical constructions are marked not plottable', () => {
    const s = confirmConstruction(place(createConstructionState(), P(2, -1), P(2, 3)));
    expect(s.constructions[0].plottable).toBe(false);
  });
});
