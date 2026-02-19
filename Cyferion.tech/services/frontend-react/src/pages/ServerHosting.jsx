import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/AppShell'

export function ServerHosting() {
  const [selectedPlan, setSelectedPlan] = useState('standard')
  const [selectedRegion, setSelectedRegion] = useState('us-east')

  useEffect(() => {
    document.title = 'Server Hosting • Cyferion'
  }, [])

  const plans = [
    {
      id: 'starter',
      name: 'Starter',
      price: '$9.99',
      cpu: '2 vCPU',
      ram: '4 GB',
      storage: '50 GB SSD',
      bandwidth: '1 TB',
      features: ['Basic DDoS Protection', 'Daily Backups', 'Email Support']
    },
    {
      id: 'standard',
      name: 'Standard',
      price: '$29.99',
      cpu: '4 vCPU',
      ram: '8 GB',
      storage: '150 GB SSD',
      bandwidth: '3 TB',
      features: ['Advanced DDoS Protection', 'Hourly Backups', '24/7 Chat Support', 'Free SSL Certificates'],
      popular: true
    },
    {
      id: 'premium',
      name: 'Premium',
      price: '$79.99',
      cpu: '8 vCPU',
      ram: '16 GB',
      storage: '500 GB SSD',
      bandwidth: '10 TB',
      features: ['Enterprise DDoS Protection', 'Real-time Backups', '24/7 Priority Support', 'Free SSL Certificates', 'Dedicated IP']
    },
    {
      id: 'enterprise',
      name: 'Enterprise',
      price: 'Custom',
      cpu: 'Custom',
      ram: 'Custom',
      storage: 'Custom SSD',
      bandwidth: 'Unlimited',
      features: ['Enterprise DDoS Protection', 'Continuous Backups', 'Dedicated Account Manager', 'Custom Solutions', 'SLA Guarantee']
    }
  ]

  const regions = [
    { id: 'us-east', name: 'US East (Virginia)', latency: '12ms' },
    { id: 'us-west', name: 'US West (California)', latency: '45ms' },
    { id: 'eu-central', name: 'EU Central (Frankfurt)', latency: '78ms' },
    { id: 'asia-pacific', name: 'Asia Pacific (Singapore)', latency: '120ms' },
    { id: 'uk', name: 'UK (London)', latency: '65ms' },
    { id: 'canada', name: 'Canada (Toronto)', latency: '25ms' }
  ]

  return (
    <AppShell>
      <section className="hero hosting-hero" aria-label="Server Hosting">
        <div className="hero-inner">
          <div>
            <h1>Premium Server Hosting</h1>
            <p>
              Deploy your applications on enterprise-grade infrastructure with automatic scaling,
              99.99% uptime guarantee, and global CDN integration.
            </p>
            <div className="cta">
              <Link className="button primary" to="/registration/registration.html">Start Free Trial</Link>
              <Link className="button" to="/contact.html">Contact Sales</Link>
            </div>
            <ul className="pills" aria-label="Hosting Features">
              <li>Instant Deploy</li>
              <li>Auto Scaling</li>
              <li>Load Balancing</li>
              <li>99.99% SLA</li>
              <li>Global CDN</li>
            </ul>
          </div>

          <aside className="hero-panel hosting-panel" aria-label="Quick Stats">
            <div className="kv">
              <div className="kv-row">
                <strong>Deployment Time</strong>
                <span>&lt; 60 seconds</span>
              </div>
              <div className="kv-row">
                <strong>Global Locations</strong>
                <span>50+ regions</span>
              </div>
              <div className="kv-row">
                <strong>Uptime SLA</strong>
                <span>99.99%</span>
              </div>
              <div className="kv-row">
                <strong>Support</strong>
                <span>24/7 Expert Team</span>
              </div>
            </div>
          </aside>
        </div>
      </section>

      {/* Pricing Plans */}
      <section className="section pricing-section" aria-label="Hosting Plans">
        <h2>Choose Your Perfect Plan</h2>
        <p className="section-subtitle">All plans include free SSL certificates, DDoS protection, and automated backups</p>
        
        <div className="pricing-grid">
          {plans.map((plan) => (
            <div 
              key={plan.id}
              className={`pricing-card ${plan.popular ? 'popular' : ''} ${selectedPlan === plan.id ? 'selected' : ''}`}
              onClick={() => setSelectedPlan(plan.id)}
            >
              {plan.popular && <div className="popular-badge">Most Popular</div>}
              <h3>{plan.name}</h3>
              <div className="price">{plan.price}<span className="period">/month</span></div>
              
              <div className="specs">
                <div className="spec-item"><strong>CPU:</strong> {plan.cpu}</div>
                <div className="spec-item"><strong>RAM:</strong> {plan.ram}</div>
                <div className="spec-item"><strong>Storage:</strong> {plan.storage}</div>
                <div className="spec-item"><strong>Bandwidth:</strong> {plan.bandwidth}</div>
              </div>

              <ul className="features-list">
                {plan.features.map((feature, idx) => (
                  <li key={idx}>✓ {feature}</li>
                ))}
              </ul>

              <Link 
                className={`button ${plan.popular ? 'primary' : ''} full-width`}
                to="/registration/registration.html"
              >
                Get Started
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* Server Locations */}
      <section className="section regions-section" aria-label="Server Locations">
        <h2>Global Server Network</h2>
        <p className="section-subtitle">Choose from 50+ server locations worldwide for optimal performance</p>
        
        <div className="regions-grid">
          {regions.map((region) => (
            <div 
              key={region.id}
              className={`region-card ${selectedRegion === region.id ? 'selected' : ''}`}
              onClick={() => setSelectedRegion(region.id)}
            >
              <h3>{region.name}</h3>
              <div className="latency">
                <span className="latency-dot"></span>
                {region.latency} latency
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Features Grid */}
      <section className="section hosting-features" aria-label="Platform Features">
        <h2>Everything You Need to Host Successfully</h2>
        
        <div className="grid">
          <div className="card">
            <h3>🚀 One-Click Deploy</h3>
            <p>Deploy your applications instantly with our streamlined deployment process. Support for Docker, Node.js, Python, PHP, and more.</p>
          </div>
          <div className="card">
            <h3>📈 Auto Scaling</h3>
            <p>Automatically scale your resources based on demand. Handle traffic spikes without manual intervention.</p>
          </div>
          <div className="card">
            <h3>🔄 Load Balancing</h3>
            <p>Distribute traffic efficiently across multiple servers with built-in load balancing and health checks.</p>
          </div>
          <div className="card">
            <h3>💾 Automated Backups</h3>
            <p>Daily automated backups with one-click restore. Your data is always safe and recoverable.</p>
          </div>
          <div className="card">
            <h3>🔐 Advanced Security</h3>
            <p>DDoS protection, firewall rules, SSL certificates, and regular security patches included.</p>
          </div>
          <div className="card">
            <h3>📊 Real-Time Monitoring</h3>
            <p>Track CPU, RAM, disk usage, and network traffic with comprehensive monitoring dashboards.</p>
          </div>
          <div className="card">
            <h3>🌐 Global CDN</h3>
            <p>Built-in CDN integration for lightning-fast content delivery to users worldwide.</p>
          </div>
          <div className="card">
            <h3>🔧 Custom Configurations</h3>
            <p>Full root access and custom configurations for advanced users who need complete control.</p>
          </div>
        </div>
      </section>

      {/* Supported Technologies */}
      <section className="section tech-section" aria-label="Supported Technologies">
        <h2>Supports Your Favorite Technologies</h2>
        <div className="tech-grid">
          <div className="tech-item">Node.js</div>
          <div className="tech-item">Python</div>
          <div className="tech-item">Docker</div>
          <div className="tech-item">PHP</div>
          <div className="tech-item">Ruby</div>
          <div className="tech-item">Go</div>
          <div className="tech-item">Java</div>
          <div className="tech-item">.NET</div>
          <div className="tech-item">MySQL</div>
          <div className="tech-item">PostgreSQL</div>
          <div className="tech-item">MongoDB</div>
          <div className="tech-item">Redis</div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="section cta-section" aria-label="Get Started">
        <div className="cta-box">
          <h2>Ready to Deploy Your Application?</h2>
          <p>Start with a 14-day free trial. No credit card required.</p>
          <div className="cta">
            <Link className="button primary large" to="/registration/registration.html">Start Free Trial</Link>
            <Link className="button large" to="/dashboards.html">View Dashboards</Link>
          </div>
        </div>
      </section>
    </AppShell>
  )
}
