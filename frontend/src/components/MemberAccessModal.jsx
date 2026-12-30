import React, { useEffect, useState } from 'react'
import { Server, ChevronDown, ChevronRight } from 'lucide-react'
import { Modal, Select, Alert, Loading, EmptyState } from './admin/AdminUI'
import { useApi } from '../hooks/useApi'

const LEVELS = [{ value: 'manager', label: 'Manager' }, { value: 'viewer', label: 'Viewer' }]

/**
 * Which servers an admin controls, or which servers and projects a developer or viewer can see (organization owners and admins only).
 * A whole server covers every project on it; otherwise projects are shared one by one.
 */
export default function MemberAccessModal({ member, onClose }) {
  const api = useApi()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState('') // server whose project list is shown
  const [projects, setProjects] = useState({}) // server id -> { list } | { error }

  const load = () => api(`/api/team/members/${member.userId}/access`).then(setData)

  useEffect(() => {
    if (!member) return
    setData(null)
    setError('')
    setOpen('')
    setProjects({})
    load().catch((e) => setError(e.message))
  }, [member?.userId])

  const save = async (fn) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const toggleProjects = async (serverId) => {
    if (open === serverId) return setOpen('')
    setOpen(serverId)
    if (projects[serverId]?.list) return
    setProjects((p) => ({ ...p, [serverId]: {} }))
    try {
      const res = await api(`/api/studio/projects?serverId=${encodeURIComponent(serverId)}`, { headers: { 'X-Server-Id': serverId } })
      setProjects((p) => ({ ...p, [serverId]: { list: res.projects || [] } }))
    } catch (e) {
      setProjects((p) => ({ ...p, [serverId]: { error: e.message } }))
    }
  }

  const setServerRole = (server, role) => save(() => api(`/api/team/members/${member.userId}/servers/${encodeURIComponent(server.id)}`, { method: 'PUT', body: { role: role || null } }))

  const setProjectRole = (server, project, share, role) => save(() => {
    if (!role) return api(`/api/projects/shares/${share.id}`, { method: 'DELETE' })
    if (share) return api(`/api/projects/shares/${share.id}`, { method: 'PATCH', body: { role } })
    return api('/api/projects/shares', {
      method: 'POST',
      headers: { 'X-Server-Id': server.id },
      body: { projectPath: project.path, projectName: project.name, appNames: (project.pm2Processes || []).map((p) => p.name), userId: member.userId, role }
    })
  })

  // Shared projects stay listed (and removable) even when the server can't be reached
  const rows = (server) => {
    const found = projects[server.id]?.list || []
    return [...found, ...server.projects.filter((s) => !found.some((p) => p.path === s.projectPath)).map((s) => ({ path: s.projectPath, name: s.projectName }))]
  }

  return (
    <Modal open={!!member} title={`Access for ${member?.fullName || member?.email || ''}`} onClose={onClose} wide>
      <div className="space-y-4 text-xs">
        <p className="text-slate-400">They only see the servers and projects you choose here. Changes are saved right away.</p>
        {error && <Alert>{error}</Alert>}
        {!data ? !error && <Loading /> : data.fullAccess ? (
          <EmptyState>The owner sees every server and project.</EmptyState>
        ) : data.servers.length === 0 ? (
          <EmptyState>Your organization has no servers yet. Connect one first.</EmptyState>
        ) : (
          <ul className="border border-slate-800 rounded-2xl divide-y divide-slate-800">
            {data.servers.map((s) => (
              <li key={s.id} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Server className="w-4 h-4 text-cyan-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-200 truncate">{s.name}</div>
                      <div className="text-slate-500 truncate">{s.address}</div>
                    </div>
                  </div>
                  {s.shareable ? (
                    <fieldset disabled={busy} className="shrink-0" aria-label={`Access to ${s.name}`}>
                      <Select
                        value={s.role || ''}
                        onChange={(role) => setServerRole(s, role)}
                        options={data.isAdmin ? [{ value: '', label: 'No access' }, { value: 'manager', label: 'Full control' }] : [{ value: '', label: s.projects.length ? 'Only chosen projects' : 'No access to whole server' }, { value: 'manager', label: 'Whole server: Manager' }, { value: 'viewer', label: 'Whole server: Viewer' }]}
                      />
                    </fieldset>
                  ) : <span className="text-slate-500">The server this panel runs on can't be shared</span>}
                </div>
                {s.shareable && (!data.isAdmin || s.projects.length > 0) && (
                  <button onClick={() => toggleProjects(s.id)} aria-expanded={open === s.id} className="flex items-center gap-1 text-cyan-400 font-semibold hover:underline cursor-pointer">
                    {open === s.id ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Choose projects{s.projects.length ? ` (${s.projects.length} shared)` : ''}
                  </button>
                )}
                {open === s.id && (
                  <div className="space-y-2">
                    {s.role && <p className="text-slate-500">Whole-server access already covers every project here. A project set to a higher level keeps that level.</p>}
                    {projects[s.id]?.error && <Alert>{projects[s.id].error}</Alert>}
                    {!projects[s.id]?.list && !projects[s.id]?.error ? <Loading /> : rows(s).length === 0 ? !projects[s.id]?.error && <EmptyState>No projects on this server.</EmptyState> : (
                      <ul className="max-h-72 overflow-y-auto rounded-xl bg-slate-950/60 border border-slate-800 divide-y divide-slate-800">
                        {rows(s).map((p) => {
                          const share = s.projects.find((x) => x.projectPath === p.path)
                          return (
                            <li key={p.path} className="px-3 py-2 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="text-slate-200 truncate">{p.name}</div>
                                <div className="text-slate-500 truncate">{p.domain || p.path}</div>
                              </div>
                              <fieldset disabled={busy} className="shrink-0" aria-label={`Access to ${p.name}`}>
                                <Select value={share?.role || ''} onChange={(role) => setProjectRole(s, p, share, role)} options={[{ value: '', label: 'Not shared' }, ...LEVELS]} />
                              </fieldset>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="text-slate-500">
          {data?.isAdmin && 'Admins have full control of the servers chosen here, including deploys, terminal, databases and email, and see no other server. '}
          Manager: update, restart, logs, env, files and git. Viewer: status, logs and git history. Managers can change code that runs on your server, so only give this to people you trust with it.
        </p>
      </div>
    </Modal>
  )
}
