import React, { useState, useEffect, useRef } from 'react'
import {
  Server, Terminal, ShieldCheck, Globe, Zap, Cpu, CheckCircle2,
  XCircle, AlertTriangle, Play, RefreshCw, Copy, Check, Lock, HardDrive, Code,
  Github, Search, X, ChevronRight, ChevronLeft, ChevronDown, Sparkles, FolderGit2, Bot, LogOut, UserCheck,
  Layers, Database, FolderTree, LayoutDashboard, Key, Activity, Clock, Webhook, Save, Trash2, DownloadCloud, Mail,
  CreditCard, Users, Crown, Plus, AlertCircle, Building, Sliders, Settings, HelpCircle, Menu, UserCircle, TerminalSquare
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
import ThemeToggle from './ThemeToggle'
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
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
  const [buildInfo, setBuildInfo] = useState(null)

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

  const fetchBuildInfo = async () => {
    try {
      const res = await fetch(`${apiBaseUrl}/api/health`)
      const data = await res.json()
      if (data && data.lastCodeUpdateFormatted) {
        setBuildInfo(data)
      }
    } catch (e) {}
  }

  useEffect(() => {
    fetchBuildInfo()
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


  const customerNavSections = [
    {
      title: 'WORKSPACE',
      items: [
        { id: 'dashboard', label: 'Dashboard Overview', icon: LayoutDashboard },
        { id: 'servers', label: 'Server Nodes', icon: Server },
        { id: 'maintenance', label: 'Server Health', icon: Cpu },
        { id: 'projects', label: 'Projects & PM2', icon: Layers },
        { id: 'deployments', label: '1-Click Deploy', icon: Zap }
      ]
    },
    {
      title: 'INFRASTRUCTURE',
      items: [
        { id: 'databases', label: 'Databases', icon: Database },
        { id: 'domains', label: 'SSL & Domains', icon: Globe },
        { id: 'env', label: 'Environment (.env)', icon: Key },
        { id: 'cron', label: 'Cron Jobs', icon: Clock }
      ]
    },
    {
      title: 'DEVELOPMENT',
      items: [
        { id: 'code', label: 'Code Studio IDE', icon: FolderTree },
        { id: 'webhooks', label: 'Webhooks CI/CD', icon: Webhook },
        { id: 'ssh', label: 'SSH Console', icon: TerminalSquare }
      ]
    },
    {
      title: 'MONITORING & LOGS',
      items: [
        { id: 'logs', label: 'Logs & Telemetry', icon: Activity }
      ]
    },
    {
      title: 'COMMUNICATION',
      items: [
        { id: 'email', label: 'Domain Email Inbox', icon: Mail }
      ]
    },
    {
      title: 'ACCOUNT & SAAS',
      items: [
        { id: 'team', label: 'Team & Roles', icon: Users },
        { id: 'billing', label: 'Billing & Quotas', icon: CreditCard },
        { id: 'audit-logs', label: 'Audit Logs', icon: ShieldCheck },
        { id: 'profile', label: 'My Profile', icon: UserCircle }
      ]
    }
  ]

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
          <p className="text-xs text-slate-400 font-mono tracking-wide">{viewStep === 'project' ? `Opening ${projectName}...` : 'Loading servers...'}</p>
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

  const renderHubSubView = (component, title, wide = false) => (
    <div className="min-h-screen bg-slate-950 app-canvas text-slate-100 flex flex-col font-sans">
      <header className="min-h-[4rem] bg-slate-900/90 backdrop-blur-xl border-b border-white/10 px-4 sm:px-6 py-2 flex items-center justify-between gap-3 z-30 shrink-0 sticky top-0">
        <div className="flex items-center space-x-3 sm:space-x-4 min-w-0">
          <button
            onClick={() => setActiveTab('projects')}
            title="Back to Projects Hub"
            className="shrink-0 px-2.5 sm:px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 rounded-xl text-xs font-mono font-bold transition flex items-center space-x-1.5 cursor-pointer shadow-md"
          >
            <ChevronLeft className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Back to Projects Hub</span>
          </button>
          <div className="h-5 w-px bg-slate-800 hidden sm:block shrink-0"></div>
          <div className="flex items-center space-x-2 font-mono text-xs min-w-0">
            <span className="text-slate-400 hidden md:inline">Hub</span>
            <span className="text-slate-600 hidden md:inline">/</span>
            <span className="font-extrabold text-white truncate">{title}</span>
          </div>
        </div>

        <div className="flex items-center space-x-2 sm:space-x-3 text-xs font-mono shrink-0">
          <ThemeToggle compact />
          <ServerSelectorDropdown
            activeServerId={activeServerId}
            onServerSelect={(id) => setActiveServerId(id)}
            apiBaseUrl={apiBaseUrl}
          />
          <button
            onClick={logout}
            title="Log out"
            className="h-8.5 px-3 bg-slate-900/90 hover:bg-rose-500/10 text-slate-300 hover:text-rose-300 border border-white/10 hover:border-rose-500/40 rounded-xl text-xs font-bold inline-flex items-center space-x-1.5 transition cursor-pointer shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>
      <main key={activeServerId} className={wide ? 'flex-1 w-full p-2 sm:p-3' : 'flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8'}>
        {component}
      </main>
    </div>
  )

  if (viewStep === 'hub') {
    if (activeTab === 'marketplace') {
      return (
        <MarketplaceView
          onBackToHub={() => setActiveTab('projects')}
          onDeployTemplate={(tpl) => {
            setTemplateToDeploy(tpl)
            setActiveTab('deployments')
          }}
        />
      )
    }

    if (activeTab === 'deployments') {
      return renderHubSubView(
        <DeploymentWizard
          apiBaseUrl={apiBaseUrl}
          onDeploymentSuccess={() => fetchTenantServers()}
          onBackToHub={() => setActiveTab('projects')}
          initialTemplate={templateToDeploy}
        />,
        '1-Click Automated Deployment'
      )
    }

    if (activeTab === 'databases' || activeTab === 'supabase') {
      return renderHubSubView(
        <SupabaseProjectsPanel apiBaseUrl={apiBaseUrl} />,
        'Self-Hosted Supabase & DB Projects'
      )
    }

    if (activeTab === 'legacy-databases') {
      return renderHubSubView(
        <DatabaseManager apiBaseUrl={apiBaseUrl} />,
        'Database Management Suite'
      )
    }

    if (activeTab === 'ssh') {
      return renderHubSubView(
        <SshConsole title={`SSH · ${activeServer?.name || 'server'}`} className="h-[calc(100vh-190px)]" />,
        'SSH Console'
      )
    }

    if (activeTab === 'maintenance') {
      return renderHubSubView(
        <ServerMaintenance />,
        'Server Health & Maintenance'
      )
    }

    if (activeTab === 'email') {
      return renderHubSubView(
        <EmailManager apiBaseUrl={apiBaseUrl} />,
        'Domain Email Inbox',
        true
      )
    }

    if (activeTab === 'profile') {
      return renderHubSubView(
        <ProfilePage apiBaseUrl={apiBaseUrl} />,
        'My Profile'
      )
    }

    if (activeTab === 'audit-logs') {
      return renderHubSubView(
        <AuditLogViewer apiBaseUrl={apiBaseUrl} />,
        'Audit Logs & Security'
      )
    }

    return (
      <AllProjectsHub
        key={activeServerId}
        server={activeServer}
        currentUser={currentUser}
        onOpenProjectStudio={(p) => setActiveWorkspaceProject(p)}
        onChangeServerNode={showServers}
        onTabChange={(tabId) => {
          if (tabId === 'servers') {
            showServers()
          } else {
            setActiveTab(tabId)
          }
        }}
        activeHubTab={activeTab}
      />
    )
  }

  return (
    <div className="min-h-screen bg-slate-950 app-canvas text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* Customer Header */}
      <header className="border-b border-white/10 bg-slate-950/90 backdrop-blur-2xl sticky top-0 z-40 shadow-xl">
        <div className="px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center space-x-2 sm:space-x-3">
            {/* Mobile Hamburger Button */}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden p-1.5 text-slate-300 hover:text-white bg-slate-900 rounded-xl border border-white/10 transition cursor-pointer"
              aria-label="Toggle mobile menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5 text-cyan-400" /> : <Menu className="w-5 h-5 text-cyan-400" />}
            </button>

            {/* Desktop Collapse Toggle */}
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="hidden lg:flex p-1.5 text-slate-400 hover:text-white bg-slate-900 rounded-xl border border-white/10 transition cursor-pointer"
            >
              <LayoutDashboard className="w-4 h-4 text-cyan-400" />
            </button>

            <div className="flex items-center space-x-1.5 sm:space-x-2">
              <span className="font-extrabold text-xs sm:text-sm tracking-tight text-onaccent bg-gradient-to-r from-cyan-400 via-indigo-300 to-purple-400 bg-clip-text text-transparent">AutoDeploy</span>
              <span className="text-[9px] sm:text-[10px] bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 px-1.5 sm:px-2 py-0.5 rounded-full font-mono font-bold hidden xs:inline-block">WORKSPACES</span>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 sm:space-x-3 min-w-0">
            <button
              onClick={() => showHub()}
              className="text-xs bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-slate-700 px-2.5 sm:px-3 py-1.5 rounded-xl font-bold flex items-center space-x-1.5 transition cursor-pointer shrink-0"
              title="Return to Projects Hub"
            >
              <ChevronLeft className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Projects Hub</span>
            </button>

            <ServerSelectorDropdown
              activeServerId={activeServerId}
              onServerSelect={(id) => setActiveServerId(id)}
              apiBaseUrl={apiBaseUrl}
            />

            {buildInfo?.lastCodeUpdateFormatted && (
              <div className="hidden xl:flex items-center space-x-1.5 bg-slate-900/90 border border-cyan-500/30 text-cyan-300 px-2.5 py-1 rounded-xl text-[11px] font-mono shadow-inner" title={`Full Commit Timestamp: ${buildInfo.lastCodeUpdate}`}>
                <Clock className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
                <span className="text-[10px] text-slate-400">Code Updated:</span>
                <span className="font-bold text-cyan-300">{buildInfo.lastCodeUpdateFormatted}</span>
              </div>
            )}

            <button
              onClick={() => setShowAiDrawer(true)}
              className="text-xs bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 px-2.5 sm:px-3 py-1.5 rounded-xl flex items-center space-x-1.5 transition font-semibold shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
              <span className="hidden sm:inline">AI Copilot</span>
            </button>

            {currentUser?.role === 'superadmin' && !currentUser?.impersonatedBy && (
              <a
                href="/admin/dashboard"
                className="text-xs bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 px-2.5 sm:px-3 py-1.5 rounded-xl font-bold flex items-center space-x-1 shrink-0"
              >
                <Crown className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden md:inline">Super Admin Console</span>
              </a>
            )}

            <div className="flex items-center space-x-1.5 sm:space-x-2 bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1 text-xs shrink-0">
              <button onClick={() => setActiveTab('profile')} className="flex items-center space-x-1.5 sm:space-x-2 cursor-pointer" title="My profile">
                <div className="w-5 h-5 rounded-full bg-cyan-500 text-slate-950 font-bold flex items-center justify-center text-[10px]">
                  {currentUser?.fullName?.charAt(0) || 'U'}
                </div>
                <span className="font-semibold text-white max-w-[80px] sm:max-w-[120px] truncate hidden xs:inline">{currentUser?.fullName || currentUser?.email}</span>
              </button>
              <button onClick={logout} className="text-slate-400 hover:text-rose-400 p-0.5 ml-1" title="Logout">
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex-1 flex relative">
        {/* Mobile Backdrop Overlay */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-30 lg:hidden animate-in fade-in duration-200"
          />
        )}

        {/* Sidebar */}
        <aside className={`fixed lg:sticky top-14 bottom-0 lg:h-[calc(100vh-3.5rem)] left-0 bg-slate-950/95 border-r border-white/10 backdrop-blur-2xl flex flex-col justify-between transition-all duration-300 z-40 select-none ${
          mobileMenuOpen ? 'translate-x-0 w-64' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'lg:w-16' : 'lg:w-64'} shrink-0`}>
          <div className="p-3 space-y-6 overflow-y-auto min-h-0 flex-1">
            {customerNavSections.map((section, idx) => (
              <div key={idx} className="space-y-1">
                {(!sidebarCollapsed || mobileMenuOpen) && (
                  <div className="px-3 text-[10px] font-mono font-bold text-slate-500 tracking-wider uppercase mb-1.5">
                    {section.title}
                  </div>
                )}
                {section.items.map((item) => {
                  const Icon = item.icon
                  const isActive = activeTab === item.id
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveTab(item.id)
                        setMobileMenuOpen(false)
                      }}
                      className={`w-full flex items-center ${sidebarCollapsed && !mobileMenuOpen ? 'justify-center px-2 py-2.5' : 'justify-between px-3 py-2'} rounded-xl text-xs transition-all cursor-pointer ${
                        isActive
                          ? 'bg-gradient-to-r from-cyan-600 via-blue-600 to-indigo-600 text-onaccent font-bold shadow-lg shadow-cyan-500/20'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center space-x-2.5">
                        <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                        {(!sidebarCollapsed || mobileMenuOpen) && <span className="font-medium">{item.label}</span>}
                      </div>
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </aside>

        {/* Central Customer Area */}
        <main key={activeServerId} className="flex-1 min-w-0 p-3 sm:p-6 space-y-6 w-full">
          {/* Active Workspace Server Context Switcher Bar */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-900/95 to-blue-950/40 border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-md">
            <div className="flex items-center space-x-2.5 overflow-x-auto no-scrollbar min-w-0">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />
              <span className="text-xs text-slate-400 font-semibold uppercase tracking-wider flex-shrink-0">Active Workspace Server:</span>
              <span className="text-xs font-bold text-cyan-300 flex-shrink-0">{activeServer?.name || 'Production Server Node 01'}</span>
              <span className="text-[10px] font-mono text-slate-300 bg-slate-950 px-2 py-0.5 rounded border border-slate-800 flex-shrink-0">
                {activeServer?.ipAddress || activeServer?.ftpHost || activeServer?.hostname || '187.127.165.128'}
              </span>
              <span className="text-[10px] uppercase font-bold text-amber-400 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 flex-shrink-0">
                {activeServer?.serverType || 'VPS'} Node
              </span>
            </div>

            <div className="flex items-center space-x-2">
              <span className="text-xs text-slate-400 font-medium hidden sm:inline">Switch Target Server:</span>
              <ServerSelectorDropdown
                activeServerId={activeServerId}
                onServerSelect={(id) => setActiveServerId(id)}
                apiBaseUrl={apiBaseUrl}
              />
            </div>
          </div>

          {activeTab === 'dashboard' && (
            <div className="space-y-8 max-w-7xl mx-auto">
              {/* Welcome Banner */}
              <div className="bg-gradient-to-r from-slate-900 via-slate-900/90 to-cyan-950/30 border border-slate-800 rounded-3xl p-5 sm:p-8 backdrop-blur-xl relative overflow-hidden">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight break-words">
                      Welcome back, {currentUser?.fullName || 'Developer'}
                    </h1>
                    <p className="text-slate-400 text-sm mt-1">
                      Organization Workspace: <strong className="text-cyan-400">{currentUser?.organizationId || 'My Company'}</strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      onClick={() => setActiveTab('servers')}
                      className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded-xl font-bold text-xs flex items-center space-x-2 border border-slate-700 cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-cyan-400" />
                      <span>+ Connect Server (VPS / Shared / Cloud)</span>
                    </button>
                    <button
                      onClick={() => setActiveTab('deployments')}
                      className="px-4 py-2.5 bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-onaccent font-bold text-xs rounded-xl shadow-lg shadow-cyan-500/20 flex items-center space-x-2"
                    >
                      <Zap className="w-4 h-4" />
                      <span>Deploy New Project</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* No Connected Servers State */}
              {servers.length === 0 ? (
                <div className="bg-slate-900/80 border border-cyan-500/30 rounded-3xl p-5 sm:p-8 backdrop-blur-xl text-center space-y-6 shadow-2xl">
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
                    <div className="text-[10px] text-slate-500 uppercase font-bold mb-2">Run Agent Installer Command on Your VPS Terminal</div>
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
                      className="px-6 py-3 bg-gradient-to-r from-cyan-500 to-indigo-600 text-onaccent font-bold text-xs rounded-xl shadow-lg shadow-cyan-500/20"
                    >
                      Enter SSH Server Credentials Manually
                    </button>
                  </div>
                </div>
              ) : (
                /* Connected Server Health Overview */
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-6">
                  <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-xl">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Total Servers</div>
                    <div className="text-3xl font-black text-white mt-2">{servers.length}</div>
                    <div className="text-[11px] text-emerald-400 mt-1 flex items-center space-x-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{servers.filter(s => s.status === 'online').length} Online</span>
                    </div>
                  </div>

                  <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-xl">
                    <div className="text-xs text-slate-400 font-semibold uppercase">Active Server IP</div>
                    <div className="text-xl font-bold font-mono text-cyan-400 mt-2">{activeServer?.ipAddress || '127.0.0.1'}</div>
                    <div className="text-[11px] text-slate-400 mt-1">{activeServer?.name}</div>
                  </div>

                  <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-xl">
                    <div className="text-xs text-slate-400 font-semibold uppercase">CPU Usage</div>
                    <div className="text-3xl font-black text-white mt-2">{activeServerMetrics?.cpu !== undefined ? activeServerMetrics.cpu : (activeServer?.cpu ?? 0)}%</div>
                    <div className="w-full bg-slate-950 h-1.5 rounded-full mt-2 overflow-hidden border border-slate-800">
                      <div className="bg-cyan-500 h-full" style={{ width: `${activeServerMetrics?.cpu !== undefined ? activeServerMetrics.cpu : (activeServer?.cpu ?? 0)}%` }} />
                    </div>
                  </div>

                  <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 backdrop-blur-xl">
                    <div className="text-xs text-slate-400 font-semibold uppercase">RAM Memory</div>
                    <div className="text-3xl font-black text-white mt-2">{activeServerMetrics?.memory !== undefined ? activeServerMetrics.memory : (activeServer?.ram ?? 0)}%</div>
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
          {activeTab === 'ssh' && <SshConsole title={`SSH · ${activeServer?.name || 'server'}`} className="h-[calc(100vh-200px)]" />}
          {activeTab === 'maintenance' && <ServerMaintenance />}
          {activeTab === 'email' && <EmailManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'team' && <TeamManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'billing' && <BillingManager apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'audit-logs' && <AuditLogViewer apiBaseUrl={apiBaseUrl} />}
          {activeTab === 'profile' && <ProfilePage apiBaseUrl={apiBaseUrl} />}
        </main>
      </div>

      <AIAgentStudioDrawer
        isOpen={showAiDrawer}
        onClose={() => setShowAiDrawer(false)}
        jwtToken={jwtToken}
        projectPath={activeServer?.remoteDir || '/var/www/auto-deploy-panel'}
      />
    </div>
  )
}
