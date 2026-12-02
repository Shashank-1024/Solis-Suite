import { useState } from 'react'
import api, { errorMessage } from '../api.js'

export default function BYOKModal({ onClose, onSaved, reason = 'limit' }) {
  const [apiKey, setApiKey] = useState('')
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState(null)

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
        setTesting(false)
        return
      }
      await api.patch('/api/profile', { groq_api_key: apiKey })
      onSaved?.()
    } catch (err) {
      setError(errorMessage(err, 'Something went wrong saving your key. Please try again.'))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.5)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '1.5rem',
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{ maxWidth: '480px', width: '100%', borderRadius: 'var(--radius-xl)' }}
        onClick={e => e.stopPropagation()}
      >
        <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem', fontWeight: 700 }}>
          {reason === 'busy' ? 'Skip the queue with your own key' : "You've used your 50 free verifications"}
        </h2>
        <p style={{ margin: '0 0 1.25rem', color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.6 }}>
          {reason === 'busy'
            ? 'The shared free capacity is busy right now. Add your own free Groq API key and your verifications run on it straight away, without using your free verifications.'
            : 'Bring your own free Groq API key to keep verifying.'}{' '}
          Groq's free tier has daily limits that vary by model; see{' '}
          <a href="https://console.groq.com/settings/limits" target="_blank" rel="noreferrer" className="link-underline" style={{ color: 'var(--accent-amber)' }}>console.groq.com</a>.
        </p>

        <ol style={{ margin: '0 0 1.25rem', paddingLeft: '1.25rem', fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.8 }}>
          <li>Go to <a href="https://console.groq.com" target="_blank" rel="noreferrer" className="link-underline" style={{ color: 'var(--accent-amber)' }}>console.groq.com</a> and sign up (free)</li>
          <li>Create an API key from the dashboard</li>
          <li>Paste it below</li>
        </ol>

        <input
          className="input-field"
          type="password"
          placeholder="gsk_..."
          value={apiKey}
          onChange={e => setApiKey(e.target.value)}
          style={{ marginBottom: '1rem' }}
        />

        {error && (
          <p style={{ color: 'var(--error)', fontSize: '0.875rem', margin: '0 0 1rem' }}>{error}</p>
        )}

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            className="btn-primary"
            onClick={handleTestAndSave}
            disabled={testing}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            {testing ? (
              <>
                <span className="spinner" />
                Testing...
              </>
            ) : (
              'Test & Save'
            )}
          </button>
          <button className="btn-secondary" onClick={onClose} style={{ flex: 1, justifyContent: 'center' }}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
