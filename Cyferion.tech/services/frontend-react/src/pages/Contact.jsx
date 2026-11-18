import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch } from '../lib/api'
import { getCsrfToken } from '../lib/auth'
import { AppShell } from '../components/AppShell'

export function Contact() {
  useEffect(() => {
    document.title = 'Contact • Cyferion'
  }, [])

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [topic, setTopic] = useState('')
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState(null) // null | 'sending' | 'success' | 'error'
  const [errorMsg, setErrorMsg] = useState('')

  async function onSubmit(e) {
    e.preventDefault()
    setStatus('sending')
    setErrorMsg('')
    try {
      const csrfToken = await getCsrfToken()
      const res = await apiFetch('/contact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({ name, email, topic, message }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error((data && data.error) ? String(data.error) : 'send_failed')
      }
      setStatus('success')
      setName('')
      setEmail('')
      setTopic('')
      setMessage('')
    } catch {
      setStatus('error')
      setErrorMsg('Unable to send your message. Please try again or email us directly.')
    }
  }

  return (
    <AppShell footerVariant="compact">
      <section className="hero" aria-label="Contact">
        <div className="hero-inner">
          <div>
            <h1>Contact Cyferion</h1>
            <p>
              Use this form to report a bug, ask about your account, or share feedback. Hosting and cloud storage are planned services.
            </p>

            {status === 'success' ? (
              <div className="notice" role="status">
                <strong>Message received.</strong> For a time-sensitive request, email pendantbear3467@gmail.com directly.
              </div>
            ) : (
              <form className="form" autoComplete="on" onSubmit={onSubmit}>
                {status === 'error' && (
                  <div className="notice notice-error" role="alert">{errorMsg}</div>
                )}

                <div className="field">
                  <label htmlFor="name">Name</label>
                  <input id="name" name="name" type="text" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} />
                </div>

                <div className="field">
                  <label htmlFor="email">Email</label>
                  <input id="email" name="email" type="email" maxLength={120} required value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>

                <div className="field">
                  <label htmlFor="topic">Topic</label>
                  <input id="topic" name="topic" type="text" maxLength={120} placeholder="VPN / Hosting / Storage / Chat / Projects" value={topic} onChange={(e) => setTopic(e.target.value)} />
                </div>

                <div className="field">
                  <label htmlFor="message">Message</label>
                  <textarea id="message" name="message" rows={6} minLength={10} maxLength={2000} required value={message} onChange={(e) => setMessage(e.target.value)}></textarea>
                </div>

                <div className="cta">
                  <button className="button primary" type="submit" disabled={status === 'sending'}>
                    {status === 'sending' ? 'Sending…' : 'Send message'}
                  </button>
                  <Link className="button" to="/">Back to home</Link>
                </div>
              </form>
            )}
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
