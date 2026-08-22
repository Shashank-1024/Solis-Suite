import { useAuth } from '../context/AuthContext.jsx'
import UsageBar from '../components/UsageBar.jsx'
import ActivityCalendar from '../components/ActivityCalendar.jsx'
import UsageRing from '../components/UsageRing.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'

const DOWNLOADS = [
  {
    name: 'Download Optima',
    desc: 'The local MCP server that gives Claude Code persistent spec memory.',
    href: 'https://github.com/shashank/optima/releases/latest',
    disabled: false,
    cta: 'Download',
  },
  {
    name: 'Veritas Browser Extension',
    desc: 'Verify code straight from any chatbot tab, no copy-paste needed.',
    disabled: true,
    cta: 'Coming Soon',
  },
  {
    name: 'Veritas VS Code Extension',
    desc: 'Run verification on selected code without leaving your editor.',
    disabled: true,
    cta: 'Coming Soon',
  },
]

export default function Dashboard() {
  const { user } = useAuth()
  const username = user?.username || 'there'

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '900px', margin: '0 auto', padding: 'var(--page-pad-top) 2rem var(--page-pad-bottom)' }}>
        <h1 style={{ fontSize: '2rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.5rem' }}>
          Welcome back, {username}
        </h1>
        <p style={{ color: 'var(--text-secondary)', margin: '0 0 2.5rem' }}>
          Here's where things stand.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--section-gap)' }}>
          <UsageBar />

          <div>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 700, margin: '0 0 1rem' }}>Your Activity</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.25rem' }}>
              <div className="card" style={{ flex: '1 1 520px', minWidth: 0 }}>
                <ActivityCalendar />
              </div>
              <div className="card" style={{ flex: '1 1 240px', maxWidth: '320px' }}>
                <h3 style={{ margin: '0 0 1rem', fontSize: '0.9375rem', fontWeight: 700 }}>Usage split</h3>
                <UsageRing />
              </div>
            </div>
          </div>

          <div>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 700, margin: '0 0 1rem' }}>Downloads & Extensions</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.25rem' }}>
              {DOWNLOADS.map(d => (
                <div key={d.name} className={d.disabled ? 'card' : 'card card-hover'} style={{ opacity: d.disabled ? 0.6 : 1 }}>
                  <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.9375rem', fontWeight: 700 }}>{d.name}</h3>
                  <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.8125rem', lineHeight: 1.5 }}>{d.desc}</p>
                  {d.disabled ? (
                    <span className="btn-secondary" style={{ width: '100%', justifyContent: 'center', cursor: 'not-allowed', opacity: 0.6 }}>
                      {d.cta}
                    </span>
                  ) : (
                    <a href={d.href} target="_blank" rel="noreferrer" className="btn-secondary" style={{ width: '100%', justifyContent: 'center', textDecoration: 'none', display: 'flex' }}>
                      {d.cta}
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
