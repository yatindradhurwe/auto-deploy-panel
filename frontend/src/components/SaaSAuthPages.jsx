import React, { useState } from 'react'
import { useAuth } from '../store/AuthContext'
import {
  Rocket,
  Shield,
  Zap,
  Server,
  Terminal,
  Check,
  Copy,
  ArrowRight,
  User,
  Mail,
  Lock,
  Building,
  CheckCircle,
  Sparkles,
  CreditCard,
  Cpu
} from 'lucide-react'
import ThemeToggle from './ThemeToggle'
import Brand from './shell/Brand'

/**
 * Organization (admin) sign in and signup at /login and /signup. Super admins use /admin/login.
 */
export default function SaaSAuthPages({ apiBaseUrl = '', initialView = 'login' }) {
  const { login, startSession, platformStatus, notice: sessionNotice, clearNotice } = useAuth()
  const signupsOpen = !platformStatus || platformStatus.allowSignups !== false
  const [view, setViewState] = useState(initialView) // 'login' | 'signup' | 'onboarding'
  const [errorCode, setErrorCode] = useState('')
  const setView = (next) => {
    setViewState(next)
    setError('')
    if (next === 'login' || next === 'signup') window.history.replaceState(null, '', `/${next}`)
  }
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    orgName: '',
    planId: 'STARTER'
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  
  // Onboarding step state
  const [onboardingStep, setOnboardingStep] = useState(1)
  const [installCommand, setInstallCommand] = useState('')
  const [authToken, setAuthToken] = useState('')
  const [userObj, setUserObj] = useState(null)

  const handleLogin = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    setErrorCode('')
    clearNotice()

    try {
      await login('panel', formData.email, formData.password)
    } catch (err) {
      setError(err.message)
      setErrorCode(err.code || '')
    } finally {
      setLoading(false)
    }
  }

  const handleSignup = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const res = await fetch(`${apiBaseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: formData.fullName,
          email: formData.email,
          password: formData.password,
          orgName: formData.orgName
        })
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Signup failed')

      // The session is only stored once onboarding finishes (startSession below)
      setAuthToken(data.token)
      setUserObj(data.user)

      // Transition to Onboarding Wizard
      setView('onboarding')
      setOnboardingStep(1)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const handleCompleteOnboarding = async () => {
    setLoading(true)
    setError('')

    try {
      const token = authToken
      const res = await fetch(`${apiBaseUrl}/api/auth/onboarding`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          orgName: formData.orgName,
          planId: formData.planId
        })
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Onboarding failed')

      setInstallCommand(data.installCommand || '')
      setOnboardingStep(3)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="min-h-screen bg-slate-950 app-canvas text-slate-100 flex flex-col font-sans selection:bg-cyan-500 selection:text-white">
      <header className="h-16 shrink-0 px-4 sm:px-6 flex items-center justify-between gap-3">
        <Brand />
        <div className="flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle compact />
          {view !== 'onboarding' && (view === 'login'
            ? signupsOpen && <button type="button" onClick={() => setView('signup')} className="btn btn-secondary !h-9">Create account</button>
            : <button type="button" onClick={() => setView('login')} className="btn btn-secondary !h-9">Sign in</button>)}
        </div>
      </header>

      {platformStatus?.maintenanceMode && (
        <div className="bg-amber-500/10 border-b border-amber-500/30 text-amber-100 px-6 py-2.5 text-xs text-center">
          <strong className="text-amber-300">Maintenance:</strong> {platformStatus.maintenanceMessage}
        </div>
      )}
      {platformStatus?.announcement && (
        <div className="bg-cyan-500/10 border-b border-cyan-500/30 text-cyan-100 px-6 py-2.5 text-xs text-center">
          {platformStatus.announcement}
        </div>
      )}

      {/* Main Form Container */}
      <div className="flex-1 flex items-center justify-center p-6 relative overflow-hidden">

        {view === 'login' && (
          <div className="w-full max-w-md bg-slate-900/80 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl relative z-10">
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-white mb-2">Sign in</h2>
              <p className="text-sm text-slate-400">Use your organization account to open your servers</p>
            </div>

            {sessionNotice && !error && (
              <div className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm">
                {sessionNotice}
              </div>
            )}

            {error && (
              <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm">
                {error}
                {errorCode === 'USE_CONSOLE_LOGIN' && (
                  <a href="/admin/login" className="block mt-2 font-bold text-purple-300 hover:text-purple-200">Go to super admin login →</a>
                )}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Email Address</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-500" />
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="name@company.com"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Password</label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-500" />
                  <input
                    type="password"
                    required
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    placeholder="••••••••••••"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 bg-accent hover:bg-accent-hover text-onaccent font-bold rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2"
              >
                {loading ? <Zap className="w-5 h-5 animate-spin" /> : <><span>Sign in</span><ArrowRight className="w-4 h-4" /></>}
              </button>
            </form>

            <p className="text-xs text-slate-500 text-center mt-6">
              Platform staff? <a href="/admin/login" className="text-purple-300 hover:text-purple-200 font-semibold">Super admin login</a>
            </p>

          </div>
        )}

        {view === 'signup' && !signupsOpen && (
          <div className="w-full max-w-md bg-slate-900/80 border border-slate-800 rounded-2xl p-8 shadow-2xl text-center space-y-3 relative z-10">
            <h2 className="text-xl font-bold text-white">Registration is closed</h2>
            <p className="text-sm text-slate-400">New accounts are not being accepted right now. Contact the platform administrator for access.</p>
            <button onClick={() => setView('login')} className="text-sm text-cyan-400 hover:text-cyan-300 cursor-pointer">Back to sign in</button>
          </div>
        )}

        {view === 'signup' && signupsOpen && (
          <div className="w-full max-w-md bg-slate-900/80 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl relative z-10">
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-white mb-2">Create your workspace</h2>
              <p className="text-sm text-slate-400">Deploy applications on your own servers in minutes</p>
            </div>

            {error && (
              <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm">
                {error}
              </div>
            )}

            <form onSubmit={handleSignup} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Full Name</label>
                <div className="relative">
                  <User className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    placeholder="Alex Morgan"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Workspace / Company Name</label>
                <div className="relative">
                  <Building className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    value={formData.orgName}
                    onChange={(e) => setFormData({ ...formData, orgName: e.target.value })}
                    placeholder="Acme Cloud Technologies"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Email Address</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-500" />
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="alex@acme.com"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Password</label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-3.5 w-4 h-4 text-slate-500" />
                  <input
                    type="password"
                    required
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    placeholder="••••••••••••"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500 transition"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 bg-accent hover:bg-accent-hover text-onaccent font-bold rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2"
              >
                {loading ? <Zap className="w-5 h-5 animate-spin" /> : <><span>Create workspace</span><ArrowRight className="w-4 h-4" /></>}
              </button>
            </form>
          </div>
        )}

        {/* Onboarding Wizard */}
        {view === 'onboarding' && (
          <div className="w-full max-w-3xl bg-slate-900/90 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl relative z-10">
            {/* Step Indicators */}
            <div className="flex items-center justify-between mb-8 pb-6 border-b border-slate-800">
              <div className={`flex items-center space-x-3 ${onboardingStep >= 1 ? 'text-cyan-400' : 'text-slate-600'}`}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm ${onboardingStep >= 1 ? 'bg-cyan-500/20 border border-cyan-500 text-cyan-400' : 'bg-slate-800 text-slate-500'}`}>1</div>
                <span className="font-semibold text-sm">Select Plan</span>
              </div>
              <div className="w-12 h-0.5 bg-slate-800" />
              <div className={`flex items-center space-x-3 ${onboardingStep >= 2 ? 'text-cyan-400' : 'text-slate-600'}`}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm ${onboardingStep >= 2 ? 'bg-cyan-500/20 border border-cyan-500 text-cyan-400' : 'bg-slate-800 text-slate-500'}`}>2</div>
                <span className="font-semibold text-sm">Connect VPS Server</span>
              </div>
              <div className="w-12 h-0.5 bg-slate-800" />
              <div className={`flex items-center space-x-3 ${onboardingStep >= 3 ? 'text-cyan-400' : 'text-slate-600'}`}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-sm ${onboardingStep >= 3 ? 'bg-cyan-500/20 border border-cyan-500 text-cyan-400' : 'bg-slate-800 text-slate-500'}`}>3</div>
                <span className="font-semibold text-sm">Ready to Deploy</span>
              </div>
            </div>

            {onboardingStep === 1 && (
              <div>
                <h3 className="text-xl font-bold text-white mb-2">Choose Subscription Tier</h3>
                <p className="text-sm text-slate-400 mb-6">Select a plan for your organization's deployment needs</p>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
                  {[
                    { id: 'FREE', name: 'Free Starter', price: '$0', servers: '1 VPS', projects: '2 Apps' },
                    { id: 'STARTER', name: 'Developer Starter', price: '$19/mo', servers: '3 VPS', projects: '10 Apps', recommended: true },
                    { id: 'PROFESSIONAL', name: 'Pro DevOps', price: '$49/mo', servers: '10 VPS', projects: '35 Apps' }
                  ].map((p) => (
                    <div
                      key={p.id}
                      onClick={() => setFormData({ ...formData, planId: p.id })}
                      className={`cursor-pointer border rounded-2xl p-5 relative transition-all ${
                        formData.planId === p.id
                          ? 'bg-cyan-500/10 border-cyan-500 shadow-lg'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {p.recommended && (
                        <span className="absolute -top-3 right-4 px-3 py-0.5 bg-accent text-onaccent font-bold text-[11px] rounded-full uppercase">
                          Recommended
                        </span>
                      )}
                      <div className="font-bold text-white text-lg">{p.name}</div>
                      <div className="text-2xl font-bold text-cyan-400 my-2">{p.price}</div>
                      <ul className="text-xs text-slate-400 space-y-1.5 font-medium">
                        <li className="flex items-center space-x-2"><Check className="w-3.5 h-3.5 text-cyan-400" /><span>{p.servers}</span></li>
                        <li className="flex items-center space-x-2"><Check className="w-3.5 h-3.5 text-cyan-400" /><span>{p.projects}</span></li>
                        <li className="flex items-center space-x-2"><Check className="w-3.5 h-3.5 text-cyan-400" /><span>SSL & Webmail</span></li>
                      </ul>
                    </div>
                  ))}
                </div>

                <button
                  onClick={handleCompleteOnboarding}
                  disabled={loading}
                  className="w-full py-3.5 bg-accent text-onaccent font-bold rounded-xl shadow-lg flex items-center justify-center space-x-2"
                >
                  {loading ? <Zap className="w-5 h-5 animate-spin" /> : <><span>Continue to Server Agent Setup</span><ArrowRight className="w-4 h-4" /></>}
                </button>
              </div>
            )}

            {onboardingStep === 3 && (
              <div>
                <h3 className="text-xl font-bold text-white mb-2">Install AutoDeploy Agent Node</h3>
                <p className="text-sm text-slate-400 mb-6">Run this command on your Ubuntu/Debian server terminal to register it automatically:</p>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-cyan-300 relative mb-6">
                  <button
                    onClick={() => copyToClipboard(installCommand)}
                    className="absolute right-3 top-3 p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <div className="pr-12 break-all">{installCommand || 'curl -fsSL https://automate-deployment.yjtechnosoft.com/install.sh | sudo bash'}</div>
                </div>

                <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 text-xs mb-8 flex items-start space-x-3">
                  <Sparkles className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold mb-0.5">Pre-connected Production Server Available</div>
                    You can also use your pre-configured server <strong>187.127.165.128</strong> in your organization dashboard immediately.
                  </div>
                </div>

                <button
                  onClick={() => {
                    if (authToken && userObj) startSession(authToken, userObj, 'panel')
                  }}
                  className="w-full py-3.5 bg-emerald-700 text-onaccent font-bold rounded-xl shadow-lg flex items-center justify-center space-x-2"
                >
                  <CheckCircle className="w-5 h-5" />
                  <span>Enter Organization Console</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
