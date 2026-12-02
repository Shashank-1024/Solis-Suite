import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import AmbientOrbs from '../components/AmbientOrbs.jsx'
import api, { errorMessage } from '../api.js'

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
  const [version, setVersion] = useState(null)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState(null)

  useEffect(() => {
    api.get('/api/optima/info')
      .then(res => setVersion(res.data.version))
      .catch(() => {})
  }, [])

  // The zip is never a public file: ask the API for a 60-second download token (requires a
  // session), then navigate to the token URL so the browser downloads the attachment.
  async function handleDownload() {
    setDownloading(true)
    setDownloadError(null)
    try {
      const res = await api.post('/api/optima/download-token')
      window.location.assign(res.data.url)
    } catch (err) {
      setDownloadError(errorMessage(err, 'Could not start the download. Please try again.'))
    } finally {
      setDownloading(false)
    }
  }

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
        No agent? It works on its own from VS Code or the command line.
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
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="btn-secondary-optima"
              style={downloadButtonStyle}
            >
              {downloading ? 'Preparing download...' : `Download Optima${version ? ` ${version}` : ''} (.zip)`}
            </button>
          ) : (
            <Link
              to="/login?next=/optima"
              className="btn-secondary-optima"
              style={downloadButtonStyle}
            >
              Log in to download
            </Link>
          )}
          {!loading && !user && (
            <p style={{ margin: '0.5rem 0 0', color: 'var(--text-secondary)', fontSize: '0.8125rem' }}>
              No account? <Link to="/register?next=/optima" className="link-underline">Sign up free</Link>.
            </p>
          )}
          {downloadError && (
            <p style={{ color: 'var(--error)', fontSize: '0.875rem', margin: '0.5rem 0 0' }}>{downloadError}</p>
          )}
        </div>

        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>2. Run the installer</h3>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Open a terminal in the Optima folder and run:
          </p>
          <CodeBlock>{`install.bat     (Windows)\n./install.sh    (macOS / Linux)`}</CodeBlock>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            You need Python 3.12 (3.11 and 3.13 also work). The installer creates a virtual
            environment and installs dependencies. If it finds VS Code's <code>code</code> command it
            installs the bundled VS Code extension, and if it finds Claude Code it registers Optima
            with <code>claude mcp add</code>. Neither is required. Add <code>--dry-run</code> to see
            every step without changing anything.
          </p>
        </div>

        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>3. Connect Claude Code (optional)</h3>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            If the installer didn't register Optima (e.g. Claude Code CLI wasn't found on
            your PATH), run this command manually in your terminal. The installer prints it with your paths filled in:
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
          <p style={{ margin: '0.75rem 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            No AI agent? In VS Code, open your project and run <code>Optima: Register This Workspace</code>.
            Or use the same commands from a terminal in the Optima folder:
          </p>
          <CodeBlock>{`venv\\Scripts\\python.exe cli.py health\nvenv\\Scripts\\python.exe cli.py "register MyProject C:\\path\\to\\MyProject"`}</CodeBlock>
        </div>

        <div>
          <h3 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: '0 0 0.5rem' }}>New in Optima 0.12</h3>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            <strong>Works without an AI agent.</strong> All 37 tools run from the VS Code extension and the
            command line, not just from Claude Code.
          </p>
          <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            <strong>Change Log.</strong> See who changed which lines of which file, you or an AI agent.
            It is stored on your machine and records metadata only, never code.
          </p>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            <strong>Readable tables.</strong> Project lists, drift history and reports show as proper tables
            in VS Code and as aligned tables in the terminal.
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
