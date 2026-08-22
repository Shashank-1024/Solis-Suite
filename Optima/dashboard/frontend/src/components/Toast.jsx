import { useEffect } from 'react'

export default function Toast({ message, type = 'success', onDismiss }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 3000)
    return () => clearTimeout(timer)
  }, [onDismiss])

  const borderColor = type === 'success' ? 'var(--success)' : 'var(--error)'

  return (
    <div style={{
      position: 'fixed',
      bottom: '24px',
      right: '24px',
      zIndex: 1000,
      background: 'var(--bg-secondary)',
      border: '1px solid var(--border)',
      borderLeft: `4px solid ${borderColor}`,
      borderRadius: 'var(--radius-md)',
      boxShadow: 'var(--shadow-lg)',
      padding: '12px 20px',
      color: 'var(--text-primary)',
      fontSize: '0.875rem',
      fontWeight: 500,
      maxWidth: '320px',
      animation: 'fadeInUp 0.2s ease',
    }}>
      {message}
    </div>
  )
}
