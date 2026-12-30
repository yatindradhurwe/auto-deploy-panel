import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  Layers, Search, LayoutGrid, List, ExternalLink, Rocket, Code, RefreshCw, Trash2, Download, Users, Plug, Database, MoreHorizontal
} from 'lucide-react'
import DeleteProjectModal from './DeleteProjectModal'
import ShareProjectModal from './ShareProjectModal'
import McpAccessModal from './McpAccessModal'
import { useProjects, canShareProject, canManageProject, ACCESS_LABELS } from '../store/ProjectsContext'
import SelfHostDatabaseModal from './SelfHostDatabaseModal'
import ExportDatabaseModal from './ExportDatabaseModal'
import { PageHeader } from './shell/PanelShell'
import { Menu, MenuDivider, MenuItem } from './shell/Menu'

const STATUS_STYLE = {
  active: { label: 'Live', text: 'text-emerald-300', dot: 'bg-emerald-400' },
  stopped: { label: 'Stopped', text: 'text-rose-300', dot: 'bg-rose-400' },
  idle: { label: 'No process', text: 'text-slate-400', dot: 'bg-slate-500' }
}

const TILE_TONES = ['bg-cyan-500/15 text-cyan-300', 'bg-emerald-500/15 text-emerald-300', 'bg-amber-500/15 text-amber-300', 'bg-rose-500/15 text-rose-300', 'bg-purple-500/15 text-purple-300', 'bg-teal-500/15 text-teal-300']
const tileTone = (name = '') => TILE_TONES[[...String(name)].reduce((n, c) => n + c.charCodeAt(0), 0) % TILE_TONES.length]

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

export default function AllProjectsHub({ server, onOpenProjectStudio, onTabChange }) {
  // Projects on the selected server, with the caller's access to each (projects store)
  const { projects, loading, error: projectsError, refresh: fetchProjects, sharedWithMe, fullAccess } = useProjects()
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

  const liveCount = projects.filter((p) => p.status === 'active').length
  const filters = [
    ['all', 'All', projects.length],
    ['self-hosted', 'Self-hosted DB', selfHostedProjectsCount],
    ['cloud', 'Cloud DB', cloudProjectsCount],
    ['none', 'No DB', noDbProjectsCount]
  ]

  return (
    <div>
      <PageHeader
        title="Projects"
        description={loading && projects.length === 0
          ? `Loading projects on ${server?.name || 'this server'}`
          : `${projects.length} project${projects.length === 1 ? '' : 's'} on ${server?.name || 'this server'}, ${liveCount} live`}
        actions={<>
          {fullAccess && (
            <button
              type="button"
              onClick={() => setProjectForMcp({ scope: 'server', path: '/', name: server?.name || server?.ipAddress || 'This server' })}
              className="btn btn-secondary flex-1 sm:flex-none"
              title="Let Claude Code, Cursor or another AI work on this whole server over MCP"
            >
              <Plug className="w-4 h-4 text-slate-400" />Connect AI
            </button>
          )}
          <button type="button" onClick={() => onTabChange('deployments')} className="btn btn-primary flex-1 sm:flex-none">
            <Rocket className="w-4 h-4" />New project
          </button>
        </>}
      />

      <div className="flex flex-col md:flex-row md:flex-wrap lg:flex-nowrap md:items-center gap-3 mb-5">
        <div className="relative w-full lg:w-72 lg:shrink-0">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search projects"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setSearchQuery('') }}
            placeholder="Search projects"
            className="peer w-full h-10 pl-9 pr-3 lg:pr-16 bg-slate-900 border border-slate-700 rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
          />
          <kbd className="hidden lg:block peer-focus:hidden absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md border border-slate-700 text-[11px] text-slate-500 pointer-events-none">Ctrl K</kbd>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0" role="group" aria-label="Filter by database">
          {filters.map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              aria-pressed={dbFilter === id}
              onClick={() => setDbFilter(id)}
              className={`h-9 px-3 rounded-lg text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${dbFilter === id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'}`}
            >
              {label} <span className="ml-1 text-slate-500 tabular-nums">{count}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 md:ml-auto">
          <select
            aria-label="Sort projects"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
            className="flex-1 sm:flex-none h-10 bg-slate-900 border border-slate-700 text-slate-200 text-[13px] rounded-xl px-3 focus:outline-none focus:border-cyan-500 cursor-pointer"
          >
            <option value="custom">Running first</option>
            <option value="name">Name</option>
            <option value="recent">Recently updated</option>
          </select>
          <div className="flex items-center p-1 h-10 rounded-xl border border-slate-700 bg-slate-900">
            {[['grid', 'Grid view', LayoutGrid], ['list', 'List view', List]].map(([id, label, Icon]) => (
              <button key={id} type="button" title={label} aria-label={label} aria-pressed={viewMode === id} onClick={() => setViewMode(id)} className={`w-9 h-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${viewMode === id ? 'bg-slate-800 text-white' : 'text-slate-500 hover:text-white'}`}>
                <Icon className="w-4 h-4" />
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="h-64 flex flex-col items-center justify-center gap-3 text-slate-400 text-sm">
          <RefreshCw className="w-6 h-6 animate-spin text-cyan-400" />
          <p>Loading projects for {server?.name || 'server'}…</p>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="panel-card px-6 py-14 text-center space-y-3 text-sm text-slate-400">
          <Layers className="w-9 h-9 text-slate-600 mx-auto" />
          <p>{projectsError || (projects.length === 0 ? (sharedWithMe.length ? 'No projects on this server are shared with you. Switch to a server listed under "Shared with you".' : 'No projects on this server yet.') : 'No projects match your search.')}</p>
          {sharedWithMe.length > 0 && projects.length === 0 && (
            <p>Shared with you: {sharedWithMe.map((s) => `${s.projectName} on ${s.serverName} (${s.role})`).join(', ')}</p>
          )}
        </div>
      ) : (
        <div className={viewMode === 'list' ? 'panel-card divide-y divide-slate-800' : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4'}>
          {filteredProjects.map((proj, idx) => (
            <ProjectCard
              key={proj.id || idx}
              proj={proj}
              list={viewMode === 'list'}
              url={getProjectWebsiteUrl(proj)}
              onOpen={() => onOpenProjectStudio(proj)}
              onMcp={() => setProjectForMcp(proj)}
              onSelfHost={() => setProjectForSelfHostDb(proj)}
              onExport={() => setProjectToExport(proj)}
              onShare={() => setProjectToShare(proj)}
              onDelete={() => setProjectToDelete(proj)}
            />
          ))}
        </div>
      )}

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

function ProjectCard({ proj, list, url, onOpen, onMcp, onSelfHost, onExport, onShare, onDelete }) {
  const status = STATUS_STYLE[proj.status] || STATUS_STYLE.idle
  const manage = canManageProject(proj)
  const own = canShareProject(proj)
  const shared = proj.access === 'manager' || proj.access === 'viewer'
  const db = proj.dbInfo && proj.dbInfo.type !== 'none' ? `${proj.dbInfo.label}${proj.dbInfo.database ? ` · ${proj.dbInfo.database}` : ''}` : 'No database'
  const updated = proj.updatedAt ? timeAgo(proj.updatedAt) : ''

  const link = url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 max-w-full text-[13px] text-slate-400 hover:text-cyan-300">
      <span className="truncate">{url.replace(/^https?:\/\//, '')}</span><ExternalLink className="w-3 h-3 shrink-0" />
    </a>
  ) : <span className="text-[13px] text-slate-500">No domain or port</span>

  const statusPill = (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${status.text}`}>
      <span className={`w-2 h-2 rounded-full ${status.dot}`} />{status.label}
    </span>
  )

  const menu = (manage || own) && (
    <Menu trigger={(props) => (
      <button {...props} aria-label={`More actions for ${proj.name}`} className="btn-icon"><MoreHorizontal className="w-[18px] h-[18px]" /></button>
    )}>
      {(close) => {
        const run = (fn) => () => { close(); fn() }
        return (
          <>
            {manage && <MenuItem icon={Plug} title="Connect Claude or another AI to this project (MCP server)" onClick={run(onMcp)}>Connect AI (MCP)</MenuItem>}
            {manage && !proj.dbInfo?.isSelfHosted && <MenuItem icon={Database} title="Self-host a database or Supabase stack for this project on this server" onClick={run(onSelfHost)}>Self-host database</MenuItem>}
            {own && <MenuItem icon={Download} title="Export this project's database, with or without data" onClick={run(onExport)}>Export database</MenuItem>}
            {own && <MenuItem icon={Users} title="Share this project with a team member" onClick={run(onShare)}>Share project</MenuItem>}
            {own && <><MenuDivider /><MenuItem icon={Trash2} danger title="Deletes the project's files, database, PM2 process and email" onClick={run(onDelete)}>Delete project</MenuItem></>}
          </>
        )
      }}
    </Menu>
  )

  const tile = <span aria-hidden="true" className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-[15px] font-semibold uppercase shrink-0 ${tileTone(proj.name)}`}>{(proj.name || '?')[0]}</span>
  const title = (
    <h2 className="text-[15px] font-semibold text-white tracking-tight truncate">
      <button type="button" onClick={onOpen} className="max-w-full truncate align-bottom hover:text-cyan-300 cursor-pointer">{proj.name}</button>
    </h2>
  )

  if (list) {
    return (
      <div className="px-3 sm:px-4 py-3 flex items-center gap-3">
        {tile}
        <div className="flex-1 min-w-0">{title}{link}</div>
        <span className="hidden lg:block w-56 truncate text-xs text-slate-400" title={db}>{db}</span>
        <span className="hidden xl:block w-20 text-xs text-slate-500">{updated}</span>
        <span className="sm:w-24">{statusPill}</span>
        <button type="button" onClick={onOpen} className="hidden sm:inline-flex btn btn-secondary !h-9 !px-3">Open</button>
        {menu}
      </div>
    )
  }

  return (
    <article className="panel-card p-4 flex flex-col gap-4 transition-colors hover:border-slate-600">
      <div className="flex items-start gap-3">
        {tile}
        <div className="flex-1 min-w-0">{title}{link}</div>
        {statusPill}
      </div>
      <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-slate-500">Type</dt><dd className="text-slate-300 truncate">{proj.type || 'Web app'}{shared && <span className="ml-2 text-purple-300">{ACCESS_LABELS[proj.access]}</span>}</dd>
        <dt className="text-slate-500">Database</dt><dd className="text-slate-300 truncate" title={db}>{db}</dd>
        <dt className="text-slate-500">Updated</dt><dd className="text-slate-300 truncate" title={proj.updatedAt ? new Date(proj.updatedAt).toLocaleString() : ''}>{updated || 'Unknown'}</dd>
      </dl>
      <div className="mt-auto flex items-center gap-2">
        <button type="button" onClick={onOpen} className="btn btn-secondary flex-1"><Code className="w-4 h-4 text-slate-400" />Open studio</button>
        {menu}
      </div>
    </article>
  )
}
