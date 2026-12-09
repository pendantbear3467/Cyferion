export const SESSION_EVENT_KEY = 'cyferion:session-event'
const INVALIDATED_EVENT = 'cyferion:session-invalidated'

// Broadcast only a change marker. Credentials and account data never enter storage.
export function notifyOtherTabs(kind) {
  if (!['changed', 'invalidated'].includes(kind)) return
  try {
    window.localStorage.setItem(SESSION_EVENT_KEY, JSON.stringify({
      kind,
      nonce: window.crypto.randomUUID(),
    }))
  } catch {
    // Storage may be blocked. Focus/visibility refresh still checks the session.
  }
}

export function invalidateCurrentSession() {
  window.dispatchEvent(new Event(INVALIDATED_EVENT))
}

export function subscribeSessionEvents(listener) {
  function onStorage(event) {
    if (event.key !== SESSION_EVENT_KEY || !event.newValue || event.newValue.length > 256) return
    try {
      const message = JSON.parse(event.newValue)
      if (message && ['changed', 'invalidated'].includes(message.kind)) listener(message.kind)
    } catch {
      // Ignore malformed or unrelated storage values.
    }
  }
  const onInvalidated = () => listener('invalidated')
  window.addEventListener('storage', onStorage)
  window.addEventListener(INVALIDATED_EVENT, onInvalidated)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(INVALIDATED_EVENT, onInvalidated)
  }
}
