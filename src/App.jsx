import { BrowserRouter as Router, Routes, Route, useMatch } from 'react-router-dom'
import DashboardLayout from './components/layout/DashboardLayout'
import Dashboard from './pages/Dashboard'
import Schedule from './pages/Schedule'
import Notes from './pages/Notes'
import Settings from './pages/Settings'
import { SettingsProvider } from './contexts/SettingsContext' // <-- 1. Import the provider

function WorkspaceRoutes() {
  const notesActive = !!useMatch('/notes')
  return <DashboardLayout>
    {/* Keep note editors/drafts mounted across routes. The account-keyed settings
        provider still remounts the entire workspace on an ownership change. */}
    <div hidden={!notesActive} className="h-full"><Notes /></div>
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/schedule" element={<Schedule />} />
      <Route path="/notes" element={null} />
      <Route path="/settings" element={<Settings />} />
    </Routes>
  </DashboardLayout>
}

function App() {

  return (
    <SettingsProvider> {/* <-- 2. Wrap the Router */}
      <Router>
        <WorkspaceRoutes />
      </Router>
    </SettingsProvider>
  )
}

export default App
