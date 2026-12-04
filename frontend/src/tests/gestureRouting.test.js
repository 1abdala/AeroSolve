/**
 * AeroSolve — Gesture Graph Builder (GB2)
 * Studio gesture routing: Explore is unchanged, Graph Builder can never start
 * G3 trace dragging or the fist reset.
 */
import { describe, it, expect } from 'vitest';
import { routeGestureFrame, STUDIO_MODES, BUILDER_RESERVED_GESTURES } from '../services/gestureRouting.js';
import {
  createGraphGestureController,
  stepGraphGestureController,
  CONTROL_MODES,
} from '../services/graphGestureController.js';
import { makeHand } from './helpers/handFixtures.js';

const START = 'GESTURE_START';
const END = 'GESTURE_END';
const DT = 33;

/**
 * Scripted session: two-finger pan, pinch drag, fist hold + thumbs-up reset.
 * Returns the raw onGestureFrame payloads.
 */
function buildSession() {
  const frames = [];
  let ts = 1000;
  let active = null;
  const hand = { cx: 0.5, cy: 0.5 };
  const push = (events = []) => {
    frames.push({
      timestampMs: ts,
      status: active ? 'ACTIVE' : 'IDLE',
      activeGesture: active,
      classification: { gesture: active || 'UNKNOWN', quality: 0.9, confidence: 0.9 },
      landmarks: makeHand(hand.cx, hand.cy, 0.1),
      isConfirmed: true,
      isFresh: true,
      events,
      frameAspect: 1,
    });
    ts += DT;
  };
  const switchTo = (gesture) => {
    const events = [];
    if (active) events.push({ type: END, gesture: active, timestampMs: ts });
    active = gesture;
    if (gesture) events.push({ type: START, gesture, timestampMs: ts });
    push(events);
  };
  const hold = (ms, dx = 0, dy = 0) => {
    const n = Math.max(1, Math.round(ms / DT));
    for (let i = 0; i < n; i++) {
      hand.cx += dx / n;
      hand.cy += dy / n;
      push();
    }
  };

  switchTo('TWO_FINGERS');
  hold(300);
  hold(800, 0.2, 0.1);
  switchTo('OPEN_PALM');
  hold(400);
  switchTo('PINCH');
  hold(300);
  hold(800, 0.25, 0);
  switchTo('OPEN_PALM');
  hold(400);
  switchTo('FIST');
  hold(1000);
  switchTo('THUMBS_UP');
  hold(800);
  switchTo(null);
  hold(300);
  return frames;
}

function run(frames, mode) {
  let state = createGraphGestureController();
  const actions = [];
  const modes = new Set();
  for (const raw of frames) {
    const frame = mode === undefined ? raw : routeGestureFrame(raw, mode).exploreFrame;
    const res = stepGraphGestureController(state, frame);
    state = res.state;
    modes.add(state.mode);
    actions.push(...res.actions);
  }
  const count = (type) => actions.filter((a) => a.type === type).length;
  return { actions, modes, pan: count('PAN'), trace: count('TRACE'), reset: count('RESET') };
}

describe('GB2: routeGestureFrame', () => {
  it('passes Explore frames through as the same object', () => {
    const frame = { activeGesture: 'PINCH', events: [{ type: START, gesture: 'PINCH' }] };
    const routed = routeGestureFrame(frame, STUDIO_MODES.EXPLORE);
    expect(routed.exploreFrame).toBe(frame);
    expect(routed.builderFrame).toBeNull();
  });

  it('strips reserved gestures from the G3 frame in Builder mode', () => {
    expect(BUILDER_RESERVED_GESTURES).toEqual(['PINCH', 'FIST', 'THUMBS_UP']);
    const frame = {
      activeGesture: 'PINCH',
      events: [
        { type: END, gesture: 'TWO_FINGERS' },
        { type: START, gesture: 'PINCH' },
      ],
    };
    const { exploreFrame, builderFrame } = routeGestureFrame(frame, STUDIO_MODES.BUILDER);
    expect(exploreFrame.activeGesture).toBeNull();
    expect(exploreFrame.events).toEqual([{ type: END, gesture: 'TWO_FINGERS' }]);
    expect(builderFrame).toBe(frame); // full frame kept for the builder
    expect(frame.events).toHaveLength(2); // input not mutated
  });

  it('keeps non-reserved Builder frames unchanged', () => {
    const frame = { activeGesture: 'TWO_FINGERS', events: [{ type: START, gesture: 'TWO_FINGERS' }] };
    expect(routeGestureFrame(frame, STUDIO_MODES.BUILDER).exploreFrame).toBe(frame);
  });

  it('tolerates missing or malformed frames', () => {
    expect(routeGestureFrame(null, STUDIO_MODES.BUILDER)).toEqual({ exploreFrame: null, builderFrame: null });
    const frame = { activeGesture: 'FIST' };
    expect(routeGestureFrame(frame, STUDIO_MODES.BUILDER).exploreFrame).toMatchObject({ activeGesture: null, events: [] });
  });
});

describe('GB2: G3 behaviour per Studio mode', () => {
  const frames = buildSession();

  it('the scripted session exercises pan, trace and reset in plain G3', () => {
    const direct = run(frames);
    expect(direct.pan).toBeGreaterThan(0);
    expect(direct.trace).toBeGreaterThan(0);
    expect(direct.reset).toBe(1);
  });

  it('Explore mode produces exactly the same G3 actions as before routing', () => {
    const direct = run(frames);
    const explore = run(frames, STUDIO_MODES.EXPLORE);
    expect(explore.actions).toEqual(direct.actions);
    expect([...explore.modes]).toEqual([...direct.modes]);
  });

  it('Graph Builder never triggers pinch trace dragging or the fist reset', () => {
    const builder = run(frames, STUDIO_MODES.BUILDER);
    expect(builder.trace).toBe(0);
    expect(builder.reset).toBe(0);
    expect(builder.modes.has(CONTROL_MODES.DRAGGING)).toBe(false);
    expect(builder.modes.has(CONTROL_MODES.RESET_PENDING)).toBe(false);
    expect(builder.pan).toBeGreaterThan(0); // two-finger panning still works
  });
});
