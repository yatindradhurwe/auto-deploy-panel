import React, { useState, useEffect, useRef } from 'react'
import {
  ArrowLeft, ExternalLink, RefreshCw, Send, Sparkles, Bot, Code, Globe,
  Smartphone, Monitor, Play, CheckCircle2, ShieldAlert, Cpu, Database, Key,
  Activity, Layers, FileCode, Plus, Check, CheckCheck, Upload, GitCommit,
  Terminal, ChevronRight, X, AlertCircle, Eye, Sliders, Shield, Zap, FolderGit2, Trash2, Settings, MoreHorizontal, TerminalSquare
} from 'lucide-react'
import CodeStudio from './CodeStudio'
import ProjectAgentPanel from './ProjectAgentPanel'
import DatabaseManager from './DatabaseManager'
import EnvManager from './EnvManager'
import LogsTelemetryManager from './LogsTelemetryManager'
import GitSyncWorkspace from './GitSyncWorkspace'
import DeleteProjectModal from './DeleteProjectModal'
import ProjectSettingsModal from './ProjectSettingsModal'
import { useAuth } from '../store/AuthContext'
import { useServers } from '../store/ServersContext'
import ThemeToggle from './ThemeToggle'
import { Menu, MenuDivider, MenuItem } from './shell/Menu'
import SshConsole from './SshConsole'

const CANVAS_TABS = [
  { id: 'preview', label: 'Preview', icon: Globe },
  { id: 'code', label: 'Code', icon: Code },
  { id: 'database', label: 'Database', icon: Database },
  { id: 'env', label: 'Environment', icon: Key },
  { id: 'logs', label: 'Logs', icon: Activity },
  { id: 'git', label: 'Git', icon: FolderGit2 },
  { id: 'ssh', label: 'SSH', icon: TerminalSquare }
]

export default function ProjectDedicatedStudio({ project, onBackToDashboard }) {
  const { token: jwtToken } = useAuth()
  const { activeServer } = useServers()
  const [activeCanvasTab, setActiveCanvasTab] = useState('preview') // 'preview' | 'code' | 'database' | 'env' | 'logs' | 'git' | 'ssh'
  // The console stays mounted (and connected) after its first visit, so switching tabs keeps the shell
  const [sshOpened, setSshOpened] = useState(false)
  useEffect(() => { if (activeCanvasTab === 'ssh') setSshOpened(true) }, [activeCanvasTab])
  const [deviceMode, setDeviceMode] = useState('desktop') // 'desktop' | 'mobile'
  const [showSettingsModal, setShowSettingsModal] = useState(false)

  // AI Agent Left Panel State
  const [sidebarHidden, setSidebarHidden] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768)
  const [errorMsg, setErrorMsg] = useState(null)

  // Server Update / Deployment Status
  const [publishing, setPublishing] = useState(false)
  const [publishSuccessMsg, setPublishSuccessMsg] = useState(null)
  const [iframeKey, setIframeKey] = useState(1)
  const [showDeleteModal, setShowDeleteModal] = useState(false)

  const getEffectiveToken = () => {
    return jwtToken
  }

  // null = choose automatically from the preview check, true/false = the user's choice
  const [proxyChoice, setProxyChoice] = useState(null)
  const [previewInfo, setPreviewInfo] = useState(null) // result of /api/studio/preview-check
  const [previewLoading, setPreviewLoading] = useState(false)
  const previewServerId = project?.serverId || activeServer?.id || ''

  // Determine Live Web URL for Preview (null when the project has no domain and no port)
  const getDirectPreviewUrl = () => {
    if (!project) return null

    // 1. Explicit domain property on project
    if (project.domain && project.domain.trim()) {
      let dom = project.domain.trim()
      dom = dom.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '')
      if (dom) return `https://${dom}`
    }

    const cleanName = (project.repoName || project.name || '').toLowerCase()

    // 2. Known project domain mappings (Exact matches only)
    if (cleanName === 'auto-deploy-panel' || cleanName === 'autodeploy') {
      return 'https://automate-deployment.yjtechnosoft.com'
    }
    if (cleanName === 'tip-crm' || cleanName === 'crm-export') {
      return 'https://tip-crm.yjtechnosoft.com'
    }
    if (cleanName === 'litigation') {
      return 'https://litigation.yjtechnosoft.com'
    }

    // 3. Direct server IP and port fallback
    const port = project.backendPort || project.port
    const host = activeServer ? (activeServer.ipAddress || activeServer.host) : null
    if (!port || !host) return null
    return `http://${host}:${port}`
  }

  const directUrl = getDirectPreviewUrl()

  // Ask the panel where the URL ends up and whether it can be framed directly
  useEffect(() => {
    if (activeCanvasTab !== 'preview' || !directUrl) return
    let cancelled = false
    setPreviewLoading(true)
    const token = getEffectiveToken()
    fetch(`/api/studio/preview-check?url=${encodeURIComponent(directUrl)}&serverId=${encodeURIComponent(previewServerId)}`, {
      headers: { 'Authorization': token ? `Bearer ${token}` : '' }
    })
      .then((r) => r.json())
      .then((data) => { if (!cancelled) setPreviewInfo(data) })
      .catch(() => { if (!cancelled) setPreviewInfo(null) })
      .finally(() => { if (!cancelled) setPreviewLoading(false) })
    return () => { cancelled = true }
  }, [directUrl, previewServerId, iframeKey, activeCanvasTab === 'preview'])

  // Plain-http sites can't be framed on the https panel, nor can sites that forbid framing
  const mixedContent = typeof window !== 'undefined' && window.location.protocol === 'https:' && /^http:/i.test(directUrl || '')
  const autoProxy = mixedContent || (previewInfo?.reachable && !previewInfo.embeddable)
  const useProxy = proxyChoice ?? !!autoProxy

  const getIframeSrc = () => {
    if (useProxy) {
      const tok = getEffectiveToken()
      return `/api/studio/preview-proxy?url=${encodeURIComponent(directUrl)}&serverId=${encodeURIComponent(previewServerId)}&token=${encodeURIComponent(tok)}`
    }
    return previewInfo?.finalUrl && previewInfo.embeddable ? previewInfo.finalUrl : directUrl
  }

  // One-Click Server Publish & Deploy Update
  const handlePublishServerUpdate = async () => {
    setPublishing(true)
    setPublishSuccessMsg(null)
    setErrorMsg(null)
    const token = getEffectiveToken()

    try {
      const res = await fetch('/api/studio/git/pull-and-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': token ? `Bearer ${token}` : ''
        },
        body: JSON.stringify({
          appName: project.repoName || project.name,
          projectPath: project.path,
          host: activeServer ? (activeServer.ipAddress || activeServer.host) : '187.127.165.128',
          branch: project.branch || undefined
        })
      })
      const data = await res.json()
      if (data.success) {
        setPublishSuccessMsg(`🎉 Successfully published updates to live server! PM2 reloaded.`)
        setIframeKey((k) => k + 1)
      } else {
        setErrorMsg(`Publish failed: ${data.error}`)
      }
    } catch (e) {
      setErrorMsg(`Server update error: ${e.message}`)
    } finally {
      setPublishing(false)
    }
  }

  const safeText = (val) => {
    if (val === null || val === undefined) return ''
    if (typeof val === 'object') {
      if (val.text) return String(val.text)
      if (val.message) return String(val.message)
      if (val.data && Array.isArray(val.data)) return String(val.data)
      return JSON.stringify(val)
    }
    return String(val)
  }

  return (
    <div className="bg-slate-950 text-slate-100 flex flex-col font-sans overflow-hidden" style={{ height: 'calc(100dvh - var(--shell-top, 0px))' }}>
      <header className="shrink-0 z-30 border-b border-slate-800 bg-slate-950 px-2 sm:px-4 flex flex-wrap items-center gap-x-3 xl:h-14">
        <div className="h-14 flex items-center gap-2 min-w-0 flex-1 xl:flex-none xl:max-w-[17rem]">
          <button type="button" onClick={onBackToDashboard} aria-label="Back to projects" title="Back to projects" className="btn-icon"><ArrowLeft className="w-[18px] h-[18px]" /></button>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-white tracking-tight truncate">{project?.name || 'Selected project'}</h1>
            <p title={activeServer?.ipAddress || ''} className="text-xs text-slate-500 truncate">{project?.type || 'Web app'} on {project?.serverName || activeServer?.name || 'this server'}</p>
          </div>
        </div>

        <nav aria-label="Project tools" className="order-last xl:order-none w-full xl:w-auto xl:flex-1 min-w-0 -mx-2 sm:-mx-4 xl:mx-0 px-2 sm:px-4 xl:px-0 pb-2 xl:pb-0 flex items-center xl:justify-center gap-0.5 overflow-x-auto no-scrollbar">
          {CANVAS_TABS.map(({ id, label, icon: Icon }) => {
            const active = activeCanvasTab === id
            return (
              <button key={id} type="button" aria-current={active ? 'page' : undefined} onClick={() => setActiveCanvasTab(id)} className={`h-9 px-3 rounded-lg inline-flex items-center gap-2 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${active ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'}`}>
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-400' : ''}`} />{label}
              </button>
            )
          })}
        </nav>

        <div className="h-14 flex items-center gap-1 shrink-0 ml-auto">
          {activeCanvasTab === 'preview' && (
            <>
              <button type="button" onClick={() => setDeviceMode(deviceMode === 'mobile' ? 'desktop' : 'mobile')} aria-pressed={deviceMode === 'mobile'} aria-label="Phone-size preview" title={deviceMode === 'mobile' ? 'Show desktop size' : 'Show phone size (375px)'} className={`btn-icon !hidden sm:!inline-flex ${deviceMode === 'mobile' ? '!bg-slate-800 !text-cyan-400' : ''}`}>
                <Smartphone className="w-[18px] h-[18px]" />
              </button>
              <button type="button" onClick={() => setIframeKey((k) => k + 1)} title="Refresh live preview" aria-label="Refresh live preview" className="btn-icon"><RefreshCw className="w-[18px] h-[18px]" /></button>
            </>
          )}
          <a href={directUrl || undefined} target="_blank" rel="noreferrer" aria-disabled={!directUrl} title="Open live website" aria-label="Open live website" className="btn-icon !hidden sm:!inline-flex aria-disabled:opacity-40 aria-disabled:pointer-events-none"><ExternalLink className="w-[18px] h-[18px]" /></a>
          <ThemeToggle compact className="!hidden sm:!inline-flex" />
          <Menu trigger={(props) => <button {...props} aria-label="Project actions" className="btn-icon"><MoreHorizontal className="w-[18px] h-[18px]" /></button>}>
            {(close) => (
              <>
                <MenuItem icon={Settings} onClick={() => { close(); setShowSettingsModal(true) }}>Project settings</MenuItem>
                {directUrl && <MenuItem icon={ExternalLink} href={directUrl} target="_blank" rel="noreferrer" onClick={close}>Open live website</MenuItem>}
                <div className="sm:hidden px-1 py-1.5"><ThemeToggle className="w-full justify-between" /></div>
                <MenuDivider />
                <MenuItem icon={Trash2} danger title="Deletes the project's files, database, PM2 process and email" onClick={() => { close(); setShowDeleteModal(true) }}>Delete project</MenuItem>
              </>
            )}
          </Menu>
          <button type="button" onClick={handlePublishServerUpdate} disabled={publishing} className="btn btn-primary !h-9 !px-3 sm:!px-4 ml-1">
            {publishing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            <span className="hidden xs:inline">{publishing ? 'Publishing…' : 'Publish'}</span>
          </button>
        </div>
      </header>

      {/* Main Studio Body (Split into Left AI Assistant & Center Canvas) */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        
        {/* Left AI Assistant Panel */}
        <aside
          className={`${
            sidebarHidden ? 'w-0 border-r-0' : 'w-[85vw] max-w-[20rem] md:w-96 md:max-w-none border-r border-white/10'
          } bg-slate-950 transition-all duration-300 flex flex-col z-20 shrink-0 absolute md:relative inset-y-0 left-0 overflow-hidden`}
        >
          {/* AI Sidebar Header */}
          <div className="p-3.5 border-b border-slate-800 bg-slate-950 flex items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center space-x-2 min-w-0">
              <div className="p-1.5 rounded-lg bg-accent text-onaccent font-bold">
                <Bot className="w-4 h-4" />
              </div>
              <span className="font-semibold text-white whitespace-nowrap">AI Assistant</span>
            </div>

            <span className="text-[11px] text-slate-500 font-bold hidden sm:inline truncate">Claude · ChatGPT · Gemini</span>

            <button
              onClick={() => setSidebarHidden(true)}
              title="Hide AI Assistant"
              className="p-1 text-slate-400 hover:text-white rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <ProjectAgentPanel
            projectPath={project?.path}
            projectName={project?.name}
            onFilesChanged={() => setIframeKey((k) => k + 1)}
          />
        </aside>

        {/* Mobile: tap outside the open agent panel to close it */}
        {!sidebarHidden && (
          <div
            className="md:hidden absolute inset-0 z-10 bg-slate-950/60 backdrop-blur-sm"
            onClick={() => setSidebarHidden(true)}
          />
        )}

        {/* Collapsed agent rail (keeps the reopen button from covering the canvas) */}
        {sidebarHidden && (
          <div className="w-11 shrink-0 border-r border-white/10 bg-slate-950 flex flex-col items-center py-2">
            <button
              onClick={() => setSidebarHidden(false)}
              title="Open AI Assistant"
              className="h-8.5 w-8.5 bg-slate-900 border border-slate-800 text-cyan-400 rounded-xl shadow-lg hover:bg-slate-800 transition cursor-pointer inline-flex items-center justify-center"
            >
              <Bot className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Center Main Workspace Canvas Area */}
        <main className="flex-1 min-w-0 bg-slate-950 flex flex-col relative overflow-hidden">

          {/* Publish result banners (visible whether or not the agent panel is open) */}
          {(errorMsg || publishSuccessMsg) && (
            <div className={`px-3 py-2 border-b font-mono text-[11px] flex items-start gap-2 shrink-0 ${
              errorMsg ? 'bg-rose-950/80 border-rose-500/40 text-rose-300' : 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300'
            }`}>
              {errorMsg
                ? <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                : <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />}
              <div className="flex-1 min-w-0 break-words">{safeText(errorMsg || publishSuccessMsg)}</div>
              <button
                onClick={() => { setErrorMsg(null); setPublishSuccessMsg(null) }}
                title="Dismiss"
                className="p-0.5 rounded hover:bg-white/10 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          
          {/* Mode 1: Live Interactive Preview */}
          {activeCanvasTab === 'preview' && (
            <div className="flex-1 min-h-0 flex items-center justify-center p-2 sm:p-4 overflow-auto bg-slate-950/60">
              <div
                className={`transition-all duration-300 bg-slate-900 rounded-2xl border border-slate-800 shadow-2xl overflow-hidden flex flex-col ${
                  deviceMode === 'mobile' ? 'w-[375px] max-w-full h-[667px] max-h-full' : 'w-full h-full'
                }`}
              >
                {/* Frame Header Address Bar */}
                <div className="h-9 bg-slate-950 border-b border-slate-800 px-3 flex items-center gap-2 text-[11px] text-slate-400 shrink-0">
                  <div className="hidden sm:flex items-center space-x-1.5 shrink-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80"></span>
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80"></span>
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80"></span>
                  </div>

                  <div className="flex-1 min-w-0 flex items-center justify-center gap-2">
                    <div className="min-w-0 max-w-md bg-slate-900 px-3 py-0.5 rounded-full border border-slate-800 text-cyan-400 font-bold flex items-center gap-1 text-[11px]">
                      <Globe className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span className="truncate" title={previewInfo?.finalUrl || directUrl || ''}>{previewInfo?.finalUrl || directUrl || 'No URL'}</span>
                    </div>

                    {directUrl && (
                      <button
                        onClick={() => setProxyChoice(!useProxy)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border transition whitespace-nowrap shrink-0 ${
                          useProxy ? 'bg-cyan-950 text-cyan-300 border-cyan-800' : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                        title={proxyChoice === null ? 'Chosen automatically. Click to switch between the proxy and the direct URL.' : 'Switch between the proxy and the direct URL'}
                      >
                        {useProxy ? 'Proxy' : 'Direct'}{proxyChoice === null ? ' · auto' : ''}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center space-x-2 shrink-0">
                    {directUrl && (
                      <a
                        href={directUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-slate-400 hover:text-cyan-300 flex items-center gap-0.5 whitespace-nowrap"
                      >
                        <span>Open ↗</span>
                      </a>
                    )}
                    <span className="text-[11px] uppercase font-bold text-slate-500 hidden md:inline">{deviceMode}</span>
                  </div>
                </div>

                {/* Why the preview is proxied, or why it may not load */}
                {directUrl && !previewLoading && previewInfo && (!previewInfo.reachable || (useProxy && previewInfo.blockReason)) && (
                  <div className={`px-3 py-1.5 border-b text-[11px] font-mono flex items-center gap-1.5 shrink-0 ${
                    previewInfo.reachable ? 'bg-amber-950/40 border-amber-900/50 text-amber-300' : 'bg-rose-950/40 border-rose-900/50 text-rose-300'
                  }`}>
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="min-w-0 truncate" title={previewInfo.reachable ? previewInfo.blockReason : previewInfo.error}>
                      {previewInfo.reachable
                        ? `${previewInfo.blockReason}, so it is shown through the panel proxy. Some scripts may not run here; use Open ↗ for the full site.`
                        : `The site did not respond: ${previewInfo.error}`}
                    </span>
                  </div>
                )}

                {/* Interactive Preview Frame */}
                {directUrl && previewLoading && !previewInfo && proxyChoice === null ? (
                  <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
                    <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" /> Checking the site...
                  </div>
                ) : directUrl ? (
                  <iframe
                    key={`${iframeKey}-${useProxy ? 'proxy' : 'direct'}`}
                    src={getIframeSrc()}
                    title="Project Live Preview"
                    className="flex-1 w-full h-full border-0 bg-onaccent"
                  />
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
                    <Globe className="w-8 h-8 text-slate-600" />
                    <p className="text-sm font-bold text-slate-200">No preview URL for this project</p>
                    <p className="text-xs text-slate-400 max-w-sm">
                      It has no domain and no app port yet. Add a domain in Project settings, or set PORT in its .env, to see it here.
                    </p>
                    <button
                      onClick={() => setShowSettingsModal(true)}
                      className="mt-1 h-8 px-3 bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-white/10 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" /> Project settings
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Mode 2: Code Studio IDE Editor */}
          {activeCanvasTab === 'code' && (
            <div className="flex-1 h-full overflow-hidden">
              <CodeStudio
                initialProject={project?.repoName || project?.name || project?.path}
              />
            </div>
          )}

          {/* Mode 3: Database Manager (Scoped to Project) */}
          {activeCanvasTab === 'database' && (
            <div className="flex-1 h-full overflow-auto p-4">
              <DatabaseManager
                project={project}
              />
            </div>
          )}

          {/* Mode 4: Environment Manager (Scoped to Project) */}
          {activeCanvasTab === 'env' && (
            <div className="flex-1 h-full overflow-auto p-4">
              <EnvManager
                project={project}
                initialProject={project?.repoName || project?.name || project?.path}
              />
            </div>
          )}

          {/* Mode 5: PM2 Logs & Telemetry (Scoped to Project) */}
          {activeCanvasTab === 'logs' && (
            <div className="flex-1 h-full overflow-auto p-4">
              <LogsTelemetryManager
                project={project}
                initialApp={project?.repoName || project?.name}
              />
            </div>
          )}

          {/* Mode 6: Git Pull & Push Sync Center */}
          {activeCanvasTab === 'git' && (
            <div className="flex-1 h-full overflow-auto p-4">
              <GitSyncWorkspace
                project={project}
              />
            </div>
          )}

          {/* Mode 7: Interactive SSH console, starting in the project folder */}
          {sshOpened && (
            <div className={`flex-1 h-full p-4 flex flex-col ${activeCanvasTab === 'ssh' ? '' : 'hidden'}`}>
              <SshConsole
                title={`SSH · ${project?.name || project?.repoName || 'project'}`}
                projectPath={project?.path || project?.repoName || project?.name}
                serverId={project?.serverId || ''}
                className="flex-1"
              />
            </div>
          )}

        </main>
      </div>

      <DeleteProjectModal
        isOpen={showDeleteModal}
        project={project}
        onClose={() => setShowDeleteModal(false)}
        onSuccess={() => onBackToDashboard && onBackToDashboard()}
      />

      <ProjectSettingsModal
        isOpen={showSettingsModal}
        project={project}
        onClose={() => setShowSettingsModal(false)}
      />
    </div>
  )
}
