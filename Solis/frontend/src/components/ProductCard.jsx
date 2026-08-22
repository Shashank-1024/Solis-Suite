export default function ProductCard({ name, gradientClass, tagline, features, span, onMouseEnter, onMouseLeave }) {
  return (
    <div
      className="card card-hover"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem',
        gridColumn: span ? `span ${span}` : undefined,
        gridRow: span ? `span ${span}` : undefined,
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div>
        <h3 className={gradientClass} style={{ fontSize: '1.75rem', fontWeight: 800, margin: '0 0 0.5rem', letterSpacing: '-0.02em' }}>
          {name}
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.6 }}>
          {tagline}
        </p>
      </div>

      <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        {features.map((f, i) => (
          <li key={i} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', fontSize: '0.875rem' }}>
            <span style={{ color: 'var(--success)', fontWeight: 700, flexShrink: 0 }}>✓</span>
            <span style={{ color: 'var(--text-primary)' }}>{f}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
