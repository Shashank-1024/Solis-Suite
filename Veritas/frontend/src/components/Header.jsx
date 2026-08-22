import { useState } from 'react'
import { getTheme, toggleTheme } from '../theme.js'

export default function Header() {
  const [dark, setDark] = useState(getTheme() === 'dark')

  function handleToggle() {
    const next = toggleTheme()
    setDark(next === 'dark')
  }

  return (
    <header
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: '64px',
        background: 'var(--bg-secondary)',
        borderBottom: '1px solid var(--border)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 2rem',
      }}
    >
      <span
        className="gradient-text"
        style={{ fontSize: '1.375rem', fontWeight: 700, letterSpacing: '-0.02em' }}
      >
        Veritas
      </span>

      <button
        onClick={handleToggle}
        aria-label="Toggle theme"
        style={{
          background: 'var(--bg-tertiary)',
          border: '1px solid var(--border)',
          borderRadius: '999px',
          cursor: 'pointer',
          padding: '3px',
          width: '52px',
          height: '28px',
          position: 'relative',
          transition: 'background 0.2s',
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <span
          style={{
            position: 'absolute',
            left: dark ? 'calc(100% - 24px)' : '3px',
            width: '22px',
            height: '22px',
            borderRadius: '50%',
            background: 'var(--accent-gradient)',
            transition: 'left 0.2s',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '11px',
          }}
        >
          {dark ? '🌙' : '☀️'}
        </span>
      </button>
    </header>
  )
}
