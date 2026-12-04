/**
 * AeroSolve — Gesture Graph Builder (GB3-A)
 * Hand aiming: coordinate mapping (incl. pan/zoom), reliability gates,
 * sticky snapping, pre-pinch buffering and target locking. Aiming never
 * places points.
 */
import { describe, it, expect } from 'vitest';
import {
  createAimingState,
  resetAimingState,
  stepAiming,
  mapToCanvasUnit,
  stickySnapValue,
  getBufferedTarget,
  aimUiKey,
  describeAim,
  AIM_STATUS,
  AIM_REASONS,
  DEFAULT_AIMING_CONFIG,
} from '../services/handAiming.js';
import { computePalmCenter, toMirroredUnit } from '../services/handMotion.js';
import {
  createDefaultViewport,
  panViewport,
  zoomViewport,
  screenToWorld,
  worldToScreen,
} from '../services/graphCoordinates.js';
import { getMajorGridStep } from '../services/constructionOverlay.js';
import { resolveSnapStep, snapPoint } from '../services/graphConstruction.js';
import { createGestureObserver } from '../services/gestureObserver.js';
import { routeGestureFrame, STUDIO_MODES } from '../services/gestureRouting.js';
import { makeHand } from './helpers/handFixtures.js';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';

const SIZE = { width: 800, height: 500 };
const DT = 33;

function makeView(viewport = createDefaultViewport(SIZE), snapStep) {
  const step = snapStep === undefined ? resolveSnapStep(getMajorGridStep(viewport, SIZE)) : snapStep;
  return { viewport, size: SIZE, snapStep: step };
}

/** Frame whose palm centre is at the given MIRRORED camera-unit position. */
function frameAt(mx, my, overrides = {}) {
  // makeHand is centred near (cx, cy); shift so the palm centre lands exactly on (1 - mx, my)
  const base = makeHand(0.5, 0.5, 0.1);
  const c = computePalmCenter(base);
  const tx = 1 - mx - c.x;
  const ty = my - c.y;
  const landmarks = base.map((p) => ({ x: p.x + tx, y: p.y + ty, z: 0 }));
  const gesture = overrides.gesture ?? 'OPEN_PALM';
  return {
    timestampMs: overrides.ts ?? 1000,
    activeGesture: overrides.activeGesture !== undefined ? overrides.activeGesture : gesture,
    classification: { gesture, quality: overrides.quality ?? 0.9, confidence: 0.9 },
    landmarks,
    isConfirmed: overrides.isConfirmed ?? true,
    isFresh: overrides.isFresh ?? true,
    events: [],
  };
}

/** Expected (unsmoothed) world point for a mirrored camera position. */
function expectedWorld(mx, my, view) {
  const u = mapToCanvasUnit({ x: mx, y: my }, DEFAULT_AIMING_CONFIG.region);
  return screenToWorld(view.viewport, view.size, u.x * view.size.width, u.y * view.size.height);
}

describe('GB3-A: mapToCanvasUnit', () => {
  it('maps the central region onto the whole canvas and clamps outside it', () => {
    expect(mapToCanvasUnit({ x: 0.15, y: 0.15 })).toEqual({ x: 0, y: 0 });
    expect(mapToCanvasUnit({ x: 0.85, y: 0.85 })).toEqual({ x: 1, y: 1 });
    const mid = mapToCanvasUnit({ x: 0.5, y: 0.5 });
    expect(mid.x).toBeCloseTo(0.5, 12);
    expect(mid.y).toBeCloseTo(0.5, 12);
    expect(mapToCanvasUnit({ x: 0.02, y: 0.99 })).toEqual({ x: 0, y: 1 });
    expect(mapToCanvasUnit({ x: NaN, y: 0.5 })).toBeNull();
  });

  it('uses the mirrored palm centre (hand on the student\'s right -> right of the graph)', () => {
    const view = makeView();
    // Unmirrored landmark x = 0.3 is displayed at mirrored x = 0.7 (right side)
    const lm = makeHand(0.3, 0.5, 0.1);
    const mirrored = toMirroredUnit(computePalmCenter(lm));
    expect(mirrored.x).toBeGreaterThan(0.5);
    const { aim } = stepAiming(createAimingState(), { ...frameAt(0.5, 0.5), landmarks: lm }, view);
    expect(aim.cursor.x).toBeGreaterThan(0.5);
    expect(aim.live.x).toBeGreaterThan(0);
  });
});

describe('GB3-A: graph-coordinate mapping', () => {
  const check = (view) => {
    for (const [mx, my] of [
      [0.5, 0.5],
      [0.3, 0.7],
      [0.72, 0.25],
    ]) {
      const { aim } = stepAiming(createAimingState(), frameAt(mx, my), view);
      const exact = expectedWorld(mx, my, view);
      expect(aim.live).toEqual(snapPoint(exact, view.snapStep));
      // The target is drawn within half a snap step of the hand cursor
      const cursorPx = { px: aim.cursor.x * SIZE.width, py: aim.cursor.y * SIZE.height };
      const drawn = worldToScreen(view.viewport, SIZE, aim.live.x, aim.live.y);
      const pxPerUnit = SIZE.width / (view.viewport.xMax - view.viewport.xMin);
      expect(Math.abs(drawn.px - cursorPx.px)).toBeLessThanOrEqual((view.snapStep / 2) * pxPerUnit + 1e-6);
      expect(Math.abs(drawn.py - cursorPx.py)).toBeLessThanOrEqual((view.snapStep / 2) * pxPerUnit + 1e-6);
    }
  };

  it('matches screenToWorld + snapping in the default view', () => check(makeView()));

  it('stays exact after panning', () => check(makeView(panViewport(createDefaultViewport(SIZE), SIZE, 160, -90))));

  it('stays exact after zooming in and out', () => {
    check(makeView(zoomViewport(createDefaultViewport(SIZE), SIZE, 3.5, 200, 120)));
    check(makeView(zoomViewport(createDefaultViewport(SIZE), SIZE, 0.2, 650, 400)));
  });

  it('re-maps the same hand position when the view changes between frames', () => {
    const v1 = makeView();
    const v2 = makeView(panViewport(v1.viewport, SIZE, 200, 0));
    let s = stepAiming(createAimingState(), frameAt(0.5, 0.5), v1).state;
    const { aim } = stepAiming(s, frameAt(0.5, 0.5, { ts: 1033 }), v2);
    expect(aim.live).toEqual(snapPoint(expectedWorld(0.5, 0.5, v2), v2.snapStep));
  });

  it('does not snap when the snap step is 0', () => {
    const view = makeView(undefined, 0);
    const { aim } = stepAiming(createAimingState(), frameAt(0.41, 0.57), view);
    const exact = expectedWorld(0.41, 0.57, view);
    expect(aim.live.x).toBeCloseTo(exact.x, 12);
    expect(aim.live.y).toBeCloseTo(exact.y, 12);
  });
});

describe('GB3-A: reliability gates', () => {
  const view = makeView();

  it('is ready for a fresh, good-quality, centred hand', () => {
    const { aim } = stepAiming(createAimingState(), frameAt(0.5, 0.5), view);
    expect(aim.status).toBe(AIM_STATUS.TRACKING);
    expect(aim.ready).toBe(true);
    expect(aim.reason).toBeNull();
  });

  it.each([
    ['no landmarks', { landmarks: null }, AIM_REASONS.NO_HAND],
    ['unconfirmed hand', { isConfirmed: false }, AIM_REASONS.NO_HAND],
  ])('shows no target for %s', (_, patch, reason) => {
    const { aim } = stepAiming(createAimingState(), { ...frameAt(0.5, 0.5), ...patch }, view);
    expect(aim.status).toBe(AIM_STATUS.NO_HAND);
    expect(aim.world).toBeNull();
    expect(aim.cursor).toBeNull();
    expect(aim.reason).toBe(reason);
  });

  it.each([
    ['stale (bridged) frames', frameAt(0.5, 0.5, { isFresh: false }), AIM_REASONS.STALE_FRAME],
    ['low classifier quality', frameAt(0.5, 0.5, { quality: 0.4 }), AIM_REASONS.LOW_QUALITY],
    ['a hand near the camera edge', frameAt(0.03, 0.5), AIM_REASONS.NEAR_EDGE],
    ['two-finger panning', frameAt(0.5, 0.5, { gesture: 'TWO_FINGERS' }), AIM_REASONS.PANNING],
  ])('is visible but not ready for %s', (_, frame, reason) => {
    const { aim } = stepAiming(createAimingState(), frame, view);
    expect(aim.status).toBe(AIM_STATUS.UNSTABLE);
    expect(aim.ready).toBe(false);
    expect(aim.reason).toBe(reason);
    expect(aim.world).not.toBeNull();
  });

  it('has no target without a valid graph view', () => {
    const { aim } = stepAiming(createAimingState(), frameAt(0.5, 0.5), null);
    expect(aim.status).toBe(AIM_STATUS.NO_HAND);
    expect(aim.reason).toBe(AIM_REASONS.NO_VIEW);
  });

  it('losing the hand clears smoothing, buffer and lock', () => {
    let s = createAimingState();
    s = stepAiming(s, frameAt(0.5, 0.5), view).state;
    s = stepAiming(s, frameAt(0.5, 0.5, { ts: 1033, gesture: 'PINCH', activeGesture: 'PINCH' }), view).state;
    expect(s.lock).not.toBeNull();
    s = stepAiming(s, { ...frameAt(0.5, 0.5, { ts: 1066 }), landmarks: null }, view).state;
    expect(s.lock).toBeNull();
    expect(s.buffer).toEqual([]);
    expect(s.smoothed).toBeNull();
  });
});

describe('GB3-A: smoothing and sticky snapping', () => {
  it('starts without lag and then smooths towards the hand', () => {
    const view = makeView(undefined, 0);
    let r = stepAiming(createAimingState(), frameAt(0.3, 0.5), view);
    expect(r.aim.cursor.x).toBeCloseTo(mapToCanvasUnit({ x: 0.3, y: 0.5 }).x, 12);
    r = stepAiming(r.state, frameAt(0.7, 0.5, { ts: 1033 }), view);
    const target = mapToCanvasUnit({ x: 0.7, y: 0.5 }).x;
    expect(r.aim.cursor.x).toBeGreaterThan(mapToCanvasUnit({ x: 0.3, y: 0.5 }).x);
    expect(r.aim.cursor.x).toBeLessThan(target);
    for (let i = 2; i < 40; i++) r = stepAiming(r.state, frameAt(0.7, 0.5, { ts: 1000 + i * DT }), view);
    expect(r.aim.cursor.x).toBeCloseTo(target, 6);
  });

  it('stickySnapValue keeps the previous value near a boundary', () => {
    expect(stickySnapValue(1.26, 1, 0.5)).toBe(1); // past midpoint 1.25, within sticky band
    expect(stickySnapValue(1.34, 1, 0.5)).toBe(1); // band edge is 1 + 0.35
    expect(stickySnapValue(1.36, 1, 0.5)).toBe(1.5);
    expect(stickySnapValue(0.66, 1, 0.5)).toBe(1);
    expect(stickySnapValue(0.64, 1, 0.5)).toBe(0.5);
    expect(stickySnapValue(1.26, NaN, 0.5)).toBe(1.5); // no history: normal snap
    expect(stickySnapValue(1.26, 1, 0)).toBe(1.26); // no step: unchanged
  });

  it('jitter around a snap boundary does not flicker the target', () => {
    const view = makeView(undefined, 1);
    // Find the mirrored x whose world x is exactly on the 0.5 boundary between 0 and 1
    const unitX = worldToScreen(view.viewport, SIZE, 0.5, 0).px / SIZE.width;
    const r = DEFAULT_AIMING_CONFIG.region;
    const mx = r.xMin + unitX * (r.xMax - r.xMin);
    const pxPerUnitMirror = (r.xMax - r.xMin) / (view.viewport.xMax - view.viewport.xMin);
    const jitter = 0.1 * pxPerUnitMirror; // +-0.1 graph units of hand noise
    let s = createAimingState({ smoothingAlpha: 1 });
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
      const res = stepAiming(s, frameAt(mx + (i % 2 ? jitter : -jitter), 0.5, { ts: 1000 + i * DT }), view);
      s = res.state;
      if (i > 0) seen.add(res.aim.live.x);
    }
    expect(seen.size).toBe(1);
  });

  it('a deliberate move still changes the target', () => {
    const view = makeView(undefined, 1);
    let s = createAimingState({ smoothingAlpha: 1 });
    const a = stepAiming(s, frameAt(0.5, 0.5), view);
    const b = stepAiming(a.state, frameAt(0.65, 0.5, { ts: 1033 }), view);
    expect(b.aim.live.x).toBeGreaterThan(a.aim.live.x);
  });
});

describe('GB3-A: pre-pinch buffer and target lock', () => {
  const view = makeView(undefined, 0.5);

  function aimSequence(steps, options) {
    let s = createAimingState(options);
    let ts = 1000;
    const out = [];
    for (const [mx, my, patch = {}] of steps) {
      const r = stepAiming(s, frameAt(mx, my, { ts, ...patch }), view);
      s = r.state;
      out.push(r.aim);
      ts += DT;
    }
    return { state: s, aims: out };
  }

  it('buffers only reliable, non-pinch targets and prunes old ones', () => {
    const { state } = aimSequence([
      [0.5, 0.5],
      [0.5, 0.5, { quality: 0.3 }],
      [0.5, 0.5, { isFresh: false }],
      [0.5, 0.5, { gesture: 'TWO_FINGERS' }],
      [0.5, 0.5],
    ]);
    expect(state.buffer).toHaveLength(2);
    const long = aimSequence(Array.from({ length: 30 }, () => [0.5, 0.5]));
    for (const e of long.state.buffer) expect(long.state.lastTimestampMs - e.ts).toBeLessThanOrEqual(400);
    expect(getBufferedTarget(long.state)).toEqual(long.aims[long.aims.length - 1].live);
  });

  it('locks to the last pre-pinch target even if the palm drifts while pinching', () => {
    const steady = Array.from({ length: 8 }, () => [0.5, 0.5]);
    const pinching = [
      [0.58, 0.6, { gesture: 'PINCH', activeGesture: 'OPEN_PALM' }], // per-frame pinch seen first
      [0.6, 0.62, { gesture: 'PINCH', activeGesture: 'OPEN_PALM' }],
      [0.6, 0.62, { gesture: 'PINCH', activeGesture: 'PINCH' }], // START confirmed
      [0.62, 0.64, { gesture: 'PINCH', activeGesture: 'PINCH' }],
    ];
    const { aims } = aimSequence([...steady, ...pinching], { smoothingAlpha: 1 });
    const preTarget = aims[steady.length - 1].live;
    for (const aim of aims.slice(steady.length)) {
      expect(aim.status).toBe(AIM_STATUS.LOCKED);
      expect(aim.world).toEqual(preTarget);
      expect(aim.ready).toBe(true);
    }
    expect(aims[aims.length - 1].live).not.toEqual(preTarget); // the live aim did move
  });

  it('unlocks when the pinch is released', () => {
    const { aims } = aimSequence([
      [0.5, 0.5],
      [0.5, 0.5, { gesture: 'PINCH', activeGesture: 'PINCH' }],
      [0.5, 0.5, { gesture: 'OPEN_PALM', activeGesture: 'OPEN_PALM' }],
    ]);
    expect(aims[1].status).toBe(AIM_STATUS.LOCKED);
    expect(aims[2].status).toBe(AIM_STATUS.TRACKING);
  });

  it('drops a lock that never becomes an active pinch, until a non-pinch frame is seen', () => {
    const flicker = Array.from({ length: 14 }, () => [0.5, 0.5, { gesture: 'PINCH', activeGesture: 'OPEN_PALM' }]);
    const { aims } = aimSequence([[0.5, 0.5], ...flicker, [0.5, 0.5], [0.5, 0.5, { gesture: 'PINCH', activeGesture: 'PINCH' }]]);
    expect(aims[1].status).toBe(AIM_STATUS.LOCKED);
    const afterTimeout = aims.slice(1, 15).findIndex((a) => a.status !== AIM_STATUS.LOCKED);
    expect(afterTimeout).toBeGreaterThan(0);
    for (const a of aims.slice(1 + afterTimeout, 15)) expect(a.status).not.toBe(AIM_STATUS.LOCKED);
    expect(aims[15].status).toBe(AIM_STATUS.TRACKING);
    expect(aims[16].status).toBe(AIM_STATUS.LOCKED); // a fresh pinch can lock again
  });

  it('does not lock without a reliable pre-pinch target (hand arrives already pinching)', () => {
    const { aims } = aimSequence([
      [0.5, 0.5, { gesture: 'PINCH', activeGesture: 'PINCH' }],
      [0.5, 0.5, { gesture: 'PINCH', activeGesture: 'PINCH' }],
    ]);
    for (const a of aims) expect(a.status).not.toBe(AIM_STATUS.LOCKED);
  });

  it('does not lock from stale frames', () => {
    const { aims } = aimSequence([
      [0.5, 0.5],
      [0.5, 0.5, { gesture: 'PINCH', activeGesture: 'PINCH', isFresh: false }],
    ]);
    expect(aims[1].status).not.toBe(AIM_STATUS.LOCKED);
  });

  it('resetAimingState keeps the configuration', () => {
    const s = resetAimingState(createAimingState({ bufferMs: 250 }));
    expect(s.config.bufferMs).toBe(250);
    expect(s.buffer).toEqual([]);
  });
});

describe('GB3-A: UI helpers', () => {
  it('aimUiKey changes only when the visible target or status changes', () => {
    const view = makeView(undefined, 1);
    let s = createAimingState({ smoothingAlpha: 1 });
    const a = stepAiming(s, frameAt(0.5, 0.5), view);
    const b = stepAiming(a.state, frameAt(0.501, 0.5, { ts: 1033 }), view);
    expect(aimUiKey(b.aim)).toBe(aimUiKey(a.aim));
    const c = stepAiming(b.state, frameAt(0.5, 0.5, { ts: 1066, quality: 0.2 }), view);
    expect(aimUiKey(c.aim)).not.toBe(aimUiKey(b.aim));
  });

  it('describes each state for students', () => {
    expect(describeAim(null)).toMatch(/Show one hand/);
    expect(describeAim({ status: AIM_STATUS.TRACKING })).toMatch(/palm/);
    expect(describeAim({ status: AIM_STATUS.LOCKED })).toMatch(/locked/i);
    expect(describeAim({ status: AIM_STATUS.UNSTABLE, reason: AIM_REASONS.NEAR_EDGE })).toMatch(/centre/);
  });
});

describe('GB3-A: end-to-end with the real classifier and state machine', () => {
  function run(script, mode = STUDIO_MODES.BUILDER) {
    const observer = createGestureObserver({ enabled: true });
    const view = makeView(undefined, 0.5);
    let aimState = createAimingState();
    let ts = 1000;
    const aims = [];
    for (const { pose, x, y } of script) {
      const landmarks = buildSyntheticHand({ pose, originX: x, originY: y });
      const snap = observer.processFrame({ landmarks, isConfirmed: true, timestampMs: ts });
      const raw = {
        timestampMs: ts,
        status: snap.status,
        activeGesture: snap.activeGesture,
        classification: snap.classification,
        landmarks,
        isConfirmed: true,
        isFresh: true,
        events: snap.events,
      };
      const { builderFrame } = routeGestureFrame(raw, mode);
      if (builderFrame) {
        const r = stepAiming(aimState, builderFrame, view);
        aimState = r.state;
        aims.push(r.aim);
      }
      ts += DT;
    }
    return aims;
  }

  it('aims with an open palm and locks the pre-pinch target when pinching', () => {
    const script = [
      ...Array.from({ length: 15 }, () => ({ pose: 'OPEN_PALM', x: 0.5, y: 0.72 })),
      // palm drifts a little while the pinch forms
      ...Array.from({ length: 10 }, (_, i) => ({ pose: 'PINCH', x: 0.5 - 0.004 * i, y: 0.72 + 0.003 * i })),
    ];
    const aims = run(script);
    const pre = aims[14];
    expect(pre.status).toBe(AIM_STATUS.TRACKING);
    const locked = aims.slice(15).filter((a) => a.status === AIM_STATUS.LOCKED);
    expect(locked.length).toBeGreaterThanOrEqual(8);
    for (const a of locked) expect(a.world).toEqual(pre.live);
  });

  it('Explore mode never runs Builder aiming', () => {
    const aims = run([{ pose: 'OPEN_PALM', x: 0.5, y: 0.72 }], STUDIO_MODES.EXPLORE);
    expect(aims).toEqual([]);
  });
});

describe('GB3-B: outside-region gate', () => {
  it('isInsideRegion respects the tolerance', async () => {
    const { isInsideRegion } = await import('../services/handAiming.js');
    const r = DEFAULT_AIMING_CONFIG.region;
    expect(isInsideRegion({ x: 0.5, y: 0.5 }, r, 0.03)).toBe(true);
    expect(isInsideRegion({ x: 0.13, y: 0.5 }, r, 0.03)).toBe(true);
    expect(isInsideRegion({ x: 0.1, y: 0.5 }, r, 0.03)).toBe(false);
    expect(isInsideRegion({ x: 0.5, y: 0.9 }, r, 0.03)).toBe(false);
    expect(isInsideRegion(null, r)).toBe(false);
  });

  it('a hand beyond the region is shown at the edge but is not ready and cannot lock', () => {
    const view = makeView();
    let r = stepAiming(createAimingState(), frameAt(0.08, 0.5), view);
    expect(r.aim.status).toBe(AIM_STATUS.UNSTABLE);
    expect(r.aim.reason).toBe(AIM_REASONS.OUTSIDE_REGION);
    expect(r.aim.cursor.x).toBe(0);
    expect(r.state.buffer).toEqual([]);
    r = stepAiming(r.state, frameAt(0.08, 0.5, { ts: 1033, gesture: 'PINCH', activeGesture: 'PINCH' }), view);
    expect(r.aim.status).not.toBe(AIM_STATUS.LOCKED);
  });
});
