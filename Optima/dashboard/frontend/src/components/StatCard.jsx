export default function StatCard({ number, label, color }) {
  return (
    <div style={{
      background: 'var(--bg-secondary)',
      borderRadius: 'var(--radius-lg)',
      boxShadow: 'var(--shadow-sm)',
      padding: '20px',
      border: '1px solid var(--border)',
    }}>
      <div style={{ fontSize: '2rem', fontWeight: 700, color: color || 'var(--text-primary)' }}>
        {number}
      </div>
      <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', fontWeight: 500, marginTop: 4 }}>
        {label}
      </div>
    </div>
  )
}
