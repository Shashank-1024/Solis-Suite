import { Link } from 'react-router-dom'
import SolisLogo from './SolisLogo.jsx'

const LINKS = [
  { to: '/', label: 'Home' },
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/optima', label: 'Optima' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/faq', label: 'FAQ' },
]

export default function Footer() {
  return (
    <footer style={{ borderTop: '1px solid var(--border)', padding: '3rem 2rem 2.5rem', marginTop: '4rem' }}>
      <div
        style={{
          maxWidth: '1200px',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.5rem',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.75rem', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <SolisLogo size={28} />
            <span className="gradient-text" style={{ fontSize: '1.25rem', fontWeight: 800 }}>
              Solis
            </span>
          </div>
          <nav style={{ display: 'flex', flexWrap: 'wrap', gap: '1.5rem' }}>
            {LINKS.map(link => (
              <Link
                key={link.to}
                to={link.to}
                className="link-underline"
                style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <hr className="divider-gradient" />
        <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          Built by Shashank.
        </p>
      </div>
    </footer>
  )
}
