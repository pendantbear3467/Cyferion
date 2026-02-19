import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/AppShell'

export function Contact() {
  useEffect(() => {
    document.title = 'Contact • Cyferion'
  }, [])

  function onSubmit(e) {
    e.preventDefault()
    alert('This is a static demo page — wiring it to the API is the next step.')
  }

  return (
    <AppShell footerVariant="compact">
      <section className="hero" aria-label="Contact">
        <div className="hero-inner">
          <div>
            <h1>Contact Cyferion</h1>
            <p>
              Use this form to request access, report a bug, or ask about VPNs, hosting, cloud storage, or interactive chat.
              (This is a static demo page — wiring it to the API is the next step.)
            </p>

            <form className="form" action="#" method="post" autoComplete="on" onSubmit={onSubmit}>
              <div className="notice" data-form-status hidden role="status" aria-live="polite"></div>

              <div className="field">
                <label htmlFor="name">Name</label>
                <input id="name" name="name" type="text" maxLength={80} required />
              </div>

              <div className="field">
                <label htmlFor="email">Email</label>
                <input id="email" name="email" type="email" maxLength={120} required />
              </div>

              <div className="field">
                <label htmlFor="topic">Topic</label>
                <input id="topic" name="topic" type="text" maxLength={120} placeholder="VPN / Hosting / Storage / Chat / Projects" />
              </div>

              <div className="field">
                <label htmlFor="message">Message</label>
                <textarea id="message" name="message" rows={6} maxLength={2000} required></textarea>
              </div>

              <div className="cta">
                <button className="button primary" type="submit">Send (demo)</button>
                <Link className="button" to="/">Back to home</Link>
              </div>

              <p className="form-note">
                Security note: in production this should POST to the API with CSRF protection, rate limiting, and server-side validation.
              </p>
            </form>
          </div>

          <aside className="hero-panel" aria-label="Quick links">
            <div className="kv">
              <div className="kv-row">
                <strong>Dashboards</strong>
                <span><Link to="/dashboards.html">Open</Link></span>
              </div>
              <div className="kv-row">
                <strong>Sign in</strong>
                <span><Link to="/registration/registration.html">Open</Link></span>
              </div>
            </div>
          </aside>
        </div>
      </section>
    </AppShell>
  )
}
