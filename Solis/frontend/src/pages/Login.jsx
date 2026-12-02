import { useState } from 'react'
import { useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'
import { errorMessage, safeNext } from '../api.js'

export default function Login() {
  const navigate = useNavigate()
  const { login } = useAuth()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      await login({ email, password })
      navigate(next)
    } catch (err) {
      setError(err?.response?.status === 401 ? 'Invalid email or password.' : errorMessage(err, 'Could not log in. Please try again.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '420px', margin: '0 auto', padding: '10rem 1.5rem 6rem' }}>
        <h1 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.5rem', textAlign: 'center' }}>
          Welcome back
        </h1>
        <p style={{ textAlign: 'center', color: 'var(--text-secondary)', margin: '0 0 2.5rem' }}>
          Log in to continue.
        </p>

        <form onSubmit={handleSubmit} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div>
            <label style={labelStyle}>Email</label>
            <input className="input-field" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required />
          </div>
          <div>
            <label style={labelStyle}>Password</label>
            <input className="input-field" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" required />
          </div>

          {error && <p style={{ color: 'var(--error)', fontSize: '0.875rem', margin: 0 }}>{error}</p>}

          <button className="btn-primary" type="submit" disabled={loading} style={{ justifyContent: 'center' }}>
            {loading ? (
              <>
                <span className="spinner" />
                Logging in...
              </>
            ) : (
              'Log in'
            )}
          </button>
        </form>

        <p style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
          Don't have an account? <Link to={next !== '/dashboard' ? `/register?next=${encodeURIComponent(next)}` : '/register'} className="link-underline" style={{ color: 'var(--accent-amber)' }}>Sign up</Link>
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
