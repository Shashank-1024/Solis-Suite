import { useState, useEffect } from 'react'
import axios from 'axios'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  LineChart, Line,
} from 'recharts'
import StatCard from '../components/StatCard'

const tooltipStyle = {
  background: 'var(--bg-secondary)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-md)',
  color: 'var(--text-primary)',
  fontSize: '0.8rem',
}

function ChartCard({ title, children }) {
  return (
    <div style={{
      background: 'var(--bg-secondary)', border: '1px solid var(--border)',
      borderRadius: 'var(--radius-lg)', padding: 20,
    }}>
      <h3 style={{ margin: '0 0 16px', fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
        {title}
      </h3>
      {children}
    </div>
  )
}

export default function Analytics() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    axios.get('/api/analytics')
      .then(r => setData(r.data))
      .catch(e => console.error(e))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div style={{ color: 'var(--text-secondary)', padding: 40 }}>Loading…</div>
  if (!data)   return <div style={{ color: 'var(--error)', padding: 40 }}>Failed to load analytics.</div>

  const coverageData   = Object.entries(data.spec_coverage_by_project || {}).map(([name, pct]) => ({ name, pct }))
  const decisionsData  = Object.entries(data.decisions_by_project || {}).map(([name, count]) => ({ name, count }))
  const driftData      = data.drift_events_by_week || []
  const violationsData = data.most_violated_constraints || []

  const avgCoverage = coverageData.length
    ? Math.round(coverageData.reduce((s, d) => s + d.pct, 0) / coverageData.length)
    : 0

  const axisStyle = { fill: 'var(--text-secondary)', fontSize: 12 }

  return (
    <div>
      <h1 style={{ margin: '0 0 24px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Analytics
      </h1>

      {/* Summary stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 32 }}>
        <StatCard number={data.total_projects} label="Projects" />
        <StatCard number={data.total_drift_events} label="Drift Events"
          color={data.total_drift_events > 0 ? 'var(--warning)' : undefined} />
        <StatCard number={data.total_decisions} label="Decisions" color="var(--accent-purple)" />
        <StatCard number={`${avgCoverage}%`} label="Avg Coverage" color="var(--accent-blue)" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
        <ChartCard title="Spec Coverage by Project">
          {coverageData.length === 0
            ? <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', textAlign: 'center', padding: 32 }}>No data</div>
            : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={coverageData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <XAxis dataKey="name" tick={axisStyle} />
                  <YAxis tick={axisStyle} domain={[0, 100]} unit="%" />
                  <Tooltip contentStyle={tooltipStyle} formatter={v => [`${v}%`, 'Coverage']} />
                  <Bar dataKey="pct" fill="#5B8DEF" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )
          }
        </ChartCard>

        <ChartCard title="Drift Events by Week">
          {driftData.length === 0
            ? <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', textAlign: 'center', padding: 32 }}>No drift events yet</div>
            : (
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={driftData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <XAxis dataKey="week" tick={{ ...axisStyle, fontSize: 11 }} />
                  <YAxis tick={axisStyle} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line type="monotone" dataKey="count" stroke="#8B5CF6" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            )
          }
        </ChartCard>

        <ChartCard title="Decisions by Project">
          {decisionsData.length === 0
            ? <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', textAlign: 'center', padding: 32 }}>No data</div>
            : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={decisionsData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <XAxis dataKey="name" tick={axisStyle} />
                  <YAxis tick={axisStyle} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="count" fill="#34C48C" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )
          }
        </ChartCard>

        <ChartCard title="Most Violated Constraints">
          {violationsData.length === 0
            ? <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', textAlign: 'center', padding: 32 }}>
                No constraint violations recorded
              </div>
            : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={violationsData} layout="vertical" margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
                  <XAxis type="number" tick={axisStyle} />
                  <YAxis dataKey="rule" type="category" width={130} tick={{ ...axisStyle, fontSize: 11 }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="count" fill="#E85D75" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )
          }
        </ChartCard>
      </div>
    </div>
  )
}
