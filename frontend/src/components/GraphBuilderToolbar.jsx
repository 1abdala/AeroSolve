import React from 'react';
import { STUDIO_MODES } from '../services/gestureRouting';
import { BUILDER_TOOLS } from '../services/graphConstructionController';

/**
 * GraphBuilderToolbar (GB2)
 * Explicit, click-only switch between Explore (G3 hand control) and Graph
 * Builder, plus construction tool selection.
 */
export default function GraphBuilderToolbar({
  mode = STUDIO_MODES.EXPLORE,
  onModeChange,
  tool = BUILDER_TOOLS.TWO_POINT,
}) {
  const isAnimating = mode === STUDIO_MODES.ANIMATE;
  const isBuilder = mode === STUDIO_MODES.BUILDER;
  return (
    <div className="graph-builder-toolbar" id="graph-builder-toolbar">
      <div className="gbt-mode-toggle" role="tablist" aria-label="Studio mode">
        <button
          type="button"
          role="tab"
          aria-selected={!isBuilder && !isAnimating}
          className={`gbt-mode-btn ${!isBuilder && !isAnimating ? 'is-active' : ''}`}
          id="btn-studio-mode-explore"
          onClick={() => onModeChange && onModeChange(STUDIO_MODES.EXPLORE)}
        >
          Explore
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isBuilder}
          className={`gbt-mode-btn ${isBuilder ? 'is-active' : ''}`}
          id="btn-studio-mode-builder"
          onClick={() => onModeChange && onModeChange(STUDIO_MODES.BUILDER)}
        >
          Graph Builder
        </button>
        {isAnimating && (
          <button
            type="button"
            role="tab"
            aria-selected="true"
            className="gbt-mode-btn is-active"
            id="btn-studio-mode-animate"
            title="Finish or save from the Slope Animation panel"
          >
            Slope Animation
          </button>
        )}
      </div>
      {isBuilder && (
        <div className="gbt-tools" role="group" aria-label="Construction tool">
          <span className="gbt-tools-label">Tool</span>
          <button
            type="button"
            className={`gbt-tool-btn ${tool === BUILDER_TOOLS.TWO_POINT ? 'is-active' : ''}`}
            id="btn-tool-two-point"
            aria-pressed={tool === BUILDER_TOOLS.TWO_POINT}
          >
            Two-Point Line
          </button>
        </div>
      )}
    </div>
  );
}
