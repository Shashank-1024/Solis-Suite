import { useState } from 'react'
import axios from 'axios'
import VerdictSummary from '../components/VerdictSummary.jsx'
import RequirementBreakdown from '../components/RequirementBreakdown.jsx'
import DangerFlags from '../components/DangerFlags.jsx'
import CompletenessCheck from '../components/CompletenessCheck.jsx'
import CorrectionPromptCTA from '../components/CorrectionPromptCTA.jsx'

export default function Verify() {
  const [requirement, setRequirement] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [correctionPrompt, setCorrectionPrompt] = useState(null)

  const canSubmit = requirement.trim().length > 0 && code.trim().length > 0

  async function handleVerify() {
    setLoading(true)
    setError(null)
    try {
      const res = await axios.post('/api/verify', { requirement, code })
      setResult(res.data)
      setCorrectionPrompt(null)
    } catch (err) {
      const msg = err.response?.data?.detail || 'Something went wrong. Please try again.'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  function handleReset() {
    setResult(null)
    setError(null)
    setCorrectionPrompt(null)
  }

  const hasIssues = result
    ? result.requirement_breakdown.some(i => i.status === 'partial' || i.status === 'missing') ||
      result.danger_flags.length > 0 ||
      result.completeness_issues.length > 0
    : false

  const issues = result
    ? {
        requirement_breakdown: result.requirement_breakdown,
        danger_flags: result.danger_flags,
        completeness_issues: result.completeness_issues,
      }
    : null

  return (
    <div style={{ paddingBottom: '4rem' }}>
      {result ? (
        <>
          <div style={{ marginBottom: '1.5rem' }}>
            <button
              onClick={handleReset}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent-blue)',
                cursor: 'pointer',
                fontSize: '0.875rem',
                fontFamily: 'inherit',
                fontWeight: 500,
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.25rem',
              }}
            >
              ← Edit and re-verify
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <VerdictSummary data={result} />

            {hasIssues && (
              <CorrectionPromptCTA
                requirement={requirement}
                code={code}
                issues={issues}
                correctionPrompt={correctionPrompt}
                onPromptGenerated={setCorrectionPrompt}
              />
            )}

            <RequirementBreakdown items={result.requirement_breakdown} />
            <DangerFlags flags={result.danger_flags} />
            <CompletenessCheck issues={result.completeness_issues} />
          </div>
        </>
      ) : (
        <>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: '0 0 0.5rem', lineHeight: 1.25 }}>
            Verify AI-generated code
          </h1>
          <p style={{ margin: '0 0 2rem', color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.6 }}>
            Paste what you asked for and what you got back. We'll check if it actually delivers — and flag anything dangerous.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div>
              <label
                style={{
                  display: 'block',
                  fontWeight: 600,
                  fontSize: '0.875rem',
                  marginBottom: '0.5rem',
                  color: 'var(--text-primary)',
                }}
              >
                What did you ask for?
              </label>
              <textarea
                className="input-field"
                rows={4}
                placeholder="e.g. Build a login form with email validation and a forgot password link"
                value={requirement}
                onChange={e => setRequirement(e.target.value)}
              />
            </div>

            <div>
              <label
                style={{
                  display: 'block',
                  fontWeight: 600,
                  fontSize: '0.875rem',
                  marginBottom: '0.5rem',
                  color: 'var(--text-primary)',
                }}
              >
                What did you get?
              </label>
              <textarea
                className="input-field"
                rows={10}
                placeholder="Paste the code you received here..."
                value={code}
                onChange={e => setCode(e.target.value)}
                style={{ fontFamily: 'monospace', fontSize: '0.875rem' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                className="btn-primary"
                onClick={handleVerify}
                disabled={!canSubmit || loading}
                style={{ minWidth: '180px', justifyContent: 'center' }}
              >
                {loading ? (
                  <>
                    <span className="spinner" />
                    Analyzing...
                  </>
                ) : (
                  'Verify Code'
                )}
              </button>
            </div>

            {error && (
              <div
                style={{
                  borderLeft: '3px solid var(--error)',
                  background: 'rgba(232,93,117,0.08)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.875rem 1rem',
                  color: 'var(--error)',
                  fontSize: '0.9rem',
                  lineHeight: 1.55,
                }}
              >
                {error}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
