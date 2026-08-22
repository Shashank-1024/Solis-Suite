export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif'] },
      colors: {
        'accent-blue':   '#5B8DEF',
        'accent-purple': '#8B5CF6',
        'success':       '#34C48C',
        'warning':       '#F0A842',
        'error':         '#E85D75',
      },
      borderRadius: {
        'sm': '6px', 'md': '10px', 'lg': '16px', 'xl': '24px'
      }
    }
  },
  plugins: []
}
