/**
 * AeroSolve — Gesture Graph Builder (GB2)
 * Toolbar, construction panel and Studio integration (SSR).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import GraphBuilderToolbar from '../components/GraphBuilderToolbar';
import GraphConstructionPanel from '../components/GraphConstructionPanel';
import CameraPreview from '../components/CameraPreview';
import { STUDIO_MODES } from '../services/gestureRouting.js';
import {
  createConstructionState,
  placePoint,
  confirmConstruction,
} from '../services/graphConstructionController.js';

const html = (el, props) => renderToString(React.createElement(el, props));
const place = (s, ...pts) => pts.reduce((acc, p) => placePoint(acc, p, 0.5), s);
const buttonTag = (markup, id) => markup.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] || '';

describe('GB2: GraphBuilderToolbar', () => {
  it('shows Explore active and hides tools by default', () => {
    const out = html(GraphBuilderToolbar, {});
    expect(buttonTag(out, 'btn-studio-mode-explore')).toContain('aria-selected="true"');
    expect(buttonTag(out, 'btn-studio-mode-builder')).toContain('aria-selected="false"');
    expect(out).not.toContain('Two-Point Line');
  });

  it('shows the Two-Point Line tool in Builder mode', () => {
    const out = html(GraphBuilderToolbar, { mode: STUDIO_MODES.BUILDER });
    expect(buttonTag(out, 'btn-studio-mode-builder')).toContain('aria-selected="true"');
    expect(out).toContain('Two-Point Line');
  });
});

describe('GB2: GraphConstructionPanel', () => {
  it('guides placing P1 with actions disabled', () => {
    const out = html(GraphConstructionPanel, { construction: createConstructionState(), target: { x: 1.5, y: -2 }, snapStep: 0.5 });
    expect(out).toContain('Step 1 of 3');
    expect(out).toContain('place the first point (P1)');
    expect(out).toContain('(1.5, -2)');
    expect(buttonTag(out, 'btn-construction-confirm')).toContain('disabled');
    expect(buttonTag(out, 'btn-construction-undo')).toContain('disabled');
    expect(buttonTag(out, 'btn-construction-exit')).not.toContain('disabled');
    expect(out).toContain('No confirmed lines yet.');
  });

  it('shows P1, P2, slope and equation for the preview and enables Confirm', () => {
    const s = place(createConstructionState(), { x: 1, y: 2 }, { x: 4, y: 3 });
    const out = html(GraphConstructionPanel, { construction: s, snapStep: 0.5 });
    expect(out).toContain('Step 3 of 3');
    expect(out).toContain('(1, 2)');
    expect(out).toContain('(4, 3)');
    expect(out).toContain('1/3');
    expect(out).toContain('y = (1/3)x + 5/3');
    expect(buttonTag(out, 'btn-construction-confirm')).not.toContain('disabled');
    expect(buttonTag(out, 'btn-construction-restart')).not.toContain('disabled');
  });

  it('shows a clear duplicate-point error', () => {
    const s = place(createConstructionState(), { x: 1, y: 1 }, { x: 1, y: 1 });
    const out = html(GraphConstructionPanel, { construction: s });
    expect(out).toContain('gcp-message-error');
    expect(out).toContain('Step 2 of 3');
  });

  it('shows an undefined slope for vertical previews', () => {
    const s = place(createConstructionState(), { x: 2, y: -1 }, { x: 2, y: 3 });
    const out = html(GraphConstructionPanel, { construction: s });
    expect(out).toContain('undefined (vertical line)');
    expect(out).toContain('x = 2');
  });

  it('lists confirmed lines: Plot enabled for functions, disabled with a reason for vertical lines', () => {
    let s = createConstructionState();
    s = confirmConstruction(place(s, { x: 0, y: 1 }, { x: 2, y: 5 }));
    s = confirmConstruction(place(s, { x: 2, y: -1 }, { x: 2, y: 3 }));
    const out = html(GraphConstructionPanel, { construction: s });
    expect(out).toContain('id="graph-construction-item-1"');
    expect(out).toContain('id="graph-construction-item-2"');
    expect(out).toContain('y = 2x + 1');
    expect(buttonTag(out, 'btn-construction-plot-1')).not.toContain('disabled');
    expect(buttonTag(out, 'btn-construction-plot-2')).toContain('disabled');
    expect(out).toContain('not functions of x');
  });
});

describe('GB2: Studio integration', () => {
  it('Studio starts in Explore mode with the toolbar and no construction panel', () => {
    const out = html(CameraPreview, { activeView: 'studio' });
    expect(out).toContain('id="graph-builder-toolbar"');
    expect(buttonTag(out, 'btn-studio-mode-explore')).toContain('aria-selected="true"');
    expect(out).not.toContain('id="graph-construction-panel"');
    expect(out).toContain('id="graph-gesture-status"'); // G3 status unchanged
    expect(out).toContain('class="math-graph-canvas"'); // no placement cursor in Explore
  });

  it('Workspace and Lab views do not render Graph Builder UI', () => {
    for (const view of ['workspace', 'lab']) {
      const out = html(CameraPreview, { activeView: view });
      expect(out).not.toContain('graph-builder-toolbar');
      expect(out).not.toContain('graph-construction-panel');
    }
  });
});

describe('GB3-A: hand aiming status in the construction panel', () => {
  it('asks for the camera when it is off', () => {
    const out = html(GraphConstructionPanel, { construction: createConstructionState() });
    expect(out).toContain('id="graph-construction-aim"');
    expect(out).toContain('gcp-aim-off');
    expect(out).toContain('Start the camera to aim with your hand.');
  });

  it('shows the aiming state and labels the hand target', () => {
    const out = html(GraphConstructionPanel, {
      construction: createConstructionState(),
      cameraActive: true,
      handAim: { status: 'LOCKED', ready: true, reason: null },
      target: { x: 2, y: 1.5, variant: 'hand-locked' },
    });
    expect(out).toContain('gcp-aim-locked');
    expect(out).toContain('Target locked while pinching.');
    expect(out).toContain('Target (hand)');
    expect(out).toContain('(2, 1.5)');
  });
});

describe('GB3-B: gesture guidance in the construction panel', () => {
  it('shows hand-first instructions and gesture chips when the camera is on', () => {
    const out = html(GraphConstructionPanel, {
      construction: createConstructionState(),
      cameraActive: true,
      gestureUi: { armed: true, confirmProgress: 0, undoProgress: 0.5 },
    });
    expect(out).toContain('pinch to place P1');
    expect(out).toContain('Pinch: ready to place');
    expect(out).toContain('Thumbs-up: confirm');
    expect(out).toContain('Fist: undo');
    expect(out).toContain('width:50%');
  });

  it('asks to re-arm when the pinch is not armed, and explains confirm in step 3', () => {
    const s = place(createConstructionState(), { x: 1, y: 2 }, { x: 4, y: 3 });
    const out = html(GraphConstructionPanel, { construction: s, cameraActive: true, gestureUi: { armed: false } });
    expect(out).toContain('open your hand to re-arm');
    expect(out).toContain('Hold a thumbs-up to confirm');
  });

  it('keeps mouse instructions and hides gesture chips with the camera off', () => {
    const out = html(GraphConstructionPanel, { construction: createConstructionState() });
    expect(out).toContain('Click the graph to place the first point (P1).');
    expect(out).not.toContain('graph-construction-gestures');
  });
});
