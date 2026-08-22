import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import SolisLogo from './SolisLogo.jsx'

const NAV_LINKS = [
  { to: '/', label: 'Home' },
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/faq', label: 'FAQ' },
]

export default function NavBar() {
  const { user } = useAuth()

  return (
    <header className="navbar-glass" style={{ height: '68px' }}>
      <div
        style={{
          maxWidth: '1200px',
          margin: '0 auto',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 2rem',
        }}
      >
        <Link
          to="/"
          style={{ display: 'flex', alignItems: 'center', gap: '10px', textDecoration: 'none' }}
        >
          <SolisLogo size={28} />
          <span
            className="gradient-text"
            style={{ fontSize: '1.5rem', fontWeight: 800, letterSpacing: '-0.02em' }}
          >
            Solis
          </span>
        </Link>

        <nav style={{ display: 'flex', gap: '2rem', position: 'absolute', left: '50%', transform: 'translateX(-50%)' }}>
          {NAV_LINKS.map(link => (
            <Link
              key={link.to}
              to={link.to}
              className="link-underline"
              style={{ fontSize: '0.9375rem', fontWeight: 500, color: 'var(--text-primary)' }}
            >
              {link.label}
            </Link>
          ))}
          <Link
            to="/optima"
            className="link-underline link-underline-optima"
            style={{ fontSize: '0.9375rem', fontWeight: 500, color: 'var(--text-primary)' }}
          >
            Optima
          </Link>
          <Link
            to={user ? '/verify' : '/login'}
            className="link-underline link-underline-veritas"
            style={{ fontSize: '0.9375rem', fontWeight: 500, color: 'var(--text-primary)' }}
          >
            Veritas
          </Link>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {user && (
            <Link
              to="/dashboard"
              className="link-underline"
              style={{ fontSize: '0.9375rem', fontWeight: 500, color: 'var(--text-primary)' }}
            >
              Dashboard
            </Link>
          )}

          {user ? (
            <Link to="/settings" className="btn-secondary" style={{ padding: '0.6rem 1.25rem', fontSize: '0.875rem', textDecoration: 'none' }}>
              Settings
            </Link>
          ) : (
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <Link to="/login" className="btn-secondary" style={{ padding: '0.6rem 1.25rem', fontSize: '0.875rem', textDecoration: 'none' }}>
                Log in
              </Link>
              <Link to="/register" className="btn-primary" style={{ padding: '0.6rem 1.25rem', fontSize: '0.875rem', textDecoration: 'none' }}>
                Sign up
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
