import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Local dev only: /api goes to the FastAPI backend. In production, vercel.json routes /api.
  server: { proxy: { '/api': 'http://localhost:8500' } },
  // No source maps in the production build (they would publish the original source).
  build: { sourcemap: false },
})
