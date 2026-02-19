import { apiFetch } from './api'

export async function ensureCsrfCookie() {
  try {
    await apiFetch('/auth/csrf', { method: 'GET' })
  } catch {
    // ignore
  }
}

export async function getCsrfToken() {
  try {
    const res = await apiFetch('/auth/csrf', { method: 'GET' })
    const data = await res.json()
    return (data && data.csrfToken) ? String(data.csrfToken) : ''
  } catch {
    return ''
  }
}

export async function fetchMe() {
  const res = await apiFetch('/auth/me', { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return (data && data.user) ? data.user : null
}

export async function logout() {
  try {
    await apiFetch('/auth/logout', { method: 'POST' })
  } catch {
    // ignore
  }
}

export function humanAuthError(code) {
  switch (code) {
    case 'invalid_credentials': return 'Invalid email or password.'
    case 'account_locked': return 'Too many attempts. Try again in a bit.'
    case 'missing_credentials': return 'Enter your email and password.'
    case 'email_in_use': return 'That email is already in use.'
    case 'invalid_email': return 'Please enter a valid email.'
    case 'weak_password': return 'Password must be at least 12 characters.'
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
  return json
}
