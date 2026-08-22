import { useState } from 'react'
import axios from 'axios'
import CorrectionPromptDisplay from './CorrectionPromptDisplay.jsx'

export default function CorrectionPromptCTA({
  requirement,
  code,
  issues,
  correctionPrompt,
  onPromptGenerated,
}) {
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState(null)

  async function handleGenerate() {
    setGenerating(true)
    setError(null)
    try {
      const res = await axios.post('/api/generate-correction-prompt', {
        requirement,
        code,
        issues,
      })
      onPromptGenerated(res.data.correction_prompt)
    } catch (err) {
      const msg = err.response?.data?.detail || 'Something went wrong. Please try again.'
      setError(msg)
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
