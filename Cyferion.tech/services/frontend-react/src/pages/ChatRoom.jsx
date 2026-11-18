import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/AppShell'
import { getChatUrl, requestChatTicket } from '../lib/chat'
import { usePageStylesheet } from '../lib/usePageStylesheet'

export function ChatRoom() {
  usePageStylesheet('/FrontEnd/css/chat-room.css')
  const [status, setStatus] = useState('Connecting…')
  const [error, setError] = useState('')
  const [log, setLog] = useState([])
  const [text, setText] = useState('')
  const [attempt, setAttempt] = useState(0)
  const socketRef = useRef(null)
  const logRef = useRef(null)

  useEffect(() => { document.title = 'Chat Room • Cyferion' }, [])

  useEffect(() => {
    let cancelled = false
    let socket
    function append(line) {
      if (!cancelled) setLog((previous) => [...previous.slice(-199), String(line).slice(0, 2100)])
    }
    async function connect() {
      setStatus('Connecting…')
      setError('')
      try {
        const ticket = await requestChatTicket()
        if (cancelled) return
        socket = new WebSocket(getChatUrl(ticket))
        socketRef.current = socket
        socket.addEventListener('open', () => {
          if (cancelled) return
          setStatus('Connected')
          append('[system] connected')
        })
        socket.addEventListener('close', () => {
          if (cancelled) return
          setStatus('Disconnected')
          append('[system] disconnected')
        })
        socket.addEventListener('error', () => {
          if (cancelled) return
          setStatus('Disconnected')
          setError('Unable to connect to chat. Try connecting again.')
        })
        socket.addEventListener('message', (event) => {
          if (cancelled) return
          let data
          try { data = JSON.parse(event.data) } catch { return }
          if (!data || typeof data !== 'object' || Array.isArray(data)) return
          if (data.type === 'error') setError('Your message could not be accepted. Check its length and try again.')
          if (data.type === 'welcome') append('[system] joined the shared room')
          if (data.type === 'peer-join') append('[system] a participant joined')
          if (data.type === 'peer-leave') append('[system] a participant left')
          if (data.type === 'chat' && typeof data.text === 'string') {
            const from = String(data.from || 'participant').slice(0, 6)
            append('[' + from + '] ' + data.text)
          }
        })
      } catch (err) {
        if (cancelled) return
        setStatus('Disconnected')
        setError(err.message === 'session_expired'
          ? 'Your session has expired. Sign out and sign in again to join chat.'
          : 'Chat is unavailable. Check your connection and try again.')
      }
    }
    connect()
    return () => {
      cancelled = true
      socketRef.current = null
      socket?.close()
    }
  }, [attempt])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [log])

  function send(event) {
    event.preventDefault()
    const message = text.trim()
    if (!message || message.length > 2000) return
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setError('Connect to chat before sending a message.')
      return
    }
    socket.send(JSON.stringify({ type: 'chat', text: message }))
    setText('')
  }

  return (
    <AppShell>
      <section className="hero" aria-label="Chat room">
        <div className="hero-inner">
          <div>
            <h1>Community text chat</h1>
            <p>Chat in one shared room with other signed-in members. There is no saved message history. Voice and video are not available.</p>
            <div className="cta"><Link className="button" to="/">Back to home</Link></div>
          </div>
          <aside className="hero-panel" aria-label="Connection status">
            <p role="status">{status}</p>
            <p>Shared member room</p>
            {status === 'Disconnected' && <button type="button" className="button" onClick={() => setAttempt((value) => value + 1)}>Connect again</button>}
          </aside>
        </div>
      </section>
      <section className="section" aria-label="Chat messages">
        <div className="chat-panel">
          {error && <p role="alert">{error}</p>}
          <label htmlFor="chatLog">Recent messages</label>
          <textarea ref={logRef} id="chatLog" readOnly value={log.join('\n')} rows={12} />
          <form className="chat-row" onSubmit={send}>
            <label htmlFor="chatInput">Message</label>
            <input type="text" id="chatInput" maxLength={2000} placeholder="Type a message…" value={text} onChange={(event) => setText(event.target.value)} />
            <button className="button" type="submit" disabled={status !== 'Connected'}>Send</button>
          </form>
        </div>
      </section>
    </AppShell>
  )
}
