import { useState } from 'react'
import axios from 'axios'
import Badge from './Badge'

export default function DriftTimeline({ events = [], onRefresh }) {
  const [resolving, setResolving] = useState(null)

  const resolve = async (eventId) => {
    setResolving(eventId)
    try {
      await axios.post(`/api/drift/${eventId}/resolve`)
      if (onRefresh) onRefresh()
    } catch (e) {
      console.error('Resolve failed', e)
    }
    setResolving(null)
  }

  if (!events.length) {
    return (
      <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--text-secondary)' }}>
        No drift events found.
      </div>
    )
  }

  return (
    <div style={{ position: 'relative', paddingLeft: 28 }}>
      {/* vertical line */}
      <div style={{
        position: 'absolute', left: 6, top: 6, bottom: 6,
        width: 2, background: 'var(--border)',
      }} />

      {events.map((e, i) => {
        const sev = (e.severity || 'none').toLowerCase()
        const dotColor = sev === 'critical' ? 'var(--error)' : sev === 'warning' ? 'var(--warning)' : 'var(--success)'
        const ts = (e.timestamp || '').slice(0, 16).replace('T', ' ')
        const violations = e.violations || []
        const badgeVariant = sev === 'critical' ? 'critical' : sev === 'warning' ? 'warning' : 'clean'

        return (
          <div key={e.id || i} style={{ display: 'flex', gap: 16, marginBottom: 24, position: 'relative' }}>
            {/* dot */}
            <div style={{
              position: 'absolute', left: -22, top: 6,
              width: 12, height: 12, borderRadius: '50%',
              background: dotColor,
              border: '2px solid var(--bg-primary)',
              zIndex: 1, flexShrink: 0,
            }} />

            {/* card */}
            <div style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              padding: '12px 16px',
              flex: 1,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Badge value={sev === 'none' ? 'clean' : sev} variant={badgeVariant} />
                  {e.resolved && <Badge value="resolved" variant="clean" />}
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{ts}</span>
                </div>
                <span style={{ fontSize: '0.72rem', fontFamily: 'monospace', color: 'var(--text-secondary)' }}>
                  {e.commit_hash}
                </span>
              </div>

              {e.project && (
                <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--accent-blue)', marginBottom: 4 }}>
                  {e.project}
                </div>
              )}
              {e.commit_message && (
                <div style={{ fontSize: '0.85rem', color: 'var(--text-primary)', marginBottom: 4 }}>
                  "{e.commit_message}"
                </div>
              )}
              {e.summary && (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: violations.length ? 8 : 0 }}>
                  {e.summary}
                </div>
              )}

              {violations.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  {violations.map((v, j) => (
                    <div key={j} style={{
                      fontSize: '0.75rem',
                      background: 'var(--bg-tertiary)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '4px 8px', marginBottom: 4,
                    }}>
                      <span style={{ color: 'var(--error)', fontWeight: 600 }}>[{v.severity}] </span>
                      <span style={{ color: 'var(--text-primary)' }}>{v.rule}</span>
                    </div>
                  ))}
                </div>
              )}

              {!e.resolved && sev !== 'none' && (
                <button
                  onClick={() => resolve(e.id)}
                  disabled={resolving === e.id}
                  style={{
                    marginTop: 10, padding: '4px 12px',
                    background: 'transparent',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer', fontSize: '0.75rem',
                  }}
                >
                  {resolving === e.id ? 'Resolving…' : 'Mark resolved'}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
