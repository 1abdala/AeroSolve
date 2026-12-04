/**
 * AeroSolve — Gesture Graph Builder (GB4-B)
 * Slope animation interface: panel (SSR), keyboard mapping, graph overlay,
 * mode routing, entry/exit and explicit save / replace flows.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import SlopeAnimationPanel from '../components/SlopeAnimationPanel';
import GraphConstructionPanel from '../components/GraphConstructionPanel';
import GraphBuilderToolbar from '../components/GraphBuilderToolbar';
import CameraPreview from '../components/CameraPreview';
import {
  createSlopeAnimation,
  startAnimation,
  pauseAnimation,
  increaseSlope,
  decreaseSlope,
  getAnimatedLine,
  toAnimatedSummary,
  slopeKeyCommand,
  VERTICAL_ANIMATION_REASON,
} from '../services/slopeAnimation.js';
import {
  createConstructionState,
  placePoint,
  confirmConstruction,
  addDerivedConstruction,
  replaceConstruction,
  exitConstruction,
} from '../services/graphConstructionController.js';
import { buildConstructionOverlay, clipLineToViewport, ANIMATION_COLOR } from '../services/constructionOverlay.js';
import { routeGestureFrame, STUDIO_MODES, isBuilderOwnedMode } from '../services/gestureRouting.js';

const html = (el, props) => renderToString(React.createElement(el, props));
const buttonTag = (markup, id) => markup.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] || '';
const P = (x, y) => ({ x, y });

function withLines(...pairs) {
  let s = createConstructionState();
  for (const [a, b] of pairs) s = confirmConstruction(placePoint(placePoint(s, a, 0.5), b, 0.5));
  return s;
}

describe('GB4-B: SlopeAnimationPanel', () => {
  const state = withLines([P(0, 1), P(2, 5)]);
  const ready = createSlopeAnimation(state.constructions[0]).state;

  it('shows original, working copy, slope, fixed intercept, step and READY status', () => {
    const out = html(SlopeAnimationPanel, { animation: ready });
    expect(out).toContain('Slope Animation · L1');
    expect(out).toContain('Ready — press Start');
    expect(out).toMatch(/id="slope-animation-original"[^>]*>y = 2x \+ 1</);
    expect(out).toMatch(/id="slope-animation-equation"[^>]*>y = 2x \+ 1</);
    expect(out).toMatch(/id="slope-animation-intercept"[^>]*>1</);
    expect(out).toMatch(/id="slope-animation-step"[^>]*>0.25</);
    expect(buttonTag(out, 'btn-slope-toggle')).not.toContain('disabled');
    expect(out).toMatch(/id="btn-slope-toggle"[^>]*>Start</);
    expect(buttonTag(out, 'btn-slope-increase')).toContain('disabled');
    expect(buttonTag(out, 'btn-slope-decrease')).toContain('disabled');
    expect(buttonTag(out, 'btn-slope-save-new')).toContain('disabled');
    expect(buttonTag(out, 'btn-slope-replace')).toContain('disabled');
    expect(buttonTag(out, 'btn-slope-finish')).not.toContain('disabled');
    expect(out).toContain('tabindex="0"');
  });

  it('enables slope buttons while running and shows the updated equation', () => {
    const s = increaseSlope(startAnimation(ready));
    const out = html(SlopeAnimationPanel, { animation: s });
    expect(out).toContain('Running');
    expect(out).toMatch(/id="btn-slope-toggle"[^>]*>Pause</);
    expect(buttonTag(out, 'btn-slope-increase')).not.toContain('disabled');
    expect(out).toMatch(/id="slope-animation-equation"[^>]*>y = 2.25x \+ 1</);
    expect(out).toMatch(/id="slope-animation-original"[^>]*>y = 2x \+ 1</); // original unchanged
    expect(out).toMatch(/id="slope-animation-slope"[^>]*>2.25</);
    expect(out).toMatch(/id="slope-animation-original-slope"[^>]*>2</);
    expect(buttonTag(out, 'btn-slope-save-new')).not.toContain('disabled');
    expect(buttonTag(out, 'btn-slope-replace')).not.toContain('disabled');
    expect(out).toContain('Slope increased to 2.25');
  });

  it('shows Resume and disables slope buttons while paused', () => {
    const out = html(SlopeAnimationPanel, { animation: pauseAnimation(startAnimation(ready)) });
    expect(out).toMatch(/id="btn-slope-toggle"[^>]*>Resume</);
    expect(buttonTag(out, 'btn-slope-increase')).toContain('disabled');
  });

  it('marks the active step size and lists keyboard shortcuts', () => {
    const out = html(SlopeAnimationPanel, { animation: ready });
    expect(buttonTag(out, 'btn-slope-step-0_25')).toContain('aria-pressed="true"');
    expect(buttonTag(out, 'btn-slope-step-1')).toContain('aria-pressed="false"');
    expect(out).toContain('Esc finish');
  });

  it('hides gesture chips with the camera off and shows them with it on', () => {
    expect(html(SlopeAnimationPanel, { animation: ready })).not.toContain('slope-animation-gestures');
    const on = html(SlopeAnimationPanel, { animation: ready, cameraActive: true, gestureUi: { armed: true } });
    expect(on).toContain('Hand control is off'); // not running yet
    expect(on).toContain('Fist: start');
  });

  it('shows the live hand-control state while running (ready, grabbed, released, lost)', () => {
    const running = { ...ready, status: 'RUNNING' };
    const chip = (ui) => {
      const out = html(SlopeAnimationPanel, { animation: running, cameraActive: true, gestureUi: ui });
      return out.match(/<span[^>]*id="sap-hand-status"[^>]*>[^<]*/)?.[0] || '';
    };
    const base = { armed: true, phase: 'IDLE', grabbed: false, displacement: 0, atLimit: false, toggleProgress: 0 };
    expect(chip(base)).toContain('pinch to grab the line');
    expect(chip({ ...base, phase: 'GRABBED', grabbed: true, displacement: 1 })).toContain('sap-hand-grabbed');
    expect(chip({ ...base, phase: 'GRABBED', grabbed: true })).toContain('Holding the line');
    expect(chip({ ...base, armed: false, phase: 'RELEASED' })).toContain('Released');
    expect(chip({ ...base, armed: false, phase: 'LOST' })).toContain('Tracking lost');
    expect(chip({ ...base, armed: false })).toContain('Open your hand');
  });

  it('renders nothing without an animation', () => {
    expect(html(SlopeAnimationPanel, { animation: null })).toBe('');
  });
});

describe('GB4-B: keyboard mapping', () => {
  it.each([
    ['ArrowUp', 'increase'],
    ['+', 'increase'],
    ['=', 'increase'],
    ['ArrowDown', 'decrease'],
    ['-', 'decrease'],
    [' ', 'toggle'],
    ['p', 'toggle'],
    ['r', 'reset'],
    ['Escape', 'finish'],
    ['a', null],
    ['Enter', null],
  ])('%j -> %s', (key, command) => {
    expect(slopeKeyCommand(key)).toBe(command);
  });
});

describe('GB4-B: entry points and restrictions', () => {
  it('lists "Animate slope" for function lines and disables it for vertical lines with a reason', () => {
    const s = withLines([P(0, 1), P(2, 5)], [P(2, -1), P(2, 3)]);
    const out = html(GraphConstructionPanel, { construction: s });
    expect(buttonTag(out, 'btn-construction-animate-1')).not.toContain('disabled');
    expect(buttonTag(out, 'btn-construction-animate-2')).toContain('disabled');
    expect(out).toContain('no slope m to change');
    expect(createSlopeAnimation(s.constructions[1]).message).toBe(VERTICAL_ANIMATION_REASON);
  });

  it('the toolbar shows the Slope Animation tab only while animating', () => {
    const anim = html(GraphBuilderToolbar, { mode: STUDIO_MODES.ANIMATE });
    expect(anim).toContain('id="btn-studio-mode-animate"');
    expect(buttonTag(anim, 'btn-studio-mode-explore')).toContain('aria-selected="false"');
    expect(buttonTag(anim, 'btn-studio-mode-builder')).toContain('aria-selected="false"');
    expect(html(GraphBuilderToolbar, { mode: STUDIO_MODES.BUILDER })).not.toContain('btn-studio-mode-animate');
  });

  it('Studio does not render the animation panel by default', () => {
    expect(html(CameraPreview, { activeView: 'studio' })).not.toContain('slope-animation-panel');
  });

  it('derived lines describe their origin instead of points', () => {
    const s = withLines([P(0, 1), P(2, 5)]);
    const anim = increaseSlope(startAnimation(createSlopeAnimation(s.constructions[0]).state));
    const saved = addDerivedConstruction(s, toAnimatedSummary(anim), 'L1');
    const out = html(GraphConstructionPanel, { construction: saved });
    expect(out).toContain('slope changed from L1');
  });
});

describe('GB4-B: graph overlay while animating', () => {
  const VP = { xMin: -10, xMax: 10, yMin: -6, yMax: 6 };
  const state = withLines([P(0, 1), P(2, 5)], [P(-2, 3), P(4, 3)]);

  it('draws the original faded, the working copy bold and marks the fixed intercept', () => {
    const anim = increaseSlope(startAnimation(createSlopeAnimation(state.constructions[0]).state));
    const line = getAnimatedLine(anim);
    const o = buildConstructionOverlay(state, null, { sourceId: anim.sourceId, line });
    const original = o.lines.find((l) => l.id === 'c1');
    const other = o.lines.find((l) => l.id === 'c2');
    const animated = o.lines.find((l) => l.id === 'animated');
    expect(original).toMatchObject({ style: 'original', slope: 2, intercept: 1 });
    expect(original.label).toContain('(original)');
    expect(other.style).toBe('solid');
    expect(animated).toMatchObject({ style: 'animated', slope: 2.25, intercept: 1, color: ANIMATION_COLOR, label: 'y = 2.25x + 1' });
    expect(o.points).toEqual([{ x: 0, y: 1, label: 'c = 1 (fixed)', color: ANIMATION_COLOR }]);
    const seg = clipLineToViewport(animated, VP);
    expect(seg.y1).toBeCloseTo(2.25 * seg.x1 + 1, 9);
  });

  it('the graph line and equation come from the same state after every step', () => {
    let anim = startAnimation(createSlopeAnimation(state.constructions[0]).state);
    for (const fn of [increaseSlope, increaseSlope, decreaseSlope, decreaseSlope, decreaseSlope]) {
      anim = fn(anim);
      const line = getAnimatedLine(anim);
      const drawn = buildConstructionOverlay(state, null, { sourceId: 1, line }).lines.find((l) => l.id === 'animated');
      expect(drawn.slope).toBe(line.slopeValue);
      expect(drawn.intercept).toBe(1);
      expect(drawn.label).toBe(line.equation);
    }
  });

  it('without an animation the overlay is unchanged from GB2', () => {
    const o = buildConstructionOverlay(state, null);
    expect(o.lines.map((l) => l.style)).toEqual(['solid', 'solid']);
    expect(o.points).toEqual([]);
  });
});

describe('GB4-B: mode routing and save flows', () => {
  it('Animate mode gets the same G3 protection as Builder', () => {
    expect(isBuilderOwnedMode(STUDIO_MODES.ANIMATE)).toBe(true);
    expect(isBuilderOwnedMode(STUDIO_MODES.EXPLORE)).toBe(false);
    const frame = { activeGesture: 'PINCH', events: [{ type: 'GESTURE_START', gesture: 'PINCH' }] };
    const { exploreFrame, builderFrame } = routeGestureFrame(frame, STUDIO_MODES.ANIMATE);
    expect(exploreFrame.activeGesture).toBeNull();
    expect(exploreFrame.events).toEqual([]);
    expect(builderFrame).toBe(frame);
  });

  // These mirror the Studio handlers: mode change (exitConstruction) then the save
  it('finish without saving: the construction list is unchanged', () => {
    const s = withLines([P(0, 1), P(2, 5)]);
    const before = JSON.stringify(s.constructions);
    increaseSlope(startAnimation(createSlopeAnimation(s.constructions[0]).state));
    expect(JSON.stringify(exitConstruction(s).constructions)).toBe(before);
  });

  it('save as new and replace go through explicit construction functions', () => {
    const s = withLines([P(0, 1), P(2, 5)]);
    const anim = decreaseSlope(startAnimation(createSlopeAnimation(s.constructions[0]).state));
    const asNew = addDerivedConstruction(exitConstruction(s), toAnimatedSummary(anim), anim.sourceLabel);
    expect(asNew.constructions.map((c) => c.equation)).toEqual(['y = 2x + 1', 'y = 1.75x + 1']);
    expect(asNew.message.type).toBe('success');
    const replaced = replaceConstruction(exitConstruction(s), anim.sourceId, toAnimatedSummary(anim), anim.sourceLabel);
    expect(replaced.constructions.map((c) => c.equation)).toEqual(['y = 1.75x + 1']);
    expect(replaced.constructions[0].label).toBe('L1');
  });
});
