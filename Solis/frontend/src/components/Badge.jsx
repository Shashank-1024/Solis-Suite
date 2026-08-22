const VARIANT_STYLES = {
  done:     { background: 'rgba(52,196,140,0.15)', color: '#34C48C' },
  partial:  { background: 'rgba(240,168,66,0.15)',  color: '#F0A842' },
  missing:  { background: 'rgba(232,93,117,0.15)',  color: '#E85D75' },
  critical: { background: 'rgba(232,93,117,0.15)',  color: '#E85D75' },
  warning:  { background: 'rgba(240,168,66,0.15)',  color: '#F0A842' },
  info:     { background: 'rgba(240,168,66,0.15)',  color: '#F0A842' },
}

export default function Badge({ variant = 'info', children }) {
  const style = VARIANT_STYLES[variant] || VARIANT_STYLES.info
  return (
    <span
      style={{
        ...style,
        fontSize: '0.75rem',
        fontWeight: 600,
        padding: '2px 8px',
        borderRadius: '999px',
        display: 'inline-block',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  )
}
