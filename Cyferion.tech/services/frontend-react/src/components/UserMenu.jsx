import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { logout } from '../lib/auth'
import { useAuth } from './authContext'

export function UserMenu({ initials, name, email }) {
  const { setUser } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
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
    await logout()
    setUser(null)
    navigate('/')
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
      <div className="user-dropdown" hidden={!open}>
        <div className="user-dropdown-header">
          <div className="user-name">{name}</div>
          <div className="user-email">{email}</div>
        </div>
        <div className="user-dropdown-actions">
          <button className="user-action" type="button" onClick={() => navigate('/dashboards.html')}>Open dashboard</button>
          <button className="user-action" type="button" onClick={doLogout}>Sign out</button>
        </div>
      </div>
    </div>
  )
}
