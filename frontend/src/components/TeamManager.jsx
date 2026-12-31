import React, { useState, useEffect } from 'react'
import { PageHeader } from './shell/PanelShell'
import { Users, UserPlus, Shield, Trash2, Mail, Check, Zap, AlertCircle } from 'lucide-react'
import { useAuth } from '../store/AuthContext'
import MemberAccessModal from './MemberAccessModal'

export default function TeamManager({ apiBaseUrl = '' }) {
  const { token: jwtToken } = useAuth()
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'DEVELOPER', serverIds: [] })
  const [canManage, setCanManage] = useState(false) // organization owner or admin
  const [servers, setServers] = useState([]) // servers that can be shared with members
  const [canChangeRoles, setCanChangeRoles] = useState(false) // organization owner only
  const [accessMember, setAccessMember] = useState(null)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [emailSent, setEmailSent] = useState(true)
  const [inviting, setInviting] = useState(false)
  const [newMemberLogin, setNewMemberLogin] = useState(null) // one-time sign-in details for a brand-new teammate

  const fetchMembers = async () => {
    setLoading(true)
    try {
      const token = jwtToken
      const res = await fetch(`${apiBaseUrl}/api/team/members`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const data = await res.json()
      if (data.members) setMembers(data.members)
      setCanManage(!!data.canManage)
      setCanChangeRoles(!!data.canChangeRoles)
      setServers(data.servers || [])
    } catch (err) {
      console.error('Failed to fetch team members:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchMembers()
  }, [])

  const handleInvite = async (e) => {
    e.preventDefault()
    setError('')
    setSuccessMsg('')
    setInviting(true)
    try {
      const token = jwtToken
      const res = await fetch(`${apiBaseUrl}/api/team/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(inviteForm)
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to invite team member.')

      setSuccessMsg(data.message)
      setEmailSent(!!data.emailSent)
      setNewMemberLogin(data.tempPassword ? { email: inviteForm.email.trim().toLowerCase(), tempPassword: data.tempPassword } : null)
      setShowInviteModal(false)
      // Without a server they see nothing yet: offer to share servers or single projects right away
      if (!inviteForm.serverIds.length && data.member) setAccessMember({ userId: data.member.userId, fullName: inviteForm.email.trim(), email: inviteForm.email.trim() })
      setInviteForm({ email: '', role: 'DEVELOPER', serverIds: [] })
      fetchMembers()
    } catch (err) {
      setError(err.message)
    } finally {
      setInviting(false)
    }
  }

  const handleRoleChange = async (userId, newRole) => {
    const access = members.find((m) => m.userId === userId)?.access
    if (newRole === 'ADMIN' && !window.confirm(access?.servers.length ? `Make this member an admin? They get full control of: ${access.servers.join(', ')}. They see no other server.` : 'Make this member an admin? They see no server until you choose one under Manage access.')) return
    if (newRole === 'OWNER' && !window.confirm('Make this member the owner? You will become an admin and can no longer change roles.')) return
    try {
      const token = jwtToken
      const res = await fetch(`${apiBaseUrl}/api/team/members/${userId}/role`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ role: newRole })
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Try again.')
      fetchMembers()
    } catch (err) {
      alert('Role update failed: ' + err.message)
    }
  }

  const handleRemoveMember = async (userId) => {
    if (!window.confirm('Remove this member from your organization workspace?')) return
    try {
      const token = jwtToken
      const res = await fetch(`${apiBaseUrl}/api/team/members/${userId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Try again.')
      fetchMembers()
    } catch (err) {
      alert('Remove member failed: ' + err.message)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader flush title="Team" description="Who can use this organization, and which servers and projects they can see." actions={<>
          {canManage && <button
          onClick={() => setShowInviteModal(true)}
          className="px-4 py-2.5 bg-accent hover:bg-accent-hover text-onaccent font-bold text-xs rounded-xl shadow-lg flex items-center space-x-2 transition"
        >
          <UserPlus className="w-4 h-4" />
          <span>Invite Member</span>
        </button>}
        </>} />

      {successMsg && (
        <div className={`p-4 rounded-xl border text-xs font-semibold ${emailSent ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-amber-500/10 border-amber-500/30 text-amber-300'}`}>
          {successMsg}
        </div>
      )}

      {newMemberLogin && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-2">
          <div className="font-bold text-amber-300">{emailSent ? 'These sign-in details were emailed to your teammate. They are shown here only once.' : 'Share these sign-in details with your teammate. They are shown only once.'}</div>
          <div className="font-mono break-all">Login: {window.location.origin}/login</div>
          <div className="font-mono break-all">Email: {newMemberLogin.email}</div>
          <div className="font-mono break-all">Temporary password: {newMemberLogin.tempPassword}</div>
          <div className="text-amber-200/80">They should change it from My Profile after signing in. Use Access in the list below to choose the servers and projects they can see.</div>
          <button onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/login\n${newMemberLogin.email}\n${newMemberLogin.tempPassword}`) }} className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-bold cursor-pointer">Copy</button>
          <button onClick={() => setNewMemberLogin(null)} className="ml-2 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold cursor-pointer">Done</button>
        </div>
      )}

      {/* Members Table */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-x-auto shadow-2xl backdrop-blur-xl">
        <table className="w-full min-w-[760px] text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              <th className="py-4 px-6">Member</th>
              <th className="py-4 px-6">Email</th>
              <th className="py-4 px-6">Role</th>
              {canManage && <th className="py-4 px-6">Can see</th>}
              <th className="py-4 px-6">Joined Date</th>
              {canManage && <th className="py-4 px-6 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-xs text-slate-200">
            {loading ? (
              <tr>
                <td colSpan="6" className="py-8 text-center text-slate-400 font-mono">
                  Loading team members...
                </td>
              </tr>
            ) : members.length === 0 ? (
              <tr>
                <td colSpan="6" className="py-8 text-center text-slate-400">
                  No team members found. Invite your first team member!
                </td>
              </tr>
            ) : (
              members.map((m) => (
                <tr key={m.id} className="hover:bg-slate-800/40 transition">
                  <td className="py-4 px-6 font-semibold flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-full bg-accent flex items-center justify-center font-bold text-onaccent text-xs shadow">
                      {m.fullName?.charAt(0) || 'U'}
                    </div>
                    <span>{m.fullName}</span>
                  </td>
                  <td className="py-4 px-6 font-mono text-slate-400">{m.email}</td>
                  <td className="py-4 px-6">
                    <select
                      value={m.role}
                      disabled={!canChangeRoles || m.role === 'OWNER'}
                      title={!canChangeRoles ? 'Only the owner can change roles' : m.role === 'OWNER' ? 'To change the owner, make another member the OWNER' : undefined}
                      onChange={(e) => handleRoleChange(m.userId, e.target.value)}
                      className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-cyan-300 font-semibold focus:outline-none focus:border-cyan-500"
                    >
                      <option value="OWNER">OWNER</option>
                      <option value="ADMIN">ADMIN</option>
                      <option value="DEVELOPER">DEVELOPER</option>
                      <option value="VIEWER">VIEWER</option>
                    </select>
                  </td>
                  {canManage && (
                    <td className="py-4 px-6">
                      {m.access?.fullAccess ? <span className="text-slate-400">All servers and projects</span> : m.role === 'ADMIN' && !canChangeRoles ? <span className="text-slate-400">{m.access?.servers.join(', ') || 'Set by the owner'}</span> : (
                        <button onClick={() => setAccessMember(m)} title="Choose the servers and projects this member can see" className="text-left max-w-[260px] cursor-pointer group">
                          <span className={`block truncate ${m.access?.servers.length || m.access?.projects.length ? 'text-slate-200' : 'text-amber-300'}`}>
                            {[m.access?.servers.length ? `${m.access.servers.length === 1 ? 'Server' : 'Servers'}: ${m.access.servers.join(', ')}` : '', m.access?.projects.length ? `${m.access.projects.length === 1 ? 'Project' : 'Projects'}: ${m.access.projects.join(', ')}` : ''].filter(Boolean).join(' · ') || 'Nothing shared yet'}
                          </span>
                          <span className="text-cyan-400 font-semibold group-hover:underline">Manage access</span>
                        </button>
                      )}
                    </td>
                  )}
                  <td className="py-4 px-6 text-slate-400 font-mono text-[11px]">
                    {new Date(m.joinedAt).toLocaleDateString()}
                  </td>
                  {canManage && <td className="py-4 px-6 text-right">
                    {m.role !== 'OWNER' && (canChangeRoles || m.role !== 'ADMIN') && <button
                      onClick={() => handleRemoveMember(m.userId)}
                      className="p-1.5 hover:bg-rose-500/10 text-slate-400 hover:text-rose-400 rounded-lg transition"
                      title="Remove Member"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>}
                  </td>}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <MemberAccessModal member={accessMember} onClose={() => { setAccessMember(null); fetchMembers() }} />

      {/* Invite Member Modal */}
      {showInviteModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-1">Invite Team Member</h3>
            <p className="text-xs text-slate-400 mb-5">Grant access to your organization dashboard and Code Studio</p>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs">
                {error}
              </div>
            )}

            <form onSubmit={handleInvite} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 mb-1 font-semibold">User Email Address</label>
                <input
                  type="email"
                  required
                  placeholder="developer@company.com"
                  value={inviteForm.email}
                  onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-slate-300 mb-1 font-semibold">Role & Permissions</label>
                <select
                  value={inviteForm.role}
                  onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500"
                >
                  {canChangeRoles && <option value="ADMIN">ADMIN - Full control of the servers you choose</option>}
                  <option value="DEVELOPER">DEVELOPER - Only servers and projects shared with them</option>
                  <option value="VIEWER">VIEWER - Only servers and projects shared with them</option>
                </select>
              </div>

              {servers.length === 0 ? (
                <p className="text-slate-400">Your organization has no servers that can be shared yet. The server this panel runs on can't be shared; connect another server first.</p>
              ) : (
                <fieldset>
                  <div className="flex items-center justify-between mb-1">
                    <legend className="text-slate-300 font-semibold">{inviteForm.role === 'VIEWER' ? 'View access to servers' : inviteForm.role === 'ADMIN' ? 'Full control of servers' : 'Full access to servers'}{inviteForm.serverIds.length ? ` (${inviteForm.serverIds.length} selected)` : ''}</legend>
                    {servers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setInviteForm({ ...inviteForm, serverIds: inviteForm.serverIds.length === servers.length ? [] : servers.map((s) => s.id) })}
                        className="text-cyan-400 font-semibold hover:underline cursor-pointer"
                      >
                        {inviteForm.serverIds.length === servers.length ? 'Clear all' : 'Select all'}
                      </button>
                    )}
                  </div>
                  <div className="max-h-48 overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl divide-y divide-slate-800">
                    {servers.map((s) => (
                      <label key={s.id} className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-slate-800/50">
                        <input
                          type="checkbox"
                          checked={inviteForm.serverIds.includes(s.id)}
                          onChange={(e) => setInviteForm({ ...inviteForm, serverIds: e.target.checked ? [...inviteForm.serverIds, s.id] : inviteForm.serverIds.filter((id) => id !== s.id) })}
                          className="shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="block text-slate-200 font-semibold truncate">{s.name}</span>
                          <span className="block text-slate-500 truncate">{s.address}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-1.5 text-slate-500">
                    {inviteForm.role === 'ADMIN' ? 'Deploy, terminal, databases, domains, email and every project, only on the selected servers. They see no other server.' : <>{inviteForm.role === 'VIEWER' ? 'Status, logs and git history of every project on the selected servers.' : 'Update, restart, logs, env, files and git for every project on the selected servers.'} To share single projects instead, leave this empty and choose them next.</>}
                  </p>
                </fieldset>
              )}

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviting}
                  className="flex-1 py-2.5 bg-accent hover:bg-accent-hover text-onaccent font-bold rounded-xl shadow-lg"
                >
                  {inviting ? 'Sending…' : 'Send Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
