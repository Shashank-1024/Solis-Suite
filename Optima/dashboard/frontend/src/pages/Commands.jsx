import { useState, useEffect } from 'react'
import axios from 'axios'

const COMMANDS = [
  // Health & Status
  { category: "Health & Status", command: "optima: health", description: "Full health report — version, dependencies, registered projects, watcher status" },
  { category: "Health & Status", command: "optima: status", description: "Same as health — alias" },
  { category: "Health & Status", command: "optima: version", description: "Show current Optima version" },

  // Projects
  { category: "Projects", command: "optima: list projects", description: "Scan Desktop, Documents, and home directory for projects with spec files" },
  { category: "Projects", command: "optima: show registered projects", description: "List all projects saved in the Optima registry with paths and last loaded timestamps" },
  { category: "Projects", command: "optima: register [Project Name] [Project Path]", description: "Save a project to the registry so it can be referenced by name in all commands" },

  // Spec
  { category: "Spec", command: "optima: get spec for [Project Name]", description: "Load and display the full combined spec from all sources (YAML, CLAUDE.md, README.md etc.)" },
  { category: "Spec", command: "optima: show spec [Project Name]", description: "Alias for get spec" },
  { category: "Spec", command: "optima: validate [Project Name]", description: "Check which key areas (goals, tech stack, constraints, scope) are documented vs missing" },
  { category: "Spec", command: "optima: find spec sources [Project Name]", description: "List all spec-related files found in the project with format and confidence score" },
  { category: "Spec", command: "optima: generate spec from readme [Project Name]", description: "Auto-generate a trackpilot.yaml from existing README.md, CLAUDE.md, or AGENTS.md" },
  { category: "Spec", command: "optima: create spec for [Project Name] using fastapi template", description: "Generate trackpilot.yaml from the FastAPI backend template" },
  { category: "Spec", command: "optima: create spec for [Project Name] using react template", description: "Generate trackpilot.yaml from the React frontend template" },
  { category: "Spec", command: "optima: create spec for [Project Name] using fullstack template", description: "Generate trackpilot.yaml from the full-stack web app template (FastAPI + React)" },
  { category: "Spec", command: "optima: create spec for [Project Name] using cli template", description: "Generate trackpilot.yaml from the CLI tool template" },
  { category: "Spec", command: "optima: create spec for [Project Name] using mcp template", description: "Generate trackpilot.yaml from the MCP server template" },

  // Sections
  { category: "Sections", command: "optima: show goals for [Project Name]", description: "Return only the goals section of the spec" },
  { category: "Sections", command: "optima: show tech stack for [Project Name]", description: "Return required and prohibited technologies" },
  { category: "Sections", command: "optima: show constraints for [Project Name]", description: "Return architecture constraints" },
  { category: "Sections", command: "optima: show architecture for [Project Name]", description: "Return architecture pattern, decisions, and constraints" },
  { category: "Sections", command: "optima: show features for [Project Name]", description: "Return in-scope and out-of-scope features" },
  { category: "Sections", command: "optima: show conventions for [Project Name]", description: "Return naming, file structure, and other conventions" },
  { category: "Sections", command: "optima: show decisions for [Project Name]", description: "Return all logged architectural decisions with dates and reasons" },

  // Session Start
  { category: "Session Start", command: "optima: session context for [Project Name]", description: "Full session briefing — overview, stack, constraints, scope, decisions, drift alerts, spec score" },
  { category: "Session Start", command: "optima: briefing for [Project Name]", description: "Alias for session context" },
  { category: "Session Start", command: "optima: orient [Project Name]", description: "Alias for session context" },

  // Write Back
  { category: "Write Back", command: "optima: update [section.subsection] for [Project Name] add [content]", description: "Append content to any spec section and save to trackpilot.yaml" },
  { category: "Write Back", command: "optima: update tech_stack.prohibited for [Project Name] add [technology]", description: "Add a prohibited technology to the spec" },
  { category: "Write Back", command: "optima: add decision for [Project Name] decision \"[decision text]\" reason \"[reason text]\"", description: "Log an architectural decision with reason and date to the spec" },

  // Export
  { category: "Export", command: "optima: export [Project Name] as markdown", description: "Export the full spec as a formatted .md file in the project root" },
  { category: "Export", command: "optima: generate pdf for [Project Name]", description: "Export the full spec as a PDF in the project root" },
  { category: "Export", command: "optima: create claudemd for [Project Name]", description: "Export spec as a CLAUDE.md file formatted specifically for Claude Code context" },

  // Search
  { category: "Search", command: "optima: search for [keyword]", description: "Search for a keyword across all registered projects' specs" },
  { category: "Search", command: "optima: which projects use [technology]", description: "Find all projects that mention a specific technology in their spec" },
  { category: "Search", command: "optima: find [keyword] across all projects", description: "Alias for search" },

  // Code vs Spec
  { category: "Code vs Spec", command: "optima: compare code to spec [Project Name]", description: "Scan source files for prohibited technologies, naming violations, and scope creep" },
  { category: "Code vs Spec", command: "optima: check for violations in [Project Name]", description: "Alias for compare code to spec" },
  { category: "Code vs Spec", command: "optima: scan [Project Name] for drift", description: "Alias for compare code to spec" },

  // AI Drift Detection
  { category: "AI Drift Detection", command: "optima: detect drift in [Project Name]", description: "Run AI drift detection on the last commit using Groq — checks against spec constraints" },
  { category: "AI Drift Detection", command: "optima: check last commit in [Project Name]", description: "Alias for detect drift" },
  { category: "AI Drift Detection", command: "optima: show drift history for [Project Name]", description: "Display log of all past drift events with severity and resolution status" },
  { category: "AI Drift Detection", command: "optima: resolve drift for [Project Name] [commit hash]", description: "Mark a specific drift event as resolved or intentionally accepted" },
  { category: "AI Drift Detection", command: "optima: install drift hook for [Project Name]", description: "Install a git post-commit hook that runs drift detection automatically after every commit" },

  // Git History
  { category: "Git History", command: "optima: last [N] commits in [Project Name]", description: "Show the last N git commits — reads .git/logs/HEAD directly, no subprocess" },
  { category: "Git History", command: "optima: git history for [Project Name]", description: "Alias for last 5 commits" },
  { category: "Git History", command: "optima: show commits [Project Name]", description: "Alias for git history" },

  // Multi-Agent Sync
  { category: "Multi-Agent Sync", command: "optima: sync all agents for [Project Name]", description: "Generate .cursorrules, AGENTS.md, CLAUDE.md, and .antigravity from the spec in one command" },
  { category: "Multi-Agent Sync", command: "optima: sync cursor for [Project Name]", description: "Generate or update .cursorrules from the spec" },
  { category: "Multi-Agent Sync", command: "optima: sync codex for [Project Name]", description: "Generate or update AGENTS.md from the spec" },
  { category: "Multi-Agent Sync", command: "optima: sync claude for [Project Name]", description: "Generate or update CLAUDE.md from the spec" },
  { category: "Multi-Agent Sync", command: "optima: sync antigravity for [Project Name]", description: "Generate or update .antigravity config from the spec" },
  { category: "Multi-Agent Sync", command: "optima: agent status for [Project Name]", description: "Show which agent config files exist, when last synced, and whether they are out of date" },
  { category: "Multi-Agent Sync", command: "optima: install sync hook for [Project Name]", description: "Install a git post-commit hook that keeps all agent configs in sync automatically" },

  // Spec Intelligence
  { category: "Spec Intelligence", command: "optima: suggest constraints for [Project Name]", description: "Scan codebase and suggest constraints you are already following but have not written into the spec" },
  { category: "Spec Intelligence", command: "optima: detect conflicts in [Project Name]", description: "Find internal contradictions in the spec — tech in both required and prohibited, features in both in/out of scope" },
  { category: "Spec Intelligence", command: "optima: spec coverage report for [Project Name]", description: "Score how well the codebase matches the spec across 5 categories — max 100 points" },
  { category: "Spec Intelligence", command: "optima: spec history for [Project Name]", description: "Show how the spec has evolved over git commits" },
  { category: "Spec Intelligence", command: "optima: recommend improvements for [Project Name]", description: "Groq-powered prioritised action plan combining constraint suggestions, conflicts, and coverage analysis" },

  // Dashboard
  { category: "Dashboard", command: "optima: open dashboard", description: "Launch the Optima web dashboard at http://localhost:7842 and open it in the browser" },
]

// All placeholder tokens the parser recognises
const ALL_PLACEHOLDERS = [
  '[Project Name]', '[N]', '[keyword]', '[technology]', '[content]',
  '[section.subsection]', '[commit hash]', '[decision text]', '[reason text]',
  '[Project Path]', '[template]',
]

// Build one regex that matches any known placeholder, longest-first to avoid partial matches
const PLACEHOLDER_REGEX = new RegExp(
  '(' + ALL_PLACEHOLDERS.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')',
  'g'
)

function parseCommand(cmd, replacements = {}) {
  const segments = []
  let last = 0
  let match
  const re = new RegExp(PLACEHOLDER_REGEX.source, 'g') // fresh instance per call
  while ((match = re.exec(cmd)) !== null) {
    if (match.index > last) {
      segments.push({ type: 'text', value: cmd.slice(last, match.index) })
    }
    const token = match[0]
    const value = replacements[token]
    if (value) {
      segments.push({ type: 'filled', value, original: token })
    } else {
      segments.push({ type: 'placeholder', value: token, original: token })
    }
    last = match.index + token.length
  }
  if (last < cmd.length) {
    segments.push({ type: 'text', value: cmd.slice(last) })
  }
  return segments
}

function resolveCommand(cmd, replacements) {
  let result = cmd
  for (const [token, value] of Object.entries(replacements)) {
    if (value) result = result.split(token).join(value)
  }
  return result
}

function highlight(text, query) {
  if (!query) return <>{text}</>
  const lowerText = text.toLowerCase()
  const lowerQuery = query.toLowerCase()
  const parts = []
  let start = 0
  let idx = lowerText.indexOf(lowerQuery, start)
  while (idx !== -1) {
    if (idx > start) parts.push(<span key={`t${start}`}>{text.slice(start, idx)}</span>)
    parts.push(
      <span key={`h${idx}`} style={{ background: 'rgba(91,141,239,0.2)', color: 'var(--accent-blue)', borderRadius: 2 }}>
        {text.slice(idx, idx + query.length)}
      </span>
    )
    start = idx + query.length
    idx = lowerText.indexOf(lowerQuery, start)
  }
  if (start < text.length) parts.push(<span key={`t${start}`}>{text.slice(start)}</span>)
  return <>{parts}</>
}

function CopyButton({ resolvedCommand }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    navigator.clipboard.writeText(resolvedCommand).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <button
      onClick={handleCopy}
      title={copied ? 'Copied!' : 'Copy command'}
      style={{
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        color: copied ? 'var(--success)' : 'var(--text-secondary)',
        padding: '4px 6px',
        borderRadius: 'var(--radius-sm)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        transition: 'color 0.15s',
        marginLeft: 8,
        marginTop: 2,
      }}
    >
      {copied ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
      )}
    </button>
  )
}

function CommandText({ command, query, replacements }) {
  const segments = parseCommand(command, replacements)
  return (
    <span style={{ fontFamily: 'monospace', fontSize: '0.85rem', color: 'var(--accent-blue)', lineHeight: 1.6, wordBreak: 'break-word' }}>
      {segments.map((seg, i) => {
        if (seg.type === 'placeholder') {
          return (
            <span key={i} style={{
              display: 'inline-block',
              background: 'var(--bg-tertiary)',
              borderRadius: 'var(--radius-sm)',
              padding: '1px 6px',
              color: 'var(--text-secondary)',
              fontSize: '0.8rem',
              lineHeight: 1.5,
              margin: '0 1px',
              verticalAlign: 'middle',
            }}>
              {seg.value}
            </span>
          )
        }
        if (seg.type === 'filled') {
          return (
            <span key={i} style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
              {highlight(seg.value, query)}
            </span>
          )
        }
        return <span key={i}>{highlight(seg.value, query)}</span>
      })}
    </span>
  )
}

function CommandRow({ cmd, query, isLast, replacements }) {
  const [hovered, setHovered] = useState(false)
  const resolved = resolveCommand(cmd.command, replacements)

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 16px',
        borderBottom: isLast ? 'none' : '1px solid var(--border)',
        background: hovered ? 'var(--bg-tertiary)' : 'transparent',
        transition: 'background 0.15s',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <CommandText command={cmd.command} query={query} replacements={replacements} />
        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.5 }}>
          {highlight(cmd.description, query)}
        </div>
      </div>
      <CopyButton resolvedCommand={resolved} />
    </div>
  )
}

const inputStyle = {
  background: 'var(--bg-tertiary)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-md)',
  color: 'var(--text-primary)',
  padding: '7px 12px',
  fontSize: '0.8rem',
  outline: 'none',
}

const labelStyle = {
  fontSize: '0.75rem',
  fontWeight: 500,
  color: 'var(--text-secondary)',
}

export default function Commands() {
  const [query, setQuery]                 = useState('')
  const [projects, setProjects]           = useState([])
  const [selectedProject, setSelectedProject] = useState('')
  const [nValue, setNValue]               = useState('')
  const [keywordValue, setKeywordValue]   = useState('')
  const [templateValue, setTemplateValue] = useState('')

  useEffect(() => {
    axios.get('/api/projects').then(r => {
      const names = (r.data.projects || []).map(p => p.name)
      setProjects(names)
    }).catch(() => {})
  }, [])

  const replacements = {
    '[Project Name]': selectedProject,
    '[N]':            nValue,
    '[keyword]':      keywordValue,
    '[technology]':   keywordValue,
    '[content]':      keywordValue,
    '[template]':     templateValue,
  }

  const clearAll = () => {
    setSelectedProject('')
    setNValue('')
    setKeywordValue('')
    setTemplateValue('')
  }

  const q = query.trim().toLowerCase()

  const filtered = q
    ? COMMANDS.filter(c =>
        c.command.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      )
    : COMMANDS

  const categoryMap = {}
  const categoryOrder = []
  filtered.forEach(cmd => {
    if (!categoryMap[cmd.category]) {
      categoryMap[cmd.category] = []
      categoryOrder.push(cmd.category)
    }
    categoryMap[cmd.category].push(cmd)
  })

  const card = {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-lg)',
    boxShadow: 'var(--shadow-sm)',
    overflow: 'hidden',
  }

  return (
    <div style={{ maxWidth: 860 }}>
      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ margin: '0 0 6px', fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)' }}>
          Commands
        </h1>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
          Full natural language command reference for Optima
        </p>
      </div>

      {/* Search */}
      <div style={{ marginBottom: 14 }}>
        <input
          type="text"
          placeholder="Search commands..."
          value={query}
          onChange={e => setQuery(e.target.value)}
          style={{
            width: '100%',
            maxWidth: 480,
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--text-primary)',
            padding: '9px 14px',
            fontSize: '0.875rem',
            outline: 'none',
          }}
        />
      </div>

      {/* Controls bar */}
      <div>
        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500, marginBottom: 8 }}>
          Fill in placeholders
        </div>
        <div style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-sm)',
          padding: '16px 20px',
          marginBottom: 24,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 12,
          alignItems: 'flex-end',
        }}>
          {/* Project Name */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={labelStyle}>Project</label>
            <select
              value={selectedProject}
              onChange={e => setSelectedProject(e.target.value)}
              style={inputStyle}
            >
              <option value="">— select project —</option>
              {projects.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>

          {/* N (commits) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={labelStyle}>N (commits)</label>
            <input
              type="number"
              min={1}
              max={100}
              value={nValue}
              onChange={e => setNValue(e.target.value)}
              style={{ ...inputStyle, width: 80 }}
            />
          </div>

          {/* Keyword / value */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={labelStyle}>Keyword / value</label>
            <input
              type="text"
              placeholder="e.g. PostgreSQL"
              value={keywordValue}
              onChange={e => setKeywordValue(e.target.value)}
              style={{ ...inputStyle, width: 160 }}
            />
          </div>

          {/* Template */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={labelStyle}>Template</label>
            <select
              value={templateValue}
              onChange={e => setTemplateValue(e.target.value)}
              style={inputStyle}
            >
              <option value="">— select —</option>
              <option value="fastapi">fastapi</option>
              <option value="react">react</option>
              <option value="fullstack">fullstack</option>
              <option value="cli">cli</option>
              <option value="mcp">mcp</option>
            </select>
          </div>

          {/* Clear all */}
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', marginLeft: 'auto' }}>
            <button
              onClick={clearAll}
              style={{
                padding: '7px 14px',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-tertiary)',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                fontSize: '0.8rem',
                fontWeight: 500,
              }}
            >
              Clear all
            </button>
          </div>
        </div>
      </div>

      {/* Count summary */}
      <div style={{ marginBottom: 28, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
        {filtered.length} {filtered.length === 1 ? 'command' : 'commands'} across {categoryOrder.length} {categoryOrder.length === 1 ? 'category' : 'categories'}
      </div>

      {/* Empty state */}
      {filtered.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 0' }}>
          <p style={{ color: 'var(--text-secondary)', margin: '0 0 16px', fontSize: '0.9rem' }}>
            No commands match your search
          </p>
          <button
            onClick={() => setQuery('')}
            style={{
              padding: '7px 18px',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontSize: '0.8rem',
              fontWeight: 500,
            }}
          >
            Clear search
          </button>
        </div>
      )}

      {/* Category sections */}
      {categoryOrder.map(category => {
        const cmds = categoryMap[category]
        return (
          <div key={category} style={{ marginBottom: 28 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                {category}
              </h3>
              <span style={{
                background: 'var(--bg-tertiary)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-sm)',
                padding: '1px 8px',
                fontSize: '0.72rem',
                fontWeight: 600,
              }}>
                {cmds.length}
              </span>
            </div>

            <div style={card}>
              {cmds.map((cmd, i) => (
                <CommandRow
                  key={cmd.command}
                  cmd={cmd}
                  query={query.trim()}
                  isLast={i === cmds.length - 1}
                  replacements={replacements}
                />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
