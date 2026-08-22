import { useState } from 'react'
import axios from 'axios'
import Toast from '../components/Toast'

export default function SpecEditor({ projectName, section, currentItems = [], onClose, onSaved }) {
  const [items, setItems] = useState([...currentItems])
  const [newItem, setNewItem] = useState('')
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState(null)

  const addItem = () => {
    const t = newItem.trim()
    if (t) { setItems(prev => [...prev, t]); setNewItem('') }
  }

  const removeItem = (i) => setItems(prev => prev.filter((_, idx) => idx !== i))

  const save = async () => {
    if (items.length === 0) {
      setToast({ message: 'Cannot save empty list', type: 'error' })
      return
    }
    setSaving(true)
    try {
      await axios.post(`/api/projects/${encodeURIComponent(projectName)}/spec`, {
        section, content: items[0], mode: 'replace',
      })
      for (let i = 1; i < items.length; i++) {
        await axios.post(`/api/projects/${encodeURIComponent(projectName)}/spec`, {
          section, content: items[i], mode: 'append',
        })
      }
      setToast({ message: 'Saved!', type: 'success' })
      setTimeout(onSaved, 1800)
    } catch (e) {
      setToast({ message: 'Error: ' + (e.response?.data?.detail || e.message), type: 'error' })
    }
    setSaving(false)
  }

  return (
    <>
      {/* Backdrop */}
      <div onClick={onClose} style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100,
      }} />

      {/* Slide-in panel */}
      <div style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, width: 420,
        background: 'var(--bg-secondary)',
        borderLeft: '1px solid var(--border)',
        boxShadow: 'var(--shadow-lg)',
        zIndex: 101,
        display: 'flex', flexDirection: 'column',
        animation: 'slideIn 0.2s ease',
      }}>
        {/* Header */}
        <div style={{
          padding: '20px 24px', borderBottom: '1px solid var(--border)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>Edit Spec Section</h2>
            <div style={{ fontSize: '0.72rem', color: 'var(--accent-blue)', marginTop: 3, fontFamily: 'monospace' }}>
              {section}
            </div>
          </div>
          <button onClick={onClose} style={{
            background: 'none', border: 'none',
            color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '1.1rem', padding: 4,
          }}>✕</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflow: 'auto', padding: 24 }}>
          {/* Chip list */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16, minHeight: 40 }}>
            {items.map((item, i) => (
              <div key={i} style={{
                display: 'flex', alignItems: 'center', gap: 6,
                background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-sm)',
                padding: '4px 10px', fontSize: '0.8rem', color: 'var(--text-primary)',
                border: '1px solid var(--border)',
              }}>
                {item}
                <span
                  onClick={() => removeItem(i)}
                  style={{ color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: 700, lineHeight: 1 }}
                >✕</span>
              </div>
            ))}
          </div>

          {/* Add input */}
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={newItem}
              onChange={e => setNewItem(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addItem()}
              placeholder="Add item…"
              style={{
                flex: 1,
                background: 'var(--bg-tertiary)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--text-primary)',
                padding: '8px 12px',
                fontSize: '0.875rem',
                outline: 'none',
              }}
              onFocus={e => {
                e.target.style.borderColor = 'var(--accent-blue)'
                e.target.style.boxShadow = '0 0 0 3px rgba(91,141,239,0.15)'
              }}
              onBlur={e => {
                e.target.style.borderColor = 'var(--border)'
                e.target.style.boxShadow = 'none'
              }}
            />
            <button onClick={addItem} style={{
              padding: '8px 16px',
              background: 'var(--bg-tertiary)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontWeight: 500,
              fontSize: '0.875rem',
            }}>Add</button>
          </div>

          <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 12 }}>
            Press Enter or click Add. Click ✕ on a chip to remove it.
          </p>
        </div>

        {/* Footer */}
        <div style={{
          padding: '16px 24px', borderTop: '1px solid var(--border)',
          display: 'flex', gap: 8, justifyContent: 'flex-end',
        }}>
          <button onClick={onClose} style={{
            padding: '8px 20px', background: 'transparent',
            border: '1px solid var(--border)', borderRadius: 'var(--radius-md)',
            color: 'var(--text-primary)', cursor: 'pointer', fontWeight: 500, fontSize: '0.875rem',
          }}>Cancel</button>
          <button onClick={save} disabled={saving} style={{
            padding: '8px 20px',
            background: 'var(--accent-gradient)',
            color: '#fff', border: 'none',
            borderRadius: 'var(--radius-md)',
            cursor: saving ? 'not-allowed' : 'pointer',
            fontWeight: 500, fontSize: '0.875rem',
            opacity: saving ? 0.7 : 1,
          }}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onDismiss={() => setToast(null)}
        />
      )}
    </>
  )
}
