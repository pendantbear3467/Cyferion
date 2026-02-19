import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch, getApiBase } from '../lib/api'
import { AppShell } from '../components/AppShell'

export function Dashboards() {
  const [envBadge, setEnvBadge] = useState('Checking…')
  const [apiBadge, setApiBadge] = useState('Checking…')

  useEffect(() => {
    document.title = 'Dashboards • Cyferion'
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
    <AppShell footerVariant="compact">
      <section className="hero" aria-label="Dashboards overview">
        <div className="hero-inner">
          <div>
            <h1>Dashboards</h1>
            <p>
              This page is a landing zone for monitoring, service status, and future admin panels.
              Right now it’s a static placeholder that works in localhost.
            </p>
            <div className="cta">
              <Link className="button primary" to="/">Back to home</Link>
              <Link className="button" to="/contact.html">Request access</Link>
            </div>
            <ul className="pills" aria-label="Planned dashboards">
              <li>Service health</li>
              <li>Hosting metrics</li>
              <li>Storage usage</li>
              <li>Chat moderation</li>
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
            </div>
          </aside>
        </div>
      </section>

      <section className="section" aria-label="Dashboard cards">
        <h2>Links</h2>
        <div className="grid">
          <div className="card">
            <h3>Grafana</h3>
            <p>Local dashboards (login required). Served from the compose stack at a subpath.</p>
            <p><a href="/grafana/" target="_blank" rel="noopener noreferrer">Open Grafana</a>.</p>
          </div>
          <div className="card">
            <h3>Prometheus</h3>
            <p>Metrics explorer for the local stack.</p>
            <p><a href="/prometheus/" target="_blank" rel="noopener noreferrer">Open Prometheus</a>.</p>
          </div>
          <div className="card">
            <h3>Monitoring (planned)</h3>
            <p>Grafana/Prometheus style views for hosts and services.</p>
            <p><Link to="/contact.html">Ask for a preview</Link>.</p>
          </div>
          <div className="card">
            <h3>Hosting panel (planned)</h3>
            <p>Manage servers, deployments, and access keys.</p>
            <p><Link to="/registration/registration.html">Sign in</Link> to get started.</p>
          </div>
        </div>
      </section>
    </AppShell>
  )
}
