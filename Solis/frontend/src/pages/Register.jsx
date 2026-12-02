import { useState } from 'react'
import { useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'
import { errorMessage, safeNext } from '../api.js'

const EXPERIENCE_LEVELS = [
  { key: 'beginner', label: 'Beginner', desc: 'New to coding. Veritas will explain issues in plain language, avoiding jargon.' },
  { key: 'intermediate', label: 'Intermediate', desc: 'Comfortable reading code. Veritas balances plain language with technical detail.' },
  { key: 'expert', label: 'Expert', desc: 'Experienced developer. Veritas gets straight to the technical specifics.' },
]

export default function Register() {
  const navigate = useNavigate()
  const { register } = useAuth()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))

  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [experienceLevel, setExperienceLevel] = useState('beginner')
  const [groqKey, setGroqKey] = useState('')
  const [showGroqField, setShowGroqField] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const canSubmit = name && username && email && password.length >= 8

  async function handleSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      await register({
        name,
        username,
        email,
        password,
        experience_level: experienceLevel,
        groq_api_key: groqKey || null,
      })
      navigate(next)
    } catch (err) {
      setError(errorMessage(err, 'Could not create your account. Please try again.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '520px', margin: '0 auto', padding: '8rem 1.5rem 6rem' }}>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.5rem', textAlign: 'center' }}>
        Create your account
      </h1>
      <p style={{ textAlign: 'center', color: 'var(--text-secondary)', margin: '0 0 2.5rem' }}>
        50 free verifications, no card required.
      </p>

      <form onSubmit={handleSubmit} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <div>
          <label style={labelStyle}>Name</label>
          <input className="input-field" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" required />
        </div>

        <div>
          <label style={labelStyle}>Username</label>
          <input className="input-field" value={username} onChange={e => setUsername(e.target.value)} placeholder="yourname" required />
        </div>

        <div>
          <label style={labelStyle}>Email</label>
          <input className="input-field" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required />
        </div>

        <div>
          <label style={labelStyle}>Password</label>
          <input className="input-field" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters" required />
        </div>

        <div>
          <label style={labelStyle}>Veritas experience level</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.625rem' }}>
            {EXPERIENCE_LEVELS.map(level => (
              <button
                type="button"
                key={level.key}
                onClick={() => setExperienceLevel(level.key)}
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
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <label style={{ ...labelStyle, margin: 0 }}>Groq API key (optional)</label>
            {!showGroqField && (
              <button
                type="button"
                onClick={() => setShowGroqField(true)}
                style={{ background: 'none', border: 'none', color: 'var(--accent-amber)', fontSize: '0.8125rem', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}
              >
                Add a key
              </button>
            )}
          </div>
          {showGroqField ? (
            <>
              <input
                className="input-field"
                type="password"
                value={groqKey}
                onChange={e => setGroqKey(e.target.value)}
                placeholder="gsk_..."
                style={{ marginBottom: '0.5rem' }}
              />
              <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                Get a free key at{' '}
                <a href="https://console.groq.com" target="_blank" rel="noreferrer" className="link-underline" style={{ color: 'var(--accent-amber)' }}>
                  console.groq.com
                </a>
              </p>
            </>
          ) : (
            <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
              Skip for now — I'll use my 50 free verifications first.
            </p>
          )}
        </div>

        {error && <p style={{ color: 'var(--error)', fontSize: '0.875rem', margin: 0 }}>{error}</p>}

        <button className="btn-primary" type="submit" disabled={!canSubmit || loading} style={{ justifyContent: 'center' }}>
          {loading ? (
            <>
              <span className="spinner" />
              Creating account...
            </>
          ) : (
            'Create account'
          )}
        </button>
      </form>

      <p style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
        Already have an account? <Link to={next !== '/dashboard' ? `/login?next=${encodeURIComponent(next)}` : '/login'} className="link-underline" style={{ color: 'var(--accent-amber)' }}>Log in</Link>
      </p>
      </div>
    </div>
  )
}

const labelStyle = {
  display: 'block',
  fontWeight: 600,
  fontSize: '0.8125rem',
  marginBottom: '0.5rem',
  color: 'var(--text-primary)',
}
