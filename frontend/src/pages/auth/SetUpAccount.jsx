import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AuthHeader from '../../components/AuthHeader'
import { completeAccountSetup, lookupAccountSetup } from '../../services/auth.service'
import '../../assets/styles/auth/LoginOTP.css'
import RequiredMark from '../../components/ui/RequiredMark.jsx'
import { LIMITS } from '../../utils/fieldLimits.js'

// Opened from the email sent when the President or VP adds a member who
// hasn't registered:
//   https://litltrece.me/set-up-account#token=…
// The token sits in the URL fragment, which browsers never send to the
// server; it is posted in the request body and removed from the address bar.
function readTokenFromHash() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return params.get('token') || ''
}

export default function SetUpAccount() {
  const navigate = useNavigate()
  const [token] = useState(readTokenFromHash)
  const [account, setAccount] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState({ password: '', confirmPassword: '' })
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    // Keep the one-time token out of browser history and screenshots.
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)

    let active = true
    lookupAccountSetup(token)
      .then((data) => { if (active) setAccount(data) })
      .catch((err) => {
        if (active) setLoadError(err.response?.data?.message || 'This setup link is invalid or has expired.')
      })
    return () => { active = false }
  }, [token])

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setIsSubmitting(true)
    try {
      const data = await completeAccountSetup({ token, ...form })
      navigate('/login', { replace: true, state: { message: data.message } })
    } catch (err) {
      setError(err.response?.data?.message || 'Something went wrong. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value })

  return (
    <main className="auth-page">
      <AuthHeader actionLabel="Sign in" actionTo="/login" />

      <section className="auth-page auth-content">
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title">Set up your account</h1>

          {!account && !loadError && <p className="form-message">Checking your link…</p>}
          {loadError && <p className="form-message form-message-error">{loadError}</p>}

          {account && (
            <form className="auth-form" onSubmit={handleSubmit}>
              <p className="form-message">
                An LITL officer added you as a member. Check your details, then choose a password.
                If something is wrong, contact an LITL officer.
              </p>

              <label className="field">
                <span>Name</span>
                <input type="text" value={account.name} readOnly />
              </label>
              <label className="field">
                <span>Student number</span>
                <input type="text" value={account.studentNumber ?? ''} readOnly />
              </label>
              <label className="field">
                <span>Email</span>
                <input type="email" value={account.email} readOnly autoComplete="username" />
              </label>
              <label className="field">
                <span>Password<RequiredMark /></span>
                <input type="password" value={form.password} onChange={update('password')} required maxLength={LIMITS.password} autoComplete="new-password" />
              </label>
              <label className="field">
                <span>Confirm password<RequiredMark /></span>
                <input type="password" value={form.confirmPassword} onChange={update('confirmPassword')} required maxLength={LIMITS.password} autoComplete="new-password" />
              </label>
              <p className="text-xs text-gray-500">
                At least 8 characters, with an uppercase letter, a lowercase letter, a number and a special character.
              </p>

              <button aria-busy={isSubmitting} type="submit" className="primary-button" disabled={isSubmitting}>
                {isSubmitting ? 'Setting up…' : 'Set up my account'}
              </button>
              {error && <p className="form-message form-message-error">{error}</p>}
            </form>
          )}
        </section>
      </section>
    </main>
  )
}
