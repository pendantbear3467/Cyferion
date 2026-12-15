import { apiFetch } from './api'
import { getCsrfToken } from './auth'

export async function createCheckoutSession({ planId, region }) {
  const csrfToken = await getCsrfToken()
  const res = await apiFetch('/billing/checkout-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ planId, region }),
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = data && data.error ? String(data.error) : `http_${res.status}`
    throw new Error(msg)
  }

  return data
}

export function humanBillingError(code) {
  switch (String(code || '')) {
    case 'missing_session': return 'Please sign in to continue.'
    case 'csrf_failed': return 'Security check failed. Refresh and try again.'
    case 'stripe_not_configured':
    case 'stripe_price_not_configured':
      return 'Billing is not configured yet.'
    case 'checkout_failed':
      return 'Checkout could not be started. Try again in a moment.'
    default:
      return 'Something went wrong starting checkout.'
  }
}
