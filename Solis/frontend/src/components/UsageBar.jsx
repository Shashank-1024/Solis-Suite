import { useEffect, useState } from 'react'
import api from '../api.js'

const FREE_LIMIT = 50

function barColor(count) {
  if (count < 30) return 'var(--success)'
  if (count < 45) return 'var(--warning)'
  return 'var(--error)'
}

export default function UsageBar() {
  const [profile, setProfile] = useState(null)
  const [apiKey, setApiKey] = useState('')
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    api.get('/api/profile').then(res => {
      setProfile(res.data)
    }).catch(() => setProfile({ usage_count: 0, has_groq_key: false }))
  }, [])

  async function handleTestAndSave() {
    if (!apiKey.trim()) {
      setError('Please paste a Groq API key.')
      return
    }
    setTesting(true)
    setError(null)
    try {
      const testRes = await api.post('/api/test-groq-key', { api_key: apiKey })
      if (!testRes.data.valid) {
        setError(testRes.data.error || 'That key did not work. Double-check it and try again.')
        return
      }
      await api.patch('/api/profile', { groq_api_key: apiKey })
      setProfile(p => ({ ...p, has_groq_key: true }))
      setApiKey('')
    } catch {
      setError('Something went wrong saving your key. Please try again.')
    } finally {
      setTesting(false)
    }
  }

  if (profile === null) return null

  const usageCount = profile.usage_count ?? 0
  const hasGroqKey = !!profile.has_groq_key

  if (hasGroqKey) {
    return (
      <div className="card">
        <span style={{ fontWeight: 700, fontSize: '0.9375rem', color: 'var(--success)' }}>
          ✓ Groq connected — unlimited verifications
        </span>
      </div>
    )
  }

  if (usageCount >= FREE_LIMIT) {
    return (
      <div className="card">
        <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.125rem', fontWeight: 700 }}>
          You've used your 50 free verifications
        </h2>
        <p style={{ margin: '0 0 1.25rem', color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.6 }}>
          Add a free Groq API key to keep verifying — takes about 30 seconds, no credit card needed.
        </p>

        <ol style={{ margin: '0 0 1.25rem', paddingLeft: '1.25rem', fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.8 }}>
          <li>Go to <a href="https://console.groq.com" target="_blank" rel="noreferrer" className="link-underline" style={{ color: 'var(--accent-amber)' }}>console.groq.com</a> and sign up (free)</li>
          <li>Click "API Keys" in the left menu</li>
          <li>Click "Create API Key" and copy it</li>
          <li>Paste it below</li>
        </ol>

        <input
          className="input-field"
          type="password"
          placeholder="gsk_..."
          value={apiKey}
          onChange={e => setApiKey(e.target.value)}
          style={{ marginBottom: '1rem', maxWidth: '320px' }}
        />

        {error && (
          <p style={{ color: 'var(--error)', fontSize: '0.875rem', margin: '0 0 1rem' }}>{error}</p>
        )}

        <button className="btn-primary" onClick={handleTestAndSave} disabled={testing}>
          {testing ? (
            <>
              <span className="spinner" />
              Testing...
            </>
          ) : (
            'Test & Save'
          )}
        </button>
      </div>
    )
  }

  const pct = Math.min(100, (usageCount / FREE_LIMIT) * 100)

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
        <span style={{ fontWeight: 600, fontSize: '0.9375rem' }}>Free verifications</span>
        <span style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
          {Math.min(usageCount, FREE_LIMIT)} of {FREE_LIMIT} used
        </span>
      </div>
      <div style={{ height: '8px', borderRadius: '999px', background: 'var(--bg-tertiary)', overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            background: barColor(usageCount),
            borderRadius: '999px',
            transition: 'width 0.4s ease-out, background 0.4s ease-out',
          }}
        />
      </div>
    </div>
  )
}
