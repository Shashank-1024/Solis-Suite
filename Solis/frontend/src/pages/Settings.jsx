import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import api from '../api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { getTheme, setTheme } from '../theme.js'
import { getReduceMotion, setReduceMotion, getCompactMode, setCompactMode } from '../preferences.js'
import UsageBar from '../components/UsageBar.jsx'

const EXPERIENCE_LEVELS = [
  { key: 'beginner', label: 'Beginner', desc: 'Explanations stay in plain language, no jargon.' },
  { key: 'intermediate', label: 'Intermediate', desc: 'A balance of plain language and technical detail.' },
  { key: 'expert', label: 'Expert', desc: 'Straight to the technical specifics.' },
]

const SECTIONS = [
  { key: 'account', label: 'Account' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'suggestions', label: 'Suggestions' },
]

const FEEDBACK_MAX = 2000

function AccountSection() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const [profile, setProfile] = useState(null)
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [experienceLevel, setExperienceLevel] = useState('beginner')
  const [savingIdentity, setSavingIdentity] = useState(false)
  const [identitySaved, setIdentitySaved] = useState(false)

  const [newGroqKey, setNewGroqKey] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [testingKey, setTestingKey] = useState(false)
  const [keyError, setKeyError] = useState(null)
  const [keySaved, setKeySaved] = useState(false)

  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    api.get('/api/profile').then(res => {
      setProfile(res.data)
      setName(res.data.name || '')
      setUsername(res.data.username || '')
      setExperienceLevel(res.data.experience_level || 'beginner')
    })
  }, [])

  async function handleSaveIdentity(e) {
    e.preventDefault()
    setSavingIdentity(true)
    setIdentitySaved(false)
    try {
      await api.patch('/api/profile', { name, username })
      setIdentitySaved(true)
      setTimeout(() => setIdentitySaved(false), 2000)
    } finally {
      setSavingIdentity(false)
    }
  }

  async function handleSaveExperience(level) {
    setExperienceLevel(level)
    await api.patch('/api/profile', { experience_level: level })
  }

  async function handleTestAndSaveKey() {
    if (!newGroqKey.trim()) {
      setKeyError('Please paste a Groq API key.')
      return
    }
    setTestingKey(true)
    setKeyError(null)
    try {
      const testRes = await api.post('/api/test-groq-key', { api_key: newGroqKey })
      if (!testRes.data.valid) {
        setKeyError('That key did not work. Double-check it and try again.')
        return
      }
      await api.patch('/api/profile', { groq_api_key: newGroqKey })
      setProfile(p => ({ ...p, has_groq_key: true }))
      setNewGroqKey('')
      setEditingKey(false)
      setKeySaved(true)
      setTimeout(() => setKeySaved(false), 2000)
    } catch {
      setKeyError('Something went wrong saving your key. Please try again.')
    } finally {
      setTestingKey(false)
    }
  }

  async function handleDeleteAccount() {
    setDeleting(true)
    try {
      await api.delete('/api/profile')
      await logout()
      navigate('/')
    } finally {
      setDeleting(false)
    }
  }

  if (!profile) return null

  return (
    <>
      {/* User Information */}
      <section className="card">
        <h2 style={sectionTitle}>User Information</h2>
        <form onSubmit={handleSaveIdentity} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div>
            <label style={labelStyle}>Name</label>
            <input className="input-field" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Username</label>
            <input className="input-field" value={username} onChange={e => setUsername(e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Email</label>
            <input
              className="input-field"
              value={user?.email || ''}
              disabled
              style={{ opacity: 0.6, cursor: 'not-allowed' }}
            />
            <p style={{ margin: '0.375rem 0 0', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Email changes require re-verification and aren't supported here yet.
            </p>
          </div>
          <button className="btn-primary" type="submit" disabled={savingIdentity} style={{ alignSelf: 'flex-start' }}>
            {savingIdentity ? 'Saving...' : identitySaved ? 'Saved ✓' : 'Save changes'}
          </button>
        </form>
      </section>

      {/* Groq API Key */}
      <section className="card">
        <h2 style={sectionTitle}>Groq API Key</h2>
        {!editingKey ? (
          <>
            {profile.has_groq_key ? (
              <input
                className="input-field"
                type="password"
                value="solisplaceholder"
                disabled
                readOnly
                style={{ marginBottom: '1rem', maxWidth: '280px', opacity: 0.7 }}
              />
            ) : (
              <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                No key set — you are using the shared free tier.
              </p>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <button className="btn-secondary" onClick={() => setEditingKey(true)}>
                {profile.has_groq_key ? 'Change' : 'Add key'}
              </button>
              {keySaved && <span style={{ color: 'var(--success)', fontSize: '0.875rem' }}>Saved ✓</span>}
            </div>
          </>
        ) : (
          <>
            <input
              className="input-field"
              type="password"
              placeholder="gsk_..."
              value={newGroqKey}
              onChange={e => setNewGroqKey(e.target.value)}
              style={{ marginBottom: '0.75rem', maxWidth: '280px' }}
            />
            {keyError && <p style={{ color: 'var(--error)', fontSize: '0.8125rem', margin: '0 0 0.75rem' }}>{keyError}</p>}
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button className="btn-primary" onClick={handleTestAndSaveKey} disabled={testingKey}>
                {testingKey ? 'Testing...' : 'Test & Save'}
              </button>
              <button
                className="btn-secondary"
                onClick={() => { setEditingKey(false); setKeyError(null); setNewGroqKey('') }}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </section>

      <UsageBar />

      {/* Veritas Experience Level */}
      <section className="card">
        <h2 style={sectionTitle}>Veritas Experience Level</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.625rem' }}>
          {EXPERIENCE_LEVELS.map(level => (
            <button
              key={level.key}
              onClick={() => handleSaveExperience(level.key)}
              style={{
                textAlign: 'left',
                padding: '0.875rem',
                borderRadius: 'var(--radius-md)',
                border: experienceLevel === level.key ? '1.5px solid var(--accent-amber)' : '1.5px solid var(--border)',
                background: experienceLevel === level.key ? 'rgba(240,168,66,0.08)' : 'var(--bg-tertiary)',
                cursor: 'pointer',
                transition: 'border-color 0.2s, background 0.2s',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: '0.875rem', marginBottom: '0.25rem' }}>{level.label}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>{level.desc}</div>
            </button>
          ))}
        </div>
      </section>

      {/* Optima */}
      <section className="card">
        <h2 className="gradient-text-optima" style={{ ...sectionTitle, marginBottom: '0.5rem' }}>Optima</h2>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.875rem', lineHeight: 1.6 }}>
          Optima's settings live locally on your machine, in its own Settings page — nothing here affects your local Optima install.
        </p>
        <Link to="/optima" className="link-underline" style={{ color: 'var(--accent-amber)', fontSize: '0.875rem', fontWeight: 600 }}>
          Getting started with Optima →
        </Link>
      </section>

      {/* Account actions */}
      <section className="card">
        <h2 style={sectionTitle}>Account</h2>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button className="btn-secondary" onClick={logout}>Log out</button>

          {!confirmingDelete ? (
            <button
              onClick={() => setConfirmingDelete(true)}
              style={{ background: 'none', border: '1.5px solid var(--error)', color: 'var(--error)', borderRadius: 'var(--radius-md)', padding: '0.8rem 2rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.9375rem', fontFamily: 'inherit' }}
            >
              Delete Account
            </button>
          ) : (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.875rem', color: 'var(--error)' }}>Are you sure? This can't be undone.</span>
              <button
                onClick={handleDeleteAccount}
                disabled={deleting}
                style={{ background: 'var(--error)', border: 'none', color: '#fff', borderRadius: 'var(--radius-md)', padding: '0.6rem 1.25rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.875rem', fontFamily: 'inherit' }}
              >
                {deleting ? 'Deleting...' : 'Yes, delete'}
              </button>
              <button className="btn-secondary" onClick={() => setConfirmingDelete(false)}>Cancel</button>
            </div>
          )}
        </div>
      </section>
    </>
  )
}

function ToggleRow({ label, desc, checked, onChange }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: '0.9375rem' }}>{label}</div>
        <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginTop: '0.125rem' }}>{desc}</div>
      </div>
      <button
        onClick={onChange}
        aria-label={label}
        aria-pressed={checked}
        style={{
          background: checked ? 'var(--accent-gradient)' : 'var(--bg-tertiary)',
          border: '1px solid var(--border)',
          borderRadius: '999px',
          cursor: 'pointer',
          padding: '3px',
          width: '44px',
          height: '24px',
          position: 'relative',
          flexShrink: 0,
          transition: 'background 0.2s',
        }}
      >
        <span
          style={{
            position: 'absolute',
            left: checked ? 'calc(100% - 20px)' : '3px',
            top: '3px',
            width: '18px',
            height: '18px',
            borderRadius: '50%',
            background: '#fff',
            transition: 'left 0.2s',
            boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
          }}
        />
      </button>
    </div>
  )
}

function AppearanceSection() {
  const [dark, setDark] = useState(getTheme() === 'dark')
  const [reduceMotion, setReduceMotionState] = useState(getReduceMotion())
  const [compactMode, setCompactModeState] = useState(getCompactMode())

  function selectTheme(next) {
    setTheme(next)
    setDark(next === 'dark')
  }

  function toggleReduceMotion() {
    const next = !reduceMotion
    setReduceMotion(next)
    setReduceMotionState(next)
  }

  function toggleCompactMode() {
    const next = !compactMode
    setCompactMode(next)
    setCompactModeState(next)
  }

  const THEME_OPTIONS = [
    { key: 'dark', label: 'Dark mode', swatchBg: '#0C0A09', swatchFg: '#F5F1EA' },
    { key: 'light', label: 'Light mode', swatchBg: '#F7F5F2', swatchFg: '#1C1917' },
  ]

  return (
    <>
      <section className="card">
        <h2 style={sectionTitle}>Theme</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem' }}>
          {THEME_OPTIONS.map(opt => {
            const selected = (opt.key === 'dark') === dark
            return (
              <button
                key={opt.key}
                onClick={() => selectTheme(opt.key)}
                style={{
                  textAlign: 'left',
                  padding: '1rem',
                  borderRadius: 'var(--radius-md)',
                  border: selected ? '1.5px solid var(--accent-amber)' : '1.5px solid var(--border)',
                  background: selected ? 'rgba(240,168,66,0.08)' : 'var(--bg-tertiary)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.75rem',
                  fontFamily: 'inherit',
                  transition: 'border-color 0.2s, background 0.2s',
                }}
              >
                <div
                  style={{
                    height: '48px',
                    borderRadius: 'var(--radius-sm)',
                    background: opt.swatchBg,
                    border: '1px solid var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    padding: '0 0.75rem',
                  }}
                >
                  <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'var(--accent-gradient)', flexShrink: 0 }} />
                  <span style={{ marginLeft: '0.5rem', height: '6px', width: '60%', borderRadius: '999px', background: opt.swatchFg, opacity: 0.35 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.9375rem' }}>{opt.label}</span>
                  {selected && <span style={{ color: 'var(--accent-amber)', fontSize: '0.8125rem', fontWeight: 700 }}>✓ Selected</span>}
                </div>
              </button>
            )
          })}
        </div>
      </section>

      <section className="card">
        <h2 style={sectionTitle}>Motion & density</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <ToggleRow
            label="Reduce motion"
            desc="Turns off scroll-reveal animations and hover-scale/lift effects across the site."
            checked={reduceMotion}
            onChange={toggleReduceMotion}
          />
          <ToggleRow
            label="Compact mode"
            desc="Tightens padding and spacing on dashboard-style pages for a denser layout."
            checked={compactMode}
            onChange={toggleCompactMode}
          />
        </div>
      </section>
    </>
  )
}

function SuggestionsSection() {
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState(null)

  async function handleSend() {
    if (!message.trim()) return
    setSending(true)
    setError(null)
    setSuccess(false)
    try {
      await api.post('/api/feedback', { message })
      setMessage('')
      setSuccess(true)
      setTimeout(() => setSuccess(false), 4000)
    } catch (err) {
      const detail = err.response?.data?.detail
      setError(typeof detail === 'string' ? detail : 'Could not send feedback right now, please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="card">
      <h2 style={sectionTitle}>Send feedback or suggestions</h2>
      <textarea
        className="input-field"
        rows={6}
        maxLength={FEEDBACK_MAX}
        placeholder="Tell us what's working, what's not, or what you'd like to see..."
        value={message}
        onChange={e => setMessage(e.target.value)}
        style={{ marginBottom: '0.5rem' }}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
          {message.length} / {FEEDBACK_MAX}
        </span>
        {success && <span style={{ fontSize: '0.8125rem', color: 'var(--success)', fontWeight: 600 }}>Thanks — we got it!</span>}
      </div>
      {error && <p style={{ color: 'var(--error)', fontSize: '0.8125rem', margin: '0 0 1rem' }}>{error}</p>}
      <button className="btn-primary" onClick={handleSend} disabled={sending || !message.trim()}>
        {sending ? 'Sending...' : 'Send'}
      </button>
    </section>
  )
}

export default function Settings() {
  const [section, setSection] = useState('account')

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto', padding: 'var(--page-pad-top) 1.5rem var(--page-pad-bottom)' }}>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 2.5rem' }}>
        Settings
      </h1>

      <div style={{ display: 'flex', gap: '2.5rem', alignItems: 'flex-start' }}>
        <aside
          style={{
            width: '220px',
            flexShrink: 0,
            background: 'var(--bg-secondary)',
            borderRight: '1px solid var(--border)',
            borderRadius: 'var(--radius-lg)',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.25rem',
            position: 'sticky',
            top: '6rem',
          }}
        >
          {SECTIONS.map(s => (
            <button
              key={s.key}
              onClick={() => setSection(s.key)}
              style={{
                textAlign: 'left',
                padding: '0.625rem 0.875rem',
                borderRadius: 'var(--radius-sm)',
                border: 'none',
                background: section === s.key ? 'var(--bg-tertiary)' : 'transparent',
                color: section === s.key ? 'var(--text-primary)' : 'var(--text-secondary)',
                fontWeight: section === s.key ? 700 : 500,
                fontSize: '0.9375rem',
                cursor: 'pointer',
                fontFamily: 'inherit',
                transition: 'background 0.15s, color 0.15s',
              }}
            >
              {s.label}
            </button>
          ))}
        </aside>

        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--section-gap)' }}>
          {section === 'account' && <AccountSection />}
          {section === 'appearance' && <AppearanceSection />}
          {section === 'suggestions' && <SuggestionsSection />}
        </div>
      </div>
    </div>
  )
}

const sectionTitle = { margin: '0 0 1.25rem', fontSize: '1.0625rem', fontWeight: 700 }
const labelStyle = { display: 'block', fontWeight: 600, fontSize: '0.8125rem', marginBottom: '0.5rem', color: 'var(--text-primary)' }
