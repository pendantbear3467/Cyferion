import { SiteHeader } from './SiteHeader'
import { SiteFooter } from './SiteFooter'

export function AppShell({ children, footerVariant = 'full' }) {
  return (
    <>
      <canvas id="space-canvas" aria-hidden="true"></canvas>
      <div className="container">
        <SiteHeader />
        <main>{children}</main>
        <SiteFooter variant={footerVariant} />
      </div>
    </>
  )
}
