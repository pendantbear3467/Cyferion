import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/AppShell'
import { usePageStylesheet } from '../lib/usePageStylesheet'

function wsUrl() {
  const host = (location && location.hostname) ? String(location.hostname) : 'localhost'
  const proto = (location && location.protocol) === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${host}:6789`
}

export function ChatRoom() {
  usePageStylesheet('/FrontEnd/css/chat-room.css')

  const [status, setStatus] = useState('Connecting…')
  const [log, setLog] = useState('')
  const [text, setText] = useState('')
  const socketRef = useRef(null)
  const logRef = useRef(null)
  const url = useMemo(() => wsUrl(), [])

  useEffect(() => {
    document.title = 'Chat Room • Cyferion'
  }, [])

  useEffect(() => {
    let socket
    try {
      socket = new WebSocket(url)
    } catch {
      queueMicrotask(() => {
        setStatus('Error')
        setLog((v) => (v ? `${v}\n` : '') + '[system] connection error')
      })
      return undefined
    }

    socketRef.current = socket

    function append(textLine) {
      setLog((prev) => (prev ? `${prev}\n` : '') + String(textLine))
    }

    socket.addEventListener('open', () => {
      setStatus('Connected')
      append('[system] connected')
    })
    socket.addEventListener('close', () => {
      setStatus('Disconnected')
      append('[system] disconnected')
    })
    socket.addEventListener('error', () => {
      setStatus('Error')
      append('[system] connection error')
    })
    socket.addEventListener('message', (ev) => {
      let data
      try {
        data = JSON.parse(ev.data)
      } catch {
        data = { type: 'chat', text: String(ev.data) }
      }

      if (data.type === 'welcome') {
        append(`[system] welcome: ${data.id}`)
        return
      }
      if (data.type === 'peer-join') {
        append(`[system] peer joined: ${data.id}`)
        return
      }
      if (data.type === 'peer-leave') {
        append(`[system] peer left: ${data.id}`)
        return
      }
      if (data.type === 'chat') {
        const from = data.from ? String(data.from).slice(0, 6) : 'anon'
        append(`[${from}] ${String(data.text || '')}`)
      }
    })

    return () => {
      try { socket.close() } catch { /* ignore */ }
    }
  }, [url])

  useEffect(() => {
    if (!logRef.current) return
    logRef.current.scrollTop = logRef.current.scrollHeight
  }, [log])

  function send() {
    const msg = String(text || '').trim()
    if (!msg) return
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setLog((v) => (v ? `${v}\n` : '') + '[system] not connected')
      return
    }
    socket.send(JSON.stringify({ type: 'chat', text: msg }))
    setText('')
  }

  return (
    <AppShell>
      <section className="hero" aria-label="Chat room">
        <div className="hero-inner">
          <div>
            <h1>Real-time Chat &amp; Video</h1>
            <p>
              Join a live room with voice, video, and chat. Allow camera + microphone when prompted to join the call.
            </p>
            <div className="cta">
              <Link className="button" to="/">Back to home</Link>
              <Link className="button" to="/dashboards.html">Dashboards</Link>
            </div>
          </div>

          <aside className="hero-panel" aria-label="Connection status">
            <div className="kv">
              <div className="kv-row">
                <strong>Status</strong>
                <span>{status}</span>
              </div>
              <div className="kv-row">
                <strong>Room</strong>
                <span>Public</span>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <section className="section" aria-label="Chat room panels">
        <div className="chat-grid">
          <section className="chat-panel chat-videos" aria-label="Video">
            <div>
              <strong>Your Camera</strong>
              <video id="localVideo" autoPlay playsInline muted></video>
            </div>
            <div>
              <strong>Participants</strong>
              <div id="remoteVideos" className="chat-video-grid"></div>
            </div>
          </section>

          <section className="chat-panel" aria-label="Chat">
            <strong>Chat</strong>
            <textarea ref={logRef} id="chatLog" readOnly value={log}></textarea>
            <div className="chat-row">
              <input
                type="text"
                id="chatInput"
                placeholder="Type message..."
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    send()
                  }
                }}
              />
              <button id="sendBtn" className="button" type="button" onClick={send}>Send</button>
            </div>
          </section>
        </div>
      </section>
    </AppShell>
  )
}
