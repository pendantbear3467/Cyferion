import { apiFetch } from './api'
import { getCsrfToken } from './auth'

export async function fetchProfile() {
  const res = await apiFetch('/account/profile', { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return (data && data.profile) ? data.profile : null
}

export async function updateProfile({ name }) {
  const csrfToken = await getCsrfToken()
  const res = await apiFetch('/account/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ name }),
  })
  let json = null
  try { json = await res.json() } catch { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) ? String(json.error) : 'update_failed')
  return json
}

export async function changePassword({ currentPassword, newPassword }) {
  const csrfToken = await getCsrfToken()
  const res = await apiFetch('/account/password', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ currentPassword, newPassword }),
  })
  let json = null
  try { json = await res.json() } catch { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) ? String(json.error) : 'change_failed')
  return json
}

export async function fetchSettings() {
  const res = await apiFetch('/account/settings', { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return (data && data.settings) ? data.settings : null
}

export async function updateSettings(updates) {
  const csrfToken = await getCsrfToken()
  const res = await apiFetch('/account/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(updates),
  })
  let json = null
  try { json = await res.json() } catch { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) ? String(json.error) : 'update_failed')
  return json
}

export async function fetchSubscription() {
  const res = await apiFetch('/account/subscription', { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return (data && data.subscription !== undefined) ? data.subscription : null
}

export async function cancelSubscription() {
  const csrfToken = await getCsrfToken()
  const res = await apiFetch('/account/subscription', {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': csrfToken },
  })
  let json = null
  try { json = await res.json() } catch { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) ? String(json.error) : 'cancel_failed')
  return json
}

export function humanAccountError(code) {
  switch (code) {
    case 'wrong_password': return 'Current password is incorrect.'
    case 'weak_password': return 'New password must be at least 12 characters.'
    case 'missing_fields': return 'Please fill in all required fields.'
    case 'name_too_long': return 'Name must be 120 characters or fewer.'
    case 'no_active_subscription': return 'No active subscription found.'
    case 'csrf_failed': return 'Security check failed. Refresh the page and try again.'
    default: return 'Something went wrong. Please try again.'
  }
}
