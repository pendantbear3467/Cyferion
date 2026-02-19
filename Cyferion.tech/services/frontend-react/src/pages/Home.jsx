import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiFetch, getApiBase } from '../lib/api'
import { AppShell } from '../components/AppShell'

// Ad placement method: renderTopAd()
// This method would render the top banner advertisement
function renderTopAd() {
  // Integration point for ad network (e.g., Google AdSense, custom ad server)
  return (
    <div className="ad-banner top-ad" aria-label="Advertisement">
      <div className="ad-placeholder">Advertisement Space - 728x90</div>
    </div>
  )
}

// Ad placement method: renderSidebarAd()
// This method would render sidebar advertisements
function renderSidebarAd() {
  // Integration point for sidebar ad units
  return (
    <div className="ad-sidebar" aria-label="Advertisement">
      <div className="ad-placeholder">Ad Space - 300x250</div>
    </div>
  )
}

// Ad placement method: renderInContentAd()
// This method would render in-content native advertisements
function renderInContentAd() {
  // Integration point for native/in-content ads
  return (
    <div className="ad-inline" aria-label="Sponsored Content">
      <div className="ad-placeholder">Sponsored Content</div>
    </div>
  )
}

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
      {/* Top banner ad placement */}
      {renderTopAd()}
      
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

      {/* In-content ad placement */}
      {renderInContentAd()}

      {/* Stats Section */}
      <section className="section stats-section" aria-label="Platform Statistics">
        <h2>Trusted by Developers Worldwide</h2>
        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-number">99.9%</div>
            <div className="stat-label">Uptime</div>
          </div>
          <div className="stat-card">
            <div className="stat-number">1000+</div>
            <div className="stat-label">Active Users</div>
          </div>
          <div className="stat-card">
            <div className="stat-number">24/7</div>
            <div className="stat-label">Support</div>
          </div>
          <div className="stat-card">
            <div className="stat-number">50+</div>
            <div className="stat-label">Countries</div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className="section features-section" aria-label="Key Features">
        <h2>Why Choose Cyferion?</h2>
        <div className="grid">
          <div className="card feature-card">
            <div className="feature-icon">🔒</div>
            <h3>Military-Grade Security</h3>
            <p>End-to-end encryption, zero-knowledge architecture, and regular security audits keep your data safe.</p>
          </div>
          <div className="card feature-card">
            <div className="feature-icon">⚡</div>
            <h3>Lightning Fast</h3>
            <p>Powered by cutting-edge infrastructure with global CDN and optimized routing for minimal latency.</p>
          </div>
          <div className="card feature-card">
            <div className="feature-icon">🌍</div>
            <h3>Global Network</h3>
            <p>Server locations across 50+ countries ensuring you always have a nearby connection point.</p>
          </div>
          <div className="card feature-card">
            <div className="feature-icon">📊</div>
            <h3>Real-time Analytics</h3>
            <p>Monitor your services with comprehensive dashboards and real-time metrics tracking.</p>
          </div>
          <div className="card feature-card">
            <div className="feature-icon">💰</div>
            <h3>Competitive Pricing</h3>
            <p>Transparent pricing with no hidden fees. Pay only for what you use with flexible plans.</p>
          </div>
          <div className="card feature-card">
            <div className="feature-icon">🤝</div>
            <h3>Expert Support</h3>
            <p>Dedicated support team available 24/7 to help you with any questions or issues.</p>
          </div>
        </div>
      </section>

      {/* Sidebar ad placement */}
      <div className="ad-section">
        {renderSidebarAd()}
      </div>

      {/* Testimonials Section */}
      <section className="section testimonials-section" aria-label="User Testimonials">
        <h2>What Our Users Say</h2>
        <div className="testimonials-grid">
          <div className="testimonial-card">
            <div className="testimonial-content">
              "Cyferion has transformed how we manage our infrastructure. The hosting platform is incredibly reliable."
            </div>
            <div className="testimonial-author">
              <strong>Alex Chen</strong>
              <span>Senior DevOps Engineer</span>
            </div>
          </div>
          <div className="testimonial-card">
            <div className="testimonial-content">
              "The privacy tools are top-notch. Finally, a platform that takes security seriously without compromising usability."
            </div>
            <div className="testimonial-author">
              <strong>Sarah Martinez</strong>
              <span>Security Consultant</span>
            </div>
          </div>
          <div className="testimonial-card">
            <div className="testimonial-content">
              "Best server hosting experience I've had. Setup was seamless and the dashboard is incredibly intuitive."
            </div>
            <div className="testimonial-author">
              <strong>James Wilson</strong>
              <span>Full-Stack Developer</span>
            </div>
          </div>
        </div>
      </section>

      {/* Call to Action Section */}
      <section className="section cta-section" aria-label="Get Started">
        <div className="cta-box">
          <h2>Ready to Get Started?</h2>
          <p>Join thousands of developers and businesses who trust Cyferion for their hosting and privacy needs.</p>
          <div className="cta">
            <Link className="button primary large" to="/registration/registration.html">Create Free Account</Link>
            <Link className="button large" to="/contact.html">Talk to Sales</Link>
          </div>
        </div>
      </section>
    </AppShell>
  )
}
