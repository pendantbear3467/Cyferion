import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchMe } from '../lib/auth'
import { subscribeSessionEvents } from '../lib/sessionEvents'
import { AuthContext } from './authContext'

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(null)
  const [loading, setLoading] = useState(true)
  const revision = useRef(0)
  const mounted = useRef(false)
  const setUser = useCallback((value) => {
    revision.current += 1
    setUserState(value)
    setLoading(false)
  }, [])

  const refresh = useCallback(async () => {
    const currentRevision = ++revision.current
    try {
      const me = await fetchMe()
      if (mounted.current && revision.current === currentRevision) setUserState(me)
    } catch {
      if (mounted.current && revision.current === currentRevision) setUserState(null)
    } finally {
      if (mounted.current && revision.current === currentRevision) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    // Hydrate asynchronously; event-driven refreshes also ignore stale responses.
    Promise.resolve().then(() => { if (mounted.current) refresh() })
    const unsubscribe = subscribeSessionEvents((kind) => {
      if (kind === 'invalidated') setUser(null)
      else refresh()
    })
    const onFocus = () => { if (document.visibilityState !== 'hidden') refresh() }
    const onPageShow = (event) => { if (event.persisted) refresh() }
    window.addEventListener('focus', onFocus)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      mounted.current = false
      revision.current += 1
      unsubscribe()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refresh, setUser])

  const value = useMemo(() => ({ user, setUser, loading }), [user, setUser, loading])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
