import { useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { usePageStylesheet } from '../lib/usePageStylesheet'

function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

export function InfoPage({ title, effectiveDate, children }) {
  usePageStylesheet('/information/info.css')

  const tocRef = useRef(null)
  const contentRef = useRef(null)
  const pageTitle = useMemo(() => title, [title])

  useEffect(() => {
    document.title = title
  }, [title])

  useEffect(() => {
    const toc = tocRef.current
    const content = contentRef.current
    if (!toc || !content) return

    const headings = content.querySelectorAll('h2, h3')
    if (!headings.length) return

    toc.innerHTML = ''
    const nav = document.createElement('nav')
    const used = new Set()

    headings.forEach((heading) => {
      const level = String(heading.tagName || '').toLowerCase()
      const base = heading.id || slugify(heading.textContent || 'section')
      let id = base
      let i = 2
      while (used.has(id) || document.getElementById(id)) {
        id = `${base}-${i}`
        i += 1
      }
      used.add(id)
      heading.id = id

      const link = document.createElement('a')
      link.href = `#${id}`
      link.textContent = heading.textContent || id
      link.setAttribute('data-depth', level === 'h3' ? '3' : '2')
      nav.appendChild(link)
    })

    toc.appendChild(nav)

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const id = entry.target.id
          const link = nav.querySelector(`a[href="#${id}"]`)
          if (!link) return
          if (entry.isIntersecting) {
            nav.querySelectorAll('a.active').forEach((el) => el.classList.remove('active'))
            link.classList.add('active')
          }
        })
      },
      { rootMargin: '-35% 0px -55% 0px', threshold: 0.01 },
    )

    headings.forEach((heading) => observer.observe(heading))

    return () => observer.disconnect()
  }, [pageTitle])

  return (
    <div className="info-page">
      <div className="info-shell">
        <div>
          <header className="info-header">
            <h1>{title}</h1>
            <p>Effective date: {effectiveDate}</p>
            <p><Link to="/">Back to home</Link></p>
          </header>

          <section className="info-content" ref={contentRef}>
            {children}
          </section>
        </div>

        <aside className="info-toc" aria-label="Table of contents">
          <h2>On this page</h2>
          <div ref={tocRef} data-toc></div>
        </aside>
      </div>
    </div>
  )
}
