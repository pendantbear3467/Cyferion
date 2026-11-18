import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch, apiUrl, getApiBase } from './api'
import { getCsrfToken, logout, safeNextPath } from './auth'
import { getChatUrl, requestChatTicket } from './chat'

afterEach(() => {
  delete window.CYFERION_USE_API
  delete window.CYFERION_API_BASE
  vi.unstubAllGlobals()
})

describe('same-origin routing', () => {
  it('routes every API family through /api and sends cookies', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetch)
    expect(getApiBase()).toBe('/api')
    for (const path of ['/auth/me', '/account/profile', '/contact', '/health']) {
      expect(apiUrl(path)).toBe('/api' + path)
      await apiFetch(path)
      expect(fetch).toHaveBeenLastCalledWith('/api' + path, expect.objectContaining({ credentials: 'include' }))
    }
  })

  it('supports an explicit API base without trailing slash duplication', () => {
    window.CYFERION_USE_API = true
    window.CYFERION_API_BASE = 'https://api.example.test/'
    expect(apiUrl('/auth/me')).toBe('https://api.example.test/auth/me')
  })

  it('keeps WebSockets on the site ingress with the correct TLS scheme', () => {
    expect(getChatUrl('short ticket', 'https://cyferion.tech/chat-room.html')).toBe('wss://cyferion.tech/chat/ws?ticket=short+ticket')
    expect(getChatUrl('ticket', 'http://localhost:3000/chat-room.html')).toBe('ws://localhost:3000/chat/ws?ticket=ticket')
  })
})

describe('authentication boundaries', () => {
  it.each(['https://evil.test', '//evil.test', '/\\evil.test', '/bad\npath'])('rejects an unsafe next destination %j', (path) => {
    expect(safeNextPath('?next=' + encodeURIComponent(path))).toBe('/dashboards.html')
  })

  it('decodes next once and preserves local searches and fragments', () => {
    expect(safeNextPath('?next=' + encodeURIComponent('/account/settings?label=100%#security'))).toBe('/account/settings?label=100%#security')
  })

  it('reports missing CSRF data rather than submitting an empty token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }))
    await expect(getCsrfToken()).rejects.toThrow('csrf_failed')
  })

  it('does not acknowledge logout when the server rejects it', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ csrfToken: 'csrf' }) })
      .mockResolvedValueOnce({ ok: false })
    vi.stubGlobal('fetch', fetch)
    await expect(logout()).rejects.toThrow('logout_failed')
    expect(fetch).toHaveBeenLastCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST', headers: { 'X-CSRF-Token': 'csrf' } }))
  })

  it('requires an authenticated CSRF-protected chat ticket', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ csrfToken: 'csrf' }) })
      .mockResolvedValueOnce({ ok: false, status: 401 })
    vi.stubGlobal('fetch', fetch)
    await expect(requestChatTicket()).rejects.toThrow('session_expired')
    expect(fetch).toHaveBeenLastCalledWith('/api/chat/ticket', expect.objectContaining({ method: 'POST', headers: { 'X-CSRF-Token': 'csrf' } }))
  })
})
