/**
 * AeroSolve — Gesture Math Studio (G1-A)
 * Comprehensive Unit Tests for Pure Geometric Gesture Recognition Engine
 */

import { describe, it, expect } from 'vitest';
import {
  classifyHandGesture,
  GESTURE_TYPES,
  DEFAULT_GESTURE_CONFIG,
} from '../services/gestureRecognition';

/**
 * Build a realistic 21-point hand skeleton centered near (originX, originY)
 * with an anatomical palm scale (~0.18 at scale = 1.0) and mirrored left/right support.
 */
function buildSyntheticHand({
  pose = 'OPEN_PALM',
  originX = 0.5,
  originY = 0.72,
  scale = 1.0,
  handedness = 'Right',
} = {}) {
  const dir = handedness === 'Left' ? -1 : 1; // Thumb side relative to palm center
  const p = (dx, dy) => ({
    x: originX + dx * scale,
    y: originY + dy * scale,
    z: 0,
  });

  // Base palm landmarks (wrist = 0, MCPs = 5, 9, 13, 17)
  // At scale = 1.0: palmLength(0->9) = 0.18, palmWidth(5->17) = 0.135
  const landmarks = new Array(21);
  landmarks[0] = p(0, 0);
  landmarks[5] = p(-0.065 * dir, -0.165);
  landmarks[9] = p(-0.02 * dir, -0.18);
  landmarks[13] = p(0.025 * dir, -0.17);
  landmarks[17] = p(0.07 * dir, -0.15);

  const setFinger = (mcpIdx, pipIdx, dipIdx, tipIdx, xOffset, state) => {
    const mcp = landmarks[mcpIdx];
    if (state === 'EXTENDED') {
      landmarks[pipIdx] = { x: mcp.x + xOffset * 0.25 * scale, y: mcp.y - 0.065 * scale, z: 0 };
      landmarks[dipIdx] = { x: mcp.x + xOffset * 0.4 * scale, y: mcp.y - 0.105 * scale, z: 0 };
      landmarks[tipIdx] = { x: mcp.x + xOffset * 0.5 * scale, y: mcp.y - 0.145 * scale, z: 0 };
    } else if (state === 'FOLDED') {
      landmarks[pipIdx] = { x: mcp.x, y: mcp.y - 0.025 * scale, z: 0 };
      landmarks[dipIdx] = { x: mcp.x, y: mcp.y + 0.015 * scale, z: 0 };
      landmarks[tipIdx] = { x: mcp.x, y: mcp.y + 0.045 * scale, z: 0 };
    } else if (state === 'PARTIAL') {
      // Sits in the deadband between folded and extended
      landmarks[pipIdx] = { x: mcp.x, y: mcp.y - 0.05 * scale, z: 0 };
      landmarks[dipIdx] = { x: mcp.x, y: mcp.y - 0.065 * scale, z: 0 };
      landmarks[tipIdx] = { x: mcp.x, y: mcp.y - 0.072 * scale, z: 0 };
    }
  };

  if (pose === 'OPEN_PALM') {
    landmarks[1] = p(-0.06 * dir, -0.04);
    landmarks[2] = p(-0.105 * dir, -0.09);
    landmarks[3] = p(-0.145 * dir, -0.135);
    landmarks[4] = p(-0.185 * dir, -0.175);
    setFinger(5, 6, 7, 8, -0.02 * dir, 'EXTENDED');
    setFinger(9, 10, 11, 12, 0, 'EXTENDED');
    setFinger(13, 14, 15, 16, 0.02 * dir, 'EXTENDED');
    setFinger(17, 18, 19, 20, 0.04 * dir, 'EXTENDED');
  } else if (pose === 'PINCH') {
    // Thumb and index brought together cleanly outside the palm
    landmarks[1] = p(-0.055 * dir, -0.045);
    landmarks[2] = p(-0.09 * dir, -0.10);
    landmarks[3] = p(-0.105 * dir, -0.17);
    landmarks[4] = p(-0.09 * dir, -0.235);
    landmarks[6] = p(-0.08 * dir, -0.22);
    landmarks[7] = p(-0.085 * dir, -0.245);
    landmarks[8] = p(-0.085 * dir, -0.242); // pinch dist ~ 0.009 -> pinchRatio ~ 0.05
    setFinger(9, 10, 11, 12, 0, 'EXTENDED');
    setFinger(13, 14, 15, 16, 0.02 * dir, 'EXTENDED');
    setFinger(17, 18, 19, 20, 0.04 * dir, 'EXTENDED');
  } else if (pose === 'TWO_FINGERS') {
    landmarks[1] = p(-0.055 * dir, -0.04);
    landmarks[2] = p(-0.085 * dir, -0.085);
    landmarks[3] = p(-0.05 * dir, -0.125);
    landmarks[4] = p(-0.015 * dir, -0.15);
    setFinger(5, 6, 7, 8, -0.02 * dir, 'EXTENDED');
    setFinger(9, 10, 11, 12, 0.01 * dir, 'EXTENDED');
    setFinger(13, 14, 15, 16, 0, 'FOLDED');
    setFinger(17, 18, 19, 20, 0, 'FOLDED');
  } else if (pose === 'THUMBS_UP') {
    // Rotate palm slightly sideways so thumb points cleanly upward
    landmarks[1] = p(-0.05 * dir, -0.05);
    landmarks[2] = p(-0.085 * dir, -0.11);
    landmarks[3] = p(-0.095 * dir, -0.185);
    landmarks[4] = p(-0.095 * dir, -0.265); // verticalDelta ~ 0.155 / 0.18 = 0.86, far from pinky MCP
    setFinger(5, 6, 7, 8, 0, 'FOLDED');
    setFinger(9, 10, 11, 12, 0, 'FOLDED');
    setFinger(13, 14, 15, 16, 0, 'FOLDED');
    setFinger(17, 18, 19, 20, 0, 'FOLDED');
  } else if (pose === 'THUMBS_SIDEWAYS') {
    landmarks[1] = p(-0.05 * dir, -0.05);
    landmarks[2] = p(-0.09 * dir, -0.09);
    landmarks[3] = p(-0.15 * dir, -0.09);
    landmarks[4] = p(-0.22 * dir, -0.09); // Extended laterally, NOT upward
    setFinger(5, 6, 7, 8, 0, 'FOLDED');
    setFinger(9, 10, 11, 12, 0, 'FOLDED');
    setFinger(13, 14, 15, 16, 0, 'FOLDED');
    setFinger(17, 18, 19, 20, 0, 'FOLDED');
  } else if (pose === 'FIST') {
    landmarks[1] = p(-0.055 * dir, -0.04);
    landmarks[2] = p(-0.075 * dir, -0.085);
    landmarks[3] = p(-0.045 * dir, -0.12);
    landmarks[4] = p(-0.015 * dir, -0.135); // Thumb tucked over middle/index MCP
    setFinger(5, 6, 7, 8, 0, 'FOLDED');
    setFinger(9, 10, 11, 12, 0, 'FOLDED');
    setFinger(13, 14, 15, 16, 0, 'FOLDED');
    setFinger(17, 18, 19, 20, 0, 'FOLDED');
  } else if (pose === 'THREE_FINGERS') {
    landmarks[1] = p(-0.055 * dir, -0.04);
    landmarks[2] = p(-0.085 * dir, -0.085);
    landmarks[3] = p(-0.05 * dir, -0.125);
    landmarks[4] = p(-0.015 * dir, -0.15);
    setFinger(5, 6, 7, 8, -0.02 * dir, 'EXTENDED');
    setFinger(9, 10, 11, 12, 0, 'EXTENDED');
    setFinger(13, 14, 15, 16, 0.02 * dir, 'EXTENDED');
    setFinger(17, 18, 19, 20, 0, 'FOLDED');
  } else if (pose === 'PARTIAL_CURL') {
    landmarks[1] = p(-0.055 * dir, -0.04);
    landmarks[2] = p(-0.095 * dir, -0.09);
    landmarks[3] = p(-0.12 * dir, -0.125);
    landmarks[4] = p(-0.135 * dir, -0.145);
    setFinger(5, 6, 7, 8, 0, 'PARTIAL');
    setFinger(9, 10, 11, 12, 0, 'PARTIAL');
    setFinger(13, 14, 15, 16, 0, 'PARTIAL');
    setFinger(17, 18, 19, 20, 0, 'PARTIAL');
  }

  return landmarks;
}

describe('G1-A: Gesture Recognition Engine — Input Validation', () => {
  it('returns NO_HAND for null, undefined, non-array, empty, and wrong-length inputs', () => {
    for (const bad of [null, undefined, {}, 'hand', [], new Array(20).fill({ x: 0.5, y: 0.5 }), new Array(22).fill({ x: 0.5, y: 0.5 })]) {
      const res = classifyHandGesture(bad);
      expect(res.gesture).toBe(GESTURE_TYPES.NO_HAND);
      expect(res.confidence).toBe(0);
      expect(res.quality).toBe(0);
      expect(res.metrics).toBeNull();
      expect(res.reason).toBe('INVALID_LANDMARKS');
    }
  });

  it('returns NO_HAND when coordinates are missing, NaN, or Infinity', () => {
    const valid = buildSyntheticHand({ pose: 'OPEN_PALM' });

    const missingY = valid.map((lm, i) => (i === 8 ? { x: 0.5 } : lm));
    expect(classifyHandGesture(missingY).gesture).toBe(GESTURE_TYPES.NO_HAND);

    const nanX = valid.map((lm, i) => (i === 4 ? { x: NaN, y: 0.5, z: 0 } : lm));
    expect(classifyHandGesture(nanX).gesture).toBe(GESTURE_TYPES.NO_HAND);

    const infZ = valid.map((lm, i) => (i === 0 ? { x: 0.5, y: 0.7, z: Infinity } : lm));
    expect(classifyHandGesture(infZ).gesture).toBe(GESTURE_TYPES.NO_HAND);
  });

  it('returns NO_HAND for collapsed or oversized palm geometry', () => {
    const collapsed = buildSyntheticHand({ pose: 'OPEN_PALM', scale: 0.05 }); // palmScale ~ 0.009 < 0.035
    const resCollapsed = classifyHandGesture(collapsed);
    expect(resCollapsed.gesture).toBe(GESTURE_TYPES.NO_HAND);
    expect(resCollapsed.reason).toBe('INVALID_PALM_GEOMETRY');

    const oversized = buildSyntheticHand({ pose: 'OPEN_PALM', scale: 5.0 }); // palmScale ~ 0.90 > 0.75
    const resOversized = classifyHandGesture(oversized);
    expect(resOversized.gesture).toBe(GESTURE_TYPES.NO_HAND);
    expect(resOversized.reason).toBe('INVALID_PALM_GEOMETRY');
  });

  it('safely handles invalid or inconsistent options by falling back to defaults', () => {
    const hand = buildSyntheticHand({ pose: 'OPEN_PALM' });
    const res = classifyHandGesture(hand, {
      minPalmScale: -5,
      maxPalmScale: NaN,
      fingerExtendedWristRatio: 0.8,
      fingerFoldedWristRatio: 1.5, // inverted
      ambiguityMargin: 2.0,
    });
    expect(res.gesture).toBe(GESTURE_TYPES.OPEN_PALM);
    expect(DEFAULT_GESTURE_CONFIG.minPalmScale).toBe(0.035);
  });
});

describe('G1-A: Positive Gesture Classification', () => {
  it('classifies PINCH accurately with normalized pinchRatio and metrics', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'PINCH' }));
    expect(res.gesture).toBe(GESTURE_TYPES.PINCH);
    expect(res.confidence).toBeGreaterThan(0.75);
    expect(res.quality).toBeGreaterThan(0.7);
    expect(res.handedness).toBeNull();
    expect(res.metrics.pinchRatio).toBeLessThanOrEqual(DEFAULT_GESTURE_CONFIG.pinchRatioThreshold);
    expect(res.reason).toBeNull();
  });

  it('classifies OPEN_PALM accurately', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'OPEN_PALM' }));
    expect(res.gesture).toBe(GESTURE_TYPES.OPEN_PALM);
    expect(res.confidence).toBeGreaterThan(0.75);
    expect(res.metrics.fingerExtension.index).toBeGreaterThan(0.8);
    expect(res.metrics.fingerExtension.pinky).toBeGreaterThan(0.8);
    expect(res.reason).toBeNull();
  });

  it('classifies TWO_FINGERS accurately', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'TWO_FINGERS' }));
    expect(res.gesture).toBe(GESTURE_TYPES.TWO_FINGERS);
    expect(res.confidence).toBeGreaterThan(0.75);
    expect(res.metrics.fingerStates.index).toBe('EXTENDED');
    expect(res.metrics.fingerStates.middle).toBe('EXTENDED');
    expect(res.metrics.fingerStates.ring).toBe('FOLDED');
    expect(res.metrics.fingerStates.pinky).toBe('FOLDED');
    expect(res.reason).toBeNull();
  });

  it('classifies THUMBS_UP accurately without confusing it with FIST', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'THUMBS_UP' }));
    expect(res.gesture).toBe(GESTURE_TYPES.THUMBS_UP);
    expect(res.confidence).toBeGreaterThan(0.75);
    expect(res.metrics.fingerStates.thumb).toBe('EXTENDED');
    expect(res.metrics.fingerStates.index).toBe('FOLDED');
    expect(res.reason).toBeNull();
  });

  it('classifies FIST accurately without confusing it with PINCH or THUMBS_UP', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'FIST' }));
    expect(res.gesture).toBe(GESTURE_TYPES.FIST);
    expect(res.confidence).toBeGreaterThan(0.75);
    expect(res.metrics.fingerStates.thumb).toBe('FOLDED');
    expect(res.metrics.fingerStates.index).toBe('FOLDED');
    expect(res.metrics.fingerStates.pinky).toBe('FOLDED');
    expect(res.reason).toBeNull();
  });
});

describe('G1-A: Ambiguous & Non-Forced Classification', () => {
  it('returns UNKNOWN for three fingers extended', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'THREE_FINGERS' }));
    expect(res.gesture).toBe(GESTURE_TYPES.UNKNOWN);
    expect(res.reason).toBe('AMBIGUOUS_POSE');
  });

  it('returns UNKNOWN for partially curled fingers in the deadband', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'PARTIAL_CURL' }));
    expect(res.gesture).toBe(GESTURE_TYPES.UNKNOWN);
    expect(res.reason).toBe('AMBIGUOUS_POSE');
  });

  it('returns UNKNOWN with UNCERTAIN_THUMB_ORIENTATION for sideways extended thumb', () => {
    const res = classifyHandGesture(buildSyntheticHand({ pose: 'THUMBS_SIDEWAYS' }));
    expect(res.gesture).toBe(GESTURE_TYPES.UNKNOWN);
    expect(res.reason).toBe('UNCERTAIN_THUMB_ORIENTATION');
  });

  it('returns UNKNOWN when thumb and index are close but index is tucked inside a fist', () => {
    const fistWithCloseThumb = buildSyntheticHand({ pose: 'FIST' });
    // Put thumb tip right next to tucked index tip inside the palm
    fistWithCloseThumb[4] = {
      x: fistWithCloseThumb[8].x + 0.01,
      y: fistWithCloseThumb[8].y,
      z: 0,
    };
    const res = classifyHandGesture(fistWithCloseThumb);
    // Must never misclassify a tucked fist as PINCH
    expect(res.gesture).not.toBe(GESTURE_TYPES.PINCH);
  });

  it('returns UNKNOWN with LOW_GEOMETRY_QUALITY when finger landmarks collapse onto PIP', () => {
    const hand = buildSyntheticHand({ pose: 'OPEN_PALM' });
    // Collapse PIP onto wrist so wristToPip ~ 0
    hand[6] = { ...hand[0] };
    const res = classifyHandGesture(hand);
    expect(res.gesture).toBe(GESTURE_TYPES.UNKNOWN);
    expect(res.reason).toBe('LOW_GEOMETRY_QUALITY');
  });
});

describe('G1-A: Scale, Translation, Handedness & Determinism', () => {
  it('maintains identical classification across palm scales ~0.06, 0.12, 0.20, and 0.30', () => {
    // scale factor relative to base palmScale 0.18
    const targetScales = [0.06 / 0.18, 0.12 / 0.18, 0.20 / 0.18, 0.30 / 0.18];
    const poses = ['PINCH', 'OPEN_PALM', 'TWO_FINGERS', 'THUMBS_UP', 'FIST'];

    for (const pose of poses) {
      for (const s of targetScales) {
        const hand = buildSyntheticHand({ pose, scale: s, originX: 0.5, originY: 0.75 });
        const res = classifyHandGesture(hand);
        expect(res.gesture).toBe(GESTURE_TYPES[pose]);
      }
    }
  });

  it('maintains identical classification across translations in normalized image space', () => {
    const origins = [
      [0.2, 0.45],
      [0.5, 0.72],
      [0.82, 0.88],
    ];
    for (const pose of ['PINCH', 'OPEN_PALM', 'TWO_FINGERS', 'THUMBS_UP', 'FIST']) {
      for (const [ox, oy] of origins) {
        const res = classifyHandGesture(buildSyntheticHand({ pose, originX: ox, originY: oy }));
        expect(res.gesture).toBe(GESTURE_TYPES[pose]);
      }
    }
  });

  it('supports both Left and Right realistic hand configurations and preserves handedness only when provided', () => {
    for (const pose of ['PINCH', 'OPEN_PALM', 'TWO_FINGERS', 'THUMBS_UP', 'FIST']) {
      const leftRes = classifyHandGesture(buildSyntheticHand({ pose, handedness: 'Left' }), {
        handedness: 'Left',
      });
      expect(leftRes.gesture).toBe(GESTURE_TYPES[pose]);
      expect(leftRes.handedness).toBe('Left');

      const rightRes = classifyHandGesture(buildSyntheticHand({ pose, handedness: 'Right' }), {
        handedness: 'Right',
      });
      expect(rightRes.gesture).toBe(GESTURE_TYPES[pose]);
      expect(rightRes.handedness).toBe('Right');

      const omittedRes = classifyHandGesture(buildSyntheticHand({ pose, handedness: 'Left' }));
      expect(omittedRes.handedness).toBeNull();
    }
  });

  it('is deterministic and never mutates input landmarks or options', () => {
    const hand = buildSyntheticHand({ pose: 'TWO_FINGERS' }).map((lm) => Object.freeze({ ...lm }));
    Object.freeze(hand);
    const opts = Object.freeze({ handedness: 'Right' });

    const r1 = classifyHandGesture(hand, opts);
    const r2 = classifyHandGesture(hand, opts);
    expect(r1).toEqual(r2);
  });
});
