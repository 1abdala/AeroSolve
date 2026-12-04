import React from 'react';

/**
 * Header Component (Redesigned for F2 Shell)
 * Displays AeroSolve branding and primary view-switching navigation (Workspace vs Air-Writing Lab).
 *
 * @param {Object} props
 * @param {'workspace' | 'lab' | 'studio'} [props.activeView='workspace']
 * @param {(view: 'workspace' | 'lab' | 'studio') => void} [props.onViewChange]
 */
export default function Header({ activeView = 'workspace', onViewChange }) {
  return (
    <header className="app-header">
      <div className="header-container">
        <div className="brand-group">
          <div className="brand-logo-icon" aria-hidden="true">
            <svg
              viewBox="0 0 32 32"
              width="26"
              height="26"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect width="32" height="32" rx="7" fill="#34373D" stroke="#3E4249" strokeWidth="1" />
              {/* Stylized Air-Writing Wave + Math symbol with orange accent */}
              <path
                d="M7 21C10 14 13 14 16 19C19 24 22 23 25 11"
                stroke="#F2F2F2"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="25" cy="11" r="2.5" fill="#FF8A32" />
            </svg>
          </div>
          <div className="brand-text">
            <h1 className="app-title">AeroSolve</h1>
            <span className="app-tagline">Math Air-Writing</span>
          </div>
        </div>

        {/* View Switching Navigation */}
        <nav className="header-nav" aria-label="Main Navigation">
          <div className="view-switcher-pill-group" role="tablist" aria-label="Application View Switcher">
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'workspace'}
              className={`nav-tab-btn ${activeView === 'workspace' ? 'nav-tab-active' : ''}`}
              onClick={() => onViewChange && onViewChange('workspace')}
              id="nav-btn-workspace"
              title="Switch to Mathematical Workspace"
            >
              <span className="nav-tab-icon" aria-hidden="true">📐</span>
              <span className="nav-tab-label">Workspace</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'lab'}
              className={`nav-tab-btn ${activeView === 'lab' ? 'nav-tab-active' : ''}`}
              onClick={() => onViewChange && onViewChange('lab')}
              id="nav-btn-lab"
              title="Switch to Air-Writing Lab and Diagnostics"
            >
              <span className="nav-tab-icon" aria-hidden="true">🔬</span>
              <span className="nav-tab-label">Air-Writing Lab</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'studio'}
              className={`nav-tab-btn ${activeView === 'studio' ? 'nav-tab-active' : ''}`}
              onClick={() => onViewChange && onViewChange('studio')}
              id="nav-btn-studio"
              title="Switch to Gesture Math Studio Recognition Preview"
            >
              <span className="nav-tab-icon" aria-hidden="true">✋</span>
              <span className="nav-tab-label">Gesture Studio</span>
            </button>
          </div>
        </nav>

        <div className="header-meta">
          <span className="app-status-badge" title="AeroSolve Platform Ready">
            <span className="status-dot-active" aria-hidden="true"></span>
            <span className="status-badge-text">v7.2 Ready</span>
          </span>
        </div>
      </div>
    </header>
  );
}
