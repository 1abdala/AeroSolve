/**
 * Hands-free Math Workspace — CameraPreview integration and isolation.
 *
 * The hand-tracking hook is the real one, wrapped only to record the options
 * CameraPreview passes to it.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';

const hookCalls = vi.hoisted(() => []);
vi.mock('../hooks/useHandTracking', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useHandTracking: (options) => {
      hookCalls.push(options);
      return actual.useHandTracking(options);
    },
  };
});

import CameraPreview from '../components/CameraPreview';
import {
  gestureFrameTarget,
  handsFreeWritingAllowed,
  handTrackingModeOptions,
} from '../services/workspaceGestureController';
import { HANDS_FREE_STAGES as S } from '../services/workspaceGestureMap';

const render = (props) => {
  hookCalls.length = 0;
  const html = renderToString(React.createElement(CameraPreview, props));
  return { html, options: hookCalls[hookCalls.length - 1] };
};
const ui = (over = {}) => ({ palette: { open: false, items: [], index: 0 }, writingLocked: false, commandPose: false, ...over });

describe('gesture frame routing', () => {
  it('Studio frames go to Studio, hands-free workspace frames go to the workspace controller', () => {
    expect(gestureFrameTarget('studio', 'solver')).toBe('studio');
    expect(gestureFrameTarget('studio', 'handsfree')).toBe('studio'); // a remembered hands-free tab never steals Studio frames
    expect(gestureFrameTarget('workspace', 'handsfree')).toBe('handsfree');
  });

  it('Solver, Practice and the Lab receive no gesture frames at all', () => {
    expect(gestureFrameTarget('workspace', 'solver')).toBe('none');
    expect(gestureFrameTarget('workspace', 'practice')).toBe('none');
    expect(gestureFrameTarget('lab', 'handsfree')).toBe('none');
  });
});

describe('air-writing ownership in hands-free mode', () => {
  it('writing is allowed while building with nothing pending', () => {
    expect(handsFreeWritingAllowed({ stage: S.EXPRESSION, previewShowing: false, gestureUi: null })).toBe(true);
    expect(handsFreeWritingAllowed({ stage: S.ANSWER, previewShowing: false, gestureUi: ui() })).toBe(true);
  });

  it('a waiting preview, open palette, unreleased confirm pinch or command pose pauses writing', () => {
    expect(handsFreeWritingAllowed({ stage: S.EXPRESSION, previewShowing: true, gestureUi: ui() })).toBe(false);
    expect(handsFreeWritingAllowed({ stage: S.EXPRESSION, previewShowing: false, gestureUi: ui({ palette: { open: true, items: [], index: 0 } }) })).toBe(false);
    expect(handsFreeWritingAllowed({ stage: S.EXPRESSION, previewShowing: false, gestureUi: ui({ writingLocked: true }) })).toBe(false);
    expect(handsFreeWritingAllowed({ stage: S.ANSWER, previewShowing: false, gestureUi: ui({ commandPose: true }) })).toBe(false);
  });

  it('no writing while verifying or showing a result', () => {
    for (const stage of [S.VERIFYING, S.CORRECT, S.INCORRECT]) {
      expect(handsFreeWritingAllowed({ stage, previewShowing: false, gestureUi: ui() })).toBe(false);
    }
  });

  it('Studio keeps exactly its previous options; Solver/Practice keep plain air-writing', () => {
    expect(handTrackingModeOptions({ activeView: 'studio', workspaceMode: 'solver', writingAllowed: true })).toEqual({
      enableGestureRecognition: true,
      pauseAirWriting: true,
    });
    for (const workspaceMode of ['solver', 'practice']) {
      expect(handTrackingModeOptions({ activeView: 'workspace', workspaceMode, writingAllowed: false })).toEqual({
        enableGestureRecognition: false,
        pauseAirWriting: false,
      });
    }
    expect(handTrackingModeOptions({ activeView: 'lab', workspaceMode: 'handsfree', writingAllowed: false })).toEqual({
      enableGestureRecognition: false,
      pauseAirWriting: false,
    });
  });

  it('hands-free enables gestures and pauses writing only when writing is not allowed', () => {
    expect(handTrackingModeOptions({ activeView: 'workspace', workspaceMode: 'handsfree', writingAllowed: true })).toEqual({
      enableGestureRecognition: true,
      pauseAirWriting: false,
    });
    expect(handTrackingModeOptions({ activeView: 'workspace', workspaceMode: 'handsfree', writingAllowed: false }).pauseAirWriting).toBe(true);
  });
});

describe('CameraPreview passes these options to the real hand-tracking hook', () => {
  beforeEach(() => {
    hookCalls.length = 0;
  });

  it('workspace Solver (default): no gesture recognition, air-writing active, no hands-free panel', () => {
    const { html, options } = render({ activeView: 'workspace' });
    expect(options.enableGestureRecognition).toBe(false);
    expect(options.pauseAirWriting).toBe(false);
    expect(html).toContain('id="tab-mode-handsfree"');
    expect(html).not.toContain('id="hands-free-workspace"');
    expect(html).toContain('id="btn-expr-backspace"');
  });

  it('workspace Hands-free: gestures on, writing allowed at start, panel shown in place of the editor', () => {
    const { html, options } = render({ activeView: 'workspace', defaultWorkspaceMode: 'handsfree' });
    expect(options.enableGestureRecognition).toBe(true);
    expect(options.pauseAirWriting).toBe(false);
    expect(html).toContain('id="hands-free-workspace"');
    expect(html).toContain('data-status="camera-off"');
    expect(html).not.toContain('id="btn-expr-backspace"');
    expect(html).not.toContain('id="btn-append-recognized-digit"');
  });

  it('Studio: unchanged options even if the workspace was left in Hands-free', () => {
    const { options } = render({ activeView: 'studio', defaultWorkspaceMode: 'handsfree' });
    expect(options.enableGestureRecognition).toBe(true);
    expect(options.pauseAirWriting).toBe(true);
  });

  it('Lab: no gesture recognition even if the workspace was left in Hands-free', () => {
    const { options } = render({ activeView: 'lab', defaultWorkspaceMode: 'handsfree' });
    expect(options.enableGestureRecognition).toBe(false);
    expect(options.pauseAirWriting).toBe(false);
  });

  it('no camera-side hands-free overlay while the camera is off', () => {
    const { html } = render({ activeView: 'workspace', defaultWorkspaceMode: 'handsfree' });
    expect(html).not.toContain('id="hf-camera-status"');
  });
});
