/**
 * Test-only simulator for the Graph Builder gesture pipeline (GB3-B / GB4-C).
 *
 * Produces onGestureFrame-shaped payloads with START/END lifecycle events
 * (as the G1 state machine emits them) for a palm at a given MIRRORED camera
 * position. Synthetic input only — not webcam data.
 */
import { makeHand } from './handFixtures.js';
import { computePalmCenter } from '../../services/handMotion.js';

export const DT = 33;

/** Landmarks whose palm centre is exactly at mirrored camera position (mx, my). */
export function handAt(mx, my, size = 0.1) {
  const base = makeHand(0.5, 0.5, size);
  const c = computePalmCenter(base);
  const tx = 1 - mx - c.x;
  const ty = my - c.y;
  return base.map((p) => ({ x: p.x + tx, y: p.y + ty, z: 0 }));
}

/**
 * Create a scripted gesture source.
 * sim.pose(gesture) switches pose (emits END + START like the state machine),
 * sim.frame(opts) emits one frame, sim.hold(ms, opts) emits frames for ms.
 */
export function createGestureScript({ x = 0.5, y = 0.5, ts = 1000 } = {}) {
  const sim = { ts, x, y, active: null, perFrame: null, pending: [] };

  sim.pose = (gesture, { reason = 'POSE_CHANGED' } = {}) => {
    if (sim.active) sim.pending.push({ type: 'GESTURE_END', gesture: sim.active, reason, timestampMs: sim.ts });
    sim.active = gesture;
    sim.perFrame = gesture;
    if (gesture) sim.pending.push({ type: 'GESTURE_START', gesture, timestampMs: sim.ts });
  };

  /** Per-frame classification without changing the active gesture (pre-START frames). */
  sim.classifyAs = (gesture) => {
    sim.perFrame = gesture;
  };

  sim.frame = ({ present = true, fresh = true, quality = 0.9, x: fx, y: fy } = {}) => {
    if (fx !== undefined) sim.x = fx;
    if (fy !== undefined) sim.y = fy;
    const frame = {
      timestampMs: sim.ts,
      status: sim.active ? 'ACTIVE' : 'IDLE',
      activeGesture: present ? sim.active : null,
      classification: present ? { gesture: sim.perFrame || 'UNKNOWN', quality, confidence: 0.9 } : null,
      landmarks: present ? handAt(sim.x, sim.y) : null,
      isConfirmed: present,
      isFresh: present && fresh,
      events: sim.pending,
    };
    sim.pending = [];
    sim.ts += DT;
    return frame;
  };

  sim.hold = (ms, opts) => {
    const frames = [];
    const n = Math.max(1, Math.round(ms / DT));
    for (let i = 0; i < n; i++) frames.push(sim.frame(opts));
    return frames;
  };

  /** Hand disappears: the state machine ends the active pose with HAND_LOST. */
  sim.lose = () => {
    if (sim.active) sim.pending.push({ type: 'GESTURE_END', gesture: sim.active, reason: 'HAND_LOST', timestampMs: sim.ts });
    sim.active = null;
    sim.perFrame = null;
  };

  return sim;
}
