/**
 * Test-only fixtures for G3 hand-motion and controller tests.
 */

/** Minimal 21-point hand: palm centred at (cx, cy) in raw (unmirrored) coords. */
export function makeHand(cx = 0.5, cy = 0.5, s = 0.1) {
  const pts = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  pts[0] = { x: cx, y: cy + s * 0.75, z: 0 }; // wrist
  pts[5] = { x: cx - s * 0.4, y: cy - s * 0.25, z: 0 }; // index MCP
  pts[9] = { x: cx, y: cy - s * 0.25, z: 0 }; // middle MCP
  pts[17] = { x: cx + s * 0.4, y: cy - s * 0.25, z: 0 }; // pinky MCP
  pts[4] = { x: cx - s * 0.5, y: cy - s * 0.6, z: 0 }; // thumb tip
  pts[8] = { x: cx - s * 0.3, y: cy - s * 0.7, z: 0 }; // index tip
  return pts;
}

/** Deterministic pseudo-random noise in [-1, 1]. */
export function makeNoise(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return (s / 2147483648) * 2 - 1;
  };
}
