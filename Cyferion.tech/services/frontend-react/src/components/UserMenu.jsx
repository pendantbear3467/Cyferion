import { startTransition, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { logout } from '../lib/auth'
import { useAuth } from './authContext'

export function UserMenu({ initials, name, email }) {
  const { setUser } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const wrapperRef = useRef(null)

  useEffect(() => {
    function onDocClick(e) {
      if (!open) return
      if (wrapperRef.current && wrapperRef.current.contains(e.target)) return
      setOpen(false)
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') setOpen(false)
    }

    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  async function doLogout() {
    setSigningOut(true)
    setLogoutError('')
    try {
      await logout()
      startTransition(() => {
        setUser(null)
        navigate('/', { replace: true })
      })
    } catch {
      setLogoutError('Unable to sign out. Check your connection and try again.')
    } finally {
      setSigningOut(false)
    }
  }

  function go(path) {
    setOpen(false)
    navigate(path)
  }

  return (
    <div ref={wrapperRef} className="user-menu">
      <button
        type="button"
        className="user-avatar"
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        onClick={() => setOpen((v) => !v)}
      >
        {initials}
      </button>
      <div className="user-dropdown" hidden={!open} role="menu">
        <div className="user-dropdown-header">
          <div className="user-avatar user-avatar-lg" aria-hidden="true">{initials}</div>
          <div>
            <div className="user-name">{name}</div>
            <div className="user-email">{email}</div>
          </div>
        </div>
        <div className="user-dropdown-divider"></div>
        <div className="user-dropdown-actions">
          <button className="user-action" type="button" role="menuitem" onClick={() => go('/dashboards.html')}>
            <i className="fas fa-gauge-high user-action-icon"></i>
            Dashboard
          </button>
          <button className="user-action" type="button" role="menuitem" onClick={() => go('/account/settings')}>
            <i className="fas fa-gear user-action-icon"></i>
            Account settings
          </button>
          <button className="user-action" type="button" role="menuitem" onClick={() => go('/account/settings#subscription')}>
            <i className="fas fa-credit-card user-action-icon"></i>
            Manage subscription
          </button>
          <button className="user-action" type="button" role="menuitem" onClick={() => go('/server-hosting.html')}>
            <i className="fas fa-server user-action-icon"></i>
            Server hosting
          </button>
        </div>
        <div className="user-dropdown-divider"></div>
        <div className="user-dropdown-actions">
          {logoutError && <p role="alert">{logoutError}</p>}
          <button className="user-action user-action-danger" type="button" role="menuitem" onClick={doLogout} disabled={signingOut}>
            <i className="fas fa-arrow-right-from-bracket user-action-icon"></i>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </div>
    </div>
  )
}
