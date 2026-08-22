export default function AmbientOrbs({ colors = ['#F0A842', '#E85D75'] }) {
  const colorA = colors[0]
  const colorB = colors[1] || colors[0]

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', zIndex: 0, pointerEvents: 'none' }}>
      <div
        className="ambient-orb"
        style={{
          width: '700px', height: '700px', top: '-200px', left: '-200px',
          background: colorA, opacity: 0.2,
        }}
      />
      <div
        className="ambient-orb"
        style={{
          width: '600px', height: '600px', top: '100px', right: '-150px',
          background: colorB, opacity: 0.18,
        }}
      />
      <div
        className="ambient-orb"
        style={{
          width: '650px', height: '650px', top: '900px', left: '20%',
          background: colorA, opacity: 0.15,
        }}
      />
    </div>
  )
}
