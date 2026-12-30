import React, { useState, useEffect, useRef } from 'react'
import {
  Server, Terminal, ShieldCheck, Globe, Zap, Cpu, CheckCircle2,
  XCircle, AlertTriangle, Play, RefreshCw, Copy, Check, Lock, HardDrive, Code,
  Github, Search, X, ChevronRight, ChevronLeft, ChevronDown, Sparkles, FolderGit2, Bot, LogOut, UserCheck,
  Layers, Database, FolderTree, LayoutDashboard, Key, Activity, Clock, Webhook, Save, Trash2, DownloadCloud, Mail,
  CreditCard, Users, Crown, Plus, Rocket, ShoppingBag, HeartPulse, AlertCircle, Building, Sliders, Settings, HelpCircle, Menu, UserCircle, TerminalSquare
} from 'lucide-react'
import ServerSelectorDropdown from './ServerSelectorDropdown'
import ServerManager from './ServerManager'
import ProjectExplorer from './ProjectExplorer'
import DatabaseManager from './DatabaseManager'
import SupabaseProjectsPanel from './SupabaseProjectsPanel'
import CodeStudio from './CodeStudio'
import EnvManager from './EnvManager'
import LogsTelemetryManager from './LogsTelemetryManager'
import DomainSSLManager from './DomainSSLManager'
import CronManager from './CronManager'
import WebhookManager from './WebhookManager'
import EmailManager from './EmailManager'
import BillingManager from './BillingManager'
import TeamManager from './TeamManager'
import AuditLogViewer from './AuditLogViewer'
import AICopilotDrawer from './AICopilotDrawer'
import AIAgentStudioDrawer from './AIAgentStudioDrawer'
import ProjectDedicatedStudio from './ProjectDedicatedStudio'
import AllProjectsHub from './AllProjectsHub'
import ServerConnectLanding from './ServerConnectLanding'
import MarketplaceView from './MarketplaceView'
import ProfilePage from './ProfilePage'
import { useAuth } from '../store/AuthContext'

import DeploymentWizard from './DeploymentWizard'
import { useServers } from '../store/ServersContext'
import { useProjects } from '../store/ProjectsContext'
import { useNavigation, projectRouteName } from '../store/NavigationContext'
import PanelShell, { PageHeader } from './shell/PanelShell'
import SshConsole from './SshConsole'
import ServerMaintenance from './ServerMaintenance'

export default function CustomerDashboardLayout({ apiBaseUrl = '' }) {
  const { user: currentUser, token: jwtToken, logout } = useAuth()
  // Screen ('servers' landing | 'hub' | 'workspace' | 'project'), tab and open project live in the URL (store/NavigationContext)
  const {
    viewStep,
    activeTab,
    projectName,
    projectServerId,
    project: openProject,
    setActiveTab,
    showServers,
    showHub,
    openProject: setActiveWorkspaceProject,
    closeProject,
    resolveProject
  } = useNavigation()
  const { projects, loading: loadingProjects, serverId: projectsServerId } = useProjects()
  const activeWorkspaceProject = viewStep === 'project' ? openProject : null
  const {
    servers,
    activeServerId,
    activeServer,
    loading: loadingServers,
    ready: serversReady,
    refresh: fetchTenantServers,
    selectServer: setActiveServerId,
    connectServer
  } = useServers()
  const [showAiDrawer, setShowAiDrawer] = useState(false)
  const [copied, setCopied] = useState(false)
  const [templateToDeploy, setTemplateToDeploy] = useState(null)
  
  // Connect Server Form state inside customer dashboard
  const [connectForm, setConnectForm] = useState({
    name: '',
    ipAddress: '',
    port: 22,
    username: 'root',
    domain: ''
  })
  const [connecting, setConnecting] = useState(false)
  const [agentToken, setAgentToken] = useState('')
  const [installCommand, setInstallCommand] = useState('')

  const [activeServerMetrics, setActiveServerMetrics] = useState(null)

  // Latest server whose metrics were requested; a late answer for another server is dropped
  const metricsServerRef = useRef('')
  const fetchActiveServerMetrics = async (srvId) => {
    metricsServerRef.current = srvId || ''
    setActiveServerMetrics(null)
    if (!srvId) return
    try {
      const res = await fetch('/api/studio/server-metrics', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${jwtToken}`,
          'X-Server-Id': srvId
        },
        body: JSON.stringify({ serverId: srvId })
      })
      const data = await res.json()
      if (data.success && data.server && metricsServerRef.current === srvId) {
        setActiveServerMetrics(data.server)
      }
    } catch (e) {}
  }

  useEffect(() => {
    const token = `tok_${Math.random().toString(36).substring(2, 15)}`
    setAgentToken(token)
    setInstallCommand(`curl -fsSL ${window.location.origin}/install.sh | sudo bash -s -- --token=${token}`)
  }, [])

  useEffect(() => {
    if (serversReady) fetchActiveServerMetrics(activeServerId)
  }, [activeServerId, serversReady])

  // A project studio belongs to the server it was opened on (part of its URL).
  //  - the user switched away from that server → close the studio
  //  - opened from a link / reload / back-forward while another server is selected → select its server
  const projectOwnerId = viewStep === 'project' ? (projectServerId || openProject?.serverId || '') : ''
  const prevServerRef = useRef(null)
  useEffect(() => {
    if (!serversReady) return
    const prev = prevServerRef.current
    prevServerRef.current = activeServerId
    if (!projectOwnerId || projectOwnerId === activeServerId) return
    if (prev !== projectOwnerId && servers.some((s) => s.id === projectOwnerId)) setActiveServerId(projectOwnerId)
    else closeProject()
  }, [serversReady, activeServerId, projectOwnerId, servers, setActiveServerId, closeProject])

  const onProjectServer = serversReady && (!projectOwnerId || projectOwnerId === activeServerId)

  // After a reload in a new tab the open project is not cached yet: look it up on its server
  useEffect(() => {
    if (viewStep !== 'project' || openProject || !onProjectServer || loadingProjects) return
    if (!activeServerId || projectsServerId !== activeServerId) return
    const match = projects.find((p) => projectRouteName(p) === projectName)
    if (match) resolveProject({ ...match, serverId: activeServerId })
    else closeProject()
  }, [viewStep, openProject, onProjectServer, projectName, projects, loadingProjects, projectsServerId, activeServerId, resolveProject, closeProject])

  const handleConnectServer = async (e) => {
    e.preventDefault()
    setConnecting(true)
    try {
      await connectServer(connectForm)
      setActiveTab('dashboard')
    } catch (err) {
      alert('Error connecting server: ' + err.message)
    } finally {
      setConnecting(false)
    }
  }

  const copyCommand = () => {
    navigator.clipboard.writeText(installCommand)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }


  // Hub: the main panel. Names are short here because they sit in the top bar.
  const hubSections = [
    {
      title: 'Build',
      items: [
        { id: 'projects', label: 'Projects', icon: Layers },
        { id: 'deployments', label: 'Deploy', icon: Rocket },
        { id: 'supabase', label: 'Databases', icon: Database },
        { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag }
      ]
    },
    {
      title: 'Operate',
      items: [
        { id: 'email', label: 'Email', icon: Mail },
        { id: 'maintenance', label: 'Server health', short: 'Health', icon: HeartPulse },
        { id: 'ssh', label: 'SSH console', short: 'SSH', icon: TerminalSquare },
        { id: 'audit-logs', label: 'Audit logs', icon: ShieldCheck },
        { id: 'servers', label: 'All servers', short: 'Servers', icon: Server }
      ]
    }
  ]

  // Sidebar workspace (/app/workspace/<tab>)
  const workspaceSections = [
    {
      title: 'Workspace',
      items: [
        { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
        { id: 'servers', label: 'Servers', icon: Server },
        { id: 'maintenance', label: 'Server health', short: 'Health', icon: HeartPulse },
        { id: 'projects', label: 'Projects', icon: Layers },
        { id: 'deployments', label: 'Deploy', icon: Rocket }
      ]
    },
    {
      title: 'Infrastructure',
      items: [
        { id: 'databases', label: 'Databases', icon: Database },
        { id: 'domains', label: 'Domains & SSL', icon: Globe },
        { id: 'env', label: 'Environment', icon: Key },
        { id: 'cron', label: 'Cron jobs', icon: Clock },
        { id: 'email', label: 'Email', icon: Mail }
      ]
    },
    {
      title: 'Development',
      items: [
        { id: 'code', label: 'Code studio', icon: FolderTree },
        { id: 'webhooks', label: 'Webhooks', icon: Webhook },
        { id: 'ssh', label: 'SSH console', icon: TerminalSquare },
        { id: 'logs', label: 'Logs', icon: Activity }
      ]
    },
    {
      title: 'Organization',
      items: [
        { id: 'team', label: 'Team', icon: Users },
        { id: 'billing', label: 'Billing', icon: CreditCard },
        { id: 'audit-logs', label: 'Audit logs', icon: ShieldCheck }
      ]
    }
  ]

  const adminLink = currentUser?.role === 'superadmin' && !currentUser?.impersonatedBy
    ? [{ href: '/admin/dashboard', label: 'Super admin console', icon: Crown }]
    : []

  const serverPicker = (
    <ServerSelectorDropdown activeServerId={activeServerId} onServerSelect={(id) => setActiveServerId(id)} apiBaseUrl={apiBaseUrl} />
  )

  if (activeWorkspaceProject && onProjectServer) {
    return (
      <ProjectDedicatedStudio
        project={activeWorkspaceProject}
        onBackToDashboard={closeProject}
      />
    )
  }

  // Nothing server-bound renders until the selected server is confirmed, so no request
  // ever goes out for a remembered server that was removed or belongs to another account
  if (viewStep === 'project' || (viewStep !== 'servers' && !serversReady)) {
    return (
      <div className="min-h-screen bg-slate-950 app-canvas flex flex-col items-center justify-center text-slate-100 font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
          <p className="text-xs text-slate-400 tracking-wide">{viewStep === 'project' ? `Opening ${projectName}...` : 'Loading servers...'}</p>
        </div>
      </div>
    )
  }

  if (viewStep === 'servers') {
    return (
      <ServerConnectLanding
        currentUser={currentUser}
        apiBaseUrl={apiBaseUrl}
        servers={servers}
        loadingServers={loadingServers}
        onSelectServer={(srv) => {
          if (srv && srv.id) {
            setActiveServerId(srv.id)
          }
          showHub()
        }}
        onConnectServer={async (srvForm, callback) => {
          setConnecting(true)
          try {
            await connectServer(srvForm)
            showHub()
            if (callback) callback()
          } catch (err) {
            alert('Error connecting server: ' + err.message)
          } finally {
            setConnecting(false)
          }
        }}
        connecting={connecting}
      />
    )
  }

  const renderHub = (component, { wide = false, header = null } = {}) => (
    <PanelShell
      sections={hubSections}
      primary={['projects', 'deployments', 'supabase', 'email']}
      activeId={activeTab === 'databases' || activeTab === 'legacy-databases' ? 'supabase' : activeTab === 'dashboard' ? 'projects' : activeTab}
      onSelect={(id) => {
        setTemplateToDeploy(null)
        id === 'servers' ? showServers() : setActiveTab(id)
      }}
      account={[
        { id: 'profile', label: 'My profile', icon: UserCircle },
        { id: 'team', label: 'Team', icon: Users },
        { id: 'billing', label: 'Plans & billing', icon: CreditCard },
        ...adminLink
      ]}
      user={currentUser}
      onLogout={logout}
      controls={serverPicker}
      wide={wide}
      contentKey={`${activeServerId}:${activeTab}`}
    >
      {header}
      {component}
    </PanelShell>
  )

  if (viewStep === 'hub') {
    if (activeTab === 'marketplace') {
      return renderHub(
        <MarketplaceView
          onDeployTemplate={(tpl) => {
            setTemplateToDeploy(tpl)
            setActiveTab('deployments')
          }}
        />
      )
    }

    if (activeTab === 'deployments') {
      return renderHub(
        <DeploymentWizard
          apiBaseUrl={apiBaseUrl}
          onDeploymentSuccess={() => fetchTenantServers()}
          onBackToHub={() => setActiveTab('projects')}
          initialTemplate={templateToDeploy}
        />
      )
    }

    if (activeTab === 'databases' || activeTab === 'supabase') {
      return renderHub(
        <SupabaseProjectsPanel apiBaseUrl={apiBaseUrl} />
      )
    }

    if (activeTab === 'legacy-databases') {
      return renderHub(
        <DatabaseManager apiBaseUrl={apiBaseUrl} />
      )
    }

    if (activeTab === 'ssh') {
      return renderHub(
        <SshConsole title={`SSH · ${activeServer?.name || 'server'}`} className="h-[calc(100dvh-var(--chrome)-5.5rem)] min-h-[320px]" />,
        { header: <PageHeader title="SSH console" /> }
      )
    }

    if (activeTab === 'maintenance') {
      return renderHub(
        <ServerMaintenance />
      )
    }

    if (activeTab === 'email') {
      return renderHub(
        <EmailManager apiBaseUrl={apiBaseUrl} />,
        { wide: true }
      )
    }

    if (activeTab === 'profile') {
      return renderHub(
        <ProfilePage apiBaseUrl={apiBaseUrl} />,
        { header: <PageHeader title="My profile" description="Your account details, sign-in email and password." /> }
      )
    }

    if (activeTab === 'audit-logs') {
      return renderHub(
        <AuditLogViewer apiBaseUrl={apiBaseUrl} />
      )
    }

    if (activeTab === 'billing') return renderHub(<BillingManager apiBaseUrl={apiBaseUrl} />)
    if (activeTab === 'team') return renderHub(<TeamManager apiBaseUrl={apiBaseUrl} />)

    return renderHub(
      <AllProjectsHub
        server={activeServer}
        onOpenProjectStudio={(p) => setActiveWorkspaceProject(p)}
        onTabChange={setActiveTab}
      />
    )
  }

  return (
    <>
      <PanelShell
        layout="side"
        sections={workspaceSections}
        primary={['dashboard', 'projects', 'deployments', 'databases']}
        activeId={activeTab}
        onSelect={setActiveTab}
        account={[
          { id: 'profile', label: 'My profile', icon: UserCircle },
          ...adminLink
        ]}
        user={currentUser}
        onLogout={logout}
        onBrandClick={() => showHub()}
        controls={<>
          <button type="button" onClick={() => setShowAiDrawer(true)} title="AI Copilot" aria-label="AI Copilot" className="btn-icon"><Sparkles className="w-[18px] h-[18px]" /></button>
          {serverPicker}
        </>}
        contentKey={activeServerId}
      >
          {activeTab === 'dashboard' && (
            <div>
              <PageHeader
                title={`Welcome back, ${currentUser?.fullName || 'there'}`}
                description="The state of your servers right now."
                actions={<>
                  <button type="button" onClick={() => setActiveTab('servers')} className="btn btn-secondary"><Plus className="w-4 h-4" />Connect server</button>
                  <button type="button" onClick={() => setActiveTab('deployments')} className="btn btn-primary"><Rocket className="w-4 h-4" />Deploy project</button>
                </>}
              />

              {/* No Connected Servers State */}
              {servers.length === 0 ? (
                <div className="bg-slate-900/80 border border-cyan-500/30 rounded-2xl p-5 sm:p-8 backdrop-blur-xl text-center space-y-6 shadow-2xl">
                  <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center mx-auto text-cyan-400">
                    <Server className="w-8 h-8" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-white mb-2">No VPS Server Connected Yet</h3>
                    <p className="text-xs text-slate-400 max-w-lg mx-auto">
                      Connect your own cloud server node (Ubuntu / Debian / CentOS) using your server IP or by running the automated agent installer command.
                    </p>
                  </div>

                  {/* Installer Script Code Box */}
                  <div className="max-w-2xl mx-auto bg-slate-950 border border-slate-800 rounded-2xl p-4 text-left font-mono text-xs text-cyan-300 relative">
                    <div className="text-[11px] text-slate-500 uppercase font-bold mb-2">Run Agent Installer Command on Your VPS Terminal</div>
                    <div className="pr-12 break-all">{installCommand}</div>
                    <button
                      onClick={copyCommand}
                      className="absolute right-3 top-8 p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition"
                    >
                      {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="pt-2">
                    <button
                      onClick={() => setActiveTab('servers')}
                      className="px-6 py-3 bg-accent text-onaccent font-bold text-xs rounded-xl shadow-lg"
                    >
                      Enter SSH Server Credentials Manually
                    </button>
                  </div>
                </div>
              ) : (
                /* Connected Server Health Overview */
                <div className="grid grid-cols-1 xs:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
                  <div className="panel-card p-4 sm:p-5">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Total Servers</div>
                    <div className="text-3xl font-bold text-white mt-2">{servers.length}</div>
                    <div className="text-[11px] text-emerald-400 mt-1 flex items-center space-x-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{servers.filter(s => s.status === 'online').length} Online</span>
                    </div>
                  </div>

                  <div className="panel-card p-4 sm:p-5">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Active Server IP</div>
                    <div className="text-xl font-bold font-mono text-cyan-400 mt-2">{activeServer?.ipAddress || '127.0.0.1'}</div>
                    <div className="text-[11px] text-slate-400 mt-1">{activeServer?.name}</div>
                  </div>

                  <div className="panel-card p-4 sm:p-5">
                    <div className="text-xs text-slate-400 font-semibold uppercase">CPU Usage</div>
                    <div className="text-3xl font-bold text-white mt-2">{activeServerMetrics?.cpu !== undefined ? activeServerMetrics.cpu : (activeServer?.cpu ?? 0)}%</div>
                    <div className="w-full bg-slate-950 h-1.5 rounded-full mt-2 overflow-hidden border border-slate-800">
                      <div className="bg-cyan-500 h-full" style={{ width: `${activeServerMetrics?.cpu !== undefined ? activeServerMetrics.cpu : (activeServer?.cpu ?? 0)}%` }} />
                    </div>
                  </div>

                  <div className="panel-card p-4 sm:p-5">
                    <div className="text-xs text-slate-400 font-semibold uppercase">RAM Memory</div>
                    <div className="text-3xl font-bold text-white mt-2">{activeServerMetrics?.memory !== undefined ? activeServerMetrics.memory : (activeServer?.ram ?? 0)}%</div>
                    <div className="w-full bg-slate-950 h-1.5 rounded-full mt-2 overflow-hidden border border-slate-800">
                      <div className="bg-indigo-500 h-full" style={{ width: `${activeServerMetrics?.memory !== undefined ? activeServerMetrics.memory : (activeServer?.ram ?? 0)}%` }} />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'servers' && <ServerManager onSelectServer={(id) => setActiveServerId(id)} apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'projects' && <ProjectExplorer apiBaseUrl={apiBaseUrl} onOpenProjectStudio={(p) => setActiveWorkspaceProject(p)} />}
          {activeTab === 'deployments' && <DeploymentWizard apiBaseUrl={apiBaseUrl} onDeploymentSuccess={() => fetchTenantServers()} />}
          {activeTab === 'databases' && <DatabaseManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'code' && <CodeStudio apiBaseUrl={apiBaseUrl} onOpenProjectStudio={(p) => setActiveWorkspaceProject(p)} />}
          {activeTab === 'env' && <EnvManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'domains' && <DomainSSLManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'cron' && <CronManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'webhooks' && <WebhookManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'logs' && <LogsTelemetryManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'ssh' && <SshConsole title={`SSH · ${activeServer?.name || 'server'}`} className="h-[calc(100dvh-var(--chrome)-3rem)] min-h-[320px]" />}
          {activeTab === 'maintenance' && <ServerMaintenance />}
          {activeTab === 'email' && <EmailManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'team' && <TeamManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'billing' && <BillingManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'audit-logs' && <AuditLogViewer apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'profile' && <ProfilePage apiBaseUrl={apiBaseUrl} />}
      </PanelShell>

      <AIAgentStudioDrawer
        isOpen={showAiDrawer}
        onClose={() => setShowAiDrawer(false)}
        jwtToken={jwtToken}
        projectPath={activeServer?.remoteDir || '/var/www/auto-deploy-panel'}
      />
    </>
  )
}
