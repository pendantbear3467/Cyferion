import { apiFetch } from './api'
import { getCsrfToken } from './auth'

export function getChatUrl(ticket, pageUrl = window.location.href) {
  const url = new URL('/chat/ws', pageUrl)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ticket', ticket)
  return url.toString()
}

export async function requestChatTicket() {
  const csrfToken = await getCsrfToken()
  const response = await apiFetch('/chat/ticket', {
    method: 'POST',
    headers: { 'X-CSRF-Token': csrfToken },
  })
  if (!response.ok) throw new Error(response.status === 401 ? 'session_expired' : 'chat_unavailable')
  const data = await response.json()
  if (!data?.ticket) throw new Error('chat_unavailable')
  return String(data.ticket)
}
