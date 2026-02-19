import { useEffect } from 'react'

export function usePageStylesheet(href) {
  useEffect(() => {
    if (!href) return undefined

    const id = `page-css:${href}`
    const existing = document.getElementById(id)
    if (existing) return undefined

    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.href = href
    document.head.appendChild(link)

    return () => {
      try {
        link.remove()
      } catch {
        // ignore
      }
    }
  }, [href])
}
