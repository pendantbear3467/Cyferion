import { useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { useAuth } from './authContext'
import { UserMenu } from './UserMenu'

function getInitials(name) {
  const safe = (name || '').trim()
  if (!safe) return 'CU'
  const parts = safe.split(/\s+/)
  const a = parts[0] ? parts[0][0] : 'C'
  const b = parts[1] ? parts[1][0] : 'U'
  return `${a}${b}`.toUpperCase()
}

export function SiteHeader() {
  const { user } = useAuth()
  const [navOpen, setNavOpen] = useState(false)

  function closeNav() {
    setNavOpen(false)
  }

  const authLink = useMemo(() => {
    if (user) return { to: '/dashboards.html', text: 'Dashboard' }
    return { to: '/registration/registration.html', text: 'Sign in' }
  }, [user])

  return (
    <header className="site-header">
      <div className="header-inner">
        <NavLink className="brand" to="/" aria-label="Cyferion Home" end onClick={closeNav}>
          <span className="brand-mark" aria-hidden="true"></span>
          <span>
            <span className="brand-title">CYFERION</span>
            <span className="brand-sub">Secure platforms • Cloud • Community</span>
          </span>
        </NavLink>

        <div className="header-actions" data-header-actions>
          <button
            className="nav-toggle"
            type="button"
            aria-controls="site-nav"
            aria-expanded={navOpen ? 'true' : 'false'}
            onClick={() => setNavOpen((v) => !v)}
          >
            Menu
          </button>

          <nav className="nav" id="site-nav" data-nav data-open={navOpen ? 'true' : 'false'}>
            <NavLink to="/" end onClick={closeNav}>
              Home
            </NavLink>
            <NavLink to="/server-hosting.html" onClick={closeNav}>Server Hosting</NavLink>
            <NavLink to="/dashboards.html" onClick={closeNav}>Dashboards</NavLink>
            <NavLink to="/chat-room.html" onClick={closeNav}>Chat Room</NavLink>
            <NavLink to="/contact.html" onClick={closeNav}>Contact</NavLink>
            <NavLink to={authLink.to} onClick={closeNav}>{authLink.text}</NavLink>
          </nav>

          <div className="user-menu" data-user-menu>
            {user ? (
              <UserMenu
                initials={getInitials(user.name)}
                name={user.name || 'Signed in'}
                email={user.email || ''}
              />
            ) : null}
          </div>
        </div>
      </div>
    </header>
  )
}
