import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthShell from '../components/AuthShell'
import { ErrorNote } from '../components/Feedback'
import { useAuth } from '../context/AuthContext'
import { ApiError, api, apiTarget } from '../lib/api'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/feed'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [apiState, setApiState] = useState<'checking' | 'ok' | 'unreachable' | 'unhealthy'>(
    'checking',
  )

  // Say what is wrong before the visitor types a password into a dead page.
  useEffect(() => {
    let alive = true
    api<{ ok: boolean }>('/health')
      .then(() => alive && setApiState('ok'))
      .catch((err) => {
        if (!alive) return
        setApiState(err instanceof ApiError && err.status === 0 ? 'unreachable' : 'unhealthy')
      })
    return () => {
      alive = false
    }
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      await login(email.trim(), password)
      navigate(from, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in.')
    } finally {
      setLoading(false)
    }
  }

  const useDemo = async () => {
    setEmail('meera@pocket.dev')
    setPassword('demo1234')
    setError('')
    setLoading(true)
    try {
      await login('meera@pocket.dev', 'demo1234')
      navigate('/feed', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to your pocket of mentors."
      footer={
        <>
          New here?{' '}
          <Link to="/signup" className="link font-medium">
            Create an account
          </Link>
        </>
      }
    >
      {apiState === 'unreachable' ? (
        <div className="mb-4 rounded-[3px] border border-pen/30 bg-pen/5 px-3 py-2.5 text-[12.5px] leading-relaxed">
          <p className="font-semibold text-pen">No API at this address</p>
          <p className="mt-1 text-ink/80">
            The page loaded, but {apiTarget()} did not answer. Nothing on this screen will work
            until it does.
          </p>
        </div>
      ) : null}

      {apiState === 'unhealthy' ? (
        <div className="mb-4 rounded-[3px] border border-pen/30 bg-pen/5 px-3 py-2.5 text-[12.5px] leading-relaxed">
          <p className="font-semibold text-pen">The API is up but its database is not ready</p>
          <p className="mt-1 text-ink/80">
            {apiTarget()}/health is returning an error. Check the server log for the reason.
          </p>
        </div>
      ) : null}

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="input"
            placeholder="you@college.edu"
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="input"
            placeholder="••••••••"
            required
          />
        </div>

        <ErrorNote message={error} />

        <button type="submit" disabled={loading} className="btn-primary w-full">
          {loading ? 'Signing in…' : 'Sign in'}
        </button>

        <button type="button" onClick={useDemo} disabled={loading} className="btn-ghost w-full">
          Sign in as the demo mentor
        </button>
      </form>

      <div className="mt-6 border-t border-ink/15 pt-3 text-[11.5px] leading-relaxed text-inksoft">
        <p className="text-ink">Demo accounts, all with the password demo1234</p>
        <p className="mt-1">meera@pocket.dev, a mentor in tech</p>
        <p>arjun@pocket.dev, a mentor in finance</p>
        <p>kabir@pocket.dev, a junior in tech</p>
      </div>
    </AuthShell>
  )
}
