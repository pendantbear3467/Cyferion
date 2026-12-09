export function getApiBase() {
  if (window.CYFERION_USE_API && window.CYFERION_API_BASE) {
    return String(window.CYFERION_API_BASE).replace(/\/+$/, '')
  }
  return '/api'
}

export function apiUrl(path) {
  return getApiBase() + (path.startsWith('/') ? path : '/' + path)
}

export async function apiFetch(path, init) {
  const response = await fetch(apiUrl(path), {
    credentials: 'include',
    ...init,
    headers: {
      ...(init && init.headers ? init.headers : {}),
    },
  })
  if (response.status === 401 && !['/auth/login', '/auth/signup', '/auth/me'].includes(path)) {
    invalidateCurrentSession()
  }
  return response
}
import { invalidateCurrentSession } from './sessionEvents'
