import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch } from '../lib/api'
import { AppShell } from '../components/AppShell'

export function Home() {
  const [apiBadge, setApiBadge] = useState('Checking…')
  useEffect(() => {
    document.title = 'Cyferion'
    let cancelled = false
    apiFetch('/health').then((response) => {
      if (!cancelled) setApiBadge(response.ok ? 'Online' : 'Offline')
    }).catch(() => { if (!cancelled) setApiBadge('Offline') })
    return () => { cancelled = true }
  }, [])

  return (
    <AppShell>
      <section className="hero" aria-label="Cyferion overview">
        <div className="hero-inner">
          <div>
            <h1>A place to connect and build.</h1>
            <p>Cyferion is an early-stage community project. Create an account, manage your profile, and join text chat with other members.</p>
            <div className="cta">
              <Link className="button primary" to="/registration/registration.html">Create an account</Link>
              <Link className="button" to="/chat-room.html">Join text chat</Link>
              <Link className="button" to="/contact.html">Contact</Link>
            </div>
            <ul className="pills" aria-label="Available features"><li>Member accounts</li><li>Text chat</li><li>Contact form</li></ul>
          </div>
          <aside className="hero-panel" aria-label="Service status">
            <div className="kv"><div className="kv-row"><strong>Application API</strong><span>{apiBadge}</span></div><div className="kv-row"><strong>Project stage</strong><span>Development</span></div></div>
          </aside>
        </div>
      </section>
      <section className="section" aria-label="Current features">
        <h2>Available now</h2>
        <div className="grid">
          <div className="card"><h3>Your account</h3><p>Update your display name and password, and review saved preferences.</p><p><Link to="/account/settings">Account settings</Link></p></div>
          <div className="card"><h3>Community text chat</h3><p>One shared room for signed-in members. Messages have no saved history; voice and video are not available.</p><p><Link to="/chat-room.html">Open chat</Link></p></div>
          <div className="card"><h3>Service status</h3><p>Check application availability. Detailed infrastructure monitoring is restricted to operators.</p><p><Link to="/dashboards.html">Open dashboard</Link></p></div>
        </div>
      </section>
      <section className="section" aria-label="Future services">
        <h2>In development</h2>
        <p>Hosting, cloud storage, VPN tools, social sign-in, and the Terra chatbot are planned. They are not available for purchase or use in this release.</p>
        <div className="cta"><Link className="button" to="/server-hosting.html">Hosting plans</Link><Link className="button" to="/contact.html">Share feedback</Link></div>
      </section>
    </AppShell>
  )
}
