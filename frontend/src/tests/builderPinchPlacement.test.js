/**
 * AeroSolve — Gesture Graph Builder regression: "pinch locks the target but no
 * point is placed".
 *
 * Root cause: the real G1 classifier subtracts 0.1 quality per in-between
 * ("AMBIGUOUS") finger and starts from 0.78 when the palm is small in the frame
 * (normal webcam distance). A genuine relaxed pinch therefore scored < 0.6 and
 * the placement controller rejected the pinch START frame as "unsteady", even
 * though the open hand before it was good enough to aim (cyan) and arm, and the
 * aiming layer locked the pre-pinch target (orange).
 *
 * These tests run the REAL pipeline: synthetic landmarks -> gesture observer
 * (classifier + state machine) -> routeGestureFrame -> stepAiming ->
 * stepBuilderGestureController -> GB2 placePoint. Synthetic input only.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createGestureObserver } from '../services/gestureObserver.js';
import { classifyHandGesture } from '../services/gestureRecognition.js';
import { routeGestureFrame, STUDIO_MODES } from '../services/gestureRouting.js';
import { createAimingState, stepAiming, AIM_STATUS } from '../services/handAiming.js';
import {
  createBuilderGestureController,
  stepBuilderGestureController,
  BUILDER_ACTIONS,
  PLACEMENT_REJECTIONS,
} from '../services/builderGestureController.js';
import { createSlopeGestureController, stepSlopeGestureController, SLOPE_ACTIONS } from '../services/slopeGestureController.js';
import { isConfirmedPinchFrame } from '../services/gestureArming.js';
import {
  createConstructionState,
  placePoint,
  getConstructionStep,
  CONSTRUCTION_STEPS,
} from '../services/graphConstructionController.js';
import { createDefaultViewport } from '../services/graphCoordinates.js';
import GraphConstructionPanel from '../components/GraphConstructionPanel';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';

const SIZE = { width: 800, height: 500 };
const VIEW = { viewport: createDefaultViewport(SIZE), size: SIZE, snapStep: 0.5 };
const DT = 33;
const FAR = 0.3; // palm small in the frame, as at normal webcam distance

/** A real pinch with the other three fingers relaxed (half-curled). */
function relaxedPinch(o) {
  const pinch = buildSyntheticHand({ ...o, pose: 'PINCH' });
  const curl = buildSyntheticHand({ ...o, pose: 'PARTIAL_CURL' });
  return pinch.map((pt, i) => (i >= 10 ? { ...curl[i] } : pt));
}

function handFor(kind, o) {
  if (kind === 'RELAXED_PINCH') return relaxedPinch(o);
  return buildSyntheticHand({ ...o, pose: kind });
}

/**
 * Mirrors CameraPreview.handleGestureFrame (Builder mode) and
 * applyBuilderGestureAction, with the same functions.
 */
function createPipeline({ controllerOptions } = {}) {
  const observer = createGestureObserver({ enabled: true });
  const p = {
    ts: 1000,
    aim: createAimingState(),
    ctrl: createBuilderGestureController(controllerOptions),
    construction: createConstructionState(),
    actions: [],
    lastAim: null,
    lastExploreFrame: null,
  };
  p.frame = (kind, { x = 0.5, y = 0.72, scale = FAR, isFresh = true } = {}) => {
    const landmarks = handFor(kind, { originX: x, originY: y, scale });
    const snap = observer.processFrame({ landmarks, isConfirmed: true, timestampMs: p.ts });
    const raw = {
      timestampMs: p.ts,
      status: snap.status,
      activeGesture: snap.activeGesture,
      classification: snap.classification,
      landmarks,
      isConfirmed: true,
      isFresh,
      events: snap.events,
    };
    const { exploreFrame, builderFrame } = routeGestureFrame(raw, STUDIO_MODES.BUILDER);
    p.lastExploreFrame = exploreFrame;
    const a = stepAiming(p.aim, builderFrame, VIEW);
    p.aim = a.state;
    p.lastAim = a.aim;
    const cs = p.construction;
    const g = stepBuilderGestureController(p.ctrl, builderFrame, a.aim, {
      pointCount: cs.points.length,
      hasPreview: Boolean(cs.preview),
    });
    p.ctrl = g.state;
    for (const action of g.actions) {
      p.actions.push(action);
      if (action.type === BUILDER_ACTIONS.PLACE) p.construction = placePoint(p.construction, action.world, action.snapStep);
    }
    p.ts += DT;
    return { raw, aim: a.aim, actions: g.actions };
  };
  p.hold = (kind, ms, opts) => {
    let last = null;
    for (let t = 0; t < ms; t += DT) last = p.frame(kind, opts);
    return last;
  };
  p.placed = () => p.actions.filter((a) => a.type === BUILDER_ACTIONS.PLACE);
  p.rejections = () => p.actions.filter((a) => a.type === BUILDER_ACTIONS.FEEDBACK).map((a) => a.reason);
  return p;
}

describe('Builder pinch regression: the real classifier scores a real pinch below 0.6', () => {
  it('reproduces the input: open hand is good enough to aim, the relaxed pinch scores < 0.6', () => {
    const o = { originX: 0.5, originY: 0.72, scale: FAR };
    const open = classifyHandGesture(buildSyntheticHand({ ...o, pose: 'OPEN_PALM' }));
    const pinch = classifyHandGesture(relaxedPinch(o));
    expect(open.gesture).toBe('OPEN_PALM');
    expect(open.quality).toBeGreaterThanOrEqual(0.6);
    expect(pinch.gesture).toBe('PINCH');
    expect(pinch.quality).toBeLessThan(0.6);
    expect(pinch.quality).toBeGreaterThanOrEqual(0.35);
  });

  it('documents the failure: with the old 0.6 pinch-frame gate the locked pinch was rejected', () => {
    const p = createPipeline({ controllerOptions: { pinchMinQuality: 0.6 } });
    p.hold('OPEN_PALM', 600);
    const r = p.hold('RELAXED_PINCH', 200);
    expect(r.aim.status).toBe(AIM_STATUS.LOCKED); // the orange target the user saw
    expect(p.placed()).toHaveLength(0);
    expect(p.rejections()).toContain(PLACEMENT_REJECTIONS.TRACKING);
    expect(getConstructionStep(p.construction)).toBe(CONSTRUCTION_STEPS.PLACE_P1);
  });
});

describe('Builder pinch regression: end to end through routing and GB2 state', () => {
  it('a relaxed pinch at webcam distance places P1 at the locked pre-pinch target', () => {
    const p = createPipeline();
    p.hold('OPEN_PALM', 600);
    const aimBefore = p.lastAim;
    expect(aimBefore.ready).toBe(true);
    p.hold('RELAXED_PINCH', 200);

    expect(p.rejections()).toEqual([]);
    expect(p.placed()).toHaveLength(1);
    expect(p.placed()[0].world).toEqual(aimBefore.world);
    expect(p.construction.points).toHaveLength(1);
    expect(p.construction.points[0]).toEqual(aimBefore.world);
    expect(getConstructionStep(p.construction)).toBe(CONSTRUCTION_STEPS.PLACE_P2);
  });

  it('Explore/G3 never sees the pinch while in Builder mode', () => {
    const p = createPipeline();
    p.hold('OPEN_PALM', 300);
    p.hold('RELAXED_PINCH', 200);
    expect(p.lastExploreFrame.activeGesture).not.toBe('PINCH');
  });

  it('release, re-arm, move, pinch places P2 and produces a preview with an equation', () => {
    const p = createPipeline();
    p.hold('OPEN_PALM', 600, { x: 0.45 });
    p.hold('RELAXED_PINCH', 200, { x: 0.45 });
    p.hold('OPEN_PALM', 600, { x: 0.6, y: 0.62 });
    const p2Target = p.lastAim.world;
    p.hold('RELAXED_PINCH', 200, { x: 0.6, y: 0.62 });

    expect(p.placed()).toHaveLength(2);
    expect(p.construction.points[1]).toEqual(p2Target);
    expect(p.construction.points[0]).not.toEqual(p.construction.points[1]);
    expect(p.construction.preview).toBeTruthy();
    expect(typeof p.construction.preview.equation).toBe('string');
    expect(getConstructionStep(p.construction)).toBe(CONSTRUCTION_STEPS.CONFIRM);
  });

  it('holding the pinch places exactly one point', () => {
    const p = createPipeline();
    p.hold('OPEN_PALM', 600);
    p.hold('RELAXED_PINCH', 1500);
    expect(p.placed()).toHaveLength(1);
  });
});

describe('Builder pinch regression: safety gates still hold', () => {
  it('a pinch without first re-arming (open hand) is rejected', () => {
    const p = createPipeline();
    p.hold('OPEN_PALM', 600);
    p.hold('RELAXED_PINCH', 200);
    // a too-short open phase (< 150 ms re-arm) before the next pinch START
    p.hold('OPEN_PALM', 120);
    p.hold('RELAXED_PINCH', 200);
    expect(p.placed()).toHaveLength(1);
    expect(p.rejections()).toContain(PLACEMENT_REJECTIONS.NOT_ARMED);
  });

  it('an open hand below the 0.6 quality bar never arms, so its pinch is rejected', () => {
    const frame = (q, gesture, isFresh = true) => ({
      timestampMs: 0,
      isConfirmed: true,
      isFresh,
      landmarks: buildSyntheticHand({ pose: 'OPEN_PALM', originX: 0.5, originY: 0.72 }),
      classification: { gesture, quality: q, confidence: 1 },
      activeGesture: gesture,
      events: [],
    });
    let s = createBuilderGestureController();
    let ts = 1000;
    for (let i = 0; i < 20; i++, ts += DT) {
      s = stepBuilderGestureController(s, { ...frame(0.55, 'OPEN_PALM'), timestampMs: ts }, null, { pointCount: 0 }).state;
    }
    expect(s.pinchArm.armed).toBe(false);
  });

  it('isConfirmedPinchFrame requires a fresh frame, a hand, the PINCH label and the 0.35 floor', () => {
    const base = {
      isConfirmed: true,
      isFresh: true,
      landmarks: buildSyntheticHand({ pose: 'PINCH', originX: 0.5, originY: 0.72 }),
      classification: { gesture: 'PINCH', quality: 0.38 },
    };
    expect(isConfirmedPinchFrame(base)).toBe(true);
    expect(isConfirmedPinchFrame({ ...base, isFresh: false })).toBe(false);
    expect(isConfirmedPinchFrame({ ...base, landmarks: null })).toBe(false);
    expect(isConfirmedPinchFrame({ ...base, isConfirmed: false })).toBe(false);
    expect(isConfirmedPinchFrame({ ...base, classification: { gesture: 'UNKNOWN', quality: 0.9 } })).toBe(false);
    expect(isConfirmedPinchFrame({ ...base, classification: { gesture: 'PINCH', quality: 0.3 } })).toBe(false);
  });

  it('a stale (bridged) pinch START frame is still rejected', () => {
    const p = createPipeline();
    p.hold('OPEN_PALM', 600);
    p.hold('RELAXED_PINCH', 200, { isFresh: false });
    expect(p.placed()).toHaveLength(0);
  });
});

describe('Slope gestures share the fix (GB4-C)', () => {
  it('a relaxed pinch at webcam distance grabs the line and moving up raises the slope live', () => {
    const observer = createGestureObserver({ enabled: true });
    let s = createSlopeGestureController();
    let ts = 1000;
    const out = [];
    const step = (kind, y) => {
      const landmarks = handFor(kind, { originX: 0.5, originY: y, scale: FAR });
      const snap = observer.processFrame({ landmarks, isConfirmed: true, timestampMs: ts });
      const frame = {
        timestampMs: ts,
        activeGesture: snap.activeGesture,
        classification: snap.classification,
        landmarks,
        isConfirmed: true,
        isFresh: true,
        events: snap.events,
      };
      const r = stepSlopeGestureController(s, routeGestureFrame(frame, STUDIO_MODES.ANIMATE).builderFrame, { running: true, slope: 2 });
      s = r.state;
      out.push(...r.actions);
      ts += DT;
    };
    for (let t = 0; t < 600; t += DT) step('OPEN_PALM', 0.72);
    for (let i = 0; i < 6; i++) step('RELAXED_PINCH', 0.72);
    for (let i = 1; i <= 10; i++) step('RELAXED_PINCH', 0.72 - i * 0.01);
    const sets = out.filter((a) => a.type === SLOPE_ACTIONS.SET_SLOPE).map((a) => a.slope);
    expect(out.filter((a) => a.type === SLOPE_ACTIONS.FEEDBACK && a.level === 'error')).toEqual([]);
    expect(sets.length).toBeGreaterThan(1); // live updates while the pinch is held
    expect(sets[sets.length - 1]).toBeGreaterThan(2);
  });
});

describe('Construction panel instruction text', () => {
  const render = (props) => renderToString(React.createElement(GraphConstructionPanel, props));
  it('shows the hand (pinch) instruction when the camera is active', () => {
    const out = render({ construction: createConstructionState(), cameraActive: true });
    expect(out).toContain('pinch to place P1');
    expect(out).not.toContain('Click the graph to place the first point');
  });
  it('shows the mouse instruction only when the camera is off', () => {
    const out = render({ construction: createConstructionState(), cameraActive: false });
    expect(out).toContain('Click the graph to place the first point');
  });
});
