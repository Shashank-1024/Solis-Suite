export default function CompletenessCheck({ issues }) {
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Completeness Check</h2>
        {issues.length > 0 && (
          <span
            style={{
              background: 'rgba(240,168,66,0.15)',
              color: 'var(--warning)',
              fontSize: '0.75rem',
              fontWeight: 600,
              padding: '1px 8px',
              borderRadius: '999px',
            }}
          >
            {issues.length}
          </span>
        )}
      </div>

      {issues.length === 0 ? (
        <p style={{ margin: 0, color: 'var(--success)', fontWeight: 500, fontSize: '0.9375rem' }}>
          ✓ No incomplete sections found
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {issues.map((issue, i) => (
            <div key={i}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
                <span style={{ fontFamily: 'monospace', fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                  {issue.location}
                </span>
                <span style={{ fontWeight: 600, fontSize: '0.9375rem' }}>{issue.issue}</span>
              </div>
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {issue.detail}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
