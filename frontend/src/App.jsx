import React, { useState } from 'react';
import Header from './components/Header';
import BackendStatus from './components/BackendStatus';
import CameraPreview from './components/CameraPreview';
import './App.css';

const CURRENT_YEAR = new Date().getFullYear();

/**
 * Main App Component for AeroSolve (F2: App Shell & Navigation Foundation)
 * Provides the application shell, view switching between Workspace and Air-Writing Lab,
 * and maintains continuous tracking and mathematical session state across views.
 */
export default function App() {
  const [activeView, setActiveView] = useState('workspace'); // 'workspace' | 'lab' | 'studio'
  const [showBackendDetails, setShowBackendDetails] = useState(false);

  return (
    <div className={`aerosolve-app view-${activeView}`}>
      <Header activeView={activeView} onViewChange={setActiveView} />

      <main className="main-content">
        <div className="content-container">
          {/* Compact Air-Writing Lab Header & Collapsible Backend Status (visible in Lab view) */}
          {activeView === 'lab' && (
            <div className="lab-intro-banner lab-intro-compact" id="lab-intro-banner">
              <div className="lab-intro-header">
                <div className="lab-title-group">
                  <span className="lab-icon" aria-hidden="true">🔬</span>
                  <div className="lab-title-row">
                    <h2 className="lab-title">Air-Writing Lab</h2>
                    <span className="lab-subtitle-inline">Models, Dataset Studio, Tracking HUD &amp; Stroke Inspector</span>
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn-lab-backend-toggle ${showBackendDetails ? 'active' : ''}`}
                  onClick={() => setShowBackendDetails((prev) => !prev)}
                  aria-expanded={showBackendDetails}
                  id="btn-toggle-backend-details"
                  title="Toggle detailed backend connection status and troubleshooting"
                >
                  <span>Backend Status</span>
                  <span>{showBackendDetails ? '▲' : '▼'}</span>
                </button>
              </div>
              {showBackendDetails && (
                <div className="lab-backend-drawer" id="lab-backend-drawer">
                  <BackendStatus />
                </div>
              )}
            </div>
          )}

          {/* Core Camera, Gesture Tracking & Mathematical Workspace (persisted across views) */}
          <CameraPreview activeView={activeView} />
        </div>
      </main>

      <footer className="app-footer">
        <div className="footer-container">
          <p className="footer-copy">
            <strong>AeroSolve</strong> &copy; {CURRENT_YEAR} — AI-Powered Air-Writing Mathematics Learning.
          </p>
          <div className="footer-links">
            <span className="footer-tag">Python 3.15 + FastAPI</span>
            <span className="footer-tag">React 19 + Vite</span>
            <span className="footer-tag">MediaPipe Tasks Vision</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
