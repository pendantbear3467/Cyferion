import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch } from '../lib/api'
import { AppShell } from '../components/AppShell'
import { useAuth } from '../components/authContext'

export function Dashboards() {
  const { user } = useAuth()
  const [apiBadge, setApiBadge] = useState('Checking…')
  useEffect(() => {
    document.title = 'Dashboards • Cyferion'
    let cancelled = false
    apiFetch('/health').then((response) => {
      if (!cancelled) setApiBadge(response.ok ? 'Online' : 'Offline')
    }).catch(() => { if (!cancelled) setApiBadge('Offline') })
    return () => { cancelled = true }
  }, [])
  return (
    <AppShell footerVariant="compact">
      <section className="hero" aria-label="Dashboard overview">
        <div className="hero-inner">
          <div><h1>Dashboards</h1><p>Welcome, {user?.name || 'member'}. Manage your account and join community text chat.</p></div>
          <aside className="hero-panel" aria-label="Application status"><div className="kv"><div className="kv-row"><strong>Application API</strong><span>{apiBadge}</span></div></div></aside>
        </div>
      </section>
      <section className="section" aria-label="Member tools">
        <h2>Your tools</h2>
        <div className="grid">
          <div className="card"><h3>Account</h3><p>Update your display name and password, and review saved preferences.</p><p><Link to="/account/settings">Open account settings</Link></p></div>
          <div className="card"><h3>Community</h3><p>Join the shared text room for signed-in members.</p><p><Link to="/chat-room.html">Open chat</Link></p></div>
          <div className="card"><h3>Feedback</h3><p>Report an issue or ask a question.</p><p><Link to="/contact.html">Contact Cyferion</Link></p></div>
        </div>
      </section>
      <section className="section" aria-label="Future dashboards"><h2>In development</h2><p>Hosting controls, storage usage, and moderation dashboards are planned. Infrastructure monitoring is restricted to operators and is not available from this member dashboard.</p></section>
    </AppShell>
  )
}
