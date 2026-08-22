import { Link } from 'react-router-dom'
import Badge from './Badge'

export default function ProjectCard({ project }) {
  const { name, status, description, spec_coverage, drift_summary, agent_sync, decisions_count } = project
  const allSynced = agent_sync && Object.values(agent_sync).every(Boolean)
  const unresolved = drift_summary?.unresolved || 0

  return (
    <Link to={`/projects/${encodeURIComponent(name)}`} style={{ textDecoration: 'none' }}>
      <div
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
          padding: '20px',
          cursor: 'pointer',
          transition: 'all 0.2s',
          height: '100%',
        }}
        onMouseEnter={e => {
          e.currentTarget.style.boxShadow = 'var(--shadow-md)'
          e.currentTarget.style.borderColor = 'rgba(91,141,239,0.4)'
        }}
        onMouseLeave={e => {
          e.currentTarget.style.boxShadow = 'var(--shadow-sm)'
          e.currentTarget.style.borderColor = 'var(--border)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>{name}</h3>
          <Badge value={status || 'unknown'} variant={status || 'info'} />
        </div>

        {description && (
          <p style={{ margin: '0 0 12px', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {description.length > 90 ? description.slice(0, 90) + '…' : description}
          </p>
        )}

        {/* Spec coverage bar */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Spec coverage</span>
            <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: 600 }}>{spec_coverage ?? 0}%</span>
          </div>
          <div style={{ height: 4, background: 'var(--bg-tertiary)', borderRadius: 2, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${spec_coverage ?? 0}%`, background: 'var(--accent-gradient)', borderRadius: 2 }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
          <span>{decisions_count ?? 0} decision{decisions_count !== 1 ? 's' : ''}</span>
          {unresolved > 0
            ? <span style={{ color: 'var(--error)' }}>⚠ {unresolved} unresolved</span>
            : <span style={{ color: 'var(--success)' }}>✓ drift clean</span>
          }
          <span style={{ color: allSynced ? 'var(--success)' : 'var(--warning)' }}>
            {allSynced ? '✓ agents synced' : '⚠ agents'}
          </span>
        </div>
      </div>
    </Link>
  )
}
