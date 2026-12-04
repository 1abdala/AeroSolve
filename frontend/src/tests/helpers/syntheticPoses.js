/**
 * Test-only fixture: realistic synthetic hand poses for the G1 classifier.
 * Verbatim copy of buildSyntheticHand from gestureRecognition.test.js (kept
 * there unchanged) so G3 end-to-end tests can drive the real G1 pipeline.
 */

/**
 * Build a realistic 21-point hand skeleton centered near (originX, originY)
 * with an anatomical palm scale (~0.18 at scale = 1.0) and mirrored left/right support.
 */
export function buildSyntheticHand({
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
