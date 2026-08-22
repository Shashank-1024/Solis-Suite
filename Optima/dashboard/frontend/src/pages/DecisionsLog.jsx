import { useState, useEffect } from 'react'
import axios from 'axios'
import Badge from '../components/Badge'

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

export default function DecisionsLog() {
  const [decisions, setDecisions] = useState([])
  const [loading, setLoading] = useState(true)
  const [project, setProject] = useState('')
  const [projects, setProjects] = useState([])
  const [sortKey, setSortKey] = useState('date')
  const [sortDir, setSortDir] = useState('desc')

  useEffect(() => {
    const load = async () => {
      setLoading(true)
      try {
        const params = project ? { project } : {}
        const [decRes, projRes] = await Promise.all([
          axios.get('/api/decisions', { params }),
          axios.get('/api/projects'),
        ])
        setDecisions(decRes.data.decisions || [])
        setProjects(projRes.data.projects || [])
      } catch (e) {
        console.error(e)
      }
      setLoading(false)
    }
    load()
  }, [project])

  const sorted = [...decisions].sort((a, b) => {
    const va = String(a[sortKey] || '')
    const vb = String(b[sortKey] || '')
    return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va)
  })

  const toggleSort = (key) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDir('desc') }
  }

  const thStyle = (key) => ({
    padding: '10px 16px', textAlign: 'left', fontSize: '0.8rem', fontWeight: 600,
    color: sortKey === key ? 'var(--accent-blue)' : 'var(--text-secondary)',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer', userSelect: 'none',
    background: 'var(--bg-tertiary)',
    whiteSpace: 'nowrap',
  })

  const arrow = (key) => sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  return (
    <div>
      <h1 style={{ margin: '0 0 24px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Decisions Log
      </h1>

      <div style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={project} onChange={e => setProject(e.target.value)} style={selStyle}>
          <option value="">All projects</option>
          {projects.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
        <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          {sorted.length} decision{sorted.length !== 1 ? 's' : ''}
        </span>
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-secondary)', padding: 40 }}>Loading…</div>
      ) : (
        <div style={{
          background: 'var(--bg-secondary)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)', overflow: 'hidden',
        }}>
          {sorted.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
              No decisions found.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle('date')}       onClick={() => toggleSort('date')}>Date{arrow('date')}</th>
                  <th style={thStyle('project')}    onClick={() => toggleSort('project')}>Project{arrow('project')}</th>
                  <th style={thStyle('decision')}   onClick={() => toggleSort('decision')}>Decision{arrow('decision')}</th>
                  <th style={{ ...thStyle('reason'), cursor: 'default' }}>Reason</th>
                  <th style={thStyle('made_by')}    onClick={() => toggleSort('made_by')}>Made By{arrow('made_by')}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((d, i) => (
                  <tr key={i} style={{
                    background: i % 2 === 1 ? 'var(--bg-tertiary)' : 'transparent',
                    borderBottom: '1px solid var(--border)',
                  }}>
                    <td style={{ padding: '10px 16px', fontSize: '0.8rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{d.date}</td>
                    <td style={{ padding: '10px 16px' }}><Badge value={d.project} variant="info" /></td>
                    <td style={{ padding: '10px 16px', fontSize: '0.85rem', color: 'var(--text-primary)' }}>{d.decision}</td>
                    <td style={{ padding: '10px 16px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{d.reason}</td>
                    <td style={{ padding: '10px 16px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{d.made_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
