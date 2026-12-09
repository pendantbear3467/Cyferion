import { apiFetch } from './api'
import { notifyOtherTabs } from './sessionEvents'

export async function ensureCsrfCookie() {
  try {
    await apiFetch('/auth/csrf', { method: 'GET' })
  } catch {
    // ignore
  }
}

export async function getCsrfToken() {
  const res = await apiFetch('/auth/csrf', { method: 'GET' })
  if (!res.ok) throw new Error('csrf_failed')
  const data = await res.json()
  if (!data?.csrfToken) throw new Error('csrf_failed')
  return String(data.csrfToken)
}

export async function fetchMe() {
  const res = await apiFetch('/auth/me', { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return (data && data.user) ? data.user : null
}

export async function logout() {
  const csrfToken = await getCsrfToken()
  const res = await apiFetch('/auth/logout', {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken },
  })
  if (!res.ok) throw new Error('logout_failed')
  notifyOtherTabs('invalidated')
}

export function safeNextPath(search) {
  const next = new URLSearchParams(search).get('next')
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || [...next].some((char) => char.charCodeAt(0) <= 32)) {
    return '/dashboards.html'
  }
  const target = new URL(next, window.location.origin)
  return target.origin === window.location.origin
    ? target.pathname + target.search + target.hash
    : '/dashboards.html'
}

export function humanAuthError(code) {
  switch (code) {
    case 'invalid_credentials': return 'Invalid email or password.'
    case 'account_locked': return 'Too many attempts. Try again in a bit.'
    case 'missing_credentials': return 'Enter your email and password.'
    case 'email_in_use': return 'That email is already in use.'
    case 'invalid_email': return 'Please enter a valid email.'
    case 'weak_password': return 'Password must be at least 12 characters.'
    case 'password_too_long': return 'Password is too long. Use at most 72 UTF-8 bytes.'
    case 'name_too_long': return 'Display name must be 120 characters or fewer.'
    case 'csrf_failed': return 'Security check failed. Refresh the page and try again.'
    default: return 'Something went wrong. Please try again.'
  }
}

export async function login({ email, password, csrfToken }) {
  const res = await apiFetch('/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ email, password }),
  })

  let json = null
  try { json = await res.json() } catch { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) ? String(json.error) : 'login_failed')
  notifyOtherTabs('changed')
  return json
}

export async function signup({ name, email, password, csrfToken }) {
  const res = await apiFetch('/auth/signup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ name, email, password }),
  })

  let json = null
  try { json = await res.json() } catch { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) ? String(json.error) : 'signup_failed')
  notifyOtherTabs('changed')
  return json
}
