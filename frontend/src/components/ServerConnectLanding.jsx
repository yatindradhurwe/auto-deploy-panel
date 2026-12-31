import React, { useEffect, useState } from 'react'
import TeamManager from './TeamManager'
import SupportDesk from './SupportDesk'
import ProfilePage from './ProfilePage'
import BillingManager from './BillingManager'
import {
  Server, Plus, ArrowRight, RefreshCw, CreditCard, Users, HelpCircle, MessageSquare, Mail, X, UserCircle, Crown
} from 'lucide-react'
import PanelShell, { PageHeader } from './shell/PanelShell'
import { useAuth } from '../store/AuthContext'
import { useServers } from '../store/ServersContext'
import CloudServerFields, { cloudServerPayload, emptyCloudLogin } from './CloudServerFields'

export default function ServerConnectLanding({ currentUser, apiBaseUrl = '', servers, loadingServers, onSelectServer, onConnectServer, connecting }) {
  const { logout } = useAuth()
  const { canManageServers, ready, liveAt, refreshLive } = useServers()
  const [activeTab, setActiveTab] = useState('servers') // 'servers' | 'billing' | 'team' | 'support' | 'profile'

  // Keep the cards live while the page is open and visible
  useEffect(() => {
    if (activeTab !== 'servers') return undefined
    const check = () => { if (!document.hidden) refreshLive() }
    check()
    const timer = setInterval(check, 15000)
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [activeTab, refreshLive])

  const [showConnectModal, setShowConnectModal] = useState(false)

  // Server Connect Form State
  const [form, setForm] = useState({
    name: '',
    ipAddress: '',
    port: 22,
    username: 'root',
    password: '',
    domain: ''
  })

  const [serverType, setServerType] = useState('vps') // 'vps' | 'cloud'
  const [cloudLogin, setCloudLogin] = useState(emptyCloudLogin)

  const handleSubmitConnect = (e) => {
    e.preventDefault()
    if (serverType === 'cloud') {
      onConnectServer(cloudServerPayload(form, cloudLogin), () => { setShowConnectModal(false); setCloudLogin(emptyCloudLogin) })
      return
    }
    if (!form.name || !form.ipAddress) {
      alert('Server Name and IP Address are required.')
      return
    }
    onConnectServer(form, () => setShowConnectModal(false))
  }


  const sections = [
    { title: 'Infrastructure', items: [{ id: 'servers', label: 'Servers', icon: Server }] },
    {
      title: 'Organization',
      items: [
        { id: 'team', label: 'Team', icon: Users },
        { id: 'billing', label: 'Plans & billing', short: 'Billing', icon: CreditCard },
        { id: 'support', label: 'Help & support', short: 'Support', icon: HelpCircle }
      ]
    }
  ]
  const onlineCount = servers.filter((s) => s.status === 'online').length

  return (
    <>
      <PanelShell
        sections={sections}
        primary={['servers', 'team', 'billing', 'support']}
        activeId={activeTab}
        onSelect={setActiveTab}
        account={[
          { id: 'profile', label: 'My profile', icon: UserCircle },
          ...(currentUser?.role === 'superadmin' && !currentUser?.impersonatedBy ? [{ href: '/admin/dashboard', label: 'Super admin console', icon: Crown }] : [])
        ]}
        user={currentUser}
        onLogout={logout}
        contentKey={activeTab}
      >
        {activeTab === 'servers' && (
          <>
            <PageHeader
              title="Servers"
              description={servers.length ? `Choose a server to open its projects. ${liveAt ? `${onlineCount} of ${servers.length} online · checked ${new Date(liveAt).toLocaleTimeString()}` : 'Checking what is running…'}` : 'Connect a server to deploy and manage projects on it.'}
              actions={canManageServers && (
                <button type="button" onClick={() => setShowConnectModal(true)} className="btn btn-primary w-full sm:w-auto"><Plus className="w-4 h-4" />Connect server</button>
              )}
            />

            {loadingServers ? (
              <div className="h-64 flex flex-col items-center justify-center gap-3 text-slate-400 text-sm">
                <RefreshCw className="w-6 h-6 animate-spin text-cyan-400" />
                <p>Checking your servers…</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
                {servers.map((srv) => <ServerCard key={srv.id} srv={srv} onOpen={() => onSelectServer(srv)} />)}

                {ready && !canManageServers && servers.length === 0 && (
                  <div className="md:col-span-2 xl:col-span-3 panel-card p-10 text-center">
                    <h2 className="font-semibold text-white text-base">No servers are shared with you yet</h2>
                    <p className="text-sm text-slate-400 mt-2">Ask your organization's owner or admin to give you access to a server or project from Team.</p>
                  </div>
                )}

                {canManageServers && (
                  <button type="button" onClick={() => setShowConnectModal(true)} className="min-h-[140px] rounded-2xl border border-dashed border-slate-700 hover:border-slate-500 hover:bg-slate-900/60 p-6 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer">
                    <Plus className="w-5 h-5 text-slate-400" />
                    <span className="text-sm font-semibold text-white">Connect a server</span>
                    <span className="text-[13px] text-slate-500">VPS, dedicated or cloud instance</span>
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 2: BILLING, SUBSCRIPTION PLANS & TRANSACTIONS */}
        {activeTab === 'billing' && (
          <BillingManager apiBaseUrl={apiBaseUrl} />
        )}

        {/* TAB 3: TEAM MEMBERS MANAGEMENT (live data from /api/team) */}
        {activeTab === 'team' && (
          <TeamManager />
        )}

        {/* TAB 4: HELP & SUPPORT */}
        {activeTab === 'support' && (
          <div className="space-y-6">
            <PageHeader title="Help & support" description="Questions about SSH, PM2, domains or billing? Send a ticket, or reach us directly." />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              {[
                { href: 'https://wa.me/919131622340', icon: MessageSquare, title: 'WhatsApp', text: 'Chat with the support team' },
                { href: 'mailto:support@yjtechnosoft.com', icon: Mail, title: 'Email', text: 'support@yjtechnosoft.com' }
              ].map(({ href, icon: Icon, title, text }) => (
                <a key={href} href={href} {...(href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})} className="panel-card p-4 flex items-center gap-3 hover:border-slate-600 transition-colors">
                  <span className="w-10 h-10 rounded-xl bg-slate-800 text-slate-300 inline-flex items-center justify-center shrink-0"><Icon className="w-5 h-5" /></span>
                  <span className="min-w-0"><span className="block text-sm font-semibold text-white">{title}</span><span className="block text-[13px] text-slate-400 truncate">{text}</span></span>
                </a>
              ))}
            </div>

            <SupportDesk />
          </div>
        )}

        {activeTab === 'profile' && (
          <>
            <PageHeader title="My profile" description="Your account details, sign-in email, password and firm details." />
            <ProfilePage apiBaseUrl={apiBaseUrl} />
          </>
        )}
      </PanelShell>

      {/* MODAL 1: CONNECT NEW SERVER NODE */}
      {showConnectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-white/15 rounded-2xl max-w-lg w-full p-6 space-y-6 shadow-[0_20px_50px_rgba(0,0,0,0.8)] animate-in zoom-in-95 duration-200 relative max-h-[90vh] overflow-y-auto">
            
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 rounded-xl bg-cyan-950 text-cyan-400 border border-cyan-800">
                  <Server className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-semibold text-white text-sm tracking-tight">Connect New Server Node</h3>
                  <p className="text-[11px] text-slate-400">SSH authentication & host details</p>
                </div>
              </div>
              <button
                onClick={() => setShowConnectModal(false)}
                className="w-8 h-8 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer text-xs"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-bold">
              {[['vps', 'VPS Server'], ['cloud', 'AWS EC2 / Cloud']].map(([type, text]) => (
                <button key={type} type="button" onClick={() => setServerType(type)} className={`py-2 rounded-lg transition cursor-pointer ${serverType === type ? 'bg-accent text-onaccent' : 'text-slate-400 hover:text-white'}`}>
                  {text}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmitConnect} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="text-slate-300 font-semibold">Server Display Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Production Node 02"
                  className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-white/10 rounded-xl text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>

              {serverType === 'cloud' ? <CloudServerFields value={cloudLogin} onChange={setCloudLogin} /> : <>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1.5">
                  <label className="text-slate-300 font-semibold">Host IP / Domain *</label>
                  <input
                    type="text"
                    required
                    value={form.ipAddress}
                    onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                    placeholder="187.127.165.128"
                    className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-white/10 rounded-xl text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-slate-300 font-semibold">Port *</label>
                  <input
                    type="number"
                    required
                    value={form.port}
                    onChange={(e) => setForm({ ...form, port: parseInt(e.target.value) || 22 })}
                    className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-white/10 rounded-xl text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-slate-300 font-semibold">SSH Username *</label>
                  <input
                    type="text"
                    required
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="root"
                    className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-white/10 rounded-xl text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-slate-300 font-semibold">SSH Password</label>
                  <input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-white/10 rounded-xl text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                </div>
              </div>
              </>}

              <div className="space-y-1.5">
                <label className="text-slate-300 font-semibold">Primary Domain (Optional)</label>
                <input
                  type="text"
                  value={form.domain}
                  onChange={(e) => setForm({ ...form, domain: e.target.value })}
                  placeholder="automate-deployment.yjtechnosoft.com"
                  className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-white/10 rounded-xl text-white focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>

              <div className="pt-3 flex items-center justify-end space-x-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowConnectModal(false)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 rounded-xl font-bold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={connecting}
                  className="px-5 py-2 bg-accent hover:bg-accent-hover text-onaccent font-semibold rounded-xl shadow-lg transition cursor-pointer disabled:opacity-50 flex items-center space-x-2"
                >
                  <Plus className="w-4 h-4" />
                  <span>{connecting ? 'Connecting Node...' : 'Save & Connect Server'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}

function Meter({ label, value }) {
  const known = value !== undefined && value !== null
  const tone = value >= 90 ? 'bg-rose-500' : value >= 75 ? 'bg-amber-400' : 'bg-cyan-500'
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-xs"><span className="text-slate-500">{label}</span><span className="font-medium text-slate-200 tabular-nums">{known ? `${value}%` : '—'}</span></div>
      <div className="mt-1.5 h-1.5 rounded-full bg-slate-800 overflow-hidden"><div className={`h-full rounded-full ${tone}`} style={{ width: `${known ? Math.min(100, value) : 0}%` }} /></div>
    </div>
  )
}

const MAX_APPS = 12

function ServerCard({ srv, onOpen }) {
  const live = (srv.apps || []).filter((app) => app.status === 'active')
  const [label, text, dot] = srv.status === 'offline' ? ['Unreachable', 'text-rose-300', 'bg-rose-400']
    : srv.status === 'online' ? ['Online', 'text-emerald-300', 'bg-emerald-400']
      : ['Checking', 'text-slate-400', 'bg-slate-500']
  return (
    <button type="button" onClick={onOpen} className="group panel-card p-4 sm:p-5 text-left flex flex-col gap-5 hover:border-slate-600 transition-colors cursor-pointer">
      <span className="w-full flex items-start gap-3">
        <span className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-300 inline-flex items-center justify-center shrink-0"><Server className="w-5 h-5" /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-semibold text-white tracking-tight truncate">{srv.name}</span>
          <span className="block text-[13px] text-slate-400 font-mono truncate">{srv.hostname || srv.ipAddress || srv.ftpHost}</span>
        </span>
        <span title={srv.error || ''} className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${text}`}><span className={`w-2 h-2 rounded-full ${dot}`} />{label}</span>
      </span>
      <span className="w-full grid grid-cols-2 gap-4"><Meter label="CPU" value={srv.cpu} /><Meter label="Memory" value={srv.ram} /></span>
      {live.length > 0 && (
        <span className="w-full flex flex-wrap gap-1.5">
          {live.slice(0, MAX_APPS).map((app) => (
            <span key={`${app.name}|${app.domain}`} title={app.domain || app.name} className="inline-flex items-center gap-1.5 max-w-full rounded-lg bg-slate-800 px-2 py-1 text-xs text-slate-200"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" /><span className="truncate">{app.name}</span></span>
          ))}
          {live.length > MAX_APPS && <span title={live.slice(MAX_APPS).map((app) => app.name).join(', ')} className="px-1 py-1 text-xs text-slate-400">+{live.length - MAX_APPS} more</span>}
        </span>
      )}
      <span className="mt-auto w-full flex items-center justify-between text-[13px]">
        <span className="text-slate-400">{Number.isFinite(srv.activeApps) ? `${srv.activeApps} of ${srv.totalApps} app${srv.totalApps === 1 ? '' : 's'} live` : ' '}</span>
        <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-400">Open projects<ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" /></span>
      </span>
    </button>
  )
}
