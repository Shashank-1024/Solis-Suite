import Badge from './Badge.jsx'

export default function DangerFlags({ flags }) {
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Safety Check</h2>
        {flags.length > 0 && (
          <span
            style={{
              background: 'rgba(232,93,117,0.15)',
              color: 'var(--error)',
              fontSize: '0.75rem',
              fontWeight: 600,
              padding: '1px 8px',
              borderRadius: '999px',
            }}
          >
            {flags.length}
          </span>
        )}
      </div>

      {flags.length === 0 ? (
        <p style={{ margin: 0, color: 'var(--success)', fontWeight: 500, fontSize: '0.9375rem' }}>
          ✓ No safety issues detected
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {flags.map((flag, i) => (
            <div
              key={i}
              style={{
                borderLeft: `3px solid ${flag.severity === 'critical' ? 'var(--error)' : flag.severity === 'warning' ? 'var(--warning)' : 'var(--accent-amber)'}`,
                paddingLeft: '1rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                <Badge variant={flag.severity}>{flag.severity}</Badge>
                <span
                  style={{
                    fontWeight: 600,
                    fontSize: flag.severity === 'critical' ? '1rem' : '0.9375rem',
                  }}
                >
                  {flag.issue}
                </span>
                <span
                  style={{
                    fontSize: '0.8125rem',
                    color: 'var(--text-secondary)',
                    fontFamily: 'monospace',
                  }}
                >
                  {flag.location}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {flag.detail}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
