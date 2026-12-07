import { useState } from 'react'
import AmbientOrbs from '../components/AmbientOrbs.jsx'

function StepIcon({ children }) {
  return (
    <div
      style={{
        width: '48px', height: '48px', borderRadius: 'var(--radius-md)',
        background: 'var(--bg-tertiary)', border: '1px solid var(--border)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}
    >
      {children}
    </div>
  )
}

const OPTIMA_STEPS = [
  {
    title: 'Write your spec',
    desc: 'Put your goals, tech stack (including what\'s off-limits), constraints and decisions in one trackpilot.yaml, or start from a template: FastAPI, React, full-stack, CLI or MCP server. Optima also reads your README and any spec docs you already have.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-amber)" strokeWidth="2">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
      </svg>
    ),
  },
  {
    title: 'Register your project',
    desc: 'One click on "Register this workspace" in VS Code, one command in your terminal, or just ask your AI agent to do it.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-amber)" strokeWidth="2">
        <circle cx="12" cy="12" r="10" />
        <path d="M8 12h8M12 8v8" />
      </svg>
    ),
  },
  {
    title: 'Keep every AI agent on spec',
    desc: 'Agents that plug into Optima\'s tools, like Claude Code, look up the spec whenever they need it. For Claude Code, Codex, Cursor and Antigravity, Optima also writes CLAUDE.md, AGENTS.md, .cursorrules and .antigravity from your spec and keeps them in sync, backing up each file before it changes.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-amber)" strokeWidth="2">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    title: 'Use it with or without an agent',
    desc: 'All 37 tools also run from a dropdown in the VS Code sidebar, the command palette or the command line, no AI agent needed. Results come back as readable tables and reports.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-amber)" strokeWidth="2">
        <polyline points="4 17 10 11 4 5" />
        <path d="M12 19h8" />
      </svg>
    ),
  },
  {
    title: 'Catch drift',
    desc: 'A git hook has AI review each commit against your spec and reports violations by severity. In VS Code, the Live Spec Monitor flags prohibited tech when you save a file, no AI needed.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-amber)" strokeWidth="2">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    ),
  },
  {
    title: 'See who changed what',
    desc: 'The Change Log records each code change as made by you or by an AI agent, with the time, file and lines. Edits reported by Claude Code are confirmed, others are marked "likely". Filter it, export it to CSV; it stays on your machine.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-amber)" strokeWidth="2">
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
    ),
  },
]

const VERITAS_STEPS = [
  {
    title: 'Paste your request',
    desc: 'Copy in what you asked your chatbot for — a feature, a fix, a whole file.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-rose)" strokeWidth="2">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
  },
  {
    title: 'Paste the code you got back',
    desc: 'Drop in the response, exactly as the chatbot gave it to you.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-rose)" strokeWidth="2">
        <polyline points="16 18 22 12 16 6" />
        <polyline points="8 6 2 12 8 18" />
      </svg>
    ),
  },
  {
    title: 'Get a verdict, not a guess',
    desc: 'Veritas checks it against your requirement and flags safety and completeness issues line by line.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent-rose)" strokeWidth="2">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },
]

export default function HowItWorks() {
  const [tab, setTab] = useState('veritas')
  const steps = tab === 'optima' ? OPTIMA_STEPS : VERITAS_STEPS

  return (
    <div style={{ position: 'relative', overflow: 'hidden' }}>
      <AmbientOrbs colors={['#F0A842', '#E85D75']} />
      <div style={{ position: 'relative', zIndex: 1, maxWidth: '900px', margin: '0 auto', padding: '8rem 2rem 6rem' }}>
        <h1 style={{ fontSize: '2.5rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 0.75rem', textAlign: 'center' }}>
          How it works
        </h1>
        <p style={{ textAlign: 'center', color: 'var(--text-secondary)', margin: '0 0 3rem' }}>
          Two products, two workflows — same commitment to keeping AI honest.
        </p>

        <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', marginBottom: '3rem' }}>
          {['veritas', 'optima'].map(key => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={tab === key ? 'btn-primary' : 'btn-secondary'}
              style={{ textTransform: 'capitalize', minWidth: '140px', justifyContent: 'center' }}
            >
              {key}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {steps.map((step, i) => (
            <div key={i} className="card card-hover" style={{ display: 'flex', gap: '1.25rem', alignItems: 'flex-start' }}>
              <StepIcon>{step.icon}</StepIcon>
              <div>
                <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
                  Step {i + 1}
                </div>
                <h3 style={{ margin: '0 0 0.375rem', fontSize: '1.125rem', fontWeight: 700 }}>{step.title}</h3>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9375rem', lineHeight: 1.6 }}>{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
