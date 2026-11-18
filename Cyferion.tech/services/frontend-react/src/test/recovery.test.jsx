import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { AuthProvider } from '../components/AuthProvider'

const member = { id: 'member-id', email: 'member@example.test', name: 'Test User' }
let signedIn
let failLogout
let failSettings
let fetchMock
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

beforeEach(() => {
  signedIn = false
  failLogout = false
  failSettings = false
  fetchMock = vi.fn(async (url) => {
    if (url === '/api/auth/me') return signedIn ? response({ user: member }) : response({}, 401)
    if (url === '/api/auth/csrf') return response({ csrfToken: 'csrf' })
    if (url === '/api/auth/login' || url === '/api/auth/signup') {
      signedIn = true
      return response({ user: member })
    }
    if (url === '/api/auth/logout') {
      if (failLogout) return response({}, 500)
      signedIn = false
      return response({ ok: true })
    }
    if (url === '/api/account/settings') {
      if (failSettings) throw new TypeError('offline')
      return response({ settings: { analytics_enabled: false, cookies_accepted: false, cache_enabled: false, developer_mode: false, experimental_features: false } })
    }
    if (url === '/api/account/password') { signedIn = false; return response({ ok: true }) }
    if (url === '/api/chat/ticket') return response({ ticket: 'fresh-ticket' })
    if (url === '/api/account/subscription') return response({ subscription: null })
    if (url === '/api/health') return response({ ok: true })
    throw new Error('Unexpected fetch: ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => { vi.unstubAllGlobals() })

function open(path) {
  render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>)
  return userEvent.setup()
}

describe('recovered member flows', () => {
  it('signs in and enters a protected dashboard without reloading', async () => {
    const user = open('/registration/registration.html')
    await user.type(screen.getByLabelText('Email address'), member.email)
    await user.type(screen.getByLabelText('Password'), 'a-long-password')
    await user.click(screen.getAllByRole('button', { name: 'Sign In' })[1])
    await screen.findByRole('heading', { name: 'Dashboards' })
    expect(screen.getByText('Welcome, Test User. Manage your account and join community text chat.')).toBeTruthy()
  })

  it('creates an account and follows a protected local destination', async () => {
    const user = open('/registration/registration.html?next=%2Faccount%2Fsettings%23subscription')
    await user.click(screen.getByRole('button', { name: 'Sign Up' }))
    await user.type(screen.getByLabelText('Display name'), member.name)
    await user.type(screen.getByLabelText('Email address'), member.email)
    await user.type(screen.getByLabelText('Password'), 'a-long-password')
    await user.type(screen.getByLabelText('Confirm password'), 'a-long-password')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Create Account' }))
    await screen.findByRole('heading', { name: 'Subscription' })
    expect(screen.getByText("You don't have an active subscription.")).toBeTruthy()
  })

  it('redirects an anonymous chat visitor before requesting a ticket', async () => {
    open('/chat-room.html')
    await screen.findByRole('heading', { name: 'Welcome to Cyferion' })
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/chat/ticket')).toBe(false)
  })

  it('keeps the member signed in and shows retryable logout errors', async () => {
    signedIn = true
    failLogout = true
    const user = open('/dashboards.html')
    await screen.findByRole('heading', { name: 'Dashboards' })
    await user.click(screen.getByRole('button', { name: 'TU' }))
    await user.click(screen.getByRole('menuitem', { name: /Sign out/ }))
    await screen.findByRole('alert')
    expect(screen.getByRole('heading', { name: 'Dashboards' })).toBeTruthy()
    failLogout = false
    await user.click(screen.getByRole('menuitem', { name: /Sign out/ }))
    await screen.findByRole('heading', { name: 'A place to connect and build.' })
  })

  it('settles failed account loading and retries instead of remaining at Loading', async () => {
    signedIn = true
    failSettings = true
    const user = open('/account/settings#privacy')
    await screen.findByRole('alert')
    expect(screen.queryByText('Loading…')).toBeNull()
    failSettings = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Optional cookie preference')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('session and chat lifecycle', () => {
  it('does not overwrite a successful login with an older hydration response', async () => {
    let resolveHydration
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveHydration = resolve }))
    const user = open('/registration/registration.html')
    await user.type(screen.getByLabelText('Email address'), member.email)
    await user.type(screen.getByLabelText('Password'), 'a-long-password')
    await user.click(screen.getAllByRole('button', { name: 'Sign In' })[1])
    await screen.findByRole('heading', { name: 'Dashboards' })
    await act(async () => { resolveHydration(response({}, 401)) })
    expect(screen.getByRole('heading', { name: 'Dashboards' })).toBeTruthy()
  })

  it('ends the local session after password change and explains the new sign-in', async () => {
    signedIn = true
    const user = open('/account/settings#security')
    await screen.findByRole('heading', { name: 'Security' })
    await user.type(screen.getByLabelText('Current password'), 'old-long-password')
    await user.type(screen.getByLabelText('New password'), 'new-long-password')
    await user.type(screen.getByLabelText('Confirm new password'), 'new-long-password')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    await screen.findByText('Password changed. Sign in again with your new password.')
    expect(screen.queryByRole('heading', { name: 'Account Settings' })).toBeNull()
  })

  it('uses a fresh authenticated chat ticket and closes chat when signing out', async () => {
    signedIn = true
    const sockets = []
    class FakeSocket {
      static OPEN = 1
      readyState = 0
      listeners = {}
      send = vi.fn()
      close = vi.fn()
      constructor(url) { this.url = url; sockets.push(this) }
      addEventListener(name, handler) { this.listeners[name] = handler }
    }
    vi.stubGlobal('WebSocket', FakeSocket)
    const user = open('/chat-room.html')
    await waitFor(() => expect(sockets).toHaveLength(1))
    const socket = sockets[0]
    expect(socket.url).toBe('ws://localhost:3000/chat/ws?ticket=fresh-ticket')
    await act(async () => { socket.readyState = 1; socket.listeners.open() })
    await user.type(screen.getByLabelText('Message'), 'hello members')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: 'chat', text: 'hello members' }))
    await act(async () => { socket.listeners.message({ data: 'null' }) })
    await user.click(screen.getByRole('button', { name: 'TU' }))
    await user.click(screen.getByRole('menuitem', { name: /Sign out/ }))
    await screen.findByRole('heading', { name: 'A place to connect and build.' })
    expect(socket.close).toHaveBeenCalled()
  })
})
