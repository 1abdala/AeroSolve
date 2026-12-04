/**
 * AeroSolve — Gesture Math Studio (G3-E)
 * End-to-end: synthetic landmarks -> real G1 observer (classifier + state
 * machine) -> G3 controller -> graph actions. Simulates the per-frame data
 * that useHandTracking passes to onGestureFrame.
 */
import { describe, it, expect } from 'vitest';
import { createGestureObserver } from '../services/gestureObserver.js';
import {
  createGraphGestureController,
  stepGraphGestureController,
  CONTROL_MODES,
} from '../services/graphGestureController.js';
import { buildSyntheticHand } from './helpers/syntheticPoses.js';
import { makeNoise } from './helpers/handFixtures.js';

const DT = 33;

function createPipeline() {
  const p = {
    observer: createGestureObserver({ enabled: true }),
    controller: createGraphGestureController(),
    ts: 1000,
    x: 0.5,
    y: 0.72,
    pan: { dx: 0, dy: 0 },
    trace: 0,
    resets: 0,
    starts: [],
    ui: null,
  };
  p.frame = (pose, { present = true } = {}) => {
    const landmarks = present ? buildSyntheticHand({ pose, originX: p.x, originY: p.y }) : null;
    const snap = p.observer.processFrame({ landmarks, isConfirmed: present, timestampMs: p.ts });
    for (const e of snap.events) if (e.type === 'GESTURE_START') p.starts.push(e.gesture);
    const res = stepGraphGestureController(p.controller, {
      timestampMs: p.ts,
      status: snap.status,
      activeGesture: snap.activeGesture,
      classification: snap.classification,
      landmarks,
      isConfirmed: present,
      isFresh: present,
      events: snap.events,
      frameAspect: 4 / 3,
    });
    p.controller = res.state;
    p.ui = res.ui;
    for (const a of res.actions) {
      if (a.type === 'PAN') {
        p.pan.dx += a.dxPx;
        p.pan.dy += a.dyPx;
      } else if (a.type === 'TRACE') p.trace += a.dxPx;
      else if (a.type === 'RESET') p.resets += 1;
    }
    p.ts += DT;
  };
  p.holdMs = (pose, ms, opts) => {
    for (let t = 0; t < ms; t += DT) p.frame(pose, opts);
  };
  /** Move raw x by dxRaw (negative = right on the mirrored screen) over n frames. */
  p.move = (pose, dxRaw, dyRaw, n = 30) => {
    const x0 = p.x;
    const y0 = p.y;
    for (let i = 1; i <= n; i++) {
      p.x = x0 + (dxRaw * i) / n;
      p.y = y0 + (dyRaw * i) / n;
      p.frame(pose);
    }
  };
  return p;
}

describe('G3-E: end-to-end gesture-to-graph pipeline', () => {
  it('the synthetic poses are recognised by the real classifier', () => {
    const p = createPipeline();
    for (const pose of ['TWO_FINGERS', 'PINCH', 'OPEN_PALM', 'FIST', 'THUMBS_UP']) {
      p.holdMs(pose, 300);
    }
    expect(p.starts).toEqual(['TWO_FINGERS', 'PINCH', 'OPEN_PALM', 'FIST', 'THUMBS_UP']);
  });

  it('two fingers: no movement before confirmation, then pans right with the hand', () => {
    const p = createPipeline();
    p.frame('TWO_FINGERS');
    p.frame('TWO_FINGERS');
    expect(p.controller.mode).toBe(CONTROL_MODES.IDLE);
    p.holdMs('TWO_FINGERS', 200);
    expect(p.controller.mode).toBe(CONTROL_MODES.PANNING);
    p.move('TWO_FINGERS', -0.15, 0); // right on screen
    p.holdMs('TWO_FINGERS', 600);
    expect(p.pan.dx).toBeGreaterThan(50);
    expect(Math.abs(p.pan.dy)).toBeLessThan(1);
  });

  it('pinch drags the trace point; open palm releases it', () => {
    const p = createPipeline();
    p.holdMs('PINCH', 200);
    expect(p.controller.mode).toBe(CONTROL_MODES.DRAGGING);
    p.move('PINCH', 0.1, 0); // left on screen
    p.holdMs('PINCH', 300);
    expect(p.trace).toBeLessThan(-30);
    const after = p.trace;
    p.holdMs('OPEN_PALM', 300);
    expect(p.controller.mode).toBe(CONTROL_MODES.IDLE);
    p.move('OPEN_PALM', 0.1, 0.05);
    expect(p.trace).toBe(after);
    expect(p.pan).toEqual({ dx: 0, dy: 0 });
  });

  it('a steady two-finger hand with sensor noise does not move the graph', () => {
    const p = createPipeline();
    const noise = makeNoise(21);
    p.holdMs('TWO_FINGERS', 200);
    for (let i = 0; i < 150; i++) {
      p.x = 0.5 + noise() * 0.002;
      p.y = 0.72 + noise() * 0.002;
      p.frame('TWO_FINGERS');
    }
    expect(p.controller.mode).toBe(CONTROL_MODES.PANNING);
    expect(p.pan).toEqual({ dx: 0, dy: 0 });
  });

  it('a brief dropout is bridged; a long one releases without moving the graph', () => {
    const p = createPipeline();
    p.holdMs('PINCH', 200);
    p.move('PINCH', -0.05, 0);
    p.holdMs('PINCH', 300);
    const before = p.trace;
    p.holdMs('PINCH', 100, { present: false }); // under the 150 ms machine grace
    expect(p.controller.mode).toBe(CONTROL_MODES.DRAGGING);
    p.x -= 0.2; // hand reappears elsewhere
    p.holdMs('PINCH', 300);
    expect(p.trace).toBe(before); // jump rejected / re-anchored, no leap
    p.holdMs('PINCH', 2500, { present: false });
    expect(p.controller.mode).toBe(CONTROL_MODES.IDLE);
    expect(p.trace).toBe(before);
  });

  it('fist then thumbs-up resets exactly once; holding on does not repeat', () => {
    const p = createPipeline();
    p.holdMs('FIST', 900);
    expect(p.controller.mode).toBe(CONTROL_MODES.RESET_PENDING);
    p.holdMs('THUMBS_UP', 700);
    expect(p.resets).toBe(1);
    p.holdMs('THUMBS_UP', 2000);
    expect(p.resets).toBe(1);
  });

  it('a quick fist-unfist never resets', () => {
    const p = createPipeline();
    for (let i = 0; i < 5; i++) {
      p.holdMs('FIST', 400);
      p.holdMs('THUMBS_UP', 500);
      p.holdMs('OPEN_PALM', 300);
    }
    expect(p.resets).toBe(0);
  });
});
