import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/AppShell'

export function ServerHosting() {
  useEffect(() => { document.title = 'Hosting Preview • Cyferion' }, [])
  return (
    <AppShell>
      <section className="hero hosting-hero" aria-label="Hosting preview">
        <div className="hero-inner">
          <div>
            <h1>Server hosting is planned</h1>
            <p>Hosting is in development. You cannot purchase a plan, start a trial, or deploy a server through Cyferion yet.</p>
            <div className="cta"><Link className="button primary" to="/contact.html">Ask about future hosting</Link><Link className="button" to="/">Back to home</Link></div>
          </div>
          <aside className="hero-panel" aria-label="Hosting availability"><p>Not available yet</p><p>Pricing, regions, support, and service guarantees have not been established.</p></aside>
        </div>
      </section>
      <section className="section" aria-label="Hosting development">
        <h2>What still needs to be built</h2>
        <div className="grid">
          <div className="card"><h3>Provisioning</h3><p>Server creation and lifecycle management are planned.</p></div>
          <div className="card"><h3>Billing</h3><p>There is no checkout or payment processing in this release.</p></div>
          <div className="card"><h3>Operations</h3><p>Customer backups, monitoring, and support processes must be established before hosting becomes available.</p></div>
        </div>
      </section>
    </AppShell>
  )
}
