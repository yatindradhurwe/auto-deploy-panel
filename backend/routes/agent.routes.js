import express from 'express'
import { registerAgentServer, processAgentHeartbeat, generateInstallScriptHtml } from '../services/agent.service.js'
import { authenticateToken } from '../middleware/auth.middleware.js'
import { requireTenant, validateResourceOwnership } from '../middleware/tenant.middleware.js'
import { getServersByOrgId, getServerById, createServer, updateServer, deleteServer } from '../services/db.service.js'
import { publicServer, testServerConnection, connectCloudServer, normalizePrivateKey, forgetHost, isLocalServer } from '../services/host.service.js'
import { normalizeFtpHost, testFtpLogin } from '../services/ftp.service.js'
import { checkEntitlement } from '../services/subscription.service.js'
import { isSystemAdminUser } from '../config/secrets.js'
import { hasAdminRole, administersServer, giveToCreator, visibleServers } from '../services/project-access.service.js'

const router = express.Router()

/** Connecting and removing servers is for organization owners and admins (and platform admins). */
const canManageServers = (req) => hasAdminRole(req) || isSystemAdminUser(req.user)
const requireServerAdmin = (req, res, next) => (canManageServers(req) ? next()
  : res.status(403).json({ success: false, error: 'Only organization owners and admins can connect or remove servers.' }))

/**
 * GET /install.sh
 * Serves the shell agent installer for curl -fsSL ... | bash
 */
router.get('/install.sh', (req, res) => {
  const protocol = req.headers['x-forwarded-proto'] || req.protocol
  const host = req.headers['x-forwarded-host'] || req.headers.host
  const hostUrl = `${protocol}://${host}`
  const scriptContent = generateInstallScriptHtml(hostUrl)
  
  res.setHeader('Content-Type', 'text/plain')
  res.send(scriptContent)
})

/**
 * POST /api/agent/register
 * Outbound call from client VPS node during installation
 */
router.post('/register', (req, res) => {
  try {
    const { organizationId, token, hostname, ipAddress, os, cpu, ram, disk } = req.body
    const result = registerAgentServer({
      organizationId,
      token,
      hostname,
      ipAddress: ipAddress || req.ip || '127.0.0.1',
      os,
      cpu,
      ram,
      disk
    })
    res.json({ success: true, ...result })
  } catch (err) {
    res.status(403).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/agent/heartbeat
 * Periodic system metric heartbeat from installed client agent
 */
router.post('/heartbeat', (req, res) => {
  try {
    const { serverId, agentToken, metrics } = req.body
    const updatedServer = processAgentHeartbeat({ serverId, agentToken, metrics })
    res.json({ success: true, server: updatedServer })
  } catch (err) {
    res.status(400).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/agent/servers
 * Retrieve list of servers for active tenant
 */
router.get('/servers', authenticateToken, requireTenant, (req, res) => {
  try {
    // Credentials never leave the backend; members only get the servers shared with them
    const canManage = canManageServers(req)
    const servers = visibleServers(req.user.id, req.tenant.organizationId, isSystemAdminUser(req.user) ? 'OWNER' : req.tenant.memberRole).map(publicServer)
    res.json({ servers, canManage })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/**
 * POST /api/agent/servers
 * Manually connect a new server via SSH / IP credentials
 */
router.post('/servers', authenticateToken, requireTenant, requireServerAdmin, async (req, res) => {
  try {
    const {
      name,
      serverType = 'vps',
      provider = 'custom',
      authType = 'password',
      hostname,
      ipAddress,
      port,
      username,
      password,
      sshKey,
      domain,
      cpanelUrl,
      cpanelUser,
      cpanelApiToken,
      ftpHost,
      ftpPort,
      ftpUser,
      ftpPassword,
      webRootPath,
      sharedDbHost,
      sharedDbUser,
      sharedDbPassword,
      cloudProvider,
      cloudApiKey,
      cloudRegion,
      cloudInstanceId
    } = req.body
    
    const host = ipAddress || ftpHost || hostname || cpanelUrl
    if (!host) {
      return res.status(400).json({ error: 'Server IP Address, Hostname, or FTP/cPanel host is required.' })
    }

    if (!(isSystemAdminUser(req.user) && !req.user.impersonatedBy)) {
      const entitlement = checkEntitlement(req.tenant.organizationId, 'servers')
      if (!entitlement.allowed) return res.status(402).json({ error: entitlement.reason, code: 'PLAN_LIMIT_REACHED' })
    }

    const typeLabel = serverType === 'shared' ? 'Shared Server' : serverType === 'cloud' ? 'Cloud Instance' : 'VPS Node'

    // A VPS is only saved once its SSH login actually works
    let facts = {}
    if (serverType.toLowerCase() === 'vps') {
      const target = { ipAddress: ipAddress || hostname, port: Number(port) || 22, username: username || 'root', password: password || '', sshKey: sshKey || '' }
      if (!target.password && !target.sshKey && !isLocalServer(target)) return res.status(400).json({ error: 'Enter the SSH password or private key.' })
      try {
        facts = await testServerConnection(target)
      } catch (err) {
        return res.status(400).json({ error: `Could not log in to ${target.ipAddress}: ${err.message}` })
      }
    }

    // Cloud instances (EC2, …): key login as the image's default user, then root through sudo
    let login = {}
    if (serverType.toLowerCase() === 'cloud') {
      const target = { cloudProvider: cloudProvider || 'aws', ipAddress: String(host).trim(), port: Number(port) || 22, username: String(username || '').trim(), password: password || '', sshKey: normalizePrivateKey(sshKey) }
      if (!/^[A-Za-z0-9.:-]{1,255}$/.test(target.ipAddress)) return res.status(400).json({ error: 'Enter the public IP address or public DNS name of the instance.' })
      if (target.username && !/^[a-z_][a-z0-9_.-]{0,31}$/i.test(target.username)) return res.status(400).json({ error: 'Invalid SSH username.' })
      if (isLocalServer(target)) return res.status(403).json({ error: 'This address is the platform host and cannot be added as a cloud server.' })
      if (!target.sshKey && !target.password) return res.status(400).json({ error: 'Upload the instance\'s private key (.pem).' })
      if (getServersByOrgId(req.tenant.organizationId).some(s => s.ipAddress === target.ipAddress && Number(s.port || 22) === target.port)) {
        return res.status(409).json({ error: `${target.ipAddress} is already connected.` })
      }
      const found = await connectCloudServer(target)
      facts = found.facts
      login = { hostname: target.ipAddress, ipAddress: target.ipAddress, username: found.username, useSudo: found.useSudo, sshKey: target.sshKey, authType: target.sshKey ? 'ssh_key' : 'password' }
    }

    // Shared hosting: log in once over FTP / FTPS / SFTP
    if (serverType.toLowerCase() === 'shared') {
      const address = normalizeFtpHost(ftpHost || ipAddress || hostname)
      const target = { host: address, port: Number(ftpPort) || 21, username: String(ftpUser || '').trim(), password: String(ftpPassword || '') }
      if (!/^[A-Za-z0-9.-]{1,255}$/.test(address)) return res.status(400).json({ error: 'Enter the FTP host name or IP address.' })
      if (!Number.isInteger(target.port) || target.port < 1 || target.port > 65535) return res.status(400).json({ error: 'Enter a valid FTP port.' })
      if (!target.username || !target.password) return res.status(400).json({ error: 'Enter the FTP username and password.' })
      if (isLocalServer({ ipAddress: address })) return res.status(403).json({ error: 'This address is the platform host and cannot be added as shared hosting.' })
      try {
        await testFtpLogin(target)
      } catch (err) {
        return res.status(400).json({ error: `Could not log in to ${address}: ${err.message}` })
      }
      login = { hostname: address, ipAddress: address, ftpHost: address, port: target.port, ftpPort: target.port, username: target.username, ftpUser: target.username, password: target.password }
    }

    const server = createServer({
      organizationId: req.tenant.organizationId,
      createdBy: req.user ? req.user.id : null,
      name: name || `${typeLabel} (${host || cloudProvider || 'Cloud'})`,
      serverType: serverType.toLowerCase(),
      provider,
      authType,
      hostname: hostname || host || '',
      ipAddress: ipAddress || ftpHost || '',
      port: port || (serverType === 'shared' ? 21 : 22),
      username: username || ftpUser || cpanelUser || 'root',
      password: password || ftpPassword || '',
      sshKey: sshKey || '',
      domain: domain || '',
      cpanelUrl,
      cpanelUser,
      cpanelApiToken,
      ftpHost,
      ftpPort,
      ftpUser,
      ftpPassword,
      webRootPath,
      sharedDbHost,
      sharedDbUser,
      sharedDbPassword,
      cloudProvider,
      cloudApiKey,
      cloudRegion,
      cloudInstanceId,
      os: facts.os,
      status: 'online',
      ...login
    })

    giveToCreator(req, server.id)
    res.json({ success: true, server: { ...publicServer(server), ...facts } })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

/**
 * DELETE /api/agent/servers/:id
 */
router.delete('/servers/:id', authenticateToken, requireTenant, requireServerAdmin, (req, res) => {
  try {
    const server = getServerById(req.params.id)
    if (!server || !validateResourceOwnership(server, req) || !(isSystemAdminUser(req.user) || administersServer(req, server.id))) return res.status(404).json({ error: 'Server not found.' })
    const deleted = deleteServer(req.params.id)
    forgetHost(req.params.id)
    res.json({ success: deleted })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
