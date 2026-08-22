const STATUS_ICON = {
  done:    { icon: '✓', color: 'var(--success)' },
  partial: { icon: '◐', color: 'var(--warning)' },
  missing: { icon: '✗', color: 'var(--error)'   },
}

export default function RequirementBreakdown({ items }) {
  const allDone = items.every(i => i.status === 'done')

  return (
    <div className="card">
      <h2 style={{ margin: '0 0 1rem', fontSize: '1rem', fontWeight: 600 }}>
        Requirement Check
      </h2>

      {allDone && (
        <p style={{ color: 'var(--success)', fontSize: '0.875rem', fontWeight: 500, margin: '0 0 1rem' }}>
          ✓ All requirements appear to be met
        </p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}>
        {items.map((item, i) => {
          const s = STATUS_ICON[item.status] || STATUS_ICON.missing
          return (
            <div key={i} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
              <span style={{ color: s.color, fontWeight: 700, fontSize: '1.0625rem', lineHeight: 1.4, flexShrink: 0 }}>
                {s.icon}
              </span>
              <div>
                <p style={{ margin: 0, fontWeight: 500, fontSize: '0.9375rem' }}>{item.requirement}</p>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                  {item.note}
                </p>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
