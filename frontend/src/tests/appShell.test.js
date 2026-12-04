/**
 * AeroSolve — Phase F2: App Shell & Navigation Foundation Unit Tests
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import Header from '../components/Header';
import CameraPreview from '../components/CameraPreview';
import MathGraph from '../components/MathGraph';
import { analyzeGraphExpression } from '../services/graphFunctionEvaluator';
import App from '../App';

describe('Phase F2: Header Component & View Navigation', () => {
  it('renders AeroSolve branding and tagline', () => {
    const html = renderToString(
      React.createElement(Header, { activeView: 'workspace', onViewChange: () => {} })
    );
    expect(html).toContain('AeroSolve');
    expect(html).toContain('Math Air-Writing');
  });

  it('renders both navigation tabs (Workspace and Air-Writing Lab)', () => {
    const html = renderToString(
      React.createElement(Header, { activeView: 'workspace', onViewChange: () => {} })
    );
    expect(html).toContain('id="nav-btn-workspace"');
    expect(html).toContain('id="nav-btn-lab"');
    expect(html).toContain('Workspace');
    expect(html).toContain('Air-Writing Lab');
  });

  it('highlights Workspace tab when activeView is workspace', () => {
    const html = renderToString(
      React.createElement(Header, { activeView: 'workspace', onViewChange: () => {} })
    );
    expect(html).toContain('class="nav-tab-btn nav-tab-active" id="nav-btn-workspace"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toMatch(/aria-selected="false"[^>]*id="nav-btn-lab"/);
  });

  it('highlights Air-Writing Lab tab when activeView is lab', () => {
    const html = renderToString(
      React.createElement(Header, { activeView: 'lab', onViewChange: () => {} })
    );
    expect(html).toContain('class="nav-tab-btn nav-tab-active" id="nav-btn-lab"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toMatch(/aria-selected="false"[^>]*id="nav-btn-workspace"/);
  });

  it('renders modern status badge and does not render legacy Milestone 4 pill', () => {
    const html = renderToString(
      React.createElement(Header, { activeView: 'workspace', onViewChange: () => {} })
    );
    expect(html).toContain('v7.2 Ready');
    expect(html).not.toContain('Milestone 4: Stroke Processing');
    expect(html).not.toContain('milestone-pill');
  });
});

describe('Phase F2: Application Shell Layout & Clutter Removal', () => {
  it('renders app shell with default view-workspace class', () => {
    const html = renderToString(React.createElement(App));
    expect(html).toContain('aerosolve-app');
    expect(html).toContain('view-workspace');
  });

  it('removes legacy system overview card and foundation marketing cards from shell', () => {
    const html = renderToString(React.createElement(App));
    expect(html).not.toContain('system-overview-card');
    expect(html).not.toContain('foundation-info-grid');
    expect(html).not.toContain('Modular Pipeline');
    expect(html).not.toContain('Geometry Preservation');
  });

  it('mounts math workspace in workspace view inside workspace-math-container', () => {
    const html = renderToString(React.createElement(App));
    expect(html).toContain('id="workspace-math-container"');
    expect(html).toContain('display:block');
    expect(html).toContain('id="expression-workspace"');
  });

  it('preserves camera section and controls in default shell', () => {
    const html = renderToString(React.createElement(App));
    expect(html).toContain('camera-section');
    expect(html).toContain('btn-start-camera');
    expect(html).toContain('btn-clear-writing');
  });

  it('hides developer tools and reveals math workspace when activeView is workspace', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'workspace' })
    );
    expect(html).toContain('id="workspace-math-container"');
    expect(html).toContain('style="display:block"');
    expect(html).toContain('id="expression-workspace"');

    // Developer controls are hidden in Workspace view
    expect(html).not.toContain('model-selection-bar');
    expect(html).not.toContain('workspace-session-selector');
    expect(html).not.toContain('btn-toggle-diagnostics');
    expect(html).not.toContain('btn-inspect-strokes');
    expect(html).not.toContain('btn-capture-pinch');
    expect(html).not.toContain('btn-mode-raw');
  });

  it('reveals developer tools and preserves math workspace in DOM when activeView is lab', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab' })
    );
    // Math workspace remains mounted in DOM (not destroyed) for 100% state persistence
    expect(html).toContain('id="workspace-math-container"');
    expect(html).toContain('style="display:none"');
    expect(html).toContain('id="expression-workspace"');

    // Developer tools & Lab Workbench appear in Lab view
    expect(html).toContain('id="lab-workbench-column"');
    expect(html).toContain('model-selection-bar');
    expect(html).toContain('btn-capture-pinch');
    expect(html).toContain('btn-mode-raw');
  });
});

describe('Phase F3: Two-Column Main Workspace Layout', () => {
  it('renders workspace-two-col grid and camera-studio-column in workspace view', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'workspace' })
    );
    expect(html).toContain('camera-viewport-card workspace-two-col');
    expect(html).toContain('camera-studio-column');
    expect(html).toContain('Camera Studio');
    expect(html).toContain('id="workspace-math-container"');
  });
});

describe('Phase F4-A: Air-Writing Lab Workbench Shell & Tab Navigation', () => {
  it('renders lab-workbench-grid with persistent left camera dock and overview strip', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab' })
    );
    expect(html).toContain('camera-viewport-card lab-workbench-grid');
    expect(html).toContain('camera-studio-column');
    expect(html).toContain('Live Camera Dock');
    expect(html).toContain('id="lab-overview-strip"');
    expect(html).toContain('Active Model:');
    expect(html).toContain('Corpus:');
    expect(html).toContain('Trials:');
  });

  it('renders all four Lab workbench tabs', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab' })
    );
    expect(html).toContain('id="lab-tab-models"');
    expect(html).toContain('id="lab-tab-dataset"');
    expect(html).toContain('id="lab-tab-diagnostics"');
    expect(html).toContain('id="lab-tab-inspector"');
  });

  it('renders Models & Eval tab content by default with preserved model & validation selectors', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab', defaultLabTab: 'models' })
    );
    expect(html).toContain('id="lab-panel-models"');
    expect(html).toContain('id="btn-model-v1"');
    expect(html).toContain('id="btn-model-v2"');
    expect(html).toContain('validation-logger-bar');
    expect(html).toContain('btn-start-camera');
  });

  it('renders Dataset Studio tab with session partitions, quick tagging, and corpus actions', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab', defaultLabTab: 'dataset' })
    );
    expect(html).toContain('id="lab-panel-dataset"');
    expect(html).toContain('workspace-session-selector');
    expect(html).toContain('id="btn-session-header-session_1"');
    expect(html).toContain('id="btn-tag-session-session_1"');
    expect(html).toContain('id="btn-dataset-session-session_1"');
    expect(html).toContain('recognition-tag-bar');
    expect(html).toContain('dataset-container');
    expect(html).toContain('btn-start-camera');
  });

  it('renders Tracking HUD tab with offline camera prompt when camera is idle', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab', defaultLabTab: 'diagnostics' })
    );
    expect(html).toContain('id="lab-panel-diagnostics"');
    expect(html).toContain('id="lab-diagnostics-offline"');
    expect(html).toContain('btn-start-camera');
  });

  it('renders Stroke Inspector tab with normalized canvas and JSON viewer tabs', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'lab', defaultLabTab: 'inspector' })
    );
    expect(html).toContain('id="lab-panel-inspector"');
    expect(html).toContain('id="normalized-stroke-canvas"');
    expect(html).toContain('id="tab-json-normalized"');
    expect(html).toContain('id="tab-json-raw"');
    expect(html).toContain('id="btn-copy-stroke-json"');
    expect(html).toContain('btn-start-camera');
  });
});

describe('Phase G1-D: Gesture Studio Preview & Navigation', () => {
  it('renders Gesture Studio tab in Header and highlights it when activeView is studio', () => {
    const html = renderToString(
      React.createElement(Header, { activeView: 'studio', onViewChange: () => {} })
    );
    expect(html).toContain('id="nav-btn-studio"');
    expect(html).toContain('Gesture Studio');
    expect(html).toContain('class="nav-tab-btn nav-tab-active" id="nav-btn-studio"');
    expect(html).toMatch(/aria-selected="true"[^>]*id="nav-btn-studio"/);
  });

  it('renders two-column Gesture Studio layout with Gesture Recognition Monitor when activeView is studio', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'studio' })
    );
    expect(html).toContain('camera-viewport-card workspace-two-col');
    expect(html).toContain('Gesture Camera');
    expect(html).toContain('id="badge-gesture-enabled"');
    expect(html).toContain('id="studio-monitor-container"');
    expect(html).toContain('id="gesture-studio-monitor"');
    expect(html).toContain('Gesture Recognition Monitor');
    expect(html).toContain('id="gesture-counters-grid"');
    expect(html).toContain('id="gesture-event-log"');
    expect(html).toContain('id="btn-reset-gesture-monitor"');
  });

  it('hides air-writing clear button and preserves math workspace in DOM when activeView is studio', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'studio' })
    );
    expect(html).not.toContain('id="btn-clear-writing"');
    expect(html).toContain('id="workspace-math-container"');
    expect(html).toContain('style="display:none"');
  });

  it('does not mount Gesture Studio monitor in workspace view', () => {
    const html = renderToString(
      React.createElement(CameraPreview, { activeView: 'workspace' })
    );
    expect(html).not.toContain('id="studio-monitor-container"');
    expect(html).not.toContain('id="gesture-studio-monitor"');
  });
});

describe('Phase G2-D: Function Graph in Gesture Studio', () => {
  it('mounts the function graph above the gesture monitor in studio view', () => {
    const html = renderToString(React.createElement(CameraPreview, { activeView: 'studio' }));
    expect(html).toContain('id="math-graph-card"');
    expect(html).toContain('id="math-graph-canvas"');
    expect(html).toContain('id="math-graph-expression"');
    expect(html).toContain('y = x*x');
    expect(html.indexOf('id="math-graph-card"')).toBeLessThan(html.indexOf('id="gesture-studio-monitor"'));
  });

  it('does not mount the function graph in workspace or lab view', () => {
    for (const view of ['workspace', 'lab']) {
      const html = renderToString(React.createElement(CameraPreview, { activeView: view }));
      expect(html).not.toContain('id="math-graph-card"');
    }
  });

  it('renders empty and invalid expressions without throwing', () => {
    const empty = renderToString(React.createElement(MathGraph, { initialExpression: '' }));
    expect(empty).toContain('Enter a function of x to plot.');
    expect(empty).toContain('No function');

    const invalid = renderToString(React.createElement(MathGraph, { initialExpression: 'x^2' }));
    expect(invalid).toContain('Unsupported expression');
    expect(invalid).toContain('aria-invalid="true"');
    expect(invalid).toContain('Cannot plot this expression');
  });

  it('analyzeGraphExpression classifies expressions', () => {
    expect(analyzeGraphExpression('').status).toBe('empty');
    expect(analyzeGraphExpression(null).status).toBe('empty');
    expect(analyzeGraphExpression('sin(x)').status).toBe('invalid');
    const valid = analyzeGraphExpression('2*x - 3');
    expect(valid.status).toBe('valid');
    expect(valid.fn(2)).toBe(1);
  });
});
