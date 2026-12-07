import { useState } from 'react'
import { Link } from 'react-router-dom'
import useScrollReveal from '../hooks/useScrollReveal.js'
import ProductCard from '../components/ProductCard.jsx'
import CursorGrid from '../components/CursorGrid.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'
import WorksWithRow from '../components/WorksWithRow.jsx'
import { useAuth } from '../context/AuthContext.jsx'

function RevealSection({ children, style }) {
  const ref = useScrollReveal()
  return (
    <section ref={ref} className="scroll-reveal" style={style}>
      {children}
    </section>
  )
}

export default function Landing() {
  const { user } = useAuth()
  const [hoveredProduct, setHoveredProduct] = useState(null) // null | 'optima' | 'veritas'

  const glowColors =
    hoveredProduct === 'optima' ? ['#5B8DEF', '#8B5CF6'] :
    hoveredProduct === 'veritas' ? ['#5B8DEF', '#2DD4A7'] :
    ['#F0A842', '#E85D75']

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      {/* Cursor-reactive grid — furthest back, behind the ambient orbs and hero content */}
      <CursorGrid glowColors={glowColors} />

      {/* Ambient gradient orbs */}
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />

      {/* Hero */}
      <section style={{ position: 'relative', zIndex: 1, padding: '10rem 2rem 6rem', maxWidth: '1100px', margin: '0 auto', textAlign: 'center' }}>
        <h1
          style={{
            fontSize: 'clamp(2.75rem, 7vw, 5rem)',
            fontWeight: 800,
            letterSpacing: '-0.03em',
            lineHeight: 1.05,
            margin: '0 0 1.5rem',
          }}
        >
          Build with AI,<br />
          <span className="gradient-text">without losing the plot.</span>
        </h1>

        <p style={{ fontSize: '1.1875rem', color: 'var(--text-secondary)', maxWidth: '620px', margin: '0 auto 2.5rem', lineHeight: 1.65 }}>
          Optima keeps every AI agent on your project's spec and shows which changes were
          yours and which were AI's. Veritas checks the code it gives you.
        </p>

        <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link to={user ? '/dashboard' : '/register'} className="btn-primary" style={{ fontSize: '1rem', padding: '0.9rem 2.25rem', textDecoration: 'none' }}>
            {user ? 'Go to Dashboard' : 'Get Started Free'}
          </Link>
        </div>
      </section>

      <WorksWithRow />

      {/* Bento grid — products */}
      <RevealSection style={{ position: 'relative', zIndex: 1, maxWidth: '1100px', margin: '0 auto', padding: '2rem' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, 1fr)',
            gap: '1.5rem',
          }}
        >
          <ProductCard
            name="Optima"
            gradientClass="gradient-text-optima"
            tagline="Persistent spec memory for your AI coding agents. Keeps their understanding of the project aligned with what you actually meant."
            features={[
              '37 MCP tools for spec-aware development',
              'Drift detection, plus a Change Log of your edits vs AI edits',
              'Runs locally — with your AI agent, or on its own from VS Code and the CLI',
            ]}
            onMouseEnter={() => setHoveredProduct('optima')}
            onMouseLeave={() => setHoveredProduct(null)}
          />
          <ProductCard
            name="Veritas"
            gradientClass="gradient-text-veritas"
            tagline="Paste what you asked a chatbot for and what it gave back. Veritas checks the code actually does it — and flags what's dangerous."
            features={[
              'Requirement-by-requirement breakdown',
              'Safety flags for credentials, injection, and more',
              'One-click correction prompts to paste back',
            ]}
            onMouseEnter={() => setHoveredProduct('veritas')}
            onMouseLeave={() => setHoveredProduct(null)}
          />
        </div>
      </RevealSection>

      <div style={{ maxWidth: '1100px', margin: '3rem auto', padding: '0 2rem' }}>
        <hr className="divider-gradient" />
      </div>

      {/* How it works preview */}
      <RevealSection style={{ position: 'relative', zIndex: 1, maxWidth: '1100px', margin: '0 auto', padding: '2rem', textAlign: 'center' }}>
        <h2 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 3rem' }}>
          Two products, one simple idea
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.5rem' }}>
          {[
            { step: '01', title: 'Ask AI for something', desc: 'A spec, a feature, a piece of code — from any chatbot or your editor.' },
            { step: '02', title: 'Solis checks it', desc: 'Optima tracks drift against your spec. Veritas verifies code against your ask.' },
            { step: '03', title: 'You get the truth', desc: 'A clear verdict, flagged risks, and a prompt to fix what is wrong.' },
          ].map(item => (
            <div key={item.step} className="card card-hover" style={{ textAlign: 'left' }}>
              <span className="gradient-text" style={{ fontSize: '0.875rem', fontWeight: 700 }}>{item.step}</span>
              <h3 style={{ margin: '0.5rem 0', fontSize: '1.0625rem', fontWeight: 700 }}>{item.title}</h3>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem', lineHeight: 1.6 }}>{item.desc}</p>
            </div>
          ))}
        </div>
      </RevealSection>

      {/* Stats */}
      <RevealSection style={{ position: 'relative', zIndex: 1, maxWidth: '1100px', margin: '0 auto', padding: '3rem 2rem' }}>
        <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '2rem', textAlign: 'center' }}>
          {[
            { value: '50', label: 'free verifications, no card required' },
            { value: '37', label: 'MCP tools shipped in Optima' },
            { value: '$0', label: 'after that, with your own free Groq key' },
          ].map(stat => (
            <div key={stat.label}>
              <div className="gradient-text" style={{ fontSize: '2.5rem', fontWeight: 800 }}>{stat.value}</div>
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '0.25rem' }}>{stat.label}</div>
            </div>
          ))}
        </div>
      </RevealSection>
    </div>
  )
}
