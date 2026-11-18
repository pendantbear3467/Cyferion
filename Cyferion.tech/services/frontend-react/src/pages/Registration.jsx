import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../components/authContext'
import { getCsrfToken, humanAuthError, login, safeNextPath, signup } from '../lib/auth'
import { usePageStylesheet } from '../lib/usePageStylesheet'

export function Registration() {
  usePageStylesheet('/registration/auth.css')
  const location = useLocation()
  const navigate = useNavigate()
  const { setUser } = useAuth()
  const next = useMemo(() => safeNextPath(location.search), [location.search])
  const [tab, setTab] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => { document.title = 'Cyferion - Sign In' }, [])

  function changeTab(value) {
    setTab(value)
    setError('')
    setPassword('')
    setConfirmPassword('')
  }

  async function onSubmit(event) {
    event.preventDefault()
    if (submitting) return
    setError('')
    if (tab === 'signup' && password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setSubmitting(true)
    try {
      const csrfToken = await getCsrfToken()
      const result = tab === 'login'
        ? await login({ email, password, csrfToken })
        : await signup({ name, email, password, csrfToken })
      if (!result?.user) throw new Error('invalid_response')
      setUser(result.user)
      navigate(next, { replace: true })
    } catch (err) {
      setError(humanAuthError(err.message))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-header">
          <h1>Welcome to Cyferion</h1>
          <p className="auth-subtitle">Access your account</p>
          <p className="auth-subtitle"><Link to="/">Back to home</Link></p>
        </div>
        <div className="auth-tabs">
          <button className={'tab-btn ' + (tab === 'login' ? 'active' : '')} type="button" onClick={() => changeTab('login')} disabled={submitting}>Sign In</button>
          <button className={'tab-btn ' + (tab === 'signup' ? 'active' : '')} type="button" onClick={() => changeTab('signup')} disabled={submitting}>Sign Up</button>
        </div>
        <p>Use your email and password. Social sign-in and password recovery are not available yet.</p>
        {new URLSearchParams(location.search).get('passwordChanged') === '1' && (
          <p role="status">Password changed. Sign in again with your new password.</p>
        )}
        <form className="auth-form" onSubmit={onSubmit}>
          {error && <p className="field-error" role="alert">{error}</p>}
          {tab === 'signup' && (
            <div className="input-group">
              <label htmlFor="authName">Display name</label>
              <input type="text" id="authName" autoComplete="name" maxLength={120} required value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          )}
          <div className="input-group">
            <label htmlFor="authEmail">Email address</label>
            <input type="email" id="authEmail" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="input-group">
            <label htmlFor="authPassword">Password</label>
            <input type={showPassword ? 'text' : 'password'} id="authPassword" autoComplete={tab === 'signup' ? 'new-password' : 'current-password'} minLength={tab === 'signup' ? 12 : undefined} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((value) => !value)}>
              <span aria-hidden="true">{showPassword ? 'Hide' : 'Show'}</span>
            </button>
          </div>
          {tab === 'signup' ? (
            <>
              <p>Use a unique password of at least 12 characters.</p>
              <div className="input-group">
                <label htmlFor="confirmPassword">Confirm password</label>
                <input type="password" id="confirmPassword" autoComplete="new-password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
              </div>
              <div className="form-options">
                <label className="checkbox-container">
                  <input type="checkbox" required />
                  <span className="checkmark"></span>
                  I agree to the <Link to="/information/termsOfservice.html">Terms of Service</Link> and <Link to="/information/PrivacyPolicy.html">Privacy Policy</Link>
                </label>
              </div>
            </>
          ) : <p>Sessions expire after seven days. Sign out on shared devices.</p>}
          <button type="submit" className="auth-submit-btn" disabled={submitting}>
            {submitting ? 'Please wait…' : tab === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>
      </div>
    </div>
  )
}
