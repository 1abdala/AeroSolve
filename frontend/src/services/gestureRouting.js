/**
 * Gesture Graph Builder — GB2: Studio Gesture Routing
 *
 * Decides which gesture data reaches the G3 graph controller in each Studio
 * mode, without changing the G3 controller itself.
 *
 *  - Explore: the frame is passed through untouched (same object).
 *  - Graph Builder / Slope Animation: pinch, fist and thumbs-up are removed from the G3 input
 *    (events and active gesture), so G3 can never start trace dragging or a
 *    reset there. Two-finger panning and open-palm release still reach G3.
 *    The full frame is returned separately for the builder (used from GB3).
 */

import { GESTURE_TYPES } from './gestureRecognition';

export const STUDIO_MODES = Object.freeze({
  EXPLORE: 'explore',
  BUILDER: 'builder',
  ANIMATE: 'animate', // GB4: slope animation (same G3 protection as Builder)
});

/** Modes in which pinch / fist / thumbs-up belong to the Graph Builder, not G3. */
export function isBuilderOwnedMode(mode) {
  return mode === STUDIO_MODES.BUILDER || mode === STUDIO_MODES.ANIMATE;
}

export const BUILDER_RESERVED_GESTURES = Object.freeze([
  GESTURE_TYPES.PINCH,
  GESTURE_TYPES.FIST,
  GESTURE_TYPES.THUMBS_UP,
]);

const RESERVED = new Set(BUILDER_RESERVED_GESTURES);

/**
 * @param {object} frame - onGestureFrame payload
 * @param {'explore' | 'builder'} mode
 * @returns {{ exploreFrame: object | null, builderFrame: object | null }}
 */
export function routeGestureFrame(frame, mode) {
  if (!frame || typeof frame !== 'object') return { exploreFrame: frame ?? null, builderFrame: null };
  if (!isBuilderOwnedMode(mode)) return { exploreFrame: frame, builderFrame: null };

  const events = Array.isArray(frame.events) ? frame.events : [];
  const filteredEvents = events.filter((e) => !(e && RESERVED.has(e.gesture)));
  const activeGesture = RESERVED.has(frame.activeGesture) ? null : frame.activeGesture;
  const exploreFrame =
    filteredEvents.length === events.length && activeGesture === frame.activeGesture
      ? frame
      : { ...frame, events: filteredEvents, activeGesture };
  return { exploreFrame, builderFrame: frame };
}
