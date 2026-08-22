const variants = {
  active:    { bg: 'rgba(52,196,140,0.15)',  text: 'var(--success)' },
  planning:  { bg: 'rgba(91,141,239,0.15)',  text: 'var(--accent-blue)' },
  'on-hold': { bg: 'rgba(240,168,66,0.15)',  text: 'var(--warning)' },
  complete:  { bg: 'rgba(139,92,246,0.15)',  text: 'var(--accent-purple)' },
  info:      { bg: 'rgba(91,141,239,0.15)',  text: 'var(--accent-blue)' },
  warning:   { bg: 'rgba(240,168,66,0.15)',  text: 'var(--warning)' },
  critical:  { bg: 'rgba(232,93,117,0.15)',  text: 'var(--error)' },
  clean:     { bg: 'rgba(52,196,140,0.15)',  text: 'var(--success)' },
}

export default function Badge({ value, variant = 'info' }) {
  const style = variants[variant] || variants.info
  return (
    <span style={{
      background: style.bg,
      color: style.text,
      borderRadius: 'var(--radius-sm)',
      fontSize: '0.75rem',
      fontWeight: 500,
      padding: '2px 8px',
      display: 'inline-block',
    }}>{value}</span>
  )
}
