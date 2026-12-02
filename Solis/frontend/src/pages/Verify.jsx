import { useEffect, useState } from 'react'
import api, { errorCode, errorMessage } from '../api.js'
import VerdictSummary from '../components/VerdictSummary.jsx'
import RequirementBreakdown from '../components/RequirementBreakdown.jsx'
import DangerFlags from '../components/DangerFlags.jsx'
import CompletenessCheck from '../components/CompletenessCheck.jsx'
import CorrectionPromptCTA from '../components/CorrectionPromptCTA.jsx'
import BYOKModal from '../components/BYOKModal.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'
import { formatRelativeTime } from '../relativeTime.js'

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  )
}

function HistorySidebar({ verifications, activeId, onSelect, onNew, onDelete, confirmDeleteId, setConfirmDeleteId }) {
  return (
    <aside
      style={{
        width: '260px',
        flexShrink: 0,
        alignSelf: 'stretch',
        background: 'var(--bg-secondary)',
        borderRight: '1px solid var(--border)',
        padding: '1.5rem 1rem',
      }}
    >
      <button
        onClick={onNew}
        className="btn-primary"
        style={{
          width: '100%',
          justifyContent: 'center',
          background: 'var(--veritas-gradient)',
          fontSize: '0.875rem',
          padding: '0.6rem 1rem',
          marginBottom: '1.25rem',
        }}
      >
        + New Verification
      </button>

      {verifications.length === 0 ? (
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.8125rem', textAlign: 'center', marginTop: '2rem' }}>
          No past verifications yet.
        </p>
      ) : (
        verifications.map(v => {
          const isActive = v.id === activeId
          const isConfirming = v.id === confirmDeleteId
          return (
            <div
              key={v.id}
              className="verify-history-row"
              onClick={() => !isConfirming && onSelect(v.id)}
              style={{
                padding: '0.625rem 0.75rem',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
                background: isActive ? 'var(--bg-tertiary)' : 'transparent',
                borderLeft: isActive ? '3px solid var(--accent-amber)' : '3px solid transparent',
                marginBottom: '0.25rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: '0.8125rem',
                      fontWeight: 500,
                      overflow: 'hidden',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                    }}
                  >
                    {v.requirement}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                    {formatRelativeTime(v.created_at)}
                  </div>
                </div>

                {!isConfirming ? (
                  <button
                    className="verify-history-delete"
                    onClick={e => { e.stopPropagation(); setConfirmDeleteId(v.id) }}
                    aria-label="Delete verification"
                    style={{
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      color: 'var(--text-secondary)',
                      padding: '0.25rem',
                      flexShrink: 0,
                      lineHeight: 0,
                    }}
                  >
                    <TrashIcon />
                  </button>
                ) : (
                  <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.3rem', flexShrink: 0 }}>
                    <span style={{ fontSize: '0.6875rem', color: 'var(--error)', whiteSpace: 'nowrap' }}>Delete this?</span>
                    <div style={{ display: 'flex', gap: '0.375rem' }}>
                      <button
                        onClick={() => onDelete(v.id)}
                        style={{
                          background: 'var(--error)',
                          border: 'none',
                          color: '#fff',
                          borderRadius: 'var(--radius-sm)',
                          padding: '0.15rem 0.5rem',
                          fontSize: '0.6875rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        Yes
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        style={{
                          background: 'none',
                          border: '1px solid var(--border)',
                          color: 'var(--text-secondary)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '0.15rem 0.5rem',
                          fontSize: '0.6875rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        })
      )}
    </aside>
  )
}

export default function Verify() {
  const [requirement, setRequirement] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [correctionPrompt, setCorrectionPrompt] = useState(null)
  // null | 'limit' (free uses spent) | 'busy' (shared free capacity rate-limited)
  const [showBYOK, setShowBYOK] = useState(null)
  const [errorOffersKey, setErrorOffersKey] = useState(false)

  const [verifications, setVerifications] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)

  const canSubmit = requirement.trim().length > 0 && code.trim().length > 0

  useEffect(() => {
    fetchVerifications()
  }, [])

  async function fetchVerifications() {
    try {
      const res = await api.get('/api/verifications')
      setVerifications(res.data.verifications)
    } catch {
      // history is a nice-to-have — a failed fetch shouldn't block the form
    }
  }

  async function handleVerify() {
    setLoading(true)
    setError(null)
    setErrorOffersKey(false)
    try {
      const res = await api.post('/api/verify', { requirement, code })
      setResult(res.data)
      setCorrectionPrompt(null)
      setActiveId(res.data.id)
      setVerifications(prev => [
        { id: res.data.id, requirement: requirement.slice(0, 80), created_at: new Date().toISOString() },
        ...prev,
      ])
    } catch (err) {
      if (err.response?.status === 402) {
        setShowBYOK('limit')
        return
      }
      setError(errorMessage(err))
      setErrorOffersKey(errorCode(err) === 'free_capacity_busy')
    } finally {
      setLoading(false)
    }
  }

  function handleReset() {
    setResult(null)
    setError(null)
    setCorrectionPrompt(null)
  }

  function handleNewVerification() {
    setResult(null)
    setError(null)
    setCorrectionPrompt(null)
    setRequirement('')
    setCode('')
    setActiveId(null)
  }

  async function handleSelectVerification(id) {
    setError(null)
    try {
      const res = await api.get(`/api/verifications/${id}`)
      setRequirement(res.data.requirement)
      setCode(res.data.code)
      setResult(res.data)
      setCorrectionPrompt(res.data.correction_prompt || null)
      setActiveId(id)
    } catch {
      setError('Could not load that verification. Please try again.')
    }
  }

  async function handleDeleteVerification(id) {
    try {
      await api.delete(`/api/verifications/${id}`)
      setVerifications(prev => prev.filter(v => v.id !== id))
      if (activeId === id) {
        setResult(null)
        setCorrectionPrompt(null)
        setRequirement('')
        setCode('')
        setActiveId(null)
      }
    } finally {
      setConfirmDeleteId(null)
    }
  }

  function handleBYOKSaved() {
    setShowBYOK(null)
    setErrorOffersKey(false)
    handleVerify()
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
    <div style={{ position: 'relative', paddingTop: '68px' }}>
      <AmbientOrbs colors={['#5B8DEF', '#2DD4A7']} />
      {showBYOK && <BYOKModal reason={showBYOK} onClose={() => setShowBYOK(null)} onSaved={handleBYOKSaved} />}

      <div style={{ position: 'relative', zIndex: 1, display: 'flex' }}>
        <HistorySidebar
          verifications={verifications}
          activeId={activeId}
          onSelect={handleSelectVerification}
          onNew={handleNewVerification}
          onDelete={handleDeleteVerification}
          confirmDeleteId={confirmDeleteId}
          setConfirmDeleteId={setConfirmDeleteId}
        />

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ maxWidth: result ? '760px' : '1000px', margin: '0 auto', padding: '2.5rem 1.5rem 4rem' }}>
            {result ? (
              <>
                <div style={{ marginBottom: '1.5rem' }}>
                  <button
                    onClick={handleReset}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent-amber)',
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
                      onUsageLimitReached={(reason) => setShowBYOK(reason || 'limit')}
                      verificationId={activeId}
                    />
                  )}

                  <RequirementBreakdown items={result.requirement_breakdown} />
                  <DangerFlags flags={result.danger_flags} />
                  <CompletenessCheck issues={result.completeness_issues} />
                </div>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0 0 0.75rem' }}>
                  <span style={{ fontWeight: 600, fontSize: '1.125rem' }}>Veritas</span>
                  <span
                    style={{
                      background: 'var(--bg-tertiary)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.15rem 0.5rem',
                      color: 'var(--text-secondary)',
                      fontSize: '0.75rem',
                    }}
                  >
                    v0.2
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <div>
                      <label style={labelStyle}>What did you ask for?</label>
                      <textarea
                        className="input-field"
                        rows={4}
                        placeholder="e.g. Build a login form with email validation and a forgot password link"
                        value={requirement}
                        onChange={e => setRequirement(e.target.value)}
                      />
                    </div>

                    <div>
                      <label style={labelStyle}>What did you get?</label>
                      <textarea
                        className="input-field"
                        rows={10}
                        placeholder="Paste the code you received here..."
                        value={code}
                        onChange={e => setCode(e.target.value)}
                        style={{ fontFamily: 'monospace' }}
                      />
                    </div>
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
                      {errorOffersKey && (
                        <div style={{ marginTop: '0.75rem' }}>
                          <button className="btn-primary" onClick={() => setShowBYOK('busy')} style={{ fontSize: '0.8125rem', padding: '0.45rem 1rem' }}>
                            Add your own Groq key
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

const labelStyle = {
  display: 'block',
  fontWeight: 600,
  fontSize: '0.875rem',
  marginBottom: '0.5rem',
  color: 'var(--text-primary)',
}
