import React from 'react'
import { BrowserRouter, Routes, Route, useNavigate } from 'react-router-dom'
import axios from 'axios'
import Sidebar from './components/Sidebar'
import Home from './pages/Home'
import Projects from './pages/Projects'
import ProjectDetail from './pages/ProjectDetail'
import DriftHistory from './pages/DriftHistory'
import DecisionsLog from './pages/DecisionsLog'
import Analytics from './pages/Analytics'
import Intelligence from './pages/Intelligence'
import Commands from './pages/Commands'
import Settings from './pages/Settings'
import Onboarding from './pages/Onboarding'

function OnboardingRoute() {
  const navigate = useNavigate()
  return <Onboarding onComplete={() => navigate('/')} />
}

export default function App() {
  const [onboarding, setOnboarding] = React.useState(null)

  React.useEffect(() => {
    axios.get('/api/onboarding-status')
      .then(r => setOnboarding(r.data.needs_onboarding ? 'needed' : 'done'))
      .catch(() => setOnboarding('done'))
  }, [])

  if (onboarding === null) return null
  if (onboarding === 'needed') {
    return <Onboarding onComplete={() => setOnboarding('done')} />
  }

  return (
    <BrowserRouter>
      <div style={{ display: 'flex', minHeight: '100vh', background: 'var(--bg-primary)' }}>
        <Sidebar />

        <main style={{ marginLeft: '220px', flex: 1, padding: '32px', background: 'var(--bg-primary)' }}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:name" element={<ProjectDetail />} />
            <Route path="/drift" element={<DriftHistory />} />
            <Route path="/decisions" element={<DecisionsLog />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/intelligence" element={<Intelligence />} />
            <Route path="/commands" element={<Commands />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/onboarding" element={<OnboardingRoute />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  )
}
