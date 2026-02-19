import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { getCsrfToken, humanAuthError, login, signup } from '../lib/auth'
import { usePageStylesheet } from '../lib/usePageStylesheet'

function qsNext(location) {
  try {
    return new URLSearchParams(location.search).get('next')
  } catch {
    return null
  }
}

export function Registration() {
  usePageStylesheet('/registration/auth.css')

  const location = useLocation()
  const navigate = useNavigate()
  const next = useMemo(() => qsNext(location), [location])

  const [tab, setTab] = useState('login')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [signupName, setSignupName] = useState('')
  const [signupEmail, setSignupEmail] = useState('')
  const [signupPassword, setSignupPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showLoginPassword, setShowLoginPassword] = useState(false)
  const [showSignupPassword, setShowSignupPassword] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [signupError, setSignupError] = useState('')
  const [socialError, setSocialError] = useState('')

  useEffect(() => {
    document.title = 'Cyferion - Sign In'
  }, [])

  function onSocial() {
    setSocialError('Social sign-in is not available yet. Please use email and password.')
  }

  async function onLoginSubmit(e) {
    e.preventDefault()
    setLoginError('')
    try {
      const csrfToken = await getCsrfToken()
      await login({ email: loginEmail, password: loginPassword, csrfToken })
      navigate(next ? decodeURIComponent(next) : '/dashboards.html')
    } catch (err) {
      setLoginError(humanAuthError(err.message))
    }
  }

  async function onSignupSubmit(e) {
    e.preventDefault()
    setSignupError('')
    if (signupPassword !== confirmPassword) {
      setSignupError('Passwords do not match.')
      return
    }
    try {
      const csrfToken = await getCsrfToken()
      await signup({ name: signupName, email: signupEmail, password: signupPassword, csrfToken })
      navigate(next ? decodeURIComponent(next) : '/dashboards.html')
    } catch (err) {
      setSignupError(humanAuthError(err.message))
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
          <button className={`tab-btn ${tab === 'login' ? 'active' : ''}`} type="button" onClick={() => setTab('login')}>Sign In</button>
          <button className={`tab-btn ${tab === 'signup' ? 'active' : ''}`} type="button" onClick={() => setTab('signup')}>Sign Up</button>
        </div>

        <div className="social-login">
          {socialError && <p className="field-error" role="alert">{socialError}</p>}
          <button className="social-btn google-btn" type="button" onClick={onSocial}>
            <i className="fab fa-google"></i>
            <span>Continue with Google</span>
          </button>
          <button className="social-btn discord-btn" type="button" onClick={onSocial}>
            <i className="fab fa-discord"></i>
            <span>Continue with Discord</span>
          </button>
          <button className="social-btn microsoft-btn" type="button" onClick={onSocial}>
            <i className="fab fa-microsoft"></i>
            <span>Continue with Microsoft</span>
          </button>
        </div>

        <div className="divider"><span>or</span></div>

        {tab === 'login' ? (
          <form className="auth-form" id="loginForm" onSubmit={onLoginSubmit}>
            {loginError && <p className="field-error" role="alert">{loginError}</p>}
            <div className="input-group">
              <i className="fas fa-envelope"></i>
              <input type="email" id="loginEmail" placeholder="Email address" required value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} />
            </div>
            <div className="input-group">
              <i className="fas fa-lock"></i>
              <input
                type={showLoginPassword ? 'text' : 'password'}
                id="loginPassword"
                placeholder="Password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
              />
              <button type="button" className="password-toggle" onClick={() => setShowLoginPassword((v) => !v)}>
                <i className={`fas ${showLoginPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
              </button>
            </div>
            <div className="form-options">
              <label className="checkbox-container">
                <input type="checkbox" id="rememberMe" />
                <span className="checkmark"></span>
                Remember me
              </label>
              <Link to="/account/forgot-password" className="forgot-password">Forgot password?</Link>
            </div>
            <button type="submit" className="auth-submit-btn">Sign In</button>
          </form>
        ) : (
          <form className="auth-form" id="signupForm" onSubmit={onSignupSubmit}>
            {signupError && <p className="field-error" role="alert">{signupError}</p>}
            <div className="input-group">
              <i className="fas fa-user"></i>
              <input type="text" id="signupName" placeholder="Full name" required value={signupName} onChange={(e) => setSignupName(e.target.value)} />
            </div>
            <div className="input-group">
              <i className="fas fa-envelope"></i>
              <input type="email" id="signupEmail" placeholder="Email address" required value={signupEmail} onChange={(e) => setSignupEmail(e.target.value)} />
            </div>
            <div className="input-group">
              <i className="fas fa-lock"></i>
              <input
                type={showSignupPassword ? 'text' : 'password'}
                id="signupPassword"
                placeholder="Password"
                required
                value={signupPassword}
                onChange={(e) => setSignupPassword(e.target.value)}
              />
              <button type="button" className="password-toggle" onClick={() => setShowSignupPassword((v) => !v)}>
                <i className={`fas ${showSignupPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
              </button>
            </div>
            <div className="input-group">
              <i className="fas fa-lock"></i>
              <input type="password" id="confirmPassword" placeholder="Confirm password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            </div>
            <div className="form-options">
              <label className="checkbox-container">
                <input type="checkbox" id="agreeTerms" required />
                <span className="checkmark"></span>
                I agree to the <Link to="/information/termsOfservice.html">Terms of Service</Link> and <Link to="/information/PrivacyPolicy.html">Privacy Policy</Link>
              </label>
            </div>
            <button type="submit" className="auth-submit-btn">Create Account</button>
          </form>
        )}
      </div>
    </div>
  )
}
