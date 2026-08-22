export default function SolisLogo({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="solisGradient" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F0A842" />
          <stop offset="100%" stopColor="#E85D75" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="5" fill="url(#solisGradient)" />
      {[...Array(8)].map((_, i) => {
        const angle = (i * 45 * Math.PI) / 180;
        const innerR = 9;
        const outerR = 14;
        const x1 = 16 + innerR * Math.cos(angle);
        const y1 = 16 + innerR * Math.sin(angle);
        const x2 = 16 + outerR * Math.cos(angle);
        const y2 = 16 + outerR * Math.sin(angle);
        return (
          <line
            key={i}
            x1={x1} y1={y1} x2={x2} y2={y2}
            stroke="url(#solisGradient)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}
