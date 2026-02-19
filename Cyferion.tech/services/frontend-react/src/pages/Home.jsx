import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch, getApiBase } from '../lib/api'
import { AppShell } from '../components/AppShell'

export function Home() {
  const [envBadge, setEnvBadge] = useState('Checking…')
  const [apiBadge, setApiBadge] = useState('Checking…')

  useEffect(() => {
    document.title = 'Cyferion'
  }, [])

  useEffect(() => {
    let cancelled = false

    async function run() {
      const apiBase = getApiBase()

      if (import.meta.env.DEV) setEnvBadge('Local')
      else setEnvBadge(apiBase ? 'Local' : 'Static')

      try {
        const res = await apiFetch('/health', { method: 'GET' })
        if (!cancelled) setApiBadge(res.ok ? 'Online' : 'Offline')
      } catch {
        if (!cancelled) setApiBadge('Offline')
      }
    }

    run()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <AppShell>
      <section className="hero" aria-label="Cyferion overview">
        <div className="hero-inner">
          <div>
            <h1>Build. Host. Secure. Connect.</h1>
            <p>
              Cyferion is a hub for privacy tools, server hosting, cloud storage, and interactive communities — plus a
              public portfolio of projects and demos.
            </p>
            <div className="cta">
              <Link className="button primary" to="/dashboards.html">Explore dashboards</Link>
              <Link className="button" to="/registration/registration.html">Create an account</Link>
              <Link className="button" to="/contact.html">Request access / Contact</Link>
            </div>
            <ul className="pills" aria-label="Highlights">
              <li>VPN &amp; privacy</li>
              <li>Hosting</li>
              <li>Cloud storage</li>
              <li>Live chat rooms</li>
              <li>Project portfolio</li>
            </ul>
          </div>

          <aside className="hero-panel" aria-label="Status">
            <div className="kv">
              <div className="kv-row">
                <strong>Local dev</strong>
                <span>{envBadge}</span>
              </div>
              <div className="kv-row">
                <strong>API</strong>
                <span>{apiBadge}</span>
              </div>
              <div className="kv-row">
                <strong>Security</strong>
                <span>HTTPS-first • CSP • safe links</span>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <section className="section" aria-label="What Cyferion offers">
        <h2>Services &amp; Projects</h2>
        <div className="grid">
          <div className="card">
            <h3>VPN &amp; privacy tools</h3>
            <p>Planned: simple onboarding, device profiles, and secure defaults.</p>
            <p><Link to="/contact.html">Join the early access list</Link>.</p>
          </div>
          <div className="card">
            <h3>Monitoring dashboard</h3>
            <p>Live Prometheus metrics for infrastructure and services.</p>
            <p><a href="http://192.168.1.100:9090" target="_blank" rel="noopener noreferrer">Open Prometheus</a>.</p>
          </div>
          <div className="card">
            <h3>Server hosting</h3>
            <p>Planned: app hosting, game servers, and monitoring dashboards.</p>
            <p><Link to="/dashboards.html">See dashboards</Link> (local demo).</p>
          </div>
          <div className="card">
            <h3>Cloud storage</h3>
            <p>Planned: encrypted storage, sharing, and access controls.</p>
            <p><Link to="/contact.html">Request a storage demo</Link>.</p>
          </div>
          <div className="card">
            <h3>Live chat rooms</h3>
            <p>Planned: Discord-like communities with realtime rooms and moderation tools.</p>
            <p><Link to="/registration/registration.html">Sign in</Link> to reserve your handle.</p>
          </div>
        </div>
      </section>
    </AppShell>
  )
}
