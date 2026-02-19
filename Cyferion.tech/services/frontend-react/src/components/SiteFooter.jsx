import { Link, useLocation } from 'react-router-dom'
import { useMemo } from 'react'

export function SiteFooter({ variant = 'full' }) {
  const location = useLocation()
  const year = useMemo(() => String(new Date().getFullYear()), [])

  if (variant === 'compact') {
    return (
      <footer className="site-footer">
        <div className="footer-inner">
          <small>© {year} Cyferion</small>
          <small>
            <Link className="footer-link" to={location.pathname === '/' ? '/contact.html' : '/'}>
              {location.pathname === '/' ? 'Security & contact' : 'Home'}
            </Link>
          </small>
        </div>
      </footer>
    )
  }

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <small>© {year} Cyferion</small>
        <small>
          <Link className="footer-link" to="/information/PrivacyPolicy.html">Privacy Policy</Link>
          {' '}·{' '}
          <Link className="footer-link" to="/information/termsOfservice.html">Terms of Service</Link>
        </small>
        <small><Link className="footer-link" to="/contact.html">Security &amp; contact</Link></small>
      </div>
    </footer>
  )
}
