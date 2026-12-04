/**
 * AeroSolve — Gesture Graph Builder (GB4-C, revised): LIVE hand control of the slope.
 *
 * Open palm arms, pinch grabs the working line, and while the pinch is held the
 * slope follows the palm's vertical displacement frame by frame; opening the
 * hand releases immediately. Fist hold = start / pause / resume. Synthetic
 * frames only (plus the real classifier / state machine in the end-to-end tests).
 */
import { describe, it, expect } from 'vitest';
import {
  createSlopeGestureController,
  resetSlopeGestureController,
  stepSlopeGestureController,
  slopeGestureUiKey,
  displacementToSlopeDelta,
  describeHandControl,
  SLOPE_ACTIONS,
  SLOPE_CONTROL_PHASES,
  DEFAULT_SLOPE_GESTURE_CONFIG,
} from '../services/slopeGestureController.js';
import {
  createSlopeAnimation,
  setLiveSlope,
  toggleAnimation,
  pauseAnimation,
  increaseSlope,
  getAnimatedLine,
  ANIMATION_STATUS,
} from '../services/slopeAnimation.js';
import { createConstructionState, placePoint, confirmConstruction } from '../services/graphConstructionController.js';
import { buildConstructionOverlay } from '../services/constructionOverlay.js';
import { routeGestureFrame, STUDIO_MODES } from '../services/gestureRouting.js';
import { createGraphGestureController, stepGraphGestureController, CONTROL_MODES } from '../services/graphGestureController.js';
import { createBuilderGestureController, stepBuilderGestureController } from '../services/builderGestureController.js';
import { extractHandAnchor } from '../services/handMotion.js';
import { createGestureObserver } from '../services/gestureObserver.js';
import { createGestureScript, handAt } from './helpers/builderSim.js';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';

const CFG = DEFAULT_SLOPE_GESTURE_CONFIG;
const PALM = extractHandAnchor(handAt(0.5, 0.55), 'pan').palmScale; // display palm scale of the sim hand
const palms = (n) => n * PALM; // n palm widths in camera units

function confirmedState() {
  const s = createConstructionState();
  return confirmConstruction(placePoint(placePoint(s, { x: 0, y: 1 }, 0.5), { x: 2, y: 5 }, 0.5)); // y = 2x + 1
}

/** Animate-mode pipeline, mirroring CameraPreview: route -> G3 copy + slope controller -> setLiveSlope. */
function createAnimator({ start = true, options, mode = STUDIO_MODES.ANIMATE } = {}) {
  const construction = confirmedState();
  const a = {
    mode,
    construction,
    record: construction.constructions[0],
    ctrl: createSlopeGestureController(options),
    g3: createGraphGestureController(),
    builder: createBuilderGestureController(),
    anim: null,
    actions: [],
    feedback: [],
    g3Actions: [],
    g3Modes: new Set(),
    builderActions: [],
    ui: null,
  };
  a.recordSnapshot = JSON.stringify(a.record);
  a.anim = createSlopeAnimation(a.record).state;
  if (start) a.anim = toggleAnimation(a.anim);
  a.feed = (frames) => {
    for (const raw of [].concat(frames)) {
      const { exploreFrame, builderFrame } = routeGestureFrame(raw, a.mode);
      const g3 = stepGraphGestureController(a.g3, exploreFrame);
      a.g3 = g3.state;
      a.g3Modes.add(g3.state.mode);
      a.g3Actions.push(...g3.actions);
      if (!builderFrame) continue;
      if (a.mode !== STUDIO_MODES.ANIMATE) {
        const b = stepBuilderGestureController(a.builder, builderFrame, null, { pointCount: 0, hasPreview: false });
        a.builder = b.state;
        a.builderActions.push(...b.actions);
        continue;
      }
      const r = stepSlopeGestureController(a.ctrl, builderFrame, {
        running: a.anim.status === ANIMATION_STATUS.RUNNING,
        slope: getAnimatedLine(a.anim).slopeValue,
        maxAbsSlope: a.anim.maxAbsSlope,
      });
      a.ctrl = r.state;
      a.ui = r.ui;
      for (const action of r.actions) {
        a.actions.push(action);
        if (action.type === SLOPE_ACTIONS.SET_SLOPE) a.anim = setLiveSlope(a.anim, action.slope);
        else if (action.type === SLOPE_ACTIONS.TOGGLE) a.anim = toggleAnimation(a.anim);
        else a.feedback.push(action);
      }
    }
  };
  a.count = (type) => a.actions.filter((x) => x.type === type).length;
  a.slope = () => getAnimatedLine(a.anim).slopeValue;
  a.texts = () => a.feedback.map((x) => x.text);
  return a;
}

const Y0 = 0.55;

/** Open hand (arms), then pinch at (0.5, Y0): the line is grabbed. */
function grab(sim, a, { openMs = 300 } = {}) {
  sim.pose('OPEN_PALM');
  a.feed(sim.hold(openMs, { x: 0.5, y: Y0 }));
  sim.pose('PINCH');
  a.feed(sim.frame({ x: 0.5, y: Y0 }));
}

/** Move the hand vertically by `dPalms` palm widths over `frames` frames (positive = up). */
function moveBy(sim, a, dPalms, frames = 15) {
  const y0 = sim.y;
  const out = [];
  for (let i = 1; i <= frames; i++) {
    a.feed(sim.frame({ y: y0 - (palms(dPalms) * i) / frames }));
    out.push(a.slope());
  }
  return out;
}

const distinct = (arr) => new Set(arr).size;
const nonDecreasing = (arr) => arr.every((v, i) => i === 0 || v >= arr[i - 1]);
const nonIncreasing = (arr) => arr.every((v, i) => i === 0 || v <= arr[i - 1]);

describe('GB4-C live: slope follows the hand while the pinch is held', () => {
  it('moving up increases the slope continuously, before any release', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    expect(a.ui.phase).toBe(SLOPE_CONTROL_PHASES.GRABBED);
    const during = moveBy(sim, a, 2, 20);
    expect(sim.active).toBe('PINCH'); // still pinching: no release happened
    expect(nonDecreasing(during)).toBe(true);
    expect(distinct(during)).toBeGreaterThanOrEqual(8);
    expect(during[during.length - 1]).toBeGreaterThan(2);
  });

  it('moving down decreases the slope continuously', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    const during = moveBy(sim, a, -2, 20);
    expect(nonIncreasing(during)).toBe(true);
    expect(distinct(during)).toBeGreaterThanOrEqual(8);
    expect(during[during.length - 1]).toBeLessThan(2);
  });

  it('every accepted tracking frame updates the working state immediately (many updates per pinch)', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    const before = a.count(SLOPE_ACTIONS.SET_SLOPE);
    moveBy(sim, a, 3, 30);
    expect(a.count(SLOPE_ACTIONS.SET_SLOPE) - before).toBeGreaterThanOrEqual(20);
    const sets = a.actions.filter((x) => x.type === SLOPE_ACTIONS.SET_SLOPE).map((x) => x.slope);
    expect(sets[sets.length - 1]).toBe(a.slope());
  });

  it('holding still after moving converges to the target without overshoot, then stops updating', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 2, 5);
    const settle = [];
    for (let i = 0; i < 40; i++) {
      a.feed(sim.frame());
      settle.push(a.slope());
    }
    const expected = 2 + (2 - CFG.deadZone) * CFG.sensitivity;
    expect(nonDecreasing(settle)).toBe(true);
    expect(settle[settle.length - 1]).toBeCloseTo(expected, 1);
    expect(settle[settle.length - 1]).toBeLessThanOrEqual(Number(expected.toFixed(2)) + 0.01);
    expect(settle[settle.length - 1]).toBe(settle[settle.length - 10]);
  });

  it('nothing changes without a pinch (open hand, two fingers, fist moving)', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    for (const pose of ['OPEN_PALM', 'TWO_FINGERS', 'FIST']) {
      sim.pose(pose);
      a.feed(sim.hold(100, { y: Y0 }));
      moveBy(sim, a, 3, 10);
      moveBy(sim, a, -3, 10);
    }
    expect(a.count(SLOPE_ACTIONS.SET_SLOPE)).toBe(0);
    expect(a.slope()).toBe(2);
  });
});

describe('GB4-C live: release, re-grab, hand loss', () => {
  it('opening the hand stops changes on that very frame and keeps the slope', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1.5, 10);
    const kept = a.slope();
    expect(kept).toBeGreaterThan(2);
    sim.classifyAs('OPEN_PALM'); // fingers apart, before the state machine ENDs the pinch
    a.feed(sim.frame({ y: sim.y - palms(1) }));
    expect(a.ui.phase).toBe(SLOPE_CONTROL_PHASES.RELEASED);
    expect(a.slope()).toBe(kept);
    sim.pose('OPEN_PALM');
    moveBy(sim, a, 2, 10);
    expect(a.slope()).toBe(kept);
    expect(a.texts().some((t) => t.startsWith('Released'))).toBe(true);
  });

  it('pinching again continues from the current slope without a jump', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1.5, 10);
    sim.pose('OPEN_PALM');
    a.feed(sim.hold(300));
    const kept = a.slope();
    sim.pose('PINCH');
    a.feed(sim.frame({ y: Y0 + palms(1) })); // grabbed at a different hand height
    a.feed(sim.hold(200));
    expect(a.slope()).toBe(kept);
    const down = moveBy(sim, a, -1.5, 15);
    expect(nonIncreasing(down)).toBe(true);
    expect(a.slope()).toBeLessThan(kept);
  });

  it('a new grab needs the open-hand re-arm', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    sim.pose('PINCH'); // pinching from the start: never armed
    a.feed(sim.hold(100, { y: Y0 }));
    moveBy(sim, a, 2, 10);
    expect(a.slope()).toBe(2);
    expect(a.texts()[0]).toMatch(/Open your hand/);
  });

  it('hand loss freezes the slope; reacquiring already pinched does not grab; re-arm then pinch works', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 10);
    const frozen = a.slope();
    sim.lose();
    a.feed(sim.hold(300, { present: false }));
    expect(a.ui.phase).toBe(SLOPE_CONTROL_PHASES.LOST);
    expect(a.slope()).toBe(frozen);
    expect(a.texts().some((t) => t.startsWith('Tracking lost'))).toBe(true);
    sim.pose('PINCH');
    a.feed(sim.frame({ y: Y0 }));
    moveBy(sim, a, 2, 10);
    expect(a.slope()).toBe(frozen);
    sim.pose('OPEN_PALM');
    a.feed(sim.hold(300));
    sim.pose('PINCH');
    a.feed(sim.frame());
    moveBy(sim, a, 1, 10);
    expect(a.slope()).toBeGreaterThan(frozen);
  });

  it('stale (bridged) frames freeze the slope and keep the grab', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 8);
    const s = a.slope();
    for (let i = 1; i <= 4; i++) a.feed(sim.frame({ fresh: false, y: sim.y - palms(0.1) }));
    expect(a.slope()).toBe(s);
    expect(a.ui.grabbed).toBe(true);
    expect(a.ui.phase).toBe(SLOPE_CONTROL_PHASES.HOLDING);
  });

  it('root cause: a brief pinch dropout mid-move keeps the grab (no "Open your hand first")', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 10);
    const beforeGap = a.slope();
    // the classifier loses the pinch label for ~100 ms: the state machine ENDs, then re-STARTs PINCH
    sim.pending.push({ type: 'GESTURE_END', gesture: 'PINCH', reason: 'POSE_CHANGED', timestampMs: sim.ts });
    sim.active = null;
    sim.classifyAs('UNKNOWN');
    a.feed(sim.hold(100, { quality: 0.4, y: sim.y - palms(0.2) }));
    expect(a.slope()).toBe(beforeGap); // frozen during the gap
    sim.pose('PINCH');
    a.feed(sim.frame());
    expect(a.slope()).toBe(beforeGap); // re-anchored: no jump
    moveBy(sim, a, 1, 10);
    expect(a.slope()).toBeGreaterThan(beforeGap);
    expect(a.texts().some((t) => /Open your hand/.test(t))).toBe(false);
  });

  it('a pinch gap longer than the re-grab window releases', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 10);
    sim.pending.push({ type: 'GESTURE_END', gesture: 'PINCH', reason: 'POSE_CHANGED', timestampMs: sim.ts });
    sim.active = null;
    sim.classifyAs('UNKNOWN');
    a.feed(sim.hold(CFG.regrabWindowMs + 100, { quality: 0.4 }));
    expect(a.ui.phase).toBe(SLOPE_CONTROL_PHASES.RELEASED);
    const kept = a.slope();
    sim.pose('PINCH');
    a.feed(sim.frame());
    moveBy(sim, a, 1, 10);
    expect(a.slope()).toBe(kept); // needs re-arm now
  });
});

describe('GB4-C live: smoothing, dead zone, sensitivity, limits', () => {
  it('jitter around the grab point inside the dead zone does nothing', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    for (let i = 0; i < 60; i++) a.feed(sim.frame({ y: Y0 + palms(i % 2 ? 0.09 : -0.09) }));
    expect(a.count(SLOPE_ACTIONS.SET_SLOPE)).toBe(0);
  });

  it('jitter during movement is smoothed (the slope does not oscillate)', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    const seen = [];
    for (let i = 1; i <= 40; i++) {
      a.feed(sim.frame({ y: Y0 - palms(0.06 * i) + palms(i % 2 ? 0.08 : -0.08) }));
      seen.push(a.slope());
    }
    const reversals = seen.filter(
      (v, i) => i > 1 && Math.sign(v - seen[i - 1]) * Math.sign(seen[i - 1] - seen[i - 2]) < 0
    ).length;
    expect(seen[seen.length - 1]).toBeGreaterThan(4);
    expect(reversals).toBeLessThanOrEqual(4);
  });

  it('a sudden step of the hand is followed gradually, not as one jump', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    a.feed(sim.frame({ y: Y0 - palms(0.5) }));
    a.feed(sim.frame({ y: Y0 - palms(1) }));
    const first = a.slope();
    for (let i = 0; i < 30; i++) a.feed(sim.frame());
    expect(first).toBeLessThan(a.slope());
    expect(a.slope() - 2).toBeCloseTo((1 - CFG.deadZone) * CFG.sensitivity, 1);
  });

  it('a single-frame tracking glitch (palm teleport) is ignored', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 0.5, 5);
    const s = a.slope();
    a.feed(sim.frame({ y: sim.y - palms(3) }));
    expect(a.slope()).toBe(s);
  });

  it('dead zone and sensitivity mapping', () => {
    expect(displacementToSlopeDelta(0.1)).toBe(0);
    expect(displacementToSlopeDelta(-CFG.deadZone)).toBe(0);
    expect(displacementToSlopeDelta(1)).toBeCloseTo((1 - CFG.deadZone) * CFG.sensitivity, 10);
    expect(displacementToSlopeDelta(-1)).toBeCloseTo(-(1 - CFG.deadZone) * CFG.sensitivity, 10);
    expect(displacementToSlopeDelta(1, { deadZone: 0, sensitivity: 4 })).toBe(4);
    expect(displacementToSlopeDelta(NaN)).toBe(0);
  });

  it('higher sensitivity changes the slope proportionally more for the same movement', () => {
    const run = (sensitivity) => {
      const sim = createGestureScript();
      const a = createAnimator({ options: { sensitivity } });
      grab(sim, a);
      moveBy(sim, a, 1.5, 10);
      for (let i = 0; i < 40; i++) a.feed(sim.frame());
      return a.slope() - 2;
    };
    const low = run(1);
    const high = run(3);
    expect(high / low).toBeCloseTo(3, 1);
  });

  it('the slope is clamped to the safe range and the limit is reported', () => {
    const sim = createGestureScript();
    const a = createAnimator({ options: { sensitivity: 20, maxJumpPalms: 5 } });
    grab(sim, a);
    moveBy(sim, a, 3, 30);
    for (let i = 0; i < 30; i++) a.feed(sim.frame());
    expect(a.slope()).toBe(20);
    expect(a.ui.atLimit).toBe(true);
    expect(describeHandControl(a.ui, ANIMATION_STATUS.RUNNING).text).toMatch(/limit/);
  });
});

describe('GB4-C live: intercept, original line, live equation and graph', () => {
  it('keeps the intercept fixed and never touches the original record', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    const intercepts = new Set();
    grab(sim, a);
    for (const d of [2, -4, 1]) {
      moveBy(sim, a, d, 15);
      intercepts.add(a.anim.interceptExact);
    }
    expect([...intercepts]).toEqual(['1/1']);
    expect(a.anim.baseSlopeExact).toBe('2/1');
    expect(JSON.stringify(a.record)).toBe(a.recordSnapshot);
    expect(a.construction.constructions[0].equation).toBe('y = 2x + 1');
  });

  it('the working equation and the drawn working line change frame by frame while pinching', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    const equations = [];
    const drawn = [];
    for (let i = 1; i <= 12; i++) {
      a.feed(sim.frame({ y: Y0 - palms(0.2 * i) }));
      const line = getAnimatedLine(a.anim);
      equations.push(line.equation);
      const overlay = buildConstructionOverlay(a.construction, null, { sourceId: a.record.id, line, live: a.ui.grabbed });
      const animated = overlay.lines.find((l) => l.id === 'animated');
      expect(animated.style).toBe('animated-live');
      drawn.push(JSON.stringify(animated));
      expect(overlay.lines.find((l) => l.id === `c${a.record.id}`).style).toBe('original');
    }
    expect(sim.active).toBe('PINCH');
    expect(distinct(equations)).toBeGreaterThanOrEqual(6);
    expect(distinct(drawn)).toBeGreaterThanOrEqual(6);
    expect(equations[equations.length - 1]).toMatch(/^y = [\d.]+x \+ 1$/);
  });

  it('when not grabbed the working line uses the normal animated style', () => {
    const state = confirmedState();
    const line = getAnimatedLine(toggleAnimation(createSlopeAnimation(state.constructions[0]).state));
    const overlay = buildConstructionOverlay(state, null, { sourceId: state.constructions[0].id, line, live: false });
    expect(overlay.lines.find((l) => l.id === 'animated').style).toBe('animated');
  });
});

describe('GB4-C live: start / pause, fist toggle, buttons', () => {
  it('no hand control until the animation is started', () => {
    const sim = createGestureScript();
    const a = createAnimator({ start: false });
    grab(sim, a);
    moveBy(sim, a, 2, 10);
    expect(a.slope()).toBe(2);
    expect(a.texts().some((t) => /Start the animation first/.test(t))).toBe(true);
    expect(describeHandControl(a.ui, a.anim.status).key).toBe('off');
  });

  it('pausing (button) while grabbed releases and freezes the slope', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 10);
    a.anim = pauseAnimation(a.anim);
    const s = a.slope();
    moveBy(sim, a, 2, 10);
    expect(a.slope()).toBe(s);
    expect(a.ui.grabbed).toBe(false);
  });

  it('a 600 ms fist toggles once per hold', () => {
    const sim = createGestureScript();
    const a = createAnimator({ start: false });
    sim.pose('FIST');
    a.feed(sim.hold(2000));
    expect(a.count(SLOPE_ACTIONS.TOGGLE)).toBe(1);
    expect(a.anim.status).toBe(ANIMATION_STATUS.RUNNING);
    sim.pose('OPEN_PALM');
    a.feed(sim.hold(300));
    sim.pose('FIST');
    a.feed(sim.hold(800));
    expect(a.anim.status).toBe(ANIMATION_STATUS.PAUSED);
    sim.pose('OPEN_PALM');
    a.feed(sim.hold(300));
    sim.pose('FIST');
    a.feed(sim.hold(800));
    expect(a.anim.status).toBe(ANIMATION_STATUS.RUNNING);
  });

  it('a short fist does not toggle; thumbs-up does nothing', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    sim.pose('FIST');
    a.feed(sim.hold(400));
    sim.pose('THUMBS_UP');
    a.feed(sim.hold(2000));
    expect(a.actions.filter((x) => x.type !== SLOPE_ACTIONS.FEEDBACK)).toEqual([]);
    expect(a.slope()).toBe(2);
  });

  it('buttons/keys still step discretely after live control', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 10);
    const live = a.slope();
    a.anim = increaseSlope(a.anim);
    expect(a.slope()).toBeCloseTo(live + 0.25, 10);
  });
});

describe('GB4-A setLiveSlope', () => {
  const running = () => toggleAnimation(createSlopeAnimation(confirmedState().constructions[0]).state);

  it('sets an absolute slope on the 0.01 grid with the intercept fixed', () => {
    const s = setLiveSlope(running(), 2.3456);
    expect(getAnimatedLine(s).slopeText).toBe('2.35');
    expect(getAnimatedLine(s).equation).toBe('y = 2.35x + 1');
    expect(s.interceptExact).toBe('1/1');
  });

  it('returns the same object when nothing changes, and ignores non-running / invalid input', () => {
    const s = running();
    expect(setLiveSlope(s, 2.001)).toBe(s);
    expect(setLiveSlope(s, NaN)).toBe(s);
    const ready = createSlopeAnimation(confirmedState().constructions[0]).state;
    expect(setLiveSlope(ready, 5)).toBe(ready);
  });

  it('clamps to ±maxAbsSlope and supports negative and zero slopes', () => {
    expect(getAnimatedLine(setLiveSlope(running(), 99)).slopeValue).toBe(20);
    expect(getAnimatedLine(setLiveSlope(running(), -99)).slopeValue).toBe(-20);
    expect(getAnimatedLine(setLiveSlope(running(), -0.004)).equation).toBe('y = 1');
  });
});

describe('GB4-C live: routing and regressions', () => {
  it('animation gestures never reach G3 (no trace dragging, no reset)', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 2, 20);
    sim.pose('FIST');
    a.feed(sim.hold(1000));
    sim.pose('THUMBS_UP');
    a.feed(sim.hold(1000));
    expect(a.g3Actions.filter((x) => x.type === 'TRACE' || x.type === 'RESET')).toEqual([]);
    expect(a.g3Modes.has(CONTROL_MODES.DRAGGING)).toBe(false);
    expect(a.g3Modes.has(CONTROL_MODES.RESET_PENDING)).toBe(false);
  });

  it('two-finger panning still reaches G3 in animation mode and changes no slope', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    sim.pose('TWO_FINGERS');
    a.feed(sim.hold(200));
    for (let i = 0; i < 25; i++) a.feed(sim.frame({ x: 0.5 + i * 0.01 }));
    expect(a.g3Actions.some((x) => x.type === 'PAN')).toBe(true);
    expect(a.count(SLOPE_ACTIONS.SET_SLOPE)).toBe(0);
  });

  it('in Builder mode the same pinch-and-move changes no slope (GB3-B owns the pinch)', () => {
    const sim = createGestureScript();
    const a = createAnimator({ mode: STUDIO_MODES.BUILDER });
    grab(sim, a);
    moveBy(sim, a, 2, 10);
    expect(a.actions).toEqual([]);
    expect(a.slope()).toBe(2);
  });

  it('in Explore mode the pinch drives G3 tracing as before', () => {
    const sim = createGestureScript();
    const a = createAnimator({ mode: STUDIO_MODES.EXPLORE });
    sim.pose('OPEN_PALM');
    a.feed(sim.hold(300));
    sim.pose('PINCH');
    for (let i = 0; i < 30; i++) a.feed(sim.frame({ x: 0.5 + i * 0.008 }));
    expect(a.actions).toEqual([]);
    expect(a.g3Actions.some((x) => x.type === 'TRACE')).toBe(true);
  });

  it('a mode switch mid-grab (controller reset) cannot keep changing the slope', () => {
    const sim = createGestureScript();
    const a = createAnimator();
    grab(sim, a);
    moveBy(sim, a, 1, 10);
    const s = a.slope();
    a.ctrl = resetSlopeGestureController(a.ctrl); // what CameraPreview does on mode switch / calibration
    moveBy(sim, a, 2, 10);
    expect(a.slope()).toBe(s);
  });

  it('reset keeps configuration; ui key and status text', () => {
    let s = createSlopeGestureController({ sensitivity: 3 });
    s = { ...s, grab: { anchor: { x: 0, y: 0 }, palmScale: 1, baseSlope: 0, lastDy: 0, smoothedDy: 0, slope: 0, suspendedSinceMs: null } };
    const r = resetSlopeGestureController(s);
    expect(r.grab).toBeNull();
    expect(r.config.sensitivity).toBe(3);
    const ui = { armed: true, phase: SLOPE_CONTROL_PHASES.GRABBED, displacement: 0.41, atLimit: false, toggleProgress: 0 };
    expect(slopeGestureUiKey(ui)).toBe(slopeGestureUiKey({ ...ui, displacement: 0.43, toggleProgress: 0.01 }));
    expect(slopeGestureUiKey(ui)).not.toBe(slopeGestureUiKey({ ...ui, phase: SLOPE_CONTROL_PHASES.RELEASED }));
    expect(describeHandControl(ui, ANIMATION_STATUS.RUNNING).key).toBe('grabbed');
    expect(describeHandControl({ ...ui, phase: SLOPE_CONTROL_PHASES.LOST }, ANIMATION_STATUS.RUNNING).key).toBe('lost');
    expect(describeHandControl({ ...ui, phase: SLOPE_CONTROL_PHASES.IDLE }, ANIMATION_STATUS.RUNNING).key).toBe('ready');
    expect(describeHandControl(null, ANIMATION_STATUS.RUNNING).key).toBe('arming');
  });
});

describe('GB4-C live: end-to-end through the real classifier and state machine', () => {
  /** A real pinch with the other fingers relaxed, at webcam distance (scores ~0.38). */
  function relaxedPinch(o) {
    const p = buildSyntheticHand({ ...o, pose: 'PINCH' });
    const c = buildSyntheticHand({ ...o, pose: 'PARTIAL_CURL' });
    return p.map((pt, i) => (i >= 10 ? c[i] : pt));
  }

  function createRealPipeline() {
    const observer = createGestureObserver({ enabled: true });
    const p = {
      ctrl: createSlopeGestureController(),
      anim: toggleAnimation(createSlopeAnimation(confirmedState().constructions[0]).state),
      ts: 1000,
      log: [],
      texts: [],
    };
    p.step = (kind, y) => {
      const o = { originX: 0.5, originY: y, scale: 0.3 };
      const landmarks = kind === 'RELAXED_PINCH' ? relaxedPinch(o) : buildSyntheticHand({ ...o, pose: kind });
      const snap = observer.processFrame({ landmarks, isConfirmed: true, timestampMs: p.ts });
      const raw = {
        timestampMs: p.ts,
        activeGesture: snap.activeGesture,
        classification: snap.classification,
        landmarks,
        isConfirmed: true,
        isFresh: true,
        events: snap.events,
      };
      const { builderFrame } = routeGestureFrame(raw, STUDIO_MODES.ANIMATE);
      const r = stepSlopeGestureController(p.ctrl, builderFrame, {
        running: p.anim.status === ANIMATION_STATUS.RUNNING,
        slope: getAnimatedLine(p.anim).slopeValue,
        maxAbsSlope: p.anim.maxAbsSlope,
      });
      p.ctrl = r.state;
      for (const action of r.actions) {
        if (action.type === SLOPE_ACTIONS.SET_SLOPE) p.anim = setLiveSlope(p.anim, action.slope);
        if (action.type === SLOPE_ACTIONS.FEEDBACK) p.texts.push(action.text);
      }
      const line = getAnimatedLine(p.anim);
      p.log.push({ kind, pinchActive: snap.activeGesture === 'PINCH', slope: line.slopeValue, equation: line.equation });
      p.ts += 33;
    };
    return p;
  }

  it('the slope changes across many frames while the pinch is still held, then stops on release', () => {
    const p = createRealPipeline();
    let y = 0.75;
    for (let i = 0; i < 20; i++) p.step('OPEN_PALM', y);
    for (let i = 0; i < 6; i++) p.step('RELAXED_PINCH', y);
    for (let i = 0; i < 30; i++) p.step('RELAXED_PINCH', (y -= 0.004));
    const whilePinched = p.log.filter((e) => e.kind === 'RELAXED_PINCH' && e.pinchActive);
    expect(distinct(whilePinched.map((e) => e.slope))).toBeGreaterThanOrEqual(10);
    expect(distinct(whilePinched.map((e) => e.equation))).toBeGreaterThanOrEqual(10);
    expect(nonDecreasing(whilePinched.map((e) => e.slope))).toBe(true);
    const atRelease = p.log[p.log.length - 1].slope;
    expect(atRelease).toBeGreaterThan(2);
    for (let i = 0; i < 20; i++) p.step('OPEN_PALM', (y -= 0.004));
    expect(p.log[p.log.length - 1].slope).toBe(atRelease);
    expect(p.texts.some((t) => t.startsWith('Released'))).toBe(true);
  });

  it('a pinch-label dropout mid-move (the field failure) no longer interrupts control', () => {
    const p = createRealPipeline();
    let y = 0.75;
    for (let i = 0; i < 20; i++) p.step('OPEN_PALM', y);
    for (let i = 0; i < 16; i++) p.step('RELAXED_PINCH', (y -= 0.003));
    const beforeGap = p.log[p.log.length - 1].slope;
    for (let i = 0; i < 3; i++) p.step('PARTIAL_CURL', (y -= 0.003)); // classifier: UNKNOWN -> pinch END
    for (let i = 0; i < 25; i++) p.step('RELAXED_PINCH', (y -= 0.003));
    expect(p.texts.some((t) => /Open your hand/.test(t))).toBe(false);
    expect(p.log[p.log.length - 1].slope).toBeGreaterThan(beforeGap);
  });
});
