/**
 * AeroSolve — Gesture Math Studio (G3-B / G3-C)
 * Gesture-to-graph interaction controller driven by simulated frame sequences.
 */
import { describe, it, expect } from 'vitest';
import {
  createGraphGestureController,
  stepGraphGestureController,
  CONTROL_MODES,
} from '../services/graphGestureController.js';
import { makeHand, makeNoise } from './helpers/handFixtures.js';

const DT = 33;
const S = 0.1; // raw palm size used by makeHand
const START = 'GESTURE_START';
const END = 'GESTURE_END';

/**
 * Minimal simulator: tracks time, the active gesture and the hand position and
 * feeds frames to the controller, accumulating emitted actions.
 */
function createSim(options) {
  const sim = {
    state: createGraphGestureController(options),
    ts: 1000,
    active: null,
    hand: { cx: 0.5, cy: 0.5 },
    pan: { dx: 0, dy: 0 },
    trace: 0,
    resets: 0,
    ui: null,
    actions: [],
  };
  sim.frame = (overrides = {}) => {
    const {
      events = [],
      present = true,
      fresh = true,
      quality = 0.9,
      gesture = sim.active,
      landmarks,
    } = overrides;
    const lm = landmarks !== undefined ? landmarks : present ? makeHand(sim.hand.cx, sim.hand.cy, S) : null;
    const res = stepGraphGestureController(sim.state, {
      timestampMs: sim.ts,
      activeGesture: sim.active,
      classification: present ? { gesture: gesture || 'UNKNOWN', quality, confidence: 0.9 } : null,
      landmarks: lm,
      isConfirmed: Boolean(lm),
      isFresh: Boolean(lm) && fresh,
      events,
      frameAspect: 1,
    });
    sim.state = res.state;
    sim.ui = res.ui;
    for (const a of res.actions) {
      sim.actions.push(a);
      if (a.type === 'PAN') {
        sim.pan.dx += a.dxPx;
        sim.pan.dy += a.dyPx;
      } else if (a.type === 'TRACE') sim.trace += a.dxPx;
      else if (a.type === 'RESET') sim.resets += 1;
    }
    sim.ts += DT;
    return res;
  };
  sim.start = (g, extraEvents = []) => {
    const prevActive = sim.active;
    sim.active = g;
    const events = [...extraEvents];
    if (prevActive && prevActive !== g) events.unshift({ type: END, gesture: prevActive, reason: 'POSE_CHANGED' });
    events.push({ type: START, gesture: g });
    return sim.frame({ events });
  };
  sim.end = (reason = 'POSE_CHANGED', frameOverrides = {}) => {
    const g = sim.active;
    sim.active = null;
    return sim.frame({ events: [{ type: END, gesture: g, reason }], gesture: 'UNKNOWN', ...frameOverrides });
  };
  sim.hold = (frames, overrides = {}) => {
    for (let i = 0; i < frames; i++) sim.frame(overrides);
  };
  /** Move the palm by (dxPalms, dyPalms) on screen over n frames, then settle. */
  sim.move = (dxPalms, dyPalms, n = 30, overrides = {}) => {
    const x0 = sim.hand.cx;
    const y0 = sim.hand.cy;
    for (let i = 1; i <= n; i++) {
      // Screen-right = raw x decreasing (video is mirrored)
      sim.hand = { cx: x0 - (dxPalms * S * i) / n, cy: y0 + (dyPalms * S * i) / n };
      sim.frame(overrides);
    }
  };
  sim.settle = (frames = 25) => sim.hold(frames);
  return sim;
}

/** With aspect 1, display travel equals raw travel; makeHand's palm scale is wrist→index MCP = hypot(0.4, 1)·S. */
const PALM_SCALE = Math.hypot(0.4, 1) * S;
const PX_PER_RAW_PALM = (S / PALM_SCALE) * 240; // pixels per "S" of raw travel at sensitivity 1

describe('G3-B: controller core', () => {
  it('starts IDLE and ignores movement without a gesture START', () => {
    const sim = createSim();
    sim.active = 'TWO_FINGERS'; // e.g. controller created mid-gesture
    sim.move(2, 0);
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.actions).toHaveLength(0);
  });

  it('two-finger movement pans the graph with the hand (right and down)', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    expect(sim.ui.mode).toBe(CONTROL_MODES.PANNING);
    expect(sim.ui.controlling).toBe(true);
    sim.move(2, 1);
    sim.settle();
    expect(sim.pan.dx).toBeGreaterThan(2 * PX_PER_RAW_PALM * 0.98);
    expect(sim.pan.dx).toBeLessThan(2 * PX_PER_RAW_PALM * 1.02);
    expect(sim.pan.dy).toBeGreaterThan(1 * PX_PER_RAW_PALM * 0.98);
    expect(sim.pan.dy).toBeLessThan(1 * PX_PER_RAW_PALM * 1.02);
    expect(sim.trace).toBe(0);
  });

  it('pinch movement drags the trace point horizontally only', () => {
    const sim = createSim();
    sim.start('PINCH');
    expect(sim.ui.mode).toBe(CONTROL_MODES.DRAGGING);
    sim.move(-1.5, 2);
    sim.settle();
    expect(sim.trace).toBeLessThan(-1.5 * PX_PER_RAW_PALM * 0.98);
    expect(sim.trace).toBeGreaterThan(-1.5 * PX_PER_RAW_PALM * 1.02);
    expect(sim.pan).toEqual({ dx: 0, dy: 0 });
  });

  it('open palm releases immediately and stops all movement', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(1, 0);
    const before = sim.pan.dx;
    sim.start('OPEN_PALM');
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    sim.move(3, 3);
    expect(sim.pan.dx).toBe(before);
    expect(sim.ui.controlling).toBe(false);
  });

  it('switching from pan to pinch hands control to the trace point without a jump', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(1, 0);
    sim.settle();
    const panned = sim.pan.dx;
    sim.start('PINCH');
    expect(sim.state.mode).toBe(CONTROL_MODES.DRAGGING);
    expect(sim.trace).toBe(0); // first pinch frame only anchors
    sim.move(1, 0);
    sim.settle();
    expect(sim.pan.dx).toBe(panned);
    expect(sim.trace).toBeGreaterThan(0.98 * PX_PER_RAW_PALM);
  });

  it('sensitivity scales output linearly', () => {
    const a = createSim({ sensitivity: 1 });
    const b = createSim({ sensitivity: 2 });
    for (const sim of [a, b]) {
      sim.start('TWO_FINGERS');
      sim.move(1, 0);
      sim.settle();
    }
    expect(b.pan.dx / a.pan.dx).toBeCloseTo(2, 5);
  });

  it('reports a mirrored hand cursor and hides it without landmarks', () => {
    const sim = createSim();
    sim.hand = { cx: 0.3, cy: 0.4 };
    sim.frame();
    expect(sim.ui.cursor.x).toBeCloseTo(0.7);
    expect(sim.ui.cursor.y).toBeCloseTo(0.4, 5);
    sim.frame({ present: false });
    expect(sim.ui.cursor).toBeNull();
  });

  it('a still hand while panning (with sensor noise) produces no movement', () => {
    const sim = createSim();
    const noise = makeNoise(3);
    sim.start('TWO_FINGERS');
    for (let i = 0; i < 150; i++) {
      sim.hand = { cx: 0.5 + noise() * 0.02 * PALM_SCALE, cy: 0.5 + noise() * 0.02 * PALM_SCALE };
      sim.frame();
    }
    expect(sim.pan).toEqual({ dx: 0, dy: 0 });
  });

  it('tolerates malformed frames and state', () => {
    expect(() => stepGraphGestureController(null, null)).not.toThrow();
    const res = stepGraphGestureController(createGraphGestureController(), {
      events: [null, 5, { type: START, gesture: 'TWO_FINGERS' }],
      activeGesture: 'TWO_FINGERS',
      landmarks: [1, 2, 3],
      timestampMs: NaN,
    });
    expect(res.actions).toEqual([]);
    expect(res.state.mode).toBe(CONTROL_MODES.PANNING);
  });
});


describe('G3-C: freeze rules and jump safety', () => {
  it('freezes on frames whose own pose does not match, then resumes without a jump', () => {
    const sim = createSim();
    sim.start('PINCH');
    sim.move(1, 0);
    sim.settle();
    const before = sim.trace;
    // Hand morphs (classifier says UNKNOWN) while the machine is still ACTIVE: no movement
    sim.move(2, 0, 3, { gesture: 'UNKNOWN' });
    expect(sim.trace).toBe(before);
    expect(sim.ui.frozen).toBe(true);
    expect(sim.ui.cursorVariant).toBe('frozen');
    // Pose recognised again at a far-away spot: re-anchors, no jump
    sim.hold(1);
    expect(sim.trace).toBe(before);
    sim.move(1, 0);
    sim.settle();
    expect(sim.trace - before).toBeGreaterThan(0.98 * PX_PER_RAW_PALM);
    expect(sim.trace - before).toBeLessThan(1.02 * PX_PER_RAW_PALM);
  });

  it('low-quality frames do not move the graph', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(2, 0, 30, { quality: 0.5 });
    expect(sim.pan).toEqual({ dx: 0, dy: 0 });
    expect(sim.ui.frozen).toBe(true);
  });

  it('stale (grace-bridged) frames do not move the graph', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(2, 0, 30, { fresh: false });
    expect(sim.pan).toEqual({ dx: 0, dy: 0 });
  });

  it('a tracking glitch (huge one-frame jump) is rejected', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.hold(3);
    sim.hand = { cx: 0.1, cy: 0.5 }; // 4 palm widths in one frame
    sim.hold(10);
    expect(sim.pan).toEqual({ dx: 0, dy: 0 });
  });
});

describe('G3-C: hand loss and resume', () => {
  it('brief loss suspends and the same gesture resumes control without a jump', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(1, 0);
    sim.settle();
    const before = sim.pan.dx;
    sim.end('HAND_LOST', { present: false });
    expect(sim.state.mode).toBe(CONTROL_MODES.SUSPENDED);
    expect(sim.ui.suspendedMode).toBe(CONTROL_MODES.PANNING);
    expect(sim.ui.hint).toMatch(/Hand lost/);
    sim.hold(4, { present: false }); // ~130 ms more
    sim.hand = { cx: 0.2, cy: 0.6 }; // hand returns elsewhere
    sim.start('TWO_FINGERS');
    expect(sim.state.mode).toBe(CONTROL_MODES.PANNING);
    sim.hold(5);
    expect(sim.pan.dx).toBe(before); // no jump on resume
    sim.move(1, 0);
    sim.settle();
    expect(sim.pan.dx - before).toBeGreaterThan(0.98 * PX_PER_RAW_PALM);
  });

  it('a brief unknown pose (END without a new START) is also resumable', () => {
    const sim = createSim();
    sim.start('PINCH');
    sim.end('POSE_CHANGED');
    expect(sim.state.mode).toBe(CONTROL_MODES.SUSPENDED);
    sim.start('PINCH');
    expect(sim.state.mode).toBe(CONTROL_MODES.DRAGGING);
  });

  it('long loss releases control cleanly with no movement', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(1, 0);
    sim.settle();
    const before = sim.pan.dx;
    sim.end('HAND_LOST', { present: false });
    sim.hold(Math.ceil(2000 / DT), { present: false });
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.pan.dx).toBe(before);
    expect(sim.ui.notice).toBe('Control released (hand lost)');
  });

  it('a different gesture during suspension starts that interaction instead', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.end('HAND_LOST', { present: false });
    sim.start('PINCH');
    expect(sim.state.mode).toBe(CONTROL_MODES.DRAGGING);
  });

  it('open palm during suspension releases immediately', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.end('HAND_LOST', { present: false });
    sim.start('OPEN_PALM');
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.ui.notice).toBe('Released');
  });

  it('DISABLED end and resetGraphGestureController return to idle', async () => {
    const { resetGraphGestureController } = await import('../services/graphGestureController.js');
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.end('DISABLED');
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    sim.start('PINCH');
    const reset = resetGraphGestureController(sim.state);
    expect(reset.mode).toBe(CONTROL_MODES.IDLE);
    expect(reset.config).toBe(sim.state.config);
  });
});

describe('G3-C: reset request, confirmation and cancellation', () => {
  /** Hold the current gesture for ms milliseconds. */
  const holdMs = (sim, ms, overrides) => sim.hold(Math.ceil(ms / DT), overrides);

  it('a fist held shorter than 600 ms never arms a reset', () => {
    const sim = createSim();
    for (let i = 0; i < 10; i++) {
      sim.start('FIST');
      holdMs(sim, 450);
      sim.start('OPEN_PALM');
      holdMs(sim, 200);
    }
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.resets).toBe(0);
  });

  it('fist ≥ 600 ms arms, thumbs-up ≥ 400 ms confirms exactly one reset', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 300);
    expect(sim.ui.armProgress).toBeGreaterThan(0.4);
    holdMs(sim, 350);
    expect(sim.state.mode).toBe(CONTROL_MODES.RESET_PENDING);
    expect(sim.ui.hint).toMatch(/Hold 👍 to confirm/);
    expect(sim.ui.resetRemainingMs).toBeGreaterThan(4000);
    sim.start('THUMBS_UP');
    holdMs(sim, 200);
    expect(sim.resets).toBe(0);
    expect(sim.ui.confirmProgress).toBeGreaterThan(0.3);
    holdMs(sim, 250);
    expect(sim.resets).toBe(1);
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.ui.notice).toBe('Graph reset');
    holdMs(sim, 3000); // keep holding thumbs-up: no repeat
    expect(sim.resets).toBe(1);
  });

  it('a brief thumbs-up flick does not confirm', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 700);
    sim.start('THUMBS_UP');
    holdMs(sim, 200);
    sim.start('FIST');
    holdMs(sim, 300);
    expect(sim.resets).toBe(0);
    expect(sim.state.mode).toBe(CONTROL_MODES.RESET_PENDING);
  });

  it('thumbs-up without an armed reset does nothing', () => {
    const sim = createSim();
    sim.start('THUMBS_UP');
    holdMs(sim, 2000);
    expect(sim.resets).toBe(0);
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
  });

  it('a thumbs-up already held before arming cannot confirm', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 700); // armed
    // Machine never re-emits START for an ongoing thumbs-up; simulate a stale active gesture
    sim.active = 'THUMBS_UP';
    holdMs(sim, 1000);
    expect(sim.resets).toBe(0);
  });

  it('open palm cancels an armed reset', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 700);
    sim.start('OPEN_PALM');
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.ui.notice).toBe('Reset cancelled');
    sim.start('THUMBS_UP');
    holdMs(sim, 1000);
    expect(sim.resets).toBe(0);
  });

  it('an armed reset times out after 5 s', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 700);
    holdMs(sim, 5200);
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    expect(sim.ui.notice).toBe('Reset cancelled (timed out)');
    expect(sim.resets).toBe(0);
  });

  it('starting to pan cancels an armed reset', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 700);
    sim.start('TWO_FINGERS');
    expect(sim.state.mode).toBe(CONTROL_MODES.PANNING);
    expect(sim.ui.notice).toBe('Reset cancelled');
  });

  it('enforces a cooldown before another reset can be armed', () => {
    const sim = createSim();
    sim.start('FIST');
    holdMs(sim, 700);
    sim.start('THUMBS_UP');
    holdMs(sim, 500);
    expect(sim.resets).toBe(1);
    sim.start('FIST'); // immediately, inside 1.5 s cooldown
    holdMs(sim, 1000);
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    sim.start('OPEN_PALM');
    holdMs(sim, 600);
    sim.start('FIST'); // after cooldown
    holdMs(sim, 700);
    expect(sim.state.mode).toBe(CONTROL_MODES.RESET_PENDING);
  });

  it('a fist during a pan ends the pan and starts arming', () => {
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.move(1, 0);
    sim.start('FIST');
    expect(sim.state.mode).toBe(CONTROL_MODES.IDLE);
    holdMs(sim, 700);
    expect(sim.state.mode).toBe(CONTROL_MODES.RESET_PENDING);
  });

  it('timing is in milliseconds, independent of frame rate', () => {
    const slow = createSim();
    // 15 fps: each frame 66 ms
    const holdSlow = (ms) => {
      for (let t = 0; t < ms; t += 66) {
        slow.frame();
        slow.ts += 33; // frame() already adds 33
      }
    };
    slow.start('FIST');
    holdSlow(500);
    expect(slow.state.mode).toBe(CONTROL_MODES.IDLE);
    holdSlow(200);
    expect(slow.state.mode).toBe(CONTROL_MODES.RESET_PENDING);
  });
});

describe('G3-C: settings and UI key', () => {
  it('updates sensitivity and calibrated dead zone without interrupting control', async () => {
    const { updateGraphGestureSettings } = await import('../services/graphGestureController.js');
    const sim = createSim();
    sim.start('TWO_FINGERS');
    sim.state = updateGraphGestureSettings(sim.state, { sensitivity: 2, motion: { deadZone: 0.08 } });
    expect(sim.state.mode).toBe(CONTROL_MODES.PANNING);
    expect(sim.state.config.sensitivity).toBe(2);
    expect(sim.state.config.motion.deadZone).toBe(0.08);
    sim.state = updateGraphGestureSettings(sim.state, { sensitivity: -1 });
    expect(sim.state.config.sensitivity).toBe(1); // invalid -> default
  });

  it('UI key changes on meaningful updates only', async () => {
    const { graphGestureUiKey } = await import('../services/graphGestureController.js');
    const sim = createSim();
    sim.frame();
    const k1 = graphGestureUiKey(sim.ui);
    sim.hand = { cx: 0.4, cy: 0.4 };
    sim.frame();
    expect(graphGestureUiKey(sim.ui)).toBe(k1); // cursor only
    sim.start('TWO_FINGERS');
    expect(graphGestureUiKey(sim.ui)).not.toBe(k1);
    expect(graphGestureUiKey(null)).toBe('');
  });
});
