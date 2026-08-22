import { useEffect, useState } from 'react'
import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts'
import api from '../api.js'

const COLORS = { veritas: '#2DD4A7', optima: '#8B5CF6' }

function RingSkeleton() {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', padding: '1.5rem 0' }}>
      <div
        style={{
          width: '160px',
          height: '160px',
          borderRadius: '50%',
          background: 'var(--bg-tertiary)',
          animation: 'solis-pulse 1.4s ease-in-out infinite',
        }}
      />
    </div>
  )
}

export default function UsageRing() {
  const [breakdown, setBreakdown] = useState(null)

  useEffect(() => {
    api.get('/api/usage/breakdown')
      .then(res => setBreakdown(res.data))
      .catch(() => setBreakdown({ veritas: 0, optima: 0 }))
  }, [])

  if (breakdown === null) {
    return <RingSkeleton />
  }

  const total = breakdown.veritas + breakdown.optima

  if (total === 0) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '200px', textAlign: 'center' }}>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: 0, maxWidth: '220px', lineHeight: 1.5 }}>
          No API calls yet — verify some code to see your activity here.
        </p>
      </div>
    )
  }

  const data = [
    { key: 'veritas', name: 'Veritas', value: breakdown.veritas },
    { key: 'optima', name: 'Optima', value: breakdown.optima },
  ]

  return (
    <div>
      <div style={{ position: 'relative', width: '100%', height: '200px' }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius="65%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map(entry => (
                <Cell key={entry.key} fill={COLORS[entry.key]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            textAlign: 'center',
            pointerEvents: 'none',
          }}
        >
          <div style={{ fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--text-primary)' }}>
            {total}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Total API calls</div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1rem' }}>
        {data.map(entry => (
          <div key={entry.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.875rem' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: COLORS[entry.key], flexShrink: 0 }} />
              {entry.name}
            </span>
            <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{entry.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
