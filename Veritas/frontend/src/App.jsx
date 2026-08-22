import Header from './components/Header.jsx'
import Verify from './pages/Verify.jsx'

export default function App() {
  return (
    <>
      <Header />
      <main
        style={{
          paddingTop: '64px',
          minHeight: '100vh',
          background: 'var(--bg-primary)',
        }}
      >
        <div
          style={{
            maxWidth: '760px',
            margin: '0 auto',
            padding: '2.5rem 1.5rem',
          }}
        >
          <Verify />
        </div>
      </main>
    </>
  )
}
