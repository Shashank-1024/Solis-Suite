import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import axios from 'axios'
import StatCard from '../components/StatCard'
import ProjectCard from '../components/ProjectCard'
import Badge from '../components/Badge'

const sectionCard = {
  background: 'var(--bg-secondary)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-lg)',
  boxShadow: 'var(--shadow-sm)',
  padding: 20,
}

const sectionHeading = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16,
}

const viewAllLink = {
  fontSize: '0.8rem', color: 'var(--accent-blue)', textDecoration: 'none', fontWeight: 500,
}

const compactRow = {
  display: 'flex', alignItems: 'center', gap: 10,
  padding: '8px 0', borderBottom: '1px solid var(--border)',
  fontSize: '0.82rem',
}

function SectionSkeleton({ rows = 3 }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{
          height: 28, borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-tertiary)', marginBottom: 8,
          animation: 'pulse 1.5s ease-in-out infinite',
        }} />
      ))}
    </>
  )
}

export default function Home() {
  const [projects, setProjects] = useState([])
  const [drift, setDrift]       = useState([])
  const [decisions, setDecisions] = useState([])
  const [loading, setLoading]   = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [projRes, driftRes, decRes] = await Promise.all([
        axios.get('/api/projects'),
        axios.get('/api/drift', { params: { resolved: 'false' } }),
        axios.get('/api/decisions'),
      ])
      setProjects(projRes.data.projects || [])
      setDrift(driftRes.data.events || [])
      setDecisions(decRes.data.decisions || [])
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  // Derived stats
  const totalDrift     = projects.reduce((s, p) => s + (p.drift_summary?.unresolved || 0), 0)
  const totalDecisions = projects.reduce((s, p) => s + (p.decisions_count || 0), 0)
  const avgCoverage    = projects.length
    ? Math.round(projects.reduce((s, p) => s + (p.spec_coverage || 0), 0) / projects.length)
    : 0

  // Recent 3 projects by last_loaded desc
  const recentProjects = [...projects]
    .sort((a, b) => (b.last_loaded || '').localeCompare(a.last_loaded || ''))
    .slice(0, 3)

  // Recent 3 unresolved drift events
  const recentDrift = drift.slice(0, 3)

  // Recent 3 decisions
  const recentDecisions = decisions.slice(0, 3)

  const sevVariant = (sev) => {
    const s = (sev || 'none').toLowerCase()
    return s === 'critical' ? 'critical' : s === 'warning' ? 'warning' : 'clean'
  }

  return (
    <div>
      <h1 style={{ margin: '0 0 24px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Dashboard
      </h1>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 32 }}>
        <StatCard number={loading ? '—' : projects.length} label="Total Projects" />
        <StatCard number={loading ? '—' : totalDrift} label="Unresolved Drift"
          color={!loading && totalDrift > 0 ? 'var(--error)' : undefined} />
        <StatCard number={loading ? '—' : totalDecisions} label="Total Decisions" color="var(--accent-purple)" />
        <StatCard number={loading ? '—' : `${avgCoverage}%`} label="Avg Spec Coverage" color="var(--accent-blue)" />
      </div>

      {/* Recent Activity */}
      <div style={{ marginBottom: 32 }}>
        <div style={sectionHeading}>
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            Recent Activity
          </h2>
          <Link to="/projects" style={viewAllLink}>View all projects →</Link>
        </div>

        {loading ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
            {[1, 2, 3].map(i => (
              <div key={i} style={{
                height: 160, borderRadius: 'var(--radius-lg)',
                background: 'var(--bg-secondary)', border: '1px solid var(--border)',
                animation: 'pulse 1.5s ease-in-out infinite',
              }} />
            ))}
          </div>
        ) : recentProjects.length === 0 ? (
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            No projects yet. <Link to="/projects" style={{ color: 'var(--accent-blue)' }}>Register one →</Link>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
            {recentProjects.map(p => <ProjectCard key={p.name} project={p} />)}
          </div>
        )}
      </div>

      {/* Bottom two columns */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>

        {/* Recent Drift Events */}
        <div style={sectionCard}>
          <div style={sectionHeading}>
            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Recent Drift Events
            </h3>
            <Link to="/drift" style={viewAllLink}>View all →</Link>
          </div>

          {loading ? <SectionSkeleton /> : recentDrift.length === 0 ? (
            <div style={{ fontSize: '0.85rem', color: 'var(--success)', padding: '8px 0' }}>
              ✓ No unresolved drift
            </div>
          ) : (
            recentDrift.map((e, i) => {
              const sev = (e.severity || 'none').toLowerCase()
              const hash = (e.commit_hash || '').slice(0, 7)
              const date = (e.timestamp || '').slice(0, 10)
              return (
                <div key={i} style={{ ...compactRow, borderBottom: i < recentDrift.length - 1 ? '1px solid var(--border)' : 'none' }}>
                  <Badge value={sev === 'none' ? 'clean' : sev} variant={sevVariant(sev)} />
                  <span style={{ color: 'var(--accent-blue)', fontWeight: 500, flex: '0 0 auto' }}>{e.project}</span>
                  {hash && <span style={{ fontFamily: 'monospace', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>{hash}</span>}
                  <span style={{ color: 'var(--text-secondary)', marginLeft: 'auto', whiteSpace: 'nowrap' }}>{date}</span>
                </div>
              )
            })
          )}
        </div>

        {/* Recent Decisions */}
        <div style={sectionCard}>
          <div style={sectionHeading}>
            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Recent Decisions
            </h3>
            <Link to="/decisions" style={viewAllLink}>View all →</Link>
          </div>

          {loading ? <SectionSkeleton /> : recentDecisions.length === 0 ? (
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', padding: '8px 0' }}>
              No decisions logged yet.
            </div>
          ) : (
            recentDecisions.map((d, i) => (
              <div key={i} style={{ ...compactRow, borderBottom: i < recentDecisions.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <span style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap', flex: '0 0 auto' }}>{d.date}</span>
                <Badge value={d.project} variant="info" />
                <span style={{
                  color: 'var(--text-primary)', overflow: 'hidden',
                  textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
                }}>{d.decision}</span>
              </div>
            ))
          )}
        </div>

      </div>
    </div>
  )
}
