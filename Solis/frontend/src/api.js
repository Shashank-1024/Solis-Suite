import axios from 'axios'

// Always relative: in production the API is same-origin (/api on the same Vercel domain);
// in local dev, Vite proxies /api to the backend on port 8500 (vite.config.js).
const api = axios.create()

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('solis_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Error text from an API error: `detail` is a string, or { error, message } for structured errors.
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (detail && typeof detail.message === 'string') return detail.message
  return fallback
}

export function errorCode(err) {
  const detail = err?.response?.data?.detail
  return detail && typeof detail === 'object' ? detail.error || null : null
}

// Only same-site paths are allowed as a post-login destination (no open redirects).
export function safeNext(value, fallback = '/dashboard') {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
    ? value
    : fallback
}

export default api
