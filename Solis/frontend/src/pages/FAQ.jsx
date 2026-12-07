import { useState } from 'react'
import AmbientOrbs from '../components/AmbientOrbs.jsx'

const QUESTIONS = [
  {
    q: 'Do you store my code?',
    a: 'No. Code you paste into Veritas is sent to Groq for analysis and returned to you — Solis does not persist your requirements or code in its database. Only your account profile and usage count are stored.',
  },
  {
    q: 'Is my Groq API key safe?',
    a: 'Your key is stored securely in our database and is only ever used server-side to make requests on your behalf. It is never sent to the browser or exposed in API responses — Settings only ever shows a masked version.',
  },
  {
    q: "What's the difference between Optima and Veritas?",
    a: 'Optima runs locally alongside your AI coding agents, giving them persistent memory of your project spec so they stay aligned with what you actually meant. Veritas is a hosted, web-based tool for checking any AI chatbot\'s code output against what you asked for.',
  },
  {
    q: 'Does Veritas work with any programming language?',
    a: 'Yes. Veritas detects the language automatically and analyzes accordingly — it isn\'t limited to a specific stack.',
  },
  {
    q: 'Can I use this without a Groq API key?',
    a: 'Yes — every account gets 50 free verifications using Solis\'s shared key, no key required. You only need your own key once you go past that limit.',
  },
  {
    q: 'What happens after my 50 free uses?',
    a: 'You\'ll be prompted to add your own free Groq API key. Groq\'s free tier costs nothing; it has daily limits that vary by model (see console.groq.com). Verification continues without any payment to Solis.',
  },
  {
    q: 'Is Optima only for Claude Code?',
    a: 'No. Optima is built as an MCP server for Claude Code, but it also works without any AI agent, from its VS Code extension or its command line. It generates config files (.cursorrules, AGENTS.md, .antigravity) so other AI coding assistants can stay in sync with the same spec.',
  },
  {
    q: 'Does Optima send my code anywhere?',
    a: 'No, by default. Optima runs entirely locally, and what it reads stays on your machine. Its Change Log also stays on your machine and records only who changed which lines, never the code itself. The one exception is AI drift detection, which sends recent code changes and your spec to Groq if you\'ve configured a Groq API key for that feature.',
  },
  {
    q: 'Can I use Solis on multiple devices?',
    a: 'Yes. Your account and usage count are tied to your Solis login, not a device, so you can log in and use Veritas from anywhere.',
  },
  {
    q: 'Is this open source?',
    a: 'Not currently. Solis, Optima, and Veritas are built and maintained by a single developer as an independent project.',
  },
]

export default function FAQ() {
  const [openIndex, setOpenIndex] = useState(null)

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '720px', margin: '0 auto', padding: '8rem 2rem 6rem' }}>
        <h1 style={{ fontSize: '2.5rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.75rem', textAlign: 'center' }}>
          Frequently asked questions
        </h1>
        <p style={{ textAlign: 'center', color: 'var(--text-secondary)', margin: '0 0 3rem' }}>
          Everything else you might be wondering about.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {QUESTIONS.map((item, i) => {
            const isOpen = openIndex === i
            return (
              <div key={i} className="card" style={{ padding: '1.25rem 1.5rem', cursor: 'pointer' }} onClick={() => setOpenIndex(isOpen ? null : i)}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                  <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>{item.q}</h3>
                  <span
                    style={{
                      fontSize: '1.25rem',
                      color: 'var(--accent-amber)',
                      transition: 'transform 0.25s ease-out',
                      transform: isOpen ? 'rotate(45deg)' : 'none',
                      flexShrink: 0,
                    }}
                  >
                    +
                  </span>
                </div>
                {isOpen && (
                  <p style={{ margin: '0.875rem 0 0', color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.65 }}>
                    {item.a}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
