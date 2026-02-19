import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '../components/AppShell'
import { useAuth } from '../components/authContext'
import {
  cancelSubscription,
  changePassword,
  fetchSettings,
  fetchSubscription,
  humanAccountError,
  updateProfile,
  updateSettings,
} from '../lib/account'

const SECTIONS = ['profile', 'privacy', 'security', 'advanced', 'subscription']

function SectionTitle({ children }) {
  return <h2 className="as-section-title">{children}</h2>
}

function Field({ label, hint, children }) {
  return (
    <div className="as-field">
      <div className="as-field-label">
        <span>{label}</span>
        {hint && <span className="as-field-hint">{hint}</span>}
      </div>
      <div className="as-field-control">{children}</div>
    </div>
  )
}

function Toggle({ checked, onChange, label, id }) {
  return (
    <label className="as-toggle" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        className="as-toggle-input"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="as-toggle-track" aria-hidden="true"></span>
      <span className="as-toggle-label">{label}</span>
    </label>
  )
}

function Notice({ type, children }) {
  return <p className={`as-notice as-notice-${type}`} role={type === 'error' ? 'alert' : 'status'}>{children}</p>
}

// ─── Sections ─────────────────────────────────────────────────────────────────

function ProfileSection({ user }) {
  const { setUser } = useAuth()
  const [name, setName] = useState(user?.name || '')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)

  async function onSave(e) {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    setMsg(null)
    try {
      const res = await updateProfile({ name: name.trim() })
      setUser((prev) => ({ ...prev, name: res.profile.name }))
      setMsg({ type: 'ok', text: 'Profile updated.' })
    } catch (err) {
      setMsg({ type: 'error', text: humanAccountError(err.message) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="as-section">
      <SectionTitle>Profile</SectionTitle>
      <p className="as-desc">Update your display name. Your email cannot be changed after registration.</p>
      {msg && <Notice type={msg.type === 'ok' ? 'success' : 'error'}>{msg.text}</Notice>}
      <form onSubmit={onSave}>
        <Field label="Display name">
          <input
            className="as-input"
            type="text"
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </Field>
        <Field label="Email" hint="Read-only">
          <input className="as-input" type="email" value={user?.email || ''} readOnly disabled />
        </Field>
        <Field label="Member since" hint="Read-only">
          <input
            className="as-input"
            type="text"
            value={user?.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}
            readOnly
            disabled
          />
        </Field>
        <div className="as-actions">
          <button className="as-btn as-btn-primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  )
}

function PrivacySection() {
  const [settings, setSettings] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(null)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    fetchSettings().then((s) => {
      setSettings(s || {
        analytics_enabled: true,
        cookies_accepted: true,
        cache_enabled: true,
        developer_mode: false,
        experimental_features: false,
      })
      setLoading(false)
    })
  }, [])

  async function toggle(key, value) {
    setSaving(key)
    setMsg(null)
    try {
      const res = await updateSettings({ [key]: value })
      setSettings(res.settings)
      setMsg({ type: 'ok', text: 'Privacy preferences saved.' })
    } catch (err) {
      setMsg({ type: 'error', text: humanAccountError(err.message) })
    } finally {
      setSaving(null)
    }
  }

  if (loading) return <div className="as-section"><p className="as-loading">Loading…</p></div>

  return (
    <div className="as-section">
      <SectionTitle>Privacy &amp; Data</SectionTitle>
      <p className="as-desc">
        Control how Cyferion uses your data. Changes apply immediately and are stored server-side
        so they follow you across devices.
      </p>
      {msg && <Notice type={msg.type === 'ok' ? 'success' : 'error'}>{msg.text}</Notice>}

      <div className="as-toggle-list">
        <div className="as-toggle-row">
          <div>
            <strong>Accept cookies</strong>
            <p>Allow Cyferion to store essential session cookies. Disabling this will sign you out.</p>
          </div>
          <Toggle
            id="cookies"
            checked={!!settings?.cookies_accepted}
            onChange={(v) => toggle('cookies_accepted', v)}
            label={saving === 'cookies_accepted' ? 'Saving…' : (settings?.cookies_accepted ? 'Enabled' : 'Disabled')}
          />
        </div>

        <div className="as-toggle-row">
          <div>
            <strong>Browser cache</strong>
            <p>Allow your browser to cache Cyferion pages for faster load times. Disable for a fresh page on every visit.</p>
          </div>
          <Toggle
            id="cache"
            checked={!!settings?.cache_enabled}
            onChange={(v) => toggle('cache_enabled', v)}
            label={saving === 'cache_enabled' ? 'Saving…' : (settings?.cache_enabled ? 'Enabled' : 'Disabled')}
          />
        </div>

        <div className="as-toggle-row">
          <div>
            <strong>Usage analytics</strong>
            <p>Allow Cyferion to collect anonymised usage data to improve the platform. No personal data is shared with third parties.</p>
          </div>
          <Toggle
            id="analytics"
            checked={!!settings?.analytics_enabled}
            onChange={(v) => toggle('analytics_enabled', v)}
            label={saving === 'analytics_enabled' ? 'Saving…' : (settings?.analytics_enabled ? 'Enabled' : 'Disabled')}
          />
        </div>
      </div>

      <div className="as-legal-note">
        <strong>Your rights:</strong> Under GDPR and similar regulations you have the right to access, correct,
        and delete your personal data. Contact us via the <a href="/contact.html">Contact</a> page to exercise these rights.
      </div>
    </div>
  )
}

function SecuritySection() {
  const [current, setCurrent] = useState('')
  const [newPass, setNewPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNew, setShowNew] = useState(false)

  async function onSubmit(e) {
    e.preventDefault()
    setMsg(null)
    if (newPass !== confirm) {
      setMsg({ type: 'error', text: 'New passwords do not match.' })
      return
    }
    setSaving(true)
    try {
      await changePassword({ currentPassword: current, newPassword: newPass })
      setMsg({ type: 'ok', text: 'Password changed successfully.' })
      setCurrent('')
      setNewPass('')
      setConfirm('')
    } catch (err) {
      setMsg({ type: 'error', text: humanAccountError(err.message) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="as-section">
      <SectionTitle>Security</SectionTitle>
      <p className="as-desc">
        Change your password. Use a strong, unique password of at least 12 characters.
        Your account is automatically locked after 6 consecutive failed sign-in attempts.
      </p>

      <div className="as-security-badges">
        <span className="as-badge as-badge-green">bcrypt-hashed passwords</span>
        <span className="as-badge as-badge-green">CSRF protection</span>
        <span className="as-badge as-badge-green">Rate limiting</span>
        <span className="as-badge as-badge-green">Brute-force lockout</span>
        <span className="as-badge as-badge-green">Secure session cookies</span>
      </div>

      {msg && <Notice type={msg.type === 'ok' ? 'success' : 'error'}>{msg.text}</Notice>}
      <form onSubmit={onSubmit}>
        <Field label="Current password">
          <div className="as-password-wrap">
            <input
              className="as-input"
              type={showCurrent ? 'text' : 'password'}
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
              autoComplete="current-password"
            />
            <button type="button" className="as-eye" onClick={() => setShowCurrent((v) => !v)} aria-label="Toggle visibility">
              <i className={`fas ${showCurrent ? 'fa-eye-slash' : 'fa-eye'}`}></i>
            </button>
          </div>
        </Field>
        <Field label="New password" hint="Minimum 12 characters">
          <div className="as-password-wrap">
            <input
              className="as-input"
              type={showNew ? 'text' : 'password'}
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              required
              minLength={12}
              autoComplete="new-password"
            />
            <button type="button" className="as-eye" onClick={() => setShowNew((v) => !v)} aria-label="Toggle visibility">
              <i className={`fas ${showNew ? 'fa-eye-slash' : 'fa-eye'}`}></i>
            </button>
          </div>
        </Field>
        <Field label="Confirm new password">
          <input
            className="as-input"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            autoComplete="new-password"
          />
        </Field>
        <div className="as-actions">
          <button className="as-btn as-btn-primary" type="submit" disabled={saving}>
            {saving ? 'Updating…' : 'Change password'}
          </button>
        </div>
      </form>
    </div>
  )
}

function AdvancedSection() {
  const [settings, setSettings] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(null)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    fetchSettings().then((s) => {
      setSettings(s || { developer_mode: false, experimental_features: false })
      setLoading(false)
    })
  }, [])

  async function toggle(key, value) {
    setSaving(key)
    setMsg(null)
    try {
      const res = await updateSettings({ [key]: value })
      setSettings(res.settings)
      setMsg({ type: 'ok', text: 'Advanced settings saved.' })
    } catch (err) {
      setMsg({ type: 'error', text: humanAccountError(err.message) })
    } finally {
      setSaving(null)
    }
  }

  if (loading) return <div className="as-section"><p className="as-loading">Loading…</p></div>

  return (
    <div className="as-section">
      <SectionTitle>Advanced</SectionTitle>
      <p className="as-desc">
        Developer and experimental options. These settings are intended for software engineers and
        technical users. Experimental features may change or be removed without notice.
      </p>
      <div className="as-badge-row">
        <span className="as-badge as-badge-purple">Developer</span>
        <span className="as-badge as-badge-yellow">Experimental</span>
      </div>

      {msg && <Notice type={msg.type === 'ok' ? 'success' : 'error'}>{msg.text}</Notice>}

      <div className="as-toggle-list">
        <div className="as-toggle-row">
          <div>
            <strong>Developer mode</strong>
            <p>
              Enables API response details, verbose error messages, and marks you as a developer
              for beta feature invitations.
            </p>
            <span className="as-badge as-badge-purple">Developer</span>
          </div>
          <Toggle
            id="developer_mode"
            checked={!!settings?.developer_mode}
            onChange={(v) => toggle('developer_mode', v)}
            label={saving === 'developer_mode' ? 'Saving…' : (settings?.developer_mode ? 'On' : 'Off')}
          />
        </div>

        {settings?.developer_mode && (
          <div className="as-toggle-row">
            <div>
              <strong>Experimental features</strong>
              <p>
                Opt into features that are still in active development. These may be unstable,
                subject to change, and are not covered by standard SLAs.
              </p>
              <span className="as-badge as-badge-yellow">Experimental</span>
            </div>
            <Toggle
              id="experimental"
              checked={!!settings?.experimental_features}
              onChange={(v) => toggle('experimental_features', v)}
              label={saving === 'experimental_features' ? 'Saving…' : (settings?.experimental_features ? 'Enabled' : 'Disabled')}
            />
          </div>
        )}
      </div>

      {!settings?.developer_mode && (
        <p className="as-subtle">Enable Developer mode to unlock Experimental features.</p>
      )}
    </div>
  )
}

const PLAN_LABELS = {
  starter: 'Starter',
  pro: 'Pro',
  business: 'Business',
  enterprise: 'Enterprise',
}

function SubscriptionSection() {
  const [sub, setSub] = useState(undefined)
  const [loading, setLoading] = useState(true)
  const [cancelling, setCancelling] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    fetchSubscription().then((s) => {
      setSub(s)
      setLoading(false)
    })
  }, [])

  async function onCancel() {
    setCancelling(true)
    setMsg(null)
    try {
      await cancelSubscription()
      setSub((prev) => ({ ...prev, status: 'cancelled', cancelled_at: new Date().toISOString() }))
      setMsg({ type: 'ok', text: 'Your subscription has been cancelled. Access continues until the end of the billing period.' })
      setConfirmCancel(false)
    } catch (err) {
      setMsg({ type: 'error', text: humanAccountError(err.message) })
    } finally {
      setCancelling(false)
    }
  }

  if (loading) return <div className="as-section"><p className="as-loading">Loading…</p></div>

  return (
    <div className="as-section">
      <SectionTitle>Subscription</SectionTitle>
      <p className="as-desc">View your active hosting plan and manage your subscription.</p>

      {msg && <Notice type={msg.type === 'ok' ? 'success' : 'error'}>{msg.text}</Notice>}

      {!sub ? (
        <div className="as-sub-empty">
          <p>You don't have an active subscription.</p>
          <a className="as-btn as-btn-primary" href="/server-hosting.html">View hosting plans</a>
        </div>
      ) : (
        <div className="as-sub-card">
          <div className="as-sub-row">
            <span className="as-sub-label">Plan</span>
            <span className="as-sub-value">{PLAN_LABELS[sub.plan] || sub.plan}</span>
          </div>
          <div className="as-sub-row">
            <span className="as-sub-label">Status</span>
            <span className={`as-sub-status as-sub-status-${sub.status}`}>{sub.status}</span>
          </div>
          <div className="as-sub-row">
            <span className="as-sub-label">Started</span>
            <span className="as-sub-value">{new Date(sub.created_at).toLocaleDateString()}</span>
          </div>
          {sub.cancelled_at && (
            <div className="as-sub-row">
              <span className="as-sub-label">Cancelled on</span>
              <span className="as-sub-value">{new Date(sub.cancelled_at).toLocaleDateString()}</span>
            </div>
          )}

          {sub.status === 'active' && (
            <div className="as-sub-cancel-zone">
              {!confirmCancel ? (
                <button className="as-btn as-btn-danger" type="button" onClick={() => setConfirmCancel(true)}>
                  Cancel subscription
                </button>
              ) : (
                <div className="as-confirm-box">
                  <p><strong>Are you sure?</strong> Your subscription will be cancelled at the end of the current billing period. This cannot be undone.</p>
                  <div className="as-actions">
                    <button className="as-btn as-btn-danger" type="button" onClick={onCancel} disabled={cancelling}>
                      {cancelling ? 'Cancelling…' : 'Yes, cancel my subscription'}
                    </button>
                    <button className="as-btn" type="button" onClick={() => setConfirmCancel(false)}>
                      Keep subscription
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export function AccountSettings() {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const [activeSection, setActiveSection] = useState('profile')

  useEffect(() => {
    document.title = 'Account Settings • Cyferion'
  }, [])

  useEffect(() => {
    if (!loading && !user) {
      navigate('/registration/registration.html?next=' + encodeURIComponent('/account/settings'))
    }
  }, [loading, user, navigate])

  if (loading || !user) {
    return (
      <AppShell>
        <div className="as-page"><p className="as-loading">Loading…</p></div>
      </AppShell>
    )
  }

  const NAV = [
    { id: 'profile', label: 'Profile', icon: 'fa-user' },
    { id: 'privacy', label: 'Privacy & Data', icon: 'fa-shield-halved' },
    { id: 'security', label: 'Security', icon: 'fa-lock' },
    { id: 'advanced', label: 'Advanced', icon: 'fa-flask' },
    { id: 'subscription', label: 'Subscription', icon: 'fa-credit-card' },
  ]

  return (
    <AppShell>
      <div className="as-page">
        <div className="as-header">
          <h1>Account Settings</h1>
          <p>Manage your profile, privacy, security, and billing preferences.</p>
        </div>

        <div className="as-layout">
          <nav className="as-nav" aria-label="Settings sections">
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`as-nav-item ${activeSection === item.id ? 'active' : ''}`}
                onClick={() => setActiveSection(item.id)}
                aria-current={activeSection === item.id ? 'page' : undefined}
              >
                <i className={`fas ${item.icon} as-nav-icon`}></i>
                {item.label}
              </button>
            ))}
          </nav>

          <div className="as-content">
            {activeSection === 'profile' && <ProfileSection user={user} />}
            {activeSection === 'privacy' && <PrivacySection />}
            {activeSection === 'security' && <SecuritySection />}
            {activeSection === 'advanced' && <AdvancedSection />}
            {activeSection === 'subscription' && <SubscriptionSection />}
          </div>
        </div>
      </div>
    </AppShell>
  )
}
