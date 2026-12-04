/**
 * AeroSolve — Gesture Math Studio (G3-D)
 * Hand control status strip and Studio integration (SSR).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import GraphGestureStatus from '../components/GraphGestureStatus';
import CameraPreview from '../components/CameraPreview';
import { CONTROL_MODES } from '../services/graphGestureController.js';
import { CALIBRATION_STATUS, createIdleCalibration } from '../services/gestureCalibration.js';

const render = (props) => renderToString(React.createElement(GraphGestureStatus, props));
const baseUi = {
  mode: CONTROL_MODES.IDLE,
  controlling: false,
  frozen: false,
  armProgress: 0,
  confirmProgress: 0,
  resetRemainingMs: 0,
  suspendedRemainingMs: 0,
  notice: null,
  hint: 'IDLE HINT',
};

describe('G3-D: GraphGestureStatus', () => {
  it('shows camera-off guidance and disables calibration without a camera', () => {
    const html = render({ cameraActive: false, calibration: createIdleCalibration() });
    expect(html).toContain('Camera off');
    expect(html).toContain('Start the camera to control the graph');
    expect(html).toMatch(/id="btn-graph-calibrate"[^>]*disabled=""/);
    expect(html).toContain('Not calibrated');
  });

  it('labels each control mode', () => {
    const cases = [
      [CONTROL_MODES.IDLE, 'Not controlling'],
      [CONTROL_MODES.PANNING, 'Panning ✌'],
      [CONTROL_MODES.DRAGGING, 'Dragging point 🤏'],
      [CONTROL_MODES.SUSPENDED, 'Hand lost — paused'],
      [CONTROL_MODES.RESET_PENDING, 'Reset graph?'],
    ];
    for (const [mode, label] of cases) {
      const html = render({ cameraActive: true, ui: { ...baseUi, mode }, calibration: createIdleCalibration() });
      expect(html).toContain(label);
      expect(html).toContain(`mode-${mode.toLowerCase()}`);
    }
  });

  it('shows the reset prompt with countdown and confirmation progress', () => {
    const html = render({
      cameraActive: true,
      ui: { ...baseUi, mode: CONTROL_MODES.RESET_PENDING, resetRemainingMs: 3400, confirmProgress: 0.5 },
      calibration: createIdleCalibration(),
    });
    expect(html).toContain('id="graph-reset-prompt"');
    expect(html).toContain('(<!-- -->4<!-- -->s)');
    expect(html).toContain('aria-valuenow="50"');
  });

  it('shows fist arming progress only while idle', () => {
    const html = render({ cameraActive: true, ui: { ...baseUi, armProgress: 0.6 }, calibration: createIdleCalibration() });
    expect(html).toContain('id="graph-reset-arm-progress"');
    expect(html).toContain('aria-valuenow="60"');
  });

  it('shows calibration progress and result', () => {
    const holding = render({
      cameraActive: true,
      ui: baseUi,
      calibration: { status: CALIBRATION_STATUS.HOLDING, progress: 0.45, result: null },
    });
    expect(holding).toContain('Calibrating');
    expect(holding).toContain('Hold your open palm still… 45%');
    expect(holding).toContain('id="graph-calibration-progress"');

    const done = render({
      cameraActive: true,
      ui: baseUi,
      calibration: { status: CALIBRATION_STATUS.DONE, progress: 1, result: { deadZone: 0.042 } },
    });
    expect(done).toContain('Calibrated ✓');
    expect(done).toContain('Recalibrate');
    expect(done).toContain('0.042');
  });

  it('explains a failed calibration and framing problems', () => {
    const failed = render({
      cameraActive: true,
      ui: baseUi,
      calibration: { status: CALIBRATION_STATUS.FAILED, progress: 0, result: null },
    });
    expect(failed).toContain('Calibration did not finish');
    const edge = render({ cameraActive: true, ui: baseUi, calibration: createIdleCalibration(), framingHint: 'edge' });
    expect(edge).toContain('near the edge of the camera view');
  });

  it('notices take precedence over hints', () => {
    const html = render({
      cameraActive: true,
      ui: { ...baseUi, notice: 'Graph reset' },
      calibration: createIdleCalibration(),
      framingHint: 'edge',
    });
    expect(html).toContain('Graph reset');
    expect(html).not.toContain('near the edge');
  });

  it('renders the sensitivity value', () => {
    const html = render({ cameraActive: true, ui: baseUi, calibration: createIdleCalibration(), sensitivity: 1.4 });
    expect(html).toContain('1.4×');
    expect(html).toContain('id="graph-gesture-sensitivity"');
  });
});

describe('G3-D: Studio integration', () => {
  it('mounts the hand control strip and trace readout inside the graph in Studio', () => {
    const html = renderToString(React.createElement(CameraPreview, { activeView: 'studio' }));
    expect(html).toContain('id="graph-gesture-status"');
    expect(html).toContain('id="math-graph-trace-readout"');
    expect(html).toContain('Camera off');
    // Order: graph card > status strip > canvas; monitor still present after the graph
    const card = html.indexOf('id="math-graph-card"');
    const strip = html.indexOf('id="graph-gesture-status"');
    const canvas = html.indexOf('id="math-graph-canvas"');
    const monitor = html.indexOf('id="gesture-studio-monitor"');
    expect(card).toBeLessThan(strip);
    expect(strip).toBeLessThan(canvas);
    expect(canvas).toBeLessThan(monitor);
  });

  it('does not mount hand control in Workspace or Lab', () => {
    for (const view of ['workspace', 'lab']) {
      const html = renderToString(React.createElement(CameraPreview, { activeView: view }));
      expect(html).not.toContain('graph-gesture-status');
      expect(html).not.toContain('math-graph-trace-readout');
    }
  });
});
