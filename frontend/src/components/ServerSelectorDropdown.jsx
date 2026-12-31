import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { Server, ChevronDown, Plus, Check, Globe, Cpu, Activity, RefreshCw, Layers, Cloud } from 'lucide-react'
import { useServers } from '../store/ServersContext'
import { useDismissable } from './shell/Menu'
import CloudServerFields, { cloudServerPayload, emptyCloudLogin } from './CloudServerFields'

const emptyServer = {
  name: '',
  ipAddress: '',
  port: 22,
  username: 'root',
  password: '',
  domain: '',
  provider: 'cpanel',
  ftpPort: 21,
  ftpUser: '',
  ftpPassword: '',
  webRootPath: '/public_html'
}

/**
 * Server picker backed by the servers store. `activeServerId` / `onServerSelect` are optional
 * overrides; by default it shows and changes the store's selected server.
 */
export default function ServerSelectorDropdown({ activeServerId: activeOverride, onServerSelect: onSelectOverride }) {
  const { servers, activeServerId: storeActiveId, loading, refresh: fetchServers, selectServer, connectServer, canManageServers } = useServers()
  const activeServerId = activeOverride || storeActiveId
  const onServerSelect = onSelectOverride || selectServer
  const [isOpen, setIsOpen, menuRef] = useDismissable()
  const [showAddModal, setShowAddModal] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState(null)

  // New server form state
  const [serverType, setServerType] = useState('vps')
  const [newServer, setNewServer] = useState(emptyServer)
  const [cloudLogin, setCloudLogin] = useState(emptyCloudLogin)

  const currentServer = servers.find(s => s.id === activeServerId) || servers[0] || {
    id: '',
    name: loading ? 'Loading servers…' : canManageServers ? 'No server connected' : 'No server shared with you',
    ipAddress: '',
    serverType: 'vps',
    status: 'offline'
  }

  const handleAddServer = async (e) => {
    e.preventDefault()
    setAdding(true)
    setAddError(null)
    try {
      const { name, ipAddress, port, username, password, provider, ftpPort, ftpUser, ftpPassword, webRootPath } = newServer
      const payload = serverType === 'cloud' ? cloudServerPayload(newServer, cloudLogin)
        : serverType === 'vps' ? { name, ipAddress, port, username, password, serverType }
        : { name, provider, ftpHost: ipAddress, ftpPort, ftpUser, ftpPassword, webRootPath, serverType }
      const data = await connectServer(payload)
      setShowAddModal(false)
      setCloudLogin(emptyCloudLogin)
      setNewServer(emptyServer)
      if (onSelectOverride && data.server?.id) onSelectOverride(data.server.id)
    } catch (err) {
      setAddError(err.message || 'Could not connect to the server.')
    } finally {
      setAdding(false)
    }
  }

  const getTypeIcon = (type) => {
    const t = (type || 'vps').toLowerCase()
    if (t === 'shared') return <Layers className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
    if (t === 'cloud') return <Cloud className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />
    return <Server className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
  }

  return (
    <div ref={menuRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-label={`Server: ${currentServer.name}. Switch server`}
        title={currentServer.error || currentServer.ipAddress || currentServer.ftpHost || currentServer.hostname || ''}
        onClick={() => setIsOpen(!isOpen)}
        className="h-9 max-w-full px-2.5 sm:px-3 inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[13px] font-medium text-slate-200 transition-colors cursor-pointer"
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${currentServer.status === 'offline' ? 'bg-rose-400' : 'bg-emerald-400'}`} />
        <span className="max-w-[9rem] md:max-w-[7rem] xl:max-w-[11rem] truncate">{currentServer.name}</span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] bg-slate-900 border border-slate-700 rounded-xl shadow-2xl z-50 overflow-hidden shell-pop">
          <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs font-medium text-slate-400">
            <span>{canManageServers ? 'Your servers' : 'Servers shared with you'} ({servers.length})</span>
            <button type="button" onClick={fetchServers} aria-label="Refresh servers" className="p-1 -mr-1 hover:text-white cursor-pointer">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto p-1.5 space-y-1">
            {servers.map((srv) => (
              <button
                key={srv.id}
                onClick={() => {
                  if (onServerSelect) onServerSelect(srv.id)
                  setIsOpen(false)
                }}
                className={`w-full flex items-center justify-between p-2 rounded-lg text-left text-xs transition cursor-pointer ${
                  srv.id === currentServer.id
                    ? 'bg-cyan-500/15 text-cyan-300 font-bold border border-cyan-500/30'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center space-x-2 overflow-hidden">
                  {getTypeIcon(srv.serverType)}
                  <div className="truncate">
                    <div className="truncate flex items-center gap-1.5">
                      <span>{srv.name}</span>
                      <span className="text-[10px] uppercase px-1 rounded bg-slate-800 text-slate-400">
                        {srv.serverType || 'vps'}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${srv.status === 'offline' ? 'bg-rose-400' : srv.status === 'online' ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                      {srv.ipAddress || srv.ftpHost || srv.hostname || '0.0.0.0'}
                      {srv.status === 'offline' && <span className="text-rose-400">unreachable</span>}
                      {srv.status === 'online' && Number.isFinite(srv.activeApps) && <span className="text-slate-500">· {srv.activeApps} live</span>}
                    </div>
                  </div>
                </div>
                {srv.id === currentServer.id && <Check className="w-4 h-4 text-cyan-400 flex-shrink-0" />}
              </button>
            ))}
          </div>

          {canManageServers && <div className="p-2 border-t border-slate-800 bg-slate-950/60">
            <button
              onClick={() => {
                setIsOpen(false)
                setShowAddModal(true)
              }}
              className="w-full flex items-center justify-center space-x-1.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-cyan-400 font-semibold text-xs rounded-lg transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Connect a server</span>
            </button>
          </div>}
        </div>
      )}

      {/* Add New Server Modal: on <body>, because the header's backdrop-blur would clip a fixed overlay */}
      {showAddModal && createPortal(
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-white mb-1">Connect Server Node</h3>

            <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => { setServerType('vps'); setAddError(null) }}
                className={`py-1.5 rounded-lg transition ${serverType === 'vps' ? 'bg-accent text-onaccent' : 'text-slate-400'}`}
              >
                VPS Node
              </button>
              <button
                type="button"
                onClick={() => { setServerType('shared'); setAddError(null) }}
                className={`py-1.5 rounded-lg transition ${serverType === 'shared' ? 'bg-amber-500 text-slate-950' : 'text-slate-400'}`}
              >
                Shared Panel
              </button>
              <button
                type="button"
                onClick={() => { setServerType('cloud'); setAddError(null) }}
                className={`py-1.5 rounded-lg transition ${serverType === 'cloud' ? 'bg-purple-500 text-slate-950' : 'text-slate-400'}`}
              >
                AWS EC2 / Cloud
              </button>
            </div>

            <form onSubmit={handleAddServer} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1 font-semibold">Server Name / Label</label>
                <input
                  type="text"
                  required
                  placeholder="My Production Node"
                  value={newServer.name}
                  onChange={(e) => setNewServer({ ...newServer, name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>

              {serverType === 'cloud' ? <CloudServerFields value={cloudLogin} onChange={setCloudLogin} /> : (
              <div>
                <label className="block text-slate-300 mb-1 font-semibold">
                  {serverType === 'shared' ? 'FTP Host' : 'Server IPv4 / Hostname'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={serverType === 'shared' ? 'ftp.domain.com' : '187.127.165.128'}
                  value={newServer.ipAddress}
                  onChange={(e) => setNewServer({ ...newServer, ipAddress: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                />
              </div>
              )}

              {serverType === 'vps' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="vps-username" className="block text-slate-300 mb-1 font-semibold">SSH Username</label>
                      <input
                        id="vps-username"
                        type="text"
                        required
                        autoComplete="off"
                        value={newServer.username}
                        onChange={(e) => setNewServer({ ...newServer, username: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="vps-port" className="block text-slate-300 mb-1 font-semibold">SSH Port</label>
                      <input
                        id="vps-port"
                        type="number"
                        min="1"
                        max="65535"
                        placeholder="22"
                        value={newServer.port}
                        onChange={(e) => setNewServer({ ...newServer, port: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="vps-password" className="block text-slate-300 mb-1 font-semibold">SSH Password</label>
                    <input
                      id="vps-password"
                      type="password"
                      autoComplete="new-password"
                      value={newServer.password}
                      onChange={(e) => setNewServer({ ...newServer, password: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-cyan-500 font-mono"
                    />
                  </div>
                </>
              )}

              {serverType === 'shared' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="shared-provider" className="block text-slate-300 mb-1 font-semibold">Hosting Panel</label>
                      <select
                        id="shared-provider"
                        value={newServer.provider}
                        onChange={(e) => setNewServer({ ...newServer, provider: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-amber-500"
                      >
                        <option value="cpanel">cPanel</option>
                        <option value="directadmin">DirectAdmin</option>
                        <option value="custom_ftp">Other (FTP / SFTP)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ftp-port" className="block text-slate-300 mb-1 font-semibold">FTP Port</label>
                      <input
                        id="ftp-port"
                        type="number"
                        min="1"
                        max="65535"
                        placeholder="21"
                        value={newServer.ftpPort}
                        onChange={(e) => setNewServer({ ...newServer, ftpPort: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ftp-username" className="block text-slate-300 mb-1 font-semibold">FTP Username</label>
                      <input
                        id="ftp-username"
                        type="text"
                        required
                        autoComplete="off"
                        placeholder="user@domain.com"
                        value={newServer.ftpUser}
                        onChange={(e) => setNewServer({ ...newServer, ftpUser: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="ftp-password" className="block text-slate-300 mb-1 font-semibold">FTP Password</label>
                      <input
                        id="ftp-password"
                        type="password"
                        required
                        autoComplete="new-password"
                        value={newServer.ftpPassword}
                        onChange={(e) => setNewServer({ ...newServer, ftpPassword: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="web-root" className="block text-slate-300 mb-1 font-semibold">Web Root Directory</label>
                    <input
                      id="web-root"
                      type="text"
                      placeholder="/public_html"
                      value={newServer.webRootPath}
                      onChange={(e) => setNewServer({ ...newServer, webRootPath: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-200 focus:outline-none focus:border-amber-500 font-mono"
                    />
                  </div>
                </>
              )}

              {addError && <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-200">{addError}</div>}
              <p className="text-[11px] text-slate-500">
                The {serverType === 'shared' ? 'FTP' : 'SSH'} login is tested before the server is saved. Credentials stay on the panel's backend.
                {serverType === 'shared' && ' Deploying apps needs SSH, so use a VPS or cloud server for that.'}
              </p>
              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setShowAddModal(false); setAddError(null) }}
                  className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adding}
                  className="flex-1 py-2 bg-accent hover:bg-accent-hover disabled:opacity-60 text-onaccent font-bold rounded-xl shadow-lg"
                >
                  {adding ? `Testing ${serverType === 'shared' ? 'FTP' : 'SSH'} login…` : 'Connect Server'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
