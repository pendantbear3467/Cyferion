import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from './authContext'

export function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) return <p role="status">Checking your session…</p>

  if (!user) {
    const next = encodeURIComponent(location.pathname + (location.search || ''))
    return <Navigate to={`/registration/registration.html?next=${next}`} replace />
  }

  return children
}
