import claudeLogo from '../assets/brand-logos/Claude_Logo_1.png'
import openaiLogo from '../assets/brand-logos/OpenAI-black-monoblossom.png'
import vscodeLogo from '../assets/brand-logos/vscode-icon.png'
import geminiLogo from '../assets/brand-logos/gemini-logo-clean.png'

const imgStyle = { height: '24px', width: 'auto', objectFit: 'contain' }

// Claude's and Gemini's assets already bundle their wordmark into the image, so
// those two skip the separate text label that VS Code and ChatGPT (icon-only) get.
const TOOLS = [
  { key: 'vscode', img: vscodeLogo, alt: 'VS Code', label: 'VS Code' },
  { key: 'claude', img: claudeLogo, alt: 'Claude', label: null },
  { key: 'chatgpt', img: openaiLogo, alt: 'ChatGPT', label: 'ChatGPT' },
  { key: 'gemini', img: geminiLogo, alt: 'Gemini', label: null },
]

export default function WorksWithRow() {
  return (
    <section style={{ position: 'relative', zIndex: 1, maxWidth: '1100px', margin: '0 auto', padding: '3rem 2rem' }}>
      <p
        style={{
          textAlign: 'center',
          color: 'var(--text-secondary)',
          fontSize: '0.8125rem',
          fontWeight: 500,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          marginBottom: '2rem',
        }}
      >
        Works alongside the tools you already use
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: '48px' }}>
        {TOOLS.map(tool => (
          <div key={tool.key} className="works-with-chip">
            <div className="flex items-center gap-2 opacity-50 grayscale hover:opacity-100 hover:grayscale-0 transition-all duration-200">
              <img src={tool.img} alt={tool.alt} style={imgStyle} />
              {tool.label && <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>{tool.label}</span>}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
