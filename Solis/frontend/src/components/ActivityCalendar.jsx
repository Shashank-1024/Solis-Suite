import { useEffect, useMemo, useState } from 'react'
import api from '../api.js'

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function formatDateKey(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatDisplayDate(date) {
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

function cellStyle(count) {
  if (!count) return { background: 'var(--bg-tertiary)', opacity: 1 }
  if (count <= 2) return { background: 'var(--accent-gradient)', opacity: 0.35 }
  if (count <= 5) return { background: 'var(--accent-gradient)', opacity: 0.7 }
  return { background: 'var(--accent-gradient)', opacity: 1 }
}

function buildMonthCells(year, month, countsMap) {
  const firstDay = new Date(year, month, 1)
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const startWeekday = firstDay.getDay()

  const cells = []
  for (let i = 0; i < startWeekday; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(year, month, d)
    cells.push({ date, count: countsMap[formatDateKey(date)] || 0 })
  }
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

function trailingMonths(count) {
  const now = new Date()
  const months = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push({ year: d.getFullYear(), month: d.getMonth() })
  }
  return months
}

function DayCell({ cell, size }) {
  const [hovered, setHovered] = useState(false)

  if (!cell) {
    return <div style={{ width: size, height: size }} />
  }

  const style = cellStyle(cell.count)

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: size >= 10 ? '3px' : '2px',
        background: style.background,
        opacity: style.opacity,
        transform: hovered ? 'scale(1.3)' : 'scale(1)',
        transition: 'transform 0.12s ease-out',
        zIndex: hovered ? 30 : 'auto',
      }}
    >
      {hovered && (
        <div
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 9px)',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-md)',
            padding: '0.5rem 0.75rem',
            whiteSpace: 'nowrap',
            zIndex: 30,
            pointerEvents: 'none',
          }}
        >
          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            {formatDisplayDate(cell.date)}
          </div>
          <div style={{ fontSize: '0.6875rem', color: 'var(--text-secondary)' }}>
            {cell.count === 0 ? 'No activity' : `${cell.count} verification${cell.count === 1 ? '' : 's'}`}
          </div>
          <div
            style={{
              position: 'absolute',
              top: '100%',
              left: '50%',
              transform: 'translateX(-50%)',
              width: 0,
              height: 0,
              borderLeft: '5px solid transparent',
              borderRight: '5px solid transparent',
              borderTop: '5px solid var(--bg-secondary)',
            }}
          />
        </div>
      )}
    </div>
  )
}

function MonthGrid({ year, month, countsMap, cellSize, showWeekdayLabels }) {
  const cells = useMemo(() => buildMonthCells(year, month, countsMap), [year, month, countsMap])

  return (
    <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
      {showWeekdayLabels && (
        <div style={{ display: 'grid', gridTemplateRows: `repeat(7, ${cellSize}px)`, gap: '3px' }}>
          {WEEKDAY_LABELS.map((label, i) => (
            <span
              key={label}
              style={{
                display: 'flex',
                alignItems: 'center',
                height: cellSize,
                fontSize: '0.625rem',
                color: 'var(--text-secondary)',
              }}
            >
              {i % 2 === 1 ? label.slice(0, 3) : ''}
            </span>
          ))}
        </div>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateRows: `repeat(7, ${cellSize}px)`,
          gridAutoFlow: 'column',
          gap: '3px',
        }}
      >
        {cells.map((cell, i) => (
          <DayCell key={i} cell={cell} size={cellSize} />
        ))}
      </div>
    </div>
  )
}

function YearStrip({ countsMap }) {
  const months = useMemo(() => trailingMonths(12), [])

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '1.25rem 1rem' }}>
      {months.map(({ year, month }) => (
        <div key={`${year}-${month}`}>
          <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.375rem' }}>
            {MONTH_LABELS[month].slice(0, 3)} {String(year).slice(2)}
          </div>
          <MonthGrid year={year} month={month} countsMap={countsMap} cellSize={7} showWeekdayLabels={false} />
        </div>
      ))}
    </div>
  )
}

function CalendarSkeleton() {
  return (
    <div style={{ display: 'grid', gridTemplateRows: 'repeat(7, 14px)', gridAutoFlow: 'column', gap: '3px' }}>
      {Array.from({ length: 42 }).map((_, i) => (
        <div
          key={i}
          style={{
            width: '14px',
            height: '14px',
            borderRadius: '3px',
            background: 'var(--bg-tertiary)',
            animation: 'solis-pulse 1.4s ease-in-out infinite',
            animationDelay: `${(i % 7) * 0.05}s`,
          }}
        />
      ))}
    </div>
  )
}

function ToggleButton({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '0.4rem 0.9rem',
        borderRadius: '999px',
        border: active ? 'none' : '1.5px solid var(--border)',
        background: active ? 'var(--accent-gradient)' : 'transparent',
        color: active ? '#fff' : 'var(--text-secondary)',
        fontWeight: 600,
        fontSize: '0.8125rem',
        cursor: 'pointer',
        fontFamily: 'inherit',
        transition: 'background 0.2s, border-color 0.2s',
      }}
    >
      {children}
    </button>
  )
}

function NavArrowButton({ direction, onClick, hidden }) {
  if (hidden) {
    return <span style={{ display: 'inline-block', width: '28px', height: '28px' }} />
  }
  return (
    <button
      onClick={onClick}
      aria-label={direction === 'left' ? 'Previous month' : 'Next month'}
      style={{
        width: '28px',
        height: '28px',
        borderRadius: '50%',
        border: '1px solid var(--border)',
        background: 'var(--bg-tertiary)',
        color: 'var(--text-primary)',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '0.875rem',
        fontFamily: 'inherit',
      }}
    >
      {direction === 'left' ? '←' : '→'}
    </button>
  )
}

export default function ActivityCalendar() {
  const [allDays, setAllDays] = useState(null)
  const [viewMode, setViewMode] = useState('month')

  const today = useMemo(() => new Date(), [])
  const [cursor, setCursor] = useState(new Date(today.getFullYear(), today.getMonth(), 1))

  useEffect(() => {
    api.get('/api/usage/calendar', { params: { range: 'year' } })
      .then(res => {
        const map = {}
        for (const day of res.data.days) map[day.date] = day.count
        setAllDays(map)
      })
      .catch(() => setAllDays({}))
  }, [])

  const isCurrentMonth = cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth()

  function goPrev() {
    setCursor(c => new Date(c.getFullYear(), c.getMonth() - 1, 1))
  }

  function goNext() {
    if (isCurrentMonth) return
    setCursor(c => new Date(c.getFullYear(), c.getMonth() + 1, 1))
  }

  const loading = allDays === null

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <ToggleButton active={viewMode === 'month'} onClick={() => setViewMode('month')}>Past Month</ToggleButton>
          <ToggleButton active={viewMode === 'year'} onClick={() => setViewMode('year')}>Past Year</ToggleButton>
        </div>

        {viewMode === 'month' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <NavArrowButton direction="left" onClick={goPrev} />
            <span style={{ fontWeight: 700, fontSize: '0.9375rem', minWidth: '110px', textAlign: 'center' }}>
              {MONTH_LABELS[cursor.getMonth()]} {cursor.getFullYear()}
            </span>
            <NavArrowButton direction="right" onClick={goNext} hidden={isCurrentMonth} />
          </div>
        )}
      </div>

      {loading ? (
        <CalendarSkeleton />
      ) : viewMode === 'month' ? (
        <MonthGrid year={cursor.getFullYear()} month={cursor.getMonth()} countsMap={allDays} cellSize={14} showWeekdayLabels />
      ) : (
        <YearStrip countsMap={allDays} />
      )}
    </div>
  )
}
