import { createContext, useContext, useEffect, useState } from 'react'
import api from '../api.js'

const AuthContext = createContext(null)

const TOKEN_KEY = 'solis_token'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) {
      setLoading(false)
      return
    }

    api.get('/api/profile')
      .then((res) => setUser(res.data))
      .catch(() => localStorage.removeItem(TOKEN_KEY))
      .finally(() => setLoading(false))
  }, [])

  async function register({ name, username, email, password, experience_level, groq_api_key }) {
    const res = await api.post('/api/auth/register', {
      name,
      username,
      email,
      password,
      experience_level,
      groq_api_key: groq_api_key || null,
    })

    localStorage.setItem(TOKEN_KEY, res.data.access_token)
    const profile = await api.get('/api/profile')
    setUser(profile.data)
    return res.data
  }

  async function login({ email, password }) {
    const res = await api.post('/api/auth/login', { email, password })

    localStorage.setItem(TOKEN_KEY, res.data.access_token)
    const profile = await api.get('/api/profile')
    setUser(profile.data)
    return res.data
  }

  async function logout() {
    localStorage.removeItem(TOKEN_KEY)
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, register, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
