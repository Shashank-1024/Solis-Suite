import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'

function CodeBlock({ children }) {
  return (
    <pre
      style={{
        background: 'var(--bg-tertiary)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        padding: '1rem 1.25rem',
        fontSize: '0.85rem',
        overflowX: 'auto',
        margin: '0 0 1rem',
      }}
    >
      <code>{children}</code>
    </pre>
  )
}

export default function Optima() {
  const { user, loading } = useAuth()
  const downloadButtonStyle = { fontSize: '0.875rem', padding: '0.6rem 1.25rem', textDecoration: 'none' }

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#5B8DEF', '#8B5CF6']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '760px', margin: '0 auto', padding: '8rem 2rem 6rem' }}>
      <h1
        className="gradient-text-optima"
        style={{ fontSize: '2.5rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.75rem', textAlign: 'center' }}
      >
        Optima runs locally, alongside your AI coding agent
      </h1>
      <p style={{ textAlign: 'center', color: 'var(--text-secondary)', margin: '0 0 3rem', fontSize: '0.9375rem', lineHeight: 1.65 }}>
        Optima is a local MCP server — it installs on your machine and gives Claude
        Code persistent memory of your project spec, with deep native integration via
        MCP. It also keeps Cursor, Codex, and Antigravity in sync automatically by
        generating and updating their native config files whenever your spec changes.
        Nothing is uploaded to Solis.
      </p>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>1. Download Optima</h3>
          <p style={{ margin: '0 0 0.75rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Download the zip, extract it anywhere on your machine (e.g. <code>C:\Users\YourName\Optima</code>),
            then open a terminal inside that folder for the next step.
          </p>
          {loading ? null : user ? (
            <a
              href="/downloads/optima.zip"
              download
              className="btn-secondary-optima"
              style={downloadButtonStyle}
            >
              Download Optima (.zip)
            </a>
          ) : (
            <Link
              to="/register?redirect=optima"
              className="btn-secondary-optima"
              style={downloadButtonStyle}
            >
              Sign up to download
            </Link>
          )}
        </div>

        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>2. Run the installer</h3>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Open a terminal in the Optima folder and run:
          </p>
          <CodeBlock>{`install.bat   (Windows)\ninstall.sh    (macOS / Linux)`}</CodeBlock>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            This creates a virtual environment, installs dependencies, and automatically
            attempts to register Optima with Claude Code using the <code>claude mcp add</code> command.
          </p>
        </div>

        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>3. Confirm registration (if auto-registration didn't work)</h3>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            If the installer couldn't auto-register (e.g. Claude Code CLI wasn't found on
            your PATH), run this command manually in your terminal:
          </p>
          <CodeBlock>{`claude mcp add optima "C:\\Users\\YourName\\Optima\\venv\\Scripts\\python.exe" -- "C:\\Users\\YourName\\Optima\\server.py"`}</CodeBlock>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Then restart Claude Code.
          </p>
        </div>

        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>4. Start using Optima</h3>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Inside Claude Code, just talk to Optima using natural language with the{' '}
            <code>optima:</code> prefix — no need to remember exact function names or syntax.
            Try these to get started:
          </p>
          <CodeBlock>{`optima: health\noptima: register MyProject C:\\path\\to\\MyProject\noptima: get spec for MyProject\noptima: session context for MyProject`}</CodeBlock>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Optima understands natural phrasing — "optima: show my registered projects" or
            "optima: check drift for MyProject" all work too.
          </p>
        </div>

        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.8125rem' }}>
          Full tool reference and setup notes live in Optima's own README, included with the download.
        </p>
      </div>
      </div>
    </div>
  )
}
