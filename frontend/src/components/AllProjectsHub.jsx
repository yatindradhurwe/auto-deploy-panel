import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  Layers, Search, Grid, List, ExternalLink, Globe, Play, Sparkles, Code,
  Server, RefreshCw, CheckCircle2, ChevronDown, Bell, User, FolderGit2,
  Trash2, Download, ShieldCheck, DownloadCloud, Activity, Zap, HardDrive, ShoppingBag, Users, LogOut, Plug, Database, X
} from 'lucide-react'
import { useAuth } from '../store/AuthContext'
import DeleteProjectModal from './DeleteProjectModal'
import ShareProjectModal from './ShareProjectModal'
import McpAccessModal from './McpAccessModal'
import { useProjects, canShareProject, canManageProject, ACCESS_LABELS } from '../store/ProjectsContext'
import ThemeToggle from './ThemeToggle'
import SupabaseProjectsPanel from './SupabaseProjectsPanel'
import SelfHostDatabaseModal from './SelfHostDatabaseModal'
import ExportDatabaseModal from './ExportDatabaseModal'

const STATUS_STYLE = {
  active: { label: 'Live', thumb: 'Running', pill: 'bg-emerald-950 text-emerald-300 border-emerald-800', dot: 'bg-emerald-400 animate-pulse' },
  stopped: { label: 'Stopped', thumb: 'Stopped', pill: 'bg-rose-950 text-rose-300 border-rose-800', dot: 'bg-rose-400' },
  idle: { label: 'No process', thumb: 'No PM2 process', pill: 'bg-slate-900 text-slate-400 border-slate-800', dot: 'bg-slate-500' }
}

const dbBadgeStyle = (info) => {
  if (info.isSelfHosted) return 'bg-emerald-950 text-emerald-300 border-emerald-800'
  if (info.type === 'none') return 'bg-slate-900 text-slate-500 border-slate-800'
  return 'bg-indigo-950 text-indigo-300 border-indigo-800'
}

function timeAgo(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return new Date(ms).toLocaleDateString()
}

// Per-viewer UI preferences; storage may be unavailable (private mode)
const readPref = (key, fallback) => { try { return localStorage.getItem(key) || fallback } catch { return fallback } }
const writePref = (key, value) => { try { localStorage.setItem(key, value) } catch { /* ignore */ } }

export default function AllProjectsHub({
  server,
  currentUser,
  onOpenProjectStudio,
  onChangeServerNode,
  onTabChange,
  activeHubTab = 'projects'
}) {
  // Projects on the selected server, with the caller's access to each (projects store)
  const { projects, loading, error: projectsError, refresh: fetchProjects, sharedWithMe, fullAccess } = useProjects()
  const { logout } = useAuth()
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState(() => readPref('hub.sort', 'custom'))
  const [viewMode, setViewMode] = useState(() => readPref('hub.view', 'grid')) // 'grid' | 'list'
  const searchRef = useRef(null)

  useEffect(() => { writePref('hub.sort', sortOrder) }, [sortOrder])
  useEffect(() => { writePref('hub.view', viewMode) }, [viewMode])

  // Ctrl/Cmd + K focuses the project search
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [hubCategory, setHubCategory] = useState(activeHubTab === 'supabase' || activeHubTab === 'databases' ? 'supabase' : 'apps')

  useEffect(() => {
    if (activeHubTab === 'supabase' || activeHubTab === 'databases') {
      setHubCategory('supabase')
    } else if (activeHubTab === 'projects') {
      setHubCategory('apps')
    }
  }, [activeHubTab])
  const [showCreditNotice, setShowCreditNotice] = useState(() => readPref('hub.creditNotice', 'show') !== 'hidden')
  const [projectToDelete, setProjectToDelete] = useState(null)
  const [projectToShare, setProjectToShare] = useState(null)
  const [projectForMcp, setProjectForMcp] = useState(null)
  const [projectForSelfHostDb, setProjectForSelfHostDb] = useState(null)
  const [projectToExport, setProjectToExport] = useState(null)
  const [dbFilter, setDbFilter] = useState('all') // 'all' | 'self-hosted' | 'cloud' | 'none'

  const selfHostedProjectsCount = projects.filter(p => p.dbInfo?.isSelfHosted).length
  const cloudProjectsCount = projects.filter(p => p.dbInfo && !p.dbInfo.isSelfHosted && p.dbInfo.type !== 'none').length
  const noDbProjectsCount = projects.filter(p => !p.dbInfo || p.dbInfo.type === 'none').length

  const matchingProjects = projects.filter((p) => {
    if (dbFilter === 'self-hosted' && !p.dbInfo?.isSelfHosted) return false
    if (dbFilter === 'cloud' && (p.dbInfo?.isSelfHosted || !p.dbInfo || p.dbInfo.type === 'none')) return false
    if (dbFilter === 'none' && p.dbInfo && p.dbInfo.type !== 'none') return false

    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase()
    return (
      (p.name && p.name.toLowerCase().includes(q)) ||
      (p.path && p.path.toLowerCase().includes(q)) ||
      (p.domain && p.domain.toLowerCase().includes(q)) ||
      (p.repoName && p.repoName.toLowerCase().includes(q)) ||
      (p.dbInfo?.label && p.dbInfo.label.toLowerCase().includes(q)) ||
      (p.dbInfo?.database && p.dbInfo.database.toLowerCase().includes(q))
    )
  })

  // "Custom order" keeps the server's order (running projects first, then by name)
  const filteredProjects = useMemo(() => {
    if (sortOrder === 'name') return [...matchingProjects].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    if (sortOrder === 'recent') return [...matchingProjects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    return matchingProjects
  }, [matchingProjects, sortOrder])

  const dismissCreditNotice = () => {
    setShowCreditNotice(false)
    writePref('hub.creditNotice', 'hidden')
  }

  // Generate thumbnail preview placeholder styling
  const getThumbnailStyle = (index) => {
    const gradients = [
      'from-slate-900 via-indigo-950 to-slate-950',
      'from-slate-950 via-cyan-950 to-slate-900',
      'from-slate-900 via-purple-950 to-slate-950',
      'from-slate-950 via-emerald-950 to-slate-900'
    ]
    return gradients[index % gradients.length]
  }

  const getProjectWebsiteUrl = (proj) => {
    if (proj.domain && proj.domain.trim()) {
      let d = proj.domain.trim()
      d = d.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '')
      if (d) return `https://${d}`
    }
    // No domain: the app's port on the server, when it has one
    const port = proj.backendPort || proj.port
    const host = server?.ipAddress || server?.host || window.location.hostname
    return port && host ? `http://${host}:${port}` : null
  }

  return (
    <div className="min-h-screen bg-slate-950 app-canvas text-slate-100 flex flex-col font-sans">
      
      {/* Top Navigation Header (Apple macOS Responsive & Clean Alignment) */}
      <header className="min-h-[4rem] bg-slate-900/90 backdrop-blur-2xl border-b border-white/10 px-4 lg:px-6 py-2 flex flex-wrap xl:flex-nowrap items-center justify-between gap-x-3 gap-y-2 z-30 shrink-0 sticky top-0 shadow-2xl">
        
        {/* Left: Logo & Top Header Nav Tabs (tabs drop to their own scrollable row below xl) */}
        <div className="contents xl:flex xl:items-center xl:space-x-4 xl:min-w-0">
          <div className="flex items-center space-x-2.5 cursor-pointer group shrink-0" onClick={onChangeServerNode}>
            <div className="w-8.5 h-8.5 rounded-xl bg-gradient-to-tr from-cyan-500 via-indigo-600 to-purple-600 flex items-center justify-center font-black text-onaccent shadow-lg shadow-cyan-500/20 group-hover:scale-105 transition-transform">
              ⚡
            </div>
            <span className="font-extrabold text-white text-base tracking-tight group-hover:text-cyan-400 transition-colors">AutoDeploy</span>
          </div>

          <div className="h-4 w-px bg-white/10 hidden xl:block shrink-0"></div>

          <nav className="order-last xl:order-none w-full xl:w-auto min-w-0 flex items-center space-x-1.5 font-mono text-xs bg-slate-950/80 backdrop-blur-md p-1 rounded-2xl border border-white/10 shadow-inner overflow-x-auto scrollbar-none">
            <button
              onClick={() => onTabChange && onTabChange('projects')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 ${
                activeHubTab === 'projects' || activeHubTab === 'dashboard'
                  ? 'text-white bg-white/15 border border-white/20 shadow-md backdrop-blur-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Projects
            </button>
            <button
              onClick={() => onTabChange && onTabChange('marketplace')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer inline-flex items-center justify-center space-x-1.5 whitespace-nowrap shrink-0 ${
                activeHubTab === 'marketplace'
                  ? 'text-amber-300 bg-amber-500/25 border border-amber-500/40 shadow-md'
                  : 'text-amber-300/80 hover:text-amber-300 hover:bg-amber-500/10'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Marketplace</span>
            </button>
            <button
              onClick={() => {
                setHubCategory('supabase')
                onTabChange && onTabChange('supabase')
              }}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center space-x-1.5 shrink-0 ${
                activeHubTab === 'supabase' || activeHubTab === 'databases' || hubCategory === 'supabase'
                  ? 'text-emerald-300 bg-emerald-500/20 border border-emerald-500/40 shadow-md backdrop-blur-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Supabase & DBs</span>
            </button>
            <button
              onClick={() => onTabChange && onTabChange('email')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 ${
                activeHubTab === 'email'
                  ? 'text-white bg-white/15 border border-white/20 shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Email Box
            </button>
            <button
              onClick={() => onTabChange && onTabChange('ssh')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 ${
                activeHubTab === 'ssh'
                  ? 'text-white bg-white/15 border border-white/20 shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              SSH Console
            </button>
            <button
              onClick={() => onTabChange && onTabChange('maintenance')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 ${
                activeHubTab === 'maintenance'
                  ? 'text-white bg-white/15 border border-white/20 shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Server Health
            </button>
            <button
              onClick={() => onTabChange && onTabChange('servers')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 ${
                activeHubTab === 'servers'
                  ? 'text-white bg-white/15 border border-white/20 shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Servers
            </button>
            <button
              onClick={() => onTabChange && onTabChange('audit-logs')}
              className={`h-8 px-3.5 rounded-xl font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 ${
                activeHubTab === 'audit-logs'
                  ? 'text-white bg-white/15 border border-white/20 shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Audit Logs
            </button>
          </nav>
        </div>

        {/* Right Controls: Search, Server Selector, User Avatar, Upgrade */}
        <div className="flex items-center space-x-2 sm:space-x-2.5 font-mono text-xs shrink-0 justify-end ml-auto">
          
          <div className="relative hidden 2xl:block">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search... Ctrl K"
              className="h-8.5 pl-9 pr-3.5 bg-slate-950/80 border border-white/10 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/80 focus:ring-2 focus:ring-cyan-500/20 w-48 transition-all shadow-inner"
            />
          </div>

          {/* Connected Server Node Dropdown */}
          <button
            onClick={onChangeServerNode}
            className="h-8.5 px-3 bg-slate-900/90 hover:bg-slate-800 text-cyan-300 border border-white/10 hover:border-cyan-500/40 rounded-xl font-bold inline-flex items-center justify-center space-x-2 transition cursor-pointer shadow-md backdrop-blur-md shrink-0"
          >
            <Server className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="truncate max-w-[90px] sm:max-w-[130px] font-sans font-semibold text-xs">{server?.name || 'Server Node'}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          {/* User Profile Avatar Badge */}
          <ThemeToggle compact />

          <button
            onClick={() => onTabChange && onTabChange('profile')}
            title="My profile"
            className="flex items-center space-x-2 pl-1.5 border-l border-white/10 shrink-0 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center font-bold text-onaccent text-[11px] shadow-md ring-2 ring-white/10 shrink-0">
              {(currentUser?.name || currentUser?.fullName || currentUser?.email || 'U').slice(0, 2).toUpperCase()}
            </div>
            <span className="hidden 2xl:inline text-slate-200 font-semibold text-xs tracking-tight shrink-0">
              {currentUser?.name || currentUser?.fullName || currentUser?.email}
            </span>
          </button>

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

      {/* Main All Projects Hub Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        
        {/* Hub Category Switcher: Web Applications vs Self-Hosted Supabase & DBs */}
        <div className="flex items-center space-x-2 bg-slate-900/90 p-1.5 rounded-2xl border border-white/10 shadow-inner font-mono text-xs w-fit">
          <button
            onClick={() => {
              setHubCategory('apps')
              onTabChange && onTabChange('projects')
            }}
            className={`px-4 py-2 rounded-xl font-bold transition flex items-center space-x-2 cursor-pointer ${
              hubCategory === 'apps'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <FolderGit2 className="w-3.5 h-3.5" />
            <span>Web Applications ({projects.length})</span>
          </button>
          <button
            onClick={() => {
              setHubCategory('supabase')
              onTabChange && onTabChange('supabase')
            }}
            className={`px-4 py-2 rounded-xl font-bold transition flex items-center space-x-2 cursor-pointer ${
              hubCategory === 'supabase'
                ? 'bg-gradient-to-r from-emerald-500/20 to-teal-500/20 text-emerald-300 border border-emerald-500/40 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-emerald-400" />
            <span>⚡ Self-Hosted Supabase & DBs</span>
          </button>
        </div>

        {hubCategory === 'supabase' ? (
          <SupabaseProjectsPanel onOpenProjectStudio={onOpenProjectStudio} />
        ) : (
          <>
        
        {/* Workspace Sub-header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center space-x-1.5 text-[11px] font-mono text-cyan-400 font-bold uppercase tracking-widest mb-1">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse"></span>
              <span>{server?.name || 'ESTAGE Workspace'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">All Projects</h1>
            <p className="text-xs text-slate-400 font-mono mt-1">
              {projects.length} project{projects.length !== 1 ? 's' : ''} connected on {server?.ipAddress || 'live server'} — continue where you left off
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full md:w-auto">
            {/* Filter Search Input */}
            <div className="flex-1 md:w-64 md:flex-none">
              <input
                ref={searchRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setSearchQuery('') }}
                placeholder="Name, domain or database…  (Ctrl K)"
                className="w-full px-4 py-2 bg-slate-950 border border-slate-800 rounded-2xl text-xs text-slate-100 placeholder-slate-500 font-mono focus:border-cyan-500 focus:outline-none shadow-inner"
              />
            </div>

            {fullAccess && (
              <button
                onClick={() => setProjectForMcp({ scope: 'server', path: '/', name: server?.name || server?.ipAddress || 'This server' })}
                className="px-4 py-2 bg-slate-950 border border-emerald-500/40 hover:border-emerald-400 text-emerald-200 font-bold text-xs rounded-2xl flex items-center justify-center space-x-2 shrink-0 transition cursor-pointer"
                title="Let Claude Code, Cursor or another AI work on this whole server over MCP"
              >
                <Plug className="w-4 h-4 text-emerald-300" />
                <span>Connect AI to server</span>
              </button>
            )}

            <button
              onClick={() => onTabChange && onTabChange('deployments')}
              className="px-4 py-2 bg-gradient-to-r from-cyan-500 via-indigo-600 to-purple-600 hover:from-cyan-400 hover:to-purple-500 text-onaccent font-extrabold text-xs rounded-2xl shadow-lg flex items-center justify-center space-x-2 shrink-0 transition cursor-pointer"
            >
              <Zap className="w-4 h-4 text-amber-300" />
              <span>+ New Project / 1-Click Deploy</span>
            </button>
          </div>
        </div>

        {/* Credit / Usage Notification Banner (Matching Screenshot) */}
        {showCreditNotice && (
          <div className="bg-slate-950 border border-cyan-500/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl">
            <div className="flex items-center space-x-3 min-w-0">
              <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                <Zap className="w-5 h-5" />
              </div>
              <div className="font-mono text-xs">
                <span className="font-bold text-white block">AI Agent & Server Updates Active</span>
                <span className="text-slate-400">All autonomous tools, live preview, and PM2 auto-updaters ready.</span>
              </div>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
              <button
                onClick={() => onTabChange && onTabChange('billing')}
                className="px-3 py-1 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold font-mono text-xs rounded-xl shadow transition cursor-pointer"
              >
                Top up credits
              </button>
              <button
                onClick={dismissCreditNotice}
                title="Dismiss"
                aria-label="Dismiss"
                className="p-1 text-slate-500 hover:text-white rounded-lg transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Sort & Grid Toggle Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono text-xs pt-2">
          {/* Database Type Filter Tabs */}
          <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-none">
            <button
              onClick={() => setDbFilter('all')}
              className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer ${
                dbFilter === 'all'
                  ? 'bg-slate-800 text-white border border-white/20 shadow-sm'
                  : 'text-slate-400 hover:text-white bg-slate-950/80 border border-white/5'
              }`}
            >
              All Projects ({projects.length})
            </button>
            <button
              onClick={() => setDbFilter('self-hosted')}
              className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                dbFilter === 'self-hosted'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-emerald-300 bg-slate-950/80 border border-white/5'
              }`}
            >
              <Zap className="w-3 h-3 text-emerald-400" />
              <span>⚡ Self-Hosted DB ({selfHostedProjectsCount})</span>
            </button>
            <button
              onClick={() => setDbFilter('cloud')}
              className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer flex items-center space-x-1.5 ${
                dbFilter === 'cloud'
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-indigo-300 bg-slate-950/80 border border-white/5'
              }`}
            >
              <span>☁️ Cloud DB ({cloudProjectsCount})</span>
            </button>
            <button
              onClick={() => setDbFilter('none')}
              className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap cursor-pointer ${
                dbFilter === 'none'
                  ? 'bg-slate-800 text-slate-200 border border-white/20 shadow-sm'
                  : 'text-slate-500 hover:text-slate-300 bg-slate-950/80 border border-white/5'
              }`}
            >
              No DB ({noDbProjectsCount})
            </button>
          </div>

          <div className="flex items-center space-x-3 shrink-0">
          <div className="flex items-center space-x-2">
            <span className="text-slate-500 uppercase text-[10px] font-bold">SORT:</span>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="bg-slate-950 border border-slate-800 text-slate-300 rounded-xl px-3 py-1 focus:outline-none"
            >
              <option value="custom">Custom order</option>
              <option value="name">Project Name</option>
              <option value="recent">Recently Updated</option>
            </select>
          </div>

          <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setViewMode('grid')}
              title="Grid view"
              aria-pressed={viewMode === 'grid'}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                viewMode === 'grid' ? 'bg-slate-800 text-cyan-400' : 'text-slate-500'
              }`}
            >
              <Grid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              title="List view"
              aria-pressed={viewMode === 'list'}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                viewMode === 'list' ? 'bg-slate-800 text-cyan-400' : 'text-slate-500'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
        </div>

        {/* Project Cards Grid View (Exact Estage Screenshot Layout) */}
        {loading ? (
          <div className="h-64 flex flex-col items-center justify-center space-y-3 text-slate-400 font-mono text-xs">
            <RefreshCw className="w-8 h-8 animate-spin text-cyan-400" />
            <p>Loading projects for {server?.name || 'server'}...</p>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="bg-slate-950 border border-slate-800 rounded-3xl p-12 text-center space-y-3 font-mono text-xs text-slate-500">
            <Layers className="w-10 h-10 text-slate-700 mx-auto" />
            <p>{projectsError || (projects.length === 0 ? (sharedWithMe.length ? 'No projects on this server are shared with you. Switch to a server listed under "Shared with you".' : 'No projects on this server yet.') : 'No projects matched your query.')}</p>
            {sharedWithMe.length > 0 && projects.length === 0 && (
              <p className="text-slate-400">Shared with you: {sharedWithMe.map((s) => `${s.projectName} on ${s.serverName} (${s.role})`).join(', ')}</p>
            )}
          </div>
        ) : (
          <div className={viewMode === 'list' ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6'}>
            {filteredProjects.map((proj, idx) => (
              <div
                key={proj.id || idx}
                className="bg-slate-950 border border-slate-800/80 hover:border-cyan-500/70 rounded-3xl overflow-hidden flex flex-col justify-between transition-all duration-300 group shadow-xl hover:shadow-cyan-950/30"
              >
                {/* Top Live Screenshot / Preview Card Header */}
                <div
                  className={`${viewMode === 'list' ? 'hidden' : 'h-44'} bg-gradient-to-br ${getThumbnailStyle(idx)} border-b border-slate-800/80 p-4 relative flex flex-col justify-between group-hover:opacity-95 transition`}
                >
                  {/* Browser Mac Dots */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80"></span>
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80"></span>
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80"></span>
                    </div>
                    <span className="text-[10px] font-mono text-cyan-400 truncate max-w-[160px]">
                      {(getProjectWebsiteUrl(proj) || 'no domain').replace(/^https?:\/\//, '')}
                    </span>
                  </div>

                  {/* Thumbnail Hero Placeholder / Website Branding Preview */}
                  <div className="text-center space-y-1 my-auto">
                    <h5 className="font-black text-white text-base tracking-tight truncate px-2">
                      {proj.name}
                    </h5>
                    <p className="text-[11px] text-cyan-300 font-mono truncate px-4">
                      {proj.type || 'Web App'} • {STATUS_STYLE[proj.status]?.thumb || 'Not running'}
                    </p>
                  </div>

                  {/* Open Studio Overlay Button on Hover */}
                  <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-all duration-200 flex items-center justify-center p-4">
                    <button
                      onClick={() => onOpenProjectStudio(proj)}
                      className="px-5 py-2.5 bg-gradient-to-r from-cyan-500 via-indigo-600 to-purple-600 text-onaccent font-extrabold rounded-2xl font-mono text-xs shadow-xl flex items-center space-x-2 transition transform hover:scale-105 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-onaccent" />
                      <span>Open Project Studio</span>
                    </button>
                  </div>
                </div>

                {/* Card Bottom Metadata & Status Pills */}
                <div className="p-4 space-y-3 font-mono">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-white text-sm truncate min-w-0 flex items-center gap-2">
                      <span>{proj.name}</span>
                    </h4>
                    <div className="flex items-center space-x-1.5 shrink-0">
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border ${
                        proj.access === 'manager' || proj.access === 'viewer'
                          ? 'bg-purple-950 text-purple-300 border-purple-800'
                          : 'bg-slate-900 text-slate-400 border-slate-800'
                      }`}>
                        {ACCESS_LABELS[proj.access] || 'Shared'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border flex items-center gap-1 ${(STATUS_STYLE[proj.status] || STATUS_STYLE.idle).pill}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${(STATUS_STYLE[proj.status] || STATUS_STYLE.idle).dot}`}></span>
                        {(STATUS_STYLE[proj.status] || STATUS_STYLE.idle).label}
                      </span>
                    </div>
                  </div>

                  {proj.dbInfo && (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        title={proj.dbInfo.database ? `${proj.dbInfo.label}: ${proj.dbInfo.database}` : proj.dbInfo.label}
                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase border inline-flex items-center gap-1 min-w-0 ${dbBadgeStyle(proj.dbInfo)}`}
                      >
                        <Database className="w-3 h-3 shrink-0" />
                        <span className="truncate">{proj.dbInfo.label}{proj.dbInfo.database ? ` · ${proj.dbInfo.database}` : ''}</span>
                      </span>
                    </div>
                  )}

                  <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2 border-t border-slate-900 pt-2">
                    {getProjectWebsiteUrl(proj) ? (
                      <a
                        href={getProjectWebsiteUrl(proj)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate min-w-0 text-cyan-400 hover:text-cyan-300 hover:underline inline-flex items-center gap-1"
                      >
                        <span className="truncate">{getProjectWebsiteUrl(proj)}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="truncate min-w-0 text-slate-600">No domain or port</span>
                    )}
                    <span className="text-slate-600 text-[10px] shrink-0" title={proj.updatedAt ? new Date(proj.updatedAt).toLocaleString() : ''}>
                      {proj.updatedAt ? `Updated ${timeAgo(proj.updatedAt)}` : ''}
                    </span>
                  </div>

                  {/* Direct Action Buttons */}
                  <div className="flex items-center space-x-2 pt-1">
                    <button
                      onClick={() => onOpenProjectStudio(proj)}
                      className="flex-1 py-2 bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-slate-800 hover:border-cyan-500/50 rounded-xl font-extrabold text-xs flex items-center justify-center space-x-1.5 transition cursor-pointer"
                    >
                      <Code className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Open Dedicated Studio</span>
                    </button>

                    {canManageProject(proj) && (
                      <button
                        onClick={() => setProjectForMcp(proj)}
                        title="Connect Claude or another AI to this project (MCP server)"
                        className="p-2 bg-emerald-950/80 hover:bg-emerald-900/90 text-emerald-300 border border-emerald-800 rounded-xl text-xs transition cursor-pointer"
                      >
                        <Plug className="w-4 h-4 text-emerald-300" />
                      </button>
                    )}

                    {canManageProject(proj) && !proj.dbInfo?.isSelfHosted && (
                      <button
                        onClick={() => setProjectForSelfHostDb(proj)}
                        title="Self-host a database or Supabase stack for this project on this server"
                        className="p-2 bg-teal-950/80 hover:bg-teal-900/90 text-teal-300 border border-teal-800 rounded-xl text-xs transition cursor-pointer"
                      >
                        <Database className="w-4 h-4 text-teal-300" />
                      </button>
                    )}

                    {canShareProject(proj) && (
                      <button
                        onClick={() => setProjectToExport(proj)}
                        title="Export this project's database, with or without data"
                        className="p-2 bg-cyan-950/80 hover:bg-cyan-900/90 text-cyan-300 border border-cyan-800 rounded-xl text-xs transition cursor-pointer"
                      >
                        <Download className="w-4 h-4 text-cyan-300" />
                      </button>
                    )}

                    {canShareProject(proj) && (
                      <button
                        onClick={() => setProjectToShare(proj)}
                        title="Share this project with a team member"
                        className="p-2 bg-purple-950/80 hover:bg-purple-900/90 text-purple-300 border border-purple-800 rounded-xl text-xs transition cursor-pointer"
                      >
                        <Users className="w-4 h-4 text-purple-300" />
                      </button>
                    )}

                    {canShareProject(proj) && (
                      <button
                        onClick={() => setProjectToDelete(proj)}
                        title="Delete Project & Clear All Files, Database, PM2 and Email"
                        className="p-2 bg-rose-950/80 hover:bg-rose-900/90 text-rose-300 border border-rose-800 rounded-xl text-xs transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4 text-rose-400" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

                </>
        )}
      </main>

      <SelfHostDatabaseModal
        project={projectForSelfHostDb}
        isOpen={Boolean(projectForSelfHostDb)}
        canManageStacks={canShareProject(projectForSelfHostDb)}
        onClose={() => setProjectForSelfHostDb(null)}
        onSuccess={() => fetchProjects()}
      />

      {projectToExport && <ExportDatabaseModal project={projectToExport} onClose={() => setProjectToExport(null)} />}
      <ShareProjectModal project={projectToShare} onClose={() => setProjectToShare(null)} />
      <McpAccessModal project={projectForMcp} onClose={() => setProjectForMcp(null)} />

      <DeleteProjectModal
        isOpen={Boolean(projectToDelete)}
        project={projectToDelete}
        onClose={() => setProjectToDelete(null)}
        onSuccess={() => {
          fetchProjects()
          setProjectToDelete(null)
        }}
      />
    </div>
  )
}
