import { useEffect, useRef } from 'react'

const GRID_SIZE = 44
const GLOW_RADIUS = 230

function gridBackground(colorX, colorY) {
  return `
    repeating-linear-gradient(to right, ${colorX} 0px, ${colorX} 1px, transparent 1px, transparent ${GRID_SIZE}px),
    repeating-linear-gradient(to bottom, ${colorY} 0px, ${colorY} 1px, transparent 1px, transparent ${GRID_SIZE}px)
  `
}

// Tracks the cursor at the window level (not just this element) so the glow keeps
// following smoothly even while the pointer is over content stacked above this layer.
export default function CursorGrid({ glowColors = ['#F0A842', '#E85D75'] }) {
  const containerRef = useRef(null)
  const glowRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    const glow = glowRef.current
    if (!container || !glow) return

    function handleMouseMove(e) {
      const rect = container.getBoundingClientRect()
      const inside =
        e.clientX >= rect.left && e.clientX <= rect.right &&
        e.clientY >= rect.top && e.clientY <= rect.bottom

      if (!inside) {
        glow.style.opacity = '0'
        return
      }

      container.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`)
      container.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`)
      glow.style.opacity = '1'
    }

    function handleMouseOut(e) {
      if (!e.relatedTarget) glow.style.opacity = '0'
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseout', handleMouseOut)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseout', handleMouseOut)
    }
  }, [])

  return (
    <div ref={containerRef} aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: gridBackground('var(--border)', 'var(--border)'),
          opacity: 0.025,
        }}
      />
      <div
        ref={glowRef}
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: gridBackground(glowColors[0], glowColors[1]),
          opacity: 0,
          maskImage: `radial-gradient(circle at var(--mouse-x, 50%) var(--mouse-y, 50%), black 0%, transparent ${GLOW_RADIUS}px)`,
          WebkitMaskImage: `radial-gradient(circle at var(--mouse-x, 50%) var(--mouse-y, 50%), black 0%, transparent ${GLOW_RADIUS}px)`,
          transition: 'opacity 200ms ease, background-image 300ms ease, -webkit-mask-image 70ms linear, mask-image 70ms linear',
        }}
      />
    </div>
  )
}
