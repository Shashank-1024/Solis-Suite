import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import { toggleTheme, isDark } from '../theme'

function SectionCard({ title, children }) {
  return (
    <div style={{
      background: 'var(--bg-secondary)',
      border: '1px solid var(--border)',
      borderRadius: 'var(--radius-lg)',
      padding: '24px 28px',
      marginBottom: 20,
    }}>
      <h2 style={{ margin: '0 0 18px', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '0.01em' }}>
        {title}
      </h2>
      {children}
    </div>
  )
}

function Field({ label, value }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 10 }}>
      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', width: 90, flexShrink: 0 }}>{label}</span>
      <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>{value || <em style={{ color: 'var(--text-secondary)' }}>Not set</em>}</span>
    </div>
  )
}

function InlineInput({ label, value, onChange, placeholder, type = 'text' }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 500, marginBottom: 5 }}>
        {label}
      </label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={{
          width: '100%',
          padding: '9px 12px',
          background: 'var(--bg-tertiary)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
          color: 'var(--text-primary)',
          fontSize: '0.875rem',
          outline: 'none',
          boxSizing: 'border-box',
        }}
      />
    </div>
  )
}

function Btn({ onClick, disabled, children, variant = 'primary', loading }) {
  const base = {
    padding: '9px 18px',
    borderRadius: 'var(--radius-md)',
    fontSize: '0.85rem',
    fontWeight: 600,
    cursor: disabled || loading ? 'not-allowed' : 'pointer',
    transition: 'opacity 0.15s',
    opacity: disabled || loading ? 0.6 : 1,
  }
  const styles = {
    primary: { ...base, border: 'none', background: 'var(--accent-gradient)', color: '#fff' },
    secondary: { ...base, border: '1px solid var(--border)', background: 'var(--bg-tertiary)', color: 'var(--text-primary)' },
    danger: { ...base, border: '1px solid var(--error)', background: 'transparent', color: 'var(--error)' },
    ghost: { ...base, border: 'none', background: 'none', color: 'var(--text-secondary)', padding: '9px 0' },
  }
  return (
    <button onClick={onClick} disabled={disabled || loading} style={styles[variant]}>
      {loading ? 'Please wait…' : children}
    </button>
  )
}

function InlineConfirm({ message, onConfirm, onCancel, confirmLabel = 'Confirm', confirmVariant = 'danger' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 10 }}>
      <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{message}</span>
      <Btn onClick={onConfirm} variant={confirmVariant}>{confirmLabel}</Btn>
      <Btn onClick={onCancel} variant='ghost'>Cancel</Btn>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Section 1 — Your Identity
// ---------------------------------------------------------------------------
function IdentitySection() {
  const [identity, setIdentity]     = useState(null)
  const [editing, setEditing]       = useState(false)
  const [editName, setEditName]     = useState('')
  const [editUser, setEditUser]     = useState('')
  const [saving, setSaving]         = useState(false)
  const [saved, setSaved]           = useState(false)

  useEffect(() => {
    axios.get('/api/identity')
      .then(r => setIdentity(r.data))
      .catch(() => setIdentity({ name: null, username: null }))
  }, [])

  const startEdit = () => {
    setEditName(identity?.name || '')
    setEditUser(identity?.username || '')
    setSaved(false)
    setEditing(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      await axios.post('/api/onboarding/save-identity', { name: editName, username: editUser })
      setIdentity({ name: editName, username: editUser })
      setEditing(false)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch {}
    setSaving(false)
  }

  if (identity === null) {
    return <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Loading…</div>
  }

  const hasIdentity = identity.name || identity.username

  return (
    <SectionCard title="Your Identity">
      {!editing ? (
        <>
          <Field label="Name" value={identity.name} />
          <Field label="Username" value={identity.username} />
          {saved && (
            <div style={{ fontSize: '0.8rem', color: 'var(--success)', marginBottom: 10 }}>Saved.</div>
          )}
          <Btn onClick={startEdit} variant="secondary">
            {hasIdentity ? 'Edit' : 'Add'}
          </Btn>
        </>
      ) : (
        <>
          <InlineInput label="Name" value={editName} onChange={setEditName} placeholder="Your name" />
          <InlineInput label="Username" value={editUser} onChange={setEditUser} placeholder="your_username" />
          <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
            <Btn onClick={save} loading={saving} variant="primary">Save</Btn>
            <Btn onClick={() => setEditing(false)} variant="secondary">Cancel</Btn>
          </div>
        </>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Section 2 — Appearance
// ---------------------------------------------------------------------------
function AppearanceSection() {
  const [dark, setDark] = useState(() => isDark())

  const handleToggle = () => {
    const nowDark = toggleTheme()
    setDark(nowDark)
  }

  return (
    <SectionCard title="Appearance">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', fontWeight: 500, minWidth: 36 }}>
          {dark ? 'Dark' : 'Light'}
        </span>
        <button
          onClick={handleToggle}
          aria-label="Toggle theme"
          style={{
            width: '44px',
            height: '24px',
            borderRadius: '12px',
            border: 'none',
            cursor: 'pointer',
            padding: '2px',
            background: dark ? 'var(--accent-gradient)' : 'var(--border)',
            transition: 'background 0.2s ease',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <div style={{
            width: '20px',
            height: '20px',
            borderRadius: '50%',
            background: 'white',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
            transform: dark ? 'translateX(20px)' : 'translateX(0px)',
            transition: 'transform 0.2s ease',
          }} />
        </button>
      </div>
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Section 3 — Groq
// ---------------------------------------------------------------------------
function GroqSection() {
  const [connected, setConnected]     = useState(null)
  const [showInput, setShowInput]     = useState(false)
  const [key, setKey]                 = useState('')
  const [testStatus, setTestStatus]   = useState(null)
  const [testing, setTesting]         = useState(false)
  const [saving, setSaving]           = useState(false)

  useEffect(() => {
    axios.get('/api/onboarding-status')
      .then(r => setConnected(r.data.has_groq_key))
      .catch(() => setConnected(false))
  }, [])

  const test = async () => {
    setTesting(true)
    setTestStatus(null)
    try {
      const r = await axios.post('/api/onboarding/test-groq-key', { key })
      setTestStatus(r.data)
    } catch {
      setTestStatus({ valid: false, error: 'Request failed' })
    }
    setTesting(false)
  }

  const save = async () => {
    setSaving(true)
    try {
      await axios.post('/api/onboarding/save-groq-key', { key })
      setConnected(true)
      setShowInput(false)
      setKey('')
      setTestStatus(null)
    } catch {
      setTestStatus({ valid: false, error: 'Failed to save' })
    }
    setSaving(false)
  }

  if (connected === null) {
    return (
      <SectionCard title="AI Drift Detection (Groq)">
        <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Loading…</div>
      </SectionCard>
    )
  }

  return (
    <SectionCard title="AI Drift Detection (Groq)">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        {connected ? (
          <>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)"
              strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
            <span style={{ color: 'var(--success)', fontWeight: 600, fontSize: '0.9rem' }}>Connected</span>
          </>
        ) : (
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>Not configured</span>
        )}
      </div>

      {!showInput ? (
        <Btn onClick={() => setShowInput(true)} variant="secondary">
          {connected ? 'Change Key' : 'Set Up Groq'}
        </Btn>
      ) : (
        <>
          <InlineInput label="Groq API Key" value={key} onChange={setKey} placeholder="gsk_..." type="password" />
          {testStatus && (
            <div style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius-sm)',
              marginBottom: 14,
              fontSize: '0.8rem',
              background: testStatus.valid ? 'rgba(52,196,140,0.1)' : 'rgba(232,93,117,0.1)',
              color: testStatus.valid ? 'var(--success)' : 'var(--error)',
              border: `1px solid ${testStatus.valid ? 'rgba(52,196,140,0.3)' : 'rgba(232,93,117,0.3)'}`,
            }}>
              {testStatus.valid ? 'Key is valid.' : `Invalid: ${testStatus.error}`}
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Btn onClick={test} disabled={!key || testing} variant="secondary" loading={testing}>
              {testing ? 'Testing…' : 'Test Key'}
            </Btn>
            <Btn onClick={save} disabled={!key || !testStatus?.valid} loading={saving} variant="primary">
              Save
            </Btn>
            <Btn onClick={() => { setShowInput(false); setKey(''); setTestStatus(null) }} variant="ghost">
              Cancel
            </Btn>
          </div>
        </>
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Section 3 — Onboarding
// ---------------------------------------------------------------------------
function OnboardingSection() {
  const navigate = useNavigate()
  return (
    <SectionCard title="Onboarding">
      <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        Re-run the setup flow anytime — useful if you want to add a Groq key you skipped earlier,
        or just review the steps again.
      </p>
      <Btn onClick={() => navigate('/onboarding')} variant="secondary">Re-run Onboarding</Btn>
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Section 4 — Reset Optima
// ---------------------------------------------------------------------------
function ResetSection() {
  const [confirm, setConfirm] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [done, setDone] = useState(false)

  const handleReset = async () => {
    setResetting(true)
    try {
      await axios.post('/api/settings/reset-onboarding')
      setDone(true)
      setTimeout(() => window.location.reload(), 1500)
    } catch {
      setResetting(false)
    }
  }

  return (
    <SectionCard title="Reset Optima">
      <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        This clears your local identity, Groq key, and onboarding status. Your registered projects
        and their specs are <strong style={{ color: 'var(--text-primary)' }}>not affected</strong> — only
        Optima's setup state is reset.
      </p>

      {done ? (
        <div style={{ fontSize: '0.85rem', color: 'var(--success)' }}>
          Setup reset — refreshing…
        </div>
      ) : !confirm ? (
        <Btn onClick={() => setConfirm(true)} variant="danger">Reset Setup</Btn>
      ) : (
        <InlineConfirm
          message="This will reset your setup."
          confirmLabel={resetting ? 'Resetting…' : 'Yes, reset'}
          onConfirm={handleReset}
          onCancel={() => setConfirm(false)}
        />
      )}
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Section 5 — About
// ---------------------------------------------------------------------------
function AboutSection() {
  const navigate = useNavigate()
  const [version, setVersion] = useState(null)

  useEffect(() => {
    axios.get('/api/version')
      .then(r => setVersion(r.data.version))
      .catch(() => setVersion('0.10.0'))
  }, [])

  return (
    <SectionCard title="About">
      <Field label="Version" value={version ? `v${version}` : '…'} />
      <div style={{ marginTop: 12 }}>
        <button
          onClick={() => navigate('/commands')}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--accent-blue)',
            fontSize: '0.85rem',
            cursor: 'pointer',
            padding: 0,
            textDecoration: 'underline',
          }}
        >
          View all commands →
        </button>
      </div>
    </SectionCard>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function Settings() {
  return (
    <div style={{ maxWidth: 640 }}>
      <h1 style={{ margin: '0 0 28px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Settings
      </h1>
      <IdentitySection />
      <AppearanceSection />
      <GroqSection />
      <OnboardingSection />
      <ResetSection />
      <AboutSection />
    </div>
  )
}
