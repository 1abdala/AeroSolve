/**
 * Gesture Graph Builder — GB2: Construction State
 *
 * Pure, input-agnostic state for building lines (mouse in GB2, gestures in
 * GB3). It consumes graph-space points and delegates all mathematics to the
 * GB1 engine (graphConstruction.js).
 *
 * BigInt boundary: GB1 results contain exact BigInt fractions. Everything kept
 * in this state (and therefore in React state or session lists) is converted
 * with toLineSummary() to plain numbers and strings, so it is JSON-safe.
 */

import {
  constructLineFromPoints,
  snapPoint,
  formatFraction,
  formatPoint,
  CONSTRUCTION_KINDS,
} from './graphConstruction';

export const BUILDER_TOOLS = Object.freeze({
  TWO_POINT: 'TWO_POINT',
});

export const CONSTRUCTION_STEPS = Object.freeze({
  PLACE_P1: 'PLACE_P1',
  PLACE_P2: 'PLACE_P2',
  CONFIRM: 'CONFIRM',
});

export const CONSTRUCTION_COLORS = Object.freeze(['#38bdf8', '#c084fc', '#10B981', '#F59E0B', '#f472b6']);

/** "n/d" string for an exact BigInt fraction (JSON-safe), or null. */
export function fractionToExactString(f) {
  return f && typeof f.n === 'bigint' && typeof f.d === 'bigint' ? `${f.n}/${f.d}` : null;
}

/**
 * Plain, JSON-safe summary of a GB1 line result (no BigInt).
 * Returns null for failed constructions.
 */
export function toLineSummary(line) {
  if (!line || !line.ok) return null;
  const vertical = line.kind === CONSTRUCTION_KINDS.VERTICAL;
  return {
    kind: line.kind,
    p1: { x: line.p1.x, y: line.p1.y },
    p2: { x: line.p2.x, y: line.p2.y },
    equation: line.equation,
    expression: line.expression,
    plottable: line.plottable,
    isHorizontal: line.isHorizontal,
    slopeText: vertical ? null : formatFraction(line.slope),
    interceptText: vertical ? null : formatFraction(line.intercept),
    slopeValue: line.slopeValue,
    interceptValue: line.interceptValue,
    xValue: line.xValue,
    // GB4-A: exact values as "n/d" strings (JSON-safe) for exact slope animation
    slopeExact: vertical ? null : fractionToExactString(line.slope),
    interceptExact: vertical ? null : fractionToExactString(line.intercept),
    xExact: vertical ? fractionToExactString(line.xIntercept) : null,
  };
}

export function createConstructionState(tool = BUILDER_TOOLS.TWO_POINT) {
  return {
    tool,
    points: [],
    preview: null,
    message: null,
    constructions: [],
    nextId: 1,
  };
}

function withMessage(state, type, text) {
  return { ...state, message: { type, text } };
}

/**
 * Current step and instruction text for the active construction.
 */
export function getConstructionStep(state) {
  const s = state || createConstructionState();
  if (s.preview) return CONSTRUCTION_STEPS.CONFIRM;
  if (s.points.length === 1) return CONSTRUCTION_STEPS.PLACE_P2;
  return CONSTRUCTION_STEPS.PLACE_P1;
}

/**
 * Place the next point (snapped to `snapStep` when > 0).
 * - First point: becomes P1.
 * - Second point: builds the line with GB1; a duplicate is rejected and the
 *   state keeps P1 only.
 * - While a line is awaiting confirmation, further points are ignored.
 */
export function placePoint(state, worldPoint, snapStep = 0) {
  const s = state || createConstructionState();
  if (!worldPoint || !Number.isFinite(worldPoint.x) || !Number.isFinite(worldPoint.y)) {
    return withMessage(s, 'error', 'That position is not on the graph.');
  }
  const point = snapStep > 0 ? snapPoint(worldPoint, snapStep) : { x: worldPoint.x, y: worldPoint.y };

  if (s.preview) {
    return withMessage(s, 'info', 'Confirm, undo or restart this line before placing another point.');
  }

  if (s.points.length === 0) {
    return { ...s, points: [point], message: { type: 'info', text: `P1 placed at ${formatPoint(point)}.` } };
  }

  const line = constructLineFromPoints(s.points[0], point);
  if (!line.ok) {
    return withMessage(s, 'error', line.message);
  }
  return {
    ...s,
    points: [s.points[0], point],
    preview: toLineSummary(line),
    message: { type: 'info', text: `P2 placed at ${formatPoint(point)}.` },
  };
}

/**
 * Remove the most recent placement (P2 first, then P1).
 */
export function undoPlacement(state) {
  const s = state || createConstructionState();
  if (s.points.length === 0) return withMessage(s, 'info', 'Nothing to undo.');
  const removed = s.points.length === 2 ? 'P2' : 'P1';
  return {
    ...s,
    points: s.points.slice(0, -1),
    preview: null,
    message: { type: 'info', text: `${removed} removed.` },
  };
}

/**
 * Clear the active construction only; confirmed constructions are kept.
 */
export function restartConstruction(state) {
  const s = state || createConstructionState();
  return { ...s, points: [], preview: null, message: null };
}

/**
 * Add the previewed line to the session list and start a new construction.
 */
export function confirmConstruction(state) {
  const s = state || createConstructionState();
  if (!s.preview) return withMessage(s, 'info', 'Place two points before confirming.');
  const id = s.nextId;
  const record = {
    id,
    label: `L${id}`,
    color: CONSTRUCTION_COLORS[(id - 1) % CONSTRUCTION_COLORS.length],
    ...s.preview,
  };
  return {
    ...s,
    points: [],
    preview: null,
    constructions: [...s.constructions, record],
    nextId: id + 1,
    message: { type: 'success', text: `${record.label} confirmed: ${record.equation}` },
  };
}

/**
 * Leave the builder: drop the active construction and messages, keep the
 * confirmed session list.
 */
export function exitConstruction(state) {
  const s = state || createConstructionState();
  return { ...s, points: [], preview: null, message: null };
}

/**
 * GB4: add a line derived from another construction (e.g. a slope-animated
 * copy saved as new). `summary` must be a plain line summary.
 */
export function addDerivedConstruction(state, summary, derivedFrom = null) {
  const s = state || createConstructionState();
  if (!summary || !summary.kind) return withMessage(s, 'error', 'Nothing to save.');
  const id = s.nextId;
  const record = {
    ...summary,
    id,
    label: `L${id}`,
    color: CONSTRUCTION_COLORS[(id - 1) % CONSTRUCTION_COLORS.length],
    derivedFrom,
  };
  return {
    ...s,
    constructions: [...s.constructions, record],
    nextId: id + 1,
    message: { type: 'success', text: `${record.label} saved: ${record.equation}` },
  };
}

/**
 * GB4: explicitly replace an existing construction's line, keeping its id,
 * label and colour. Only called from an explicit "replace" action.
 */
export function replaceConstruction(state, id, summary, note = null) {
  const s = state || createConstructionState();
  const index = s.constructions.findIndex((c) => c.id === id);
  if (index < 0 || !summary || !summary.kind) return withMessage(s, 'error', 'That line no longer exists.');
  const original = s.constructions[index];
  const record = {
    ...summary,
    id: original.id,
    label: original.label,
    color: original.color,
    derivedFrom: note,
  };
  const constructions = s.constructions.slice();
  constructions[index] = record;
  return {
    ...s,
    constructions,
    message: { type: 'success', text: `${record.label} replaced: ${record.equation}` },
  };
}
