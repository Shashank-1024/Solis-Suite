import { useState, useEffect } from 'react'
import axios from 'axios'
import DriftTimeline from '../components/DriftTimeline'

const selStyle = {
  background: 'var(--bg-secondary)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-md)',
  color: 'var(--text-primary)',
  padding: '7px 12px',
  fontSize: '0.875rem',
  cursor: 'pointer',
  outline: 'none',
}

export default function DriftHistory() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [projects, setProjects] = useState([])
  const [filters, setFilters] = useState({ project: '', severity: '', resolved: '' })

  const load = async (f) => {
    setLoading(true)
    try {
      const params = {}
      if (f.project)  params.project  = f.project
      if (f.severity) params.severity = f.severity
      if (f.resolved !== '') params.resolved = f.resolved
      const [driftRes, projRes] = await Promise.all([
        axios.get('/api/drift', { params }),
        axios.get('/api/projects'),
      ])
      setEvents(driftRes.data.events || [])
      setProjects(projRes.data.projects || [])
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  useEffect(() => { load(filters) }, [])

  const applyFilter = (key, value) => {
    const next = { ...filters, [key]: value }
    setFilters(next)
    load(next)
  }

  return (
    <div>
      <h1 style={{ margin: '0 0 24px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Drift History
      </h1>

      <div style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap' }}>
        <select value={filters.project} onChange={e => applyFilter('project', e.target.value)} style={selStyle}>
          <option value="">All projects</option>
          {projects.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
        <select value={filters.severity} onChange={e => applyFilter('severity', e.target.value)} style={selStyle}>
          <option value="">All severities</option>
          <option value="critical">Critical</option>
          <option value="warning">Warning</option>
          <option value="none">Clean</option>
        </select>
        <select value={filters.resolved} onChange={e => applyFilter('resolved', e.target.value)} style={selStyle}>
          <option value="">All statuses</option>
          <option value="false">Unresolved</option>
          <option value="true">Resolved</option>
        </select>
        <span style={{ alignSelf: 'center', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          {events.length} event{events.length !== 1 ? 's' : ''}
        </span>
      </div>

      {loading
        ? <div style={{ color: 'var(--text-secondary)', padding: 40 }}>Loading…</div>
        : <DriftTimeline events={events} onRefresh={() => load(filters)} />
      }
    </div>
  )
}
