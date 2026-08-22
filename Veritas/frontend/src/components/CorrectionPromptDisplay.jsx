import { useState } from 'react'

export default function CorrectionPromptDisplay({ prompt, onGenerateAgain }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(prompt)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // fallback for environments where clipboard API isn't available
      const el = document.createElement('textarea')
      el.value = prompt
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
  }

  return (
    <div className="card">
      <h2 style={{ margin: '0 0 0.25rem', fontSize: '1rem', fontWeight: 600 }}>
        Your Correction Prompt
      </h2>
      <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
        Copy this and paste it back into your chatbot conversation.
      </p>

      <div
        style={{
          background: 'var(--bg-tertiary)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
          padding: '1rem',
          maxHeight: '400px',
          overflowY: 'auto',
          fontSize: '0.9rem',
          lineHeight: 1.65,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          color: 'var(--text-primary)',
          marginBottom: '1rem',
        }}
      >
        {prompt}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.75rem' }}>
        <button
          className="btn-primary"
          onClick={handleCopy}
          style={{ justifyContent: 'center', minWidth: '160px' }}
        >
          {copied ? (
            <span style={{ color: '#fff', display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
              <span style={{ fontSize: '1rem' }}>✓</span> Copied!
            </span>
          ) : (
            'Copy Prompt'
          )}
        </button>

        <button
          onClick={onGenerateAgain}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
            fontSize: '0.8125rem',
            fontFamily: 'inherit',
            fontWeight: 500,
            padding: 0,
            textDecoration: 'underline',
            textUnderlineOffset: '2px',
          }}
        >
          Generate Again
        </button>
      </div>
    </div>
  )
}
