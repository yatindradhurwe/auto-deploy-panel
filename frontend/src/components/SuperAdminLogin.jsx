import React, { useState } from 'react'
import { Crown, Mail, Lock, ShieldCheck, ArrowRight, Loader2 } from 'lucide-react'
import { useAuth } from '../store/AuthContext'
import ThemeToggle from './ThemeToggle'
import Brand from './shell/Brand'

/**
 * Sign-in for platform staff (super admins) at /admin/login. Organization admins use /login.
 * There is no signup here: super admin accounts are created from the console.
 */
export default function SuperAdminLogin() {
  const { login, notice, clearNotice, platformStatus } = useAuth()
  const [form, setForm] = useState({ email: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    clearNotice()
    try {
      await login('console', form.email, form.password)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const inputClass = 'w-full pl-10 pr-4 py-3 bg-slate-950 border border-purple-500/20 rounded-xl text-white placeholder-slate-600 focus:outline-none focus:border-purple-400 transition'

  return (
    <div className="min-h-screen bg-slate-950 app-canvas text-slate-100 flex flex-col font-sans selection:bg-purple-500/30">
      <header className="h-16 shrink-0 px-4 sm:px-6 flex items-center justify-between gap-3">
        <Brand admin tag="Admin" />
        <div className="flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle compact />
          <a href="/login" className="btn btn-secondary !h-9"><span className="hidden sm:inline">Organization sign in</span><span className="sm:hidden">Organization</span></a>
        </div>
      </header>

      {platformStatus?.maintenanceMode && (
        <div className="bg-amber-500/10 border-b border-amber-500/30 text-amber-100 px-6 py-2.5 text-xs text-center">
          <strong className="text-amber-300">Maintenance mode is on.</strong> Only super admins can sign in.
        </div>
      )}

      <main className="flex-1 flex items-center justify-center p-6 relative overflow-hidden">
        <div className="w-full max-w-md bg-slate-900/80 border border-purple-500/30 rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl relative z-10">
          <div className="text-center mb-8">
            <div className="w-12 h-12 rounded-2xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center mx-auto mb-4">
              <ShieldCheck className="w-6 h-6 text-purple-300" />
            </div>
            <h1 className="text-2xl font-bold text-white mb-2">Super admin sign in</h1>
            <p className="text-sm text-slate-400">Manage organizations, users, plans and platform settings</p>
          </div>

          {notice && !error && (
            <div className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm">{notice}</div>
          )}
          {error && (
            <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">{error}</div>
          )}

          <form onSubmit={submit} className="space-y-5">
            <label className="block">
              <span className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Email address</span>
              <span className="relative block">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input type="email" required autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} placeholder="you@company.com" />
              </span>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Password</span>
              <span className="relative block">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input type="password" required autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} placeholder="••••••••" />
              </span>
            </label>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 bg-purple-600 hover:bg-purple-500 text-onaccent font-bold rounded-xl shadow-lg flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowRight className="w-5 h-5" />}
              <span>{loading ? 'Signing in…' : 'Sign in to console'}</span>
            </button>
          </form>

          <p className="text-[11px] text-slate-500 text-center mt-6">
            Restricted to platform staff. Sign-ins are rate limited and recorded in the audit trail.
          </p>
        </div>
      </main>
    </div>
  )
}
