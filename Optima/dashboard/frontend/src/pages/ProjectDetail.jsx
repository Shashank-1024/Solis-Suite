import { useState, useEffect, useCallback } from 'react'
import { useParams, Link } from 'react-router-dom'
import axios from 'axios'
import Badge from '../components/Badge'
import SpecSection from '../components/SpecSection'
import DriftTimeline from '../components/DriftTimeline'
import SpecEditor from './SpecEditor'

const TABS = ['Spec', 'Drift', 'Decisions', 'Agents']

const TH = ({ children, onClick, active }) => (
  <th onClick={onClick} style={{
    padding: '10px 16px', textAlign: 'left',
    fontSize: '0.8rem', fontWeight: 600,
    color: active ? 'var(--accent-blue)' : 'var(--text-secondary)',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-tertiary)',
    cursor: onClick ? 'pointer' : 'default',
    userSelect: 'none',
    whiteSpace: 'nowrap',
  }}>{children}</th>
)

const TD = ({ children, mono }) => (
  <td style={{
    padding: '10px 16px', fontSize: '0.85rem',
    color: 'var(--text-primary)',
    fontFamily: mono ? 'monospace' : undefined,
  }}>{children}</td>
)

export default function ProjectDetail() {
  const { name } = useParams()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('Spec')
  const [editor, setEditor] = useState(null)
  const [syncing, setSyncing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await axios.get(`/api/projects/${encodeURIComponent(name)}`)
      setData(res.data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [name])

  useEffect(() => { load() }, [load])

  if (loading) return <div style={{ color: 'var(--text-secondary)', padding: 40 }}>Loading…</div>
  if (!data) return <div style={{ color: 'var(--error)', padding: 40 }}>Project not found.</div>

  const raw = data.raw || {}
  const tech = raw.tech_stack || {}
  const arch = raw.architecture || {}
  const features = raw.features || {}
  const conv = raw.conventions || {}
  const goals = raw.goals || {}

  const syncAll = async () => {
    setSyncing(true)
    try {
      await axios.post(`/api/projects/${encodeURIComponent(name)}/sync-agents`)
      await load()
    } catch (e) {
      console.error(e)
    }
    setSyncing(false)
  }

  const stripList = (val) => {
    if (!val) return []
    if (Array.isArray(val)) return val.filter(Boolean)
    if (typeof val === 'string') return [val]
    return []
  }

  const agentRows = [
    { key: 'cursorrules', label: '.cursorrules' },
    { key: 'agents_md', label: 'AGENTS.md' },
    { key: 'claude_md', label: 'CLAUDE.md' },
    { key: 'antigravity', label: '.antigravity' },
  ]

  return (
    <div>
      {/* Breadcrumb */}
      <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: 16 }}>
        <Link to="/" style={{ color: 'var(--text-secondary)', textDecoration: 'none' }}>Dashboard</Link>
        <span style={{ margin: '0 6px' }}>›</span>
        <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{name}</span>
      </div>

      {/* Header */}
      <div style={{
        background: 'var(--bg-secondary)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)', padding: 24, marginBottom: 24,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 }}>
              <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>{name}</h1>
              <Badge value={data.status || 'unknown'} variant={data.status || 'info'} />
            </div>
            {data.description && (
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem', maxWidth: 480 }}>
                {data.description}
              </p>
            )}
          </div>
          <div style={{ textAlign: 'right', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.8 }}>
            <div>Coverage: <strong style={{ color: 'var(--accent-blue)' }}>{data.spec_coverage}%</strong></div>
            <div>{data.decisions_count} decisions</div>
            <div>Format: {data.spec_format}</div>
            {data.last_loaded && <div>Loaded: {data.last_loaded}</div>}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', marginBottom: 24 }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: '10px 20px', background: 'transparent', border: 'none',
            cursor: 'pointer', fontSize: '0.9rem',
            fontWeight: tab === t ? 600 : 500,
            color: tab === t ? 'var(--accent-blue)' : 'var(--text-secondary)',
            borderBottom: tab === t ? '2px solid var(--accent-blue)' : '2px solid transparent',
            marginBottom: -1, transition: 'all 0.15s',
          }}>{t}</button>
        ))}
      </div>

      {/* Spec */}
      {tab === 'Spec' && (
        <div>
          {stripList(goals.primary).length > 0 && (
            <SpecSection title="Goals" items={stripList(goals.primary)}
              onEdit={() => setEditor({ section: 'goals.primary', currentItems: stripList(goals.primary) })} />
          )}
          <SpecSection title="Tech Stack — Required" items={stripList(tech.required)} type="required"
            onEdit={() => setEditor({ section: 'tech_stack.required', currentItems: stripList(tech.required) })} />
          <SpecSection title="Tech Stack — Prohibited" items={stripList(tech.prohibited)} type="prohibited"
            onEdit={() => setEditor({ section: 'tech_stack.prohibited', currentItems: stripList(tech.prohibited) })} />
          <SpecSection title="Architecture Constraints" items={stripList(arch.constraints)}
            onEdit={() => setEditor({ section: 'architecture.constraints', currentItems: stripList(arch.constraints) })} />
          <SpecSection title="Features — In Scope" items={stripList(features.in_scope)}
            onEdit={() => setEditor({ section: 'features.in_scope', currentItems: stripList(features.in_scope) })} />
          <SpecSection title="Features — Out of Scope" items={stripList(features.out_of_scope)}
            onEdit={() => setEditor({ section: 'features.out_of_scope', currentItems: stripList(features.out_of_scope) })} />
          {stripList(conv.naming).length > 0 && (
            <SpecSection title="Conventions — Naming" items={stripList(conv.naming)}
              onEdit={() => setEditor({ section: 'conventions.naming', currentItems: stripList(conv.naming) })} />
          )}
        </div>
      )}

      {/* Drift */}
      {tab === 'Drift' && (
        <DriftTimeline events={data.drift_events || []} onRefresh={load} />
      )}

      {/* Decisions */}
      {tab === 'Decisions' && (
        <div style={{
          background: 'var(--bg-secondary)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)', overflow: 'hidden',
        }}>
          {!data.decisions || data.decisions.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
              No architectural decisions recorded yet.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['Date', 'Decision', 'Reason', 'Made By'].map(h => (
                    <TH key={h}>{h}</TH>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.decisions.map((d, i) => (
                  <tr key={i} style={{
                    background: i % 2 === 1 ? 'var(--bg-tertiary)' : 'transparent',
                    borderBottom: '1px solid var(--border)',
                  }}>
                    <td style={{ padding: '10px 16px', fontSize: '0.8rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{d.date}</td>
                    <TD>{d.decision}</TD>
                    <td style={{ padding: '10px 16px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{d.reason}</td>
                    <td style={{ padding: '10px 16px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{d.made_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Agents */}
      {tab === 'Agents' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
            <button onClick={syncAll} disabled={syncing} style={{
              padding: '8px 20px', background: 'var(--accent-gradient)',
              color: '#fff', border: 'none', borderRadius: 'var(--radius-md)',
              cursor: syncing ? 'not-allowed' : 'pointer', fontWeight: 500,
              boxShadow: 'var(--shadow-sm)', opacity: syncing ? 0.7 : 1,
            }}>{syncing ? 'Syncing…' : 'Sync All'}</button>
          </div>
          <div style={{
            background: 'var(--bg-secondary)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius-lg)', overflow: 'hidden',
          }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['File', 'Status', 'Last Modified', 'In Sync'].map(h => <TH key={h}>{h}</TH>)}
                </tr>
              </thead>
              <tbody>
                {agentRows.map(({ key, label }, i) => {
                  const info = data.agent_sync?.[key] || {}
                  const ts = info.last_modified
                    ? (typeof info.last_modified === 'string' ? info.last_modified.slice(0, 16).replace('T', ' ') : String(info.last_modified))
                    : '—'
                  return (
                    <tr key={key} style={{
                      background: i % 2 === 1 ? 'var(--bg-tertiary)' : 'transparent',
                      borderBottom: '1px solid var(--border)',
                    }}>
                      <td style={{ padding: '10px 16px', fontSize: '0.85rem', fontFamily: 'monospace', color: 'var(--text-primary)' }}>{label}</td>
                      <td style={{ padding: '10px 16px' }}>
                        <Badge value={info.exists ? 'exists' : 'missing'} variant={info.exists ? 'active' : 'warning'} />
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{ts}</td>
                      <td style={{ padding: '10px 16px' }}>
                        {info.exists
                          ? <Badge value={info.in_sync ? 'in sync' : 'out of sync'} variant={info.in_sync ? 'clean' : 'warning'} />
                          : <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>—</span>
                        }
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data.last_agent_sync && (
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 12 }}>
              Last full sync: {String(data.last_agent_sync).slice(0, 16).replace('T', ' ')}
            </p>
          )}
        </div>
      )}

      {/* SpecEditor slide-in */}
      {editor && (
        <SpecEditor
          projectName={name}
          section={editor.section}
          currentItems={editor.currentItems}
          onClose={() => setEditor(null)}
          onSaved={() => { setEditor(null); load() }}
        />
      )}
    </div>
  )
}
