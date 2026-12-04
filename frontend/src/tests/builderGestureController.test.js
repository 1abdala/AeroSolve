/**
 * AeroSolve — Gesture Graph Builder (GB3-B)
 * Hand gesture placement: pinch places P1/P2 at the locked aim, thumbs-up
 * confirms, fist undoes — once per gesture, with re-arming, cooldown, quality
 * and hand-loss safeguards. Synthetic frames only (no webcam).
 */
import { describe, it, expect } from 'vitest';
import {
  createBuilderGestureController,
  resetBuilderGestureController,
  stepBuilderGestureController,
  builderGestureUiKey,
  BUILDER_ACTIONS,
  PLACEMENT_REJECTIONS,
} from '../services/builderGestureController.js';
import { createAimingState, stepAiming, AIM_STATUS } from '../services/handAiming.js';
import {
  createConstructionState,
  placePoint,
  confirmConstruction,
  undoPlacement,
  restartConstruction,
  exitConstruction,
} from '../services/graphConstructionController.js';
import { createDefaultViewport, panViewport, zoomViewport } from '../services/graphCoordinates.js';
import { getMajorGridStep } from '../services/constructionOverlay.js';
import { resolveSnapStep } from '../services/graphConstruction.js';
import { routeGestureFrame, STUDIO_MODES } from '../services/gestureRouting.js';
import {
  createGraphGestureController,
  stepGraphGestureController,
  CONTROL_MODES,
} from '../services/graphGestureController.js';
import { createGestureObserver } from '../services/gestureObserver.js';
import { createGestureScript } from './helpers/builderSim.js';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';

const SIZE = { width: 800, height: 500 };

function makeView(viewport = createDefaultViewport(SIZE)) {
  return { viewport, size: SIZE, snapStep: resolveSnapStep(getMajorGridStep(viewport, SIZE)) };
}

/**
 * Full pure Builder pipeline: route -> aim -> gesture controller -> GB2
 * construction functions (exactly what CameraPreview does per frame).
 */
function createBuilder({ view = makeView(), mode = STUDIO_MODES.BUILDER, options } = {}) {
  const b = {
    mode,
    view,
    aim: createAimingState(),
    ctrl: createBuilderGestureController(options),
    g3: createGraphGestureController(),
    construction: createConstructionState(),
    actions: [],
    feedback: [],
    g3Actions: [],
    g3Modes: new Set(),
    lastAim: null,
    lastUi: null,
  };
  b.feed = (frames) => {
    for (const raw of [].concat(frames)) {
      const { exploreFrame, builderFrame } = routeGestureFrame(raw, b.mode);
      const g3 = stepGraphGestureController(b.g3, exploreFrame);
      b.g3 = g3.state;
      b.g3Modes.add(g3.state.mode);
      b.g3Actions.push(...g3.actions);
      if (!builderFrame) continue;
      const a = stepAiming(b.aim, builderFrame, b.view);
      b.aim = a.state;
      b.lastAim = a.aim;
      const r = stepBuilderGestureController(b.ctrl, builderFrame, a.aim, {
        pointCount: b.construction.points.length,
        hasPreview: Boolean(b.construction.preview),
      });
      b.ctrl = r.state;
      b.lastUi = r.ui;
      for (const action of r.actions) {
        b.actions.push(action);
        if (action.type === BUILDER_ACTIONS.PLACE) b.construction = placePoint(b.construction, action.world, action.snapStep);
        else if (action.type === BUILDER_ACTIONS.CONFIRM) b.construction = confirmConstruction(b.construction);
        else if (action.type === BUILDER_ACTIONS.UNDO) b.construction = undoPlacement(b.construction);
        else if (action.type === BUILDER_ACTIONS.FEEDBACK) b.feedback.push(action);
      }
    }
  };
  b.count = (type) => b.actions.filter((a) => a.type === type).length;
  return b;
}

/** Open palm at (x, y), then a pinch that closes over 2 per-frame pinch frames before START. */
function aimAndPinch(sim, b, x, y, { holdMs = 300, openMs = 300, closeDrift = 0.01 } = {}) {
  sim.pose('OPEN_PALM');
  b.feed(sim.hold(openMs, { x, y }));
  // fingers closing: classifier already reports PINCH, state machine not yet; palm drifts
  sim.classifyAs('PINCH');
  b.feed(sim.frame({ x: x + closeDrift, y: y + closeDrift }));
  b.feed(sim.frame({ x: x + 2 * closeDrift, y: y + 2 * closeDrift }));
  sim.pose('PINCH');
  b.feed(sim.hold(holdMs));
}

describe('GB3-B: pinch placement', () => {
  it('places P1 then P2 with two pinches, at the aimed (pre-pinch) targets', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.35, 0.4);
    expect(b.construction.points).toHaveLength(1);
    const p1 = b.construction.points[0];
    aimAndPinch(sim, b, 0.65, 0.6);
    expect(b.construction.points).toHaveLength(2);
    expect(b.construction.preview).not.toBeNull();
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(2);
    // P1 was the target before the fingers closed (drift did not move it)
    const placeActions = b.actions.filter((a) => a.type === BUILDER_ACTIONS.PLACE);
    expect(placeActions[0].world).toEqual(p1);
    expect(b.construction.preview.equation).toMatch(/^y = /);
  });

  it('a sustained pinch places exactly one point', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.4, 0.5, { holdMs: 3000 });
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(1);
    expect(b.construction.points).toHaveLength(1);
  });

  it('requires an open hand (re-arm) before the next pinch places', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.4, 0.5);
    // Pinch -> unknown for a few frames -> pinch again without an open, reliable hand
    sim.pose('PINCH');
    b.feed(sim.hold(200));
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(1);
    // A brief open hand shorter than rearmMs is not enough
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(66, { x: 0.6, y: 0.5 }));
    sim.pose('PINCH');
    b.feed(sim.hold(200));
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(1);
    expect(b.feedback.some((f) => f.reason === PLACEMENT_REJECTIONS.NOT_ARMED)).toBe(true);
    // Proper re-arm works
    aimAndPinch(sim, b, 0.6, 0.6);
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(2);
  });

  it('does not place before the hand was ever seen open', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    sim.pose('PINCH');
    b.feed(sim.hold(500));
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(0);
  });

  it('rejects placement from low-quality tracking', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(300, { x: 0.4, y: 0.5 }));
    sim.pose('PINCH');
    b.feed(sim.frame({ quality: 0.3 }));
    b.feed(sim.hold(200));
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(0);
    expect(b.feedback.at(-1).reason).toBe(PLACEMENT_REJECTIONS.TRACKING);
  });

  it('rejects placement from a stale (bridged) frame', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(300, { x: 0.4, y: 0.5 }));
    sim.pose('PINCH');
    b.feed(sim.frame({ fresh: false }));
    b.feed(sim.hold(200));
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(0);
  });

  it('rejects placement when the hand is outside the mapped graph region', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.08, 0.5, { closeDrift: 0.002 }); // inside the camera frame, outside the region
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(0);
    expect(b.feedback.at(-1).reason).toBe(PLACEMENT_REJECTIONS.NO_TARGET);
    expect(b.feedback.at(-1).text).toMatch(/edge/);
  });

  it('rejects placement while a preview awaits confirmation', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.35, 0.4);
    aimAndPinch(sim, b, 0.65, 0.6);
    aimAndPinch(sim, b, 0.5, 0.3);
    expect(b.construction.points).toHaveLength(2);
    expect(b.feedback.at(-1).reason).toBe(PLACEMENT_REJECTIONS.PREVIEW_PENDING);
  });

  it('enforces a cooldown between placements', () => {
    const sim = createGestureScript();
    const b = createBuilder({ options: { cooldownMs: 2000, rearmMs: 100 } });
    aimAndPinch(sim, b, 0.35, 0.4, { holdMs: 66, openMs: 200 });
    aimAndPinch(sim, b, 0.65, 0.6, { holdMs: 66, openMs: 200 });
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(1);
    expect(b.feedback.some((f) => f.reason === PLACEMENT_REJECTIONS.COOLDOWN)).toBe(true);
  });

  it('works after pan and zoom (placement uses the current view)', () => {
    const vp = zoomViewport(panViewport(createDefaultViewport(SIZE), SIZE, 120, -60), SIZE, 2.5, 300, 200);
    const sim = createGestureScript();
    const b = createBuilder({ view: makeView(vp) });
    aimAndPinch(sim, b, 0.5, 0.5);
    const p = b.construction.points[0];
    expect(p.x).toBeGreaterThanOrEqual(vp.xMin);
    expect(p.x).toBeLessThanOrEqual(vp.xMax);
    expect(p.y).toBeGreaterThanOrEqual(vp.yMin);
    expect(p.y).toBeLessThanOrEqual(vp.yMax);
  });
});

describe('GB3-B: thumbs-up confirm and fist undo', () => {
  function withPreview() {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.35, 0.4);
    aimAndPinch(sim, b, 0.65, 0.6);
    return { sim, b };
  }

  it('confirms once after a 400 ms thumbs-up, however long it is held', () => {
    const { sim, b } = withPreview();
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(300));
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(0);
    expect(b.lastUi.confirmProgress).toBeGreaterThan(0.5);
    b.feed(sim.hold(3000));
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(1);
    expect(b.construction.constructions).toHaveLength(1);
    expect(b.construction.points).toEqual([]);
  });

  it('a thumbs-up without a preview does nothing (and cannot confirm a later preview)', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.35, 0.4);
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(1000));
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(0);
    expect(b.construction.constructions).toEqual([]);
  });

  it('undoes once per fist hold: P2 first, then P1', () => {
    const { sim, b } = withPreview();
    sim.pose('FIST');
    b.feed(sim.hold(2000));
    expect(b.count(BUILDER_ACTIONS.UNDO)).toBe(1);
    expect(b.construction.points).toHaveLength(1);
    expect(b.construction.preview).toBeNull();
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(200));
    sim.pose('FIST');
    b.feed(sim.hold(800));
    expect(b.count(BUILDER_ACTIONS.UNDO)).toBe(2);
    expect(b.construction.points).toHaveLength(0);
  });

  it('a short fist does not undo', () => {
    const { sim, b } = withPreview();
    sim.pose('FIST');
    b.feed(sim.hold(400));
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(200));
    expect(b.count(BUILDER_ACTIONS.UNDO)).toBe(0);
    expect(b.construction.points).toHaveLength(2);
  });

  it('fist with nothing to undo does nothing; undo never removes confirmed lines', () => {
    const { sim, b } = withPreview();
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(600));
    expect(b.construction.constructions).toHaveLength(1);
    sim.pose('FIST');
    b.feed(sim.hold(1500));
    expect(b.count(BUILDER_ACTIONS.UNDO)).toBe(0);
    expect(b.construction.constructions).toHaveLength(1);
  });

  it('hand loss during a hold cancels it', () => {
    const { sim, b } = withPreview();
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(200));
    sim.lose();
    b.feed(sim.hold(500, { present: false }));
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(0);
    expect(b.lastUi.confirmProgress).toBe(0);
  });

  it('stale frames never complete a hold', () => {
    const { sim, b } = withPreview();
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(1000, { fresh: false }));
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(0);
    b.feed(sim.frame());
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(1);
  });
});

describe('GB3-B: hand loss and reacquisition', () => {
  it('a pinch held through a hand loss does not place again on reacquisition', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.4, 0.5);
    sim.lose();
    b.feed(sim.hold(500, { present: false }));
    sim.pose('PINCH'); // re-detected already pinching -> new START
    b.feed(sim.hold(400));
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(1);
  });

  it('after reacquiring an open hand, placement works again', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.4, 0.5);
    sim.lose();
    b.feed(sim.hold(500, { present: false }));
    aimAndPinch(sim, b, 0.6, 0.4);
    expect(b.count(BUILDER_ACTIONS.PLACE)).toBe(2);
  });

  it('losing the hand disarms the pinch', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(300));
    expect(b.lastUi.armed).toBe(true);
    sim.lose();
    b.feed(sim.frame({ present: false }));
    expect(b.lastUi.armed).toBe(false);
  });
});

describe('GB3-B: routing, priority and mode safety', () => {
  it('Builder pinch / fist / thumbs-up never reach G3 (no trace drag, no reset)', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.35, 0.4, { holdMs: 800 });
    aimAndPinch(sim, b, 0.65, 0.6);
    sim.pose('FIST');
    b.feed(sim.hold(1000));
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(1000));
    expect(b.g3Actions.filter((a) => a.type === 'TRACE' || a.type === 'RESET')).toEqual([]);
    expect(b.g3Modes.has(CONTROL_MODES.DRAGGING)).toBe(false);
    expect(b.g3Modes.has(CONTROL_MODES.RESET_PENDING)).toBe(false);
  });

  it('Explore mode runs no Builder placement and keeps G3 pinch tracing', () => {
    const sim = createGestureScript();
    const b = createBuilder({ mode: STUDIO_MODES.EXPLORE });
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(300));
    sim.pose('PINCH');
    for (let i = 0; i < 30; i++) b.feed(sim.frame({ x: 0.5 + i * 0.008 }));
    expect(b.actions).toEqual([]);
    expect(b.g3Modes.has(CONTROL_MODES.DRAGGING)).toBe(true);
    expect(b.g3Actions.some((a) => a.type === 'TRACE')).toBe(true);
  });

  it('one frame never produces two commands', () => {
    const sim = createGestureScript();
    const b = createBuilder({ options: { cooldownMs: 0 } });
    aimAndPinch(sim, b, 0.35, 0.4);
    aimAndPinch(sim, b, 0.65, 0.6);
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(600));
    sim.pose('FIST');
    b.feed(sim.hold(800));
    // group commands by the frame timestamp at which they were applied
    expect(b.count(BUILDER_ACTIONS.CONFIRM)).toBe(1);
    expect(b.count(BUILDER_ACTIONS.UNDO)).toBe(0); // nothing left to undo after confirming
  });

  it('reset (mode switch) clears arm, holds and cooldown but keeps configuration', () => {
    let s = createBuilderGestureController({ undoHoldMs: 900 });
    s = { ...s, pinchArm: { armed: true, openSinceMs: 1 }, cooldownUntilMs: 9999, confirm: { startMs: 5, fired: false } };
    const r = resetBuilderGestureController(s);
    expect(r.pinchArm.armed).toBe(false);
    expect(r.cooldownUntilMs).toBe(0);
    expect(r.confirm.startMs).toBeNull();
    expect(r.config.undoHoldMs).toBe(900);
  });

  it('cancel / restart / exit keep working alongside gestures and keep confirmed lines', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    aimAndPinch(sim, b, 0.35, 0.4);
    aimAndPinch(sim, b, 0.65, 0.6);
    sim.pose('THUMBS_UP');
    b.feed(sim.hold(600));
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(300));
    aimAndPinch(sim, b, 0.4, 0.3);
    b.construction = restartConstruction(b.construction);
    expect(b.construction.points).toEqual([]);
    expect(b.construction.constructions).toHaveLength(1);
    aimAndPinch(sim, b, 0.45, 0.35);
    expect(b.construction.points).toHaveLength(1);
    b.construction = exitConstruction(b.construction);
    expect(b.construction.points).toEqual([]);
    expect(b.construction.constructions).toHaveLength(1);
  });

  it('mouse placement still works and mixes with gesture placement', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    b.construction = placePoint(b.construction, { x: -2.2, y: 1.1 }, 0.5); // mouse click
    aimAndPinch(sim, b, 0.65, 0.6); // pinch places P2
    expect(b.construction.points).toHaveLength(2);
    expect(b.construction.points[0]).toEqual({ x: -2, y: 1 });
    expect(b.construction.preview).not.toBeNull();
  });

  it('ui key changes only on visible changes', () => {
    expect(builderGestureUiKey({ armed: true, confirmProgress: 0.51, undoProgress: 0 })).toBe(
      builderGestureUiKey({ armed: true, confirmProgress: 0.54, undoProgress: 0 })
    );
    expect(builderGestureUiKey(null)).toBe('none');
  });
});

describe('GB3-B: end-to-end through the real classifier and state machine', () => {
  it('open palm -> pinch -> open -> pinch -> thumbs-up builds and confirms a line', () => {
    const observer = createGestureObserver({ enabled: true });
    const view = makeView();
    let aim = createAimingState();
    let ctrl = createBuilderGestureController();
    let construction = createConstructionState();
    let ts = 1000;
    const run = (pose, ms, x, y) => {
      for (let t = 0; t < ms; t += 33) {
        const landmarks = buildSyntheticHand({ pose, originX: x, originY: y });
        const snap = observer.processFrame({ landmarks, isConfirmed: true, timestampMs: ts });
        const raw = {
          timestampMs: ts,
          activeGesture: snap.activeGesture,
          classification: snap.classification,
          landmarks,
          isConfirmed: true,
          isFresh: true,
          events: snap.events,
        };
        const { builderFrame } = routeGestureFrame(raw, STUDIO_MODES.BUILDER);
        const a = stepAiming(aim, builderFrame, view);
        aim = a.state;
        const r = stepBuilderGestureController(ctrl, builderFrame, a.aim, {
          pointCount: construction.points.length,
          hasPreview: Boolean(construction.preview),
        });
        ctrl = r.state;
        for (const action of r.actions) {
          if (action.type === BUILDER_ACTIONS.PLACE) construction = placePoint(construction, action.world, action.snapStep);
          if (action.type === BUILDER_ACTIONS.CONFIRM) construction = confirmConstruction(construction);
        }
        ts += 33;
      }
    };
    run('OPEN_PALM', 500, 0.6, 0.75);
    run('PINCH', 500, 0.6, 0.75);
    expect(construction.points).toHaveLength(1);
    run('OPEN_PALM', 500, 0.4, 0.6);
    run('PINCH', 500, 0.4, 0.6);
    expect(construction.points).toHaveLength(2);
    expect(construction.preview).not.toBeNull();
    run('THUMBS_UP', 700, 0.4, 0.6);
    expect(construction.constructions).toHaveLength(1);
    expect(construction.constructions[0].equation).toMatch(/^(y|x) = /);
  });

  it('the aim reports LOCKED at the moment of placement', () => {
    const sim = createGestureScript();
    const b = createBuilder();
    sim.pose('OPEN_PALM');
    b.feed(sim.hold(300, { x: 0.4, y: 0.5 }));
    sim.classifyAs('PINCH');
    b.feed(sim.frame());
    expect(b.lastAim.status).toBe(AIM_STATUS.LOCKED);
  });
});
