import { useState, useEffect, useCallback, useRef } from 'react'
import axios from 'axios'
import ProjectCard from '../components/ProjectCard'
import Toast from '../components/Toast'

const inputStyle = {
  background: 'var(--bg-secondary)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-md)',
  color: 'var(--text-primary)',
  padding: '8px 12px',
  fontSize: '0.875rem',
  outline: 'none',
  fontFamily: 'inherit',
}

function Skeleton() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
      {[1, 2, 3].map(i => (
        <div key={i} style={{
          height: 170, borderRadius: 'var(--radius-lg)',
          background: 'var(--bg-secondary)', border: '1px solid var(--border)',
          animation: 'pulse 1.5s ease-in-out infinite',
        }} />
      ))}
    </div>
  )
}

function RegisterModal({ onClose, onSuccess }) {
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const handleRegister = async () => {
    if (!name.trim() || !path.trim()) {
      setError('Both fields are required.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      await axios.post('/api/projects/register', { name: name.trim(), path: path.trim() })
      onSuccess()
    } catch (e) {
      setError(e.response?.data?.detail || e.message || 'Registration failed')
    }
    setLoading(false)
  }

  const focusStyle = (e) => {
    e.target.style.borderColor = 'var(--accent-blue)'
    e.target.style.boxShadow = '0 0 0 3px rgba(91,141,239,0.15)'
  }
  const blurStyle = (e) => {
    e.target.style.borderColor = 'var(--border)'
    e.target.style.boxShadow = 'none'
  }

  return (
    <>
      <div onClick={onClose} style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 200,
      }} />
      <div style={{
        position: 'fixed', top: '50%', left: '50%',
        transform: 'translate(-50%, -50%)',
        width: '100%', maxWidth: 480,
        background: 'var(--bg-secondary)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-xl)',
        boxShadow: 'var(--shadow-lg)',
        padding: 32,
        zIndex: 201,
        animation: 'fadeInUp 0.2s ease',
      }}>
        <h2 style={{ margin: '0 0 24px', fontSize: '1.1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
          Register Project
        </h2>

        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}>
            Project Name
          </label>
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="e.g. MyApp"
            style={{ ...inputStyle, width: '100%' }}
            onFocus={focusStyle} onBlur={blurStyle}
            autoFocus
          />
        </div>

        <div style={{ marginBottom: error ? 12 : 24 }}>
          <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}>
            Project Path (full path on disk)
          </label>
          <input
            value={path}
            onChange={e => setPath(e.target.value)}
            placeholder="e.g. /home/user/myapp or C:\Users\name\MyApp"
            style={{ ...inputStyle, width: '100%' }}
            onFocus={focusStyle} onBlur={blurStyle}
            onKeyDown={e => e.key === 'Enter' && handleRegister()}
          />
        </div>

        {error && (
          <div style={{ marginBottom: 16, fontSize: '0.85rem', color: 'var(--error)' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{
            padding: '8px 20px', background: 'transparent',
            border: '1px solid var(--border)', borderRadius: 'var(--radius-md)',
            color: 'var(--text-primary)', cursor: 'pointer', fontWeight: 500, fontSize: '0.875rem',
          }}>Cancel</button>
          <button onClick={handleRegister} disabled={loading} style={{
            padding: '8px 20px', background: 'var(--accent-gradient)',
            color: '#fff', border: 'none', borderRadius: 'var(--radius-md)',
            cursor: loading ? 'not-allowed' : 'pointer', fontWeight: 500, fontSize: '0.875rem',
            opacity: loading ? 0.7 : 1,
          }}>{loading ? 'Registering…' : 'Register'}</button>
        </div>
      </div>
    </>
  )
}

const sortFns = {
  'Last Active':    (a, b) => (b.last_loaded || '').localeCompare(a.last_loaded || ''),
  'Name A–Z':       (a, b) => a.name.localeCompare(b.name),
  'Spec Coverage':  (a, b) => (b.spec_coverage || 0) - (a.spec_coverage || 0),
  'Drift Status':   (a, b) => (b.drift_summary?.unresolved || 0) - (a.drift_summary?.unresolved || 0),
}
const SORT_OPTIONS = Object.keys(sortFns)

export default function Projects() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('Last Active')
  const [showModal, setShowModal] = useState(false)
  const [toast, setToast] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await axios.get('/api/projects')
      setData(res.data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const projects = data?.projects || []
  const filtered = projects
    .filter(p => p.name.toLowerCase().includes(search.toLowerCase()))
    .sort(sortFns[sort] || sortFns['Last Active'])

  const focusStyle = (e) => {
    e.target.style.borderColor = 'var(--accent-blue)'
    e.target.style.boxShadow = '0 0 0 3px rgba(91,141,239,0.15)'
  }
  const blurStyle = (e) => {
    e.target.style.borderColor = 'var(--border)'
    e.target.style.boxShadow = 'none'
  }

  return (
    <div>
      {/* Heading */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ margin: '0 0 4px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
          Projects
        </h1>
        <span style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
          {projects.length} project{projects.length !== 1 ? 's' : ''} registered
        </span>
      </div>

      {/* Top bar: search + sort + register */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search projects..."
          style={{ ...inputStyle, flex: '1 1 200px', minWidth: 180 }}
          onFocus={focusStyle} onBlur={blurStyle}
        />
        <select
          value={sort}
          onChange={e => setSort(e.target.value)}
          style={{ ...inputStyle, cursor: 'pointer' }}
        >
          {SORT_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
        <button
          onClick={() => setShowModal(true)}
          style={{
            padding: '8px 18px',
            background: 'var(--accent-gradient)',
            color: '#fff', border: 'none',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer', fontWeight: 600, fontSize: '0.875rem',
            whiteSpace: 'nowrap', boxShadow: 'var(--shadow-sm)',
          }}
        >+ Register Project</button>
      </div>

      {/* Content */}
      {loading && <Skeleton />}

      {!loading && filtered.length === 0 && (
        <div style={{
          padding: 48, textAlign: 'center',
          color: 'var(--text-secondary)', fontSize: '0.9rem',
        }}>
          {search
            ? <>
                <div style={{ marginBottom: 12 }}>No projects match "{search}"</div>
                <button onClick={() => setSearch('')} style={{
                  padding: '6px 16px', background: 'transparent',
                  border: '1px solid var(--border)', borderRadius: 'var(--radius-md)',
                  color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.8rem',
                }}>Clear search</button>
              </>
            : <div>No projects registered yet.</div>
          }
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {filtered.map(p => <ProjectCard key={p.name} project={p} />)}
        </div>
      )}

      {showModal && (
        <RegisterModal
          onClose={() => setShowModal(false)}
          onSuccess={() => {
            setShowModal(false)
            setToast({ message: 'Project registered successfully', type: 'success' })
            load()
          }}
        />
      )}

      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onDismiss={() => setToast(null)}
        />
      )}
    </div>
  )
}
