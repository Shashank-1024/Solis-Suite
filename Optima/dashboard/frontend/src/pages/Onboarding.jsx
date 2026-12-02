import { useState, useRef, useEffect } from 'react'
import axios from 'axios'

const STEPS = ['You', 'Welcome', 'Groq', 'Project', 'Done']

function ProgressDots({ step }) {
  return (
    <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 28 }}>
      {STEPS.map((_, i) => (
        <div key={i} style={{
          width: i === step ? 24 : 8,
          height: 8,
          borderRadius: 4,
          background: i === step
            ? 'var(--accent-blue)'
            : i < step
              ? 'rgba(91,141,239,0.4)'
              : 'var(--bg-tertiary)',
          transition: 'all 0.25s',
        }} />
      ))}
    </div>
  )
}

function Card({ children }) {
  return (
    <div style={{
      background: 'var(--bg-secondary)',
      border: '1px solid var(--border)',
      borderRadius: 'var(--radius-lg)',
      padding: '40px 48px',
      boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
      width: '100%',
      maxWidth: 480,
    }}>
      {children}
    </div>
  )
}

function PrimaryBtn({ onClick, disabled, children, loading }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled || loading}
      style={{
        width: '100%',
        padding: '12px',
        border: 'none',
        borderRadius: 'var(--radius-md)',
        background: disabled || loading ? 'var(--bg-tertiary)' : 'var(--accent-gradient)',
        color: disabled || loading ? 'var(--text-secondary)' : '#fff',
        fontSize: '0.9rem',
        fontWeight: 600,
        cursor: disabled || loading ? 'not-allowed' : 'pointer',
        transition: 'opacity 0.15s',
      }}
    >
      {loading ? 'Please wait…' : children}
    </button>
  )
}

function BackBtn({ onClick }) {
  return (
    <div style={{ textAlign: 'center', marginTop: 12 }}>
      <button
        onClick={onClick}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--text-secondary)',
          fontSize: '0.8rem',
          cursor: 'pointer',
          padding: 0,
        }}
      >
        ← Back
      </button>
    </div>
  )
}

function SkipLink({ onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        background: 'none',
        border: 'none',
        color: 'var(--text-secondary)',
        fontSize: '0.8rem',
        cursor: 'pointer',
        marginTop: 14,
        textDecoration: 'underline',
        padding: 0,
      }}
    >
      {children}
    </button>
  )
}

function InputField({ label, value, onChange, placeholder, type = 'text' }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{
        display: 'block',
        fontSize: '0.8rem',
        color: 'var(--text-secondary)',
        fontWeight: 500,
        marginBottom: 6,
      }}>
        {label}
      </label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={{
          width: '100%',
          padding: '10px 12px',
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

function InlineError({ msg }) {
  if (!msg) return null
  return (
    <div style={{
      padding: '8px 12px',
      borderRadius: 'var(--radius-sm)',
      marginBottom: 16,
      fontSize: '0.8rem',
      background: 'rgba(232,93,117,0.1)',
      color: 'var(--error)',
      border: '1px solid rgba(232,93,117,0.3)',
    }}>
      {msg}
    </div>
  )
}

function SkipEntirelyButton({ onSkip }) {
  const [confirming, setConfirming] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const handleClick = () => {
    setConfirming(true)
    timerRef.current = setTimeout(() => setConfirming(false), 4000)
  }

  const handleConfirm = () => {
    clearTimeout(timerRef.current)
    onSkip()
  }

  const handleCancel = () => {
    clearTimeout(timerRef.current)
    setConfirming(false)
  }

  const btnStyle = (color) => ({
    background: 'none',
    border: 'none',
    color,
    fontSize: '0.8rem',
    cursor: 'pointer',
    padding: 0,
    textDecoration: 'underline',
  })

  if (confirming) {
    return (
      <div style={{ textAlign: 'right', marginBottom: 8, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
        Are you sure?{' '}
        <button onClick={handleConfirm} style={btnStyle('var(--error)')}>Yes, skip</button>
        {' / '}
        <button onClick={handleCancel} style={btnStyle('var(--text-secondary)')}>No, continue</button>
      </div>
    )
  }

  return (
    <div style={{ textAlign: 'right', marginBottom: 8 }}>
      <button onClick={handleClick} style={btnStyle('var(--text-secondary)')}>
        Skip entirely
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Step 0: Identity
// ---------------------------------------------------------------------------
function StepIdentity({ onNext }) {
  const [name, setName]         = useState('')
  const [username, setUsername] = useState('')
  const [error, setError]       = useState(null)
  const [loading, setLoading]   = useState(false)

  const handleContinue = async () => {
    if (!name.trim() || !username.trim()) {
      setError('Please fill in both fields to continue')
      return
    }
    setLoading(true)
    setError(null)
    try {
      await axios.post('/api/onboarding/save-identity', {
        name: name.trim(),
        username: username.trim(),
      })
      onNext()
    } catch {
      setError('Failed to save — please try again')
    }
    setLoading(false)
  }

  return (
    <>
      <h1 style={{
        margin: '0 0 10px',
        fontSize: '1.4rem',
        fontWeight: 700,
        color: 'var(--text-primary)',
        textAlign: 'center',
      }}>
        Welcome — let's get to know you
      </h1>
      <p style={{
        margin: '0 0 28px',
        color: 'var(--text-secondary)',
        fontSize: '0.85rem',
        lineHeight: 1.7,
        textAlign: 'center',
      }}>
        This stays on your machine — just a personal touch, nothing is sent anywhere.
      </p>

      <InputField label="Your Name" value={name} onChange={setName} placeholder="Your name" />
      <InputField label="Username" value={username} onChange={setUsername} placeholder="your_username" />

      <InlineError msg={error} />

      <PrimaryBtn onClick={handleContinue} loading={loading}>Continue</PrimaryBtn>
    </>
  )
}

// ---------------------------------------------------------------------------
// Step 1: Welcome
// ---------------------------------------------------------------------------
function StepWelcome({ onNext, onBack }) {
  return (
    <>
      <div style={{
        width: 56, height: 56, borderRadius: '50%',
        background: 'var(--accent-gradient)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        margin: '0 auto 20px',
      }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
          <path d="M12 2L20.66 7V17L12 22L3.34 17V7L12 2Z" fill="white" opacity="0.9"/>
          <path d="M9 12l2 2 4-4" stroke="#5B8DEF" strokeWidth="2.5"
            strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </div>

      <h1 style={{
        margin: '0 0 12px',
        fontSize: '1.6rem',
        fontWeight: 700,
        color: 'var(--text-primary)',
        textAlign: 'center',
      }}>
        Welcome to Optima
      </h1>
      <p style={{
        margin: '0 0 32px',
        color: 'var(--text-secondary)',
        fontSize: '0.9rem',
        lineHeight: 1.7,
        textAlign: 'center',
      }}>
        Spec governance and drift detection for any codebase.
        <br />
        Let's take two minutes to get you set up.
      </p>

      <PrimaryBtn onClick={onNext}>Get started</PrimaryBtn>
      <BackBtn onClick={onBack} />
    </>
  )
}

// ---------------------------------------------------------------------------
// Step 2: Groq API Key
// ---------------------------------------------------------------------------
function StepGroqKey({ onNext, onSkip, onBack }) {
  const [hasKey, setHasKey]     = useState(null)
  const [showInput, setShowInput] = useState(false)
  const [key, setKey]           = useState('')
  const [status, setStatus]     = useState(null)
  const [testing, setTesting]   = useState(false)
  const [saving, setSaving]     = useState(false)

  useEffect(() => {
    axios.get('/api/onboarding-status')
      .then(r => {
        if (r.data.has_groq_key) {
          setHasKey(true)
        } else {
          setHasKey(false)
          setShowInput(true)
        }
      })
      .catch(() => { setHasKey(false); setShowInput(true) })
  }, [])

  const test = async () => {
    setTesting(true)
    setStatus(null)
    try {
      const r = await axios.post('/api/onboarding/test-groq-key', { key })
      setStatus(r.data)
    } catch {
      setStatus({ valid: false, error: 'Request failed' })
    }
    setTesting(false)
  }

  const save = async () => {
    setSaving(true)
    try {
      await axios.post('/api/onboarding/save-groq-key', { key })
      onNext()
    } catch {
      setStatus({ valid: false, error: 'Failed to save key' })
    }
    setSaving(false)
  }

  if (hasKey === null) {
    return <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '40px 0' }}>Checking…</div>
  }

  if (hasKey && !showInput) {
    return (
      <>
        <h2 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 700, color: 'var(--text-primary)' }}>
          Enable AI Drift Detection
        </h2>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '14px 16px',
          background: 'rgba(52,196,140,0.08)',
          border: '1px solid rgba(52,196,140,0.3)',
          borderRadius: 'var(--radius-md)',
          marginBottom: 24,
        }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--success)"
            strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
          <span style={{ color: 'var(--success)', fontWeight: 600, fontSize: '0.9rem' }}>
            Groq is already connected
          </span>
        </div>
        <PrimaryBtn onClick={onNext}>Continue</PrimaryBtn>
        <div style={{ textAlign: 'center' }}>
          <SkipLink onClick={() => setShowInput(true)}>Reconnect with a different key</SkipLink>
        </div>
        <BackBtn onClick={onBack} />
      </>
    )
  }

  return (
    <>
      <h2 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Enable AI Drift Detection
      </h2>
      <p style={{ margin: '0 0 24px', color: 'var(--text-secondary)', fontSize: '0.85rem', lineHeight: 1.6 }}>
        Optima uses <strong style={{ color: 'var(--text-primary)' }}>Groq</strong> (free, no credit card) to
        analyse code changes against your spec. Paste your API key below.
        <br /><br />
        Get a key at{' '}
        <span style={{ color: 'var(--accent-blue)' }}>console.groq.com</span>
        {' '}→ API Keys → Create API Key.
      </p>

      <InputField
        label="Groq API Key"
        value={key}
        onChange={setKey}
        placeholder="gsk_..."
        type="password"
      />

      {status && (
        <div style={{
          padding: '8px 12px',
          borderRadius: 'var(--radius-sm)',
          marginBottom: 16,
          fontSize: '0.8rem',
          background: status.valid ? 'rgba(52,196,140,0.1)' : 'rgba(232,93,117,0.1)',
          color: status.valid ? 'var(--success)' : 'var(--error)',
          border: `1px solid ${status.valid ? 'rgba(52,196,140,0.3)' : 'rgba(232,93,117,0.3)'}`,
        }}>
          {status.valid ? 'Key is valid.' : `Invalid: ${status.error}`}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginBottom: 4 }}>
        <button
          onClick={test}
          disabled={!key || testing}
          style={{
            flex: 1,
            padding: '11px',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-tertiary)',
            color: 'var(--text-primary)',
            fontSize: '0.875rem',
            fontWeight: 500,
            cursor: !key || testing ? 'not-allowed' : 'pointer',
            opacity: !key || testing ? 0.6 : 1,
          }}
        >
          {testing ? 'Testing…' : 'Test Key'}
        </button>
        <div style={{ flex: 1 }}>
          <PrimaryBtn
            onClick={save}
            disabled={!key || !status?.valid}
            loading={saving}
          >
            Save & Continue
          </PrimaryBtn>
        </div>
      </div>

      <div style={{ textAlign: 'center' }}>
        <SkipLink onClick={onSkip}>Skip for now — I'll add it later</SkipLink>
      </div>
      <BackBtn onClick={onBack} />
    </>
  )
}

// ---------------------------------------------------------------------------
// Step 3: Register First Project
// ---------------------------------------------------------------------------
function StepFirstProject({ onNext, onSkip, onBack }) {
  const [name, setName]         = useState('')
  const [projPath, setPath]     = useState('')
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)

  const register = async () => {
    setLoading(true)
    setError(null)
    try {
      await axios.post('/api/projects/register', { name, path: projPath })
      onNext()
    } catch (e) {
      setError(e.response?.data?.detail || e.message)
    }
    setLoading(false)
  }

  return (
    <>
      <h2 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        Register Your First Project
      </h2>
      <p style={{ margin: '0 0 24px', color: 'var(--text-secondary)', fontSize: '0.85rem', lineHeight: 1.6 }}>
        Tell Optima where your project lives. You can add more projects anytime from the Projects page.
      </p>

      <InputField label="Project Name" value={name} onChange={setName} placeholder="MyProject" />
      <InputField label="Project Path" value={projPath} onChange={setPath} placeholder="/path/to/myproject" />

      <InlineError msg={error} />

      <PrimaryBtn
        onClick={register}
        disabled={!name.trim() || !projPath.trim()}
        loading={loading}
      >
        Register Project
      </PrimaryBtn>

      <div style={{ textAlign: 'center' }}>
        <SkipLink onClick={onSkip}>I'll register a project later</SkipLink>
      </div>
      <BackBtn onClick={onBack} />
    </>
  )
}

// ---------------------------------------------------------------------------
// Step 4: Done
// ---------------------------------------------------------------------------
function StepDone({ onComplete }) {
  return (
    <>
      <div style={{
        width: 64, height: 64, borderRadius: '50%',
        background: 'rgba(52,196,140,0.15)',
        border: '2px solid rgba(52,196,140,0.4)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        margin: '0 auto 20px',
      }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--success)"
          strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
      </div>

      <h2 style={{
        margin: '0 0 12px',
        fontSize: '1.4rem',
        fontWeight: 700,
        color: 'var(--text-primary)',
        textAlign: 'center',
      }}>
        You're all set!
      </h2>
      <p style={{
        margin: '0 0 32px',
        color: 'var(--text-secondary)',
        fontSize: '0.875rem',
        lineHeight: 1.7,
        textAlign: 'center',
      }}>
        Optima is ready. Register projects from the Projects page,
        detect spec drift from the Drift History page, and use the
        Commands page for a full MCP command reference.
      </p>

      <PrimaryBtn onClick={onComplete}>Open Dashboard</PrimaryBtn>
    </>
  )
}

// ---------------------------------------------------------------------------
// Main Onboarding shell
// ---------------------------------------------------------------------------
export default function Onboarding({ onComplete }) {
  const [step, setStep] = useState(0)

  const skipEntirely = async () => {
    try { await axios.post('/api/onboarding/complete') } catch { /* non-fatal */ }
    onComplete()
  }

  const complete = async () => {
    try { await axios.post('/api/onboarding/complete') } catch { /* non-fatal */ }
    onComplete()
  }

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg-primary)',
      padding: '24px',
    }}>
      <div style={{ width: '100%', maxWidth: 480 }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <span style={{
            background: 'var(--accent-gradient)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
            fontWeight: 700,
            fontSize: '1.1rem',
            letterSpacing: '-0.02em',
          }}>
            Optima
          </span>
        </div>

        <ProgressDots step={step} />

        <SkipEntirelyButton onSkip={skipEntirely} />

        <Card>
          {step === 0 && <StepIdentity onNext={() => setStep(1)} />}
          {step === 1 && <StepWelcome onNext={() => setStep(2)} onBack={() => setStep(0)} />}
          {step === 2 && (
            <StepGroqKey
              onNext={() => setStep(3)}
              onSkip={() => setStep(3)}
              onBack={() => setStep(1)}
            />
          )}
          {step === 3 && (
            <StepFirstProject
              onNext={() => setStep(4)}
              onSkip={() => setStep(4)}
              onBack={() => setStep(2)}
            />
          )}
          {step === 4 && <StepDone onComplete={complete} />}
        </Card>
      </div>
    </div>
  )
}
