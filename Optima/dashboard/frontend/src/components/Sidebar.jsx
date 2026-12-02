import { useState, useEffect } from 'react'
import { NavLink, useMatch } from 'react-router-dom'
import axios from 'axios'

const IconDashboard = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
    <rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>
  </svg>
)

const IconProjects = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
  </svg>
)

const IconDrift = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
  </svg>
)

const IconDecisions = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    <polyline points="14 2 14 8 20 8"/>
    <line x1="16" y1="13" x2="8" y2="13"/>
    <line x1="16" y1="17" x2="8" y2="17"/>
  </svg>
)

const IconAnalytics = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="20" x2="18" y2="10"/>
    <line x1="12" y1="20" x2="12" y2="4"/>
    <line x1="6" y1="20" x2="6" y2="14"/>
  </svg>
)

const IconIntelligence = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/>
    <line x1="12" y1="8" x2="12" y2="12"/>
    <line x1="12" y1="16" x2="12.01" y2="16"/>
  </svg>
)

const IconCommands = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="4 17 10 11 4 5"/>
    <line x1="12" y1="19" x2="20" y2="19"/>
  </svg>
)

const IconSettings = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
  </svg>
)

export default function Sidebar() {
  const onProjectDetailPage = !!useMatch('/projects/:name')
  const [identity, setIdentity] = useState(null)
  const [version, setVersion] = useState(null)

  useEffect(() => {
    axios.get('/api/identity')
      .then(r => setIdentity(r.data))
      .catch(() => {})
    axios.get('/api/version')
      .then(r => setVersion(r.data.version))
      .catch(() => {})
  }, [])

  const linkStyle = (active) => ({
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '8px 12px',
    marginBottom: 2,
    borderRadius: 'var(--radius-md)',
    textDecoration: 'none',
    fontSize: '0.875rem',
    fontWeight: active ? 600 : 500,
    color: active ? 'var(--accent-blue)' : 'var(--text-secondary)',
    background: active ? 'var(--bg-tertiary)' : 'transparent',
    borderLeft: active ? '3px solid var(--accent-blue)' : '3px solid transparent',
    transition: 'all 0.15s',
  })

  return (
    <nav style={{
      position: 'fixed', top: 0, left: 0, bottom: 0, width: 220,
      background: 'var(--bg-secondary)',
      borderRight: '1px solid var(--border)',
      display: 'flex', flexDirection: 'column',
      zIndex: 50,
    }}>
      {/* Logo */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '24px 20px 20px 20px' }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="hexGradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#5B8DEF"/>
              <stop offset="100%" stopColor="#8B5CF6"/>
            </linearGradient>
          </defs>
          <path
            d="M12 2L20.66 7V17L12 22L3.34 17V7L12 2Z"
            fill="url(#hexGradient)"
            stroke="none"
          />
          <path
            d="M9 12l2 2 4-4"
            stroke="white"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
        <span style={{
          background: 'var(--accent-gradient)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          backgroundClip: 'text',
          fontWeight: 700,
          fontSize: '1.2rem',
          letterSpacing: '-0.02em',
        }}>Optima</span>
      </div>
      <div style={{ borderBottom: '1px solid var(--border)', marginBottom: 8 }} />

      {/* Nav */}
      <div style={{ flex: 1, padding: '8px 12px', overflowY: 'auto' }}>
        <NavLink to="/" end style={({ isActive }) => linkStyle(isActive)}>
          <IconDashboard /> Dashboard
        </NavLink>
        <NavLink
          to="/projects"
          end
          style={({ isActive }) => linkStyle(isActive || onProjectDetailPage)}
        >
          <IconProjects /> Projects
        </NavLink>
        <NavLink to="/drift" end style={({ isActive }) => linkStyle(isActive)}>
          <IconDrift /> Drift History
        </NavLink>
        <NavLink to="/decisions" end style={({ isActive }) => linkStyle(isActive)}>
          <IconDecisions /> Decisions
        </NavLink>
        <NavLink to="/analytics" end style={({ isActive }) => linkStyle(isActive)}>
          <IconAnalytics /> Analytics
        </NavLink>
        <NavLink to="/intelligence" end style={({ isActive }) => linkStyle(isActive)}>
          <IconIntelligence /> Intelligence
        </NavLink>
        <NavLink to="/commands" end style={({ isActive }) => linkStyle(isActive)}>
          <IconCommands /> Commands
        </NavLink>
      </div>

      {/* Bottom */}
      <div style={{ padding: '16px 16px 20px', borderTop: '1px solid var(--border)' }}>
        {identity?.name && (
          <div style={{
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
            paddingLeft: 12,
            marginBottom: 6,
          }}>
            Hi, {identity.name}
          </div>
        )}
        <NavLink to="/settings" end style={({ isActive }) => linkStyle(isActive)}>
          <IconSettings /> Settings
        </NavLink>
        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 4, paddingLeft: 12 }}>
          {version ? `v${version}` : ''}
        </div>
      </div>
    </nav>
  )
}
