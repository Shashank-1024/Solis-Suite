import { useState } from 'react'

export default function SpecSection({ title, items = [], type = 'list', onEdit }) {
  const [open, setOpen] = useState(true)
  const normalized = typeof items === 'string' ? [items] : (Array.isArray(items) ? items : [])

  return (
    <div style={{
      background: 'var(--bg-secondary)',
      border: '1px solid var(--border)',
      borderRadius: 'var(--radius-lg)',
      marginBottom: 12,
      overflow: 'hidden',
    }}>
      <div
        onClick={() => setOpen(o => !o)}
        style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '12px 16px', cursor: 'pointer',
          borderBottom: open ? '1px solid var(--border)' : 'none',
          background: 'var(--bg-tertiary)',
        }}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--text-primary)' }}>{title}</span>
          <span style={{
            background: 'var(--bg-secondary)', color: 'var(--text-secondary)',
            borderRadius: 'var(--radius-sm)', fontSize: '0.7rem', padding: '1px 6px',
          }}>{normalized.length}</span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {onEdit && (
            <button
              onClick={e => { e.stopPropagation(); onEdit() }}
              style={{
                padding: '2px 8px', background: 'transparent',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.72rem',
              }}
            >Edit</button>
          )}
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>{open ? '▼' : '▶'}</span>
        </div>
      </div>

      {open && (
        <div style={{ padding: '12px 16px' }}>
          {normalized.length === 0
            ? <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', fontStyle: 'italic' }}>Not specified</span>
            : normalized.map((item, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6, alignItems: 'flex-start' }}>
                  {type === 'required'    && <span style={{ color: 'var(--success)', flexShrink: 0, marginTop: 1 }}>✓</span>}
                  {type === 'prohibited' && <span style={{ color: 'var(--error)',   flexShrink: 0, marginTop: 1 }}>✗</span>}
                  {type === 'list'       && <span style={{ color: 'var(--text-secondary)', flexShrink: 0, marginTop: 1 }}>•</span>}
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-primary)', lineHeight: 1.5 }}>{String(item)}</span>
                </div>
              ))
          }
        </div>
      )}
    </div>
  )
}
