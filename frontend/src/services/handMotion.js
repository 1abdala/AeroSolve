/**
 * Gesture Math Studio — G3-A: Hand Motion Primitives
 *
 * Pure helpers that turn smoothed MediaPipe landmarks into stable, relative
 * hand movement suitable for driving the graph:
 *   - anchor points (palm centre for panning, pinch point for dragging)
 *   - mirroring (the video is displayed mirrored; landmarks are not)
 *   - aspect correction (normalized x and y have different pixel lengths)
 *   - palm-size normalization (same physical motion ~ same graph motion at
 *     any camera distance or hand size)
 *   - exponential smoothing, a dead zone with hysteresis, and jump rejection
 *
 * No React, DOM or timers. All timing is in milliseconds supplied by callers.
 */

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_MCP = 5;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const PINKY_MCP = 17;

export const DEFAULT_FRAME_ASPECT = 4 / 3;

export const DEFAULT_MOTION_CONFIG = Object.freeze({
  smoothingAlpha: 0.35, // EMA weight of the newest anchor position
  scaleAlpha: 0.2, // EMA weight of the newest palm scale
  deadZone: 0.05, // palm widths the hand must travel before movement starts
  maxJump: 0.5, // palm widths in a single frame treated as a tracking glitch
  stillSpeed: 0.004, // palm widths per frame regarded as "not moving"
  stillMs: 200, // stillness duration that re-engages the dead zone
});

function isFinitePoint(p) {
  return Boolean(p) && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/**
 * True when `landmarks` holds the points G3 needs with finite coordinates.
 */
export function hasUsableLandmarks(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return false;
  return [WRIST, THUMB_TIP, INDEX_MCP, INDEX_TIP, MIDDLE_MCP, PINKY_MCP].every((i) =>
    isFinitePoint(landmarks[i])
  );
}

/**
 * Convert a raw normalized landmark into display space: mirrored horizontally
 * (matches the mirrored video) and with x scaled by the frame aspect ratio so
 * that one unit has the same pixel length on both axes.
 */
export function toDisplaySpace(point, aspect = DEFAULT_FRAME_ASPECT) {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_FRAME_ASPECT;
  return { x: (1 - point.x) * a, y: point.y };
}

/**
 * Mirrored position in [0, 1] frame coordinates (for an on-screen cursor).
 */
export function toMirroredUnit(point) {
  return { x: 1 - point.x, y: point.y };
}

function mean(points) {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}

/**
 * Palm centre: mean of wrist and index/middle/pinky knuckles. Stable while
 * fingers change pose, so it is the anchor for panning.
 */
export function computePalmCenter(landmarks) {
  return mean([landmarks[WRIST], landmarks[INDEX_MCP], landmarks[MIDDLE_MCP], landmarks[PINKY_MCP]]);
}

/**
 * Pinch point: midpoint of thumb tip and index tip (where the user "holds").
 */
export function computePinchPoint(landmarks) {
  return mean([landmarks[THUMB_TIP], landmarks[INDEX_TIP]]);
}

/**
 * Palm scale in display space, using the same definition as the G1 classifier
 * (max of wrist→index MCP, wrist→middle MCP, index MCP→pinky MCP).
 */
export function computeDisplayPalmScale(landmarks, aspect = DEFAULT_FRAME_ASPECT) {
  const w = toDisplaySpace(landmarks[WRIST], aspect);
  const i = toDisplaySpace(landmarks[INDEX_MCP], aspect);
  const m = toDisplaySpace(landmarks[MIDDLE_MCP], aspect);
  const p = toDisplaySpace(landmarks[PINKY_MCP], aspect);
  return Math.max(Math.hypot(w.x - i.x, w.y - i.y), Math.hypot(w.x - m.x, w.y - m.y), Math.hypot(i.x - p.x, i.y - p.y));
}

/**
 * Extract the anchor point (display space) and palm scale for a motion kind.
 * @param {'pan' | 'drag'} kind
 * @returns {{ point: {x:number,y:number}, palmScale: number } | null}
 */
export function extractHandAnchor(landmarks, kind, aspect = DEFAULT_FRAME_ASPECT) {
  if (!hasUsableLandmarks(landmarks)) return null;
  const raw = kind === 'drag' ? computePinchPoint(landmarks) : computePalmCenter(landmarks);
  const palmScale = computeDisplayPalmScale(landmarks, aspect);
  if (!(palmScale > 1e-4) || !Number.isFinite(palmScale)) return null;
  return { point: toDisplaySpace(raw, aspect), palmScale };
}

export function resolveMotionConfig(options = {}) {
  const out = { ...DEFAULT_MOTION_CONFIG };
  if (options && typeof options === 'object') {
    for (const key of Object.keys(DEFAULT_MOTION_CONFIG)) {
      const v = options[key];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v;
    }
  }
  out.smoothingAlpha = Math.min(1, Math.max(0.01, out.smoothingAlpha));
  out.scaleAlpha = Math.min(1, Math.max(0.01, out.scaleAlpha));
  return out;
}

/**
 * Initial (unanchored) motion tracker state.
 */
export function createMotionTracker() {
  return {
    filtered: null,
    emitted: null,
    palmScale: null,
    moving: false,
    stillSinceMs: null,
  };
}

/**
 * Advance the tracker with one fresh anchor sample.
 * The first sample after creation (or a rejected jump) only anchors: it never
 * produces movement, so resuming control can never make the graph jump.
 *
 * @returns {{ state: object, dx: number, dy: number, rejected: boolean }}
 *   dx, dy are in palm widths (display space; +x = right on screen, +y = down).
 */
export function stepMotionTracker(state, point, palmScale, timestampMs, options) {
  const cfg = resolveMotionConfig(options);
  const prev = state || createMotionTracker();
  const none = { dx: 0, dy: 0, rejected: false };

  if (!isFinitePoint(point) || !(palmScale > 0) || !Number.isFinite(palmScale)) {
    return { state: createMotionTracker(), ...none };
  }

  if (!prev.filtered) {
    return {
      state: { filtered: { ...point }, emitted: { ...point }, palmScale, moving: false, stillSinceMs: null },
      ...none,
    };
  }

  const scale = prev.palmScale + cfg.scaleAlpha * (palmScale - prev.palmScale);

  // Jump rejection: implausible single-frame displacement -> re-anchor silently
  const jump = Math.hypot(point.x - prev.filtered.x, point.y - prev.filtered.y) / scale;
  if (jump > cfg.maxJump) {
    return {
      state: { filtered: { ...point }, emitted: { ...point }, palmScale: scale, moving: false, stillSinceMs: null },
      dx: 0,
      dy: 0,
      rejected: true,
    };
  }

  const filtered = {
    x: prev.filtered.x + cfg.smoothingAlpha * (point.x - prev.filtered.x),
    y: prev.filtered.y + cfg.smoothingAlpha * (point.y - prev.filtered.y),
  };
  const dx = (filtered.x - prev.emitted.x) / scale;
  const dy = (filtered.y - prev.emitted.y) / scale;
  const dist = Math.hypot(dx, dy);

  if (!prev.moving) {
    if (dist <= cfg.deadZone) {
      return {
        state: { ...prev, filtered, palmScale: scale },
        ...none,
      };
    }
    return {
      state: { filtered, emitted: filtered, palmScale: scale, moving: true, stillSinceMs: null },
      dx,
      dy,
      rejected: false,
    };
  }

  // Moving: follow every frame; after a still period, re-engage the dead zone
  let moving = true;
  let stillSinceMs = prev.stillSinceMs;
  if (dist < cfg.stillSpeed) {
    stillSinceMs = stillSinceMs === null ? timestampMs : stillSinceMs;
    if (timestampMs - stillSinceMs >= cfg.stillMs) {
      moving = false;
      stillSinceMs = null;
    }
  } else {
    stillSinceMs = null;
  }

  return {
    state: { filtered, emitted: filtered, palmScale: scale, moving, stillSinceMs },
    dx,
    dy,
    rejected: false,
  };
}
