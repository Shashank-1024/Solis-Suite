import Badge from './Badge.jsx'

function scoreColor(score) {
  if (score >= 80) return 'var(--accent-green)'
  if (score >= 60) return 'var(--accent-blue)'
  if (score >= 40) return 'var(--warning)'
  return 'var(--error)'
}

export default function VerdictSummary({ data }) {
  const { overall_score, summary, detected_language } = data
  const color = scoreColor(overall_score)

  return (
    <div className="card" style={{ position: 'relative' }}>
      <div style={{ position: 'absolute', top: '1.5rem', right: '1.5rem' }}>
        <Badge variant="info">{detected_language}</Badge>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.5rem', marginBottom: '1rem' }}>
        <span style={{ fontSize: '3.5rem', fontWeight: 700, lineHeight: 1, color }}>
          {overall_score}
        </span>
        <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '0.5rem' }}>
          / 100 overall score
        </span>
      </div>

      <p style={{ fontSize: '1.0625rem', lineHeight: 1.65, margin: 0, color: 'var(--text-primary)' }}>
        {summary}
      </p>
    </div>
  )
}
