import { Link } from 'react-router-dom'
import AmbientOrbs from '../components/AmbientOrbs.jsx'

export default function Pricing() {
  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '640px', margin: '0 auto', padding: '8rem 2rem 6rem', textAlign: 'center' }}>
        <h1 style={{ fontSize: '2.5rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.75rem' }}>
          Simple, honest pricing
        </h1>
        <p style={{ color: 'var(--text-secondary)', margin: '0 0 3rem', fontSize: '1rem' }}>
          There's only one tier right now — no fine print, no upsells.
        </p>

        <div className="card card-hover" style={{ textAlign: 'left', padding: '2.5rem', borderRadius: 'var(--radius-xl)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', marginBottom: '0.5rem' }}>
            <span className="gradient-text" style={{ fontSize: '2.5rem', fontWeight: 800 }}>Free</span>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.65, margin: '0 0 1.5rem' }}>
            50 verifications included on us. After that, bring your own free Groq API key, at no
            cost to you. Groq's free tier has daily limits that vary by model; see console.groq.com.
          </p>

          <ul style={{ margin: '0 0 1.75rem', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {[
              '50 free Veritas verifications, no card required',
              'Full access to Optima, unlimited, running locally',
              'BYOK unlocks unlimited verifications after your free tier',
              'No expiring trials, no feature gating',
            ].map((f, i) => (
              <li key={i} style={{ display: 'flex', gap: '0.5rem', fontSize: '0.9375rem' }}>
                <span style={{ color: 'var(--success)', fontWeight: 700 }}>✓</span>
                {f}
              </li>
            ))}
          </ul>

          <Link to="/register" className="btn-primary" style={{ width: '100%', justifyContent: 'center', textDecoration: 'none' }}>
            Get Started Free
          </Link>
        </div>

        <p style={{ marginTop: '2rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
          Paid tiers may come later as Solis grows — nothing you rely on today will
          suddenly require payment.
        </p>
      </div>
    </div>
  )
}
