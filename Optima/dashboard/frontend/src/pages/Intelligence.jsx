import { useState, useEffect, useCallback } from 'react'
import axios from 'axios'
import Toast from '../components/Toast'

const SCORE_COLOR = (score) => {
  if (score >= 80) return 'var(--success)'
  if (score >= 60) return 'var(--accent-blue)'
  if (score >= 40) return 'var(--warning)'
  return 'var(--error)'
}

const BADGE_STYLE = (grade) => {
  const colors = {
    Excellent:    { bg: 'rgba(52,196,140,0.15)',  color: 'var(--success)' },
    Good:         { bg: 'rgba(91,141,239,0.15)',  color: 'var(--accent-blue)' },
    'Needs Work': { bg: 'rgba(240,168,66,0.15)',  color: 'var(--warning)' },
    Poor:         { bg: 'rgba(232,93,117,0.15)',  color: 'var(--error)' },
  }
  const c = colors[grade] || colors['Needs Work']
  return {
    display: 'inline-block',
    padding: '3px 10px',
    borderRadius: 'var(--radius-sm)',
    fontSize: '0.75rem',
    fontWeight: 600,
    background: c.bg,
    color: c.color,
  }
}

function CircleScore({ score }) {
  const color = SCORE_COLOR(score)
  const deg   = Math.round(score * 3.6)
  return (
    <div style={{
      width: 120, height: 120, borderRadius: '50%',
      background: `conic-gradient(${color} ${deg}deg, var(--bg-tertiary) 0deg)`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      flexShrink: 0,
    }}>
      <div style={{
        width: 84, height: 84, borderRadius: '50%',
        background: 'var(--bg-secondary)',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
      }}>
        <span style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1 }}>
          {score}
        </span>
        <span style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', fontWeight: 500 }}>/100</span>
      </div>
    </div>
  )
}

function ProgressBar({ label, value, max = 20 }) {
  const pct  = Math.round((value / max) * 100)
  const color = SCORE_COLOR(Math.round((value / max) * 100))
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
        <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>{label}</span>
        <span style={{ fontSize: '0.8rem', color: 'var(--text-primary)', fontWeight: 600 }}>
          {value}/{max}
        </span>
      </div>
      <div style={{
        height: 6, borderRadius: 3,
        background: 'var(--bg-tertiary)', overflow: 'hidden',
      }}>
        <div style={{
          height: '100%', width: `${pct}%`,
          background: color,
          borderRadius: 3, transition: 'width 0.6s ease',
        }} />
      </div>
    </div>
  )
}

function ConflictItem({ item }) {
  const icons = { conflict: '!', warning: '?', info: 'i' }
  const colors = {
    conflict: 'var(--error)',
    warning:  'var(--warning)',
    info:     'var(--text-secondary)',
  }
  return (
    <div style={{
      display: 'flex', gap: 10, alignItems: 'flex-start',
      padding: '8px 12px', marginBottom: 6,
      background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-sm)',
      borderLeft: `3px solid ${colors[item.type] || colors.info}`,
    }}>
      <span style={{
        width: 18, height: 18, borderRadius: '50%',
        background: colors[item.type] || colors.info,
        color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '0.65rem', fontWeight: 700, flexShrink: 0, marginTop: 1,
      }}>
        {icons[item.type] || 'i'}
      </span>
      <span style={{ fontSize: '0.8rem', color: 'var(--text-primary)', lineHeight: 1.5 }}>
        {item.message}
      </span>
    </div>
  )
}

export default function Intelligence() {
  const [projects, setProjects]       = useState([])
  const [selected, setSelected]       = useState('')
  const [data, setData]               = useState(null)
  const [suggestions, setSuggestions] = useState([])
  const [loading, setLoading]         = useState(false)
  const [scanning, setScanning]       = useState(false)
  const [toast, setToast]             = useState(null)
  const [fetchError, setFetchError]   = useState(null)

  useEffect(() => {
    axios.get('/api/projects').then(r => {
      const names = (r.data.projects || []).map(p => p.name)
      setProjects(names)
      if (names.length > 0) setSelected(prev => prev || names[0])
    }).catch(() => {})
  }, [])

  const loadIntelligence = useCallback(async (name) => {
    if (!name) return
    setLoading(true)
    setData(null)
    setSuggestions([])
    setFetchError(null)
    try {
      const r = await axios.get(`/api/intelligence/${encodeURIComponent(name)}`)
      setData(r.data)
    } catch (e) {
      const msg = e.response?.data?.detail || e.message
      setFetchError(msg)
      setToast({ message: 'Error: ' + msg, type: 'error' })
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (selected) loadIntelligence(selected)
  }, [selected, loadIntelligence])

  const runScan = async () => {
    if (!selected) return
    setScanning(true)
    setSuggestions([])
    try {
      const r = await axios.get(`/api/intelligence/${encodeURIComponent(selected)}/suggest`)
      setSuggestions(r.data.suggestions || [])
      if ((r.data.suggestions || []).length === 0) {
        setToast({ message: 'No new constraint suggestions found.', type: 'success' })
      }
    } catch (e) {
      setToast({ message: 'Scan failed: ' + (e.response?.data?.detail || e.message), type: 'error' })
    }
    setScanning(false)
  }

  const addToSpec = async (section, rule) => {
    try {
      await axios.post(`/api/projects/${encodeURIComponent(selected)}/spec`, {
        section, content: rule, mode: 'append',
      })
      setToast({ message: 'Added to spec!', type: 'success' })
    } catch (e) {
      setToast({ message: 'Error: ' + (e.response?.data?.detail || e.message), type: 'error' })
    }
  }

  const card = {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-lg)',
    padding: 24,
    marginBottom: 24,
    boxShadow: 'var(--shadow-sm)',
  }

  return (
    <div style={{ maxWidth: 860 }}>
      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ margin: '0 0 6px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
          Spec Intelligence
        </h1>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
          Analyse spec coverage, detect conflicts, and discover missing constraints.
        </p>
      </div>

      {/* Project selector */}
      <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 12 }}>
        <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 500, whiteSpace: 'nowrap' }}>
          Project
        </label>
        <select
          value={selected}
          onChange={e => setSelected(e.target.value)}
          style={{
            background: 'var(--bg-secondary)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)', color: 'var(--text-primary)',
            padding: '8px 12px', fontSize: '0.875rem', cursor: 'pointer',
            minWidth: 200, outline: 'none',
          }}
        >
          {projects.length === 0 && <option value="">No projects registered</option>}
          {projects.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <button
          onClick={() => loadIntelligence(selected)}
          disabled={loading || !selected}
          style={{
            padding: '8px 16px', border: 'none',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-tertiary)', color: 'var(--text-primary)',
            cursor: loading ? 'not-allowed' : 'pointer',
            fontSize: '0.8rem', fontWeight: 500, opacity: loading ? 0.6 : 1,
          }}
        >
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {loading && (
        <div style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', padding: '40px 0', textAlign: 'center' }}>
          Analysing spec…
        </div>
      )}

      {data && !loading && (
        <>
          {/* Health score card */}
          <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 28 }}>
            <CircleScore score={data.coverage_score} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Spec Health
                </h2>
                <span style={BADGE_STYLE(data.spec_health)}>{data.spec_health}</span>
              </div>
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                Coverage across required tech, prohibited tech, sections, features, and conventions.
                <br />
                {data.suggestions_count > 0 && (
                  <span style={{ color: 'var(--warning)' }}>
                    {data.suggestions_count} unwritten constraint(s) detected.
                  </span>
                )}
                {data.suggestions_count === 0 && (
                  <span style={{ color: 'var(--success)' }}>All detected patterns are in spec.</span>
                )}
              </p>
            </div>
          </div>

          {/* Coverage breakdown */}
          <div style={card}>
            <h3 style={{ margin: '0 0 18px', fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Coverage Breakdown
            </h3>
            <ProgressBar label="Required tech present"   value={data.coverage_breakdown.required_tech} />
            <ProgressBar label="Prohibited tech absent"  value={data.coverage_breakdown.prohibited_absent} />
            <ProgressBar label="Spec sections complete"  value={data.coverage_breakdown.sections_complete} />
            <ProgressBar label="In-scope features found" value={data.coverage_breakdown.features_present} />
            <ProgressBar label="Conventions followed"    value={data.coverage_breakdown.conventions_followed} />
          </div>

          {/* Conflicts */}
          <div style={card}>
            <h3 style={{ margin: '0 0 14px', fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              Conflicts & Gaps
              {data.conflicts.length > 0 && (
                <span style={{
                  marginLeft: 10, fontSize: '0.75rem', fontWeight: 700,
                  background: 'rgba(232,93,117,0.15)', color: 'var(--error)',
                  padding: '2px 8px', borderRadius: 'var(--radius-sm)',
                }}>
                  {data.conflicts.length}
                </span>
              )}
            </h3>
            {data.conflicts.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--success)' }}>
                No conflicts detected. Spec is internally consistent.
              </p>
            ) : (
              data.conflicts.map((c, i) => <ConflictItem key={i} item={c} />)
            )}
          </div>

          {/* Suggestions */}
          <div style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                Constraint Suggestions
              </h3>
              <button
                onClick={runScan}
                disabled={scanning}
                style={{
                  padding: '7px 16px', border: 'none',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--accent-gradient)',
                  color: '#fff', cursor: scanning ? 'not-allowed' : 'pointer',
                  fontSize: '0.8rem', fontWeight: 600,
                  opacity: scanning ? 0.7 : 1,
                }}
              >
                {scanning ? 'Scanning…' : 'Run Analysis'}
              </button>
            </div>

            {suggestions.length === 0 && !scanning && (
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Click "Run Analysis" to scan codebase patterns and suggest missing spec constraints.
              </p>
            )}

            {suggestions.map((s, i) => (
              <div key={i} style={{
                background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)',
                padding: '12px 16px', marginBottom: 10,
                border: '1px solid var(--border)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                      {s.rule}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {s.context}
                    </div>
                    <div style={{
                      display: 'inline-block', marginTop: 6,
                      fontSize: '0.7rem', color: 'var(--accent-blue)',
                      background: 'rgba(91,141,239,0.1)', borderRadius: 'var(--radius-sm)',
                      padding: '2px 8px', fontFamily: 'monospace',
                    }}>
                      {s.add_section}
                    </div>
                  </div>
                  <button
                    onClick={() => addToSpec(s.add_section, s.rule)}
                    style={{
                      padding: '5px 12px', border: '1px solid var(--border)',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-secondary)', color: 'var(--text-primary)',
                      cursor: 'pointer', fontSize: '0.75rem', fontWeight: 500,
                      whiteSpace: 'nowrap', flexShrink: 0,
                    }}
                  >
                    Add to Spec
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {!loading && !data && !selected && (
        <div style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', padding: '40px 0', textAlign: 'center' }}>
          Select a project to view spec intelligence.
        </div>
      )}

      {!loading && !data && selected && fetchError && (
        <div style={{ color: 'var(--error)', fontSize: '0.875rem', padding: '40px 0', textAlign: 'center' }}>
          Failed to load intelligence data: {fetchError}
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onDismiss={() => setToast(null)} />}
    </div>
  )
}
