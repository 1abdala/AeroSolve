/**
 * Gesture Math Studio — G1-A: Pure Geometric Gesture Recognition Engine
 *
 * Stateless, deterministic, side-effect-free classifier consuming 21-point
 * MediaPipe hand landmarks in normalized image coordinates [0, 1].
 *
 * Coordinate assumptions:
 * - x, y are normalized image-plane coordinates (origin top-left, +y downward).
 * - z is optional depth (not required for 2D image-plane geometry).
 * - All spatial thresholds are normalized by palmScale to achieve scale and
 *   translation invariance across hand sizes and camera distances.
 *
 * Note on calibration:
 * - Default thresholds are initial geometric hypotheses and require empirical
 *   real-webcam calibration before G2 graphing integration.
 */

export const GESTURE_TYPES = Object.freeze({
  PINCH: 'PINCH',
  OPEN_PALM: 'OPEN_PALM',
  TWO_FINGERS: 'TWO_FINGERS',
  THUMBS_UP: 'THUMBS_UP',
  FIST: 'FIST',
  UNKNOWN: 'UNKNOWN',
  NO_HAND: 'NO_HAND',
});

export const DEFAULT_GESTURE_CONFIG = Object.freeze({
  minPalmScale: 0.035,
  maxPalmScale: 0.75,
  pinchRatioThreshold: 0.35,
  fingerExtendedWristRatio: 1.15,
  fingerExtendedMcpRatio: 0.45,
  fingerFoldedWristRatio: 1.05,
  fingerFoldedMcpRatio: 0.35,
  thumbExtendedPinkyRatio: 0.65,
  thumbFoldedPalmRatio: 0.55,
  ambiguityMargin: 0.12,
});

const FINGER_INDICES = Object.freeze({
  index: { mcp: 5, pip: 6, dip: 7, tip: 8 },
  middle: { mcp: 9, pip: 10, dip: 11, tip: 12 },
  ring: { mcp: 13, pip: 14, dip: 15, tip: 16 },
  pinky: { mcp: 17, pip: 18, dip: 19, tip: 20 },
});

const WRIST_INDEX = 0;
const THUMB_MCP_INDEX = 2;
const THUMB_TIP_INDEX = 4;
const INDEX_MCP_INDEX = 5;
const MIDDLE_MCP_INDEX = 9;
const PINKY_MCP_INDEX = 17;

/**
 * Clamp a number to [min, max].
 */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Resolve and validate classifier configuration options safely.
 * Invalid or inconsistent values fall back to DEFAULT_GESTURE_CONFIG.
 */
function resolveConfig(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const validPositive = (val, fallback) =>
    typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : fallback;

  const minPalmScale = validPositive(opts.minPalmScale, DEFAULT_GESTURE_CONFIG.minPalmScale);
  const maxPalmScale = validPositive(opts.maxPalmScale, DEFAULT_GESTURE_CONFIG.maxPalmScale);
  const safeMinPalm = minPalmScale < maxPalmScale ? minPalmScale : DEFAULT_GESTURE_CONFIG.minPalmScale;
  const safeMaxPalm = minPalmScale < maxPalmScale ? maxPalmScale : DEFAULT_GESTURE_CONFIG.maxPalmScale;

  const extWrist = validPositive(
    opts.fingerExtendedWristRatio,
    DEFAULT_GESTURE_CONFIG.fingerExtendedWristRatio
  );
  const foldWrist = validPositive(
    opts.fingerFoldedWristRatio,
    DEFAULT_GESTURE_CONFIG.fingerFoldedWristRatio
  );
  const safeExtWrist = foldWrist < extWrist ? extWrist : DEFAULT_GESTURE_CONFIG.fingerExtendedWristRatio;
  const safeFoldWrist = foldWrist < extWrist ? foldWrist : DEFAULT_GESTURE_CONFIG.fingerFoldedWristRatio;

  const extMcp = validPositive(
    opts.fingerExtendedMcpRatio,
    DEFAULT_GESTURE_CONFIG.fingerExtendedMcpRatio
  );
  const foldMcp = validPositive(
    opts.fingerFoldedMcpRatio,
    DEFAULT_GESTURE_CONFIG.fingerFoldedMcpRatio
  );
  const safeExtMcp = foldMcp < extMcp ? extMcp : DEFAULT_GESTURE_CONFIG.fingerExtendedMcpRatio;
  const safeFoldMcp = foldMcp < extMcp ? foldMcp : DEFAULT_GESTURE_CONFIG.fingerFoldedMcpRatio;

  const ambiguityMargin =
    typeof opts.ambiguityMargin === 'number' &&
    Number.isFinite(opts.ambiguityMargin) &&
    opts.ambiguityMargin >= 0 &&
    opts.ambiguityMargin < 1
      ? opts.ambiguityMargin
      : DEFAULT_GESTURE_CONFIG.ambiguityMargin;

  return {
    minPalmScale: safeMinPalm,
    maxPalmScale: safeMaxPalm,
    pinchRatioThreshold: validPositive(
      opts.pinchRatioThreshold,
      DEFAULT_GESTURE_CONFIG.pinchRatioThreshold
    ),
    fingerExtendedWristRatio: safeExtWrist,
    fingerExtendedMcpRatio: safeExtMcp,
    fingerFoldedWristRatio: safeFoldWrist,
    fingerFoldedMcpRatio: safeFoldMcp,
    thumbExtendedPinkyRatio: validPositive(
      opts.thumbExtendedPinkyRatio,
      DEFAULT_GESTURE_CONFIG.thumbExtendedPinkyRatio
    ),
    thumbFoldedPalmRatio: validPositive(
      opts.thumbFoldedPalmRatio,
      DEFAULT_GESTURE_CONFIG.thumbFoldedPalmRatio
    ),
    ambiguityMargin,
  };
}

/**
 * 2D image-plane Euclidean distance between two landmarks.
 */
function landmarkDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Validate 21-point MediaPipe landmark array.
 */
function validateLandmarks(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length !== 21) {
    return { valid: false, reason: 'INVALID_LANDMARKS' };
  }

  for (let i = 0; i < 21; i++) {
    const lm = landmarks[i];
    if (
      !lm ||
      typeof lm !== 'object' ||
      typeof lm.x !== 'number' ||
      typeof lm.y !== 'number' ||
      !Number.isFinite(lm.x) ||
      !Number.isFinite(lm.y) ||
      (lm.z !== undefined && (typeof lm.z !== 'number' || !Number.isFinite(lm.z)))
    ) {
      return { valid: false, reason: 'INVALID_LANDMARKS' };
    }
  }

  return { valid: true, reason: null };
}

/**
 * Compute rotation-invariant palm scale consistent with airWriting.js:
 * max(dist(0, 9), dist(5, 17), dist(0, 5))
 */
function computePalmScale(landmarks) {
  const wrist = landmarks[WRIST_INDEX];
  const indexMcp = landmarks[INDEX_MCP_INDEX];
  const middleMcp = landmarks[MIDDLE_MCP_INDEX];
  const pinkyMcp = landmarks[PINKY_MCP_INDEX];

  const palmAxis = landmarkDistance(wrist, indexMcp);
  const palmLength = landmarkDistance(wrist, middleMcp);
  const palmWidth = landmarkDistance(indexMcp, pinkyMcp);

  return Math.max(palmAxis, palmLength, palmWidth);
}

/**
 * Measure extension and fold state for a non-thumb finger.
 * Maintains a deliberate deadband between extended and folded states.
 */
function measureFingerState(landmarks, indices, palmScale, config) {
  const wrist = landmarks[WRIST_INDEX];
  const mcp = landmarks[indices.mcp];
  const pip = landmarks[indices.pip];
  const tip = landmarks[indices.tip];

  const wristToTip = landmarkDistance(wrist, tip);
  const wristToPip = landmarkDistance(wrist, pip);
  const mcpToTip = landmarkDistance(mcp, tip);

  if (wristToPip <= 1e-6) {
    return {
      state: 'AMBIGUOUS',
      extensionScore: 0.5,
      wristRatio: 0,
      mcpRatio: mcpToTip / palmScale,
      degenerate: true,
    };
  }

  const wristRatio = wristToTip / wristToPip;
  const mcpRatio = mcpToTip / palmScale;

  const isExtended =
    wristRatio >= config.fingerExtendedWristRatio && mcpRatio >= config.fingerExtendedMcpRatio;
  const isFolded =
    wristRatio <= config.fingerFoldedWristRatio && mcpRatio <= config.fingerFoldedMcpRatio * 1.2;

  const wristNorm = clamp(
    (wristRatio - config.fingerFoldedWristRatio) /
      (config.fingerExtendedWristRatio - config.fingerFoldedWristRatio),
    0,
    1
  );
  const mcpNorm = clamp(
    (mcpRatio - config.fingerFoldedMcpRatio) /
      (config.fingerExtendedMcpRatio - config.fingerFoldedMcpRatio),
    0,
    1
  );
  const extensionScore = Number(((wristNorm + mcpNorm) * 0.5).toFixed(3));

  let state = 'AMBIGUOUS';
  if (isExtended && !isFolded) {
    state = 'EXTENDED';
  } else if (isFolded && !isExtended) {
    state = 'FOLDED';
  }

  return {
    state,
    extensionScore,
    wristRatio: Number(wristRatio.toFixed(3)),
    mcpRatio: Number(mcpRatio.toFixed(3)),
    degenerate: false,
  };
}

/**
 * Measure thumb extension, tuck, and image-space upward orientation.
 */
function measureThumbState(landmarks, palmScale, config) {
  const thumbMcp = landmarks[THUMB_MCP_INDEX];
  const thumbTip = landmarks[THUMB_TIP_INDEX];
  const indexMcp = landmarks[INDEX_MCP_INDEX];
  const middleMcp = landmarks[MIDDLE_MCP_INDEX];
  const pinkyMcp = landmarks[PINKY_MCP_INDEX];

  const pinkyRatio = landmarkDistance(thumbTip, pinkyMcp) / palmScale;
  const indexMcpRatio = landmarkDistance(thumbTip, indexMcp) / palmScale;
  const middleMcpRatio = landmarkDistance(thumbTip, middleMcp) / palmScale;
  const tipToMcpRatio = landmarkDistance(thumbTip, thumbMcp) / palmScale;

  // Positive verticalDelta means thumb tip is above thumb MCP in normalized image coordinates
  const verticalDelta = (thumbMcp.y - thumbTip.y) / palmScale;
  const horizontalDelta = Math.abs(thumbTip.x - thumbMcp.x) / palmScale;

  const isExtended =
    pinkyRatio >= config.thumbExtendedPinkyRatio && tipToMcpRatio >= 0.3;
  const isFolded =
    pinkyRatio < config.thumbExtendedPinkyRatio * 0.88 &&
    (middleMcpRatio <= config.thumbFoldedPalmRatio || indexMcpRatio <= 0.45);

  const isPointingUp = verticalDelta >= 0.25 && verticalDelta >= horizontalDelta * 0.75;

  let state = 'AMBIGUOUS';
  if (isExtended && !isFolded) {
    state = 'EXTENDED';
  } else if (isFolded && !isExtended) {
    state = 'FOLDED';
  }

  return {
    state,
    pinkyRatio: Number(pinkyRatio.toFixed(3)),
    indexMcpRatio: Number(indexMcpRatio.toFixed(3)),
    middleMcpRatio: Number(middleMcpRatio.toFixed(3)),
    tipToMcpRatio: Number(tipToMcpRatio.toFixed(3)),
    verticalDelta: Number(verticalDelta.toFixed(3)),
    isPointingUp,
  };
}

/**
 * Construct a standardized classification output object.
 */
function buildResult({ gesture, confidence, quality, handedness, metrics, reason }) {
  return {
    gesture,
    confidence: Number(clamp(confidence, 0, 1).toFixed(3)),
    quality: Number(clamp(quality, 0, 1).toFixed(3)),
    handedness: handedness === 'Left' || handedness === 'Right' ? handedness : null,
    metrics,
    reason,
  };
}

/**
 * Classify a 21-point MediaPipe hand landmark array into one of the five
 * Gesture Math Studio poses (PINCH, OPEN_PALM, TWO_FINGERS, THUMBS_UP, FIST),
 * UNKNOWN (ambiguous valid hand), or NO_HAND (invalid/missing input).
 *
 * @param {Array<{x: number, y: number, z?: number}>|null|undefined} landmarks
 * @param {object} [options]
 * @returns {{
 *   gesture: 'PINCH'|'OPEN_PALM'|'TWO_FINGERS'|'THUMBS_UP'|'FIST'|'UNKNOWN'|'NO_HAND',
 *   confidence: number,
 *   quality: number,
 *   handedness: 'Left'|'Right'|null,
 *   metrics: object|null,
 *   reason: string|null
 * }}
 */
export function classifyHandGesture(landmarks, options = {}) {
  const handedness =
    options && typeof options === 'object' && (options.handedness === 'Left' || options.handedness === 'Right')
      ? options.handedness
      : null;

  const validation = validateLandmarks(landmarks);
  if (!validation.valid) {
    return buildResult({
      gesture: GESTURE_TYPES.NO_HAND,
      confidence: 0,
      quality: 0,
      handedness,
      metrics: null,
      reason: validation.reason,
    });
  }

  const config = resolveConfig(options);
  const palmScale = computePalmScale(landmarks);

  if (!Number.isFinite(palmScale) || palmScale < config.minPalmScale || palmScale > config.maxPalmScale) {
    return buildResult({
      gesture: GESTURE_TYPES.NO_HAND,
      confidence: 0,
      quality: 0,
      handedness,
      metrics: null,
      reason: 'INVALID_PALM_GEOMETRY',
    });
  }

  const wrist = landmarks[WRIST_INDEX];
  const thumbTip = landmarks[THUMB_TIP_INDEX];
  const indexMcp = landmarks[INDEX_MCP_INDEX];
  const indexTip = landmarks[FINGER_INDICES.index.tip];

  const pinchRatio = landmarkDistance(thumbTip, indexTip) / palmScale;
  const index = measureFingerState(landmarks, FINGER_INDICES.index, palmScale, config);
  const middle = measureFingerState(landmarks, FINGER_INDICES.middle, palmScale, config);
  const ring = measureFingerState(landmarks, FINGER_INDICES.ring, palmScale, config);
  const pinky = measureFingerState(landmarks, FINGER_INDICES.pinky, palmScale, config);
  const thumb = measureThumbState(landmarks, palmScale, config);

  const fingers = [index, middle, ring, pinky];
  const ambiguousCount =
    fingers.filter((f) => f.state === 'AMBIGUOUS').length + (thumb.state === 'AMBIGUOUS' ? 1 : 0);
  const degenerateCount = fingers.filter((f) => f.degenerate).length;

  // Geometric usability quality [0, 1]
  const scaleQuality =
    palmScale >= 0.06 && palmScale <= 0.45 ? 1.0 : palmScale >= config.minPalmScale ? 0.78 : 0.4;
  const quality = clamp(
    scaleQuality - ambiguousCount * 0.1 - degenerateCount * 0.2,
    0.1,
    1
  );

  const metrics = {
    palmScale: Number(palmScale.toFixed(4)),
    pinchRatio: Number(pinchRatio.toFixed(3)),
    fingerExtension: {
      index: index.extensionScore,
      middle: middle.extensionScore,
      ring: ring.extensionScore,
      pinky: pinky.extensionScore,
    },
    fingerStates: {
      thumb: thumb.state,
      index: index.state,
      middle: middle.state,
      ring: ring.state,
      pinky: pinky.state,
    },
  };

  if (degenerateCount > 0 || quality < 0.35) {
    return buildResult({
      gesture: GESTURE_TYPES.UNKNOWN,
      confidence: 0.25,
      quality,
      handedness,
      metrics,
      reason: 'LOW_GEOMETRY_QUALITY',
    });
  }

  // Evaluate all five gesture candidates independently (no naive if-else priority)
  const candidates = [];

  // 1. PINCH: Thumb tip & index tip brought together, index not tucked deep into palm like a fist
  const indexWristRatio = landmarkDistance(wrist, indexTip) / Math.max(landmarkDistance(wrist, indexMcp), 1e-6);
  const indexNotTucked = index.mcpRatio >= 0.28 && indexWristRatio >= 0.85;
  if (pinchRatio <= config.pinchRatioThreshold && indexNotTucked) {
    const closeness = clamp(1 - pinchRatio / config.pinchRatioThreshold, 0, 1);
    const score = clamp(0.7 + closeness * 0.28, 0, 0.99);
    candidates.push({ gesture: GESTURE_TYPES.PINCH, score });
  }

  // 2. OPEN_PALM: All 4 fingers extended + thumb extended + not pinching
  const allFourExtended =
    index.state === 'EXTENDED' &&
    middle.state === 'EXTENDED' &&
    ring.state === 'EXTENDED' &&
    pinky.state === 'EXTENDED';
  if (allFourExtended && thumb.state === 'EXTENDED' && pinchRatio > config.pinchRatioThreshold * 1.25) {
    const avgExt = (index.extensionScore + middle.extensionScore + ring.extensionScore + pinky.extensionScore) / 4;
    const score = clamp(0.75 + avgExt * 0.22, 0, 0.99);
    candidates.push({ gesture: GESTURE_TYPES.OPEN_PALM, score });
  }

  // 3. TWO_FINGERS: Index & middle clearly extended, ring & pinky clearly folded, not pinching
  if (
    index.state === 'EXTENDED' &&
    middle.state === 'EXTENDED' &&
    ring.state === 'FOLDED' &&
    pinky.state === 'FOLDED' &&
    pinchRatio > config.pinchRatioThreshold * 1.15
  ) {
    const extMargin = (index.extensionScore + middle.extensionScore) / 2;
    const foldMargin = 1 - (ring.extensionScore + pinky.extensionScore) / 2;
    const score = clamp(0.72 + ((extMargin + foldMargin) / 2) * 0.25, 0, 0.99);
    candidates.push({ gesture: GESTURE_TYPES.TWO_FINGERS, score });
  }

  // 4. THUMBS_UP: All 4 fingers clearly folded + thumb extended + upward orientation
  const allFourFolded =
    index.state === 'FOLDED' &&
    middle.state === 'FOLDED' &&
    ring.state === 'FOLDED' &&
    pinky.state === 'FOLDED';
  if (allFourFolded && thumb.state === 'EXTENDED' && thumb.indexMcpRatio >= 0.38) {
    if (thumb.isPointingUp) {
      const foldMargin =
        1 - (index.extensionScore + middle.extensionScore + ring.extensionScore + pinky.extensionScore) / 4;
      const score = clamp(0.72 + foldMargin * 0.24, 0, 0.99);
      candidates.push({ gesture: GESTURE_TYPES.THUMBS_UP, score });
    } else {
      return buildResult({
        gesture: GESTURE_TYPES.UNKNOWN,
        confidence: 0.35,
        quality,
        handedness,
        metrics,
        reason: 'UNCERTAIN_THUMB_ORIENTATION',
      });
    }
  }

  // 5. FIST: All 4 fingers clearly folded + thumb clearly folded/tucked + not an active extended pinch
  if (allFourFolded && thumb.state === 'FOLDED' && (pinchRatio > config.pinchRatioThreshold || !indexNotTucked)) {
    const foldMargin =
      1 - (index.extensionScore + middle.extensionScore + ring.extensionScore + pinky.extensionScore) / 4;
    const score = clamp(0.72 + foldMargin * 0.25, 0, 0.99);
    candidates.push({ gesture: GESTURE_TYPES.FIST, score });
  }

  // Ambiguity & conflict resolution
  if (candidates.length === 0) {
    let reason = 'AMBIGUOUS_POSE';
    if (pinchRatio <= config.pinchRatioThreshold && !indexNotTucked && !allFourFolded) {
      reason = 'INSUFFICIENT_FINGER_SEPARATION';
    } else if (ambiguousCount >= 2) {
      reason = 'AMBIGUOUS_POSE';
    }
    return buildResult({
      gesture: GESTURE_TYPES.UNKNOWN,
      confidence: clamp(0.45 - ambiguousCount * 0.06, 0.1, 0.55),
      quality,
      handedness,
      metrics,
      reason,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const second = candidates[1];

  if (second && best.score - second.score < config.ambiguityMargin) {
    return buildResult({
      gesture: GESTURE_TYPES.UNKNOWN,
      confidence: 0.4,
      quality,
      handedness,
      metrics,
      reason: 'CONFLICTING_GESTURES',
    });
  }

  return buildResult({
    gesture: best.gesture,
    confidence: best.score,
    quality,
    handedness,
    metrics,
    reason: null,
  });
}
