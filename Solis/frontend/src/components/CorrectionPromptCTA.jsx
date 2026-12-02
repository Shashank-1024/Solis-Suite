import { useState } from 'react'
import api, { errorCode, errorMessage } from '../api.js'
import CorrectionPromptDisplay from './CorrectionPromptDisplay.jsx'

export default function CorrectionPromptCTA({
  requirement,
  code,
  issues,
  correctionPrompt,
  onPromptGenerated,
  onUsageLimitReached,
  verificationId,
}) {
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState(null)
  const [errorOffersKey, setErrorOffersKey] = useState(false)

  async function handleGenerate() {
    setGenerating(true)
    setError(null)
    setErrorOffersKey(false)
    try {
      const res = await api.post('/api/generate-correction-prompt', {
        requirement,
        code,
        issues,
        verification_id: verificationId,
      })
      onPromptGenerated(res.data.correction_prompt)
    } catch (err) {
      if (err.response?.status === 402) {
        onUsageLimitReached?.('limit')
        return
      }
      setError(errorMessage(err))
      setErrorOffersKey(errorCode(err) === 'free_capacity_busy')
    } finally {
      setGenerating(false)
    }
  }

  if (correctionPrompt) {
    return (
      <CorrectionPromptDisplay
        prompt={correctionPrompt}
        onGenerateAgain={() => {
          onPromptGenerated(null)
          setError(null)
        }}
      />
    )
  }

  return (
    <div className="card">
      <h2 style={{ margin: '0 0 0.5rem', fontSize: '1rem', fontWeight: 600 }}>
        Want this fixed?
      </h2>
      <p style={{ margin: '0 0 1.25rem', color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6 }}>
        Generate a ready-to-paste message for your chatbot that explains exactly what needs to change.
      </p>

      <button
        className="btn-primary"
        onClick={handleGenerate}
        disabled={generating}
        style={{ justifyContent: 'center', minWidth: '220px' }}
      >
        {generating ? (
          <>
            <span className="spinner" />
            Generating...
          </>
        ) : (
          'Generate Correction Prompt'
        )}
      </button>

      {error && (
        <div
          style={{
            marginTop: '1rem',
            borderLeft: '3px solid var(--error)',
            background: 'rgba(232,93,117,0.08)',
            borderRadius: 'var(--radius-md)',
            padding: '0.75rem 1rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ color: 'var(--error)', fontSize: '0.875rem' }}>{error}</span>
          {errorOffersKey && (
            <button className="btn-primary" onClick={() => onUsageLimitReached?.('busy')} style={{ fontSize: '0.8125rem', padding: '0.35rem 0.9rem' }}>
              Add your own Groq key
            </button>
          )}
          <button
            onClick={() => setError(null)}
            style={{
              background: 'none',
              border: '1px solid var(--error)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--error)',
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontFamily: 'inherit',
              fontWeight: 500,
              padding: '0.25rem 0.75rem',
              flexShrink: 0,
            }}
          >
            Try Again
          </button>
        </div>
      )}
    </div>
  )
}
