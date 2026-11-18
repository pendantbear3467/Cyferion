import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchMe } from '../lib/auth'
import { AuthContext } from './authContext'

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(null)
  const [loading, setLoading] = useState(true)
  const revision = useRef(0)
  const setUser = useCallback((value) => {
    revision.current += 1
    setUserState(value)
    setLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    const initialRevision = revision.current

    async function hydrate() {
      setLoading(true)
      try {
        const me = await fetchMe()
        if (!cancelled && revision.current === initialRevision) setUserState(me)
      } catch {
        if (!cancelled && revision.current === initialRevision) setUserState(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    hydrate()
    return () => {
      cancelled = true
    }
  }, [])

  const value = useMemo(() => ({ user, setUser, loading }), [user, setUser, loading])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
