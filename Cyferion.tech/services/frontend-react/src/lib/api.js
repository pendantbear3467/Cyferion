export function getApiBase() {
  if (window.CYFERION_USE_API && window.CYFERION_API_BASE) return String(window.CYFERION_API_BASE)

  if (import.meta.env.DEV) return ''

  const host = (location && location.hostname) ? String(location.hostname) : ''
  const isLocal = host === 'localhost' || host === '127.0.0.1'
  const isCyferion = host === 'cyferion.tech' || host.endsWith('.cyferion.tech')

  if (isLocal) return `http://${host}:5050`
  if (isCyferion) return 'https://api.cyferion.tech'
  return ''
}

export function apiUrl(path) {
  const base = getApiBase()
  if (!base) return path
  return `${base}${path}`
}

export async function apiFetch(path, init) {
  return fetch(apiUrl(path), {
    credentials: 'include',
    ...init,
    headers: {
      ...(init && init.headers ? init.headers : {}),
    },
  })
}
