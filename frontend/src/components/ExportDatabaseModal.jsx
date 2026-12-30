import React, { useState, useEffect } from 'react'
import { Download, RefreshCw, X, Database, Table, CheckCircle2, AlertTriangle } from 'lucide-react'
import { useAuth } from '../store/AuthContext'
import { useServers } from '../store/ServersContext'

const ENGINE_LABELS = { postgresql: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite', mongodb: 'MongoDB' }

const MODES = [
  { schemaOnly: false, icon: Database, title: 'With data', sub: 'Schema and every row. Use it for backups or to move the project.' },
  { schemaOnly: true, icon: Table, title: 'Without data', sub: 'Schema only: tables, views, indexes, routines and triggers.' }
]

/** The databases a project uses; a self-hosted Supabase stack is matched by its database name. */
function projectDatabases(discovery, project) {
  const all = [...(discovery.projects || []).flatMap(p => p.databases), ...(discovery.unassigned || [])]
  const own = (discovery.projects || []).find(p => p.path === project.path)?.databases || []
  const stackDb = project.dbInfo?.stackApp
    ? all.filter(d => d.engine === 'postgresql' && !d.external && d.database === project.dbInfo.database)
    : []
  return [...new Map([...stackDb, ...own].map(d => [d.id, d])).values()].filter(d => ENGINE_LABELS[d.engine])
}

/**
 * Downloads a database dump, with or without data. Pass `project` to choose among the project's
 * databases, or `database` ({ id, engine, database }) for one known database.
 */
export default function ExportDatabaseModal({ project = null, database = null, onClose }) {
  const { token } = useAuth()
  const { activeServer } = useServers()
  const [databases, setDatabases] = useState(database ? [database] : null) // null = loading
  const [selectedId, setSelectedId] = useState(database?.id || '')
  const [schemaOnly, setSchemaOnly] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  const post = async (endpoint, body = {}) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Server-Id': activeServer?.id || '' },
      body: JSON.stringify({ serverId: activeServer?.id, ...body })
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.error || (res.status === 504 ? 'The export took too long and the request timed out.' : `Request failed (${res.status})`))
    }
    return res
  }

  useEffect(() => {
    if (database) return
    let cancelled = false
    post('/api/studio/databases')
      .then(res => res.json())
      .then(data => {
        if (cancelled) return
        const list = projectDatabases(data, project)
        setDatabases(list)
        setSelectedId(list[0]?.id || '')
      })
      .catch(e => { if (!cancelled) { setDatabases([]); setError(e.message) } })
    return () => { cancelled = true }
  }, [])

  const selected = (databases || []).find(d => d.id === selectedId) || null
  const isMongo = selected?.engine === 'mongodb'
  const withoutData = schemaOnly && !isMongo

  const handleExport = async () => {
    setExporting(true)
    setError(null)
    setDone(null)
    try {
      const res = await post('/api/studio/databases/export', { connectionId: selected.id, schemaOnly: withoutData })
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="?([^";]+)"?/)?.[1] || `${selected.database}${withoutData ? '-schema' : ''}.sql.gz`
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDone(name)
    } catch (e) {
      setError(e.message)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div role="dialog" aria-modal="true" aria-label="Export database" className="bg-slate-900 border border-white/10 rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Download className="w-4 h-4 text-cyan-400" /> Export database
            </h3>
            <p className="text-xs text-slate-400 mt-1 truncate">{project?.name || database?.database}</p>
          </div>
          <button onClick={onClose} disabled={exporting} aria-label="Close" className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-40">
            <X className="w-5 h-5" />
          </button>
        </div>

        {databases === null ? (
          <p className="text-xs text-slate-400 flex items-center gap-2 py-4"><RefreshCw className="w-4 h-4 animate-spin" /> Finding this project's databases…</p>
        ) : !databases.length ? (
          !error && (
            <p className="text-xs text-slate-400 py-2">
              No exportable database was found for this project. Databases are read from the connection settings in its .env file, such as DATABASE_URL.
              {project?.dbInfo?.type === 'cloud-supabase' && ' For Supabase Cloud, add its PostgreSQL connection string: the Supabase URL and keys alone cannot export it.'}
            </p>
          )
        ) : (
          <>
            {databases.length > 1 && (
              <label className="block space-y-1.5 text-xs text-slate-300 font-semibold">
                <span>Database</span>
                <select
                  value={selectedId}
                  onChange={e => { setSelectedId(e.target.value); setDone(null); setError(null) }}
                  disabled={exporting}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-cyan-500/50"
                >
                  {databases.map(d => <option key={d.id} value={d.id}>{d.database} ({ENGINE_LABELS[d.engine]}{d.host ? `, ${d.host}` : ''})</option>)}
                </select>
              </label>
            )}
            {databases.length === 1 && project && (
              <p className="text-xs text-slate-300 font-mono truncate">{selected?.database} <span className="text-slate-500">({ENGINE_LABELS[selected?.engine]})</span></p>
            )}

            <div role="radiogroup" aria-label="What to export" className="grid sm:grid-cols-2 gap-3">
              {MODES.map(m => {
                const active = withoutData === m.schemaOnly
                return (
                  <button
                    key={m.title}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={exporting || (m.schemaOnly && isMongo)}
                    onClick={() => { setSchemaOnly(m.schemaOnly); setDone(null) }}
                    className={`text-left p-3.5 rounded-2xl border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${active ? 'bg-cyan-500/15 border-cyan-500/60' : 'bg-slate-950 border-white/10 hover:border-white/20'}`}
                  >
                    <span className="flex items-center gap-2 text-xs font-bold text-white"><m.icon className="w-4 h-4 text-cyan-400" /> {m.title}</span>
                    <span className="block text-[11px] text-slate-400 mt-1.5">{m.sub}</span>
                  </button>
                )
              })}
            </div>
            {isMongo && <p className="text-[11px] text-slate-500">MongoDB has no fixed schema, so it can only be exported with data (as a mongodump archive).</p>}
          </>
        )}

        {error && <p className="p-3 bg-rose-950/60 border border-rose-700/40 rounded-xl text-rose-200 text-xs whitespace-pre-wrap break-words flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> <span className="min-w-0">{error}</span></p>}
        {done && <p className="text-xs text-emerald-300 flex items-center gap-2"><CheckCircle2 className="w-4 h-4 shrink-0" /> <span className="truncate">Downloaded {done}</span></p>}

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/10">
          <button onClick={onClose} disabled={exporting} className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-40">Close</button>
          <button onClick={handleExport} disabled={!selected || exporting} className="px-5 py-2 bg-cyan-600 hover:bg-cyan-500 text-onaccent rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
            {exporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {exporting ? 'Exporting…' : 'Export'}
          </button>
        </div>
      </div>
    </div>
  )
}
