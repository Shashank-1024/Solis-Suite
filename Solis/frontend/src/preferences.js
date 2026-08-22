const REDUCE_MOTION_KEY = 'solis-reduce-motion'
const COMPACT_MODE_KEY = 'solis-compact-mode'

export function getReduceMotion() {
  return localStorage.getItem(REDUCE_MOTION_KEY) === 'true'
}

export function setReduceMotion(enabled) {
  localStorage.setItem(REDUCE_MOTION_KEY, String(enabled))
  document.documentElement.classList.toggle('reduce-motion', enabled)
}

export function getCompactMode() {
  return localStorage.getItem(COMPACT_MODE_KEY) === 'true'
}

export function setCompactMode(enabled) {
  localStorage.setItem(COMPACT_MODE_KEY, String(enabled))
  document.documentElement.classList.toggle('compact', enabled)
}

// Called once on app startup so preferences apply even if the user never opens Settings again.
export function applyStoredPreferences() {
  document.documentElement.classList.toggle('reduce-motion', getReduceMotion())
  document.documentElement.classList.toggle('compact', getCompactMode())
}
